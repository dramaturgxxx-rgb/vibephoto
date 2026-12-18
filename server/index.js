import http from 'node:http';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { configureBilling, loadBilling, updateBilling, readBilling, isBillingOwner, getBillingAccount, makeBillingSnapshot } from './billing.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function loadEnv() {
  try {
    const raw = requireEnvFile();
    for (const line of raw.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!match || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2').trim();
    }
  } catch {}
}
function requireEnvFile() {
  return readFileSync(path.join(rootDir, '.env'), 'utf8');
}
loadEnv();

const PORT = Number(process.env.API_PORT || 3001);
const POLZA_API = 'https://polza.ai/api/v1';
const DEFAULT_MODEL = 'openai/gpt-image-2.5-flare';

const MAX_BODY_BYTES = 45 * 1024 * 1024;
const CREATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TELEGRAM_BOT_TOKEN = String(process.env.VIBEPHOTO_LOGIN_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
const TELEGRAM_BOT_API_BASE = String(process.env.TELEGRAM_BOT_API_BASE || `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`).replace(/\/+$/, '');
const PUBLIC_API_URL = String(process.env.PUBLIC_API_URL || 'https://bot-1796579512-8839-premiumsait-bk-ru.bothost.tech').replace(/\/+$/, '');
const TELEGRAM_GALLERY_DIR = path.join(rootDir, 'data', 'telegram-gallery');
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const SESSION_SIGNING_KEY = TELEGRAM_BOT_TOKEN
  ? createHmac('sha256', 'VibePhotoSessionV1').update(TELEGRAM_BOT_TOKEN).digest()
  : null;
const JOBS_FILE = path.join(rootDir, 'data', 'polza-jobs.json');
const jobs = new Map();
const DOWNLOAD_TICKET_TTL_MS = 5 * 60 * 1000;
const downloadTickets = new Map();
const BILLING_FILE = path.join(rootDir, 'data', 'billing.json');
configureBilling({
  filePath: BILLING_FILE,
  ownerIds: process.env.VIBEPHOTO_OWNER_TELEGRAM_ID || ''
});

const CREDIT_PACKAGES = [
  { id: 'starter', name: 'Starter', credits: 5, stars: 60, description: '5 VibePhoto generations' },
  { id: 'plus', name: 'Popular', credits: 15, stars: 120, description: '15 VibePhoto generations' },
  { id: 'pro', name: 'Best value', credits: 40, stars: 280, description: '40 VibePhoto generations' }
];
const BILLING_ORDER_TTL_MS = 60 * 60 * 1000;
const BILLING_TERMS_VERSION = '2026-12-18';
const BILLING_ENFORCEMENT_ENABLED = String(process.env.VIBEPHOTO_BILLING_ENABLED || '').toLowerCase() === 'true';
const BILLING_PAYMENTS_ENABLED = String(process.env.VIBEPHOTO_PAYMENTS_ENABLED || '').toLowerCase() === 'true';

let jobsWriteQueue = Promise.resolve();

async function loadJobs() {
  try {
    const saved = JSON.parse(await fs.readFile(JOBS_FILE, 'utf8'));
    for (const job of Array.isArray(saved) ? saved : []) {
      if (job?.id && job?.clientId && Date.now() - Number(job.createdAt || 0) < CREATION_TTL_MS) jobs.set(job.id, job);
    }
  } catch {}
}
async function saveJobs() {
  jobsWriteQueue = jobsWriteQueue.then(async () => {
    const now = Date.now();
    for (const [id, job] of jobs) {
      if (now - Number(job.createdAt || 0) >= CREATION_TTL_MS) {
        jobs.delete(id);
        if (job.imageFile && /^[a-f0-9-]+\\.(?:jpg|png|webp)$/i.test(job.imageFile)) {
          await fs.unlink(path.join(TELEGRAM_GALLERY_DIR, job.imageFile)).catch(() => {});
        }
      }
    }
    await fs.mkdir(path.dirname(JOBS_FILE), { recursive: true });
    await fs.writeFile(JOBS_FILE, JSON.stringify([...jobs.values()], null, 2), 'utf8');
  }).catch((error) => console.error('[jobs] save failed:', error.message));
  return jobsWriteQueue;
}
const DEFAULT_FALLBACK_MODEL = 'google/gemini-2.5-flash-image';
const RETRYABLE_POLZA_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

function getPolzaFailureInfo(payload, httpStatus = null) {
  const error = payload?.error && typeof payload.error === 'object'
    ? payload.error
    : (payload?.data?.error && typeof payload.data.error === 'object' ? payload.data.error : {});
  const metadata = error.metadata || payload?.metadata || payload?.data?.metadata || {};
  return {
    httpStatus: Number(httpStatus || payload?.httpStatus || 0) || null,
    code: error.code || payload?.code || payload?.data?.code || null,
    message: error.message || (typeof payload?.error === 'string' ? payload.error : '') || payload?.message || payload?.data?.message || null,
    traceId: error.trace_id || error.traceId || payload?.trace_id || payload?.traceId || payload?.data?.trace_id || null,
    reason: metadata.reason || null,
    raw: metadata.raw || null
  };
}

function isRetryablePolzaFailure(payload, httpStatus = null) {
  const info = getPolzaFailureInfo(payload, httpStatus);
  const status = Number(httpStatus || info.httpStatus || 0);
  const code = String(info.code || '').toUpperCase();
  const reason = String(info.reason || '').toLowerCase();
  const text = (String(info.message || '') + ' ' + String(info.raw || '')).toLowerCase();
  return RETRYABLE_POLZA_HTTP_STATUSES.has(status) ||
    /SERVICE_UNAVAILABLE|RATE_LIMIT|TIMEOUT|UPSTREAM|PROVIDER_UNAVAILABLE|INTERNAL_ERROR/.test(code) ||
    /allprovidersfailed|provider.?unavailable|service.?unavailable/.test(reason) ||
    /all providers.*(failed|unavailable)|temporarily unavailable|timed? ?out|overloaded|rate.?limit|internal server error|internal error|something went wrong|unexpected error|внутренн\w* ошибк\w*|попробуйте позже|ошибка провайдера/.test(text);
}

function formatPolzaFailureInfo(info) {
  if (!info) return '';
  return [
    info.message,
    info.code ? 'code=' + info.code : '',
    info.reason ? 'reason=' + info.reason : '',
    info.raw ? 'details=' + String(info.raw).slice(0, 500) : '',
    info.traceId ? 'traceId=' + info.traceId : ''
  ].filter(Boolean).join(' | ');
}

async function submitPolzaTask(record, model, input) {
  const response = await polzaRequest(`${POLZA_API}/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.POLZA_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ model, async: true, input })
  }, 180000);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = getPolzaFailureInfo(payload, response.status);
    console.error('[polza] Studio generation request rejected', { jobId: record.id, model, ...details });
    const error = new Error(details.message || `Polza AI вернула ошибку (${response.status}).`);
    error.httpStatus = response.status;
    error.polzaDetails = details;
    error.code = details.code || undefined;
    error.reason = details.reason || undefined;
    error.raw = details.raw || undefined;
    error.traceId = details.traceId || undefined;
    throw error;
  }

  if (!payload.id) {
    const imageUrl = payload.data?.url || extractImageUrl(payload);
    if (imageUrl) return { completed: true, imageUrl, model };
    throw new Error(`Polza AI (${model}) не вернула идентификатор задачи.`);
  }

  record.providerTaskId = String(payload.id);
  record.modelUsed = model;
  await saveJobs();
  console.info('[generation] Polza task created; background polling started', {
    jobId: record.id, taskId: record.providerTaskId, model
  });
  return { completed: false, taskId: record.providerTaskId, model };
}

async function completePolzaJob(record, imageUrl, model) {
  record.status = 'completed';
  record.imageUrl = imageUrl;
  record.completedAt = Date.now();
  if (model) record.modelUsed = model;
  delete record.generationInput;
  await saveJobs();
  await settleGenerationCredit(record.billingReservationId, true);
  console.info('[generation] completed', { jobId: record.id, model: record.modelUsed || model || 'unknown' });
}

async function startPolzaFallback(record, primaryFailure) {
  const fallbackModel = String(record.fallbackModel || '').trim();
  if (!fallbackModel || fallbackModel === record.primaryModel || record.fallbackAttempted || !record.generationInput) {
    return null;
  }

  record.fallbackAttempted = true;
  record.modelUsed = fallbackModel;
  await saveJobs();
  console.warn('[generation] primary model unavailable; switching to fallback', {
    jobId: record.id,
    primaryModel: record.primaryModel,
    fallbackModel,
    reason: getPolzaFailureInfo(primaryFailure, primaryFailure?.httpStatus || null)
  });

  return submitPolzaTask(record, fallbackModel, record.generationInput);
}

async function failPolzaJob(record, message, status = 'failed') {
  record.status = status;
  record.error = message || 'Polza не смогла завершить генерацию.';
  delete record.generationInput;
  await saveJobs();
  await settleGenerationCredit(record.billingReservationId, false);
  console.error('[generation] task failed; reserved credit refunded', {
    jobId: record.id,
    model: record.modelUsed || record.primaryModel || null,
    fallbackAttempted: Boolean(record.fallbackAttempted),
    message: record.error
  });
}

async function resumePolzaJob(record) {
  const apiKey = process.env.POLZA_API_KEY;
  let polzaTaskId = record?.providerTaskId || record?.id;
  if (!apiKey || !polzaTaskId || record.status !== 'processing') return;
  console.info('[jobs] polling Polza task', { jobId: record.id, taskId: polzaTaskId, model: record.modelUsed || record.primaryModel });
  let failures = 0;
  while (Date.now() - Number(record.createdAt) < CREATION_TTL_MS && record.status === 'processing') {
    try {
      const response = await polzaRequest(`${POLZA_API}/media/${encodeURIComponent(polzaTaskId)}`, { headers: { Authorization: `Bearer ${apiKey}` } }, 30000);
      if (!response.ok) throw new Error(`Polza status ${response.status}`);
      const data = await response.json().catch(() => ({}));
      failures = 0;
      const status = getJobStatus(data);
      if (['completed', 'succeeded', 'success'].includes(status)) {
        const imageUrl = extractImageUrl(data);
        if (imageUrl) {
          await completePolzaJob(record, imageUrl, record.modelUsed || record.primaryModel);
          return;
        }
      }
      if (status === 'failed') {
        const failureInfo = getPolzaFailureInfo(data);
        if (record.fallbackAttempted) {
          console.error('[polza] fallback model task failed', {
            jobId: record.id,
            taskId: polzaTaskId,
            model: record.modelUsed || record.fallbackModel,
            failure: failureInfo
          });
        }

        if (isRetryablePolzaFailure(data) && !record.fallbackAttempted) {
          try {
            const fallback = await startPolzaFallback(record, data);
            if (fallback) {
              if (fallback.completed) {
                await completePolzaJob(record, fallback.imageUrl, fallback.model);
                return;
              }
              polzaTaskId = fallback.taskId;
              failures = 0;
              continue;
            }
          } catch (fallbackError) {
            const fallbackInfo = fallbackError.polzaDetails || {
              httpStatus: fallbackError.httpStatus || null,
              code: fallbackError.code || null,
              message: fallbackError.message || String(fallbackError),
              traceId: fallbackError.traceId || null,
              reason: fallbackError.reason || null,
              raw: fallbackError.raw || null
            };
            console.error('[polza] fallback submission rejected', {
              jobId: record.id,
              model: record.fallbackModel,
              failure: fallbackInfo
            });
            await failPolzaJob(
              record,
              'Основная модель завершилась ошибкой. Резервная модель тоже не смогла создать изображение: ' +
                (formatPolzaFailureInfo(fallbackInfo) || fallbackError.message)
            );
            return;
          }
        }
        await failPolzaJob(record, formatPolzaFailureInfo(failureInfo) || 'Polza не смогла завершить генерацию.');
        return;
      }
      if (['cancelled', 'canceled'].includes(status)) {
        await failPolzaJob(record, data.error?.message || data.message || 'Генерация была отменена.');
        return;
      }
    } catch (error) {
      failures += 1;
      console.warn('[jobs] resume polling failed; retrying same task', {
        jobId: record.id, taskId: polzaTaskId, attempt: failures, message: error.message
      });
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(20000, 4000 + failures * 2000)));
  }
  if (record.status === 'processing') {
    await failPolzaJob(record, 'Истекло время ожидания генерации.', 'expired');
  }
}


async function telegramBotApi(method, payload) {
  if (!TELEGRAM_BOT_TOKEN) throw new Error('Telegram bot token is not configured.');
  const response = await fetch(`${TELEGRAM_BOT_API_BASE}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) {
    throw new Error(result.description || `Telegram ${method} failed (${response.status}).`);
  }
  return result.result;
}

async function createCreditInvoice(telegramUserId, packageId) {
  if (!BILLING_ENFORCEMENT_ENABLED || !BILLING_PAYMENTS_ENABLED) {
    throw Object.assign(new Error('Покупка кредитов пока не включена. Сначала завершим проверку оплаты.'), { status: 503 });
  }
  const product = CREDIT_PACKAGES.find((item) => item.id === packageId);
  if (!product) throw Object.assign(new Error('Неизвестный пакет кредитов.'), { status: 400 });
  if (isBillingOwner(telegramUserId)) {
    throw Object.assign(new Error('У владельца VibePhoto безлимитный доступ.'), { status: 403 });
  }

  const orderId = randomUUID();
  const invoicePayload = `vibephoto_${orderId}`;
  await updateBilling((data) => {
    const account = getBillingAccount(data, telegramUserId);
    if (account.termsAcceptedVersion !== BILLING_TERMS_VERSION) {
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
      expiresAt: Date.now() + BILLING_ORDER_TTL_MS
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
      BILLING_ENFORCEMENT_ENABLED && BILLING_PAYMENTS_ENABLED &&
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

function publicJob(job) {
  return { id: job.id, clientId: job.clientId, status: job.status, imageUrl: job.imageUrl || null,
    template: job.template || null, prompt: job.prompt || '', source: job.source || 'studio',
    createdAt: job.createdAt, error: job.error || null };
}


// Keep in sync with COUPLE_TEMPLATE_IDS in src/App.jsx.
const COUPLE_TEMPLATE_IDS = new Set([
  'tpl-021', 'tpl-022', 'tpl-023', 'tpl-024', 'tpl-025',
  'tpl-026', 'tpl-027', 'tpl-028', 'tpl-091', 'tpl-092',
  'tpl-085', 'tpl-086', 'tpl-087'
]);

function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function verifyTelegramInitData(initData) {
  if (!TELEGRAM_BOT_TOKEN) return { user: null, reason: 'token_missing' };
  if (typeof initData !== 'string' || !initData) return { user: null, reason: 'init_data_missing' };

  const params = new URLSearchParams(initData);
  const receivedHash = params.get('hash') || '';
  if (!/^[a-f0-9]{64}$/i.test(receivedHash)) return { user: null, reason: 'hash_missing_or_invalid' };

  const authDate = Number(params.get('auth_date'));
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate > nowSeconds + 60 || nowSeconds - authDate > 24 * 60 * 60) {
    return { user: null, reason: 'init_data_expired' };
  }

  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = createHmac('sha256', 'WebAppData').update(TELEGRAM_BOT_TOKEN).digest();
  const calculatedHash = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  if (!constantTimeEqual(calculatedHash.toLowerCase(), receivedHash.toLowerCase())) {
    return { user: null, reason: 'signature_mismatch' };
  }

  try {
    const user = JSON.parse(params.get('user') || 'null');
    if (!user || !/^\d+$/.test(String(user.id || ''))) return { user: null, reason: 'user_missing' };
    return {
      user: {
        id: String(user.id),
        firstName: String(user.first_name || ''),
        lastName: String(user.last_name || ''),
        username: String(user.username || ''),
        photoUrl: typeof user.photo_url === 'string' ? user.photo_url : '',
        languageCode: String(user.language_code || '')
      },
      reason: null
    };
  } catch {
    return { user: null, reason: 'user_invalid' };
  }
}
function issueTelegramSession(user) {
  const payload = {
    ...user,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', SESSION_SIGNING_KEY).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function getTelegramSession(req) {
  if (!SESSION_SIGNING_KEY) return null;
  const authorization = String(req.headers.authorization || '');
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const [encoded, suppliedSignature, extra] = match[1].split('.');
  if (!encoded || !suppliedSignature || extra) return null;
  const expectedSignature = createHmac('sha256', SESSION_SIGNING_KEY).update(encoded).digest('base64url');
  if (!constantTimeEqual(expectedSignature, suppliedSignature)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!/^\d+$/.test(String(payload.sub || payload.id || '')) || Number(payload.exp) <= Math.floor(Date.now() / 1000)) return null;
    return {
      id: String(payload.sub || payload.id),
      firstName: String(payload.firstName || ''),
      lastName: String(payload.lastName || ''),
      username: String(payload.username || ''),
      photoUrl: typeof payload.photoUrl === 'string' ? payload.photoUrl : '',
      languageCode: String(payload.languageCode || '')
    };
  } catch {
    return null;
  }
}

function hasTelegramBotAuthorization(req) {
  const authorization = String(req.headers.authorization || '');
  return Boolean(TELEGRAM_BOT_TOKEN && constantTimeEqual(authorization, `Bearer ${TELEGRAM_BOT_TOKEN}`));
}

const json = (res, status, data) => {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin'
  };
  if (res.__vibePhotoAllowedOrigin) {
    headers['Access-Control-Allow-Origin'] = res.__vibePhotoAllowedOrigin;
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
};

async function sendImageAttachment(res, imageUrl, fileName) {
  let source;
  try {
    source = new URL(imageUrl);
  } catch {
    return json(res, 400, { error: 'Некорректная ссылка на изображение.' });
  }
  if (source.protocol !== 'https:') {
    return json(res, 400, { error: 'Разрешены только HTTPS-ссылки на изображения.' });
  }

  const imageResponse = await fetch(source.href, { redirect: 'follow' });
  if (!imageResponse.ok) {
    return json(res, 502, { error: `Не удалось получить изображение от провайдера (${imageResponse.status}).` });
  }
  const finalUrl = new URL(imageResponse.url || source.href);
  if (finalUrl.protocol !== 'https:') {
    return json(res, 502, { error: 'Провайдер вернул небезопасную ссылку.' });
  }

  const contentType = String(imageResponse.headers.get('content-type') || '').split(';')[0].toLowerCase();
  if (!contentType.startsWith('image/')) {
    return json(res, 502, { error: 'Провайдер вернул файл, который не является изображением.' });
  }
  const declaredLength = Number(imageResponse.headers.get('content-length') || 0);
  if (declaredLength > 30 * 1024 * 1024) {
    return json(res, 413, { error: 'Изображение слишком большое для скачивания.' });
  }
  const bytes = Buffer.from(await imageResponse.arrayBuffer());
  if (!bytes.length || bytes.length > 30 * 1024 * 1024) {
    return json(res, 413, { error: 'Изображение пустое или превышает 30 МБ.' });
  }

  const extension = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : contentType === 'image/jpeg' ? 'jpg' : 'img';
  const safeFileName = /^[a-zA-Z0-9._-]+$/.test(String(fileName || '')) ? fileName : `vibephoto-${Date.now()}.${extension}`;
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': bytes.length,
    'Content-Disposition': `attachment; filename="${safeFileName}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin',
    ...(res.__vibePhotoAllowedOrigin ? { 'Access-Control-Allow-Origin': res.__vibePhotoAllowedOrigin } : {})
  });
  return res.end(bytes);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Запрос слишком большой. Максимум — 15 МБ на каждую фотографию.'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Некорректный формат запроса.'), { status: 400 });
  }
}

function makePrompt(template, language, isCouple = false, aspectRatio = '3:4') {
  const title = template.name?.en || 'Creative portrait';
  const description = template.description?.en || '';
  const guideReferenceNumber = isCouple ? '3' : '2';
  const orientationInstruction = {
    '4:3': 'LANDSCAPE OUTPUT: create a clearly horizontal 4:3 photograph. The image width MUST be greater than its height. Do not output a vertical or portrait image. This requested output framing takes priority over the shape of all reference images.',
    '1:1': 'SQUARE OUTPUT: create a true 1:1 square photograph. Width and height must be equal.',
    '3:4': 'PORTRAIT OUTPUT: create a clearly vertical 3:4 photograph. The image height MUST be greater than its width.'
  }[aspectRatio] || 'Create the requested aspect ratio.';

  const identityInstructions = isCouple
    ? [
        'IDENTITY REFERENCE ORDER IS CRITICAL: reference image 1 is PERSON ONE. Reference image 2 is PERSON TWO. Both are real identity sources and BOTH MUST be used.',
        'Reference image 3 is the TEMPLATE STYLE GUIDE ONLY. It is included only to show the scene, pose, wardrobe direction, lighting, camera angle and atmosphere. The people and faces visible in reference image 3 are fictional placeholders. DO NOT use, preserve, reproduce, or blend either placeholder face or identity into the final image.',
        'Replace EVERY person shown in the template style guide with the two people from reference images 1 and 2. The final image must contain PERSON ONE from image 1 AND PERSON TWO from image 2, both clearly recognizable. Do not leave any original template model unchanged. Do not turn one uploaded person into both people. Do not omit either uploaded person. Do not merge their faces.',
        'Keep each uploaded person’s own facial structure, skin tone, age range, hair and recognizable identity. Assign the identities according to the scene roles, not according to the placeholder models’ faces.',
        template.category === 'Animation & Cartoon'
          ? 'CARTOON COUPLE MODE: turn BOTH uploaded people into characters in the selected cartoon style. Both uploaded identities must be represented together. Do not make a single-person portrait. The style reference controls illustration style and scene only, never character identity.'
          : 'PHOTOGRAPHIC COUPLE MODE: create both uploaded people together as a believable real-life couple. The style reference controls scene and pose only, never identity.'
      ]
    : [
        'Reference image 1 is the real person whose identity must be preserved. Reference image 2, when present, is only a visual guide for styling, wardrobe, lighting, composition and atmosphere. Never copy the face or identity of the person in the style reference.',
        'Preserve the first person’s recognizable facial identity, facial structure, skin tone, age range and natural proportions. The result must clearly depict the same person.'
      ];

  const cityLoveInstruction = template.id === 'tpl-027'
    ? 'CITY LOVE SCENE DIRECTION: recreate the playful piggyback couple pose from the style guide on a vibrant neon-lit city street at night. The wife from reference image 1 is the woman riding on her husband’s back; the husband from reference image 2 is the man carrying her. Both faces must come exclusively from their respective uploaded identity photos. The male placeholder/model from the style guide must be completely replaced by the husband from image 2; the female placeholder/model must be completely replaced by the wife from image 1.'
    : '';

  // These two concepts depend on distinctive lettering that is visibly part of
  // their supplied style-guide image. Keep the lettering inside the generated image.
  const sceneReplacementInstruction = template.id === 'tpl-050'
    ? 'ICE CREAM TROUBLE — STRICT SUBJECT REPLACEMENT: the preview shows ONE solo person, a curly-haired man in a dark jacket and red bandana, holding and licking a melting pink ice-cream cone. Replace that man completely with the ONE person from uploaded reference image 1. If the uploaded person is a woman, the final subject must be that same woman, not a man. She must occupy the original man’s exact position and perform the same ice-cream action, with the same jacket/bandana styling, cone, market background, camera framing and playful expression adapted naturally to her face. The original male model must disappear completely. Do NOT place the uploaded woman beside, in front of, behind, or next to the original man. Do NOT create a couple, companion, second face, or any other human. Final result: one person only, replacing the preview model.'
    : template.id === 'tpl-054'
      ? 'OFFICE CHAOS — STRICT IDENTITY REPLACEMENT: template reference image 2 shows one fictional woman taking a close-up office selfie on the LEFT and one raccoon coworker wearing a headset and tie on the RIGHT. Completely replace ONLY the woman’s face and personal identity with the person from uploaded reference image 1. The final woman must be recognizably the uploaded person, not the woman in the preview. Keep the same selfie angle, head position, expression direction, office outfit, laptop, office background, desk and “Team Work” mug. Keep the same raccoon as a raccoon, in its headset and tie, at the computer; do not turn it into a person or remove it. Exactly one human (the uploaded person) and the same one raccoon must remain. The template preview is a scene guide only: never return the untouched preview or copy its woman’s face. If the uploaded person is male, the final human subject must be that same man.'
      : '';

  const signatureDesignInstruction = template.id === 'tpl-001'
    ? 'VOGUE COVER — REQUIRED COVER DESIGN: reproduce a genuine premium fashion-magazine FRONT COVER, not a plain fashion portrait. The exact word “VOGUE” must appear as large, correctly spelled, elegant high-contrast serif masthead lettering across the TOP of the image, in the same prominent position and scale as the style guide. Keep the person in front of/overlapping the lower part of the masthead where the guide shows this. Recreate the cover layout from the style guide: editorial cover lines arranged around the subject, small issue/date detail near the upper side, refined luxury typography, balanced margins. The visible masthead and cover lines must be rendered as part of the image itself. Do not omit, replace, misspell, crop, or obscure VOGUE. Do not turn this into an ordinary couple portrait or an image without magazine typography.'
    : template.id === 'tpl-085'
      ? 'LOVE IS… — REQUIRED SIGNATURE DESIGN: recreate the recognizable “Love Is…” illustrated comic-card design shown in the style guide. The exact words “Love Is…” must be clearly visible as large, dark, playful retro lettering at the TOP of the image, matching the reference placement and style. Keep the warm textured paper, hand-drawn black outlines, romantic heart motif, sweet cartoon couple scene and storybook composition from the guide. The words must be drawn into the illustration itself, not omitted, replaced, misspelled, cropped, or moved outside the image.'
      : '';

  const isCartoon = template.category === 'Animation & Cartoon';
  const creationStyle = isCartoon
    ? isCouple
      ? `Create a polished, expressive cartoon illustration featuring exactly the two uploaded people in the visual direction of "${title}". Preserve both recognizable identities while translating them into the selected cartoon style.`
      : `Create a polished, expressive cartoon illustration featuring exactly ONE uploaded person in the visual direction of "${title}". Replace the single main character from the template with the uploaded person; do not add another human.`
    : isCouple
      ? `Create a high-quality photorealistic couple photograph featuring exactly the two uploaded people in the visual direction of "${title}".`
      : `Create a high-quality photorealistic SINGLE-PERSON portrait featuring exactly ONE uploaded person in the visual direction of "${title}". The uploaded person replaces the template's main model; this is not a couple photograph.`;

  return [
    creationStyle,
    description,
    ...identityInstructions,
    cityLoveInstruction,
    `TEMPLATE MATCHING IS A CORE REQUIREMENT: treat reference image ${guideReferenceNumber} as the design brief, not merely loose inspiration. Recreate its recognizable visual concept as closely as possible: overall composition, camera framing, subject placement, pose, number and type of visible people/animals, clothing, accessories, props, background, color palette, lighting, illustration/photography medium, decorative elements and visual hierarchy. The selected template preview is what the user expects to receive.`,
    `NON-HUMAN SUBJECTS ARE NOT PART OF IDENTITY REPLACEMENT — HARD REQUIREMENT: replace only the human identity or identities using the uploaded photo(s). Preserve every animal and every other non-human subject already visible in the template reference. The uploaded person takes the place of the template's human model; they do not take the place of, cover, remove, or replace an animal.`,
    `ANIMAL AND PET PRESERVATION — HARD REQUIREMENT: inspect reference image ${guideReferenceNumber} for dogs, cats, birds, horses, wildlife, or any other animals. If an animal appears anywhere in the reference, it is an intentional part of the scene and MUST remain in the final image. Preserve the same animal species, count, recognizable appearance, approximate size, position, pose, direction, accessories, and interaction with the person as closely as possible. Never omit, crop out, replace, duplicate, merge, or transform an animal into an object. Animals are not people and do NOT count toward the single-human or couple human count. For example, a single-person portrait with a dog must remain exactly one uploaded human together with the dog.`,
    `UPLOADED PERSON — GENDER AND APPEARANCE ADAPTATION: the uploaded photo determines the identity and the person's visible gender presentation in the final image, not the gender presentation of the model shown in the template. If the template preview shows a woman and the uploaded person is a man, create that same scene with the uploaded man as its main subject; if the preview shows a man and the uploaded person is a woman, create it with the uploaded woman. Preserve the uploaded person's recognizable face, natural body proportions, and visible gender presentation. Adapt gender-coded styling such as hairstyle, facial hair, makeup, and clothing into a natural equivalent for the uploaded person while keeping the template's overall wardrobe concept, color palette, pose, action, framing, and atmosphere. Do not change the uploaded person's apparent gender to match the template model, and do not add another human. Follow an explicit user request if they ask for a different presentation.`,
    `SCENE AND PROP CONTINUITY: keep the reference's meaningful non-human details, including cups, mugs, food, gifts, furniture, vehicles, decorations, holiday objects, and background features. Do not simplify the scene into a generic portrait. In particular, preserve any animal shown beside, held by, or interacting with the person.`,
    'Do not invent a different scene or replace the selected concept with a generic portrait. Do not add unrequested people, partners, animals, props, costumes, or story elements. Preserve distinctive objects and secondary subjects that are visibly part of the guide. Keep the same number of people and animals as the guide, while replacing only the human identities with the uploaded person or people.',
    'If the style guide contains visible words, a title, masthead, logo-like title treatment, caption, or other designed lettering that is integral to the selected concept, reproduce that visible wording and its placement as accurately and legibly as possible as part of the generated image. Do not silently remove signature typography. Do not invent extra wording that is not visible in the guide.',
    signatureDesignInstruction,
    sceneReplacementInstruction,
    isCouple
      ? 'Show exactly the two uploaded people together, replacing the two human identities in the style guide while retaining the guide’s pose, relationship, framing and scene. Keep both uploaded faces visible enough to recognize. Do not add a third person or substitute a new romantic partner.'
      : 'SINGLE-PERSON TEMPLATE — EXACTLY ONE HUMAN: the final image must contain one human being total: the person from uploaded reference image 1. The uploaded person is a REPLACEMENT for the primary human model in the template preview, never an additional participant. Transfer the uploaded identity onto the preview model’s existing role, position, body pose and action. Remove the preview model’s original face and identity completely; do not retain the original model as another person. Do not add a partner, couple, companion, second model, background person, duplicate, reflection, extra face, or any other human figure. If the preview contains multiple people, keep only its primary subject and remove all other humans while preserving non-human props, animals and design elements. For Vogue Cover (tpl-001), create a solo cover portrait of the uploaded person only. Match the guide’s pose and framing. Keep anatomy realistic, hands natural, eyes aligned and face undistorted.',
    'IDENTITY REPLACEMENT — FINAL OVERRIDE: the uploaded identity must occupy the exact primary-subject role already present in the template. Never interpret the uploaded person as a new person to insert into the scene. In a one-photo request, replace the template model; do not preserve that model alongside the uploaded identity. Follow the required human count exactly.',
    'The template guide controls the visual design, scene and styling, but never anyone’s identity. Uploaded photo(s) control identity only.',
    orientationInstruction,
    `The final output aspect ratio is exactly ${aspectRatio}. Compose all important subjects fully inside that frame; do not crop or rotate the requested orientation.`
  ].filter(Boolean).join('\n\n');
}
async function polzaRequest(url, options, timeoutMs = 180000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}


function getJobStatus(job) {
  return String(job?.status || job?.data?.status || '').toLowerCase();
}

function extractImageUrl(value, depth = 0, seen = new Set()) {
  if (!value || depth > 8 || typeof value !== 'object' || seen.has(value)) return null;
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string' && /^https?:\/\//i.test(item)) return item;
      const found = extractImageUrl(item, depth + 1, seen);
      if (found) return found;
    }
    return null;
  }

  // Check explicit URL fields first.
  for (const key of ['url', 'image_url', 'imageUrl', 'download_url', 'downloadUrl']) {
    const candidate = value[key];
    if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) return candidate;
  }

  // Polza/provider responses may wrap outputs in data, result, images, or outputs.
  for (const key of ['outputs', 'images', 'output', 'result', 'data', 'artifacts', 'files']) {
    if (value[key] !== undefined) {
      const found = extractImageUrl(value[key], depth + 1, seen);
      if (found) return found;
    }
  }

  return null;
}

const EMBEDDED_TEMPLATE_CATALOG_JSON = "{\n  \"catalogVersion\": \"1.0\",\n  \"templateCount\": 90,\n  \"categories\": [\n    {\n      \"id\": \"fashion-beauty\",\n      \"title\": \"Fashion & Beauty\",\n      \"titleRu\": \"Мода и красота\",\n      \"templateCount\": 10\n    },\n    {\n      \"id\": \"luxury-lifestyle\",\n      \"title\": \"Luxury & Lifestyle\",\n      \"titleRu\": \"Роскошь и образ жизни\",\n      \"templateCount\": 10\n    },\n    {\n      \"id\": \"romantic-couples\",\n      \"title\": \"Romantic & Couples\",\n      \"titleRu\": \"Романтика и пары\",\n      \"templateCount\": 10\n    },\n    {\n      \"id\": \"holidays-events\",\n      \"title\": \"Holidays & Events\",\n      \"titleRu\": \"Праздники и события\",\n      \"templateCount\": 12\n    },\n    {\n      \"id\": \"fantasy-cinematic\",\n      \"title\": \"Fantasy & Cinematic\",\n      \"titleRu\": \"Фэнтези и кино\",\n      \"templateCount\": 10\n    },\n    {\n      \"id\": \"fun-wtf\",\n      \"title\": \"Funny & WTF\",\n      \"titleRu\": \"Юмор и безумие\",\n      \"templateCount\": 9\n    },\n    {\n      \"id\": \"vintage-retro\",\n      \"title\": \"Vintage & Retro\",\n      \"titleRu\": \"Винтаж и ретро\",\n      \"templateCount\": 7\n    },\n    {\n      \"id\": \"travel-adventure\",\n      \"title\": \"Travel & Adventure\",\n      \"titleRu\": \"Путешествия и приключения\",\n      \"templateCount\": 6\n    },\n    {\n      \"id\": \"career-professional\",\n      \"title\": \"Career & Professional\",\n      \"titleRu\": \"Карьера и профессии\",\n      \"templateCount\": 5\n    },\n    {\n      \"id\": \"art-creative\",\n      \"title\": \"Art & Creative\",\n      \"titleRu\": \"Искусство и творчество\",\n      \"templateCount\": 6\n    },\n    {\n      \"id\": \"animation-cartoon\",\n      \"title\": \"Animation & Cartoon\",\n      \"titleRu\": \"Анимация и мультфильмы\",\n      \"templateCount\": 5\n    }\n  ],\n  \"templates\": [\n    {\n      \"id\": \"tpl-001\",\n      \"name\": {\n        \"en\": \"Vogue Cover\",\n        \"ru\": \"Обложка Vogue\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/vogue-cover.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Vogue Cover look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Обложка Vogue». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-002\",\n      \"name\": {\n        \"en\": \"Beauty Icon\",\n        \"ru\": \"Икона красоты\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/beauty-icon.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Beauty Icon look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Икона красоты». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-003\",\n      \"name\": {\n        \"en\": \"Street Fashion\",\n        \"ru\": \"Уличная мода\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/street-fashion.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Street Fashion look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Уличная мода». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-004\",\n      \"name\": {\n        \"en\": \"Black & White\",\n        \"ru\": \"Чёрно-белый портрет\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/black-and-white.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Black & White look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Чёрно-белый портрет». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-005\",\n      \"name\": {\n        \"en\": \"Red Carpet\",\n        \"ru\": \"Красная дорожка\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/red-carpet.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Red Carpet look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Красная дорожка». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-006\",\n      \"name\": {\n        \"en\": \"Old Money\",\n        \"ru\": \"Тихая роскошь\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/old-money.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Old Money look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Тихая роскошь». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-007\",\n      \"name\": {\n        \"en\": \"Future Fashion\",\n        \"ru\": \"Мода будущего\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/future-fashion.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Future Fashion look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Мода будущего». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-008\",\n      \"name\": {\n        \"en\": \"Fashion Editorial\",\n        \"ru\": \"Модная фотосессия\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/fashion-editorial.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Fashion Editorial look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Модная фотосессия». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-009\",\n      \"name\": {\n        \"en\": \"Studio Glam\",\n        \"ru\": \"Студийный гламур\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/009-studio-glam.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Studio Glam look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Студийный гламур». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-010\",\n      \"name\": {\n        \"en\": \"Winter Chic\",\n        \"ru\": \"Зимний шик\"\n      },\n      \"category\": \"Fashion & Beauty\",\n      \"categoryRu\": \"Мода и красота\",\n      \"preview\": \"/templates/previews/010-winter-chic.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Winter Chic look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Зимний шик». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-011\",\n      \"name\": {\n        \"en\": \"Private Jet\",\n        \"ru\": \"Частный самолёт\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/private-jet.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Private Jet look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Частный самолёт». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-012\",\n      \"name\": {\n        \"en\": \"Yacht Life\",\n        \"ru\": \"Жизнь на яхте\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/yacht-life.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Yacht Life look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Жизнь на яхте». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-013\",\n      \"name\": {\n        \"en\": \"Luxury Hotel\",\n        \"ru\": \"Роскошный отель\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/013-luxury-hotel.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Luxury Hotel look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Роскошный отель». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-014\",\n      \"name\": {\n        \"en\": \"Millionaire Lifestyle\",\n        \"ru\": \"Стиль миллионера\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/014-millionaire-lifestyle.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Millionaire Lifestyle look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Стиль миллионера». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-015\",\n      \"name\": {\n        \"en\": \"Sports Car\",\n        \"ru\": \"Спортивный автомобиль\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/015-sports-car.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Sports Car look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Спортивный автомобиль». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-016\",\n      \"name\": {\n        \"en\": \"Penthouse View\",\n        \"ru\": \"Пентхаус с видом\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/016-penthouse-view.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Penthouse View look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Пентхаус с видом». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-017\",\n      \"name\": {\n        \"en\": \"Luxury Shopping\",\n        \"ru\": \"Роскошный шопинг\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/017-luxury-shopping.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Luxury Shopping look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Роскошный шопинг». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-018\",\n      \"name\": {\n        \"en\": \"Champagne Evening\",\n        \"ru\": \"Вечер в роскоши\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/018-champagne-evening.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Champagne Evening look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Вечер в роскоши». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-019\",\n      \"name\": {\n        \"en\": \"VIP Party\",\n        \"ru\": \"VIP-вечеринка\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/019-vip-party.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the VIP Party look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «VIP-вечеринка». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-020\",\n      \"name\": {\n        \"en\": \"Luxury Vacation\",\n        \"ru\": \"Элитный отдых\"\n      },\n      \"category\": \"Luxury & Lifestyle\",\n      \"categoryRu\": \"Роскошь и образ жизни\",\n      \"preview\": \"/templates/previews/020-luxury-vacation.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Luxury Vacation look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Элитный отдых». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-021\",\n      \"name\": {\n        \"en\": \"Paris Romance\",\n        \"ru\": \"Парижский роман\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/021-paris-romance.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A romantic stroll through Paris at golden hour.\",\n        \"ru\": \"Романтическая прогулка по Парижу в золотой час.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-022\",\n      \"name\": {\n        \"en\": \"Sunset Couple\",\n        \"ru\": \"Пара на закате\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/022-sunset-couple.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A tender seaside moment as the sun sets.\",\n        \"ru\": \"Нежный момент у моря на закате.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-023\",\n      \"name\": {\n        \"en\": \"Wedding Romance\",\n        \"ru\": \"Свадебная романтика\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/023-wedding-romance.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A joyful newlywed moment beneath a flower arch.\",\n        \"ru\": \"Счастливый момент молодожёнов под цветочной аркой.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-024\",\n      \"name\": {\n        \"en\": \"Travel Together\",\n        \"ru\": \"Путешествуем вместе\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/030-travel-together.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"An adventurous couple's getaway in the mountains.\",\n        \"ru\": \"Совместное приключение пары в горах.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-025\",\n      \"name\": {\n        \"en\": \"Cozy Moments\",\n        \"ru\": \"Уютные моменты\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/031-cozy-moments.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A cozy evening together by the fireplace.\",\n        \"ru\": \"Уютный вечер вдвоём у камина.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-026\",\n      \"name\": {\n        \"en\": \"Romantic Dinner\",\n        \"ru\": \"Романтический ужин\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/029-romantic-dinner.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"An intimate candlelit dinner for two.\",\n        \"ru\": \"Уютный ужин при свечах для двоих.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-027\",\n      \"name\": {\n        \"en\": \"City Love\",\n        \"ru\": \"Любовь в большом городе\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/032-city-love.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A playful couple's moment in a vibrant city at night.\",\n        \"ru\": \"Игривый момент пары в ярком ночном городе.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-028\",\n      \"name\": {\n        \"en\": \"Rainy Day Romance\",\n        \"ru\": \"Романтика дождливого дня\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/033-rainy-day-romance.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A couple sharing one umbrella on a glowing rainy street.\",\n        \"ru\": \"Пара под одним зонтом на сияющей после дождя улице.\"\n      },\n      \"status\": \"preview-pending\"\n    },\n    {\n      \"id\": \"tpl-029\",\n      \"name\": {\n        \"en\": \"Birthday Star\",\n        \"ru\": \"Звезда дня рождения\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/029-birthday-star.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A glamorous birthday celebration with cake, balloons and sparkling lights.\",\n        \"ru\": \"Праздничная фотосессия с тортом, шарами и сияющими огнями.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-030\",\n      \"name\": {\n        \"en\": \"Christmas Magic\",\n        \"ru\": \"Рождественская магия\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/030-christmas-magic.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A cozy Christmas portrait beside a glowing tree and fireplace.\",\n        \"ru\": \"Уютный рождественский портрет у нарядной ёлки и камина.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-031\",\n      \"name\": {\n        \"en\": \"New Year Glam\",\n        \"ru\": \"Новогодний гламур\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/031-new-year-glam.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A glamorous New Year celebration with fireworks and golden sparkle.\",\n        \"ru\": \"Новогодний образ с фейерверками и золотым сиянием.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-032\",\n      \"name\": {\n        \"en\": \"Halloween Night\",\n        \"ru\": \"Ночь Хэллоуина\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/032-halloween-night.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A playful Halloween portrait with a witch hat and glowing pumpkin.\",\n        \"ru\": \"Яркий образ на Хэллоуин с ведьминской шляпой и светящейся тыквой.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-033\",\n      \"name\": {\n        \"en\": \"Valentine's Day\",\n        \"ru\": \"День влюблённых\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/033-valentine-s-day.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A festive Valentine portrait with roses, hearts and warm lights.\",\n        \"ru\": \"Праздничный образ ко Дню влюблённых с розами, сердцами и огнями.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-034\",\n      \"name\": {\n        \"en\": \"Summer Party\",\n        \"ru\": \"Летняя вечеринка\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/034-summer-party.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A lively summer pool party at golden hour with friends, tropical colors and festive lights.\",\n        \"ru\": \"Летняя вечеринка у бассейна на закате, друзья, тропические цвета и праздничные огни.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-035\",\n      \"name\": {\n        \"en\": \"Wedding Guest\",\n        \"ru\": \"Гость на свадьбе\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/035-wedding-guest.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"An elegant wedding guest portrait at a candlelit reception with a floral arch.\",\n        \"ru\": \"Элегантный образ гостя на свадьбе среди цветов и мягкого света свечей.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-036\",\n      \"name\": {\n        \"en\": \"Graduation Day\",\n        \"ru\": \"Выпускной\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/036-graduation-day.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A proud graduation portrait with cap, diploma and a bouquet.\",\n        \"ru\": \"Портрет выпускника с мантией, дипломом и букетом.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-037\",\n      \"name\": {\n        \"en\": \"Festival Vibes\",\n        \"ru\": \"Фестиваль\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/037-festival-vibes.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A colorful outdoor music festival at sunset with a lively crowd and glowing stage.\",\n        \"ru\": \"Яркий музыкальный фестиваль на закате, оживлённая толпа и светящаяся сцена.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-038\",\n      \"name\": {\n        \"en\": \"Red Birthday\",\n        \"ru\": \"Яркий день рождения\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/038-red-birthday.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A chic red-and-gold birthday celebration with a candlelit cake, roses and balloons.\",\n        \"ru\": \"Стильный день рождения в красно-золотых тонах, торт со свечами, розы и шары.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-039\",\n      \"name\": {\n        \"en\": \"Desert Queen\",\n        \"ru\": \"Царица пустыни\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/039-desert-queen.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Fantasy Princess look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Принцесса фэнтези». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-040\",\n      \"name\": {\n        \"en\": \"Movie Hero\",\n        \"ru\": \"Герой фильма\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/040-movie-hero.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Dark Hero look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Тёмный герой». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-041\",\n      \"name\": {\n        \"en\": \"Dark Fantasy\",\n        \"ru\": \"Тёмное фэнтези\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/041-dark-fantasy.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Angelic Portrait look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Ангельский образ». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-042\",\n      \"name\": {\n        \"en\": \"Cyberpunk Rebel\",\n        \"ru\": \"Киберпанк-бунтарка\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/042-cyberpunk-rebel.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Cyberpunk City look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Киберпанк-город». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-043\",\n      \"name\": {\n        \"en\": \"Space Explorer\",\n        \"ru\": \"Исследователь космоса\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/043-space-explorer.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Space Explorer look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Покоритель космоса». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-044\",\n      \"name\": {\n        \"en\": \"Royal Kingdom\",\n        \"ru\": \"Королевство\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/044-royal-kingdom.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Medieval Royalty look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Средневековая знать». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-045\",\n      \"name\": {\n        \"en\": \"Enchanted Forest\",\n        \"ru\": \"Заколдованный лес\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/045-enchanted-forest.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Magical Forest look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Волшебный лес». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-046\",\n      \"name\": {\n        \"en\": \"Moonlit Samurai\",\n        \"ru\": \"Самурай в лунном свете\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/046-moonlit-samurai.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Superhero Moment look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Момент супергероя». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-047\",\n      \"name\": {\n        \"en\": \"Wolf Guardian\",\n        \"ru\": \"Хранитель волка\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/047-wolf-guardian.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Vampire Elegance look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Вампирская элегантность». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-048\",\n      \"name\": {\n        \"en\": \"Forest Guardian\",\n        \"ru\": \"Хранитель леса\"\n      },\n      \"category\": \"Fantasy & Cinematic\",\n      \"categoryRu\": \"Фэнтези и кино\",\n      \"preview\": \"/templates/previews/048-forest-guardian.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Movie Poster look. Create a polished, distinctive portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Кинопостер». Создай выразительный образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"ready\"\n    },\n    {\n      \"id\": \"tpl-049\",\n      \"name\": {\n        \"en\": \"T-Rex Gamer\",\n        \"ru\": \"Геймер в костюме тираннозавра\"\n      },\n      \"category\": \"Funny & WTF\",\n      \"categoryRu\": \"Юмор и безумие\",\n      \"preview\": \"/templates/previews/049-trex-gamer.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A hilarious gaming-room portrait in an oversized T-Rex costume, complete with a controller and playful expression.\",\n        \"ru\": \"Забавный игровой портрет в огромном костюме тираннозавра, с геймпадом и озорным выражением лица.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-050\",\n      \"name\": {\n        \"en\": \"Ice Cream Trouble\",\n        \"ru\": \"Проблемы с мороженым\"\n      },\n      \"category\": \"Funny & WTF\",\n      \"categoryRu\": \"Юмор и безумие\",\n      \"preview\": \"/templates/previews/050-ice-cream-trouble.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A playful street-market portrait capturing an over-the-top moment with a melting scoop of ice cream.\",\n        \"ru\": \"Шуточный портрет на ярком уличном рынке с неожиданным моментом и шариком мороженого.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-051\",\n      \"name\": {\n        \"en\": \"Alpaca Selfie\",\n        \"ru\": \"Селфи с альпакой\"\n      },\n      \"category\": \"Funny & WTF\",\n      \"categoryRu\": \"Юмор и безумие\",\n      \"preview\": \"/templates/previews/051-alpaca-selfie.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A funny travel selfie with a sunglasses-wearing alpaca in a colorful mountain setting.\",\n        \"ru\": \"Забавное туристическое селфи с альпакой в солнечных очках на фоне гор.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-052\",\n      \"name\": {\n        \"en\": \"Royal Bath\",\n        \"ru\": \"Королевская ванна\"\n      },\n      \"category\": \"Funny & WTF\",\n      \"categoryRu\": \"Юмор и безумие\",\n      \"preview\": \"/templates/previews/052-royal-bath.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A ridiculous luxury-bath scene with a golden crown, bubbles, and a royal rubber duck.\",\n        \"ru\": \"Абсурдная сцена роскошной ванны с золотой короной, пеной и королевской уточкой.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-053\",\n      \"name\": {\n        \"en\": \"Selfie with Trump\",\n        \"ru\": \"Селфи с Трампом\"\n      },\n      \"category\": \"Funny & WTF\",\n      \"categoryRu\": \"Юмор и безумие\",\n      \"preview\": \"/templates/previews/053-selfie-with-trump.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A playful staged selfie with Donald Trump outside the White House.\",\n        \"ru\": \"Шуточное постановочное селфи с Дональдом Трампом у Белого дома.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-054\",\n      \"name\": {\n        \"en\": \"Office Chaos\",\n        \"ru\": \"Офисный хаос\"\n      },\n      \"category\": \"Funny & WTF\",\n      \"categoryRu\": \"Юмор и безумие\",\n      \"preview\": \"/templates/previews/054-office-chaos.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"An unexpected office selfie with a raccoon dressed as a tiny coworker at the computer.\",\n        \"ru\": \"Неожиданное офисное селфи с енотом в образе маленького коллеги за компьютером.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-055\",\n      \"name\": {\n        \"en\": \"Cat Hat\",\n        \"ru\": \"Кошачья шапка\"\n      },\n      \"category\": \"Funny & WTF\",\n      \"categoryRu\": \"Юмор и безумие\",\n      \"preview\": \"/templates/previews/055-cat-hat.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A cozy portrait with a sleepy Scottish Fold cat sprawled across the person's head like a fluffy hat.\",\n        \"ru\": \"Уютный портрет со спящей шотландской вислоухой кошкой, устроившейся на голове как пушистая шапка.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-056\",\n      \"name\": {\n        \"en\": \"Cake Disaster\",\n        \"ru\": \"Катастрофа с тортом\"\n      },\n      \"category\": \"Funny & WTF\",\n      \"categoryRu\": \"Юмор и безумие\",\n      \"preview\": \"/templates/previews/056-cake-disaster.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A birthday-party mishap with a frosting-covered person, a guilty-looking golden retriever, and a ruined cake.\",\n        \"ru\": \"Курьёз на дне рождения: крем, испачканное лицо, золотистый ретривер и пострадавший торт.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-057\",\n      \"name\": {\n        \"en\": \"Pigeon Boss\",\n        \"ru\": \"Босс голубей\"\n      },\n      \"category\": \"Funny & WTF\",\n      \"categoryRu\": \"Юмор и безумие\",\n      \"preview\": \"/templates/previews/057-pigeon-boss.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A comic street portrait with a sharply dressed man surrounded by pigeons wearing tiny accessories.\",\n        \"ru\": \"Комичный уличный портрет мужчины в костюме в окружении голубей с забавными аксессуарами.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-059\",\n      \"name\": {\n        \"en\": \"1920s Gatsby\",\n        \"ru\": \"Гэтсби 1920-х\"\n      },\n      \"category\": \"Vintage & Retro\",\n      \"categoryRu\": \"Винтаж и ретро\",\n      \"preview\": \"/templates/previews/gatsby-1920s.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the 1920s Gatsby look. Create a distinctive retro portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Гэтсби 1920-х». Создай выразительный ретро-образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-060\",\n      \"name\": {\n        \"en\": \"1950s Classic\",\n        \"ru\": \"Классика 1950-х\"\n      },\n      \"category\": \"Vintage & Retro\",\n      \"categoryRu\": \"Винтаж и ретро\",\n      \"preview\": \"/templates/previews/classic-1950s.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the 1950s Classic look. Create a distinctive retro portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Классика 1950-х». Создай выразительный ретро-образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-061\",\n      \"name\": {\n        \"en\": \"1970s Disco\",\n        \"ru\": \"Диско 1970-х\"\n      },\n      \"category\": \"Vintage & Retro\",\n      \"categoryRu\": \"Винтаж и ретро\",\n      \"preview\": \"/templates/previews/disco-1970s.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the 1970s Disco look. Create a distinctive retro portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Диско 1970-х». Создай выразительный ретро-образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-062\",\n      \"name\": {\n        \"en\": \"1980s Neon\",\n        \"ru\": \"Неон 1980-х\"\n      },\n      \"category\": \"Vintage & Retro\",\n      \"categoryRu\": \"Винтаж и ретро\",\n      \"preview\": \"/templates/previews/neon-1980s.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the 1980s Neon look. Create a distinctive retro portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Неон 1980-х». Создай выразительный ретро-образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-063\",\n      \"name\": {\n        \"en\": \"1990s Street\",\n        \"ru\": \"Уличный стиль 1990-х\"\n      },\n      \"category\": \"Vintage & Retro\",\n      \"categoryRu\": \"Винтаж и ретро\",\n      \"preview\": \"/templates/previews/street-1990s.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the 1990s Street look. Create a distinctive retro portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Уличный стиль 1990-х». Создай выразительный ретро-образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-064\",\n      \"name\": {\n        \"en\": \"Retro Hollywood\",\n        \"ru\": \"Ретро-Голливуд\"\n      },\n      \"category\": \"Vintage & Retro\",\n      \"categoryRu\": \"Винтаж и ретро\",\n      \"preview\": \"/templates/previews/retro-hollywood.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Retro Hollywood look. Create a distinctive retro portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Ретро-Голливуд». Создай выразительный ретро-образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-065\",\n      \"name\": {\n        \"en\": \"Vintage Biker\",\n        \"ru\": \"Винтажный байкер\"\n      },\n      \"category\": \"Vintage & Retro\",\n      \"categoryRu\": \"Винтаж и ретро\",\n      \"preview\": \"/templates/previews/vintage-biker.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Vintage Biker look. Create a distinctive retro portrait while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Винтажный байкер». Создай выразительный ретро-образ, сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-068\",\n      \"name\": {\n        \"en\": \"New York Life\",\n        \"ru\": \"Жизнь в Нью-Йорке\"\n      },\n      \"category\": \"Travel & Adventure\",\n      \"categoryRu\": \"Путешествия и приключения\",\n      \"preview\": \"/templates/previews/068-new-york-life.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A polished rooftop portrait against a glowing New York skyline.\",\n        \"ru\": \"Стильный портрет на крыше с сияющей панорамой Нью-Йорка.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-070\",\n      \"name\": {\n        \"en\": \"Safari Explorer\",\n        \"ru\": \"Сафари-экспедиция\"\n      },\n      \"category\": \"Travel & Adventure\",\n      \"categoryRu\": \"Путешествия и приключения\",\n      \"preview\": \"/templates/previews/070-safari-adventure.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A cinematic safari portrait with golden savanna landscapes and wildlife nearby.\",\n        \"ru\": \"Кинематографичный портрет на сафари среди золотистой саванны и дикой природы.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-072\",\n      \"name\": {\n        \"en\": \"Executive Portrait\",\n        \"ru\": \"Портрет руководителя\"\n      },\n      \"category\": \"Career & Professional\",\n      \"categoryRu\": \"Карьера и профессии\",\n      \"preview\": \"/templates/previews/072-executive-portrait.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo into a executive portrait portrait while keeping your recognizable appearance.\",\n        \"ru\": \"Преобрази свою фотографию в образе «Портрет руководителя», сохранив узнаваемую внешность.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-073\",\n      \"name\": {\n        \"en\": \"Doctor\",\n        \"ru\": \"Врач\"\n      },\n      \"category\": \"Career & Professional\",\n      \"categoryRu\": \"Карьера и профессии\",\n      \"preview\": \"/templates/previews/073-doctor.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo into a doctor portrait while keeping your recognizable appearance.\",\n        \"ru\": \"Преобрази свою фотографию в образе «Врач», сохранив узнаваемую внешность.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-074\",\n      \"name\": {\n        \"en\": \"Pilot\",\n        \"ru\": \"Пилот\"\n      },\n      \"category\": \"Career & Professional\",\n      \"categoryRu\": \"Карьера и профессии\",\n      \"preview\": \"/templates/previews/074-pilot.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo into a pilot portrait while keeping your recognizable appearance.\",\n        \"ru\": \"Преобрази свою фотографию в образе «Пилот», сохранив узнаваемую внешность.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-075\",\n      \"name\": {\n        \"en\": \"Chef\",\n        \"ru\": \"Шеф-повар\"\n      },\n      \"category\": \"Career & Professional\",\n      \"categoryRu\": \"Карьера и профессии\",\n      \"preview\": \"/templates/previews/075-chef.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo into a chef portrait while keeping your recognizable appearance.\",\n        \"ru\": \"Преобрази свою фотографию в образе «Шеф-повар», сохранив узнаваемую внешность.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-076\",\n      \"name\": {\n        \"en\": \"Firefighter\",\n        \"ru\": \"Пожарный\"\n      },\n      \"category\": \"Career & Professional\",\n      \"categoryRu\": \"Карьера и профессии\",\n      \"preview\": \"/templates/previews/076-firefighter.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo into a firefighter portrait while keeping your recognizable appearance.\",\n        \"ru\": \"Преобрази свою фотографию в образе «Пожарный», сохранив узнаваемую внешность.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-091\",\n      \"name\": {\n        \"en\": \"Anniversary Night\",\n        \"ru\": \"Годовщина вечером\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/034-anniversary-night.jpg\",\n      \"tag\": \"NEW\",\n      \"description\": {\n        \"en\": \"A glamorous anniversary walk beneath festive city lights.\",\n        \"ru\": \"Праздничная прогулка в честь годовщины под огнями города.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-092\",\n      \"name\": {\n        \"en\": \"Forever Together\",\n        \"ru\": \"Вместе навсегда\"\n      },\n      \"category\": \"Romantic & Couples\",\n      \"categoryRu\": \"Романтика и пары\",\n      \"preview\": \"/templates/previews/035-forever-together.jpg\",\n      \"tag\": \"NEW\",\n      \"description\": {\n        \"en\": \"A peaceful sunset picnic overlooking a scenic valley.\",\n        \"ru\": \"Романтический пикник на закате с видом на долину.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-093\",\n      \"name\": {\n        \"en\": \"Christmas Glam\",\n        \"ru\": \"Рождественский гламур\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/093-christmas-glam.jpg\",\n      \"tag\": \"NEW\",\n      \"description\": {\n        \"en\": \"A glamorous festive street portrait surrounded by Christmas lights and snow.\",\n        \"ru\": \"Эффектный праздничный образ на улице среди рождественских огней и снега.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-094\",\n      \"name\": {\n        \"en\": \"Travel Memories\",\n        \"ru\": \"Путешествие на память\"\n      },\n      \"category\": \"Travel & Adventure\",\n      \"categoryRu\": \"Путешествия и приключения\",\n      \"preview\": \"/templates/previews/094-travel-memories.jpg\",\n      \"tag\": \"NEW\",\n      \"description\": {\n        \"en\": \"A relaxed Paris café portrait with the Eiffel Tower at golden hour.\",\n        \"ru\": \"Непринуждённый портрет в парижском кафе на фоне Эйфелевой башни на закате.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-095\",\n      \"name\": {\n        \"en\": \"Paris Café\",\n        \"ru\": \"Парижское кафе\"\n      },\n      \"category\": \"Travel & Adventure\",\n      \"categoryRu\": \"Путешествия и приключения\",\n      \"preview\": \"/templates/previews/095-paris-cafe.jpg\",\n      \"tag\": \"NEW\",\n      \"description\": {\n        \"en\": \"A stylish masculine portrait at a Paris café terrace.\",\n        \"ru\": \"Стильный мужской портрет на террасе парижского кафе.\"\n      },\n      \"status\": \"published\"\n    },\n    {\n      \"id\": \"tpl-096\",\n      \"name\": {\n        \"en\": \"Japan Discovery\",\n        \"ru\": \"Открывая Японию\"\n      },\n      \"category\": \"Travel & Adventure\",\n      \"categoryRu\": \"Путешествия и приключения\",\n      \"preview\": \"/templates/previews/096-japan-discovery.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"A travel portrait among cherry blossoms, a traditional pagoda, and Mount Fuji.\",\n        \"ru\": \"Путешественнический портрет среди цветущей сакуры, пагоды и горы Фудзи.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-077\",\n      \"name\": {\n        \"en\": \"Artist Studio\",\n        \"ru\": \"Художественная мастерская\"\n      },\n      \"category\": \"Art & Creative\",\n      \"categoryRu\": \"Искусство и творчество\",\n      \"preview\": \"/templates/previews/077-artist-studio.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Artist Studio look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Художественная мастерская», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-078\",\n      \"name\": {\n        \"en\": \"Fashion Illustrator\",\n        \"ru\": \"Модный иллюстратор\"\n      },\n      \"category\": \"Art & Creative\",\n      \"categoryRu\": \"Искусство и творчество\",\n      \"preview\": \"/templates/previews/078-fashion-illustrator.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Fashion Illustrator look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Модный иллюстратор», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-079\",\n      \"name\": {\n        \"en\": \"Pottery Artist\",\n        \"ru\": \"Керамист\"\n      },\n      \"category\": \"Art & Creative\",\n      \"categoryRu\": \"Искусство и творчество\",\n      \"preview\": \"/templates/previews/079-pottery-artist.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Pottery Artist look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Керамист», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-080\",\n      \"name\": {\n        \"en\": \"Music Producer — Female\",\n        \"ru\": \"Музыкальный продюсер — девушка\"\n      },\n      \"category\": \"Art & Creative\",\n      \"categoryRu\": \"Искусство и творчество\",\n      \"preview\": \"/templates/previews/080-music-producer-female.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Music Producer — Female look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Музыкальный продюсер — девушка», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-081\",\n      \"name\": {\n        \"en\": \"Music Producer — Male\",\n        \"ru\": \"Музыкальный продюсер — мужчина\"\n      },\n      \"category\": \"Art & Creative\",\n      \"categoryRu\": \"Искусство и творчество\",\n      \"preview\": \"/templates/previews/081-music-producer-male.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Music Producer — Male look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Музыкальный продюсер — мужчина», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-082\",\n      \"name\": {\n        \"en\": \"Street Artist\",\n        \"ru\": \"Уличный художник\"\n      },\n      \"category\": \"Art & Creative\",\n      \"categoryRu\": \"Искусство и творчество\",\n      \"preview\": \"/templates/previews/082-street-artist.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Street Artist look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Уличный художник», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-083\",\n      \"name\": {\n        \"en\": \"3D Animated Hero\",\n        \"ru\": \"3D-мультгерой\"\n      },\n      \"category\": \"Animation & Cartoon\",\n      \"categoryRu\": \"Анимация и мультфильмы\",\n      \"preview\": \"/templates/previews/083-3d-animated-hero.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the 3D Animated Hero look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «3D-мультгерой», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-084\",\n      \"name\": {\n        \"en\": \"Anime World\",\n        \"ru\": \"Мир аниме\"\n      },\n      \"category\": \"Animation & Cartoon\",\n      \"categoryRu\": \"Анимация и мультфильмы\",\n      \"preview\": \"/templates/previews/084-anime-world.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Anime World look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Мир аниме», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-085\",\n      \"name\": {\n        \"en\": \"Love Is…\",\n        \"ru\": \"Love Is…\"\n      },\n      \"category\": \"Animation & Cartoon\",\n      \"categoryRu\": \"Анимация и мультфильмы\",\n      \"preview\": \"/templates/previews/085-love-is.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Love Is… look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Love Is…», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-086\",\n      \"name\": {\n        \"en\": \"Comic Book Hero\",\n        \"ru\": \"Герой комиксов\"\n      },\n      \"category\": \"Animation & Cartoon\",\n      \"categoryRu\": \"Анимация и мультфильмы\",\n      \"preview\": \"/templates/previews/086-comic-book-hero.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Comic Book Hero look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Герой комиксов», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-087\",\n      \"name\": {\n        \"en\": \"Fantasy Cartoon\",\n        \"ru\": \"Мультяшное фэнтези\"\n      },\n      \"category\": \"Animation & Cartoon\",\n      \"categoryRu\": \"Анимация и мультфильмы\",\n      \"preview\": \"/templates/previews/087-fantasy-cartoon.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Fantasy Cartoon look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Мультяшное фэнтези», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-097\",\n      \"name\": {\n        \"en\": \"Mountain Hiker\",\n        \"ru\": \"Горная путешественница\"\n      },\n      \"category\": \"Travel & Adventure\",\n      \"categoryRu\": \"Путешествия и приключения\",\n      \"preview\": \"/templates/previews/097-mountain-hiker.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Mountain Hiker look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Горная путешественница», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    },\n    {\n      \"id\": \"tpl-098\",\n      \"name\": {\n        \"en\": \"Tropical Beach Vacation\",\n        \"ru\": \"Тропический пляжный отдых\"\n      },\n      \"category\": \"Holidays & Events\",\n      \"categoryRu\": \"Праздники и события\",\n      \"preview\": \"/templates/previews/098-tropical-beach-vacation.jpg\",\n      \"tag\": \"\",\n      \"description\": {\n        \"en\": \"Transform your photo with the Tropical Beach Vacation look while keeping the person recognizable.\",\n        \"ru\": \"Преобрази фотографию в стиле «Тропический пляжный отдых», сохранив узнаваемые черты человека.\"\n      },\n      \"status\": \"preview-ready\"\n    }\n  ]\n}";

async function loadTemplateCatalog() {
  // Keep the catalog inside the API source so deployments that package only
  // server/index.js can still serve generation requests.
  return JSON.parse(EMBEDDED_TEMPLATE_CATALOG_JSON);
}

async function loadTemplatePreview(templatePreview) {
  const relative = String(templatePreview || '').replace(/^\/+/, '');
  if (!relative.startsWith('templates/') || relative.split(/[\\/]/).includes('..')) return null;

  const publicRoots = [
    path.resolve(rootDir, 'public'),
    path.resolve(__dirname, '..', 'public')
  ];
  for (const publicRoot of [...new Set(publicRoots)]) {
    const candidate = path.resolve(publicRoot, relative);
    const templatesRoot = path.resolve(publicRoot, 'templates') + path.sep;
    if (!candidate.startsWith(templatesRoot)) continue;
    try {
      return await fs.readFile(candidate);
    } catch {}
  }

  // Some API deployments include only the server folder. Load the same preview
  // from the already deployed Cloudflare frontend in that case.
  const publicOrigin = String(process.env.VIBEPHOTO_STUDIO_URL || process.env.ALLOWED_ORIGIN || '').replace(/\/$/, '');
  if (publicOrigin) {
    try {
      const response = await fetch(`${publicOrigin}/${relative}`);
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      console.warn('[catalog] public preview asset unavailable', { status: response.status, assetPath: relative });
    } catch (error) {
      console.warn('[catalog] unable to fetch public preview asset', error.message);
    }
  }
  return null;
}

function parsePolzaImageDataUrl(dataUrl) {
  const value = String(dataUrl || '');
  const separator = value.indexOf(';base64,');
  if (!value.startsWith('data:image/') || separator < 0) {
    throw new Error('Не удалось подготовить фотографию для генерации. Поддерживаются JPG, PNG и WEBP.');
  }
  const rawMime = value.slice(5, separator).toLowerCase();
  const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
  if (!allowedMimes.has(rawMime)) {
    throw new Error('Неподдерживаемый формат фотографии. Выбери JPG, PNG или WEBP.');
  }
  const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const bytes = Buffer.from(value.slice(separator + 8).replace(/\s+/g, ''), 'base64');
  if (!bytes.length || bytes.length > 15 * 1024 * 1024) {
    throw new Error('Фотография пустая или превышает ограничение 15 МБ. Выбери файл меньшего размера.');
  }
  return { bytes, mime };
}

async function uploadPolzaReferenceImage(bytes, mime, filename, externalUserId) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), filename);
  form.append('storagePolicy', 'TEMP_UPLOAD');
  if (externalUserId) form.append('externalUserId', String(externalUserId).slice(0, 128));

  const response = await polzaRequest(`${POLZA_API}/storage/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.POLZA_API_KEY}` },
    body: form
  }, 90000);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.url) {
    const error = payload?.error && typeof payload.error === 'object' ? payload.error : {};
    console.error('[polza] Studio reference upload failed', {
      httpStatus: response.status,
      mimeType: mime,
      sizeBytes: bytes.length,
      code: error.code || payload.code || null,
      message: error.message || payload.message || null,
      traceId: error.trace_id || error.traceId || payload.trace_id || null,
      raw: error.metadata?.raw || payload.metadata?.raw || null
    });
    throw new Error(error.message || payload.message || `Не удалось загрузить фотографию в Polza (${response.status}).`);
  }

  console.info('[polza] Studio reference image uploaded', { mimeType: mime, sizeBytes: bytes.length, filename });
  return payload.url;
}

async function runPolzaGeneration(record, { template, templateId, imageDataUrl, imageDataUrl2, aspectRatio, language, isCouple, model }) {
  try {
    const referenceImages = [];
    const identity = parsePolzaImageDataUrl(imageDataUrl);
    const identityExtension = identity.mime === 'image/png' ? 'png' : identity.mime === 'image/webp' ? 'webp' : 'jpg';
    const identityUrl = await uploadPolzaReferenceImage(identity.bytes, identity.mime, `vibephoto-identity.${identityExtension}`, record.clientId);
    referenceImages.push({ type: 'url', data: identityUrl });

    if (isCouple) {
      const secondIdentity = parsePolzaImageDataUrl(imageDataUrl2);
      const secondExtension = secondIdentity.mime === 'image/png' ? 'png' : secondIdentity.mime === 'image/webp' ? 'webp' : 'jpg';
      const secondIdentityUrl = await uploadPolzaReferenceImage(secondIdentity.bytes, secondIdentity.mime, `vibephoto-identity-2.${secondExtension}`, record.clientId);
      referenceImages.push({ type: 'url', data: secondIdentityUrl });
    }

    let previewBytes = null;
    try {
      previewBytes = await loadTemplatePreview(template.preview);
      if (previewBytes) {
        const previewMime = path.extname(String(template.preview || '')).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
        const previewExtension = previewMime === 'image/png' ? 'png' : 'jpg';
        const previewUrl = await uploadPolzaReferenceImage(previewBytes, previewMime, `vibephoto-template-${templateId}.${previewExtension}`, record.clientId);
        referenceImages.push({ type: 'url', data: previewUrl });
      } else {
        console.warn('[catalog] template preview unavailable; continuing with uploaded identity photo only', { templateId });
      }
    } catch (error) {
      console.warn('[catalog] template preview could not be loaded or uploaded; continuing with identity photo only', { templateId, message: error.message });
    }

    const identityBytes = identity.bytes.length;
    console.info('[generation] reference images prepared', {
      jobId: record.id,
      templateId,
      identityReference: { mimeType: identity.mime, bytes: identityBytes },
      templateReference: template.preview || null,
      templatePreviewBytes: previewBytes?.length || 0,
      referenceImageCount: referenceImages.length
    });

    const input = {
      prompt: makePrompt(template, language, isCouple, aspectRatio),
      aspect_ratio: aspectRatio,
      image_resolution: '1K',
      images: referenceImages,
      max_images: 1
    };
    record.primaryModel = model;
    record.fallbackModel = String(process.env.POLZA_IMAGE_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL).trim();
    record.fallbackAttempted = false;
    record.modelUsed = model;
    record.generationInput = input;
    await saveJobs();

    console.info('[generation] submitting Polza task in background', {
      jobId: record.id, templateId, isCouple, aspectRatio,
      referenceImageCount: referenceImages.length,
      primaryModel: model,
      fallbackModel: record.fallbackModel
    });

    let submitted;
    try {
      submitted = await submitPolzaTask(record, model, input);
    } catch (primaryError) {
      if (!isRetryablePolzaFailure(primaryError, primaryError.httpStatus)) throw primaryError;
      const fallback = await startPolzaFallback(record, primaryError);
      if (!fallback) throw primaryError;
      submitted = fallback;
    }

    if (submitted.completed) {
      await completePolzaJob(record, submitted.imageUrl, submitted.model);
      return;
    }
    void resumePolzaJob(record);
  } catch (error) {
    await failPolzaJob(record, error.message || 'Не удалось отправить задачу в Polza AI.');
    console.error('[generation] background submission failed', {
      jobId: record.id, message: record.error
    });
  }
}

async function generatePhoto({ templateId, imageDataUrl, imageDataUrl2, aspectRatio, language, clientId, billingReservationId }) {
  const apiKey = process.env.POLZA_API_KEY;
  if (!apiKey) throw Object.assign(new Error('Сначала добавь POLZA_API_KEY в файл .env.'), { status: 503 });
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(imageDataUrl || '')) {
    throw Object.assign(new Error('Не удалось прочитать фотографию. Выбери JPG, PNG или WEBP.'), { status: 400 });
  }

  const validAspectRatios = ['3:4', '1:1', '4:3'];
  const selectedAspectRatio = validAspectRatios.includes(aspectRatio) ? aspectRatio : '3:4';
  const catalog = await loadTemplateCatalog();
  const template = catalog.templates.find((item) => item.id === templateId);
  if (!template) throw Object.assign(new Error('Выбранный шаблон не найден.'), { status: 404 });

  const isCouple = COUPLE_TEMPLATE_IDS.has(template.id);
  if (isCouple && !/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(imageDataUrl2 || '')) {
    throw Object.assign(new Error('Для парного шаблона нужны две фотографии.'), { status: 400 });
  }

  const record = {
    id: randomUUID(),
    clientId,
    status: 'processing',
    createdAt: Date.now(),
    providerTaskId: null,
    template: { id: template.id, title: template.name?.en || template.title || 'VibePhoto' },
    billingReservationId
  };
  jobs.set(record.id, record);
  await saveJobs();

  const model = process.env.POLZA_IMAGE_MODEL || DEFAULT_MODEL;
  void runPolzaGeneration(record, {
    template, templateId, imageDataUrl, imageDataUrl2,
    aspectRatio: selectedAspectRatio, language, isCouple, model
  });

  // Return the browser's job ID immediately. Provider submission and rendering
  // continue independently, so BotHost's gateway never waits for Polza.
  console.info('[generation] job accepted', { jobId: record.id, templateId });
  return { jobId: record.id, status: 'processing' };
}

const server = http.createServer(async (req, res) => {
  // Browser Origin headers never contain a trailing slash. Normalize only
  // configured values, which may have been pasted with one.
  const requestOrigin = String(req.headers.origin || '');
  const configuredOrigins = String(process.env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((origin) => {
      let value = origin.trim();
      while (value.endsWith('/')) value = value.slice(0, -1);
      return value;
    })
    .filter(Boolean);
  const allowedOrigins = new Set([
    'https://vibephoto.dramaturgxxx.workers.dev',
    'http://localhost:5173',
    ...configuredOrigins
  ]);
  if (requestOrigin && allowedOrigins.has(requestOrigin)) {
    res.__vibePhotoAllowedOrigin = requestOrigin;
  } else if (requestOrigin) {
    console.warn('[cors] rejected browser origin', { origin: requestOrigin });
  }

  if (req.method === 'OPTIONS') return json(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return json(res, 200, { ok: true, provider: 'Polza AI', configured: Boolean(process.env.POLZA_API_KEY), telegramAuthEnabled: Boolean(TELEGRAM_BOT_TOKEN), telegramAuthTokenSource: process.env.VIBEPHOTO_LOGIN_BOT_TOKEN ? 'custom' : (process.env.TELEGRAM_BOT_TOKEN ? 'system' : 'missing') });
  }

  if (req.method === 'GET' && url.pathname === '/api/health/telegram-token') {
    const token = TELEGRAM_BOT_TOKEN;
    if (!token) return json(res, 200, { configured: false, ok: false, reason: 'token_missing' });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`${TELEGRAM_BOT_API_BASE}/getMe`, { signal: controller.signal });
      const payload = await response.json().catch(() => ({}));
      return json(res, 200, {
        configured: true,
        ok: response.ok && Boolean(payload.ok),
        botUsername: payload.result?.username || null,
        reason: response.ok && payload.ok ? null : 'telegram_rejected_api_token'
      });
    } catch (error) {
      return json(res, 200, {
        configured: true,
        ok: false,
        reason: controller.signal.aborted ? 'telegram_check_timeout' : (error.cause?.code || error.name || 'network_error')
      });
    } finally {
      clearTimeout(timer);
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/health/provider') {
    const apiKey = process.env.POLZA_API_KEY;
    if (!apiKey) return json(res, 503, { ok: false, error: 'POLZA_API_KEY is not configured.' });

    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(`${POLZA_API}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal
      });
      return json(res, 200, {
        ok: response.ok,
        provider: 'Polza AI',
        providerStatus: response.status,
        elapsedMs: Date.now() - startedAt
      });
    } catch (error) {
      return json(res, 200, {
        ok: false,
        provider: 'Polza AI',
        error: controller.signal.aborted ? 'Provider check timed out after 12 seconds.' : (error.cause?.code || error.name || 'NetworkError'),
        elapsedMs: Date.now() - startedAt
      });
    } finally {
      clearTimeout(timer);
    }
  }




  if (req.method === 'POST' && url.pathname === '/api/auth/telegram') {
    try {
      const body = await readBody(req);
      const verification = verifyTelegramInitData(body.initData);
      const user = verification.user;
      if (!user) {
        console.warn('[auth] Telegram initData rejected', { reason: verification.reason });
        return json(res, 401, {
          code: verification.reason,
          error: 'Telegram login data could not be verified. Reopen the Mini App from the bot Menu button or the button under /start.'
        });
      }

      const previousClientId = String(body.clientId || '');
      if (/^[a-f0-9-]{36}$/i.test(previousClientId)) {
        let migrated = false;
        for (const job of jobs.values()) {
          if (job.clientId === previousClientId) {
            job.clientId = `telegram:${user.id}`;
            migrated = true;
          }
        }
        if (migrated) await saveJobs();
      }

      const token = issueTelegramSession(user);
      console.info('[auth] Telegram user authenticated', { userId: user.id, migratedLocalGallery: Boolean(previousClientId) });
      return json(res, 200, { token, user });
    } catch (error) {
      console.error('[auth] Telegram sign-in failed:', error.message);
      return json(res, error.status || 500, { error: 'Не удалось выполнить вход через Telegram.' });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/me') {
    const user = getTelegramSession(req);
    if (!user) return json(res, 401, { error: 'Требуется повторный вход через Telegram.' });
    return json(res, 200, { user });
  }

  if (req.method === 'POST' && url.pathname === '/api/account/link-device') {
    const user = getTelegramSession(req);
    if (!user) return json(res, 401, { error: 'Требуется повторный вход через Telegram.' });
    try {
      const body = await readBody(req);
      const clientId = String(body.clientId || '');
      if (!/^[a-f0-9-]{36}$/i.test(clientId)) {
        return json(res, 400, { error: 'Некорректный идентификатор устройства.' });
      }
      const accountId = `telegram:${user.id}`;
      let migratedCount = 0;
      for (const job of jobs.values()) {
        if (job.clientId === clientId) {
          job.clientId = accountId;
          migratedCount += 1;
        }
      }
      if (migratedCount) await saveJobs();
      console.info('[gallery] linked device history to Telegram account', {
        userId: user.id,
        migratedCount
      });
      return json(res, 200, { ok: true, migratedCount });
    } catch (error) {
      console.error('[gallery] device history link failed:', error.message);
      return json(res, 500, { error: 'Не удалось перенести историю этого устройства в аккаунт.' });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/telegram/bot-auth-check') {
    if (!hasTelegramBotAuthorization(req)) {
      console.warn('[auth-check] Telegram bot token rejected by API');
      return json(res, 401, { ok: false, botAuthorized: false });
    }
    return json(res, 200, { ok: true, botAuthorized: true, telegramAuthEnabled: Boolean(TELEGRAM_BOT_TOKEN) });
  }

  if (req.method === 'POST' && url.pathname === '/api/telegram/creations') {
    if (!hasTelegramBotAuthorization(req)) return json(res, 401, { error: 'Unauthorized.' });
    try {
      const body = await readBody(req);
      const userId = String(body.userId || '');
      const mimeType = String(body.mimeType || '').toLowerCase();
      const imageBase64 = String(body.imageBase64 || '');
      const extension = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : mimeType === 'image/jpeg' ? 'jpg' : '';
      const sourceId = String(body.sourceId || '').slice(0, 256);
      if (!/^\d+$/.test(userId) || !extension || !imageBase64 || !/^[a-z0-9+/=]+$/i.test(imageBase64)) {
        return json(res, 400, { error: 'Invalid Telegram creation payload.' });
      }
      if (sourceId) {
        const existing = [...jobs.values()].find((job) => job.clientId === `telegram:${userId}` && job.sourceId === sourceId);
        if (existing) return json(res, 200, { ok: true, id: existing.id, duplicate: true });
      }
      const imageBytes = Buffer.from(imageBase64, 'base64');
      if (!imageBytes.length || imageBytes.length > 15 * 1024 * 1024) return json(res, 413, { error: 'Image must be no larger than 15 MB.' });

      const fileName = `${randomUUID()}.${extension}`;
      await fs.mkdir(TELEGRAM_GALLERY_DIR, { recursive: true });
      await fs.writeFile(path.join(TELEGRAM_GALLERY_DIR, fileName), imageBytes);

      const createdAt = Number(body.createdAt) > 0 ? Number(body.createdAt) : Date.now();
      const record = {
        id: randomUUID(),
        clientId: `telegram:${userId}`,
        status: 'completed',
        createdAt,
        completedAt: createdAt,
        imageUrl: `${PUBLIC_API_URL}/api/telegram-images/${fileName}`,
        template: { id: 'telegram-creation', title: 'Telegram creation' },
        prompt: String(body.prompt || '').slice(0, 500),
        source: 'telegram',
        sourceId,
        imageFile: fileName
      };
      jobs.set(record.id, record);
      await saveJobs();
      console.info('[gallery] synced Telegram creation', { userId, creationId: record.id });
      return json(res, 201, { ok: true, id: record.id });
    } catch (error) {
      console.error('[gallery] Telegram creation sync failed:', error.message);
      return json(res, error.status || 500, { error: 'Could not save Telegram creation.' });
    }
  }

  const telegramImageMatch = url.pathname.match(/^\/api\/telegram-images\/([a-f0-9-]+\.(?:jpg|png|webp))$/i);
  if (req.method === 'GET' && telegramImageMatch) {
    try {
      const fileName = telegramImageMatch[1];
      const bytes = await fs.readFile(path.join(TELEGRAM_GALLERY_DIR, fileName));
      const extension = path.extname(fileName).toLowerCase();
      const contentType = extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : 'image/jpeg';
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Origin', ...(res.__vibePhotoAllowedOrigin ? { 'Access-Control-Allow-Origin': res.__vibePhotoAllowedOrigin } : {}) });
      return res.end(bytes);
    } catch {
      return json(res, 404, { error: 'Изображение не найдено.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/download-image-ticket') {
    try {
      const body = await readBody(req);
      const hasBearer = /^Bearer\s+/i.test(String(req.headers.authorization || ''));
      const telegramUser = getTelegramSession(req);
      if (hasBearer && !telegramUser) return json(res, 401, { error: 'Сессия истекла. Открой VibePhoto через Telegram ещё раз.' });

      const requestedClientId = String(body.clientId || '');
      const clientId = telegramUser ? `telegram:${telegramUser.id}` : requestedClientId;
      if (!telegramUser && !/^[a-f0-9-]{36}$/i.test(clientId)) {
        return json(res, 400, { error: 'Некорректный идентификатор галереи.' });
      }

      const imageUrl = String(body.url || '');
      const ownedCreation = [...jobs.values()].find((job) =>
        job.clientId === clientId &&
        job.status === 'completed' &&
        job.imageUrl === imageUrl
      );
      if (!ownedCreation) return json(res, 404, { error: 'Готовое изображение не найдено в вашей галерее.' });

      let extension = 'jpg';
      try {
        const sourceExtension = path.extname(new URL(imageUrl).pathname).toLowerCase().replace('.', '');
        if (['jpg', 'jpeg', 'png', 'webp'].includes(sourceExtension)) extension = sourceExtension === 'jpeg' ? 'jpg' : sourceExtension;
      } catch {
        return json(res, 400, { error: 'Некорректная ссылка на изображение.' });
      }

      const now = Date.now();
      for (const [ticketId, ticket] of downloadTickets) {
        if (ticket.expiresAt <= now) downloadTickets.delete(ticketId);
      }
      const ticketId = randomUUID();
      const fileName = `vibephoto-${now}.${extension}`;
      downloadTickets.set(ticketId, { imageUrl, fileName, expiresAt: now + DOWNLOAD_TICKET_TTL_MS });
      return json(res, 200, {
        url: `${PUBLIC_API_URL}/api/download-image-ticket/${ticketId}`,
        fileName
      });
    } catch (error) {
      console.error('[download] could not create download ticket:', error.message);
      return json(res, 500, { error: 'Не удалось подготовить скачивание. Попробуй ещё раз.' });
    }
  }

  const downloadTicketMatch = url.pathname.match(/^\/api\/download-image-ticket\/([a-f0-9-]{36})$/i);
  if (req.method === 'GET' && downloadTicketMatch) {
    // Telegram's native Mini App downloader requests the file without the
    // app's Authorization header. This unguessable ticket is valid for 5 minutes.
    res.__vibePhotoAllowedOrigin = 'https://web.telegram.org';
    const ticket = downloadTickets.get(downloadTicketMatch[1]);
    if (!ticket || ticket.expiresAt <= Date.now()) {
      if (ticket) downloadTickets.delete(downloadTicketMatch[1]);
      return json(res, 404, { error: 'Ссылка на скачивание истекла. Нажми «Скачать» ещё раз.' });
    }
    try {
      return await sendImageAttachment(res, ticket.imageUrl, ticket.fileName);
    } catch (error) {
      console.error('[download] ticket image proxy failed:', error.message);
      return json(res, 502, { error: 'Не удалось подготовить изображение для скачивания. Попробуй ещё раз.' });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/download-image') {
    try {
      const hasBearer = /^Bearer\s+/i.test(String(req.headers.authorization || ''));
      const telegramUser = getTelegramSession(req);
      if (hasBearer && !telegramUser) return json(res, 401, { error: 'Сессия истекла. Открой VibePhoto через Telegram ещё раз.' });

      const requestedClientId = String(url.searchParams.get('clientId') || '');
      const clientId = telegramUser ? `telegram:${telegramUser.id}` : requestedClientId;
      if (!telegramUser && !/^[a-f0-9-]{36}$/i.test(clientId)) {
        return json(res, 400, { error: 'Некорректный идентификатор галереи.' });
      }

      const imageUrl = String(url.searchParams.get('url') || '');
      const ownedCreation = [...jobs.values()].find((job) =>
        job.clientId === clientId &&
        job.status === 'completed' &&
        job.imageUrl === imageUrl
      );
      if (!ownedCreation) return json(res, 404, { error: 'Готовое изображение не найдено в вашей галерее.' });

      let source;
      try {
        source = new URL(imageUrl);
      } catch {
        return json(res, 400, { error: 'Некорректная ссылка на изображение.' });
      }
      if (source.protocol !== 'https:') return json(res, 400, { error: 'Разрешены только HTTPS-ссылки на изображения.' });

      const imageResponse = await fetch(source.href, { redirect: 'follow' });
      if (!imageResponse.ok) {
        return json(res, 502, { error: `Не удалось получить изображение от провайдера (${imageResponse.status}).` });
      }
      const finalUrl = new URL(imageResponse.url || source.href);
      if (finalUrl.protocol !== 'https:') return json(res, 502, { error: 'Провайдер вернул небезопасную ссылку.' });

      const contentType = String(imageResponse.headers.get('content-type') || '').split(';')[0].toLowerCase();
      if (!contentType.startsWith('image/')) return json(res, 502, { error: 'Провайдер вернул файл, который не является изображением.' });

      const declaredLength = Number(imageResponse.headers.get('content-length') || 0);
      if (declaredLength > 30 * 1024 * 1024) return json(res, 413, { error: 'Изображение слишком большое для скачивания.' });
      const bytes = Buffer.from(await imageResponse.arrayBuffer());
      if (!bytes.length || bytes.length > 30 * 1024 * 1024) return json(res, 413, { error: 'Изображение пустое или превышает 30 МБ.' });

      const extension = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : contentType === 'image/jpeg' ? 'jpg' : 'img';
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': bytes.length,
        'Content-Disposition': `attachment; filename="vibephoto-${Date.now()}.${extension}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Vary': 'Origin',
        ...(res.__vibePhotoAllowedOrigin ? { 'Access-Control-Allow-Origin': res.__vibePhotoAllowedOrigin } : {})
      });
      return res.end(bytes);
    } catch (error) {
      console.error('[download] image proxy failed:', error.message);
      return json(res, 502, { error: 'Не удалось подготовить изображение для скачивания. Попробуй ещё раз.' });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/creations') {
    const hasBearer = /^Bearer\s+/i.test(String(req.headers.authorization || ''));
    const telegramUser = getTelegramSession(req);
    if (hasBearer && !telegramUser) return json(res, 401, { error: 'Сессия истекла. Открой VibePhoto через Telegram ещё раз.' });
    const requestedClientId = String(url.searchParams.get('clientId') || '');
    const clientId = telegramUser ? `telegram:${telegramUser.id}` : requestedClientId;
    if (!telegramUser && !/^[a-f0-9-]{36}$/i.test(clientId)) return json(res, 400, { error: 'Некорректный идентификатор галереи.' });
    const items = [...jobs.values()].filter((job) => job.clientId === clientId && Date.now() - Number(job.createdAt) < CREATION_TTL_MS).sort((a,b) => b.createdAt-a.createdAt).map(publicJob);
    return json(res, 200, { creations: items });
  }


  if (req.method === 'GET' && url.pathname === '/api/billing/me') {
    const user = getTelegramSession(req);
    if (!user) return json(res, 401, { error: 'Открой VibePhoto через Telegram, чтобы увидеть баланс.' });
    const snapshot = await updateBilling((data) => makeBillingSnapshot(data, user.id));
    const account = await readBilling().then((data) => getBillingAccount(data, user.id));
    return json(res, 200, {
      ...snapshot,
      packages: CREDIT_PACKAGES,
      termsAccepted: account.termsAcceptedVersion === BILLING_TERMS_VERSION,
      termsVersion: BILLING_TERMS_VERSION,
      billingEnabled: BILLING_ENFORCEMENT_ENABLED,
      paymentsEnabled: BILLING_ENFORCEMENT_ENABLED && BILLING_PAYMENTS_ENABLED
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/accept-terms') {
    const user = getTelegramSession(req);
    if (!user) return json(res, 401, { error: 'Открой VibePhoto через Telegram, чтобы принять условия.' });
    try {
      const body = await readBody(req);
      if (String(body.version || '') !== BILLING_TERMS_VERSION || body.accepted !== true) {
        return json(res, 400, { error: 'Не удалось сохранить принятие условий.' });
      }
      const acceptedAt = Date.now();
      await updateBilling((data) => {
        const account = getBillingAccount(data, user.id);
        account.termsAcceptedVersion = BILLING_TERMS_VERSION;
        account.termsAcceptedAt = acceptedAt;
        account.updatedAt = acceptedAt;
        return true;
      });
      return json(res, 200, { ok: true, termsAccepted: true, termsVersion: BILLING_TERMS_VERSION });
    } catch (error) {
      console.error('[billing] Terms acceptance failed:', error.message);
      return json(res, 500, { error: 'Не удалось сохранить принятие условий. Попробуй ещё раз.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/invoice') {
    const user = getTelegramSession(req);
    if (!user) return json(res, 401, { error: 'Открой VibePhoto через Telegram, чтобы купить кредиты.' });
    try {
      const body = await readBody(req);
      const invoice = await createCreditInvoice(user.id, String(body.packageId || ''));
      return json(res, 200, invoice);
    } catch (error) {
      return json(res, error.status || 502, { error: error.message || 'Не удалось создать счёт Telegram Stars.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/pre-checkout') {
    if (!hasTelegramBotAuthorization(req)) return json(res, 401, { ok: false, error: 'Unauthorized.' });
    try {
      const body = await readBody(req);
      const result = await checkPreCheckout(body.payload, body.telegramUserId, body.currency, body.totalAmount, body.queryId);
      return json(res, 200, result);
    } catch (error) {
      console.error('[billing] pre-checkout verification failed:', error.message);
      return json(res, 200, { ok: false, error: 'Не удалось проверить заказ. Попробуй создать новый счёт.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/confirm') {
    if (!hasTelegramBotAuthorization(req)) return json(res, 401, { ok: false, error: 'Unauthorized.' });
    try {
      const body = await readBody(req);
      const result = await confirmStarPayment({
        payload: body.payload,
        telegramUserId: body.telegramUserId,
        currency: body.currency,
        totalAmount: body.totalAmount,
        chargeId: body.chargeId,
        providerChargeId: body.providerChargeId
      });
      if (!result.ok) console.error('[billing] successful_payment rejected:', result.error);
      return json(res, result.ok ? 200 : 400, result);
    } catch (error) {
      console.error('[billing] payment confirmation failed:', error.message);
      return json(res, 500, { ok: false, error: 'Не удалось подтвердить оплату. Сохрани чек и напиши в поддержку.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/reserve-generation') {
    if (!hasTelegramBotAuthorization(req)) return json(res, 401, { ok: false, error: 'Unauthorized.' });
    try {
      const body = await readBody(req);
      if (!BILLING_ENFORCEMENT_ENABLED) {
        return json(res, 200, { ok: true, billingEnabled: false, reservationId: null, owner: false });
      }
      const result = await reserveGenerationCredit(body.telegramUserId, 'telegram-chat', String(body.requestId || randomUUID()));
      if (!result.ok) return json(res, 402, { ...result, billingEnabled: true, message: 'Бесплатная генерация уже использована. Открой VibePhoto Studio и пополни баланс кредитов.' });
      return json(res, 200, { ...result, billingEnabled: true });
    } catch (error) {
      console.error('[billing] Telegram generation reservation failed:', error.message);
      return json(res, 500, { ok: false, error: 'Не удалось проверить баланс. Попробуй ещё раз.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/billing/settle-generation') {
    if (!hasTelegramBotAuthorization(req)) return json(res, 401, { ok: false, error: 'Unauthorized.' });
    try {
      const body = await readBody(req);
      const result = await settleGenerationCredit(String(body.reservationId || ''), body.succeeded === true);
      return json(res, result.ok ? 200 : 404, result);
    } catch (error) {
      console.error('[billing] Telegram generation settlement failed:', error.message);
      return json(res, 500, { ok: false, error: 'Не удалось обновить баланс.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/generate') {
    try {
      const body = await readBody(req);
      const telegramUser = getTelegramSession(req);
      if (!BILLING_ENFORCEMENT_ENABLED) {
        const hasBearer = /^Bearer\s+/i.test(String(req.headers.authorization || ''));
        if (hasBearer && !telegramUser) return json(res, 401, { error: 'Сессия истекла. Открой VibePhoto через Telegram ещё раз.' });
        const legacyClientId = telegramUser ? `telegram:${telegramUser.id}` : String(body.clientId || '');
        if (!telegramUser && !/^[a-f0-9-]{36}$/i.test(legacyClientId)) return json(res, 400, { error: 'Не удалось определить галерею пользователя.' });
        const legacyResult = await generatePhoto({ ...body, clientId: legacyClientId });
        return json(res, legacyResult.jobId ? 202 : 200, legacyResult);
      }
      if (!telegramUser) return json(res, 401, { error: 'Открой Studio через Telegram, чтобы использовать бесплатную попытку или купленные кредиты.' });
      const clientId = `telegram:${telegramUser.id}`;
      const reservation = await reserveGenerationCredit(telegramUser.id, 'studio', randomUUID());
      if (!reservation.ok) {
        return json(res, 402, { code: 'insufficient_credits', error: 'Бесплатная генерация уже использована. Пополни баланс, чтобы продолжить.' });
      }
      try {
        const result = await generatePhoto({ ...body, clientId, billingReservationId: reservation.reservationId });
        return json(res, result.jobId ? 202 : 200, result);
      } catch (error) {
        await settleGenerationCredit(reservation.reservationId, false);
        throw error;
      }
    } catch (error) {
      console.error('[generation]', error.message);
      return json(res, error.status || 500, { error: error.message || 'Внутренняя ошибка сервера.' });
    }
  }

  return json(res, 404, { error: 'Маршрут не найден.' });
});

await loadJobs();
await loadBilling();
// Resume unfinished Polza tasks after the server starts, using their existing task IDs.
for (const record of jobs.values()) {
  if (record.status !== 'processing') continue;
  if (record.providerTaskId) {
    void resumePolzaJob(record);
  } else if (record.providerTaskId === null) {
    record.status = 'failed';
    record.error = 'Сервер перезапустился до отправки задания в Polza. Запусти генерацию ещё раз.';
    void saveJobs();
    void settleGenerationCredit(record.billingReservationId, false);
  } else {
    // Backward compatibility: old records used the Polza task ID as record.id.
    void resumePolzaJob(record);
  }
}
server.listen(PORT, '0.0.0.0', () => {
  console.log(`VibePhoto API server is running on http://localhost:${PORT}`);
});
