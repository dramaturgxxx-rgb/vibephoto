import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  configureBilling,
  loadBilling,
  updateBilling,
  readBilling,
  getBillingAccount,
  isBillingOwner
} from '../server/billing.js';
import {
  createBillingService,
  CREDIT_PACKAGES,
  BILLING_TERMS_VERSION
} from '../server/billing-payments.js';

let tempDir;
let service;
const telegramCalls = [];
const OWNER_ID = '999999999';
const USER_ID = '123456789';

async function resetBillingFile() {
  const filePath = path.join(tempDir, 'billing.json');
  await fs.rm(filePath, { force: true });
  configureBilling({ filePath, ownerIds: OWNER_ID });
  await loadBilling();
}

async function acceptTerms(userId = USER_ID) {
  await updateBilling((data) => {
    const account = getBillingAccount(data, userId);
    account.termsAcceptedVersion = BILLING_TERMS_VERSION;
  });
}

async function makeInvoice(packageId = 'starter', userId = USER_ID) {
  await acceptTerms(userId);
  return service.createCreditInvoice(userId, packageId);
}

async function getAccount(userId = USER_ID) {
  const data = await readBilling();
  return getBillingAccount(data, userId);
}

before(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vibephoto-billing-test-'));
  service = createBillingService({
    updateBilling,
    getBillingAccount,
    isBillingOwner,
    billingEnabled: true,
    paymentsEnabled: true,
    packages: CREDIT_PACKAGES,
    termsVersion: BILLING_TERMS_VERSION,
    telegramBotApi: async (method, payload) => {
      telegramCalls.push({ method, payload });
      if (method !== 'createInvoiceLink') throw new Error('Unexpected Telegram method: ' + method);
      return 'https://t.me/$vibephoto-test-invoice';
    }
  });
  await resetBillingFile();
});

beforeEach(async () => {
  telegramCalls.length = 0;
  await resetBillingFile();
});

after(async () => {
  if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
});

test('Starter invoice uses Telegram Stars XTR and the configured price', async () => {
  const invoice = await makeInvoice('starter');

  assert.equal(invoice.invoiceUrl, 'https://t.me/$vibephoto-test-invoice');
  assert.equal(invoice.package.id, 'starter');
  assert.equal(invoice.package.credits, 5);
  assert.equal(invoice.package.stars, 60);
  assert.equal(telegramCalls.length, 1);
  assert.equal(telegramCalls[0].method, 'createInvoiceLink');
  assert.equal(telegramCalls[0].payload.currency, 'XTR');
  assert.deepEqual(telegramCalls[0].payload.prices, [
    { label: '5 VibePhoto credits', amount: 60 }
  ]);

  const data = await readBilling();
  const order = Object.values(data.orders)[0];
  assert.equal(order.status, 'pending');
  assert.equal(order.stars, 60);
  assert.equal(order.credits, 5);
  assert.equal(order.telegramUserId, USER_ID);
});

test('invoice creation refuses unknown packages, missing terms, and owner purchases', async () => {
  await assert.rejects(
    service.createCreditInvoice(USER_ID, 'unknown'),
    (error) => error.status === 400
  );

  await assert.rejects(
    service.createCreditInvoice('222222222', 'starter'),
    (error) => error.status === 412
  );

  await acceptTerms(OWNER_ID);
  await assert.rejects(
    service.createCreditInvoice(OWNER_ID, 'starter'),
    (error) => error.status === 403
  );

  assert.equal(telegramCalls.length, 0);
});

test('pre-checkout rejects the wrong user, currency, and amount, then accepts the matching order once', async () => {
  const invoice = await makeInvoice('starter');
  const data = await readBilling();
  const order = Object.values(data.orders)[0];

  assert.equal((await service.checkPreCheckout(order.payload, '222222222', 'XTR', 60, 'q-wrong-user')).ok, false);
  assert.equal((await service.checkPreCheckout(order.payload, USER_ID, 'USD', 60, 'q-wrong-currency')).ok, false);
  assert.equal((await service.checkPreCheckout(order.payload, USER_ID, 'XTR', 61, 'q-wrong-amount')).ok, false);
  assert.equal((await service.checkPreCheckout(order.payload, USER_ID, 'XTR', 60, 'q-valid')).ok, true);
  assert.equal((await service.checkPreCheckout(order.payload, USER_ID, 'XTR', 60, 'q-replay')).ok, false);

  const updated = await readBilling();
  assert.equal(updated.orders[order.payload].status, 'pre_checkout');
  assert.ok(invoice.invoiceUrl);
});

test('credits are added only after a valid pre-checkout and successful payment confirmation', async () => {
  await makeInvoice('starter');
  const data = await readBilling();
  const order = Object.values(data.orders)[0];

  const premature = await service.confirmStarPayment({
    payload: order.payload,
    telegramUserId: USER_ID,
    currency: 'XTR',
    totalAmount: 60,
    chargeId: 'charge-premature'
  });
  assert.deepEqual(premature, { ok: false, error: 'payment_does_not_match_order' });
  assert.equal((await getAccount()).credits, 0);

  const preCheckout = await service.checkPreCheckout(order.payload, USER_ID, 'XTR', 60, 'q-confirm');
  assert.equal(preCheckout.ok, true);

  const confirmed = await service.confirmStarPayment({
    payload: order.payload,
    telegramUserId: USER_ID,
    currency: 'XTR',
    totalAmount: 60,
    chargeId: 'telegram-charge-001',
    providerChargeId: 'provider-charge-001'
  });

  assert.deepEqual(confirmed, { ok: true, duplicate: false, credits: 5, addedCredits: 5 });
  const account = await getAccount();
  assert.equal(account.credits, 5);
  assert.equal(account.transactions.filter((item) => item.type === 'purchase').length, 1);
});

test('a repeated Telegram charge is idempotent and cannot be reused for another order', async () => {
  await makeInvoice('starter');
  let data = await readBilling();
  const firstOrder = Object.values(data.orders)[0];
  await service.checkPreCheckout(firstOrder.payload, USER_ID, 'XTR', 60, 'q-001');

  const payment = {
    payload: firstOrder.payload,
    telegramUserId: USER_ID,
    currency: 'XTR',
    totalAmount: 60,
    chargeId: 'telegram-charge-repeat'
  };
  assert.equal((await service.confirmStarPayment(payment)).credits, 5);
  const duplicate = await service.confirmStarPayment(payment);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.credits, 5);
  assert.equal((await getAccount()).credits, 5);

  await makeInvoice('starter', '222222222');
  data = await readBilling();
  const secondOrder = Object.values(data.orders).find((item) => item.telegramUserId === '222222222');
  await service.checkPreCheckout(secondOrder.payload, '222222222', 'XTR', 60, 'q-002');
  const reusedCharge = await service.confirmStarPayment({
    payload: secondOrder.payload,
    telegramUserId: '222222222',
    currency: 'XTR',
    totalAmount: 60,
    chargeId: 'telegram-charge-repeat'
  });
  assert.deepEqual(reusedCharge, { ok: false, error: 'charge_id_already_used' });
  assert.equal((await getAccount('222222222')).credits, 0);
});

test('generation reservations debit one credit once and refund a failed generation', async () => {
  await makeInvoice('starter');
  let data = await readBilling();
  const order = Object.values(data.orders)[0];
  await service.checkPreCheckout(order.payload, USER_ID, 'XTR', 60, 'q-gen');
  await service.confirmStarPayment({
    payload: order.payload,
    telegramUserId: USER_ID,
    currency: 'XTR',
    totalAmount: 60,
    chargeId: 'telegram-charge-generation'
  });

  await updateBilling((state) => {
    getBillingAccount(state, USER_ID).freeUsed = true;
  });

  const reservation = await service.reserveGenerationCredit(USER_ID, 'studio', 'same-request');
  assert.equal(reservation.ok, true);
  assert.equal(reservation.kind, 'credit');
  assert.equal(reservation.credits, 4);

  const duplicate = await service.reserveGenerationCredit(USER_ID, 'studio', 'same-request');
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.reservationId, reservation.reservationId);
  assert.equal((await getAccount()).credits, 4);

  const refund = await service.settleGenerationCredit(reservation.reservationId, false);
  assert.equal(refund.status, 'refunded');
  assert.equal(refund.credits, 5);
  const repeatedRefund = await service.settleGenerationCredit(reservation.reservationId, false);
  assert.equal(repeatedRefund.alreadySettled, true);
  assert.equal((await getAccount()).credits, 5);
});

test('a free generation reservation is restored after failure', async () => {
  const reservation = await service.reserveGenerationCredit('333333333', 'telegram-chat', 'free-attempt');
  assert.equal(reservation.ok, true);
  assert.equal(reservation.kind, 'free');
  assert.equal(reservation.freeAvailable, false);

  const refund = await service.settleGenerationCredit(reservation.reservationId, false);
  assert.equal(refund.freeUsed, false);
  const account = await getAccount('333333333');
  assert.equal(account.freeUsed, false);
});
