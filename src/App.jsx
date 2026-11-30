import React, { useState, useRef, useEffect } from 'react';
import {
  Home, Compass, Images, User, Sparkles, Search, Plus, ChevronRight,
  Crown, ArrowLeft, Upload, ImagePlus, X, Check, Camera, Download,
  Share2, RefreshCw, Music2, Mic2, Headphones, Play, Pause, Music,
  Heart, WandSparkles, ChevronLeft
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

const audioModes = [
  { id: 'lyrics', icon: Mic2, title: 'Song from My Lyrics', titleRu: 'Песня по моим стихам', desc: 'Turn your own words into a complete song.', descRu: 'Преврати собственные стихи в полноценную песню.', placeholder: 'Paste your lyrics here...', placeholderRu: 'Вставь сюда свои стихи...' },
  { id: 'story', icon: Heart, title: 'Song from My Story', titleRu: 'Песня по моей истории', desc: 'Tell us your story. We’ll write the lyrics and create the music.', descRu: 'Расскажи свою историю. Мы напишем слова и создадим музыку.', placeholder: 'Tell us who the song is for and what makes the story special...', placeholderRu: 'Расскажи, кому посвящена песня и что делает эту историю особенной...' },
  { id: 'instrumental', icon: Headphones, title: 'Instrumental Music', titleRu: 'Музыка без слов', desc: 'Create a soundtrack with no vocals.', descRu: 'Создай музыкальную композицию без вокала.', placeholder: 'Describe the music you imagine...', placeholderRu: 'Опиши музыку, которую хочешь услышать...' }
];
const genres = ['Pop', 'Acoustic', 'Piano', 'R&B', 'Rock', 'Cinematic', 'Jazz', 'Folk'];
const shuffledHomeTemplates = [...templates];
for (let i = shuffledHomeTemplates.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [shuffledHomeTemplates[i], shuffledHomeTemplates[j]] = [shuffledHomeTemplates[j], shuffledHomeTemplates[i]];
}
const homeFeaturedTemplates = shuffledHomeTemplates.slice(0, 9);


function App() {
  const [language, setLanguage] = useState(() => { try { return localStorage.getItem('vibephoto-language') || 'en'; } catch { return 'en'; } });
  useEffect(() => { try { localStorage.setItem('vibephoto-language', language); } catch {} }, [language]);
  const tx = (en, ru) => language === 'ru' ? ru : en;
  const categoryLabel = (category) => {
    if (category === 'For You') return tx('For You', 'Для вас');
    const found = catalogCategories.find((item) => item.title === category);
    return found ? (language === 'ru' ? found.titleRu : found.title) : category;
  };
  const templateTitle = (template) => language === 'ru' ? (template.titleRu || template.title) : template.title;
  const templateDescription = (template) => language === 'ru' ? (template.descriptionRu || template.description) : template.description;
  const [activeCategory, setActiveCategory] = useState('For You');
  const [activeTab, setActiveTab] = useState('Home');
  const [search, setSearch] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [uploadedPhoto, setUploadedPhoto] = useState(null);
  const [creations, setCreations] = useState([]);
  const [audioMode, setAudioMode] = useState('lyrics');
  const [audioText, setAudioText] = useState('');
  const [audioGenre, setAudioGenre] = useState('Pop');
  const [audioMood, setAudioMood] = useState('Heartwarming');
  const [audioVoice, setAudioVoice] = useState('Female');
  const [audioStage, setAudioStage] = useState('form');
  const [audioHistory, setAudioHistory] = useState([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const fileInputRef = useRef(null);
  const homeCategoryRef = useRef(null);
  const exploreCategoryRef = useRef(null);

  const openTemplate = (template) => { setSelectedTemplate(template); setUploadedPhoto(null); setActiveTab('Details'); };
  const handlePhotoUpload = (event) => {
    const file = event.target.files?.[0]; if (!file) return;
    if (!file.type.startsWith('image/')) { alert(tx('Please select an image file.', 'Пожалуйста, выберите файл изображения.')); event.target.value = ''; return; }
    if (file.size > 15 * 1024 * 1024) { alert(tx('Please select an image smaller than 15 MB.', 'Выберите изображение размером не более 15 МБ.')); event.target.value = ''; return; }
    const reader = new FileReader(); reader.onload = () => setUploadedPhoto({ name: file.name, preview: reader.result }); reader.readAsDataURL(file);
  };
  const removePhoto = () => { setUploadedPhoto(null); if (fileInputRef.current) fileInputRef.current.value = ''; };
  const startAgain = () => { setUploadedPhoto(null); if (fileInputRef.current) fileInputRef.current.value = ''; setActiveTab('Upload Photo'); };
  const saveDemoCreation = () => {
    if (!selectedTemplate) return;
    const newCreation = { id: Date.now(), template: selectedTemplate, image: selectedTemplate.image, date: new Date().toLocaleDateString(language === 'ru' ? 'ru-RU' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' }) };
    setCreations((previous) => [newCreation, ...previous]); setActiveTab('Result');
  };
  const openCreation = (creation) => { setSelectedTemplate(creation.template); setActiveTab('Result'); };
  const shareResult = async () => {
    const shareData = { title: tx('My VibePhoto creation', 'Моя работа в VibePhoto'), text: tx('Check out this photo style on VibePhoto!', 'Посмотри этот фотостиль в VibePhoto!'), url: selectedTemplate?.image };
    if (navigator.share) { try { await navigator.share(shareData); } catch (error) { if (error.name !== 'AbortError') alert(tx('Sharing is not available right now.', 'Сейчас поделиться не удалось.')); } }
    else { try { await navigator.clipboard.writeText(shareData.url); alert(tx('Image link copied!', 'Ссылка на изображение скопирована!')); } catch { alert(tx('Sharing is not available in this browser.', 'В этом браузере функция отправки недоступна.')); } }
  };
  const filteredTemplates = templates.filter((template) => (activeCategory === 'For You' || template.category === activeCategory) && (templateTitle(template).toLowerCase().includes(search.toLowerCase()) || categoryLabel(template.category).toLowerCase().includes(search.toLowerCase())));
  const renderTemplateCard = (template) => <article className="template-card" key={template.title} onClick={() => openTemplate(template)} style={{ cursor: 'pointer' }}><div className="template-image"><img src={template.image} alt={templateTitle(template)} />{template.tag && <span className="template-tag">{language === 'ru' ? ({ POPULAR: 'ПОПУЛЯРНОЕ', TRENDING: 'В ТРЕНДЕ', NEW: 'НОВОЕ' }[template.tag] || template.tag) : template.tag}</span>}<button className="template-plus" onClick={(event) => { event.stopPropagation(); openTemplate(template); }}><Plus size={18} /></button></div><div className="template-details"><p>{categoryLabel(template.category).toUpperCase()}</p><h3>{templateTitle(template)}</h3></div></article>;
  const renderCreationCard = (creation) => <article className="template-card" key={creation.id} onClick={() => openCreation(creation)} style={{ cursor: 'pointer' }}><div className="template-image"><img src={creation.image} alt={templateTitle(creation.template)} /><span className="template-tag">{tx('DEMO PREVIEW', 'ДЕМО-ПРЕВЬЮ')}</span><button className="template-plus" onClick={(event) => { event.stopPropagation(); openCreation(creation); }} aria-label="Open creation"><ChevronRight size={18} /></button></div><div className="template-details"><p>{categoryLabel(creation.template.category).toUpperCase()}</p><h3>{templateTitle(creation.template)}</h3><span className="creation-date">{creation.date}</span></div></article>;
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
  const currentAudioMode = audioModes.find((mode) => mode.id === audioMode) || audioModes[0];
  const finishDemoAudio = () => { setAudioHistory((items) => [{ id: Date.now(), mode: currentAudioMode.title, modeRu: currentAudioMode.titleRu, text: audioText, genre: audioGenre, mood: audioMood, date: new Date().toLocaleDateString(language === 'ru' ? 'ru-RU' : 'en-US') }, ...items]); setAudioStage('result'); setIsPlaying(false); };
  const resetAudio = () => { setAudioText(''); setAudioStage('form'); setIsPlaying(false); };

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand" onClick={() => setActiveTab('Home')} style={{ cursor: 'pointer' }}><div className="brand-icon"><Sparkles size={20} /></div><span>vibe<span className="brand-accent">photo</span></span></div>
      <div className="language-switch"><button type="button" onClick={() => setLanguage('en')} aria-pressed={language === 'en'} className={language === 'en' ? 'language-active' : ''}>EN</button><button type="button" onClick={() => setLanguage('ru')} aria-pressed={language === 'ru'} className={language === 'ru' ? 'language-active' : ''}>RU</button></div>
      <button className="balance-pill"><Sparkles size={15} /><span>{tx('1 Free', '1 бесплатно')}</span><Plus size={15} /></button>
    </header>

    {activeTab === 'Home' ? <main className="main-content">
      <section className="welcome-section"><div><p className="eyebrow">{tx('YOUR AI PHOTO STUDIO', 'ТВОЯ AI-ФОТОСТУДИЯ')}</p><h1>{tx('Create your', 'Создай свой')}<br /><span>{tx('next vibe.', 'новый образ.')}</span></h1><p className="welcome-text">{tx('Turn your photos into something unforgettable.', 'Превращай свои фотографии в нечто незабываемое.')}</p></div><div className="welcome-sparkle"><Sparkles size={34} /></div></section>
      <section className="trending-section"><div className="section-heading"><div><p className="eyebrow">{tx("DON'T MISS THE MOMENT", 'НЕ УПУСТИ МОМЕНТ')}</p><h2>{tx('Trending now', 'В тренде')} <span className="fire">✦</span></h2></div><button className="text-button" onClick={() => setActiveTab('Explore')}>{tx('See all', 'Смотреть все')} <ChevronRight size={16} /></button></div>
        <div className="hero-card"><img src={templates[0].image} alt="Fashion portrait" /><div className="hero-overlay" /><div className="hero-label"><Sparkles size={13} /> {tx("THIS WEEK'S TREND", 'ТРЕНД НЕДЕЛИ')}</div><div className="hero-info"><p>{tx('YOUR NEW LOOK', 'ТВОЙ НОВЫЙ ОБРАЗ')}</p><h2>{tx('Iconic Portraits', 'Иконические портреты')}</h2><span>{tx('Make every picture a statement.', 'Пусть каждый снимок говорит за тебя.')}</span><button className="create-button" onClick={() => openTemplate(templates[0])}>{tx('Try this style', 'Попробовать стиль')} <ChevronRight size={17} /></button></div></div>
      </section>
      <section className="categories-section"><div className="section-heading"><h2>{tx('Explore styles', 'Смотреть стили')}</h2><Search size={19} className="search-icon" /></div>{renderCategoryScroller(homeCategoryRef, 'home-category-scroller', (category) => { setActiveCategory(category); setActiveTab('Explore'); })}</section>
      <section className="templates-section"><div className="section-heading"><div><p className="eyebrow">{tx('MADE FOR YOUR MOMENT', 'СОЗДАНО ДЛЯ ТВОЕГО МОМЕНТА')}</p><h2>{tx('Popular creations', 'Популярные образы')}</h2></div><button className="text-button" onClick={() => setActiveTab('Explore')}>{tx('Explore', 'Каталог')} <ChevronRight size={16} /></button></div><div className="template-grid">{homeFeaturedTemplates.map(renderTemplateCard)}</div></section>
      <section className="audio-home-banner" onClick={() => { setAudioStage('form'); setActiveTab('Audio'); }}><div className="audio-home-icon"><Music2 size={24} /></div><div><p className="eyebrow">{tx('A NEW WAY TO CREATE', 'НОВЫЙ СПОСОБ ТВОРИТЬ')}</p><h3>{tx('Turn your words into music', 'Преврати свои слова в музыку')}</h3><p>{tx('Create a song that means something.', 'Создай песню, которая имеет значение.')}</p></div><ChevronRight size={20} /></section>
      <section className="premium-banner"><div className="premium-icon"><Crown size={21} /></div><div><h3>{tx('More vibes. More possibilities.', 'Больше образов. Больше возможностей.')}</h3><p>{tx('Discover styles made to stand out.', 'Открой стили, которые выделяются.')}</p></div><ChevronRight size={20} /></section>
    </main> : activeTab === 'Explore' ? <main className="main-content explore-content">
      <section className="explore-heading"><p className="eyebrow">{tx('FIND YOUR NEXT LOOK', 'НАЙДИ СВОЙ НОВЫЙ ОБРАЗ')}</p><h1>{tx('Explore', 'Каталог')} <span>{tx('styles.', 'стили.')}</span></h1><p className="welcome-text">{tx('Discover your next favorite photo.', 'Найди стиль для своей следующей любимой фотографии.')}</p></section>
      <div className="explore-search"><Search size={19} /><input type="text" placeholder={tx('Search styles...', 'Поиск стилей...')} value={search} onChange={(event) => setSearch(event.target.value)} /></div>
      {renderCategoryScroller(exploreCategoryRef, 'explore-categories', (category) => setActiveCategory(category))}
      <div className="explore-results-heading"><h2>{activeCategory === 'For You' ? tx('All styles', 'Все стили') : categoryLabel(activeCategory)}</h2><span>{filteredTemplates.length} {tx('styles', 'стилей')}</span></div>
      <div className="template-grid explore-grid">{filteredTemplates.map(renderTemplateCard)}</div>
      {filteredTemplates.length === 0 && <div className="empty-search"><Search size={30} /><h3>{tx('No styles found', 'Стили не найдены')}</h3><p>{tx('Try another search or category.', 'Попробуй другой запрос или категорию.')}</p></div>}
    </main> : activeTab === 'Creations' ? <main className="main-content explore-content">
      <section className="explore-heading"><p className="eyebrow">{tx('YOUR PERSONAL GALLERY', 'ТВОЯ ЛИЧНАЯ ГАЛЕРЕЯ')}</p><h1>{tx('My', 'Мои')} <span>{tx('creations.', 'работы.')}</span></h1><p className="welcome-text">{tx('All your creative moments in one place.', 'Все твои творческие моменты в одном месте.')}</p></section>
      <div className="explore-results-heading"><h2>{tx('Your gallery', 'Твоя галерея')}</h2><span>{creations.length} {language === 'ru' ? (creations.length === 1 ? 'работа' : 'работ') : (creations.length === 1 ? 'creation' : 'creations')}</span></div>
      {creations.length > 0 ? <div className="template-grid explore-grid">{creations.map(renderCreationCard)}</div> : <div className="placeholder-screen" style={{ minHeight: '48vh' }}><div className="empty-gallery-icon"><Images size={34} /></div><h1>{tx('No creations yet', 'Пока нет работ')}</h1><p>{tx('Your photos will appear here after you create them.', 'Здесь будут появляться фотографии после создания.')}</p><button className="create-button" onClick={() => setActiveTab('Explore')}><Sparkles size={17} /> {tx('Explore styles', 'Смотреть стили')}</button></div>}
    </main> : activeTab === 'Audio' ? <main className="main-content audio-content">
      {audioStage === 'form' ? <>
        <section className="explore-heading audio-heading"><p className="eyebrow">{tx('YOUR PERSONAL MUSIC STUDIO', 'ТВОЯ ЛИЧНАЯ МУЗЫКАЛЬНАЯ СТУДИЯ')}</p><h1>{tx('Make it', 'Создай')} <span>{tx('sound.', 'своё звучание.')}</span></h1><p className="welcome-text">{tx('Turn your words, memories and ideas into music.', 'Превращай свои слова, воспоминания и идеи в музыку.')}</p></section>
        <div className="audio-mode-grid">{audioModes.map((mode) => { const Icon = mode.icon; return <button key={mode.id} className={`audio-mode-card ${audioMode === mode.id ? 'active' : ''}`} onClick={() => setAudioMode(mode.id)}><span className="audio-mode-icon"><Icon size={22} /></span><strong>{tx(mode.title, mode.titleRu)}</strong><span>{tx(mode.desc, mode.descRu)}</span>{audioMode === mode.id && <span className="audio-mode-check"><Check size={15} /></span>}</button>; })}</div>
        <section className="audio-form-card"><div className="audio-form-title"><div><p className="eyebrow">{tx('STEP 1', 'ШАГ 1')}</p><h2>{tx(currentAudioMode.title, currentAudioMode.titleRu)}</h2></div><span className="audio-credit-pill"><Sparkles size={14} /> {tx('Credits shown before launch', 'Стоимость перед запуском')}</span></div>
          <label className="audio-field-label">{tx(audioMode === 'lyrics' ? 'Your lyrics' : audioMode === 'story' ? 'Your story' : 'Your music idea', audioMode === 'lyrics' ? 'Твои стихи' : audioMode === 'story' ? 'Твоя история' : 'Идея музыки')}</label>
          <textarea className="audio-textarea" value={audioText} onChange={(event) => setAudioText(event.target.value)} placeholder={tx(currentAudioMode.placeholder, currentAudioMode.placeholderRu)} rows={6} />
          <div className="audio-field-group"><label className="audio-field-label">{tx('Music genre', 'Музыкальный жанр')}</label><div className="audio-chip-list">{genres.map((genre) => <button key={genre} className={`audio-chip ${audioGenre === genre ? 'active' : ''}`} onClick={() => setAudioGenre(genre)}>{tx(genre, ({ Pop: 'Поп', Acoustic: 'Акустика', Piano: 'Пианино', 'R&B': 'R&B', Rock: 'Рок', Cinematic: 'Кинематографичная', Jazz: 'Джаз', Folk: 'Фолк' }[genre] || genre))}</button>)}</div></div>
          <div className="audio-field-group"><label className="audio-field-label">{tx('Mood', 'Настроение')}</label><div className="audio-chip-list">{['Heartwarming', 'Happy', 'Romantic', 'Nostalgic', 'Inspiring'].map((mood) => <button key={mood} className={`audio-chip ${audioMood === mood ? 'active' : ''}`} onClick={() => setAudioMood(mood)}>{tx(mood, ({ Heartwarming: 'Душевное', Happy: 'Радостное', Romantic: 'Романтичное', Nostalgic: 'Ностальгическое', Inspiring: 'Вдохновляющее' }[mood]))}</button>)}</div></div>
          {audioMode !== 'instrumental' && <div className="audio-field-group"><label className="audio-field-label">{tx('Vocal style', 'Тип вокала')}</label><div className="audio-voice-options"><button className={audioVoice === 'Female' ? 'active' : ''} onClick={() => setAudioVoice('Female')}>{tx('Female voice', 'Женский голос')}</button><button className={audioVoice === 'Male' ? 'active' : ''} onClick={() => setAudioVoice('Male')}>{tx('Male voice', 'Мужской голос')}</button><button className={audioVoice === 'Auto' ? 'active' : ''} onClick={() => setAudioVoice('Auto')}>{tx('Surprise me', 'На твой выбор')}</button></div></div>}
          <div className="audio-preview-note"><Sparkles size={17} /><span>{tx('You can write in English or another language. The song can be created in the language of your text.', 'Можно писать на английском или другом языке. Песня может быть создана на языке твоего текста.')}</span></div>
          <button className="create-button audio-generate-button" disabled={!audioText.trim()} onClick={() => setAudioStage('generating')}><WandSparkles size={18} /> {tx('Create my music', 'Создать мою музыку')} <ChevronRight size={18} /></button>
          <p className="details-note">{tx('Demo interface — no music will be generated or charged yet.', 'Демонстрационный интерфейс — музыка пока не создаётся, кредиты не списываются.')}</p>
        </section>
        {audioHistory.length > 0 && <section className="audio-history"><div className="section-heading"><h2>{tx('Your audio creations', 'Твои аудиоработы')}</h2><span>{audioHistory.length}</span></div>{audioHistory.map((item) => <div className="audio-history-item" key={item.id}><div className="audio-history-icon"><Music size={19} /></div><div><strong>{language === 'ru' ? item.modeRu : item.mode}</strong><span>{item.genre} · {item.date}</span></div><ChevronRight size={18} /></div>)}</section>}
      </> : audioStage === 'generating' ? <section className="audio-generating-screen"><div className="audio-generating-art"><div className="audio-orbit orbit-one" /><div className="audio-orbit orbit-two" /><div className="audio-generating-icon"><Music2 size={42} /></div></div><p className="eyebrow">{tx('YOUR MUSIC IS TAKING SHAPE', 'ТВОЯ МУЗЫКА ПРИНИМАЕТ ФОРМУ')}</p><h1>{tx('Creating your', 'Создаём твою')} <span>{tx('song.', 'песню.')}</span></h1><p>{tx('Your idea is ready for the next step. This is a preview of the future generation screen.', 'Твоя идея готова к следующему шагу. Это предварительный вид будущего экрана генерации.')}</p><div className="audio-demo-status"><Sparkles size={17} /> {tx('Demo mode — no request sent', 'Демо-режим — запрос не отправлялся')}</div><button className="create-button" onClick={finishDemoAudio}>{tx('View sample result', 'Посмотреть пример результата')} <ChevronRight size={18} /></button><button className="details-back" onClick={() => setAudioStage('form')}><ArrowLeft size={17} /> {tx('Back to settings', 'Назад к настройкам')}</button></section> : <section className="audio-result-screen"><button className="details-back" onClick={() => { setAudioStage('form'); setAudioText(''); }}><ArrowLeft size={17} /> {tx('Create another', 'Создать ещё')}</button><div className="audio-result-art"><div className="audio-result-disc"><Music2 size={42} /></div><span className="audio-result-sparkle sparkle-a">✦</span><span className="audio-result-sparkle sparkle-b">✧</span></div><p className="eyebrow">{tx('YOUR NEW CREATION', 'ТВОЯ НОВАЯ РАБОТА')}</p><h1>{tx('Made with', 'Создано с')} <span>{tx('feeling.', 'чувством.')}</span></h1><p className="audio-result-subtitle">{tx(currentAudioMode.title, currentAudioMode.titleRu)} · {audioGenre} · {audioMood}</p><div className="audio-player-demo"><button className="audio-play-button" onClick={() => setIsPlaying(!isPlaying)} aria-label={isPlaying ? 'Pause' : 'Play'}>{isPlaying ? <Pause size={21} /> : <Play size={21} fill="currentColor" />}</button><div className="audio-player-track"><div className="audio-waveform">{Array.from({ length: 34 }, (_, index) => <i key={index} style={{ height: `${18 + ((index * 17) % 35)}px` }} />)}</div><div className="audio-player-time"><span>0:00</span><span>0:30</span></div></div></div><p className="details-note">{tx('Sample player only. Real audio playback will be enabled after connecting the music service.', 'Это демонстрационный плеер. Настоящее воспроизведение появится после подключения музыкального сервиса.')}</p><div className="audio-result-actions"><button className="create-button" onClick={() => alert(tx('Audio download will be available after integration.', 'Скачивание аудио появится после подключения генерации.'))}><Download size={17} /> {tx('Download', 'Скачать')}</button><button className="create-button secondary-audio-button" onClick={() => { setAudioStage('form'); setAudioText(''); }}><RefreshCw size={17} /> {tx('Create another', 'Создать ещё')}</button></div></section>}
    </main> : activeTab === 'Details' && selectedTemplate ? <main className="main-content details-content"><button className="details-back" onClick={() => setActiveTab('Explore')}><ArrowLeft size={18} /> {tx('Back to Explore', 'Назад к каталогу')}</button><div className="details-image"><img src={selectedTemplate.image} alt={templateTitle(selectedTemplate)} /><span className="template-tag">{language === 'ru' ? ({ POPULAR: 'ПОПУЛЯРНОЕ', TRENDING: 'В ТРЕНДЕ', NEW: 'НОВОЕ' }[selectedTemplate.tag] || selectedTemplate.tag) : selectedTemplate.tag}</span></div><div className="details-info"><p className="eyebrow">{categoryLabel(selectedTemplate.category).toUpperCase()}</p><h1>{templateTitle(selectedTemplate)}</h1><p className="details-description">{templateDescription(selectedTemplate)}</p><div className="details-price"><div><strong>{tx('1 photo', '1 фото')}</strong><span>{tx('One AI-generated image', 'Одно изображение, созданное ИИ.')}</span></div><strong>{tx('1 credit', '1 кредит')}</strong></div><button className="create-button details-create" onClick={() => setActiveTab('Upload Photo')}><Sparkles size={17} /> {tx('Create Photo', 'Создать фото')}</button><p className="details-note">{tx('For best results, upload a clear photo of your face.', 'Для лучшего результата загрузи чёткое фото своего лица.')}</p></div></main> : activeTab === 'Upload Photo' && selectedTemplate ? <main className="main-content upload-content"><button className="details-back" onClick={() => setActiveTab('Details')}><ArrowLeft size={18} /> {tx('Back to Template', 'Назад к шаблону')}</button><section className="upload-heading"><p className="eyebrow">{tx("LET'S CREATE SOMETHING", 'ДАВАЙ СОЗДАДИМ ЧТО-ТО ОСОБЕННОЕ')}</p><h1>{tx('Upload your', 'Загрузи своё')} <span>{tx('photo.', 'фото.')}</span></h1><p className="welcome-text">{tx('Choose a clear photo of yourself to get the best result.', 'Выбери чёткое фото себя для лучшего результата.')}</p></section><div className="upload-template"><img src={selectedTemplate.image} alt={templateTitle(selectedTemplate)} /><div><span>{tx('YOUR SELECTED STYLE', 'ВЫБРАННЫЙ СТИЛЬ')}</span><strong>{templateTitle(selectedTemplate)}</strong></div><Check size={19} /></div><input ref={fileInputRef} type="file" accept="image/*" onChange={handlePhotoUpload} hidden />{uploadedPhoto ? <div className="photo-preview"><img src={uploadedPhoto.preview} alt="Your uploaded photo" /><button className="remove-photo" onClick={removePhoto} aria-label="Remove photo"><X size={19} /></button><div className="photo-ready"><Check size={15} /> {tx('Photo selected', 'Фото выбрано')}</div></div> : <button className="upload-dropzone" onClick={() => fileInputRef.current?.click()}><div className="upload-icon"><ImagePlus size={32} /></div><strong>{tx('Choose your photo', 'Выбери фотографию')}</strong><span>{tx('Tap to select an image from your device', 'Нажми, чтобы выбрать изображение на устройстве')}</span><div className="upload-select-button"><Upload size={16} /> {tx('Select photo', 'Выбрать фото')}</div><small>{tx('JPG, PNG or WEBP · Maximum 15 MB', 'JPG, PNG или WEBP · До 15 МБ')}</small></button>}<div className="upload-tips"><h3><Camera size={17} /> {tx('Tips for the best result', 'Советы для лучшего результата')}</h3><ul><li>{tx('Use a clear, well-lit photo.', 'Используй чёткое фото с хорошим освещением.')}</li><li>{tx('Make sure your face is visible.', 'Убедись, что лицо хорошо видно.')}</li><li>{tx('Choose a photo without heavy filters.', 'Выбирай фото без сильных фильтров.')}</li></ul></div><button className="create-button upload-continue" disabled={!uploadedPhoto} onClick={() => setActiveTab('Generating')}>{tx('Continue', 'Продолжить')} <ChevronRight size={18} /></button></main> : activeTab === 'Generating' ? <main className="main-content generating-screen"><div className="generating-animation"><div className="generating-ring" /><div className="generating-photo">{uploadedPhoto && <img src={uploadedPhoto.preview} alt="Your photo" />}<Sparkles size={28} /></div></div><p className="eyebrow">{tx('YOUR NEW LOOK IS ON ITS WAY', 'ТВОЙ НОВЫЙ ОБРАЗ УЖЕ БЛИЗКО')}</p><h1>{tx('Creating your', 'Создаём твой')} <span>{tx('vibe.', 'образ.')}</span></h1><p className="generating-description">{tx('Our AI is transforming your photo into something special.', 'Наш ИИ превращает твоё фото во что-то особенное.')}</p><div className="generating-status"><Sparkles size={17} /><span>{tx('Preparing your creative result', 'Готовим твой результат')}</span></div><p className="details-note">{tx('Demo mode — no AI generation is running yet.', 'Демо-режим — настоящая генерация пока не подключена.')}</p><button className="create-button" onClick={saveDemoCreation}>{tx('View demo result', 'Посмотреть демо-результат')} <ChevronRight size={18} /></button><button className="details-back generating-back" onClick={() => setActiveTab('Upload Photo')}><ArrowLeft size={17} /> {tx('Back to Upload', 'Назад к загрузке')}</button></main> : activeTab === 'Result' && selectedTemplate ? <main className="main-content details-content"><button className="details-back" onClick={() => setActiveTab('Explore')}><ArrowLeft size={18} /> {tx('Back to Explore', 'Назад к каталогу')}</button><div className="details-image"><img src={selectedTemplate.image} alt="Demo result" /><span className="template-tag">{tx('DEMO PREVIEW', 'ДЕМО-ПРЕВЬЮ')}</span></div><div className="details-info"><p className="eyebrow">{tx('YOUR CREATION', 'ТВОЯ РАБОТА')}</p><h1>{tx('Looking amazing.', 'Выглядит потрясающе!')}</h1><p className="details-description">{tx('This is a sample preview of the selected style. Your real AI-generated photo will appear here once we connect the generation service.', 'Это пример выбранного стиля. Настоящее фото, созданное ИИ, появится здесь после подключения сервиса генерации.')}</p><div className="result-actions"><a className="create-button details-create" href={selectedTemplate.image} target="_blank" rel="noreferrer"><Download size={18} /> {tx('Open image', 'Открыть изображение')}</a><button className="create-button details-create secondary-result-button" onClick={shareResult}><Share2 size={18} /> {tx('Share', 'Поделиться')}</button><button className="create-button details-create" onClick={startAgain}><RefreshCw size={17} /> {tx('Create Again', 'Создать ещё раз')}</button><button className="create-button details-create secondary-result-button" onClick={() => setActiveTab('Creations')}><Images size={18} /> {tx('My Creations', 'Мои работы')}</button></div><p className="details-note">{tx('Demo image only — your uploaded photo has not been processed.', 'Это демо-изображение — твоё загруженное фото ещё не обрабатывалось.')}</p></div></main> : <main className="main-content placeholder-screen"><Sparkles size={35} /><h1>{activeTab === 'Profile' ? tx('Profile', 'Профиль') : activeTab}</h1><p>{tx('This section is coming soon.', 'Этот раздел скоро появится.')}</p><button className="create-button" onClick={() => setActiveTab('Home')}><ArrowLeft size={17} /> {tx('Back to Home', 'На главную')}</button></main>}

    <nav className="bottom-nav">{[{ name: 'Home', label: tx('Home', 'Главная'), icon: Home }, { name: 'Explore', label: tx('Explore', 'Каталог'), icon: Compass }, { name: 'Audio', label: tx('Audio', 'Аудио'), icon: Music2 }, { name: 'Creations', label: tx('Creations', 'Мои работы'), icon: Images }, { name: 'Profile', label: tx('Profile', 'Профиль'), icon: User }].map(({ name, label, icon: Icon }) => <button key={name} className={`nav-item ${activeTab === name ? 'selected' : ''}`} onClick={() => { if (name === 'Audio' && audioStage !== 'form') setAudioStage('form'); setActiveTab(name); }}><Icon size={21} /><span>{label}</span></button>)}</nav>
  </div>;
}

export default App;
