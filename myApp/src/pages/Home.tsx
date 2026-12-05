import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IonButton,
  IonButtons,
  IonChip,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonPage,
  IonPopover,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import {
  appsOutline,
  baseballOutline,
  checkmarkOutline,
  closeOutline,
  menuOutline,
  micOffOutline,
  micOutline,
  refreshOutline,
} from 'ionicons/icons';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { detectBraveBrowser, detectSupportedBrowser } from '../lib/browserSupport';
import { matchPitches } from '../lib/pitchMatcher';
import type { MatchMethod } from '../lib/pitchMatcher';
import { matchCategories } from '../lib/categoryMatcher';
import { CATEGORY_LABELS, CATEGORY_PITCHES, PITCH_CATEGORIES } from '../lib/pitchCategories';
import type { PitchCategory } from '../lib/pitchCategories';
import './Home.css';
import PitchDisplay from '../components/PitchDisplay';
import pitchVideos from '../static/importantWords/balltypes/pitchVideos.json';

type GameMode = 'specific' | 'general';

interface ScoredGuess {
  /** What the guess counts as: a pitch name or a category name. */
  answer: string;
  matchedWord: string;
  method: MatchMethod;
  isCorrect: boolean;
  startIndex: number;
  endIndex: number;
}

interface Guess extends ScoredGuess {
  id: number;
}

export interface PitchToGuess {
  /** Bumped every round so the <video> remounts paused at 0s, even if the clip repeats. */
  id: number;
  pitchType: string;
  videoUrl: string | null;
  /** Set in general mode: the category the player is trying to guess. */
  targetCategory: PitchCategory | null;
}

interface RoundResult {
  isCorrect: boolean;
  answer: string;
  correctAnswer: string;
  /** The clip that was shown — useful feedback in general mode. */
  pitchType: string;
}

/** pitchVideos.json: pitch name -> { videos: string[] }. */
type VideoCatalog = Record<string, { videos: string[] }>;

const videoCatalog = pitchVideos as VideoCatalog;
// The JSON is the single source of truth for which pitches exist (and their clips).
const allPitchTypes = Object.keys(videoCatalog);
// Categories are only playable when at least one of their pitches has a clip.
const playableCategories = PITCH_CATEGORIES.filter(category =>
  CATEGORY_PITCHES[category].some(pitch => (videoCatalog[pitch]?.videos?.length ?? 0) > 0),
);

/** How long to keep the result on screen after the reveal clip finishes. */
const ADVANCE_DELAY_MS = 900;
/** Fallback pause before advancing when the clip can't play (blocked autoplay, load error). */
const REVEAL_FALLBACK_MS = 1500;
/**
 * How long a single guess attempt may listen. The mic is only on while the
 * player is actively guessing, so idle listening can't hit Chrome's silence
 * timeout and quietly stop the session.
 */
const GUESS_WINDOW_MS = 12000;

const METHOD_LABELS: Record<MatchMethod, string> = {
  exact: 'exact match',
  'sound-alike': 'heard as a look-alike word',
  fuzzy: 'close enough (forgave typos)',
};

const ERROR_MESSAGES: Record<string, string> = {
  'not-allowed': 'Microphone access was denied. Allow it in your browser settings and try again.',
  'service-not-allowed':
    'Speech recognition was blocked. Open the app in Google Chrome or Microsoft Edge, then try again.',
  network:
    "Couldn't reach the browser's speech service. Use Google Chrome or Microsoft Edge — other Chromium-based browsers don't include a working speech service. If you're already in Chrome or Edge, check your internet connection and try again.",
  'audio-capture': 'No microphone was found. Connect a microphone and try again.',
  'language-not-supported': 'This browser does not support English speech recognition.',
  'bad-grammar': 'The speech service rejected the recognition settings. Try reloading the page.',
  'no-speech': 'Did not hear any speech — try again.',
  unsupported: "Speech recognition isn't available in this browser. Use Google Chrome or Microsoft Edge.",
};

const DEFAULT_PITCH: PitchToGuess = {
  id: 0,
  pitchType: 'default',
  videoUrl: null,
  targetCategory: null,
};

const Home: React.FC = () => {
  const { isSupported, isListening, interimTranscript, finalTranscript, error, start, stop, clear } =
    useSpeechRecognition('en-US');

  // The Web Speech API exists in several Chromium browsers, but only Chrome and
  // Edge provide a working recognition service.
  const supportedBrowser = detectSupportedBrowser();
  // Brave masks its user agent, so ask it directly. Until the probe resolves we
  // treat the browser as supported, which matches the previous behavior.
  const [isBrave, setIsBrave] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void detectBraveBrowser().then(detected => {
      if (!cancelled && detected) setIsBrave(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const isChromeOrEdge = supportedBrowser !== 'unsupported' && !isBrave;
  const canUseSpeech = isChromeOrEdge && isSupported;

  const [gameMode, setGameMode] = useState<GameMode>('specific');
  const [menuEvent, setMenuEvent] = useState<Event | null>(null);
  const [correctPitch, setCorrectPitch] = useState<PitchToGuess>(DEFAULT_PITCH);
  const [guesses, setGuesses] = useState<Guess[]>([]);
  const [roundResult, setRoundResult] = useState<RoundResult | null>(null);
  const [isRevealing, setIsRevealing] = useState(false);
  // Set when a guess attempt ended without hearing a usable pitch name.
  const [heardNothing, setHeardNothing] = useState(false);

  // How much of finalTranscript we've already scanned, so we never score the
  // same words twice.
  const matchedUpToRef = useRef(0);
  // Once a round has been guessed we stop scoring until the next pitch loads.
  const roundLockedRef = useRef(false);
  const roundIdRef = useRef(0);
  const advanceTimerRef = useRef<number | null>(null);
  // Bounds how long a single guess attempt keeps the microphone on.
  const guessTimerRef = useRef<number | null>(null);
  // Lets the scoring effect read the current pitch without re-running on pitch change.
  const correctPitchRef = useRef(correctPitch);
  // Lets startRound read the latest mode without becoming a stale callback.
  const gameModeRef = useRef<GameMode>('specific');
  // Deals the opening pitch once (React StrictMode runs mount effects twice).
  const initialRoundDealtRef = useRef(false);

  useEffect(() => {
    correctPitchRef.current = correctPitch;
  }, [correctPitch]);

  useEffect(() => {
    gameModeRef.current = gameMode;
  }, [gameMode]);

  const cancelAdvance = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  const cancelGuessTimer = useCallback(() => {
    if (guessTimerRef.current !== null) {
      window.clearTimeout(guessTimerRef.current);
      guessTimerRef.current = null;
    }
  }, []);

  // Turn the microphone off. Listening only happens while a guess is being
  // made, so every path that ends an attempt goes through here.
  const stopGuess = useCallback(() => {
    cancelGuessTimer();
    stop();
  }, [cancelGuessTimer, stop]);

  // Pick a fresh pitch + clip and hold it paused until the player guesses.
  const startRound = useCallback(() => {
    cancelAdvance();
    let pitchType: string;
    let targetCategory: PitchCategory | null = null;

    if (gameModeRef.current === 'general' && playableCategories.length > 0) {
      targetCategory = playableCategories[Math.floor(Math.random() * playableCategories.length)];
      const candidates = CATEGORY_PITCHES[targetCategory].filter(
        pitch => (videoCatalog[pitch]?.videos?.length ?? 0) > 0,
      );
      pitchType = candidates[Math.floor(Math.random() * candidates.length)];
    } else {
      pitchType = allPitchTypes[Math.floor(Math.random() * allPitchTypes.length)];
    }

    const videos = videoCatalog[pitchType]?.videos ?? [];
    const videoUrl = videos.length > 0 ? videos[Math.floor(Math.random() * videos.length)] : null;

    roundIdRef.current += 1;
    roundLockedRef.current = false;
    matchedUpToRef.current = 0;
    setRoundResult(null);
    setIsRevealing(false);
    setHeardNothing(false);
    setCorrectPitch({ id: roundIdRef.current, pitchType, videoUrl, targetCategory });
  }, [cancelAdvance]);

  // Deal the first pitch as soon as the page opens so the player can study it
  // before choosing to start their guess.
  useEffect(() => {
    if (initialRoundDealtRef.current) return;
    initialRoundDealtRef.current = true;
    startRound();
  }, [startRound]);

  // Reveal the clip, then move on to the next pitch once it's shown the result.
  const scheduleAdvance = useCallback(
    (delay: number) => {
      if (advanceTimerRef.current !== null) return;
      advanceTimerRef.current = window.setTimeout(() => {
        advanceTimerRef.current = null;
        startRound();
      }, delay);
    },
    [startRound],
  );

  const handleVideoEnded = useCallback(() => scheduleAdvance(ADVANCE_DELAY_MS), [scheduleAdvance]);

  // Only skip ahead if we were mid-reveal — a load error while the player is
  // still guessing shouldn't silently end the round.
  const handleVideoError = useCallback(() => {
    if (roundLockedRef.current) scheduleAdvance(REVEAL_FALLBACK_MS);
  }, [scheduleAdvance]);

  // Score new speech. One guess per pitch: the first answer heard locks the
  // round, plays the reveal clip and shows the result.
  useEffect(() => {
    if (!finalTranscript) return;
    if (roundLockedRef.current) return;

    const current = correctPitchRef.current;
    // Rescan the whole transcript so a name split across recognizer chunks
    // isn't scored twice, but ignore words we've already handled.
    const found: ScoredGuess[] = (
      current.targetCategory
        ? matchCategories(finalTranscript, current.targetCategory)
        : matchPitches(finalTranscript, current.pitchType).map(match => ({
            ...match,
            answer: match.pitch,
          }))
    ).filter(match => match.endIndex > matchedUpToRef.current);

    if (found.length === 0) return;

    matchedUpToRef.current = Math.max(...found.map(match => match.endIndex));

    setGuesses(prev => [
      ...found.map((match, i) => ({ ...match, id: Date.now() + i })),
      ...prev,
    ]);

    const correctGuess = found.find(match => match.isCorrect);
    setRoundResult({
      isCorrect: Boolean(correctGuess),
      answer: (correctGuess ?? found[0]).answer,
      correctAnswer: current.targetCategory
        ? CATEGORY_LABELS[current.targetCategory]
        : current.pitchType,
      pitchType: current.pitchType,
    });
    roundLockedRef.current = true;
    setIsRevealing(true);
    setHeardNothing(false);
    // The guess attempt is over: turn the microphone off immediately instead
    // of leaving a continuous session running in the background.
    stopGuess();
  }, [finalTranscript, stopGuess]);

  // Put the current pitch back to "waiting for a guess" without changing it.
  const resetRound = useCallback(() => {
    roundLockedRef.current = false;
    setRoundResult(null);
    setIsRevealing(false);
    cancelAdvance();
  }, [cancelAdvance]);

  // Switching modes discards the old round and transcript, then deals a new
  // pitch in the newly selected mode. The mic stays off until the player is
  // ready to guess.
  const changeMode = useCallback(
    (mode: GameMode) => {
      setMenuEvent(null);
      if (mode === gameModeRef.current) return;

      gameModeRef.current = mode;
      setGameMode(mode);
      stopGuess();
      clear();
      matchedUpToRef.current = 0;
      setGuesses([]);
      resetRound();
      startRound();
    },
    [clear, resetRound, startRound, stopGuess],
  );

  // The mic is only live for one guess attempt. Press once when ready to
  // answer; press again to cancel. It also stops by itself after a guess is
  // scored or after GUESS_WINDOW_MS of not hearing anything.
  const beginGuess = useCallback(() => {
    if (!canUseSpeech) return;

    if (isListening) {
      stopGuess();
      return;
    }
    // Wait for the next pitch while the reveal clip is playing.
    if (roundLockedRef.current) return;

    setHeardNothing(false);
    clear();
    matchedUpToRef.current = 0;
    cancelGuessTimer();
    start();
    guessTimerRef.current = window.setTimeout(() => {
      guessTimerRef.current = null;
      stopGuess();
      setHeardNothing(true);
    }, GUESS_WINDOW_MS);
  }, [canUseSpeech, cancelGuessTimer, clear, isListening, start, stopGuess]);

  // If recognition fails (permission denied, network, …), end the attempt so
  // the guess timer can't later report a misleading "didn't catch that".
  useEffect(() => {
    if (error) stopGuess();
  }, [error, stopGuess]);

  const handleClear = () => {
    stopGuess();
    clear();
    matchedUpToRef.current = 0;
    setGuesses([]);
    resetRound();
    startRound();
  };

  // Never leave the reveal or guess timers running if we unmount.
  useEffect(
    () => () => {
      cancelAdvance();
      cancelGuessTimer();
    },
    [cancelAdvance, cancelGuessTimer],
  );

  const errorMessage = error ? (ERROR_MESSAGES[error] ?? `Speech error: ${error}`) : null;

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>
            <span className="app-brand">
              <img src="/favicon.png" alt="" />
              <span>Pitch Guesser</span>
            </span>
          </IonTitle>
          <IonButtons slot="end">
            <IonButton
              onClick={event => setMenuEvent(event.nativeEvent)}
              aria-label="Open game mode menu"
            >
              <IonIcon slot="icon-only" icon={menuOutline} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent>
        <main className="game-shell">
          <section className="media-area">
            <PitchDisplay
              correctPitch={correctPitch}
              isRevealing={isRevealing}
              onVideoEnded={handleVideoEnded}
              onVideoError={handleVideoError}
            />

            {roundResult && (
              <div className="result-overlay" aria-live="polite">
                {roundResult.isCorrect ? (
                  <strong className="result-correct">Correct!</strong>
                ) : (
                  <strong className="result-incorrect">Incorrect</strong>
                )}
                <span>Guessed: {roundResult.answer}</span>
                {!roundResult.isCorrect && (
                  <span>
                    {gameMode === 'general' ? 'Correct category' : 'Correct pitch'}:{' '}
                    {roundResult.correctAnswer}
                  </span>
                )}
                {gameMode === 'general' && (
                  <span className="result-detail">Pitch: {roundResult.pitchType}</span>
                )}
              </div>
            )}
          </section>

          <section className="matcher-panel" aria-label="Pitch matcher">
            <div className="matcher-heading">
              <div>
                <p className="eyebrow">
                  {gameMode === 'general' ? 'Category matcher' : 'Pitch matcher'}
                </p>
                <h1>
                  {gameMode === 'general'
                    ? 'Say a pitch category out loud'
                    : 'Say a pitch name out loud'}
                </h1>
                {gameMode === 'general' && (
                  <p className="answer-hint">
                    Answers: {PITCH_CATEGORIES.map(category => CATEGORY_LABELS[category]).join(', ')}
                  </p>
                )}
              </div>
              <IonButton fill="clear" onClick={handleClear} aria-label="Reset matcher">
                <IonIcon slot="start" icon={refreshOutline} />
                Reset
              </IonButton>
            </div>

            <div className="mic-controls">
              <IonButton
                size="large"
                shape="round"
                color={isListening ? 'danger' : 'primary'}
                onClick={beginGuess}
                disabled={!canUseSpeech || (isRevealing && !isListening)}
              >
                <IonIcon slot="start" icon={isListening ? micOffOutline : micOutline} />
                {isListening ? 'Cancel guess' : 'Start your guess'}
              </IonButton>
            </div>

            <p className="transcript">
              <span className={isListening ? 'live-dot' : 'live-dot idle'} />
              {!isChromeOrEdge
                ? 'Speech recognition needs Google Chrome or Microsoft Edge.'
                : isListening
                  ? interimTranscript ||
                    finalTranscript ||
                    (gameMode === 'general'
                      ? 'Listening… say “fastball”, “offspeed”, or “breaking ball”!'
                      : 'Listening… say “four seamer”!')
                  : heardNothing
                    ? 'Didn’t catch a pitch name. Press Start your guess to try again.'
                    : isRevealing
                      ? 'Nice guess — watch the pitch.'
                      : 'Study the pitch, then press Start your guess when you’re ready.'}
            </p>

            {interimTranscript && isListening && (
              <IonNote className="interim-note">hearing: “{interimTranscript}”</IonNote>
            )}

            {errorMessage && <p className="error-message">{errorMessage}</p>}
            {!isChromeOrEdge && (
              <p className="error-message">
                This app only supports speech recognition in Google Chrome or Microsoft Edge. Please
                open it in Chrome or Edge.
              </p>
            )}
            {isChromeOrEdge && !isSupported && (
              <p className="error-message">
                Speech recognition isn't available in this browser. Open the app in Google Chrome or
                Microsoft Edge.
              </p>
            )}
            {guesses.length > 0 && (
              <div className="guess-list" aria-label="Detected answers">
                {guesses.map(guess => (
                  <IonChip key={guess.id} color={guess.isCorrect ? 'success' : 'danger'} outline>
                    <IonIcon icon={guess.isCorrect ? checkmarkOutline : closeOutline} />
                    <strong>{guess.answer}</strong>
                    <span>heard “{guess.matchedWord}” ({METHOD_LABELS[guess.method]})</span>
                  </IonChip>
                ))}
              </div>
            )}
          </section>
        </main>
      </IonContent>

      <IonPopover
        event={menuEvent ?? undefined}
        isOpen={menuEvent !== null}
        onDidDismiss={() => setMenuEvent(null)}
      >
        <div className="mode-menu">
          <p className="eyebrow">Game mode</p>
          <IonList lines="none" className="mode-list">
            <IonItem button detail={false} onClick={() => changeMode('specific')}>
              <IonIcon slot="start" icon={baseballOutline} />
              <IonLabel>
                <h2>Specific pitch</h2>
                <p>Guess the exact pitch name</p>
              </IonLabel>
              {gameMode === 'specific' && (
                <IonIcon slot="end" icon={checkmarkOutline} color="success" />
              )}
            </IonItem>
            <IonItem button detail={false} onClick={() => changeMode('general')}>
              <IonIcon slot="start" icon={appsOutline} />
              <IonLabel>
                <h2>General</h2>
                <p>Guess the pitch category</p>
              </IonLabel>
              {gameMode === 'general' && (
                <IonIcon slot="end" icon={checkmarkOutline} color="success" />
              )}
            </IonItem>
          </IonList>
          {gameMode === 'general' && (
            <p className="mode-note">
              Say “fastball”, “offspeed”, or “breaking ball” — or name a pitch in that category.
            </p>
          )}
        </div>
      </IonPopover>
    </IonPage>
  );
};

export default Home;
