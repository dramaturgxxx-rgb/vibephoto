import fs from 'node:fs/promises';
import path from 'node:path';

let billingFile = '';
let ownerTelegramIds = new Set();
let state = {
  version: 1,
  accounts: {},
  orders: {},
  reservations: {},
  reservationRequests: {},
  paymentCharges: {}
};
let writeQueue = Promise.resolve();
let loaded = false;

export function configureBilling({ filePath, ownerIds = [] }) {
  billingFile = path.resolve(String(filePath || ''));
  ownerTelegramIds = new Set(
    (Array.isArray(ownerIds) ? ownerIds : String(ownerIds || '').split(','))
      .map((value) => String(value).trim())
      .filter((value) => /^\d+$/.test(value))
  );
}

function normalizeState(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  return {
    version: 1,
    accounts: source.accounts && typeof source.accounts === 'object' ? source.accounts : {},
    orders: source.orders && typeof source.orders === 'object' ? source.orders : {},
    reservations: source.reservations && typeof source.reservations === 'object' ? source.reservations : {},
    reservationRequests: source.reservationRequests && typeof source.reservationRequests === 'object' ? source.reservationRequests : {},
    paymentCharges: source.paymentCharges && typeof source.paymentCharges === 'object' ? source.paymentCharges : {}
  };
}

export async function loadBilling() {
  if (!billingFile) throw new Error('Billing storage path is not configured.');
  try {
    state = normalizeState(JSON.parse(await fs.readFile(billingFile, 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = normalizeState(null);
  }
  loaded = true;
}

async function persistState() {
  await fs.mkdir(path.dirname(billingFile), { recursive: true });
  const temporaryPath = `${billingFile}.tmp`;
  await fs.writeFile(temporaryPath, JSON.stringify(state, null, 2), 'utf8');
  await fs.rename(temporaryPath, billingFile);
}

export async function updateBilling(mutator) {
  if (!loaded) throw new Error('Billing storage has not been loaded.');
  let result;
  const operation = writeQueue.then(async () => {
    result = mutator(state);
    await persistState();
    return result;
  });
  writeQueue = operation.then(() => undefined, (error) => {
    console.error('[billing] persistent write failed:', error.message);
  });
  await operation;
  return result;
}

export async function readBilling() {
  if (!loaded) throw new Error('Billing storage has not been loaded.');
  await writeQueue;
  return structuredClone(state);
}

export function isBillingOwner(telegramUserId) {
  return ownerTelegramIds.has(String(telegramUserId || ''));
}

export function getBillingAccount(data, telegramUserId) {
  const id = String(telegramUserId || '');
  if (!/^\d+$/.test(id)) throw new Error('Invalid Telegram user ID.');
  if (!data.accounts[id]) {
    const now = Date.now();
    data.accounts[id] = {
      telegramUserId: id,
      credits: 0,
      freeUsed: false,
      createdAt: now,
      updatedAt: now,
      transactions: []
    };
  }
  const account = data.accounts[id];
  account.credits = Math.max(0, Math.floor(Number(account.credits) || 0));
  account.freeUsed = Boolean(account.freeUsed);
  if (!Array.isArray(account.transactions)) account.transactions = [];
  return account;
}

export function makeBillingSnapshot(data, telegramUserId) {
  const account = getBillingAccount(data, telegramUserId);
  const owner = isBillingOwner(telegramUserId);
  return {
    telegramUserId: String(telegramUserId),
    owner,
    credits: owner ? null : account.credits,
    freeAvailable: owner ? false : !account.freeUsed,
    freeUsed: owner ? false : account.freeUsed,
    totalAvailable: owner ? null : account.credits + (account.freeUsed ? 0 : 1)
  };
}
