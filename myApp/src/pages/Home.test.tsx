import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectBraveBrowser, detectSupportedBrowser } from '../lib/browserSupport';
import Home from './Home';

const speechMock = vi.hoisted(() => ({
  isSupported: true,
  isListening: false,
  interimTranscript: '',
  finalTranscript: '',
  error: null as string | null,
  start: vi.fn(),
  stop: vi.fn(),
  clear: vi.fn(),
}));

// Ionic's real popover uses an overlay delegate that jsdom can't present.
vi.mock('@ionic/react', async importOriginal => {
  const actual = await importOriginal<typeof import('@ionic/react')>();
  return {
    ...actual,
    IonPopover: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) =>
      isOpen ? <div>{children}</div> : null,
  };
});

vi.mock('../lib/browserSupport', () => ({
  detectSupportedBrowser: vi.fn(() => 'chrome'),
  detectBraveBrowser: vi.fn(() => Promise.resolve(false)),
}));

vi.mock('../hooks/useSpeechRecognition', () => ({
  useSpeechRecognition: () => speechMock,
}));

beforeEach(() => {
  speechMock.start.mockClear();
  speechMock.stop.mockClear();
  speechMock.clear.mockClear();
});

afterEach(() => {
  vi.mocked(detectSupportedBrowser).mockReturnValue('chrome');
});

describe('Home game modes', () => {
  it('shows the logo beside the app title', () => {
    const { container } = render(<Home />);
    const logo = container.querySelector('ion-title img');

    expect(logo).toHaveAttribute('src', '/favicon.png');
    expect(logo).toHaveAttribute('alt', '');
    expect(screen.getByText('Pitch Guesser')).toBeInTheDocument();
  });

  it('switches between specific and general mode from the top-right menu', () => {
    render(<Home />);
    expect(screen.getByText('Say a pitch name out loud')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Open game mode menu'));
    fireEvent.click(screen.getByText('General'));

    expect(screen.getByText('Say a pitch category out loud')).toBeInTheDocument();
    expect(screen.getByText(/Answers: Fastball, Offspeed, Breaking ball/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Open game mode menu'));
    fireEvent.click(screen.getByText('Specific pitch'));
    expect(screen.getByText('Say a pitch name out loud')).toBeInTheDocument();
  });

  it('loads a pitch without turning the microphone on', () => {
    const { container } = render(<Home />);

    expect(speechMock.start).not.toHaveBeenCalled();
    expect(container.querySelector('video')).toBeInTheDocument();
    expect(screen.getByText('Start your guess')).toBeInTheDocument();
  });

  it('only listens after the player presses Start your guess', () => {
    render(<Home />);

    fireEvent.click(screen.getByText('Start your guess'));

    expect(speechMock.start).toHaveBeenCalledTimes(1);
  });

  it('tells the user to open Chrome or Edge in an unsupported browser', () => {
    vi.mocked(detectSupportedBrowser).mockReturnValue('unsupported');
    render(<Home />);

    expect(
      screen.getByText(/only supports speech recognition in Google Chrome or Microsoft Edge/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Speech recognition needs Google Chrome or Microsoft Edge.'),
    ).toBeInTheDocument();
  });

  it('tells Brave users to switch even when its user agent looks like Chrome', async () => {
    vi.mocked(detectBraveBrowser).mockResolvedValueOnce(true);
    render(<Home />);

    expect(
      await screen.findByText(/only supports speech recognition in Google Chrome or Microsoft Edge/i),
    ).toBeInTheDocument();
  });
});
