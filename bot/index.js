import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
function loadEnv() {
  try {
    const raw = readFileSync(path.join(rootDir, '.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!match || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2').trim();
    }
  } catch {}
}
loadEnv();

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_BOT_API_BASE = String(process.env.TELEGRAM_BOT_API_BASE || `https://api.telegram.org/bot${TOKEN}`).replace(/\/+$/, '');
const TELEGRAM_FILE_API_BASE = String(process.env.TELEGRAM_FILE_API_BASE || TELEGRAM_BOT_API_BASE.replace('api.telegram.org/bot', 'api.telegram.org/file/bot')).replace(/\/+$/, '');
const OWNER_TELEGRAM_ID = String(process.env.VIBEPHOTO_OWNER_TELEGRAM_ID || '').trim();
const POLZA_KEY = process.env.POLZA_API_KEY;
const MODEL = process.env.TELEGRAM_IMAGE_MODEL || 'google/gemini-2.5-flash-image';
const STUDIO_URL = process.env.VIBEPHOTO_STUDIO_URL || 'https://vibephoto.dramaturgxxx.workers.dev';
const STUDIO_BILLING_URL = `${STUDIO_URL.replace(/\/+$/, '')}/buy`;
const STUDIO_BUTTON = '🌐 VibePhoto Studio';
const STUDIO_MENU_BUTTON = { type: 'web_app', text: 'VibePhoto Studio', web_app: { url: STUDIO_URL } };
const BOT_ACTIONS_KEYBOARD = {
  inline_keyboard: [
    [{ text: '✨ New creation', callback_data: 'new_creation' }, { text: '✏️ Edit latest', callback_data: 'edit_current' }],
    [{ text: '🖼 My Creations', callback_data: 'works' }, { text: '🌐 VibePhoto Studio', web_app: { url: STUDIO_URL } }],
    [{ text: '💳 Balance & Buy Credits', web_app: { url: STUDIO_BILLING_URL } }],
    [{ text: '🧹 Reset photo', callback_data: 'reset_current' }]
  ]
};
const TG = TELEGRAM_BOT_API_BASE;
const VIBEPHOTO_API_URL = String(process.env.VIBEPHOTO_API_URL || 'https://bot-1796579512-8839-premiumsait-bk-ru.bothost.tech').replace(/\/+$/, '');
const POLZA = 'https://polza.ai/api/v1';
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const CREATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const sessions = new Map();
const CREATIONS_FILE = path.join(rootDir, 'data', 'telegram-creations.json');
const WELCOME_IMAGE = path.join(rootDir, 'public', 'templates', 'previews', '009-studio-glam.jpg');
let creations = {};

let offset = 0;

function errorDetails(error) {
  const cause = error?.cause;
  const code = cause?.code || error?.code || 'no-code';
  const causeMessage = cause?.message || '';
  return `${error?.message || String(error)}${code !== 'no-code' ? ` | code=${code}` : ''}${causeMessage && causeMessage !== error.message ? ` | cause=${causeMessage}` : ''}`;
}

async function fetchStage(stage, url, options = {}, retries = 0) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(url, options);
    } catch (error) {
      lastError = error;
      console.error(`[${stage}] network error (attempt ${attempt + 1}/${retries + 1}): ${errorDetails(error)}`);
      if (attempt < retries) await new Promise(resolve => setTimeout(resolve, 1200 * (attempt + 1)));
    }
  }
  throw new Error(`${stage}: ${errorDetails(lastError)}`);
}

if (!TOKEN) { console.error('[telegram] TELEGRAM_BOT_TOKEN is missing in .env'); process.exit(1); }
if (!POLZA_KEY) { console.error('[telegram] POLZA_API_KEY is missing in .env'); process.exit(1); }
try { creations = JSON.parse(await fs.readFile(CREATIONS_FILE, 'utf8')); } catch { creations = {}; }
async function saveCreations() {
  await fs.mkdir(path.dirname(CREATIONS_FILE), { recursive: true });
  await fs.writeFile(CREATIONS_FILE, JSON.stringify(creations, null, 2), 'utf8');
}
async function tg(method, payload = {}, retries = 0) {
  const response = await fetchStage(`telegram ${method}`, `${TG}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, retries);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.description || `Telegram API ${response.status}`);
  return data.result;
}

async function callBillingApi(endpoint, body, retries = 0) {
  const response = await fetchStage(`VibePhoto billing ${endpoint}`, `${VIBEPHOTO_API_URL}${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TOKEN}`
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(7000)
  }, retries);
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

async function settleChatGeneration(reservationId, succeeded) {
  if (!reservationId) return;
  try {
    const { response, data } = await callBillingApi('/api/billing/settle-generation', {
      reservationId,
      succeeded: succeeded === true
    });
    if (!response.ok || !data.ok) {
      console.error('[billing] Could not settle chat generation reservation:', data.error || response.status);
    }
  } catch (error) {
    console.error('[billing] Chat generation settlement request failed:', errorDetails(error));
  }
}

async function forwardPaymentSupport(message, chatId, userId) {
  if (!OWNER_TELEGRAM_ID || !/^\d+$/.test(OWNER_TELEGRAM_ID)) {
    return sendText(chatId, 'Payment support is not configured yet. Please try again later.');
  }
  const username = message.from?.username ? `@${message.from.username}` : 'no username';
  const displayName = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(' ') || 'Telegram user';
  const details = String(message.text || message.caption || 'Payment receipt or attachment sent.').slice(0, 3000);
  await sendText(OWNER_TELEGRAM_ID, `💳 VibePhoto payment support request\nFrom: ${displayName} (${username})\nTelegram ID: ${userId}\nChat ID: ${chatId}\n\n${details}`);
  if (message.message_id) {
    await tg('forwardMessage', {
      chat_id: OWNER_TELEGRAM_ID,
      from_chat_id: chatId,
      message_id: message.message_id
    });
  }
  return sendText(chatId, '✅ Your message has been sent to VibePhoto support. Please keep your Telegram payment receipt until the issue is resolved.');
}

async function handlePreCheckout(query) {
  let approved = false;
  let errorMessage = 'Не удалось проверить заказ. Закрой счёт и попробуй ещё раз.';
  try {
    const { response, data } = await callBillingApi('/api/billing/pre-checkout', {
      queryId: query.id,
      payload: query.invoice_payload,
      telegramUserId: String(query.from?.id || ''),
      currency: query.currency,
      totalAmount: query.total_amount
    });
    approved = response.ok && data.ok === true;
    if (!approved && data.error) errorMessage = data.error;
  } catch (error) {
    console.error('[billing] Pre-checkout verification failed:', errorDetails(error));
  }
  await tg('answerPreCheckoutQuery', {
    pre_checkout_query_id: query.id,
    ok: approved,
    ...(!approved ? { error_message: errorMessage.slice(0, 200) } : {})
  });
}

async function handleSuccessfulPayment(message) {
  const payment = message.successful_payment;
  if (!payment) return;
  try {
    const { response, data } = await callBillingApi('/api/billing/confirm', {
      payload: payment.invoice_payload,
      telegramUserId: String(message.from?.id || ''),
      currency: payment.currency,
      totalAmount: payment.total_amount,
      chargeId: payment.telegram_payment_charge_id,
      providerChargeId: payment.provider_payment_charge_id || ''
    }, 2);
    if (!response.ok || !data.ok) {
      console.error('[billing] Successful Telegram payment was not credited:', data.error || response.status);
      await sendText(message.chat.id, '✅ Telegram сообщил об оплате, но баланс пока не обновился. Не оплачивай повторно — мы повторяем проверку. При необходимости используй /paysupport.');
      throw new Error(data.error || `Billing API returned ${response.status}`);
    }
    await sendText(
      message.chat.id,
      data.duplicate
        ? `✅ This payment was already processed. Your VibePhoto balance is ${data.credits} credits.`
        : `✅ Payment received! ${data.addedCredits} credits have been added. Your balance is now ${data.credits} credits.`,
      BOT_ACTIONS_KEYBOARD
    );
  } catch (error) {
    console.error('[billing] Could not confirm Telegram payment; update will be retried:', errorDetails(error));
    await sendText(message.chat.id, '✅ Telegram сообщил об оплате, но баланс пока обновляется. Не оплачивай повторно — мы повторяем проверку. При необходимости используй /paysupport.');
    throw error;
  }
}
async function sendText(chatId, text, reply_markup) {
  return tg('sendMessage', { chat_id: chatId, text, ...(reply_markup ? { reply_markup } : {}) });
}
async function sendStudioPlaceholder(chatId) {
  return tg('sendMessage', { chat_id: chatId, text: '✨ Open VibePhoto Studio right here in Telegram.', reply_markup: { inline_keyboard: [[{ text: 'Open VibePhoto Studio', web_app: { url: STUDIO_URL } }]] } });
}
async function sendStudioKeyboard(chatId) {
  return sendText(chatId, '🎨 *In VibePhoto Studio:* browse ready-made templates, choose a style, upload your photo, and generate step by step. Open Studio with the button below or the Telegram Menu button. Use the chat whenever you want to create from a text description or edit a photo freely.', { remove_keyboard: true });
}
async function sendWelcome(chatId) {
  const caption = `Welcome to VibePhoto! ✨

*CHOOSE HOW YOU WANT TO CREATE*

💬 *1. Right here in the Telegram chat*
• *Create a new image:* type what you want to see and send the message.
• *Edit a photo:* send a photo with your instructions in the caption, or send the photo first and instructions in the next message.
• *Refine:* after I send the result, describe the next change. Tap *New creation* before starting a completely new image.

🎨 *2. In VibePhoto Studio*
Open Studio using the button below or the Telegram Menu button. Browse ready-made templates, choose a style, upload your photo, and generate step by step.

Your creations are saved in *My Creations*. When your Telegram account is connected, your chat and Studio creations can be found in the shared gallery.`;
  const keyboard = { inline_keyboard: [
    [{ text: '✨ New creation', callback_data: 'create' }],
    [{ text: '🖼 My Creations', callback_data: 'works' }, { text: '🌐 Explore VibePhoto Studio', web_app: { url: STUDIO_URL } }],
    [{ text: '💳 Balance & Buy Credits', web_app: { url: STUDIO_BILLING_URL } }],
    [{ text: '✏️ Edit latest', callback_data: 'edit_current' }, { text: '🧹 Reset photo', callback_data: 'reset_current' }],
    [{ text: '❔ How to use', callback_data: 'help' }]
  ] };
  try {
    const bytes = await fs.readFile(WELCOME_IMAGE);
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', caption);
    form.append('parse_mode', 'Markdown');
    form.append('reply_markup', JSON.stringify(keyboard));
    form.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'vibephoto-welcome.jpg');
    const response = await fetchStage('telegram sendPhoto', `${TG}/sendPhoto`, { method: 'POST', body: form });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.description || 'Welcome image failed');
    await sendStudioKeyboard(chatId);
  } catch (error) {
    console.warn('[telegram] welcome image unavailable:', error.message);
    await sendText(chatId, caption, keyboard);
    await sendStudioKeyboard(chatId);
  }
}
function getSession(userId) {
  const key = String(userId);
  if (!sessions.has(key)) sessions.set(key, { mode: 'create', pendingImage: null, lastImage: null, busy: false });
  return sessions.get(key);
}
function extractImageUrl(value, depth = 0, seen = new Set()) {
  if (!value || typeof value !== 'object' || depth > 8 || seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) { if (typeof item === 'string' && /^https?:\/\//i.test(item)) return item; const found = extractImageUrl(item, depth + 1, seen); if (found) return found; }
    return null;
  }
  for (const key of ['url','image_url','imageUrl','download_url','downloadUrl']) if (typeof value[key] === 'string' && /^https?:\/\//i.test(value[key])) return value[key];
  for (const key of ['outputs','images','output','result','data','artifacts','files']) { const found = extractImageUrl(value[key], depth + 1, seen); if (found) return found; }
  return null;
}
function statusOf(job) { return String(job?.status || job?.data?.status || '').toLowerCase(); }
async function getTelegramImage(fileId) {
  const file = await tg('getFile', { file_id: fileId });
  if (file.file_size && file.file_size > MAX_IMAGE_BYTES) throw new Error('Please send an image smaller than 15 MB.');
  const response = await fetchStage('telegram photo download', `${TELEGRAM_FILE_API_BASE}/${file.file_path}`, {}, 2);
  if (!response.ok) throw new Error('Could not download that photo. Please try again.');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('Please send an image smaller than 15 MB.');
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}
function polzaErrorDetails(payload) {
  const error = payload?.error && typeof payload.error === 'object'
    ? payload.error
    : (payload?.data?.error && typeof payload.data.error === 'object' ? payload.data.error : {});
  const metadata = error.metadata || payload?.metadata || payload?.data?.metadata || {};
  return {
    code: error.code || payload?.code || payload?.data?.code || null,
    message: error.message || (typeof payload?.error === 'string' ? payload.error : '') || payload?.message || payload?.data?.message || null,
    traceId: error.trace_id || error.traceId || payload?.trace_id || payload?.traceId || payload?.data?.trace_id || null,
    provider: metadata.provider_name || metadata.provider || null,
    reason: metadata.reason || null,
    raw: metadata.raw || null
  };
}

async function uploadReferenceImageToPolza(imageData) {
  const match = String(imageData || '').match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!match) throw new Error('The reference photo has an unsupported format. Please send a JPEG, PNG, or WebP image.');

  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('The reference photo is empty or larger than 15 MB. Please send a smaller image.');
  }

  const extension = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : 'jpg';
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), `vibephoto-reference.${extension}`);
  form.append('storagePolicy', 'TEMP_UPLOAD');

  const response = await fetchStage('polza reference image upload', `${POLZA}/storage/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${POLZA_KEY}` },
    body: form
  }, 1);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.url) {
    const details = polzaErrorDetails(payload);
    console.error('[polza] reference image upload failed', {
      httpStatus: response.status,
      mimeType: mime,
      sizeBytes: bytes.length,
      ...details
    });
    throw new Error(details.message || `Could not upload the reference photo to the image service (${response.status}).`);
  }

  console.info('[polza] reference image uploaded', { mimeType: mime, sizeBytes: bytes.length });
  return payload.url;
}

async function generateImage(prompt, imageData = null) {
  const fullPrompt = imageData
    ? `Edit the provided photo according to the user's instructions. Treat the uploaded image as the source image. Preserve the subject's identity, recognizable facial features, and natural appearance unless the user explicitly asks to change them. Make only the requested changes and keep all other important details consistent.\n\nANIMAL AND SCENE PRESERVATION: Unless the user explicitly asks to change or remove a particular animal, preserve every animal and pet already present in the source photo, including its species, count, appearance, position, pose, accessories, and interaction with the person. If the requested edit changes the person's appearance, clothing, or background, do not remove, replace, duplicate, crop out, or otherwise alter the pet. Also keep other meaningful scene details that the user did not ask to change.\n\nUser request: ${prompt}`
    : `Create a high-quality image from scratch based on this description. Follow the user's creative direction closely.\n\nUser request: ${prompt}`;
  const input = { prompt: fullPrompt, aspect_ratio: '3:4', image_resolution: '1K', max_images: 1 };
  // Upload reference images to Polza Storage first. Nano Banana's Media API
  // accepts the resulting public file URL as a typed image reference.
  if (imageData) {
    const referenceUrl = await uploadReferenceImageToPolza(imageData);
    input.images = [{ type: 'url', data: referenceUrl }];
  }
  let response = await fetchStage('polza generation request', `${POLZA}/media`, {
    method: 'POST', headers: { Authorization: `Bearer ${POLZA_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, async: true, input })
  });
  let job = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = polzaErrorDetails(job);
    console.error('[polza] generation request rejected', { model: MODEL, httpStatus: response.status, ...details });
    const error = new Error(details.message || `Image service error (${response.status}).`);
    error.status = response.status;
    error.code = details.code || undefined;
    error.reason = details.reason || undefined;
    error.raw = details.raw || undefined;
    throw error;
  }
  if (!job.id) {
    const direct = extractImageUrl(job);
    if (direct) return direct;
    throw new Error('The image service did not return a job ID.');
  }
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    if (['completed','succeeded','success'].includes(statusOf(job))) {
      const url = extractImageUrl(job);
      if (url) return url;
      throw new Error('The image service finished but returned no image link.');
    }
    if (['failed','cancelled','canceled'].includes(statusOf(job))) {
      const details = polzaErrorDetails(job);
      console.error('[polza] generation job failed', { model: MODEL, jobId: job.id, ...details });
      const error = new Error(details.message || 'The image could not be generated.');
      error.code = details.code || undefined;
      error.reason = details.reason || undefined;
      error.raw = details.raw || undefined;
      throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 4000));
    response = await fetchStage('polza job status', `${POLZA}/media/${encodeURIComponent(job.id)}`, { headers: { Authorization: `Bearer ${POLZA_KEY}` } }, 2);
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      const details = polzaErrorDetails(failure);
      console.error('[polza] generation status request failed', { model: MODEL, jobId: job.id, httpStatus: response.status, ...details });
      throw new Error(details.message || `Could not check generation status (${response.status}).`);
    }
    job = await response.json().catch(() => ({}));
  }
  throw new Error('Generation is taking too long. Please try again.');
}

function isProviderRateLimitError(error) {
  const details = [
    error?.message,
    error?.code,
    error?.reason,
    error?.raw,
    error?.cause?.message
  ].filter(Boolean).join(' ').toLowerCase();

  return Number(error?.status) === 429 ||
    /429|rate.?limit|too many requests|provider.{0,30}limit|limit.{0,30}requests|лимит.{0,30}запрос|запрос.{0,30}лимит/i.test(details);
}

async function generateImageWithRetry(prompt, imageData = null) {
  const retryDelays = [5000, 15000];

  for (let attempt = 0; ; attempt++) {
    try {
      return await generateImage(prompt, imageData);
    } catch (error) {
      if (!isProviderRateLimitError(error) || attempt >= retryDelays.length) {
        throw error;
      }

      const delay = retryDelays[attempt];
      console.warn('[polza] Gemini provider rate limit; retrying after delay', {
        model: MODEL,
        retry: attempt + 1,
        delayMs: delay
      });
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}

async function downloadGeneratedImage(url) {
  const response = await fetchStage('polza image download', url, {}, 3);
  if (!response.ok) throw new Error(`Could not download the generated image (${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error('The generated image is empty or larger than 15 MB.');
  const header = response.headers.get('content-type') || '';
  const mime = header.includes('png') ? 'image/png' : header.includes('webp') ? 'image/webp' : 'image/jpeg';
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  return { bytes, mime, ext };
}
async function sendPhotoBytes(chatId, bytes, mime, filename, caption, replyMarkup) {
  const retryDelays = [2500, 6000];
  let lastError;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    // Rebuild multipart FormData for every attempt so each fetch gets a fresh body.
    const form = new FormData();
    form.append('chat_id', String(chatId));
    if (caption) form.append('caption', caption);
    if (replyMarkup) form.append('reply_markup', JSON.stringify(replyMarkup));
    form.append('photo', new Blob([bytes], { type: mime }), filename);

    try {
      const response = await fetchStage('telegram sendPhoto', TG + '/sendPhoto', { method: 'POST', body: form });
      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data.ok) {
        const error = new Error(data.description || ('Telegram sendPhoto failed (' + response.status + ').'));
        error.status = response.status;
        const retryableStatus = [408, 425, 429, 500, 502, 503, 504].includes(response.status);
        if (!retryableStatus || attempt >= retryDelays.length) {
          error.telegramPhotoDelivery = true;
          throw error;
        }
        lastError = error;
      } else {
        return data.result;
      }
    } catch (error) {
      if (error.telegramPhotoDelivery) throw error;
      lastError = error;
      const details = errorDetails(error);
      const transientNetworkError = /ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|fetch failed/i.test(details);
      if (!transientNetworkError || attempt >= retryDelays.length) {
        error.telegramPhotoDelivery = true;
        throw error;
      }
    }

    const delay = retryDelays[attempt];
    console.warn('[telegram] photo upload failed; retrying', {
      attempt: attempt + 1,
      nextDelayMs: delay,
      error: errorDetails(lastError)
    });
    await new Promise(resolve => setTimeout(resolve, delay));
  }

  const error = lastError || new Error('Telegram photo delivery failed.');
  error.telegramPhotoDelivery = true;
  throw error;
}
async function sendStoredCreation(chatId, item) {
  if (item.file) {
    const bytes = await fs.readFile(path.join(rootDir, item.file));
    const ext = path.extname(item.file).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return sendPhotoBytes(chatId, bytes, mime, path.basename(item.file), `✨ ${item.prompt || 'VibePhoto'} · ${new Date(item.createdAt).toLocaleDateString('en-GB')}`);
  }
  // Backward compatibility with older history entries.
  const { bytes, mime, ext } = await downloadGeneratedImage(item.url);
  return sendPhotoBytes(chatId, bytes, mime, `vibephoto.${ext}`, `✨ ${item.prompt || 'VibePhoto'} · ${new Date(item.createdAt).toLocaleDateString('en-GB')}`);
}
async function syncCreationToStudio(userId, prompt, downloaded, sourceId, createdAt) {
  const response = await fetchStage('studio gallery sync', `${VIBEPHOTO_API_URL}/api/telegram/creations`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      userId: String(userId),
      prompt: String(prompt || '').slice(0, 500),
      mimeType: downloaded.mime,
      imageBase64: downloaded.bytes.toString('base64'),
      sourceId: String(sourceId || ''),
      createdAt: Number(createdAt) || Date.now()
    })
  }, 1);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || `Studio API returned ${response.status}`);
  return data;
}

async function syncSavedCreationsToStudio() {
  const cutoff = Date.now() - CREATION_TTL_MS;
  let synced = 0;
  for (const [chatUserId, history] of Object.entries(creations)) {
    for (const item of [...(Array.isArray(history) ? history : [])].reverse()) {
      const createdAt = new Date(item.createdAt || 0).getTime();
      if (!Number.isFinite(createdAt) || createdAt < cutoff) continue;

      try {
        let downloaded;
        if (item.file) {
          const absolutePath = path.resolve(rootDir, item.file);
          if (!absolutePath.startsWith(rootDir + path.sep)) continue;
          const bytes = await fs.readFile(absolutePath);
          if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) continue;
          const ext = path.extname(absolutePath).toLowerCase();
          const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
          downloaded = { bytes, mime, ext: ext.slice(1) || 'jpg' };
        } else if (item.url) {
          downloaded = await downloadGeneratedImage(item.url);
        } else {
          continue;
        }

        const userId = String(item.userId || chatUserId);
        const sourceId = String(item.file || item.url || `${chatUserId}:${createdAt}`);
        await syncCreationToStudio(userId, item.prompt || 'Telegram creation', downloaded, sourceId, createdAt);
        synced += 1;
      } catch (error) {
        console.warn('[gallery] could not import an older Telegram creation:', error.message);
      }
      await new Promise(resolve => setTimeout(resolve, 180));
    }
  }
  console.info('[gallery] legacy Telegram gallery import finished', { checked: synced });
}

async function runPrompt(chatId, session, prompt, userId = chatId) {
  if (session.busy) return sendText(chatId, 'I’m still creating your previous image. Please wait a moment.');
  if (!prompt?.trim()) return sendText(chatId, 'Please describe the image you want, or tell me what to change in your photo.');
  session.busy = true;
  const sourceImage = session.pendingImage || (session.mode === 'edit' ? session.lastImage : null) || null;
  session.pendingImage = null;
  let reservationId = '';
  let reservationSettled = false;
  let creationSaved = false;
  try {
    const { response: billingResponse, data: billingData } = await callBillingApi('/api/billing/reserve-generation', {
      telegramUserId: String(userId),
      requestId: randomUUID()
    });
    if (!billingResponse.ok || !billingData.ok) {
      if (billingResponse.status === 402 || billingData.error === 'insufficient_credits') {
        return sendText(
          chatId,
          '🎟 Your free generation has already been used. Open VibePhoto Studio to buy credits. Your credit balance is shared between the chat and Studio.',
          { inline_keyboard: [[{ text: '🛍 Buy credits in VibePhoto Studio', web_app: { url: STUDIO_BILLING_URL } }]] }
        );
      }
      throw new Error(billingData.error || billingData.message || 'Could not check your VibePhoto balance.');
    }
    const billingEnabled = billingData.billingEnabled === true;
    reservationId = String(billingData.reservationId || '');
    if (billingEnabled && !reservationId) throw new Error('The billing service did not return a generation reservation.');

    await sendText(chatId, sourceImage ? '✨ Editing your photo… I’m keeping the original subject recognizable.' : '✨ Creating your image… This may take a minute or two.');
    const imageUrl = await generateImageWithRetry(prompt.trim(), sourceImage);
    const downloaded = await downloadGeneratedImage(imageUrl);
    session.lastImage = 'data:' + downloaded.mime + ';base64,' + downloaded.bytes.toString('base64');
    session.mode = 'edit';

    // Persist the completed image before delivery so a Telegram timeout
    // never destroys the only copy of a successful generation.
    const history = creations[String(chatId)] || [];
    const creationDir = path.join(rootDir, 'data', 'telegram-creations', String(chatId));
    await fs.mkdir(creationDir, { recursive: true });
    const createdAt = Date.now();
    const filename = String(createdAt) + '.' + downloaded.ext;
    const relativeFile = path.join('data', 'telegram-creations', String(chatId), filename);
    await fs.writeFile(path.join(rootDir, relativeFile), downloaded.bytes);
    history.unshift({ file: relativeFile, userId: String(userId), prompt: prompt.trim().slice(0, 180), createdAt: new Date(createdAt).toISOString() });
    creations[String(chatId)] = history.slice(0, 20);
    await saveCreations();
    creationSaved = true;

    try {
      await syncCreationToStudio(userId, prompt.trim(), downloaded, relativeFile, createdAt);
      console.info('[gallery] synced creation to VibePhoto Studio', { userId: String(userId) });
    } catch (syncError) {
      console.warn('[gallery] could not sync creation to Studio; bot history is still saved:', syncError.message);
    }

    await sendPhotoBytes(chatId, downloaded.bytes, downloaded.mime, 'vibephoto.' + downloaded.ext, '✨ Your VibePhoto is ready! Choose what to do next:', { inline_keyboard: [[{ text: '✏️ Edit this image', callback_data: 'edit_current' }, { text: '✨ New creation', callback_data: 'new_creation' }]] });

    // The user has received the image; consume the reserved credit exactly once.
    await settleChatGeneration(reservationId, true);
    reservationSettled = true;

    await sendText(chatId, '✨ Want to change something? Just describe the next edit and I’ll update this image.\n\n🆕 Want a completely new image? Tap “New creation” below the image first, then send a new description.');
  } catch (error) {
    console.error('[telegram] generation workflow failed:', errorDetails(error));
    if (reservationId && !reservationSettled) {
      await settleChatGeneration(reservationId, false);
      reservationSettled = true;
    }
    if (sourceImage && !session.pendingImage) { session.pendingImage = sourceImage; session.mode = 'edit'; }
    if (error.telegramPhotoDelivery && creationSaved) {
      await sendText(
        chatId,
        '✨ The image was created and saved to My Creations, but Telegram timed out while delivering the photo. Your reserved credit has been returned. Tap My Creations below to open the saved result.',
        BOT_ACTIONS_KEYBOARD
      );
    } else {
      await sendText(chatId, 'I couldn’t finish that image: ' + error.message + '\n\nIf a credit was reserved, it has been returned. Please try again with a new message.');
    }
  } finally { session.busy = false; }
}
async function handlePhoto(message) {
  const chatId = message.chat.id;
  const session = getSession(String(message.from?.id || chatId));
  if (session.busy) return sendText(chatId, 'I’m still working on your previous image. Please wait before sending another one.');
  try {
    const photo = message.photo?.at(-1);
    if (!photo) return sendText(chatId, 'Please send the image as a photo, not as a file.');
    const data = await getTelegramImage(photo.file_id);
    const caption = message.caption?.trim();
    session.pendingImage = data;
    session.lastImage = null;
    session.mode = 'edit';
    if (caption) return runPrompt(chatId, session, caption, String(message.from?.id || chatId));
    await sendText(chatId, '📸 Got your photo! Now tell me what you’d like to change.\n\nFor example: “Put me in a Paris street café at golden hour, wearing an elegant beige coat. Keep my face natural and recognizable.”');
  } catch (error) { await sendText(chatId, error.message); }
}
async function handleCallback(query) {
  const chatId = query.message.chat.id;
  const data = query.data || '';
  await tg('answerCallbackQuery', { callback_query_id: query.id }).catch(() => {});
  if (data === 'home') return sendWelcome(chatId);
  if (data === 'create' || data === 'new_creation') { const session = getSession(String(query.from?.id || chatId)); session.mode = 'create'; session.pendingImage = null; session.lastImage = null; return sendText(chatId, '✨ Ready for a new image!\n\nType a description and send it to create an image from scratch, or send a photo with instructions to edit it. Your previous image will not be used.'); }
  if (data === 'edit_current') {
    const session = getSession(String(query.from?.id || chatId));
    const messagePhoto = query.message?.photo?.at(-1);

    // Use the photo attached to the exact Telegram message whose button was pressed.
    // This also survives bot restarts because the image is downloaded from Telegram,
    // rather than relying on the in-memory session.lastImage value.
    if (messagePhoto?.file_id) {
      try {
        const selectedImage = await getTelegramImage(messagePhoto.file_id);
        session.mode = 'edit';
        session.pendingImage = selectedImage;
        session.lastImage = selectedImage;
        return sendText(chatId, '✏️ I’ve selected the image above. Describe what you’d like to change.');
      } catch (error) {
        console.error('[telegram] could not load the image attached to Edit this image:', errorDetails(error));
        return sendText(chatId, 'I couldn’t load that image from Telegram. Please send it again, then describe what you’d like to change.');
      }
    }

    // Backward-compatible fallback for older non-photo buttons.
    if (!session.lastImage) {
      return sendText(chatId, 'Send me a photo first, then describe what you want to change.');
    }
    session.mode = 'edit';
    session.pendingImage = null;
    return sendText(chatId, '✏️ Edit mode is on. Describe the next change to your latest image.');
  }
  if (data === 'help') return sendText(chatId, 'How to use VibePhoto:\n\n💬 *1. In the Telegram chat*\n• Create: type a description and send it.\n• Edit: send a photo with instructions in its caption, or send the photo first and instructions next.\n• Refine: after a result, describe the next change. Tap “New creation” before starting a separate image.\n\n🎨 *2. In VibePhoto Studio*\nOpen Studio from the button below the welcome message or the Telegram Menu. Browse ready-made templates, choose a look, upload a photo, and generate step by step.\n\n🖼 *My Creations* shows your saved images. With your Telegram account connected, chat and Studio creations are available in the shared gallery.', BOT_ACTIONS_KEYBOARD);
  if (data === 'reset_current') {
    sessions.set(String(query.from?.id || chatId), { mode: 'create', pendingImage: null, lastImage: null, busy: false });
    return sendText(chatId, '🧹 Current photo cleared. Send a new prompt or upload another photo.', BOT_ACTIONS_KEYBOARD);
  }
  if (data === 'studio') return sendStudioPlaceholder(chatId);
  if (data === 'works') {
    const history = creations[String(chatId)] || [];
    if (!history.length) return sendText(chatId, 'No creations yet. Send me a prompt or a photo to make your first one.');
    await sendText(chatId, `Your latest creations (${history.length}):`);
    for (const item of history.slice(0, 5)) {
      try { await sendStoredCreation(chatId, item); }
      catch (error) { console.warn('[telegram] could not resend saved creation:', error.message); await sendText(chatId, `✨ ${item.prompt || 'VibePhoto'} — this saved image could not be opened.`); }
    }
  }
}
async function handleUpdate(update) {
  if (update.pre_checkout_query) return handlePreCheckout(update.pre_checkout_query);
  if (update.message?.successful_payment) return handleSuccessfulPayment(update.message);
  if (update.callback_query) return handleCallback(update.callback_query);
  const message = update.message;
  if (!message) return;
  const chatId = message.chat.id;
  const userId = String(message.from?.id || chatId);
  const text = message.text || '';
  if (text === STUDIO_BUTTON) return sendStudioPlaceholder(chatId);
  if (text.startsWith('/start') || text.startsWith('/menu')) return sendWelcome(chatId);
  if (text.startsWith('/new')) { const session = getSession(userId); session.mode = 'create'; session.pendingImage = null; session.lastImage = null; return sendText(chatId, '✨ Ready for a new image!\n\nType a description and send it to create an image from scratch, or send a photo with instructions to edit it. Your previous image will not be used.'); }
  if (text.startsWith('/edit')) { const session = getSession(userId); if (!session.lastImage) return sendText(chatId, 'There is no current image to edit. Send a photo first.'); session.mode = 'edit'; return sendText(chatId, '✏️ Edit mode is on. Describe the changes you want.'); }
  if (text.startsWith('/reset') || text.startsWith('/cancel')) { sessions.set(userId, { mode: 'create', pendingImage: null, lastImage: null, busy: false }); return sendText(chatId, '🧹 Current image cleared. Send a prompt or a new photo to start again.'); }
  if (text.startsWith('/help')) return handleCallback({ id: '0', message, from: message.from, data: 'help' });
  if (text.startsWith('/terms')) return sendText(chatId, `VibePhoto Terms of Use / Условия использования:\n${STUDIO_URL}/terms.html`);
  if (text.startsWith('/myid')) return sendText(chatId, `Your Telegram ID: ${userId}`);
  if (text.startsWith('/paysupport')) {
    if (!OWNER_TELEGRAM_ID || !/^\d+$/.test(OWNER_TELEGRAM_ID)) {
      return sendText(chatId, 'Payment support is not configured yet. Please try again later.');
    }
    getSession(userId).paymentSupportPending = true;
    return sendText(chatId, '💳 Describe your payment issue or send a Telegram Stars receipt in your next message. Our support team will receive it here.');
  }
  if (text.startsWith('/buy') || text.startsWith('/balance')) return sendText(chatId, 'Open VibePhoto Studio to see your shared balance and buy credits. Your balance works in both the chat and Studio.', { inline_keyboard: [[{ text: '🛍 Balance & Buy Credits', web_app: { url: STUDIO_BILLING_URL } }]] });
  const supportSession = getSession(userId);
  if (supportSession.paymentSupportPending) {
    supportSession.paymentSupportPending = false;
    return forwardPaymentSupport(message, chatId, userId);
  }
  if (message.photo?.length) return handlePhoto(message);
  if (text.trim()) {
    const session = getSession(userId);
    return runPrompt(chatId, session, text, userId);
  }
  if (message.document) return sendText(chatId, 'Please send the image as a photo, or describe what you want to create.');
}

console.log(`[telegram] Starting VibePhoto chat bot with model ${MODEL}`);
try {
  const identity = await tg('getMe');
  const response = await fetchStage('API Telegram token check', `${VIBEPHOTO_API_URL}/api/telegram/bot-auth-check`, {
    headers: { Authorization: `Bearer ${TOKEN}` }
  }, 1);
  const check = await response.json().catch(() => ({}));
  if (response.ok && check.botAuthorized) {
    console.info('[auth-check] API accepts this bot token', { botUsername: identity.username || 'unknown' });
  } else {
    console.error('[auth-check] API does NOT accept this bot token', { botUsername: identity.username || 'unknown', apiStatus: response.status });
  }
} catch (error) {
  console.error('[auth-check] Could not verify bot/API token match:', error.message);
}
await tg('setChatMenuButton', { menu_button: STUDIO_MENU_BUTTON }).then(() => console.info('[telegram] VibePhoto Studio menu button configured')).catch(error => console.warn('[telegram] Could not configure Studio menu button:', error.message));
await tg('setMyCommands', { commands: [
  { command: 'new', description: 'Start a completely new creation' },
  { command: 'edit', description: 'Edit the latest image' },
  { command: 'reset', description: 'Clear the current image' },
  { command: 'buy', description: 'View balance and buy credits' },
  { command: 'terms', description: 'VibePhoto terms of use' },
  { command: 'paysupport', description: 'Payment support' },
  { command: 'myid', description: 'Show your Telegram ID for owner setup' },
  { command: 'help', description: 'How to use VibePhoto' }
]}).catch(error => console.warn('[telegram] Could not register bot commands:', error.message));
void syncSavedCreationsToStudio();
while (true) {
  try {
    const updates = await tg('getUpdates', { offset, timeout: 30, allowed_updates: ['message','callback_query','pre_checkout_query'] }, 3);
    for (const update of updates) {
      if (update.pre_checkout_query) {
        offset = update.update_id + 1;
        try { await handleUpdate(update); } catch (error) { console.error('[telegram] pre-checkout update error:', error.message); }
      } else if (update.message?.successful_payment) {
        try {
          await handleUpdate(update);
          offset = update.update_id + 1;
        } catch (error) {
          console.error('[telegram] payment update will be retried before acknowledging:', error.message);
          break;
        }
      } else {
        offset = update.update_id + 1;
        void handleUpdate(update).catch((error) => console.error('[telegram] update error:', error.message));
      }
    }
  } catch (error) {
    console.error('[telegram] getUpdates failed:', errorDetails(error));
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
}
