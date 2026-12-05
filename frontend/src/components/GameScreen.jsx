import { useState, useEffect, useRef } from 'react';
import './GameScreen.css';
import { useTranslation } from '../i18n.jsx';
import { buildPlayOrder } from '../utils/playOrder';
import { trimBounds } from '../utils/trimSilence';
import { ORACLE_SELECT_SECONDS, oracleOptionValues, oracleResponseSequence } from '../data/oracleResponses';
import { getAudioCatalog } from '../data/audioCatalog';
import { assetUrl } from '../utils/assetUrl';
import charactersData from '../data/characters.json';
import { weightedRandomPick } from '../utils/weightedRandom';
import { pickTargetFragmentSequence, playerNumberFragmentId, MAX_PLAYER_NUMBER_FRAGMENTS } from '../data/targetFragments';
import { pickRipple, rippleSequence } from '../data/rippleEvents';
import { blobFragmentSequence } from '../data/blobFragments';
import { fetchAudioResponse } from '../utils/audioCache';
import { unlockAudioContext, getAudioContext } from '../utils/audioContext';

// Chance a random noise plays before/after any given step in the night phase
const NOISE_CHANCE = 0.3;

// Zerb shares Groob's single wake-up (one recording, one night step)
const baseCharacterId = (id) => (id === 'zerb' ? 'groob_alien' : id.replace(/_\d+$/, ''));

// Roles whose narration branches (Rascal/Alien/Exposer/Mortician) or target
// (Psychic) are picked at runtime rather than recorded as one fixed clip,
// keyed by the same group id used in the play order (utils/playOrder.js)
const narrationConfigByGroupId = {};
charactersData.characters.forEach((char) => {
  if (!char.narrationVariants && !char.targetType) return;
  narrationConfigByGroupId[baseCharacterId(char.id)] = {
    narrationVariants: char.narrationVariants || null,
    narrationFallbackVariantId: char.narrationFallbackVariantId || null,
    targetType: char.targetType || null,
  };
});

// A variant with requiresAnyOf can only happen if at least
// `requiresAtLeast` (default 1) of those roles are in the game
const variantEligible = (variant, selectedIds) => {
  if (!variant.requiresAnyOf) return true;
  const present = variant.requiresAnyOf.filter(id => selectedIds.includes(id)).length;
  return present >= (variant.requiresAtLeast || 1);
};

// Weighted pick that honours requirements. A rolled variant whose
// requirements aren't met is replaced by another eligible one from its
// `group` (e.g. Oracle: a team that isn't in the game -> a team that is),
// otherwise by the role's fallback variant (Oracle: the Number question).
function pickEligibleVariant(narrationConfig, selectedIds) {
  const variants = narrationConfig.narrationVariants;
  const rolled = weightedRandomPick(variants);
  if (variantEligible(rolled, selectedIds)) return rolled;
  if (rolled.group) {
    const sameGroup = variants.filter(v => v.group === rolled.group && variantEligible(v, selectedIds));
    if (sameGroup.length > 0) return weightedRandomPick(sameGroup);
  }
  const fallback = variants.find(v => v.id === narrationConfig.narrationFallbackVariantId);
  return fallback || rolled;
}

// Picks `count` distinct player numbers from 1..maxN, for ripples that
// call out specific seats (e.g. "Spiller 3 og 7, ...")
function pickDistinctPlayerNumbers(maxN, count) {
  const pool = Array.from({ length: maxN }, (_, i) => i + 1);
  const picked = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    const idx = Math.floor(Math.random() * pool.length);
    picked.push(pool.splice(idx, 1)[0]);
  }
  return picked;
}

export default function GameScreen({ config, onGameEnd }) {
  const { t, language } = useTranslation();

  const characterName = (entry) =>
    language === 'no' ? entry.characterName : (entry.characterNameEnglish || entry.characterName);
  const [playOrder, setPlayOrder] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [paused, setPaused] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [musicTracks, setMusicTracks] = useState([]);
  const [musicEnabled, setMusicEnabled] = useState(true);
  const [musicVolume, setMusicVolume] = useState(0.4);
  const [narrationVolume, setNarrationVolume] = useState(1);
  const [oracleGuaranteedRipple, setOracleGuaranteedRipple] = useState(false);
  const [oracleVariantId, setOracleVariantId] = useState(null);
  const [oracleChoice, setOracleChoice] = useState(null);
  const [oracleSelecting, setOracleSelecting] = useState(false);

  // Game phases: 'start', 'night', 'night_end', 'discussion_instructions', 'discussion', 'discussion_end', 'complete'
  const [gamePhase, setGamePhase] = useState('start');

  const audioRef = useRef(new Audio());
  const backgroundMusicRef = useRef(new Audio());
  const timerIntervalRef = useRef(null);
  const wakeLockRef = useRef(null);
  const wakeLockWantedRef = useRef(true);
  const cancelledRef = useRef(false);
  const hasStartedRef = useRef(false);
  const pendingAudioResolveRef = useRef(null);
  const pendingCountdownResolveRef = useRef(null);
  const musicPlaylistRef = useRef([]);
  const musicIndexRef = useRef(0);
  const musicEnabledRef = useRef(true);
  const musicVolumeRef = useRef(0.4);
  const narrationVolumeRef = useRef(1);
  const lastNoiseIdRef = useRef(null);
  const audioCatalogRef = useRef([]);
  const preloadQueueRef = useRef([]);
  const variantChoiceRef = useRef({});
  const oracleGuaranteedRippleRef = useRef(false);
  const oracleChoiceRef = useRef(null);
  // Effects of the Oracle's answer on the rest of the night: the team she
  // joined (wakes with that team's first step) and a forced Alien power
  const oracleTeamRef = useRef(null);
  const forcedAlienVariantRef = useRef(null);
  const narrationGainRef = useRef(null);
  const musicGainRef = useRef(null);
  const musicDuckedRef = useRef(false);
  const pausedRef = useRef(false);
  const duckTimerRef = useRef(null);
  const audioBufferCacheRef = useRef(new Map());
  const currentBufferSourceRef = useRef(null);

  // Fetch play order on mount
  useEffect(() => {
    // React.StrictMode mounts, unmounts, then remounts once in dev to catch
    // missing cleanup; the synthetic unmount's cleanup below sets this true,
    // so it must be reset here or the real run looks cancelled forever.
    cancelledRef.current = false;
    wakeLockWantedRef.current = true;
    const narrationEl = audioRef.current;
    const musicEl = backgroundMusicRef.current;
    fetchPlayOrder();
    requestWakeLock();
    // Browsers drop the lock whenever the tab is hidden (switching apps,
    // locking the phone), and Safari/Firefox may refuse a request that isn't
    // tied to a tap - so ask again when the tab comes back and on the first
    // touch/click.
    const reacquireWakeLock = () => {
      if (document.visibilityState === 'visible') requestWakeLock();
    };
    document.addEventListener('visibilitychange', reacquireWakeLock);
    document.addEventListener('pointerdown', reacquireWakeLock);
    return () => {
      document.removeEventListener('visibilitychange', reacquireWakeLock);
      document.removeEventListener('pointerdown', reacquireWakeLock);
      cancelledRef.current = true;
      clearTimeout(duckTimerRef.current);
      pausedRef.current = false;
      getAudioContext()?.resume().catch(() => {});
      releaseWakeLock();
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
      if (pendingCountdownResolveRef.current) {
        const resolve = pendingCountdownResolveRef.current;
        pendingCountdownResolveRef.current = null;
        resolve();
      }
      if (pendingAudioResolveRef.current) {
        const resolve = pendingAudioResolveRef.current;
        pendingAudioResolveRef.current = null;
        resolve();
      }
      // React may have already detached these refs (set to null) by the
      // time this cleanup runs, since ref detachment happens in the commit
      // phase before passive-effect cleanup fires
      // Use the elements captured at mount - the refs themselves are already
      // null here, which used to leave the music (and a fallback narration
      // clip) playing after leaving the game
      narrationEl?.pause();
      if (musicEl) {
        musicEl.onended = null;
        musicEl.pause();
      }
      if (currentBufferSourceRef.current) {
        try { currentBufferSourceRef.current.stop(); } catch { /* already stopped */ }
        currentBufferSourceRef.current = null;
      }
    };
  }, []);

  // Drives the whole game as one sequence: each audio clip plays to
  // completion before the next step starts, and random noises get a chance
  // to play before/after each night-phase step.
  useEffect(() => {
    if (loading || playOrder.length === 0 || hasStartedRef.current) return;
    hasStartedRef.current = true;
    runGameSequence();
  }, [loading, playOrder]);

  const fetchPlayOrder = async () => {
    try {
      setLoading(true);
      // Play order is computed locally (no backend needed); the audio
      // catalog still needs a fetch (live in dev, static manifest on a
      // GitHub Pages build with no backend) before the sequence can start.
      const order = buildPlayOrder(
        config.selectedCharacters,
        config.duration,
        config.complexCharacters
      );
      const catalog = await getAudioCatalog();
      setPlayOrder(order);
      setTimeRemaining(order[0]?.duration || config.duration);
      audioCatalogRef.current = catalog;
      preloadGameAudio(order, catalog);
    } catch (err) {
      setError(t('failedPlayOrder'));
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  // Kicks off background downloads for every clip this game could need, so
  // the browser already has them cached by the time playback reaches them.
  // Fire-and-forget: doesn't block the game from starting. Noise/music are
  // shared across voices; narration only needs the selected voice's clips.
  const preloadGameAudio = (order, catalog) => {
    const gamePhaseTypes = ['game_start', 'night_end', 'discussion_instruction', 'discussion_end'];
    const urls = new Set();

    catalog.forEach(a => {
      if (a.audioType === 'random_noise') {
        urls.add(a.url);
      } else if (gamePhaseTypes.includes(a.audioType) && a.voiceId === config.voiceId) {
        urls.add(a.url);
      } else if (a.audioType === 'fragment' && a.voiceId === config.voiceId) {
        // Which fragment gets picked is decided at runtime, so preload the
        // whole (small) fragment set rather than trying to predict it
        urls.add(a.url);
      }
    });

    order.forEach(entry => {
      const narrationConfig = narrationConfigByGroupId[entry.characterId];
      const clipIds = narrationConfig?.narrationVariants
        ? [entry.characterId, ...narrationConfig.narrationVariants.map(v => v.id)]
        : [entry.characterId];

      clipIds.forEach(clipId => {
        catalog.forEach(a => {
          if (a.characterId === clipId && (a.audioType === 'activation' || a.audioType === 'end') && a.voiceId === config.voiceId) {
            urls.add(a.url);
          }
        });
      });
    });

    // Decode into the shared buffer cache (what playback uses) instead of
    // warming <audio> elements: otherwise the first clip waits behind
    // dozens of parallel downloads and the game starts in silence. Clips
    // are fetched in the order they're needed, a few at a time.
    const ordered = [];
    const seen = new Set();
    const push = (url) => { if (url && !seen.has(url)) { seen.add(url); ordered.push(url); } };
    catalog.filter(a => a.audioType === 'game_start' && a.voiceId === config.voiceId).forEach(a => push(a.url));
    order.forEach(entry => {
      const clipIds = narrationConfigByGroupId[entry.characterId]?.narrationVariants
        ? [entry.characterId, ...narrationConfigByGroupId[entry.characterId].narrationVariants.map(v => v.id)]
        : [entry.characterId];
      catalog.forEach(a => {
        if (clipIds.includes(a.characterId) && (a.audioType === 'activation' || a.audioType === 'end') && a.voiceId === config.voiceId) push(a.url);
      });
    });
    urls.forEach(push);
    preloadQueueRef.current = ordered;
  };

  const runPreload = async () => {
    const ctx = getAudioContext();
    if (!ctx) return;
    const queue = [...preloadQueueRef.current];
    const worker = async () => {
      while (queue.length > 0 && !cancelledRef.current) {
        try { await loadAudioBuffer(ctx, queue.shift()); } catch { /* played later via fallback */ }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  };

  // Sets up the Web Audio graph so volume sliders actually work on iOS,
  // where writing to <audio>.volume directly is silently ignored. Music
  // still routes through its <audio> element (MediaElementSourceNode) since
  // it rarely changes src. Narration does NOT: iOS has a known WebKit bug
  // where repeatedly changing the src of an element already wrapped in
  // MediaElementSourceNode silently drops it from the Web Audio graph after
  // the first clip, so gain stops applying - and narration restarts a new
  // clip constantly. Narration instead plays via a fresh
  // AudioBufferSourceNode per clip (see playAudioToEnd), which sidesteps
  // that bug entirely; the narration gain just needs to reach the
  // destination, no element to wrap.
  const ensureAudioGraph = () => {
    if (narrationGainRef.current) return;
    const ctx = unlockAudioContext();
    if (!ctx) return;
    try {
      const narrationGain = ctx.createGain();
      narrationGain.gain.value = narrationVolumeRef.current;
      narrationGain.connect(ctx.destination);

      const musicSource = ctx.createMediaElementSource(backgroundMusicRef.current);
      const musicGain = ctx.createGain();
      musicGain.gain.value = musicVolumeRef.current;
      musicSource.connect(musicGain).connect(ctx.destination);

      narrationGainRef.current = narrationGain;
      musicGainRef.current = musicGain;
    } catch (err) {
      console.warn('Could not set up Web Audio volume control:', err);
    }
  };

  // Fetches + decodes a clip once and caches the AudioBuffer, since ripple
  // fragments, random noise, and player-number clips get replayed often
  const loadAudioBuffer = async (ctx, url) => {
    const cache = audioBufferCacheRef.current;
    const fullUrl = assetUrl(url);
    if (cache.has(fullUrl)) return cache.get(fullUrl);
    const version = audioCatalogRef.current.find(a => a.url === url)?.uploadedAt;
    const response = await fetchAudioResponse(url, version);
    const arrayBuffer = await response.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    cache.set(fullUrl, audioBuffer);
    return audioBuffer;
  };

  // Background music dips while a narration clip plays. The release is
  // delayed a moment so back-to-back clips don't make the music pump.
  const MUSIC_DUCK_FACTOR = 0.35;
  const applyMusicLevel = () => {
    const level = musicVolumeRef.current * (musicDuckedRef.current ? MUSIC_DUCK_FACTOR : 1);
    const ctx = getAudioContext();
    if (musicGainRef.current && ctx) {
      musicGainRef.current.gain.setTargetAtTime(level, ctx.currentTime, 0.2);
    } else if (backgroundMusicRef.current) {
      backgroundMusicRef.current.volume = level;
    }
  };
  const duckMusic = (on) => {
    clearTimeout(duckTimerRef.current);
    if (on) {
      musicDuckedRef.current = true;
      applyMusicLevel();
    } else {
      duckTimerRef.current = setTimeout(() => {
        musicDuckedRef.current = false;
        applyMusicLevel();
      }, 700);
    }
  };

  // Fallback narration playback via the plain <audio> element - used when
  // Web Audio isn't available, or a clip fails to fetch/decode. Volume
  // control is best-effort here (broken on iOS, fine everywhere else).
  const playViaAudioElement = (url) => {
    return new Promise((resolve) => {
      const audio = audioRef.current;
      audio.pause();
      audio.onended = null;
      audio.onerror = null;
      audio.volume = narrationVolumeRef.current;
      audio.src = assetUrl(url);

      let settled = false;
      let safetyTimeout;
      const finish = () => {
        if (settled) return;
        settled = true;
        audio.onended = null;
        audio.onerror = null;
        clearTimeout(safetyTimeout);
        duckMusic(false);
        if (pendingAudioResolveRef.current === finish) {
          pendingAudioResolveRef.current = null;
        }
        resolve();
      };

      duckMusic(true);
      pendingAudioResolveRef.current = finish;
      audio.onended = finish;
      audio.onerror = finish;
      // Safety net in case 'ended' never fires for some reason
      const armSafety = (ms) => {
        safetyTimeout = setTimeout(() => (pausedRef.current ? armSafety(1000) : finish()), ms);
      };
      armSafety(30000);

      audio.play().catch((err) => {
        console.warn('Could not autoplay audio:', err);
        finish();
      });
    });
  };

  // Plays a clip and resolves once it has actually finished playing (or
  // immediately if there's nothing to play / it can't play), so the game
  // never advances over the top of narration.
  // trim: skip the silent start/end of the file (for clips that are spliced
  // together with others, so there's no long gap between them)
  const playAudioToEnd = async (url, { trim = false } = {}) => {
    const ctx = getAudioContext();
    if (!ctx || !narrationGainRef.current) {
      return playViaAudioElement(url);
    }

    let buffer;
    try {
      buffer = await loadAudioBuffer(ctx, url);
    } catch (err) {
      console.warn('Could not decode audio, falling back to <audio> element:', err);
      return playViaAudioElement(url);
    }
    if (cancelledRef.current) return;

    return new Promise((resolve) => {
      if (currentBufferSourceRef.current) {
        try { currentBufferSourceRef.current.stop(); } catch { /* already stopped */ }
        currentBufferSourceRef.current = null;
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(narrationGainRef.current);

      let settled = false;
      let safetyTimeout;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimeout);
        duckMusic(false);
        if (currentBufferSourceRef.current === source) {
          currentBufferSourceRef.current = null;
        }
        if (pendingAudioResolveRef.current === finish) {
          pendingAudioResolveRef.current = null;
        }
        resolve();
      };

      duckMusic(true);
      pendingAudioResolveRef.current = finish;
      source.onended = finish;
      // Safety net in case 'ended' never fires for some reason
      const armSafety = (ms) => {
        safetyTimeout = setTimeout(() => (pausedRef.current ? armSafety(1000) : finish()), ms);
      };
      armSafety((buffer.duration + 5) * 1000);

      currentBufferSourceRef.current = source;
      if (trim) {
        const { start, duration } = trimBounds(buffer);
        source.start(0, start, duration);
      } else {
        source.start(0);
      }
    });
  };

  // Reads from the catalog fetched once in fetchPlayOrder, not a fresh
  // network round trip per clip
  const getAudioUrl = (predicate) => audioCatalogRef.current.find(predicate) || null;

  const playFragmentClip = async (fragmentId) => {
    const audioFile = getAudioUrl(
      a => a.characterId === fragmentId && a.audioType === 'fragment' && a.voiceId === config.voiceId
    );
    if (!audioFile) return;
    await playAudioToEnd(audioFile.url, { trim: true });
  };

  // For roles with narrationVariants (Rascal/Alien/Exposer/Mortician), picks
  // a weighted-random variant on 'activation' and remembers it for this play
  // order step so 'end' reuses the same one, if a variant-specific end clip
  // was ever recorded. targetType (fixed on the role, e.g. Psychic, or on
  // the picked variant) says which fragment - if any - to splice on after
  // activation plays.
  const resolveActivationClip = (characterId, audioType, stepIndex) => {
    const narrationConfig = narrationConfigByGroupId[characterId];
    if (!narrationConfig) return { clipId: characterId, targetType: null };

    if (narrationConfig.narrationVariants) {
      let variant = variantChoiceRef.current[stepIndex];
      if (!variant) {
        variant = (audioType === 'activation' && characterId === 'alien' && forcedAlienVariantRef.current
          && narrationConfig.narrationVariants.find(v => v.id === forcedAlienVariantRef.current))
          || pickEligibleVariant(narrationConfig, config.selectedCharacters);
        if (characterId === 'oracle' && audioType === 'activation') { setOracleVariantId(variant.id); setOracleChoice(null); setOracleSelecting(true); oracleChoiceRef.current = null; }
        variantChoiceRef.current[stepIndex] = variant;
      }
      return { clipId: variant.id, targetType: audioType === 'activation' ? (variant.targetType || null) : null, cardCount: variant.cardCount || 1 };
    }

    return { clipId: characterId, targetType: audioType === 'activation' ? narrationConfig.targetType : null };
  };

  // replacementId: a fragment to play instead of the role's own clip (the
  // target phrases are still spliced on after it)
  const playCharacterAudio = async (characterId, audioType, stepIndex, replacementId = null) => {
    const { clipId, targetType, cardCount } = resolveActivationClip(characterId, audioType, stepIndex);

    let audioFile = getAudioUrl(replacementId
      ? a => a.characterId === replacementId && a.audioType === 'fragment' && a.voiceId === config.voiceId
      : a => a.characterId === clipId && a.audioType === audioType && a.voiceId === config.voiceId
    );
    // Fall back to the base role's clip if this variant has no recording
    // for this audio type yet (e.g. no variant-specific "end" line - the
    // base role's end plays instead)
    if (!audioFile && clipId !== characterId) {
      audioFile = getAudioUrl(
        a => a.characterId === characterId && a.audioType === audioType && a.voiceId === config.voiceId
      );
    }
    if (!audioFile) return;
    // Activation clips that get a fragment spliced on play trimmed, so the
    // join has no dead air
    const splicedOn = audioType === 'activation' && (!!targetType || characterId === 'blob');
    await playAudioToEnd(audioFile.url, { trim: splicedOn });

    if (audioType !== 'activation' || !targetType) return;
    const maxPlayer = Math.max(0, config.selectedCharacters.length - 3);
    for (const fragmentId of pickTargetFragmentSequence(targetType, cardCount, maxPlayer)) {
      if (cancelledRef.current) return;
      await playFragmentClip(fragmentId);
    }
  };

  // Blob has no single fixed target line - who joins the blob depends on
  // player count (wiki: Blob), so it's composed from the base activation
  // clip + the fragments chosen by blobFragmentSequence (see
  // data/blobFragments.js).
  const playBlobSequence = async () => {
    await playCharacterAudio('blob', 'activation', 0);
    if (cancelledRef.current) return;

    const playerCount = Math.max(0, config.selectedCharacters.length - 3);
    for (const fragmentId of blobFragmentSequence(playerCount)) {
      if (cancelledRef.current) return;
      await playFragmentClip(fragmentId);
    }
  };

  const playGameAudio = async (audioType) => {
    const audioFile = getAudioUrl(a => a.audioType === audioType && a.voiceId === config.voiceId);
    if (!audioFile) return;
    await playAudioToEnd(audioFile.url);
  };

  // Background music plays independently of narration/noise (its own audio
  // element) and loops for the whole game. Multiple uploaded tracks are
  // shuffled once per game and chained into a playlist.
  const playCurrentMusicTrack = () => {
    const playlist = musicPlaylistRef.current;
    if (playlist.length === 0) return;
    const track = playlist[musicIndexRef.current % playlist.length];
    const audio = backgroundMusicRef.current;
    audio.src = assetUrl(track.url);
    audio.volume = musicGainRef.current ? 1 : musicVolumeRef.current;
    audio.loop = playlist.length === 1;
    audio.onended = playlist.length > 1
      ? () => {
          musicIndexRef.current += 1;
          playCurrentMusicTrack();
        }
      : null;
    if (musicEnabledRef.current) {
      audio.play().catch(err => console.warn('Could not autoplay background music:', err));
    }
  };

  const startBackgroundMusic = () => {
    const tracks = audioCatalogRef.current.filter(a => a.audioType === 'background_music');
    if (tracks.length === 0 || cancelledRef.current) return;
    setMusicTracks(tracks);
    musicPlaylistRef.current = [...tracks].sort(() => Math.random() - 0.5);
    musicIndexRef.current = 0;
    playCurrentMusicTrack();
  };

  // Pause freezes everything: the audio clock (so a clip resumes mid-word),
  // the music, the on-screen timer and the safety timeouts
  const togglePause = () => {
    const next = !pausedRef.current;
    pausedRef.current = next;
    setPaused(next);
    const ctx = getAudioContext();
    const music = backgroundMusicRef.current;
    const narration = audioRef.current;
    if (next) {
      ctx?.suspend().catch(() => {});
      music?.pause();
      narration?.pause();
    } else {
      ctx?.resume().catch(() => {});
      if (musicEnabledRef.current && music?.src) music.play().catch(() => {});
      if (narration?.src && !narration.ended) narration.play().catch(() => {});
    }
  };

  const toggleMusic = () => {
    setMusicEnabled(prev => {
      const next = !prev;
      musicEnabledRef.current = next;
      const audio = backgroundMusicRef.current;
      if (next) {
        if (audio.src) audio.play().catch(() => {});
      } else {
        audio.pause();
      }
      return next;
    });
  };

  const handleMusicVolumeChange = (e) => {
    const vol = parseFloat(e.target.value);
    setMusicVolume(vol);
    musicVolumeRef.current = vol;
    unlockAudioContext();
    applyMusicLevel();
  };

  const handleNarrationVolumeChange = (e) => {
    const vol = parseFloat(e.target.value);
    setNarrationVolume(vol);
    narrationVolumeRef.current = vol;
    unlockAudioContext();
    if (narrationGainRef.current) {
      narrationGainRef.current.gain.value = vol;
    } else {
      audioRef.current.volume = vol;
    }
  };

  const setOracleGuarantee = (value) => {
    setOracleGuaranteedRipple(value);
    oracleGuaranteedRippleRef.current = value;
  };

  // The Oracle answers on screen while the night timer runs. Picking an
  // answer never ends the step early (nobody should be able to tell from the
  // timing whether - or when - the Oracle chose); the step always runs the
  // full time. Only "guarantee a ripple" changes game state so far.
  const oracleMaxPlayer = () => Math.max(0, config.selectedCharacters.length - 3);

  const oracleOptions = (variantId) => oracleOptionValues(variantId, oracleMaxPlayer()).map(value => ({
    value,
    label: value === 'yes' ? t('yesLabel') : value === 'no' ? t('noLabel')
      : value === 'even' ? t('evenLabel') : value === 'odd' ? t('oddLabel') : value,
  }));

  // The Oracle step: ORACLE_SELECT_SECONDS to pick (always the full time,
  // whether or not they answer early), then the app answers out loud - at
  // random if nothing was picked - and the role's normal action time runs.
  const runOracleChoice = async (variantId, actionSeconds) => {
    await countdown(ORACLE_SELECT_SECONDS);
    if (cancelledRef.current) return;
    setOracleSelecting(false);

    const values = oracleOptionValues(variantId, oracleMaxPlayer());
    let choice = oracleChoiceRef.current;
    if (!values.includes(choice)) {
      choice = values[Math.floor(Math.random() * values.length)];
      chooseOracleOption(choice);
    }

    const clips = oracleResponseSequence(variantId, choice, oracleMaxPlayer());
    if (clips.includes('oracle_resp_werewolf_yes')) oracleTeamRef.current = 'werewolf';
    if (clips.includes('oracle_resp_alien_yes')) oracleTeamRef.current = 'alien';
    // "Force the aliens to swap cards": their power this round is passing
    // cards (to a random side)
    if (clips.includes('oracle_resp_alien_exchange_yes')) {
      forcedAlienVariantRef.current = Math.random() < 0.5 ? 'alien_pass_left' : 'alien_pass_right';
    }
    for (const clipId of clips) {
      if (cancelledRef.current) return;
      await playFragmentClip(clipId);
    }
    if (cancelledRef.current) return;

    setTimeRemaining(actionSeconds);
    await countdown(actionSeconds);
  };

  const chooseOracleOption = (value) => {
    oracleChoiceRef.current = value;
    setOracleChoice(value);
    if (oracleVariantId === 'oracle_ripple') setOracleGuarantee(value === 'yes');
  };

  // Ripples are never triggered by the narrator - the app rolls for one
  // itself, but only when the Alien team is in the game (wiki: Ripples).
  // It's ONE weighted pick across all ripple types plus "none" (20%), see
  // rippleEvents.js. The Oracle player answering "yes" to "guarantee a
  // ripple?" removes the "none" outcome. Returns the ripple that played
  // (or null), so the caller can apply its effect on the discussion timer.
  const TIME_LOOP_RIPPLE_IDS = ['ripple_time_loop', 'ripple_time_loop_one_awake'];
  const ALIEN_TEAM_IDS = ['alien_1', 'alien_2', 'groob_alien', 'zerb'];

  const maybePlayRipple = async () => {
    if (!config.selectedCharacters.some(id => ALIEN_TEAM_IDS.includes(id))) return null;

    const ripple = pickRipple(oracleGuaranteedRippleRef.current);
    if (!ripple) return null;

    await playFragmentClip('ripple_intro');
    if (cancelledRef.current) return ripple;
    await playFragmentClip(ripple.id);

    const sequence = rippleSequence(ripple);
    const playerCount = Math.max(0, config.selectedCharacters.length - 3);
    const maxN = Math.min(playerCount, MAX_PLAYER_NUMBER_FRAGMENTS);
    const numbers = pickDistinctPlayerNumbers(maxN, sequence.filter(s => s === 'player').length);
    for (const step of sequence) {
      if (cancelledRef.current) return ripple;
      if (step === 'player') {
        const n = numbers.shift();
        if (n !== undefined) await playFragmentClip(playerNumberFragmentId(n));
      } else {
        await playFragmentClip(step);
      }
    }
    // Give the targeted player(s) time to carry the action out, same length
    // as a role's night step
    if (ripple.action && !cancelledRef.current) {
      setGamePhase('ripple_action');
      await countdown(config.duration);
    }
    return ripple;
  };

  // Picks a noise other than whichever one just played, so the same clip
  // never plays twice in a row (when more than one noise is available)
  const maybePlayRandomNoise = async () => {
    if (Math.random() > NOISE_CHANCE) return;
    const noises = audioCatalogRef.current.filter(a => a.audioType === 'random_noise');
    if (noises.length === 0) return;
    const candidates = noises.length > 1
      ? noises.filter(n => n.characterId !== lastNoiseIdRef.current)
      : noises;
    const noise = candidates[Math.floor(Math.random() * candidates.length)];
    lastNoiseIdRef.current = noise.characterId;
    await playAudioToEnd(noise.url);
  };

  // Counts down `seconds`, updating the on-screen timer once per second
  const countdown = (seconds) => {
    return new Promise((resolve) => {
      setTimeRemaining(seconds);
      if (seconds <= 0) {
        resolve();
        return;
      }
      let remaining = seconds;
      pendingCountdownResolveRef.current = resolve;
      timerIntervalRef.current = setInterval(() => {
        if (pausedRef.current) return;
        remaining -= 1;
        setTimeRemaining(Math.max(0, remaining));
        if (remaining <= 0) {
          clearInterval(timerIntervalRef.current);
          timerIntervalRef.current = null;
          pendingCountdownResolveRef.current = null;
          resolve();
        }
      }, 1000);
    });
  };

  // Lets the discussion timer be cut short (e.g. "Go to voting" button) by
  // resolving whatever countdown promise is currently pending, same as if
  // it had reached zero naturally
  const skipCountdown = () => {
    if (!pendingCountdownResolveRef.current) return;
    const resolve = pendingCountdownResolveRef.current;
    pendingCountdownResolveRef.current = null;
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    setTimeRemaining(0);
    resolve();
  };

  // First night step of each team the Oracle can join - she wakes with it
  const ORACLE_TEAM_STEPS = {
    werewolf: ['varulv', 'alfa_ulv', 'mystisk_ulv', 'droemme_ulv'],
    alien: ['alien', 'groob_alien'],
  };
  const oracleTeamStepIndex = () => {
    const ids = ORACLE_TEAM_STEPS[oracleTeamRef.current];
    return ids ? playOrder.findIndex(e => ids.includes(e.characterId)) : -1;
  };

  // repeat: the night replayed by a time loop ripple. The Oracle sleeps
  // through it - she isn't activated (or woken with her team) a second time.
  const hasFragmentClip = (fragmentId) => audioCatalogRef.current.some(
    a => a.characterId === fragmentId && a.audioType === 'fragment' && a.voiceId === config.voiceId
  );
  // "Aliens and Oracle, wake up" etc.: a team-specific clip when recorded
  // (oracle_join_wake_alien), otherwise the generic Oracle join line
  const oracleJoinClip = (kind) => {
    const specific = `oracle_join_${kind}_${oracleTeamRef.current}`;
    return hasFragmentClip(specific) ? specific : `oracle_join_${kind}`;
  };

  const runNight = async (repeat = false) => {
    oracleTeamRef.current = null;
    forcedAlienVariantRef.current = null;
    setGamePhase('night');
    for (let i = 0; i < playOrder.length; i++) {
      if (cancelledRef.current) return;
      setCurrentIndex(i);
      const entry = playOrder[i];
      if (repeat && entry.characterId === 'oracle') continue;

      // Show the time they'll get once the wake-up clip is done, instead of 0
      setTimeRemaining(entry.characterId === 'oracle' ? ORACLE_SELECT_SECONDS : entry.duration);

      await maybePlayRandomNoise();
      if (cancelledRef.current) return;

      const oracleJoinsHere = i === oracleTeamStepIndex();
      const oracleWithAliens = oracleTeamRef.current === 'alien';
      // When the Oracle joined the aliens, "Aliens and Oracle, ..." clips
      // replace the aliens' own. Tonight's wake-up instruction is part of the
      // clip, so there's one per Alien variant
      let oracleWakeId = null;
      if (oracleJoinsHere && oracleWithAliens && entry.characterId === 'alien') {
        const { clipId } = resolveActivationClip('alien', 'activation', i);
        if (hasFragmentClip(`oracle_wake_${clipId}`)) oracleWakeId = `oracle_wake_${clipId}`;
        // resolveActivationClip just picked tonight's variant - reuse it below
      }

      if (entry.characterId === 'blob') {
        await playBlobSequence();
      } else if (oracleWakeId) {
        await playCharacterAudio(entry.characterId, 'activation', i, oracleWakeId);
      } else {
        await playCharacterAudio(entry.characterId, 'activation', i);
      }
      if (cancelledRef.current) return;

      if (oracleJoinsHere && !oracleWakeId) {
        await playFragmentClip(oracleJoinClip('wake'));
        if (cancelledRef.current) return;
      }

      if (entry.characterId === 'oracle' && variantChoiceRef.current[i]) {
        await runOracleChoice(variantChoiceRef.current[i].id, entry.duration);
      } else {
        await countdown(entry.duration);
      }
      if (cancelledRef.current) return;

      // Where the aliens close their eyes: their own step, or the Cow's when
      // she is in the game (they stay awake for her)
      const closesAliens = oracleWithAliens && (
        (entry.characterId === 'alien' && !entry.skipEndAudio) || entry.characterId === 'cow'
      );
      const aliensStayAwake = oracleWithAliens && entry.characterId === 'alien' && entry.skipEndAudio;

      if (closesAliens) {
        const replacement = entry.characterId === 'cow' && hasFragmentClip('oracle_cow_end_alien')
          ? 'oracle_cow_end_alien'
          : 'oracle_join_sleep_alien';
        if (hasFragmentClip(replacement)) {
          await playFragmentClip(replacement);
        } else {
          // Voice without the combined clips: both lines, so nobody is left awake
          await playFragmentClip('oracle_join_sleep');
          if (cancelledRef.current) return;
          await playCharacterAudio(entry.characterId, 'end', i);
        }
        if (cancelledRef.current) return;
      } else if (!aliensStayAwake) {
        if (oracleJoinsHere) {
          await playFragmentClip(oracleJoinClip('sleep'));
          if (cancelledRef.current) return;
        }
        if (!entry.skipEndAudio) {
          await playCharacterAudio(entry.characterId, 'end', i);
          if (cancelledRef.current) return;
        }
      }

      await maybePlayRandomNoise();
      if (cancelledRef.current) return;
    }

    setGamePhase('night_end');
    await playGameAudio('night_end');
  };

  const runGameSequence = async () => {
    ensureAudioGraph();

    // Get the opening clip decoded first (it plays immediately), then start
    // music and fetch the rest in the background
    setGamePhase('start');
    const startClip = getAudioUrl(a => a.audioType === 'game_start' && a.voiceId === config.voiceId);
    const ctx = getAudioContext();
    if (startClip && ctx) {
      try { await loadAudioBuffer(ctx, startClip.url); } catch { /* falls back in playAudioToEnd */ }
    }
    if (cancelledRef.current) return;
    startBackgroundMusic();
    runPreload();
    await playGameAudio('game_start');
    if (cancelledRef.current) return;

    await runNight();
    if (cancelledRef.current) return;

    // At most one ripple per game. A time loop replays the whole night, with
    // every role's random choices (variants, targets, Oracle question, ...)
    // rolled afresh, and no further ripple afterwards.
    const ripple = await maybePlayRipple();
    if (cancelledRef.current) return;
    if (ripple && TIME_LOOP_RIPPLE_IDS.includes(ripple.id)) {
      variantChoiceRef.current = {};
      setOracleVariantId(null);
      setOracleChoice(null);
      await runNight(true);
      if (cancelledRef.current) return;
    }

    // Discussion length: "1 Minute" ripple sets it to 60s, and the Alien
    // "Timer" variant halves it - whichever leaves less time wins.
    let discussionSeconds = config.discussionDuration || 120;
    if (Object.values(variantChoiceRef.current).some(v => v?.id === 'alien_timer')) {
      discussionSeconds = Math.floor(discussionSeconds / 2);
    }
    if (ripple?.id === 'ripple_one_minute') {
      discussionSeconds = Math.min(discussionSeconds, 60);
    }

    setGamePhase('discussion_instructions');
    await playGameAudio('discussion_instruction');
    if (cancelledRef.current) return;

    setGamePhase('discussion');
    await countdown(discussionSeconds);
    if (cancelledRef.current) return;

    setGamePhase('discussion_end');
    await playGameAudio('discussion_end');
    if (cancelledRef.current) return;

    setGamePhase('complete');
    setIsPlaying(false);
    endGame();
  };

  const requestWakeLock = async () => {
    if (wakeLockWantedRef.current === false) return;
    try {
      if ('wakeLock' in navigator && !(wakeLockRef.current && !wakeLockRef.current.released)) {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
        console.log('Wake Lock acquired');
      }
    } catch (err) {
      console.warn('Wake Lock not available:', err);
    }
  };

  const releaseWakeLock = async () => {
    wakeLockWantedRef.current = false;
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
        console.log('Wake Lock released');
      } catch (err) {
        console.warn('Error releasing wake lock:', err);
      }
    }
  };

  const endGame = () => {
    releaseWakeLock();
    audioRef.current?.pause();
    backgroundMusicRef.current?.pause();
    if (currentBufferSourceRef.current) {
      try { currentBufferSourceRef.current.stop(); } catch { /* already stopped */ }
      currentBufferSourceRef.current = null;
    }
  };

  // Unmounting (which onGameEnd triggers, by switching screens in App.jsx)
  // runs the mount effect's cleanup automatically - that already pauses all
  // audio, releases the wake lock, and unblocks the in-flight sequence via
  // cancelledRef, so this just needs the confirmation gate.
  const handleBackToHome = () => {
    if (confirm(t('confirmEndGame'))) {
      // Stop everything now, while the <audio> refs are still attached
      cancelledRef.current = true;
      endGame();
      onGameEnd();
    }
  };

  if (loading) {
    return <div className="game-screen loading">{t('initializingGame')}</div>;
  }

  if (error) {
    return <div className="game-screen error">{error}</div>;
  }

  if (playOrder.length === 0) {
    return <div className="game-screen error">{t('noCharactersSelected')}</div>;
  }

  const currentCharacter = playOrder[currentIndex];
  const gameProgress = gamePhase === 'night' ? ((currentIndex + 1) / playOrder.length) * 100 : 100;

  const renderPhaseContent = () => {
    switch (gamePhase) {
      case 'start':
        return (
          <div className="phase-display">
            <h2>{t('gameStarting')}</h2>
            <p>{t('preparingNightPhase')}</p>
            <div className="spinner"></div>
          </div>
        );

      case 'night':
        return (
          <>
            <div className="progress-container">
              <div className="progress-bar" style={{ width: `${gameProgress}%` }}></div>
            </div>
            <div className="game-content">
              <div className="character-display">
                {currentCharacter && (
                  <>
                    {currentCharacter.image && (
                      <div className="active-character-image">
                        <img
                          src={assetUrl(`karakterer/${currentCharacter.image}`)}
                          alt={characterName(currentCharacter)}
                          onError={(e) => {
                            e.target.src = assetUrl('karakterer/livvakt.webp');
                          }}
                        />
                      </div>
                    )}
                    <div className="timer-display">
                      <div className="timer-value">{timeRemaining}</div>
                      <div className="timer-label">{t('seconds')}</div>
                    </div>
                    <div className="character-name">
                      {characterName(currentCharacter)}
                    </div>
                    {currentCharacter.characterId === 'oracle' && oracleVariantId && (
                      <div className="oracle-ripple-prompt">
                        <p>{t(`oracleQ_${oracleVariantId}`)}</p>
                        {oracleSelecting && <div className="oracle-ripple-buttons">
                          {oracleOptions(oracleVariantId).map(opt => (
                            <button
                              key={opt.value}
                              type="button"
                              className={`oracle-ripple-button ${oracleChoice === opt.value ? 'active' : ''}`}
                              onClick={() => chooseOracleOption(opt.value)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        );

      case 'ripple_action':
        return (
          <div className="phase-display">
            <h2>{t('rippleActionTitle')}</h2>
            <div className="timer-display">
              <div className="timer-value">{timeRemaining}</div>
              <div className="timer-label">{t('seconds')}</div>
            </div>
          </div>
        );

      case 'night_end':
        return (
          <div className="phase-display">
            <h2>{t('nightPhaseEnded')}</h2>
            <p>{t('preparingDiscussion')}</p>
            <div className="spinner"></div>
          </div>
        );

      case 'discussion_instructions':
        return (
          <div className="phase-display">
            <h2>{t('discussionInstructions')}</h2>
            <p>{t('listenCarefully')}</p>
            <div className="spinner"></div>
          </div>
        );

      case 'discussion':
        return (
          <div className="discussion-phase">
            <h2>{t('discussionPhase')}</h2>
            <div className="discussion-timer">
              <div className="timer-display">
                <div className="timer-value">{timeRemaining}</div>
                <div className="timer-label">{t('seconds')}</div>
              </div>
            </div>
            <p>{t('discussAndVote')}</p>
            <button className="skip-to-voting-button" onClick={skipCountdown}>
              {t('goToVoting')}
            </button>
          </div>
        );

      case 'discussion_end':
        return (
          <div className="phase-display">
            <h2>{t('discussionEnded')}</h2>
            <p>{t('finalizingGame')}</p>
            <div className="spinner"></div>
          </div>
        );

      case 'complete':
        return (
          <div className="game-complete">
            <div className="completion-message">
              <h2>{t('gameComplete')}</h2>
              <p>{t('tallyVotes')}</p>
              <button className="back-button" onClick={onGameEnd}>
                {t('backToHome')}
              </button>
            </div>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="game-screen">
      {renderPhaseContent()}

      {paused && gamePhase !== 'complete' && (
        <div className="pause-banner">⏸ {t('gamePaused')}</div>
      )}

      {gamePhase !== 'complete' && (
        <button
          className="back-to-home-button"
          onClick={handleBackToHome}
          title={t('backToHome')}
        >
          {t('backToHome')}
        </button>
      )}

      {gamePhase !== 'complete' && (
        <div className="playback-controls">
          <button
            className={`pause-button ${paused ? 'paused' : ''}`}
            onClick={togglePause}
            title={paused ? t('resumeGame') : t('pauseGame')}
          >
            {paused ? `▶ ${t('resumeGame')}` : `⏸ ${t('pauseGame')}`}
          </button>
          <div className="volume-control">
            <span className="volume-icon" title={t('narrationVolume')}>🗣️</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={narrationVolume}
              onChange={handleNarrationVolumeChange}
              className="volume-slider"
              title={t('narrationVolume')}
            />
          </div>

          {musicTracks.length > 0 && (
            <div className="volume-control">
              <button
                className={`music-toggle ${musicEnabled ? 'on' : 'off'}`}
                onClick={toggleMusic}
                title={musicEnabled ? t('musicPause') : t('musicPlay')}
              >
                {musicEnabled ? '🔊' : '🔇'}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={musicVolume}
                onChange={handleMusicVolumeChange}
                className="volume-slider"
                title={t('musicVolume')}
              />
            </div>
          )}
        </div>
      )}

      <audio ref={audioRef} crossOrigin="anonymous" />
      <audio ref={backgroundMusicRef} crossOrigin="anonymous" />
    </div>
  );
}
