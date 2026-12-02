import { useState, lazy, Suspense } from 'react';
import './App.css';
import HomeScreen from './components/HomeScreen';
import GameScreen from './components/GameScreen';
const VoiceStudio = lazy(() => import('./components/VoiceStudio'));
import { useTranslation } from './i18n.jsx';
import { assetUrl } from './utils/assetUrl';

// Recording/uploading needs the local backend, so the admin panel only
// exists in dev builds - this keeps it (and its whole dependency chain)
// out of the static production bundle entirely, not just hidden from view.
const AdminPanel = import.meta.env.DEV ? lazy(() => import('./components/AdminPanel')) : null;

function App() {
  const [currentScreen, setCurrentScreen] = useState('home');
  const [gameConfig, setGameConfig] = useState(null);
  // Lifted out of HomeScreen so the role selection survives the screen
  // unmounting/remounting when a game ends and the app returns home.
  const [selectedCharacters, setSelectedCharacters] = useState([]);
  const [complexCharacters, setComplexCharacters] = useState([]);
  const [selectedGames, setSelectedGames] = useState(['werewolf']);
  const [menuOpen, setMenuOpen] = useState(false);
  const { language, changeLanguage, t } = useTranslation();

  const handleStartGame = (selectedCharacters, duration, complexCharacters, discussionDuration, voiceId) => {
    setGameConfig({
      selectedCharacters,
      duration,
      complexCharacters,
      discussionDuration,
      voiceId
    });
    setCurrentScreen('game');
  };

  const handleBackToHome = () => {
    setCurrentScreen('home');
    setGameConfig(null);
  };

  const toggleScreen = (screen) => {
    setMenuOpen(false);
    setCurrentScreen(currentScreen === screen ? 'home' : screen);
  };

  const controls = (
    <>
      <div className="language-switcher">
        <button
          className={`flag-button ${language === 'no' ? 'active' : ''}`}
          onClick={() => changeLanguage('no')}
          title="Norsk"
        >
          🇳🇴
        </button>
        <button
          className={`flag-button ${language === 'en' ? 'active' : ''}`}
          onClick={() => changeLanguage('en')}
          title="English"
        >
          🇬🇧
        </button>
      </div>
      <button
        className="admin-toggle"
        onClick={() => toggleScreen('voices')}
        title={language === 'no' ? 'Spill inn din egen stemme' : 'Record your own voice'}
      >
        🎙️
      </button>
      {AdminPanel && (
        <button
          className="admin-toggle"
          onClick={() => toggleScreen('admin')}
          title="Admin"
        >
          {t('adminButton')}
        </button>
      )}
    </>
  );

  return (
    <div className="app">
      <div className="app-header">
        <div className="app-title">
          <img src={assetUrl('logo-alfa.png')} alt="" className="app-logo" />
          <h1>{t('appTitle')}</h1>
        </div>
        <div className="header-controls">{controls}</div>
        <button
          type="button"
          className="menu-toggle"
          onClick={() => setMenuOpen(o => !o)}
          aria-label={t('menuLabel')}
          aria-expanded={menuOpen}
        >
          ⚙️
        </button>
      </div>

      {menuOpen && currentScreen !== 'home' && (
        <div className="mobile-menu-dropdown">{controls}</div>
      )}

      <div className="app-content">
        {currentScreen === 'home' && (
          <HomeScreen
            onStartGame={handleStartGame}
            selectedCharacters={selectedCharacters}
            onSelectedCharactersChange={setSelectedCharacters}
            complexCharacters={complexCharacters}
            onComplexCharactersChange={setComplexCharacters}
            selectedGames={selectedGames}
            onSelectedGamesChange={setSelectedGames}
            menuOpen={menuOpen}
            onMenuClose={() => setMenuOpen(false)}
            menuExtras={controls}
          />
        )}
        {currentScreen === 'game' && gameConfig && (
          <GameScreen
            config={gameConfig}
            onGameEnd={handleBackToHome}
          />
        )}
        {currentScreen === 'voices' && (
          <Suspense fallback={null}>
            <VoiceStudio onClose={() => setCurrentScreen('home')} />
          </Suspense>
        )}
        {currentScreen === 'admin' && AdminPanel && (
          <Suspense fallback={null}>
            <AdminPanel onClose={() => setCurrentScreen('home')} />
          </Suspense>
        )}
      </div>
    </div>
  );
}

export default App;
