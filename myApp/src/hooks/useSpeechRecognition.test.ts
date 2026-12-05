import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSpeechRecognition } from './useSpeechRecognition';

class FakeRecognition {
  continuous = false;
  interimResults = false;
  lang = '';
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string; message?: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();
}

const recognitions: FakeRecognition[] = [];
/** Number of upcoming start() calls that should throw InvalidStateError. */
let startFailures = 0;

class InstalledRecognition extends FakeRecognition {
  constructor() {
    super();
    this.start = vi.fn(() => {
      if (startFailures > 0) {
        startFailures -= 1;
        throw new Error('InvalidStateError');
      }
    });
    recognitions.push(this);
  }
}

function currentRecognition(): FakeRecognition {
  const recognition = recognitions.at(-1);
  if (!recognition) throw new Error('Recognition was not created');
  return recognition;
}

beforeEach(() => {
  recognitions.length = 0;
  startFailures = 0;
  (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = InstalledRecognition;
});

afterEach(() => {
  delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
  vi.useRealTimers();
});

describe('useSpeechRecognition', () => {
  it('stops instead of restarting after a network error', () => {
    const { result } = renderHook(() => useSpeechRecognition('en-US'));

    act(() => result.current.start());
    expect(result.current.isListening).toBe(true);
    expect(currentRecognition().start).toHaveBeenCalledTimes(1);

    act(() => {
      currentRecognition().onerror?.({ error: 'network' });
      currentRecognition().onend?.();
    });

    expect(result.current.isListening).toBe(false);
    expect(result.current.error).toBe('network');
    expect(recognitions).toHaveLength(1);
  });

  it('starts a fresh recognizer after a normal silence timeout', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSpeechRecognition('en-US'));

    act(() => result.current.start());
    const firstRecognition = currentRecognition();

    act(() => {
      firstRecognition.onerror?.({ error: 'no-speech' });
      firstRecognition.onend?.();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.isListening).toBe(true);

    act(() => vi.advanceTimersByTime(300));

    // The ended instance is never restarted; a new one takes its place.
    expect(recognitions).toHaveLength(2);
    expect(firstRecognition.start).toHaveBeenCalledTimes(1);
    expect(currentRecognition()).not.toBe(firstRecognition);
    expect(currentRecognition().start).toHaveBeenCalledTimes(1);
    expect(result.current.isListening).toBe(true);
  });

  it('keeps listening through repeated silent timeouts without backing off forever', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSpeechRecognition('en-US'));

    act(() => result.current.start());

    for (let cycle = 0; cycle < 5; cycle++) {
      // The session stayed alive for a while, just without any speech, which
      // is exactly the "left it running in a quiet room" case.
      act(() => vi.advanceTimersByTime(1000));

      const ended = currentRecognition();
      act(() => {
        ended.onerror?.({ error: 'no-speech' });
        ended.onend?.();
      });

      expect(result.current.isListening).toBe(true);
      act(() => vi.advanceTimersByTime(300));

      expect(recognitions).toHaveLength(cycle + 2);
      expect(result.current.isListening).toBe(true);
    }
  });

  it('retries with a new recognizer when restarting throws', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSpeechRecognition('en-US'));

    act(() => result.current.start());
    const firstRecognition = currentRecognition();

    act(() => {
      firstRecognition.onerror?.({ error: 'no-speech' });
      firstRecognition.onend?.();
    });

    // The next start() throws, as Chrome does when the old session is still
    // shutting down. Listening must not silently stop.
    startFailures = 1;
    act(() => vi.advanceTimersByTime(300));

    expect(result.current.isListening).toBe(true);

    act(() => vi.advanceTimersByTime(600));

    expect(recognitions).toHaveLength(3);
    expect(currentRecognition().start).toHaveBeenCalledTimes(1);
    expect(result.current.isListening).toBe(true);
  });

  it('does not restart after the user presses Stop', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSpeechRecognition('en-US'));

    act(() => result.current.start());
    const recognition = currentRecognition();

    act(() => result.current.stop());
    expect(result.current.isListening).toBe(false);

    act(() => {
      recognition.onend?.();
      vi.advanceTimersByTime(5000);
    });

    expect(recognitions).toHaveLength(1);
    expect(result.current.isListening).toBe(false);
  });
});
