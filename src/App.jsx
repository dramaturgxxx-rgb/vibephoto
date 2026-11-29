
import React, { useState, useRef } from 'react';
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
    category: 'Fashion',
    image: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=900',
    tag: 'POPULAR',
    description: 'Transform your selfie into a stunning luxury fashion portrait. Get a polished editorial look with elegant lighting and a premium atmosphere.'
  },
  {
    title: 'Parisian Dream',
    category: 'Travel',
    image: 'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=900',
    tag: 'TRENDING',
    description: 'Give your photo a beautiful Parisian atmosphere. A stylish travel-inspired look made for unforgettable memories.'
  },
  {
    title: 'Golden Hour',
    category: 'Fashion',
    image: 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=900',
    tag: 'NEW',
    description: 'Create a warm, glowing portrait with beautiful golden-hour lighting and a fashionable editorial style.'
  },
  {
    title: 'Holiday Magic',
    category: 'Holidays',
    image: 'https://images.unsplash.com/photo-1513151233558-d860c5398176?w=900',
    tag: 'NEW',
    description: 'Turn your selfie into a festive holiday portrait full of warmth, color and celebration.'
  },
  {
    title: 'Retro Memories',
    category: 'Vintage',
    image: 'https://images.unsplash.com/photo-1531058020387-3be344556be6?w=900',
    tag: 'POPULAR',
    description: 'Bring back the charm of another era with a nostalgic vintage-inspired photo.'
  },
  {
    title: 'Just For Fun',
    category: 'Fun & WTF',
    image: 'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?w=900',
    tag: 'TRENDING',
    description: 'Try something unexpected and turn an ordinary selfie into a fun, creative image.'
  }
];

function App() {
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
      alert('Please select an image file.');
      event.target.value = '';
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      alert('Please select an image smaller than 15 MB.');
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
      date: new Date().toLocaleDateString('en-US', {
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
      title: 'My VibePhoto creation',
      text: 'Check out this photo style on VibePhoto!',
      url: selectedTemplate?.image
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (error) {
        if (error.name !== 'AbortError') {
          alert('Sharing is not available right now.');
        }
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareData.url);
        alert('Image link copied!');
      } catch {
        alert('Sharing is not available in this browser.');
      }
    }
  };

  const filteredTemplates = templates.filter((template) => {
    const matchesCategory =
      activeCategory === 'For You' ||
      template.category === activeCategory;

    const matchesSearch =
      template.title.toLowerCase().includes(search.toLowerCase()) ||
      template.category.toLowerCase().includes(search.toLowerCase());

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
        <img src={template.image} alt={template.title} />
        <span className="template-tag">{template.tag}</span>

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
        <p>{template.category.toUpperCase()}</p>
        <h3>{template.title}</h3>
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
        <img src={creation.image} alt={creation.template.title} />
        <span className="template-tag">DEMO PREVIEW</span>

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
        <p>{creation.template.category.toUpperCase()}</p>
        <h3>{creation.template.title}</h3>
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

        <button className="balance-pill">
          <Sparkles size={15} />
          <span>1 Free</span>
          <Plus size={15} />
        </button>
      </header>

      {activeTab === 'Home' ? (

        <main className="main-content">

          <section className="welcome-section">
            <div>
              <p className="eyebrow">YOUR AI PHOTO STUDIO</p>
              <h1>Create your<br /><span>next vibe.</span></h1>
              <p className="welcome-text">
                Turn your photos into something unforgettable.
              </p>
            </div>

            <div className="welcome-sparkle">
              <Sparkles size={34} />
            </div>
          </section>

          <section className="trending-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">DON'T MISS THE MOMENT</p>
                <h2>Trending now <span className="fire">✦</span></h2>
              </div>

              <button
                className="text-button"
                onClick={() => setActiveTab('Explore')}
              >
                See all <ChevronRight size={16} />
              </button>
            </div>

            <div className="hero-card">
              <img
                src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=1200"
                alt="Fashion portrait"
              />
              <div className="hero-overlay"></div>

              <div className="hero-label">
                <Sparkles size={13} /> THIS WEEK'S TREND
              </div>

              <div className="hero-info">
                <p>YOUR NEW LOOK</p>
                <h2>Iconic Portraits</h2>
                <span>Make every picture a statement.</span>

                <button
                  className="create-button"
                  onClick={() => openTemplate(templates[0])}
                >
                  Try this style <ChevronRight size={17} />
                </button>
              </div>
            </div>
          </section>

          <section className="categories-section">
            <div className="section-heading">
              <h2>Explore styles</h2>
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
                  {category}
                </button>
              ))}
            </div>
          </section>

          <section className="templates-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">MADE FOR YOUR MOMENT</p>
                <h2>Popular creations</h2>
              </div>

              <button
                className="text-button"
                onClick={() => setActiveTab('Explore')}
              >
                Explore <ChevronRight size={16} />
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
              <h3>More vibes. More possibilities.</h3>
              <p>Discover styles made to stand out.</p>
            </div>

            <ChevronRight size={20} />
          </section>

        </main>

      ) : activeTab === 'Explore' ? (

        <main className="main-content explore-content">

          <section className="explore-heading">
            <p className="eyebrow">FIND YOUR NEXT LOOK</p>
            <h1>Explore <span>styles.</span></h1>
            <p className="welcome-text">
              Discover your next favorite photo.
            </p>
          </section>

          <div className="explore-search">
            <Search size={19} />
            <input
              type="text"
              placeholder="Search styles..."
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
                {category}
              </button>
            ))}
          </div>

          <div className="explore-results-heading">
            <h2>
              {activeCategory === 'For You' ? 'All styles' : activeCategory}
            </h2>
            <span>{filteredTemplates.length} styles</span>
          </div>

          <div className="template-grid explore-grid">
            {filteredTemplates.map(renderTemplateCard)}
          </div>

          {filteredTemplates.length === 0 && (
            <div className="empty-search">
              <Search size={30} />
              <h3>No styles found</h3>
              <p>Try another search or category.</p>
            </div>
          )}

        </main>

      ) : activeTab === 'Creations' ? (

        <main className="main-content explore-content">

          <section className="explore-heading">
            <p className="eyebrow">YOUR PERSONAL GALLERY</p>
            <h1>My <span>creations.</span></h1>
            <p className="welcome-text">
              All your creative moments in one place.
            </p>
          </section>

          <div className="explore-results-heading">
            <h2>Your gallery</h2>
            <span>
              {creations.length} {creations.length === 1 ? 'creation' : 'creations'}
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

              <h1>No creations yet</h1>
              <p>Your photos will appear here after you create them.</p>

              <button
                className="create-button"
                onClick={() => setActiveTab('Explore')}
              >
                <Sparkles size={17} /> Explore styles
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
            <ArrowLeft size={18} /> Back to Explore
          </button>

          <div className="details-image">
            <img
              src={selectedTemplate.image}
              alt={selectedTemplate.title}
            />
            <span className="template-tag">{selectedTemplate.tag}</span>
          </div>

          <div className="details-info">
            <p className="eyebrow">
              {selectedTemplate.category.toUpperCase()}
            </p>

            <h1>{selectedTemplate.title}</h1>

            <p className="details-description">
              {selectedTemplate.description}
            </p>

            <div className="details-price">
              <div>
                <strong>1 photo</strong>
                <span>One AI-generated image</span>
              </div>
              <strong>1 credit</strong>
            </div>

            <button
              className="create-button details-create"
              onClick={() => setActiveTab('Upload Photo')}
            >
              <Sparkles size={17} /> Create Photo
            </button>

            <p className="details-note">
              For best results, upload a clear photo of your face.
            </p>
          </div>

        </main>

      ) : activeTab === 'Upload Photo' && selectedTemplate ? (

        <main className="main-content upload-content">

          <button
            className="details-back"
            onClick={() => setActiveTab('Details')}
          >
            <ArrowLeft size={18} /> Back to Template
          </button>

          <section className="upload-heading">
            <p className="eyebrow">LET'S CREATE SOMETHING</p>
            <h1>Upload your <span>photo.</span></h1>
            <p className="welcome-text">
              Choose a clear photo of yourself to get the best result.
            </p>
          </section>

          <div className="upload-template">
            <img
              src={selectedTemplate.image}
              alt={selectedTemplate.title}
            />

            <div>
              <span>YOUR SELECTED STYLE</span>
              <strong>{selectedTemplate.title}</strong>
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
                <Check size={15} /> Photo selected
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

              <strong>Choose your photo</strong>
              <span>Tap to select an image from your device</span>

              <div className="upload-select-button">
                <Upload size={16} /> Select photo
              </div>

              <small>JPG, PNG or WEBP · Maximum 15 MB</small>
            </button>
          )}

          <div className="upload-tips">
            <h3><Camera size={17} /> Tips for the best result</h3>
            <ul>
              <li>Use a clear, well-lit photo.</li>
              <li>Make sure your face is visible.</li>
              <li>Choose a photo without heavy filters.</li>
            </ul>
          </div>

          <button
            className="create-button upload-continue"
            disabled={!uploadedPhoto}
            onClick={() => setActiveTab('Generating')}
          >
            Continue <ChevronRight size={18} />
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

          <p className="eyebrow">YOUR NEW LOOK IS ON ITS WAY</p>

          <h1>Creating your <span>vibe.</span></h1>

          <p className="generating-description">
            Our AI is transforming your photo into something special.
          </p>

          <div className="generating-status">
            <Sparkles size={17} />
            <span>Preparing your creative result</span>
          </div>

          <p className="details-note">
            Demo mode — no AI generation is running yet.
          </p>

          <button
            className="create-button"
            onClick={saveDemoCreation}
          >
            View demo result <ChevronRight size={18} />
          </button>

          <button
            className="details-back generating-back"
            onClick={() => setActiveTab('Upload Photo')}
          >
            <ArrowLeft size={17} /> Back to Upload
          </button>

        </main>

      ) : activeTab === 'Result' && selectedTemplate ? (

        <main className="main-content details-content">

          <button
            className="details-back"
            onClick={() => setActiveTab('Explore')}
          >
            <ArrowLeft size={18} /> Back to Explore
          </button>

          <div className="details-image">
            <img
              src={selectedTemplate.image}
              alt="Demo result"
            />
            <span className="template-tag">DEMO PREVIEW</span>
          </div>

          <div className="details-info">
            <p className="eyebrow">YOUR CREATION</p>

            <h1>Looking amazing.</h1>

            <p className="details-description">
              This is a sample preview of the selected style.
              Your real AI-generated photo will appear here once
              we connect the generation service.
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
                <Download size={18} /> Open image
              </a>

              <button
                className="create-button details-create"
                onClick={shareResult}
                style={{
                  background: '#302342',
                  color: '#d8c8ff'
                }}
              >
                <Share2 size={18} /> Share
              </button>

              <button
                className="create-button details-create"
                onClick={startAgain}
              >
                <RefreshCw size={17} /> Create Again
              </button>

              <button
                className="create-button details-create"
                onClick={() => setActiveTab('Creations')}
                style={{
                  background: '#302342',
                  color: '#d8c8ff'
                }}
              >
                <Images size={18} /> My Creations
              </button>
            </div>

            <p className="details-note">
              Demo image only — your uploaded photo has not been processed.
            </p>
          </div>

        </main>

      ) : (

        <main className="main-content placeholder-screen">
          <Sparkles size={35} />
          <h1>{activeTab}</h1>
          <p>This section is coming soon.</p>

          <button
            className="create-button"
            onClick={() => setActiveTab('Home')}
          >
            <ArrowLeft size={17} /> Back to Home
          </button>
        </main>

      )}

      <nav className="bottom-nav">
        {[
          { name: 'Home', icon: Home },
          { name: 'Explore', icon: Compass },
          { name: 'Creations', icon: Images },
          { name: 'Profile', icon: User }
        ].map(({ name, icon: Icon }) => (
          <button
            key={name}
            className={`nav-item ${activeTab === name ? 'selected' : ''}`}
            onClick={() => setActiveTab(name)}
          >
            <Icon size={21} />
            <span>{name}</span>
          </button>
        ))}
      </nav>

    </div>
  );
}

export default App;
