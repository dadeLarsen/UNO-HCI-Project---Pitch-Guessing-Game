import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A small, hand-written typing layer over the (non-standard) Web Speech API.
 * TypeScript's lib.dom does not ship types for SpeechRecognition, so we define
 * only the members we actually use instead of pulling in an extra @types package.
 */
interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

/**
 * Errors that won't fix themselves by restarting. Stop listening so the user
 * can retry manually instead of spinning in a tight restart loop.
 */
const FATAL_ERRORS = new Set([
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'network',
  'language-not-supported',
  'bad-grammar',
]);

/** Backoff before transparently restarting a session Chrome ended itself. */
const RESTART_BASE_DELAY_MS = 300;
const RESTART_MAX_DELAY_MS = 2000;
/**
 * A session that stayed alive at least this long really was reading the mic,
 * even if the user said nothing. Treat it as healthy and reset the backoff so
 * a long silent pause can't stretch every restart further and further apart.
 */
const HEALTHY_SESSION_MS = 1000;
/**
 * Give up only after this many back-to-back sessions failed to even start.
 * A transient InvalidStateError (the previous session is still shutting down)
 * is retried instead of ending the whole listening session.
 */
const MAX_FAILED_STARTS = 5;

export interface SpeechRecognitionState {
  /** True when this browser exposes a Web Speech API recognizer constructor. */
  isSupported: boolean;
  /** True while we are actively listening (including automatic restarts). */
  isListening: boolean;
  /** The partial, in-progress transcript — good for live "subtitles". */
  interimTranscript: string;
  /** Everything the recognizer has finalized so far. */
  finalTranscript: string;
  /** The last error name, e.g. "not-allowed" or "no-speech". */
  error: string | null;
}

export interface SpeechRecognitionApi extends SpeechRecognitionState {
  start(): void;
  stop(): void;
  clear(): void;
}

/**
 * Wraps window.SpeechRecognition (aka webkitSpeechRecognition) in React-friendly state.
 *
 * Chrome stops the recognizer after a few seconds of silence even when
 * `continuous` is true, so we listen for the `end` event and transparently
 * start a brand-new recognizer (a fresh instance per session, with a short
 * backoff) unless the user pressed Stop or the browser reported an
 * unrecoverable error such as `network`. Reusing the ended instance is what
 * used to leave the app silently not recording after a quiet stretch: Chrome
 * often throws or goes dormant when the same object is started again.
 */
export function useSpeechRecognition(lang = 'en-US'): SpeechRecognitionApi {
  const getConstructor = useCallback((): SpeechRecognitionCtor | null => {
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
  }, []);

  const [isSupported] = useState<boolean>(() => getConstructor() !== null);
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [finalTranscript, setFinalTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Refs so the event handlers always see the latest values without needing to
  // recreate the recognizer (a fresh one is created for every session).
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const shouldListenRef = useRef(false);
  const restartTimerRef = useRef<number | null>(null);
  // Tracks back-to-back failures so we don't hammer the browser when the
  // speech service is unavailable, and resets after a healthy session.
  const failedStartsRef = useRef(0);
  const sessionStartedAtRef = useRef(0);
  // Lets the event handlers relaunch without depending on a callback that is
  // defined later (the recognizer and launcher are mutually recursive).
  const launchRef = useRef<() => void>(() => {});
  const langRef = useRef(lang);
  langRef.current = lang;

  const cancelPendingRestart = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const scheduleRestart = useCallback(() => {
    if (!shouldListenRef.current) return;
    if (restartTimerRef.current !== null) return;

    const delay = Math.min(
      RESTART_BASE_DELAY_MS * 2 ** failedStartsRef.current,
      RESTART_MAX_DELAY_MS,
    );
    failedStartsRef.current += 1;

    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      if (!shouldListenRef.current) return;
      launchRef.current();
    }, delay);
  }, []);

  const stopListening = useCallback(() => {
    shouldListenRef.current = false;
    cancelPendingRestart();
    failedStartsRef.current = 0;
    setIsListening(false);
    setInterimTranscript('');
  }, [cancelPendingRestart]);

  const createRecognition = useCallback((): SpeechRecognitionLike | null => {
    const Ctor = getConstructor();
    if (!Ctor) return null;

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = langRef.current;

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      // Ignore late events from an instance we've already replaced or stopped.
      if (recognitionRef.current !== recognition) return;

      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finalText += text;
        } else {
          interim += text;
        }
      }
      if (finalText) {
        // Append with a space so consecutive utterances don't run together.
        setFinalTranscript(prev => (prev ? `${prev} ${finalText}` : finalText));
      }
      setInterimTranscript(interim);
      // A session that produced speech is healthy, so reset the restart backoff.
      failedStartsRef.current = 0;
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (recognitionRef.current !== recognition) return;

      if (FATAL_ERRORS.has(event.error)) {
        stopListening();
      }
      // "no-speech" and "aborted" are normal during quiet gaps — don't scare the user.
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setError(event.error);
      }
    };

    recognition.onend = () => {
      // Ignore events from an instance we've already replaced or stopped.
      if (recognitionRef.current !== recognition) return;

      // Chrome ended the session (silence timeout, stream limit, etc.).
      // If the user still wants to listen, start a brand new session.
      if (!shouldListenRef.current) {
        stopListening();
        return;
      }

      // A session that stayed alive long enough was really reading the mic,
      // even if nothing was said. Resetting here keeps silent gaps from
      // stretching the restart delay until the app looks frozen.
      if (Date.now() - sessionStartedAtRef.current >= HEALTHY_SESSION_MS) {
        failedStartsRef.current = 0;
      }

      scheduleRestart();
    };

    return recognition;
  }, [getConstructor, scheduleRestart, stopListening]);

  const launchSession = useCallback(() => {
    // Create a new recognizer for every session. Chrome does not reliably
    // restart the same instance after it has ended (after a silence timeout it
    // can throw InvalidStateError or simply never produce events again), so a
    // fresh object is the only dependable way to keep listening.
    const recognition = createRecognition();
    if (!recognition) {
      stopListening();
      setError('unsupported');
      return;
    }

    recognitionRef.current = recognition;
    sessionStartedAtRef.current = Date.now();
    // Mark listening before start() so a synchronous error event can still
    // correctly flip it back off.
    setIsListening(true);

    try {
      recognition.start();
    } catch {
      // The previous session may still be shutting down. Throw this instance
      // away and retry with a new one instead of ending the whole session.
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      try {
        recognition.abort();
      } catch {
        // abort() can throw if the instance never entered a running state.
      }
      if (failedStartsRef.current >= MAX_FAILED_STARTS) {
        stopListening();
      } else {
        scheduleRestart();
      }
    }
  }, [createRecognition, scheduleRestart, stopListening]);

  launchRef.current = launchSession;

  const start = useCallback(() => {
    if (!isSupported) {
      setError('unsupported');
      return;
    }
    if (shouldListenRef.current) return;

    cancelPendingRestart();
    failedStartsRef.current = 0;
    shouldListenRef.current = true;
    setError(null);
    setInterimTranscript('');
    launchSession();
  }, [cancelPendingRestart, isSupported, launchSession]);

  const stop = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    stopListening();
    recognition?.stop();
  }, [stopListening]);

  const clear = useCallback(() => {
    setFinalTranscript('');
    setInterimTranscript('');
    setError(null);
  }, []);

  // Never leave a recognizer (or pending restart) running if we unmount.
  useEffect(() => {
    return () => {
      shouldListenRef.current = false;
      cancelPendingRestart();
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      recognition?.abort();
    };
  }, [cancelPendingRestart]);

  return { isSupported, isListening, interimTranscript, finalTranscript, error, start, stop, clear };
}
