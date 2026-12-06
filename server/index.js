import http from 'node:http';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
const JOBS_FILE = path.join(rootDir, 'data', 'polza-jobs.json');
const jobs = new Map();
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
    await fs.mkdir(path.dirname(JOBS_FILE), { recursive: true });
    const live = [...jobs.values()].filter((job) => Date.now() - Number(job.createdAt || 0) < CREATION_TTL_MS);
    await fs.writeFile(JOBS_FILE, JSON.stringify(live, null, 2), 'utf8');
  }).catch((error) => console.error('[jobs] save failed:', error.message));
  return jobsWriteQueue;
}
async function resumePolzaJob(record) {
  const apiKey = process.env.POLZA_API_KEY;
  if (!apiKey || !record?.id || record.status !== 'processing') return;
  console.info('[jobs] resuming existing Polza task after server restart', { taskId: record.id });
  let failures = 0;
  while (Date.now() - Number(record.createdAt) < CREATION_TTL_MS && record.status === 'processing') {
    try {
      const response = await polzaRequest(`${POLZA_API}/media/${encodeURIComponent(record.id)}`, { headers: { Authorization: `Bearer ${apiKey}` } }, 30000);
      if (!response.ok) throw new Error(`Polza status ${response.status}`);
      const data = await response.json().catch(() => ({}));
      failures = 0;
      const status = getJobStatus(data);
      if (['completed', 'succeeded', 'success'].includes(status)) {
        const imageUrl = extractImageUrl(data);
        if (imageUrl) { record.status = 'completed'; record.imageUrl = imageUrl; record.completedAt = Date.now(); await saveJobs(); return; }
      }
      if (['failed', 'cancelled', 'canceled'].includes(status)) {
        record.status = 'failed'; record.error = data.error?.message || data.message || 'Polza не смогла завершить генерацию.'; await saveJobs(); return;
      }
    } catch (error) {
      failures += 1;
      console.warn('[jobs] resume polling failed; retrying same task', { taskId: record.id, attempt: failures, message: error.message });
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(20000, 4000 + failures * 2000)));
  }
  if (record.status === 'processing') { record.status = 'expired'; await saveJobs(); }
}

function publicJob(job) {
  return { id: job.id, clientId: job.clientId, status: job.status, imageUrl: job.imageUrl || null,
    template: job.template || null, createdAt: job.createdAt, error: job.error || null };
}


// Keep in sync with COUPLE_TEMPLATE_IDS in src/App.jsx.
const COUPLE_TEMPLATE_IDS = new Set([
  'tpl-021', 'tpl-022', 'tpl-023', 'tpl-024', 'tpl-025',
  'tpl-026', 'tpl-027', 'tpl-028', 'tpl-091', 'tpl-092',
  'tpl-085', 'tpl-086', 'tpl-087'
]);

const json = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': process.env.ALLOWED_ORIGIN || 'http://localhost:5173',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  });
  res.end(JSON.stringify(data));
};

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

async function loadTemplateCatalog() {
  const candidates = [
    path.join(rootDir, 'src', 'data', 'templates.json'),
    path.join(__dirname, 'data', 'templates.json'),
    path.join(rootDir, 'data', 'templates.json')
  ];
  let lastError;
  for (const candidate of [...new Set(candidates)]) {
    try {
      const parsed = JSON.parse(await fs.readFile(candidate, 'utf8'));
      if (Array.isArray(parsed?.templates)) return parsed;
      lastError = new Error('Catalog JSON does not contain a templates array.');
    } catch (error) {
      lastError = error;
    }
  }
  console.error('[catalog] unable to load templates.json from the API service bundle', lastError?.message || 'Unknown error');
  throw Object.assign(new Error('Сервер не смог загрузить каталог шаблонов. Обнови API-сервис и повтори запрос.'), { status: 500 });
}

async function loadTemplatePreview(templatePreview) {
  const relative = String(templatePreview || '').replace(/^\\/+/, '');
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
  const publicOrigin = String(process.env.VIBEPHOTO_STUDIO_URL || process.env.ALLOWED_ORIGIN || '').replace(/\\/$/, '');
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

async function generatePhoto({ templateId, imageDataUrl, imageDataUrl2, aspectRatio, language, clientId }) {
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
  const model = process.env.POLZA_IMAGE_MODEL || DEFAULT_MODEL;
  let referenceImages = [{ type: 'url', data: imageDataUrl }];
  if (isCouple) referenceImages.push({ type: 'url', data: imageDataUrl2 });
  try {
    const previewBytes = await loadTemplatePreview(template.preview);
    if (previewBytes) {
      const previewMime = path.extname(String(template.preview || '')).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
      referenceImages.push({ type: 'url', data: `data:${previewMime};base64,${previewBytes.toString('base64')}` });
    } else {
      console.warn('[catalog] template preview unavailable; continuing with uploaded identity photo only', { templateId });
    }
  } catch (error) {
    console.warn('[catalog] template preview could not be loaded', { templateId, message: error.message });
  }

  console.info('[generation] request', { templateId, isCouple, aspectRatio: selectedAspectRatio, referenceImageCount: referenceImages.length, model });

  const createResponse = await polzaRequest(`${POLZA_API}/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model,
      async: true,
      input: {
        prompt: makePrompt(template, language, isCouple, selectedAspectRatio),
        aspect_ratio: selectedAspectRatio,
        image_resolution: '1K',
        images: referenceImages,
        max_images: 1
      }
    })
  });

  const createData = await createResponse.json().catch(() => ({}));
  if (!createResponse.ok) {
    const message = createData.error?.message || createData.message || `Polza AI вернула ошибку (${createResponse.status}).`;
    throw Object.assign(new Error(message), { status: createResponse.status === 401 ? 502 : 502 });
  }
  if (!createData.id) {
    if (createData.data?.url) return createData.data.url;
    throw Object.assign(new Error('Polza AI не вернула идентификатор задачи. Проверь модель и параметры API.'), { status: 502 });
  }

  const record = { id: createData.id, clientId, status: 'processing', createdAt: Date.now(), template: { id: template.id, title: template.name?.en || template.title || 'VibePhoto' } };
  jobs.set(record.id, record);
  await saveJobs();

  const deadline = Date.now() + 7 * 24 * 60 * 60 * 1000;
  let job = createData;
  let consecutivePollErrors = 0;
  while (Date.now() < deadline) {
    const status = getJobStatus(job);
    if (['completed', 'succeeded', 'success'].includes(status)) {
      const resultUrl = extractImageUrl(job);
      if (resultUrl) { record.status = 'completed'; record.imageUrl = resultUrl; record.completedAt = Date.now(); await saveJobs(); return resultUrl; }

      // Keep the diagnostic useful without printing private image data or API keys.
      const topKeys = Object.keys(job || {});
      const dataKeys = job?.data && typeof job.data === 'object' ? Object.keys(job.data) : [];
      console.error('[generation] Polza task completed without a recognized image URL. Response keys:', {
        topLevel: topKeys,
        data: dataKeys
      });
      throw Object.assign(new Error('Polza AI завершила задачу, но сервер не смог найти ссылку на изображение. В журнале сервера сохранена структура ответа без содержимого фотографий.'), { status: 502 });
    }
    if (['failed', 'cancelled', 'canceled'].includes(status)) {
      const message = job.error?.message || job.data?.error?.message || job.message || job.data?.message || 'Polza AI не смогла создать изображение.';
      record.status = 'failed'; record.error = message; await saveJobs();
      throw Object.assign(new Error(message), { status: 502 });
    }
    await new Promise((resolve) => setTimeout(resolve, 4000));
    let pollResponse;
    try {
      pollResponse = await polzaRequest(`${POLZA_API}/media/${encodeURIComponent(createData.id)}`, {
      headers: { Authorization: `Bearer ${apiKey}` }
    }, 30000);
      if (!pollResponse.ok) throw new Error(`Polza status ${pollResponse.status}`);
      job = await pollResponse.json().catch(() => ({}));
      consecutivePollErrors = 0;
    } catch (pollError) {
      consecutivePollErrors += 1;
      console.warn('[generation] temporary polling error; will retry existing Polza task', { taskId: createData.id, attempt: consecutivePollErrors, message: pollError.message });
      await new Promise((resolve) => setTimeout(resolve, Math.min(15000, 3000 * consecutivePollErrors)));
    }
  }
  record.status = 'expired'; record.error = 'Истекло время ожидания результата Polza.'; await saveJobs();
  throw Object.assign(new Error('Polza пока не вернула результат. Задача сохранена; обнови «Мои работы» чуть позже.'), { status: 504 });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return json(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return json(res, 200, { ok: true, provider: 'Polza AI', configured: Boolean(process.env.POLZA_API_KEY) });
  }


  if (req.method === 'GET' && url.pathname === '/api/creations') {
    const clientId = String(url.searchParams.get('clientId') || '');
    if (!/^[a-f0-9-]{36}$/i.test(clientId)) return json(res, 400, { error: 'Некорректный идентификатор галереи.' });
    const items = [...jobs.values()].filter((job) => job.clientId === clientId && Date.now() - Number(job.createdAt) < CREATION_TTL_MS).sort((a,b) => b.createdAt-a.createdAt).map(publicJob);
    return json(res, 200, { creations: items });
  }

  if (req.method === 'POST' && url.pathname === '/api/generate') {
    try {
      const body = await readBody(req);
      if (!/^[a-f0-9-]{36}$/i.test(String(body.clientId || ''))) return json(res, 400, { error: 'Не удалось определить галерею пользователя.' });
      const imageUrl = await generatePhoto(body);
      return json(res, 200, { imageUrl });
    } catch (error) {
      console.error('[generation]', error.message);
      return json(res, error.status || 500, { error: error.message || 'Внутренняя ошибка сервера.' });
    }
  }

  return json(res, 404, { error: 'Маршрут не найден.' });
});

await loadJobs();
// Resume unfinished Polza tasks after the server starts, using their existing task IDs.
for (const record of jobs.values()) {
  if (record.status === 'processing') void resumePolzaJob(record);
}
server.listen(PORT, '0.0.0.0', () => {
  console.log(`VibePhoto API server is running on http://localhost:${PORT}`);
});
