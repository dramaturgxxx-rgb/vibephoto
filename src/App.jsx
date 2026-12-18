import React, { useState, useRef, useEffect } from 'react';
import {
  Home, Compass, Images, User, Sparkles, Search, Plus, ChevronRight,
  Crown, ArrowLeft, Upload, ImagePlus, X, Check, Camera, Download,
  Share2, RefreshCw,
  ChevronLeft
} from 'lucide-react';
import './style.css';
import templateData from './data/templates.json';

const catalogCategories = Array.isArray(templateData?.categories) ? templateData.categories : [];
const catalogTemplates = Array.isArray(templateData?.templates) ? templateData.templates : [];
const categories = ['For You', ...catalogCategories.map((item) => item.title)];
const templates = catalogTemplates.map((item) => ({
  id: item.id,
  title: item.name.en,
  titleRu: item.name.ru,
  category: item.category,
  image: item.preview,
  tag: item.tag || '',
  description: item.description.en,
  descriptionRu: item.description.ru,
  prompt: item.prompt,
  priceCredits: item.priceCredits,
  status: item.status
}));

const shuffledHomeTemplates = [...templates];
for (let i = shuffledHomeTemplates.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [shuffledHomeTemplates[i], shuffledHomeTemplates[j]] = [shuffledHomeTemplates[j], shuffledHomeTemplates[i]];
}
const homeFeaturedTemplates = shuffledHomeTemplates.slice(0, 9);

// Only these specific templates require two uploaded identity photos.
const COUPLE_TEMPLATE_IDS = new Set([
  'tpl-021', 'tpl-022', 'tpl-023', 'tpl-024', 'tpl-025',
  'tpl-026', 'tpl-027', 'tpl-028', 'tpl-091', 'tpl-092',
  'tpl-085', 'tpl-086', 'tpl-087'
]);


const CREATIONS_STORAGE_KEY = 'vibephoto-creations';
const CLIENT_ID_KEY = 'vibephoto-client-id';
const PENDING_GENERATION_KEY = 'vibephoto-pending-generation';
const TELEGRAM_SESSION_KEY = 'vibephoto-telegram-session';
const TELEGRAM_USER_ID_KEY = 'vibephoto-telegram-user-id';
// Use the public BotHost API in production; keep relative /api requests for local Vite proxy.
const API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || (import.meta.env.PROD ? 'https://bot-1796579512-8839-premiumsait-bk-ru.bothost.tech' : '')).replace(/\/+$/, '');
function getClientId() { try { let id = localStorage.getItem(CLIENT_ID_KEY); if (!id) { id = crypto.randomUUID(); localStorage.setItem(CLIENT_ID_KEY, id); } return id; } catch { return crypto.randomUUID(); } }
const CREATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function isCreationStillAvailable(creation, now = Date.now()) {
  const createdAt = Number(creation?.createdAt);
  return Boolean(
    creation?.id &&
    creation?.image &&
    Number.isFinite(createdAt) &&
    now - createdAt < CREATION_TTL_MS
  );
}

// Local results and server-restored results can describe the same photo but
// carry different IDs. Use the image URL as a second stable identity so a
// completed generation is shown only once in the gallery.
function mergeUniqueCreations(...groups) {
  const byIdentity = new Map();
  for (const creation of groups.flat()) {
    if (!isCreationStillAvailable(creation)) continue;
    const identity = creation.image ? `image:${creation.image}` : `id:${creation.id}`;
    const existing = byIdentity.get(identity);
    if (!existing || Number(creation.createdAt) >= Number(existing.createdAt)) {
      byIdentity.set(identity, creation);
    }
  }
  return [...byIdentity.values()].sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
}

function App() {
  const [clientId] = useState(() => getClientId());
  const [authToken, setAuthToken] = useState(() => { try { return localStorage.getItem(TELEGRAM_SESSION_KEY) || ''; } catch { return ''; } });
  const [telegramProfile, setTelegramProfile] = useState(null);
  const [authStatus, setAuthStatus] = useState('loading');
  const [authError, setAuthError] = useState('');
  const [billing, setBilling] = useState(null);
  const [billingStoreOpen, setBillingStoreOpen] = useState(() => { try { const url = new URL(window.location.href); return url.pathname.replace(/\\/+$/, '') === '/buy' || url.searchParams.get('openBilling') === '1'; } catch { return false; } });
  const [billingLoading, setBillingLoading] = useState(false);
  const [buyingPackageId, setBuyingPackageId] = useState('');
  const [billingError, setBillingError] = useState('');
  const [termsChecked, setTermsChecked] = useState(false);
  const [language, setLanguage] = useState(() => { try { return localStorage.getItem('vibephoto-language') || 'en'; } catch { return 'en'; } });
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const isBillingPath = url.pathname.replace(/\\/+$/, '') === '/buy';
      if (url.searchParams.get('openBilling') !== '1' && !isBillingPath) return;
      url.searchParams.delete('openBilling');
      const pathname = isBillingPath ? '/' : url.pathname;
      window.history.replaceState(window.history.state, '', `${pathname}${url.search}${url.hash}`);
    } catch {}
  }, []);
  useEffect(() => {
    let active = true;
    const telegram = window.Telegram?.WebApp;
    try {
      telegram?.ready?.();
      telegram?.expand?.();
    } catch {}

    const savedToken = (() => {
      try { return localStorage.getItem(TELEGRAM_SESSION_KEY) || ''; } catch { return ''; }
    })();
    const initData = String(telegram?.initData || '');

    const authenticate = async () => {
      let authFailure = initData ? 'api_request_failed' : 'init_data_missing';
      if (initData) {
        try {
          const response = await fetch(`${API_BASE_URL}/api/auth/telegram`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ initData, clientId })
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok || !payload.token) {
            const error = new Error(payload.error || 'Telegram sign-in failed.');
            error.code = payload.code || `http_${response.status}`;
            throw error;
          }
          try {
            const previousUserId = localStorage.getItem(TELEGRAM_USER_ID_KEY) || '';
            const currentUserId = String(payload.user?.id || '');
            if (previousUserId && currentUserId && previousUserId !== currentUserId) {
              setCreations((previous) => previous.filter((item) => !item.accountSynced));
            }
            if (currentUserId) localStorage.setItem(TELEGRAM_USER_ID_KEY, currentUserId);
            localStorage.setItem(TELEGRAM_SESSION_KEY, payload.token);
          } catch {}
          try {
            await fetch(`${API_BASE_URL}/api/account/link-device`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${payload.token}`
              },
              body: JSON.stringify({ clientId })
            });
          } catch (linkError) {
            console.warn('[gallery] could not link this device history:', linkError.message);
          }
          if (active) {
            setAuthToken(payload.token);
            setTelegramProfile(payload.user || null);
            setAuthStatus('authenticated');
            setAuthError('');
          }
          return;
        } catch (error) {
          authFailure = error.code || 'network_error';
          console.warn('[auth] Telegram sign-in could not be refreshed:', { code: authFailure, message: error.message, hasInitData: Boolean(initData), platform: telegram?.platform || 'unknown' });
        }
      }

      // Never reuse a previous user's session when Telegram supplied fresh launch data
      // but the current signature could not be verified.
      if (savedToken && !initData) {
        try {
          const response = await fetch(`${API_BASE_URL}/api/me`, {
            headers: { Authorization: `Bearer ${savedToken}` },
            cache: 'no-store'
          });
          const payload = await response.json().catch(() => ({}));
          if (response.ok && payload.user) {
            try {
              await fetch(`${API_BASE_URL}/api/account/link-device`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${savedToken}`
                },
                body: JSON.stringify({ clientId })
              });
            } catch (linkError) {
              console.warn('[gallery] could not link this device history:', linkError.message);
            }
            if (active) {
              setAuthToken(savedToken);
              setTelegramProfile(payload.user);
              setAuthStatus('authenticated');
              setAuthError('');
            }
            return;
          }
          authFailure = 'session_expired';
        } catch { authFailure = 'api_unreachable'; }
        try { localStorage.removeItem(TELEGRAM_SESSION_KEY); localStorage.removeItem(TELEGRAM_USER_ID_KEY); } catch {}
      }

      if (active) {
        setAuthToken('');
        setTelegramProfile(null);
        setAuthStatus('anonymous');
        setAuthError(authFailure);
        setCreations((previous) => previous.filter((item) => !item.accountSynced));
      }
    };

    authenticate();
    return () => { active = false; };
  }, [clientId]);
  useEffect(() => { try { localStorage.setItem('vibephoto-language', language); } catch {} }, [language]);
  const tx = (en, ru) => language === 'ru' ? ru : en;
  const refreshBilling = async () => {
    if (!authToken) {
      setBilling(null);
      return null;
    }
    setBillingLoading(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/billing/me`, {
        headers: { Authorization: `Bearer ${authToken}` },
        cache: 'no-store'
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not load VibePhoto balance.');
      setBilling(payload);
      return payload;
    } catch (error) {
      console.error('[billing] balance refresh failed:', error);
      setBillingError(error.message || tx('Could not load your balance.', 'Не удалось загрузить баланс.'));
      return null;
    } finally {
      setBillingLoading(false);
    }
  };
  useEffect(() => {
    if (authStatus === 'authenticated' && authToken) {
      void refreshBilling();
    } else if (authStatus === 'anonymous') {
      setBilling(null);
    }
  }, [authStatus, authToken]);
  useEffect(() => {
    if (!authToken) return undefined;
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshBilling();
    };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [authToken]);

  const buyCredits = async (packageId) => {
    if (!authToken) {
      setBillingError(tx('Open VibePhoto from Telegram to connect your account.', 'Открой VibePhoto через Telegram, чтобы подключить аккаунт.'));
      return;
    }
    if (!billing?.billingEnabled || !billing?.paymentsEnabled) {
      setBillingError(tx('Purchases are not enabled yet. We are completing the payment test first.', 'Покупка пока не включена. Сначала завершим проверку оплаты.'));
      return;
    }
    const telegramWebApp = window.Telegram?.WebApp;
    if (typeof telegramWebApp?.openInvoice !== 'function') {
      setBillingError(tx('Telegram Stars checkout is available when Studio is opened inside Telegram.', 'Оплата Stars доступна, когда Studio открыта внутри Telegram.'));
      return;
    }
    setBuyingPackageId(packageId);
    setBillingError('');
    try {
      if (!billing?.termsAccepted) {
        if (!termsChecked) {
          throw new Error(tx('Please read and accept the Terms of Use before purchasing.', 'Перед покупкой прочитай и прими Условия использования.'));
        }
        const termsResponse = await fetch(`${API_BASE_URL}/api/billing/accept-terms`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`
          },
          body: JSON.stringify({ accepted: true, version: billing?.termsVersion || '2026-12-18' }),
          cache: 'no-store'
        });
        const termsPayload = await termsResponse.json().catch(() => ({}));
        if (!termsResponse.ok || !termsPayload.termsAccepted) {
          throw new Error(termsPayload.error || tx('Could not save acceptance of the Terms of Use.', 'Не удалось сохранить принятие Условий использования.'));
        }
        setBilling((previous) => previous ? { ...previous, termsAccepted: true } : previous);
        setTermsChecked(false);
      }
      const response = await fetch(`${API_BASE_URL}/api/billing/invoice`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({ packageId }),
        cache: 'no-store'
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.invoiceUrl) {
        throw new Error(payload.error || tx('Could not create a Telegram Stars invoice.', 'Не удалось создать счёт Telegram Stars.'));
      }
      const previousCredits = Number(billing?.credits || 0);
      const expectedCredits = Number(payload.package?.credits || 0);
      telegramWebApp.openInvoice(payload.invoiceUrl, (status) => {
        if (status === 'paid') {
          setBillingError(tx('Payment confirmed by Telegram. Updating your credits…', 'Telegram подтвердил оплату. Обновляем кредиты…'));
          let attempts = 0;
          const verifyPayment = async () => {
            const updated = await refreshBilling();
            if (updated && (updated.owner || Number(updated.credits || 0) >= previousCredits + expectedCredits)) {
              setBillingError(tx('Credits added successfully.', 'Кредиты успешно зачислены.'));
              return;
            }
            attempts += 1;
            if (attempts < 8) {
              window.setTimeout(() => { void verifyPayment(); }, 1000);
            } else {
              setBillingError(tx('Telegram marked the payment as complete, but the balance has not updated yet. Do not pay again; contact support.', 'Telegram подтвердил оплату, но баланс пока не обновился. Не оплачивай повторно — обратись в поддержку.'));
            }
          };
          void verifyPayment();
        } else if (status === 'failed') {
          setBillingError(tx('Telegram could not complete the payment. No credits were added.', 'Telegram не смог завершить оплату. Кредиты не зачислены.'));
        } else if (status === 'cancelled') {
          setBillingError(tx('Payment cancelled. No credits were charged.', 'Оплата отменена. Кредиты не списаны.'));
        }
      });
    } catch (error) {
      setBillingError(error.message || tx('Could not start payment.', 'Не удалось начать оплату.'));
    } finally {
      setBuyingPackageId('');
    }
  };
  const categoryLabel = (category) => {
    if (category === 'For You') return tx('For You', 'Для вас');
    const found = catalogCategories.find((item) => item.title === category);
    return found ? (language === 'ru' ? found.titleRu : found.title) : category;
  };
  const templateTitle = (template) => language === 'ru' ? (template.titleRu || template.title) : template.title;
  const templateDescription = (template) => language === 'ru' ? (template.descriptionRu || template.description) : template.description;
  const [activeCategory, setActiveCategory] = useState('For You');
  const [activeTab, setActiveTab] = useState(() => {
    try { return localStorage.getItem(PENDING_GENERATION_KEY) ? 'Generating' : 'Home'; } catch { return 'Home'; }
  });
  const [search, setSearch] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [uploadedPhoto, setUploadedPhoto] = useState(null);
  const [uploadedPhoto2, setUploadedPhoto2] = useState(null);
  const [orientation, setOrientation] = useState('3:4');
  const [creations, setCreations] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CREATIONS_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? mergeUniqueCreations(saved) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(CREATIONS_STORAGE_KEY, JSON.stringify(creations));
    } catch {}
  }, [creations]);
  useEffect(() => {
    let active = true;
    const syncServerCreations = async () => {
      if (authStatus === 'loading') return;
      try {
        const response = await fetch(`${API_BASE_URL}/api/creations?clientId=${encodeURIComponent(clientId)}`, {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
          cache: 'no-store'
        });
        if (!response.ok) return;
        const payload = await response.json();
        if (!active || !Array.isArray(payload.creations)) return;
        const restored = payload.creations.filter((item) => item.status === 'completed' && item.imageUrl && item.template).map((item) => ({
          id: item.id, createdAt: item.createdAt, image: item.imageUrl, accountSynced: Boolean(authToken),
          template: templates.find((template) => template.id === item.template.id) || {
            id: item.template.id,
            title: item.template.title || (language === 'ru' ? 'Работа из Telegram' : 'Telegram creation'),
            titleRu: item.template.titleRu || 'Работа из Telegram',
            category: 'For You',
            image: item.imageUrl,
            description: item.prompt || '',
            descriptionRu: item.prompt || ''
          },
          date: new Date(item.createdAt).toLocaleDateString(language === 'ru' ? 'ru-RU' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })
        }));
        if (restored.length) setCreations((previous) => mergeUniqueCreations(restored, authToken ? previous.map((item) => ({ ...item, accountSynced: true })) : previous));

        // If the page was refreshed during generation, reconnect the screen to the
        // already-running server-side Polza job instead of returning to Home.
        let pending = null;
        try { pending = JSON.parse(localStorage.getItem(PENDING_GENERATION_KEY) || 'null'); } catch {}
        if (pending?.clientId === clientId) {
          const matchingJobs = payload.creations
            .filter((item) => item?.template?.id === pending.templateId && Number(item.createdAt) >= Number(pending.startedAt || 0) - 15000)
            .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
          const job = matchingJobs[0];
          const template = templates.find((item) => item.id === pending.templateId);
          if (template) setSelectedTemplate(template);
          if (job?.status === 'processing') {
            setIsGenerating(true);
            setGenerationError('');
            setActiveTab('Generating');
          } else if (job?.status === 'completed' && job.imageUrl) {
            try { localStorage.removeItem(PENDING_GENERATION_KEY); } catch {}
            setIsGenerating(false);
            setGenerationError('');
            setGenerationResult(job.imageUrl);
            setActiveTab('Creations');
          } else if (job?.status === 'failed' || job?.status === 'expired') {
            try { localStorage.removeItem(PENDING_GENERATION_KEY); } catch {}
            setIsGenerating(false);
            setGenerationError(job.error || tx('Generation failed. Please try again.', 'Не удалось создать фото. Попробуй ещё раз.'));
            setActiveTab('Generating');
          } else if (!job && Date.now() - Number(pending.startedAt || 0) > 90000) {
            // A refresh can abort the browser request before the server creates a
            // durable Polza job. Do not keep restoring that orphaned request forever.
            try { localStorage.removeItem(PENDING_GENERATION_KEY); } catch {}
            setIsGenerating(false);
            setGenerationError(tx('The previous generation could not be resumed. Please try again.', 'Предыдущую генерацию не удалось восстановить. Попробуй ещё раз.'));
            setActiveTab(template ? 'Details' : 'Home');
          }
        }
      } catch {}
    };
    syncServerCreations();
    const syncId = window.setInterval(syncServerCreations, 5000);
    return () => { active = false; window.clearInterval(syncId); };
  }, [clientId, language, authToken, authStatus]);
  useEffect(() => {
    const removeExpiredCreations = () => {
      setCreations((previous) => previous.filter((item) => isCreationStillAvailable(item)));
    };
    const intervalId = window.setInterval(removeExpiredCreations, 60 * 1000);
    window.addEventListener('focus', removeExpiredCreations);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', removeExpiredCreations);
    };
  }, []);
  const [generationResult, setGenerationResult] = useState(null);
  const [generationError, setGenerationError] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const fileInputRef = useRef(null);
  const fileInputRef2 = useRef(null);
  const isCoupleTemplate = Boolean(selectedTemplate && COUPLE_TEMPLATE_IDS.has(selectedTemplate.id));
  const homeCategoryRef = useRef(null);
  const exploreCategoryRef = useRef(null);

  const openTemplate = (template) => { try { localStorage.removeItem(PENDING_GENERATION_KEY); } catch {} setIsGenerating(false); setSelectedTemplate(template); setUploadedPhoto(null); setUploadedPhoto2(null); setOrientation('3:4'); setGenerationResult(null); setGenerationError(''); setActiveTab('Details'); };
  const handlePhotoUpload = (event, person = 1) => {
    const file = event.target.files?.[0]; if (!file) return;
    if (!file.type.startsWith('image/')) { alert(tx('Please select an image file.', 'Пожалуйста, выберите файл изображения.')); event.target.value = ''; return; }
    if (file.size > 15 * 1024 * 1024) { alert(tx('Please select an image smaller than 15 MB.', 'Выберите изображение размером не более 15 МБ.')); event.target.value = ''; return; }
    const reader = new FileReader(); reader.onload = () => (person === 2 ? setUploadedPhoto2({ name: file.name, preview: reader.result }) : setUploadedPhoto({ name: file.name, preview: reader.result })); reader.readAsDataURL(file);
  };
  const removePhoto = (person = 1) => { if (person === 2) { setUploadedPhoto2(null); if (fileInputRef2.current) fileInputRef2.current.value = ''; } else { setUploadedPhoto(null); if (fileInputRef.current) fileInputRef.current.value = ''; } };
  const startAgain = () => { try { localStorage.removeItem(PENDING_GENERATION_KEY); } catch {} setIsGenerating(false); setUploadedPhoto(null); setUploadedPhoto2(null); setGenerationResult(null); setGenerationError(''); if (fileInputRef.current) fileInputRef.current.value = ''; if (fileInputRef2.current) fileInputRef2.current.value = ''; setActiveTab('Upload Photo'); };
  const startGeneration = async () => {
    if (!selectedTemplate || !uploadedPhoto?.preview || (isCoupleTemplate && !uploadedPhoto2?.preview) || isGenerating) return;
    setGenerationError('');
    setGenerationResult(null);
    setIsGenerating(true);
    setActiveTab('Generating');
    try {
      localStorage.setItem(PENDING_GENERATION_KEY, JSON.stringify({ clientId, templateId: selectedTemplate.id, startedAt: Date.now() }));
    } catch {}
    try {
      const response = await fetch(`${API_BASE_URL}/api/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ clientId, templateId: selectedTemplate.id, imageDataUrl: uploadedPhoto.preview, imageDataUrl2: isCoupleTemplate ? uploadedPhoto2?.preview : undefined, aspectRatio: orientation, language })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 402) {
          await refreshBilling();
          setBillingStoreOpen(true);
        }
        throw new Error(payload.error || tx('Generation failed. Please try again.', 'Не удалось создать фото. Попробуй ещё раз.'));
      }

      // The API now acknowledges a Polza job immediately, instead of holding
      // this POST open for the entire image-rendering time.
      let imageUrl = payload.imageUrl || '';
      if (!imageUrl && payload.jobId) {
        const deadline = Date.now() + 15 * 60 * 1000;
        while (Date.now() < deadline && !imageUrl) {
          await new Promise((resolve) => window.setTimeout(resolve, 4000));
          const statusResponse = await fetch(`${API_BASE_URL}/api/creations?clientId=${encodeURIComponent(clientId)}`, {
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
            cache: 'no-store'
          });
          if (!statusResponse.ok) {
            throw new Error(tx('Could not check the generation status. Please retry in a moment.', 'Не удалось проверить статус генерации. Попробуй ещё раз чуть позже.'));
          }
          const statusPayload = await statusResponse.json().catch(() => ({}));
          const job = Array.isArray(statusPayload.creations) ? statusPayload.creations.find((item) => item.id === payload.jobId) : null;

          if (job?.status === 'completed' && job.imageUrl) {
            imageUrl = job.imageUrl;
            break;
          }
          if (job?.status === 'failed' || job?.status === 'expired') {
            throw new Error(job.error || tx('Generation failed. Please try again.', 'Не удалось создать фото. Попробуй ещё раз.'));
          }
        }
      }

      if (!imageUrl) {
        throw new Error(payload.jobId
          ? tx('Generation is taking longer than expected. Check My Creations shortly.', 'Генерация занимает больше времени, чем ожидалось. Проверь «Мои работы» чуть позже.')
          : tx('The service did not return an image or job ID.', 'Сервис не вернул изображение или номер задачи.'));
      }

      try { localStorage.removeItem(PENDING_GENERATION_KEY); } catch {}
      setGenerationResult(imageUrl);
      await refreshBilling();
      const createdAt = Date.now();
      const newCreation = {
        id: createdAt, createdAt, template: selectedTemplate, image: imageUrl, accountSynced: Boolean(authToken),
        date: new Date(createdAt).toLocaleDateString(language === 'ru' ? 'ru-RU' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })
      };
      setCreations((previous) => mergeUniqueCreations([newCreation], previous));
      setActiveTab('Result');
    } catch (error) {
      try { localStorage.removeItem(PENDING_GENERATION_KEY); } catch {}
      setGenerationError(error.message || tx('Something went wrong. Please try again.', 'Что-то пошло не так. Попробуй ещё раз.'));
    } finally {
      setIsGenerating(false);
    }
  };
  const openCreation = (creation) => { setSelectedTemplate(creation.template); setGenerationResult(creation.image); setActiveTab('Result'); };
  const downloadResult = async () => {
    console.info('[download] using Telegram-aware VibePhoto download handler');
    const imageUrl = generationResult || selectedTemplate?.image;
    if (!imageUrl) return;
    try {
      const telegramWebApp = window.Telegram?.WebApp;
      if (telegramWebApp && (typeof telegramWebApp.downloadFile === 'function' || typeof telegramWebApp.openLink === 'function')) {
        const ticketResponse = await fetch(`${API_BASE_URL}/api/download-image-ticket`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
          },
          body: JSON.stringify({ clientId, url: imageUrl }),
          cache: 'no-store'
        });
        const ticketPayload = await ticketResponse.json().catch(() => ({}));
        if (!ticketResponse.ok || !ticketPayload.url) {
          throw new Error(ticketPayload.error || 'Could not prepare the image for download.');
        }

        if (typeof telegramWebApp.downloadFile === 'function') {
          telegramWebApp.downloadFile({
            url: ticketPayload.url,
            file_name: ticketPayload.fileName
          });
          return;
        }

        // Older Telegram Web clients can open the same attachment URL
        // in the system browser, where Content-Disposition starts a download.
        telegramWebApp.openLink(ticketPayload.url);
        return;
      }

      // Standard browser fallback for users opening VibePhoto outside Telegram.
      const params = new URLSearchParams({ clientId, url: imageUrl });
      const response = await fetch(`${API_BASE_URL}/api/download-image?${params.toString()}`, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        cache: 'no-store'
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || 'Image download failed');
      }
      const blob = await response.blob();
      if (!blob.size || !blob.type.startsWith('image/')) throw new Error('The server did not return an image file.');
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const extension = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
      link.href = objectUrl;
      link.download = `vibephoto-${Date.now()}.${extension}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      console.error('[download] could not download generated image:', error);
      alert(tx(
        error.message || 'Could not download the image. Please try again.',
        error.message || 'Не удалось скачать изображение. Попробуй ещё раз.'
      ));
    }
  };
  const shareResult = async () => {
    const shareData = { title: tx('My VibePhoto creation', 'Моя работа в VibePhoto'), text: tx('Check out this photo style on VibePhoto!', 'Посмотри этот фотостиль в VibePhoto!'), url: generationResult || selectedTemplate?.image };
    if (navigator.share) { try { await navigator.share(shareData); } catch (error) { if (error.name !== 'AbortError') alert(tx('Sharing is not available right now.', 'Сейчас поделиться не удалось.')); } }
    else { try { await navigator.clipboard.writeText(shareData.url); alert(tx('Image link copied!', 'Ссылка на изображение скопирована!')); } catch { alert(tx('Sharing is not available in this browser.', 'В этом браузере функция отправки недоступна.')); } }
  };
  const filteredTemplates = templates.filter((template) => (activeCategory === 'For You' || template.category === activeCategory) && (templateTitle(template).toLowerCase().includes(search.toLowerCase()) || categoryLabel(template.category).toLowerCase().includes(search.toLowerCase())));
  const renderTemplateCard = (template) => <article className="template-card" key={template.title} onClick={() => openTemplate(template)} style={{ cursor: 'pointer' }}><div className="template-image"><img src={template.image} alt={templateTitle(template)} />{template.tag && <span className="template-tag">{language === 'ru' ? ({ POPULAR: 'ПОПУЛЯРНОЕ', TRENDING: 'В ТРЕНДЕ', NEW: 'НОВОЕ' }[template.tag] || template.tag) : template.tag}</span>}<button className="template-plus" onClick={(event) => { event.stopPropagation(); openTemplate(template); }}><Plus size={18} /></button></div><div className="template-details"><p>{categoryLabel(template.category).toUpperCase()}</p><h3>{templateTitle(template)}</h3></div></article>;
  const renderCreationCard = (creation) => <article className="template-card" key={creation.id} onClick={() => openCreation(creation)} style={{ cursor: 'pointer' }}><div className="template-image"><img src={creation.image} alt={templateTitle(creation.template)} onError={() => setCreations((previous) => previous.filter((item) => item.id !== creation.id))} /><span className="template-tag">{tx('YOUR CREATION', 'ТВОЯ РАБОТА')}</span><button className="template-plus" onClick={(event) => { event.stopPropagation(); openCreation(creation); }} aria-label="Open creation"><ChevronRight size={18} /></button></div><div className="template-details"><p>{categoryLabel(creation.template.category).toUpperCase()}</p><h3>{templateTitle(creation.template)}</h3><span className="creation-date">{creation.date}</span></div></article>;
  const scrollCategories = (ref, direction) => {
    if (!ref.current) return;
    ref.current.scrollBy({ left: direction * 260, behavior: 'smooth' });
  };
  const renderCategoryScroller = (ref, extraClass = '', onSelect) => (
    <div className={`category-scroll-wrap ${extraClass}`}>
      <button type="button" className="category-scroll-arrow" onClick={() => scrollCategories(ref, -1)} aria-label={tx('Scroll categories left', 'Прокрутить категории влево')}>
        <ChevronLeft size={17} />
      </button>
      <div className="category-list" ref={ref}>
        {categories.map((category) => (
          <button key={category} className={`category-chip ${activeCategory === category ? 'active' : ''}`} onClick={() => onSelect(category)}>
            {categoryLabel(category)}
          </button>
        ))}
      </div>
      <button type="button" className="category-scroll-arrow category-scroll-arrow-right" onClick={() => scrollCategories(ref, 1)} aria-label={tx('Scroll categories right', 'Прокрутить категории вправо')}>
        <ChevronRight size={17} />
      </button>
    </div>
  );
  return <div className="app-shell">
    <header className="topbar">
      <div className="brand" onClick={() => setActiveTab('Home')} style={{ cursor: 'pointer' }}><div className="brand-icon"><Sparkles size={20} /></div><span>vibe<span className="brand-accent">photo</span></span></div>
      <div className="language-switch"><button type="button" onClick={() => setLanguage('en')} aria-pressed={language === 'en'} className={language === 'en' ? 'language-active' : ''}>EN</button><button type="button" onClick={() => setLanguage('ru')} aria-pressed={language === 'ru'} className={language === 'ru' ? 'language-active' : ''}>RU</button></div>
      <button className="balance-pill" type="button" aria-label={tx('Open balance and top up', 'Открыть баланс и пополнить')} onClick={() => { setBillingError(''); setBillingStoreOpen(true); if (authToken && !billing) void refreshBilling(); }}>
        <Sparkles size={16} />
        <span>{tx('Balance & top up', 'Баланс / Пополнить')}</span>
        <Plus size={16} />
      </button>
    </header>

    {billingStoreOpen && <div className="billing-overlay" onClick={() => setBillingStoreOpen(false)}>
      <section className="billing-modal" role="dialog" aria-modal="true" aria-label={tx('VibePhoto balance', 'Баланс VibePhoto')} onClick={(event) => event.stopPropagation()}>
        <button className="billing-close" type="button" onClick={() => setBillingStoreOpen(false)} aria-label={tx('Close', 'Закрыть')}><X size={20} /></button>
        <p className="eyebrow">{tx('YOUR VIBEPHOTO BALANCE', 'ТВОЙ БАЛАНС VIBEPHOTO')}</p>
        <h2>{billingLoading ? tx('Loading balance…', 'Загружаем баланс…') : billing?.owner ? tx('Unlimited access', 'Безлимитный доступ') : billing ? `${billing.credits || 0} ${tx('credits', 'кредитов')}` : tx('Connect your account', 'Подключи аккаунт')}</h2>
        {billing?.owner
          ? <p className="billing-description">{tx('Owner access is unlimited. Generations in Telegram chat and Studio do not use credits.', 'У владельца безлимитный доступ. Генерации в чате и Studio не расходуют кредиты.')}</p>
          : billing && !billing.billingEnabled
            ? <p className="billing-description">{tx('Free preview is active while we prepare payments. Your normal generation experience is unchanged.', 'Сейчас доступен бесплатный режим на время подготовки оплаты. Генерация работает по прежним правилам.')}</p>
            : billing?.freeAvailable
            ? <p className="billing-description">{tx('Your one free generation is available. You can use it in the chat or in Studio — the same account balance is shared.', 'Тебе доступна одна бесплатная генерация. Используй её в чате или Studio — баланс общий.')}</p>
            : billing
              ? <p className="billing-description">{tx('Your free generation has been used. Choose a package below to top up your balance and continue creating.', 'Бесплатная генерация использована. Выбери пакет ниже, чтобы пополнить баланс и продолжить создавать фото.')}</p>
              : <p className="billing-description">{tx('Open VibePhoto Studio from the Telegram bot to connect your Telegram account and view your balance.', 'Открой VibePhoto Studio через Telegram-бота, чтобы подключить аккаунт и увидеть баланс.')}</p>}
        {billing && !billing.owner && !billing.billingEnabled && <p className="billing-message">{tx('Billing is not active yet. Generations continue in free preview mode while the payment setup is tested.', 'Учёт кредитов пока не включён. Генерации работают в бесплатном режиме, пока мы проверяем оплату.')}</p>}
        {billing && !billing.owner && billing.billingEnabled && !billing.paymentsEnabled && <p className="billing-message">{tx('Purchases are temporarily disabled while the payment setup is being tested. Your free generation and current balance are still available.', 'Покупка временно отключена на время проверки платёжной системы. Бесплатная генерация и текущий баланс доступны.')}</p>}
        {billing?.billingEnabled && !billing?.owner && billing && !billing.termsAccepted && <div className="billing-terms-group">
          <label className="billing-terms-check">
            <input type="checkbox" checked={termsChecked} onChange={(event) => setTermsChecked(event.target.checked)} />
            <span>{tx('I have read and agree to the Terms of Use.', 'Я прочитал(а) и принимаю Условия использования.')}</span>
          </label>
          <a className="billing-terms-link" href="/terms.html" target="_blank" rel="noreferrer">{tx('Read the full Terms of Use', 'Прочитать полные Условия использования')}</a>
        </div>}
        {billing?.owner ? null : <div className="billing-packages">
          {(Array.isArray(billing?.packages) ? billing.packages : []).map((product) => <button
            className="billing-package"
            type="button"
            key={product.id}
            disabled={Boolean(buyingPackageId) || !authToken || !billing?.paymentsEnabled}
            onClick={() => buyCredits(product.id)}
          >
            <span className="billing-package-name">{product.name}</span>
            <strong>{product.credits} {tx('credits', 'кредитов')}</strong>
            <span className="billing-package-price">{buyingPackageId === product.id ? tx('Opening…', 'Открываем…') : `${billing?.paymentsEnabled ? `${product.stars} ⭐` : tx('Soon', 'Скоро')}`}</span>
          </button>)}
        </div>}
        {billingError && <p className="billing-message">{billingError}</p>}
        <p className="billing-footnote">{tx('1 successful generation uses 1 credit. Failed generations are refunded. Payments are made securely in Telegram Stars.', 'Одна успешная генерация расходует 1 кредит. При ошибке кредит возвращается. Оплата проходит через Telegram Stars.')}</p>
      </section>
    </div>}

    {activeTab === 'Home' ? <main className="main-content">
      <section className="welcome-section"><div><p className="eyebrow">{tx('YOUR AI PHOTO STUDIO', 'ТВОЯ AI-ФОТОСТУДИЯ')}</p><h1>{tx('Create your', 'Создай свой')}<br /><span>{tx('next vibe.', 'новый образ.')}</span></h1><p className="welcome-text">{tx('Turn your photos into something unforgettable.', 'Превращай свои фотографии в нечто незабываемое.')}</p></div><div className="welcome-sparkle"><Sparkles size={34} /></div></section>
      <section className="trending-section"><div className="section-heading"><div><p className="eyebrow">{tx("DON'T MISS THE MOMENT", 'НЕ УПУСТИ МОМЕНТ')}</p><h2>{tx('Trending now', 'В тренде')} <span className="fire">✦</span></h2></div><button className="text-button" onClick={() => setActiveTab('Explore')}>{tx('See all', 'Смотреть все')} <ChevronRight size={16} /></button></div>
        <div className="hero-card"><img src={templates[0].image} alt="Fashion portrait" /><div className="hero-overlay" /><div className="hero-label"><Sparkles size={13} /> {tx("THIS WEEK'S TREND", 'ТРЕНД НЕДЕЛИ')}</div><div className="hero-info"><p>{tx('YOUR NEW LOOK', 'ТВОЙ НОВЫЙ ОБРАЗ')}</p><h2>{tx('Iconic Portraits', 'Иконические портреты')}</h2><span>{tx('Make every picture a statement.', 'Пусть каждый снимок говорит за тебя.')}</span><button className="create-button" onClick={() => openTemplate(templates[0])}>{tx('Try this style', 'Попробовать стиль')} <ChevronRight size={17} /></button></div></div>
      </section>
      <section className="categories-section"><div className="section-heading"><h2>{tx('Explore styles', 'Смотреть стили')}</h2><Search size={19} className="search-icon" /></div>{renderCategoryScroller(homeCategoryRef, 'home-category-scroller', (category) => { setActiveCategory(category); setActiveTab('Explore'); })}</section>
      <section className="templates-section"><div className="section-heading"><div><p className="eyebrow">{tx('MADE FOR YOUR MOMENT', 'СОЗДАНО ДЛЯ ТВОЕГО МОМЕНТА')}</p><h2>{tx('Popular creations', 'Популярные образы')}</h2></div><button className="text-button" onClick={() => setActiveTab('Explore')}>{tx('Explore', 'Каталог')} <ChevronRight size={16} /></button></div><div className="template-grid">{homeFeaturedTemplates.map(renderTemplateCard)}</div></section>
      <section className="premium-banner"><div className="premium-icon"><Crown size={21} /></div><div><h3>{tx('More vibes. More possibilities.', 'Больше образов. Больше возможностей.')}</h3><p>{tx('New styles and collections are added regularly.', 'Новые стили и коллекции появляются регулярно.')}</p></div></section>
    </main> : activeTab === 'Explore' ? <main className="main-content explore-content">
      <section className="explore-heading"><p className="eyebrow">{tx('FIND YOUR NEXT LOOK', 'НАЙДИ СВОЙ НОВЫЙ ОБРАЗ')}</p><h1>{tx('Explore', 'Каталог')} <span>{tx('styles.', 'стили.')}</span></h1><p className="welcome-text">{tx('Discover your next favorite photo.', 'Найди стиль для своей следующей любимой фотографии.')}</p></section>
      <div className="explore-search"><Search size={19} /><input type="text" placeholder={tx('Search styles...', 'Поиск стилей...')} value={search} onChange={(event) => setSearch(event.target.value)} /></div>
      {renderCategoryScroller(exploreCategoryRef, 'explore-categories', (category) => setActiveCategory(category))}
      <div className="explore-results-heading"><h2>{activeCategory === 'For You' ? tx('All styles', 'Все стили') : categoryLabel(activeCategory)}</h2><span>{filteredTemplates.length} {tx('styles', 'стилей')}</span></div>
      <div className="template-grid explore-grid">{filteredTemplates.map(renderTemplateCard)}</div>
      {filteredTemplates.length === 0 && <div className="empty-search"><Search size={30} /><h3>{tx('No styles found', 'Стили не найдены')}</h3><p>{tx('Try another search or category.', 'Попробуй другой запрос или категорию.')}</p></div>}
    </main> : activeTab === 'Creations' ? <main className="main-content explore-content">
      <section className="explore-heading"><p className="eyebrow">{tx('YOUR PERSONAL GALLERY', 'ТВОЯ ЛИЧНАЯ ГАЛЕРЕЯ')}</p><h1>{tx('My', 'Мои')} <span>{tx('creations.', 'работы.')}</span></h1><p className="welcome-text">{tx('Your generated photos are stored for 7 days. Download them before they expire.', 'Твои готовые фотографии хранятся 7 дней. Скачай их, пока срок не истёк.')}</p></section>
      <div className="explore-results-heading"><h2>{tx('Your gallery', 'Твоя галерея')}</h2><span>{creations.length} {language === 'ru' ? 'работ' : 'creations'}</span></div>
      {creations.length > 0 && <div className="template-grid explore-grid">{creations.map(renderCreationCard)}</div>}
      {creations.length === 0 && <div className="placeholder-screen" style={{ minHeight: '48vh' }}><div className="empty-gallery-icon"><Images size={34} /></div><h1>{tx('No creations yet', 'Пока нет работ')}</h1><p>{tx('Your photos will appear here after you create them.', 'Здесь будут появляться фотографии после создания.')}</p><button className="create-button" onClick={() => setActiveTab('Explore')}><Sparkles size={17} /> {tx('Explore styles', 'Смотреть стили')}</button></div>}
    </main> : activeTab === 'Details' && selectedTemplate ? <main className="main-content details-content">
    <button className="details-back" onClick={() => setActiveTab('Explore')}><ArrowLeft size={18} /> {tx('Back to Explore', 'Назад к каталогу')}</button><div className="details-image"><img src={selectedTemplate.image} alt={templateTitle(selectedTemplate)} /><span className="template-tag">{language === 'ru' ? ({ POPULAR: 'ПОПУЛЯРНОЕ', TRENDING: 'В ТРЕНДЕ', NEW: 'НОВОЕ' }[selectedTemplate.tag] || selectedTemplate.tag) : selectedTemplate.tag}</span></div><div className="details-info"><p className="eyebrow">{categoryLabel(selectedTemplate.category).toUpperCase()}</p><h1>{templateTitle(selectedTemplate)}</h1><p className="details-description">{templateDescription(selectedTemplate)}</p><div className="details-price"><div><strong>{isCoupleTemplate ? tx('2 photos', '2 фото') : tx('1 photo', '1 фото')}</strong><span>{isCoupleTemplate ? tx('Upload one photo of each person to create one image together.', 'Загрузите по одной фотографии каждого человека и получите одно совместное изображение.') : tx('One AI-generated image', 'Одно изображение, созданное ИИ.')}</span></div><strong>{tx('1 credit', '1 кредит')}</strong></div><button className="create-button details-create" onClick={() => setActiveTab('Upload Photo')}><Sparkles size={17} /> {tx('Create Photo', 'Создать фото')}</button><p className="details-note">{tx('For best results, upload a clear photo of your face.', 'Для лучшего результата загрузи чёткое фото своего лица.')}</p></div></main> : activeTab === 'Upload Photo' && selectedTemplate ? <main className="main-content upload-content"><button className="details-back" onClick={() => setActiveTab('Details')}><ArrowLeft size={18} /> {tx('Back to Template', 'Назад к шаблону')}</button><section className="upload-heading"><p className="eyebrow">{tx("LET'S CREATE SOMETHING", 'ДАВАЙ СОЗДАДИМ ЧТО-ТО ОСОБЕННОЕ')}</p><h1>{tx('Upload your', 'Загрузи своё')} <span>{tx('photo.', 'фото.')}</span></h1><p className="welcome-text">{isCoupleTemplate ? tx('Upload one clear photo for each person.', 'Загрузи по одной чёткой фотографии каждого человека.') : tx('Choose a clear photo of yourself to get the best result.', 'Выбери чёткое фото себя для лучшего результата.')}</p></section><div className="upload-template"><img src={selectedTemplate.image} alt={templateTitle(selectedTemplate)} /><div><span>{tx('YOUR SELECTED STYLE', 'ВЫБРАННЫЙ СТИЛЬ')}</span><strong>{templateTitle(selectedTemplate)}</strong></div><Check size={19} /></div><input ref={fileInputRef} type="file" accept="image/*" onChange={(event) => handlePhotoUpload(event, 1)} hidden />{isCoupleTemplate && <input ref={fileInputRef2} type="file" accept="image/*" onChange={(event) => handlePhotoUpload(event, 2)} hidden />}<div className="photo-upload-grid">{[{ photo: uploadedPhoto, ref: fileInputRef, person: 1, label: isCoupleTemplate ? tx('First person', 'Первый человек') : tx('Your photo', 'Ваше фото') }, ...(isCoupleTemplate ? [{ photo: uploadedPhoto2, ref: fileInputRef2, person: 2, label: tx('Second person', 'Второй человек') }] : [])].map((item) => <div className="photo-upload-slot" key={item.person}><h3>{item.label}</h3>{item.photo ? <div className="photo-preview"><img src={item.photo.preview} alt={item.label} /><button className="remove-photo" onClick={() => removePhoto(item.person)} aria-label={tx('Remove photo', 'Удалить фото')}><X size={19} /></button><div className="photo-ready"><Check size={15} /> {tx('Photo selected', 'Фото выбрано')}</div></div> : <button className="upload-dropzone" onClick={() => item.ref.current?.click()}><div className="upload-icon"><ImagePlus size={32} /></div><strong>{tx('Choose photo', 'Выбрать фото')}</strong><span>{tx('Tap to select an image', 'Нажми, чтобы выбрать изображение')}</span><div className="upload-select-button"><Upload size={16} /> {tx('Select photo', 'Выбрать фото')}</div><small>{tx('JPG, PNG or WEBP · Maximum 15 MB', 'JPG, PNG или WEBP · До 15 МБ')}</small></button>}</div>)}</div><section className="orientation-picker"><h3>{tx('Photo orientation', 'Ориентация фото')}</h3><div className="orientation-options">{[{ value: '3:4', en: 'Portrait', ru: 'Вертикальное' }, { value: '1:1', en: 'Square', ru: 'Квадратное' }, { value: '4:3', en: 'Landscape', ru: 'Горизонтальное' }].map((item) => <button type="button" key={item.value} className={`orientation-option ${orientation === item.value ? 'active' : ''}`} onClick={() => setOrientation(item.value)}><strong>{language === 'ru' ? item.ru : item.en}</strong><span>{item.value}</span></button>)}</div></section><div className="upload-tips"><h3><Camera size={17} /> {tx('Tips for the best result', 'Советы для лучшего результата')}</h3><ul><li>{tx('Use a clear, well-lit photo.', 'Используй чёткое фото с хорошим освещением.')}</li><li>{tx('Make sure your face is visible.', 'Убедись, что лицо хорошо видно.')}</li><li>{tx('Choose a photo without heavy filters.', 'Выбирай фото без сильных фильтров.')}</li></ul></div><button className="create-button upload-continue" disabled={!uploadedPhoto || (isCoupleTemplate && !uploadedPhoto2) || authStatus === 'loading' || isGenerating} onClick={startGeneration}>{tx('Create Photo', 'Создать фото')} <ChevronRight size={18} /></button></main> : activeTab === 'Generating' ? <main className="main-content generating-screen"><div className="generating-animation"><div className="generating-ring" /><div className="generating-photo">{uploadedPhoto && <img src={uploadedPhoto.preview} alt="Your photo" />}<Sparkles size={28} /></div></div><p className="eyebrow">{tx('YOUR NEW LOOK IS ON ITS WAY', 'ТВОЙ НОВЫЙ ОБРАЗ УЖЕ БЛИЗКО')}</p><h1>{generationError ? tx('We hit a', 'Возникла') : tx('Creating your', 'Создаём твой')} <span>{generationError ? tx('small issue.', 'ошибка.') : tx('vibe.', 'образ.')}</span></h1><p className="generating-description">{generationError || tx('Our AI is transforming your photo. This may take a little while.', 'ИИ преобразует твоё фото. Это может занять некоторое время.')}</p><div className="generating-status"><Sparkles size={17} /><span>{isGenerating ? tx('Generating your photo…', 'Создаём твоё фото…') : generationError ? tx('Generation did not complete', 'Генерация не завершилась') : tx('Preparing your result', 'Готовим результат')}</span></div>{generationError ? <button className="create-button" onClick={startGeneration}>{tx('Try Again', 'Повторить')} <RefreshCw size={17} /></button> : <p className="details-note">{tx('Please keep this page open while your photo is being created.', 'Пожалуйста, не закрывай страницу, пока создаётся фото.')}</p>}<button className="details-back generating-back" onClick={() => { setGenerationError(''); setActiveTab('Upload Photo'); }}><ArrowLeft size={17} /> {tx('Back to Upload', 'Назад к загрузке')}</button></main> : activeTab === 'Result' && selectedTemplate ? <main className="main-content details-content"><button className="details-back" onClick={() => setActiveTab('Explore')}><ArrowLeft size={18} /> {tx('Back to Explore', 'Назад к каталогу')}</button><div className="details-image"><img src={generationResult || selectedTemplate.image} alt="Your generated result" /></div><div className="details-info"><p className="eyebrow">{tx('YOUR CREATION', 'ТВОЯ РАБОТА')}</p><h1>{tx('Looking amazing.', 'Выглядит потрясающе!')}</h1><p className="details-description">{tx('Your photo has been created with the selected style.', 'Твоё фото создано в выбранном стиле.')}</p><div className="result-actions"><button className="create-button details-create" onClick={downloadResult}><Download size={18} /> {tx('Download to device', 'Скачать на устройство')}</button><button className="create-button details-create secondary-result-button" onClick={shareResult}><Share2 size={18} /> {tx('Share', 'Поделиться')}</button><button className="create-button details-create" onClick={startAgain}><RefreshCw size={17} /> {tx('Create Again', 'Создать ещё раз')}</button><button className="create-button details-create secondary-result-button" onClick={() => setActiveTab('Creations')}><Images size={18} /> {tx('My Creations', 'Мои работы')}</button></div></div></main> : activeTab === 'Profile' ? <main className="main-content profile-content">
      <section className="explore-heading"><p className="eyebrow">{tx('YOUR VIBEPHOTO ACCOUNT', 'ТВОЙ АККАУНТ VIBEPHOTO')}</p><h1>{tx('My', 'Мой')} <span>{tx('profile.', 'профиль.')}</span></h1><p className="welcome-text">{tx('Your account and your creations in one place.', 'Твой аккаунт и все твои работы в одном месте.')}</p></section>
      {authStatus === 'loading' ? <div className="profile-card"><div className="profile-status">{tx('Checking your Telegram connection…', 'Проверяем подключение к Telegram…')}</div></div> : telegramProfile ? <section className="profile-card">
        <div className="profile-identity">
          {telegramProfile.photoUrl ? <img className="profile-avatar" src={telegramProfile.photoUrl} alt="" /> : <div className="profile-avatar profile-avatar-placeholder"><User size={28} /></div>}
          <div className="profile-name"><h2>{[telegramProfile.firstName, telegramProfile.lastName].filter(Boolean).join(' ') || tx('VibePhoto user', 'Пользователь VibePhoto')}</h2>{telegramProfile.username && <p>@{telegramProfile.username}</p>}<span className="profile-connected"><Check size={13} /> {tx('Connected with Telegram', 'Подключено через Telegram')}</span></div>
        </div>
        <div className="profile-stats"><div><strong>{creations.length}</strong><span>{tx('Creations', 'Работы')}</span></div><div><strong>{tx('7 days', '7 дней')}</strong><span>{tx('Gallery storage', 'Хранение галереи')}</span></div></div>
        <p className="profile-note">{tx('Your website generations and images created in the Telegram bot are collected in My Creations.', 'Генерации на сайте и изображения, созданные в Telegram-боте, собраны в разделе «Мои работы».')}</p>
        <button className="create-button profile-gallery-button" onClick={() => setActiveTab('Creations')}><Images size={17} /> {tx('Open My Creations', 'Открыть мои работы')} <ChevronRight size={17} /></button>
        <button className="profile-signout" onClick={() => { try { localStorage.removeItem(TELEGRAM_SESSION_KEY); localStorage.removeItem(TELEGRAM_USER_ID_KEY); } catch {} setAuthToken(''); setTelegramProfile(null); setAuthStatus('anonymous'); setCreations((previous) => previous.filter((item) => !item.accountSynced)); }}>{tx('Sign out on this device', 'Выйти на этом устройстве')}</button>
      </section> : <section className="profile-card profile-guest">
        <div className="profile-avatar profile-avatar-placeholder"><User size={28} /></div>
        <h2>{tx('Connect your Telegram account', 'Подключи аккаунт Telegram')}</h2>
        <p>{tx('To sign in, open the Studio using the Menu button beside the message field in the bot chat, or the “Explore VibePhoto Studio” button under the welcome message after sending /start.', 'Для входа открой студию кнопкой Menu рядом с полем сообщения в чате с ботом или кнопкой «Explore VibePhoto Studio» под приветствием после команды /start.')}</p>
        {authError && <p className="profile-auth-error">{tx('Sign-in check:', 'Причина, почему не выполнен вход:')} {({ init_data_missing: tx('Telegram did not send login data. Open the Mini App through the bot Menu or its welcome-message button.', 'Telegram не передал данные для входа. Открой приложение через кнопку Menu или кнопку под приветствием.'), signature_mismatch: tx('The API rejected the Telegram signature. The bot token in both BotHost services must match exactly.', 'API отклонил подпись Telegram. Токен бота в обоих сервисах BotHost должен полностью совпадать.'), token_missing: tx('The Telegram bot token is missing in the API service.', 'В сервисе API не найден токен Telegram.'), init_data_expired: tx('The Telegram launch data has expired. Close and reopen the Studio from the bot.', 'Данные запуска Telegram устарели. Закрой и снова открой студию через бота.'), hash_missing_or_invalid: tx('Telegram sent incomplete sign-in data. Reopen the Studio from the bot.', 'Telegram передал неполные данные для входа. Открой студию заново через бота.'), user_missing: tx('Telegram did not include the user details needed for sign-in.', 'Telegram не передал сведения пользователя для входа.'), session_expired: tx('Your saved session has expired. Reopen the Studio from the bot.', 'Сохранённая сессия истекла. Открой студию снова через бота.'), api_unreachable: tx('The VibePhoto API could not be reached. Check the API service deployment.', 'Не удалось связаться с VibePhoto API. Проверь развёртывание сервиса API.'), network_error: tx('The sign-in request could not reach the API.', 'Запрос входа не смог связаться с API.') }[authError] || authError)}</p>}
        <a className="create-button profile-gallery-button" href="https://t.me/VibePhotoStudioBot" target="_blank" rel="noreferrer">{tx('Open VibePhoto in Telegram', 'Открыть VibePhoto в Telegram')} <ChevronRight size={17} /></a>
      </section>}
    </main> : <main className="main-content placeholder-screen"><Sparkles size={35} /><h1>{activeTab}</h1><p>{tx('This section is coming soon.', 'Этот раздел скоро появится.')}</p><button className="create-button" onClick={() => setActiveTab('Home')}><ArrowLeft size={17} /> {tx('Back to Home', 'На главную')}</button></main>}

    <nav className="bottom-nav">{[{ name: 'Home', label: tx('Home', 'Главная'), icon: Home }, { name: 'Explore', label: tx('Explore', 'Каталог'), icon: Compass }, { name: 'Creations', label: tx('Creations', 'Мои работы'), icon: Images }, { name: 'Profile', label: tx('Profile', 'Профиль'), icon: User }].map(({ name, label, icon: Icon }) => <button key={name} className={`nav-item ${activeTab === name ? 'selected' : ''}`} onClick={() => setActiveTab(name)}><Icon size={21} /><span>{label}</span></button>)}</nav>
  </div>;
}

export default App;
