import { randomUUID } from 'node:crypto';

export const CREDIT_PACKAGES = [
  { id: 'starter', name: 'Starter', credits: 5, stars: 60, description: '5 VibePhoto generations' },
  { id: 'plus', name: 'Popular', credits: 15, stars: 120, description: '15 VibePhoto generations' },
  { id: 'pro', name: 'Best value', credits: 40, stars: 280, description: '40 VibePhoto generations' }
];

export const BILLING_ORDER_TTL_MS = 60 * 60 * 1000;
export const BILLING_TERMS_VERSION = '2026-12-18';

export function createBillingService({
  updateBilling,
  getBillingAccount,
  isBillingOwner,
  telegramBotApi,
  billingEnabled,
  paymentsEnabled,
  packages = CREDIT_PACKAGES,
  termsVersion = BILLING_TERMS_VERSION,
  orderTtlMs = BILLING_ORDER_TTL_MS
}) {
  if (typeof updateBilling !== 'function' ||
      typeof getBillingAccount !== 'function' ||
      typeof isBillingOwner !== 'function' ||
      typeof telegramBotApi !== 'function') {
    throw new TypeError('Billing service dependencies are incomplete.');
  }

  async function createCreditInvoice(telegramUserId, packageId) {
    if (!billingEnabled || !paymentsEnabled) {
      throw Object.assign(new Error('Покупка кредитов пока не включена. Сначала завершим проверку оплаты.'), { status: 503 });
    }
    const product = packages.find((item) => item.id === packageId);
    if (!product) throw Object.assign(new Error('Неизвестный пакет кредитов.'), { status: 400 });
    if (isBillingOwner(telegramUserId)) {
      throw Object.assign(new Error('У владельца VibePhoto безлимитный доступ.'), { status: 403 });
    }

    const orderId = randomUUID();
    const invoicePayload = `vibephoto_${orderId}`;
    await updateBilling((data) => {
      const account = getBillingAccount(data, telegramUserId);
      if (account.termsAcceptedVersion !== termsVersion) {
        throw Object.assign(new Error('Перед покупкой нужно принять Условия использования.'), { status: 412 });
      }
      data.orders[invoicePayload] = {
        id: orderId,
        payload: invoicePayload,
        telegramUserId: String(telegramUserId),
        packageId: product.id,
        credits: product.credits,
        stars: product.stars,
        status: 'creating',
        createdAt: Date.now(),
        expiresAt: Date.now() + orderTtlMs
      };
    });

    try {
      const invoiceUrl = await telegramBotApi('createInvoiceLink', {
        title: `VibePhoto ${product.credits} credits`,
        description: product.description,
        payload: invoicePayload,
        currency: 'XTR',
        prices: [{ label: `${product.credits} VibePhoto credits`, amount: product.stars }]
      });
      await updateBilling((data) => {
        const order = data.orders[invoicePayload];
        if (order) {
          order.status = 'pending';
          order.invoiceUrl = invoiceUrl;
        }
      });
      return { invoiceUrl, package: product };
    } catch (error) {
      await updateBilling((data) => {
        const order = data.orders[invoicePayload];
        if (order && order.status === 'creating') {
          order.status = 'failed';
          order.error = error.message;
        }
      });
      throw error;
    }
  }

  async function reserveGenerationCredit(telegramUserId, source, requestId = randomUUID()) {
    const userId = String(telegramUserId || '');
    if (!/^\d+$/.test(userId)) return { ok: false, error: 'invalid_user' };
    return updateBilling((data) => {
      const account = getBillingAccount(data, userId);
      const requestKey = `${userId}:${String(requestId)}`;
      const existingId = data.reservationRequests[requestKey];
      if (existingId && data.reservations[existingId]) {
        const existing = data.reservations[existingId];
        return {
          ok: existing.status === 'reserved' || existing.status === 'consumed',
          reservationId: existing.id,
          kind: existing.kind,
          owner: existing.kind === 'owner',
          credits: account.credits,
          freeAvailable: isBillingOwner(userId) ? false : !account.freeUsed,
          duplicate: true
        };
      }

      const owner = isBillingOwner(userId);
      let kind = 'credit';
      if (owner) {
        kind = 'owner';
      } else if (!account.freeUsed) {
        kind = 'free';
        account.freeUsed = true;
      } else if (account.credits > 0) {
        kind = 'credit';
        account.credits -= 1;
      } else {
        return {
          ok: false,
          error: 'insufficient_credits',
          credits: account.credits,
          freeAvailable: false
        };
      }

      const reservationId = randomUUID();
      data.reservations[reservationId] = {
        id: reservationId,
        telegramUserId: userId,
        source: String(source || 'unknown'),
        kind,
        status: 'reserved',
        createdAt: Date.now()
      };
      data.reservationRequests[requestKey] = reservationId;
      account.updatedAt = Date.now();
      return {
        ok: true,
        reservationId,
        kind,
        owner,
        credits: account.credits,
        freeAvailable: owner ? false : !account.freeUsed
      };
    });
  }

  async function settleGenerationCredit(reservationId, succeeded) {
    if (!reservationId) return { ok: true, skipped: true };
    return updateBilling((data) => {
      const reservation = data.reservations[String(reservationId)];
      if (!reservation) return { ok: false, error: 'reservation_not_found' };
      if (reservation.status !== 'reserved') return { ok: true, alreadySettled: true };

      const account = getBillingAccount(data, reservation.telegramUserId);
      const now = Date.now();
      if (succeeded) {
        reservation.status = 'consumed';
        reservation.settledAt = now;
        account.transactions.push({ type: 'generation', source: reservation.source, reservationId: reservation.id, createdAt: now });
      } else {
        if (reservation.kind === 'free') account.freeUsed = false;
        if (reservation.kind === 'credit') account.credits += 1;
        reservation.status = 'refunded';
        reservation.settledAt = now;
        account.transactions.push({ type: 'generation_refund', source: reservation.source, reservationId: reservation.id, createdAt: now });
      }
      account.transactions = account.transactions.slice(-100);
      account.updatedAt = now;
      return { ok: true, status: reservation.status, credits: account.credits, freeUsed: account.freeUsed };
    });
  }

  async function checkPreCheckout(payload, telegramUserId, currency, totalAmount, queryId) {
    return updateBilling((data) => {
      const order = data.orders[String(payload || '')];
      const valid = Boolean(
        billingEnabled && paymentsEnabled &&
        order &&
        order.status === 'pending' &&
        order.telegramUserId === String(telegramUserId || '') &&
        currency === 'XTR' &&
        Number(totalAmount) === Number(order.stars) &&
        Number(order.expiresAt) > Date.now()
      );
      if (!valid) {
        return { ok: false, error: 'Счёт устарел или не соответствует заказу. Закрой его и создай новый.' };
      }
      order.status = 'pre_checkout';
      order.preCheckoutQueryId = String(queryId || '');
      order.preCheckoutAt = Date.now();
      return { ok: true };
    });
  }

  async function confirmStarPayment({ payload, telegramUserId, currency, totalAmount, chargeId, providerChargeId }) {
    const invoicePayload = String(payload || '');
    const userId = String(telegramUserId || '');
    const telegramChargeId = String(chargeId || '');
    if (!invoicePayload || !/^\d+$/.test(userId) || !telegramChargeId) {
      return { ok: false, error: 'payment_data_invalid' };
    }
    return updateBilling((data) => {
      const previousPayload = data.paymentCharges[telegramChargeId];
      if (previousPayload) {
        const previousOrder = data.orders[previousPayload];
        if (previousPayload === invoicePayload && previousOrder?.telegramUserId === userId) {
          const account = getBillingAccount(data, userId);
          return { ok: true, duplicate: true, credits: account.credits, addedCredits: previousOrder.credits };
        }
        return { ok: false, error: 'charge_id_already_used' };
      }

      const order = data.orders[invoicePayload];
      if (!order || order.telegramUserId !== userId || order.status !== 'pre_checkout' ||
          currency !== 'XTR' || Number(totalAmount) !== Number(order.stars)) {
        return { ok: false, error: 'payment_does_not_match_order' };
      }

      const account = getBillingAccount(data, userId);
      const now = Date.now();
      account.credits += Number(order.credits);
      account.updatedAt = now;
      account.transactions.push({
        type: 'purchase',
        orderId: order.id,
        packageId: order.packageId,
        credits: order.credits,
        stars: order.stars,
        telegramPaymentChargeId: telegramChargeId,
        providerPaymentChargeId: String(providerChargeId || ''),
        createdAt: now
      });
      account.transactions = account.transactions.slice(-100);

      order.status = 'paid';
      order.paidAt = now;
      order.telegramPaymentChargeId = telegramChargeId;
      order.providerPaymentChargeId = String(providerChargeId || '');
      data.paymentCharges[telegramChargeId] = invoicePayload;
      return { ok: true, duplicate: false, credits: account.credits, addedCredits: order.credits };
    });
  }

  return {
    createCreditInvoice,
    reserveGenerationCredit,
    settleGenerationCredit,
    checkPreCheckout,
    confirmStarPayment
  };
}
