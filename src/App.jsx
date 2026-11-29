
import React, { useState, useRef, useEffect } from 'react';
import {
  Home, Compass, Images, User, Sparkles,
  Search, Plus, ChevronRight, Crown, ArrowLeft,
  Upload, ImagePlus, X, Check, Camera,
  Download, Share2, RefreshCw
} from 'lucide-react';
import './style.css';

const categories = ['For You', 'Fashion', 'Holidays', 'Fun & WTF', 'Vintage'];

const templates = [
  {
    title: 'Luxury Lifestyle',
    titleRu: 'Роскошный образ жизни',
    category: 'Fashion',
    image: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=900',
    tag: 'POPULAR',
    description: 'Transform your selfie into a stunning luxury fashion portrait. Get a polished editorial look with elegant lighting and a premium atmosphere.',
    descriptionRu: 'Превратите селфи в эффектный портрет в стиле высокой моды: элегантный свет, журнальная съёмка и премиальная атмосфера.'
  },
  {
    title: 'Parisian Dream',
    titleRu: 'Парижская мечта',
    category: 'Travel',
    image: 'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=900',
    tag: 'TRENDING',
    description: 'Give your photo a beautiful Parisian atmosphere. A stylish travel-inspired look made for unforgettable memories.',
    descriptionRu: 'Добавьте фотографии атмосферу Парижа. Стильный образ, вдохновлённый путешествиями и яркими воспоминаниями.'
  },
  {
    title: 'Golden Hour',
    titleRu: 'Золотой час',
    category: 'Fashion',
    image: 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=900',
    tag: 'NEW',
    description: 'Create a warm, glowing portrait with beautiful golden-hour lighting and a fashionable editorial style.',
    descriptionRu: 'Создайте тёплый сияющий портрет в мягком свете золотого часа и стиле модной журнальной съёмки.'
  },
  {
    title: 'Holiday Magic',
    titleRu: 'Праздничное волшебство',
    category: 'Holidays',
    image: 'https://images.unsplash.com/photo-1513151233558-d860c5398176?w=900',
    tag: 'NEW',
    description: 'Turn your selfie into a festive holiday portrait full of warmth, color and celebration.',
    descriptionRu: 'Превратите селфи в праздничный портрет, наполненный теплом, яркими красками и атмосферой торжества.'
  },
  {
    title: 'Retro Memories',
    titleRu: 'Ретро-воспоминания',
    category: 'Vintage',
    image: 'https://images.unsplash.com/photo-1531058020387-3be344556be6?w=900',
    tag: 'POPULAR',
    description: 'Bring back the charm of another era with a nostalgic vintage-inspired photo.',
    descriptionRu: 'Верните очарование прошлых эпох с фотографией в ностальгическом винтажном стиле.'
  },
  {
    title: 'Just For Fun',
    titleRu: 'Просто для настроения',
    category: 'Fun & WTF',
    image: 'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?w=900',
    tag: 'TRENDING',
    description: 'Try something unexpected and turn an ordinary selfie into a fun, creative image.',
    descriptionRu: 'Попробуйте что-нибудь необычное и превратите обычное селфи в яркую креативную фотографию.'
  }
];

function App() {
  const [language, setLanguage] = useState(() => {
    try {
      return localStorage.getItem('vibephoto-language') || 'en';
    } catch {
      return 'en';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('vibephoto-language', language);
    } catch {
      // The app still works if browser storage is unavailable.
    }
  }, [language]);

  const tx = (english, russian) => language === 'ru' ? russian : english;
  const categoryLabel = (category) => ({
    'For You': tx('For You', 'Для вас'),
    Fashion: tx('Fashion', 'Мода'),
    Holidays: tx('Holidays', 'Праздники'),
    'Fun & WTF': tx('Fun & WTF', 'Юмор и безумие'),
    Vintage: tx('Vintage', 'Винтаж'),
    Travel: tx('Travel', 'Путешествия')
  }[category] || category);
  const templateTitle = (template) => language === 'ru' ? (template.titleRu || template.title) : template.title;
  const templateDescription = (template) => language === 'ru' ? (template.descriptionRu || template.description) : template.description;

  const [activeCategory, setActiveCategory] = useState('For You');
  const [activeTab, setActiveTab] = useState('Home');
  const [search, setSearch] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [uploadedPhoto, setUploadedPhoto] = useState(null);
  const [creations, setCreations] = useState([]);
  const fileInputRef = useRef(null);

  const openTemplate = (template) => {
    setSelectedTemplate(template);
    setUploadedPhoto(null);
    setActiveTab('Details');
  };

  const handlePhotoUpload = (event) => {
    const file = event.target.files?.[0];

    if (!file) return;

    if (!file.type.startsWith('image/')) {
      alert(tx('Please select an image file.', 'Пожалуйста, выберите файл изображения.'));
      event.target.value = '';
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      alert(tx('Please select an image smaller than 15 MB.', 'Выберите изображение размером не более 15 МБ.'));
      event.target.value = '';
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      setUploadedPhoto({
        name: file.name,
        preview: reader.result
      });
    };

    reader.readAsDataURL(file);
  };

  const removePhoto = () => {
    setUploadedPhoto(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const startAgain = () => {
    setUploadedPhoto(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    setActiveTab('Upload Photo');
  };

  const saveDemoCreation = () => {
    if (!selectedTemplate) return;

    const newCreation = {
      id: Date.now(),
      template: selectedTemplate,
      image: selectedTemplate.image,
      date: new Date().toLocaleDateString(language === 'ru' ? 'ru-RU' : 'en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      })
    };

    setCreations((previous) => [newCreation, ...previous]);
    setActiveTab('Result');
  };

  const openCreation = (creation) => {
    setSelectedTemplate(creation.template);
    setActiveTab('Result');
  };

  const shareResult = async () => {
    const shareData = {
      title: tx('My VibePhoto creation', 'Моя работа в VibePhoto'),
      text: tx('Check out this photo style on VibePhoto!', 'Посмотри этот фотостиль в VibePhoto!'),
      url: selectedTemplate?.image
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (error) {
        if (error.name !== 'AbortError') {
          alert(tx('Sharing is not available right now.', 'Сейчас поделиться не удалось.'));
        }
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareData.url);
        alert(tx('Image link copied!', 'Ссылка на изображение скопирована!'));
      } catch {
        alert(tx('Sharing is not available in this browser.', 'В этом браузере функция отправки недоступна.'));
      }
    }
  };

  const filteredTemplates = templates.filter((template) => {
    const matchesCategory =
      activeCategory === 'For You' ||
      template.category === activeCategory;

    const matchesSearch =
      templateTitle(template).toLowerCase().includes(search.toLowerCase()) ||
      categoryLabel(template.category).toLowerCase().includes(search.toLowerCase());

    return matchesCategory && matchesSearch;
  });

  const renderTemplateCard = (template) => (
    <article
      className="template-card"
      key={template.title}
      onClick={() => openTemplate(template)}
      style={{ cursor: 'pointer' }}
    >
      <div className="template-image">
        <img src={template.image} alt={templateTitle(template)} />
        <span className="template-tag">{language === 'ru' ? ({ POPULAR: 'ПОПУЛЯРНОЕ', TRENDING: 'В ТРЕНДЕ', NEW: 'НОВОЕ' }[template.tag] || template.tag) : template.tag}</span>

        <button
          className="template-plus"
          onClick={(event) => {
            event.stopPropagation();
            openTemplate(template);
          }}
        >
          <Plus size={18} />
        </button>
      </div>

      <div className="template-details">
        <p>{categoryLabel(template.category).toUpperCase()}</p>
        <h3>{templateTitle(template)}</h3>
      </div>
    </article>
  );

  const renderCreationCard = (creation) => (
    <article
      className="template-card"
      key={creation.id}
      onClick={() => openCreation(creation)}
      style={{ cursor: 'pointer' }}
    >
      <div className="template-image">
        <img src={creation.image} alt={templateTitle(creation.template)} />
        <span className="template-tag">{tx('DEMO PREVIEW', 'ДЕМО-ПРЕВЬЮ')}</span>

        <button
          className="template-plus"
          onClick={(event) => {
            event.stopPropagation();
            openCreation(creation);
          }}
          aria-label="Open creation"
        >
          <ChevronRight size={18} />
        </button>
      </div>

      <div className="template-details">
        <p>{categoryLabel(creation.template.category).toUpperCase()}</p>
        <h3>{templateTitle(creation.template)}</h3>
        <span style={{
          display: 'block',
          color: '#928b9d',
          fontSize: '11px',
          marginTop: '6px'
        }}>
          {creation.date}
        </span>
      </div>
    </article>
  );

  return (
    <div className="app-shell">

      <header className="topbar">
        <div
          className="brand"
          onClick={() => setActiveTab('Home')}
          style={{ cursor: 'pointer' }}
        >
          <div className="brand-icon">
            <Sparkles size={20} />
          </div>
          <span>vibe<span className="brand-accent">photo</span></span>
        </div>

        <div className="language-switch" style={{
          display: 'flex',
          alignItems: 'center',
          gap: '3px',
          padding: '4px',
          borderRadius: '999px',
          background: '#1d1b25',
          border: '1px solid #302b3a'
        }}>
          <button
            type="button"
            onClick={() => setLanguage('en')}
            aria-pressed={language === 'en'}
            style={{
              border: 0,
              borderRadius: '999px',
              padding: '6px 9px',
              cursor: 'pointer',
              color: language === 'en' ? '#fff' : '#a7a0b2',
              background: language === 'en' ? '#6842b8' : 'transparent',
              fontSize: '11px',
              fontWeight: 700
            }}
          >EN</button>
          <button
            type="button"
            onClick={() => setLanguage('ru')}
            aria-pressed={language === 'ru'}
            style={{
              border: 0,
              borderRadius: '999px',
              padding: '6px 9px',
              cursor: 'pointer',
              color: language === 'ru' ? '#fff' : '#a7a0b2',
              background: language === 'ru' ? '#6842b8' : 'transparent',
              fontSize: '11px',
              fontWeight: 700
            }}
          >RU</button>
        </div>

        <button className="balance-pill">
          <Sparkles size={15} />
          <span>{tx('1 Free', '1 бесплатно')}</span>
          <Plus size={15} />
        </button>
      </header>

      {activeTab === 'Home' ? (

        <main className="main-content">

          <section className="welcome-section">
            <div>
              <p className="eyebrow">{tx('YOUR AI PHOTO STUDIO', 'ТВОЯ AI-ФОТОСТУДИЯ')}</p>
              <h1>{tx('Create your', 'Создай свой')}<br /><span>{tx('next vibe.', 'новый образ.')}</span></h1>
              <p className="welcome-text">
                {tx("Turn your photos into something unforgettable.", "Превращай свои фотографии в нечто незабываемое.")}
              </p>
            </div>

            <div className="welcome-sparkle">
              <Sparkles size={34} />
            </div>
          </section>

          <section className="trending-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{tx("DON'T MISS THE MOMENT", "НЕ УПУСТИ МОМЕНТ")}</p>
                <h2>{tx("Trending now", "В тренде")} <span className="fire">✦</span></h2>
              </div>

              <button
                className="text-button"
                onClick={() => setActiveTab('Explore')}
              >
                {tx("See all", "Смотреть все")} <ChevronRight size={16} />
              </button>
            </div>

            <div className="hero-card">
              <img
                src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=1200"
                alt="Fashion portrait"
              />
              <div className="hero-overlay"></div>

              <div className="hero-label">
                <Sparkles size={13} /> {tx("THIS WEEK'S TREND", "ТРЕНД НЕДЕЛИ")}
              </div>

              <div className="hero-info">
                <p>{tx("YOUR NEW LOOK", "ТВОЙ НОВЫЙ ОБРАЗ")}</p>
                <h2>{tx("Iconic Portraits", "Иконические портреты")}</h2>
                <span>{tx("Make every picture a statement.", "Пусть каждый снимок говорит за тебя.")}</span>

                <button
                  className="create-button"
                  onClick={() => openTemplate(templates[0])}
                >
                  {tx("Try this style", "Попробовать стиль")} <ChevronRight size={17} />
                </button>
              </div>
            </div>
          </section>

          <section className="categories-section">
            <div className="section-heading">
              <h2>{tx("Explore styles", "Смотреть стили")}</h2>
              <Search size={19} className="search-icon" />
            </div>

            <div className="category-list">
              {categories.map((category) => (
                <button
                  key={category}
                  className={`category-chip ${activeCategory === category ? 'active' : ''}`}
                  onClick={() => {
                    setActiveCategory(category);
                    setActiveTab('Explore');
                  }}
                >
                  {categoryLabel(category)}
                </button>
              ))}
            </div>
          </section>

          <section className="templates-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{tx("MADE FOR YOUR MOMENT", "СОЗДАНО ДЛЯ ТВОЕГО МОМЕНТА")}</p>
                <h2>{tx("Popular creations", "Популярные образы")}</h2>
              </div>

              <button
                className="text-button"
                onClick={() => setActiveTab('Explore')}
              >
                {tx("Explore", "Каталог")} <ChevronRight size={16} />
              </button>
            </div>

            <div className="template-grid">
              {templates.slice(0, 3).map(renderTemplateCard)}
            </div>
          </section>

          <section className="premium-banner">
            <div className="premium-icon">
              <Crown size={21} />
            </div>

            <div>
              <h3>{tx("More vibes. More possibilities.", "Больше образов. Больше возможностей.")}</h3>
              <p>{tx("Discover styles made to stand out.", "Открой стили, которые выделяются.")}</p>
            </div>

            <ChevronRight size={20} />
          </section>

        </main>

      ) : activeTab === 'Explore' ? (

        <main className="main-content explore-content">

          <section className="explore-heading">
            <p className="eyebrow">{tx("FIND YOUR NEXT LOOK", "НАЙДИ СВОЙ НОВЫЙ ОБРАЗ")}</p>
            <h1>{tx("Explore", "Каталог")} <span>{tx("styles.", "стили.")}</span></h1>
            <p className="welcome-text">
              {tx("Discover your next favorite photo.", "Найди стиль для своей следующей любимой фотографии.")}
            </p>
          </section>

          <div className="explore-search">
            <Search size={19} />
            <input
              type="text"
              placeholder={tx("Search styles...", "Поиск стилей...")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>

          <div className="category-list explore-categories">
            {categories.map((category) => (
              <button
                key={category}
                className={`category-chip ${activeCategory === category ? 'active' : ''}`}
                onClick={() => setActiveCategory(category)}
              >
                {categoryLabel(category)}
              </button>
            ))}
          </div>

          <div className="explore-results-heading">
            <h2>
              {activeCategory === 'For You' ? tx('All styles', 'Все стили') : categoryLabel(activeCategory)}
            </h2>
            <span>{filteredTemplates.length} {tx('styles', 'стилей')}</span>
          </div>

          <div className="template-grid explore-grid">
            {filteredTemplates.map(renderTemplateCard)}
          </div>

          {filteredTemplates.length === 0 && (
            <div className="empty-search">
              <Search size={30} />
              <h3>{tx("No styles found", "Стили не найдены")}</h3>
              <p>{tx("Try another search or category.", "Попробуй другой запрос или категорию.")}</p>
            </div>
          )}

        </main>

      ) : activeTab === 'Creations' ? (

        <main className="main-content explore-content">

          <section className="explore-heading">
            <p className="eyebrow">{tx("YOUR PERSONAL GALLERY", "ТВОЯ ЛИЧНАЯ ГАЛЕРЕЯ")}</p>
            <h1>{tx("My", "Мои")} <span>{tx("creations.", "работы.")}</span></h1>
            <p className="welcome-text">
              {tx("All your creative moments in one place.", "Все твои творческие моменты в одном месте.")}
            </p>
          </section>

          <div className="explore-results-heading">
            <h2>{tx("Your gallery", "Твоя галерея")}</h2>
            <span>
              {creations.length} {language === 'ru'
                ? (creations.length === 1 ? 'работа' : 'работ')
                : (creations.length === 1 ? 'creation' : 'creations')}
            </span>
          </div>

          {creations.length > 0 ? (
            <div className="template-grid explore-grid">
              {creations.map(renderCreationCard)}
            </div>
          ) : (
            <div className="placeholder-screen" style={{ minHeight: '48vh' }}>
              <div style={{
                width: '76px',
                height: '76px',
                borderRadius: '24px',
                background: '#251d35',
                display: 'grid',
                placeItems: 'center',
                marginBottom: '12px'
              }}>
                <Images size={34} />
              </div>

              <h1>{tx("No creations yet", "Пока нет работ")}</h1>
              <p>{tx("Your photos will appear here after you create them.", "Здесь будут появляться фотографии после создания.")}</p>

              <button
                className="create-button"
                onClick={() => setActiveTab('Explore')}
              >
                <Sparkles size={17} /> {tx("Explore styles", "Смотреть стили")}
              </button>
            </div>
          )}

        </main>

      ) : activeTab === 'Details' && selectedTemplate ? (

        <main className="main-content details-content">

          <button
            className="details-back"
            onClick={() => setActiveTab('Explore')}
          >
            <ArrowLeft size={18} /> {tx("Back to Explore", "Назад к каталогу")}
          </button>

          <div className="details-image">
            <img
              src={selectedTemplate.image}
              alt={templateTitle(selectedTemplate)}
            />
            <span className="template-tag">{language === 'ru' ? ({ POPULAR: 'ПОПУЛЯРНОЕ', TRENDING: 'В ТРЕНДЕ', NEW: 'НОВОЕ' }[selectedTemplate.tag] || selectedTemplate.tag) : selectedTemplate.tag}</span>
          </div>

          <div className="details-info">
            <p className="eyebrow">
              {categoryLabel(selectedTemplate.category).toUpperCase()}
            </p>

            <h1>{templateTitle(selectedTemplate)}</h1>

            <p className="details-description">
              {templateDescription(selectedTemplate)}
            </p>

            <div className="details-price">
              <div>
                <strong>{tx("1 photo", "1 фото")}</strong>
                <span>{tx("One AI-generated image", "Одно изображение, созданное ИИ.")}</span>
              </div>
              <strong>{tx("1 credit", "1 кредит")}</strong>
            </div>

            <button
              className="create-button details-create"
              onClick={() => setActiveTab('Upload Photo')}
            >
              <Sparkles size={17} /> {tx("Create Photo", "Создать фото")}
            </button>

            <p className="details-note">
              {tx("For best results, upload a clear photo of your face.", "Для лучшего результата загрузи чёткое фото своего лица.")}
            </p>
          </div>

        </main>

      ) : activeTab === 'Upload Photo' && selectedTemplate ? (

        <main className="main-content upload-content">

          <button
            className="details-back"
            onClick={() => setActiveTab('Details')}
          >
            <ArrowLeft size={18} /> {tx("Back to Template", "Назад к шаблону")}
          </button>

          <section className="upload-heading">
            <p className="eyebrow">{tx("LET'S CREATE SOMETHING", "ДАВАЙ СОЗДАДИМ ЧТО-ТО ОСОБЕННОЕ")}</p>
            <h1>{tx("Upload your", "Загрузи своё")} <span>{tx("photo.", "фото.")}</span></h1>
            <p className="welcome-text">
              {tx("Choose a clear photo of yourself to get the best result.", "Выбери чёткое фото себя для лучшего результата.")}
            </p>
          </section>

          <div className="upload-template">
            <img
              src={selectedTemplate.image}
              alt={templateTitle(selectedTemplate)}
            />

            <div>
              <span>{tx("YOUR SELECTED STYLE", "ВЫБРАННЫЙ СТИЛЬ")}</span>
              <strong>{templateTitle(selectedTemplate)}</strong>
            </div>

            <Check size={19} />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handlePhotoUpload}
            hidden
          />

          {uploadedPhoto ? (
            <div className="photo-preview">
              <img
                src={uploadedPhoto.preview}
                alt="Your uploaded photo"
              />

              <button
                className="remove-photo"
                onClick={removePhoto}
                aria-label="Remove photo"
              >
                <X size={19} />
              </button>

              <div className="photo-ready">
                <Check size={15} /> {tx("Photo selected", "Фото выбрано")}
              </div>
            </div>
          ) : (
            <button
              className="upload-dropzone"
              onClick={() => fileInputRef.current?.click()}
            >
              <div className="upload-icon">
                <ImagePlus size={32} />
              </div>

              <strong>{tx("Choose your photo", "Выбери фотографию")}</strong>
              <span>{tx("Tap to select an image from your device", "Нажми, чтобы выбрать изображение на устройстве")}</span>

              <div className="upload-select-button">
                <Upload size={16} /> {tx("Select photo", "Выбрать фото")}
              </div>

              <small>{tx("JPG, PNG or WEBP · Maximum 15 MB", "JPG, PNG или WEBP · До 15 МБ")}</small>
            </button>
          )}

          <div className="upload-tips">
            <h3><Camera size={17} /> {tx("Tips for the best result", "Советы для лучшего результата")}</h3>
            <ul>
              <li>{tx("Use a clear, well-lit photo.", "Используй чёткое фото с хорошим освещением.")}</li>
              <li>{tx("Make sure your face is visible.", "Убедись, что лицо хорошо видно.")}</li>
              <li>{tx("Choose a photo without heavy filters.", "Выбирай фото без сильных фильтров.")}</li>
            </ul>
          </div>

          <button
            className="create-button upload-continue"
            disabled={!uploadedPhoto}
            onClick={() => setActiveTab('Generating')}
          >
            {tx("Continue", "Продолжить")} <ChevronRight size={18} />
          </button>

        </main>

      ) : activeTab === 'Generating' ? (

        <main className="main-content generating-screen">

          <div className="generating-animation">
            <div className="generating-ring"></div>

            <div className="generating-photo">
              {uploadedPhoto && (
                <img
                  src={uploadedPhoto.preview}
                  alt="Your photo"
                />
              )}
              <Sparkles size={28} />
            </div>
          </div>

          <p className="eyebrow">{tx("YOUR NEW LOOK IS ON ITS WAY", "ТВОЙ НОВЫЙ ОБРАЗ УЖЕ БЛИЗКО")}</p>

          <h1>{tx("Creating your", "Создаём твой")} <span>{tx("vibe.", "образ.")}</span></h1>

          <p className="generating-description">
            {tx("Our AI is transforming your photo into something special.", "Наш ИИ превращает твоё фото во что-то особенное.")}
          </p>

          <div className="generating-status">
            <Sparkles size={17} />
            <span>{tx("Preparing your creative result", "Готовим твой результат")}</span>
          </div>

          <p className="details-note">
            {tx("Demo mode — no AI generation is running yet.", "Демо-режим — настоящая генерация пока не подключена.")}
          </p>

          <button
            className="create-button"
            onClick={saveDemoCreation}
          >
            {tx("View demo result", "Посмотреть демо-результат")} <ChevronRight size={18} />
          </button>

          <button
            className="details-back generating-back"
            onClick={() => setActiveTab('Upload Photo')}
          >
            <ArrowLeft size={17} /> {tx("Back to Upload", "Назад к загрузке")}
          </button>

        </main>

      ) : activeTab === 'Result' && selectedTemplate ? (

        <main className="main-content details-content">

          <button
            className="details-back"
            onClick={() => setActiveTab('Explore')}
          >
            <ArrowLeft size={18} /> {tx("Back to Explore", "Назад к каталогу")}
          </button>

          <div className="details-image">
            <img
              src={selectedTemplate.image}
              alt="Demo result"
            />
            <span className="template-tag">{tx('DEMO PREVIEW', 'ДЕМО-ПРЕВЬЮ')}</span>
          </div>

          <div className="details-info">
            <p className="eyebrow">{tx("YOUR CREATION", "ТВОЯ РАБОТА")}</p>

            <h1>{tx("Looking amazing.", "Выглядит потрясающе!")}</h1>

            <p className="details-description">
              {tx(
                'This is a sample preview of the selected style. Your real AI-generated photo will appear here once we connect the generation service.',
                'Это пример выбранного стиля. Настоящее фото, созданное ИИ, появится здесь после подключения сервиса генерации.'
              )}
            </p>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                marginTop: '22px'
              }}
            >
              <a
                className="create-button details-create"
                href={selectedTemplate.image}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                <Download size={18} /> {tx("Open image", "Открыть изображение")}
              </a>

              <button
                className="create-button details-create"
                onClick={shareResult}
                style={{
                  background: '#302342',
                  color: '#d8c8ff'
                }}
              >
                <Share2 size={18} /> {tx("Share", "Поделиться")}
              </button>

              <button
                className="create-button details-create"
                onClick={startAgain}
              >
                <RefreshCw size={17} /> {tx("Create Again", "Создать ещё раз")}
              </button>

              <button
                className="create-button details-create"
                onClick={() => setActiveTab('Creations')}
                style={{
                  background: '#302342',
                  color: '#d8c8ff'
                }}
              >
                <Images size={18} /> {tx("My Creations", "Мои работы")}
              </button>
            </div>

            <p className="details-note">
              {tx("Demo image only — your uploaded photo has not been processed.", "Это демо-изображение — твоё загруженное фото ещё не обрабатывалось.")}
            </p>
          </div>

        </main>

      ) : (

        <main className="main-content placeholder-screen">
          <Sparkles size={35} />
          <h1>{activeTab === 'Profile' ? tx('Profile', 'Профиль') : activeTab}</h1>
          <p>{tx("This section is coming soon.", "Этот раздел скоро появится.")}</p>

          <button
            className="create-button"
            onClick={() => setActiveTab('Home')}
          >
            <ArrowLeft size={17} /> {tx("Back to Home", "На главную")}
          </button>
        </main>

      )}

      <nav className="bottom-nav">
        {[
          { name: 'Home', label: tx('Home', 'Главная'), icon: Home },
          { name: 'Explore', label: tx('Explore', 'Каталог'), icon: Compass },
          { name: 'Creations', label: tx('Creations', 'Мои работы'), icon: Images },
          { name: 'Profile', label: tx('Profile', 'Профиль'), icon: User }
        ].map(({ name, label, icon: Icon }) => (
          <button
            key={name}
            className={`nav-item ${activeTab === name ? 'selected' : ''}`}
            onClick={() => setActiveTab(name)}
          >
            <Icon size={21} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

    </div>
  );
}

export default App;
