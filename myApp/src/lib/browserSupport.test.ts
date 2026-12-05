import { describe, expect, it } from 'vitest';
import { detectBraveBrowser, detectSupportedBrowser } from './browserSupport';

const chromeBrands = [
  { brand: 'Chromium', version: '139' },
  { brand: 'Google Chrome', version: '139' },
  { brand: 'Not_A Brand', version: '24' },
];

const edgeBrands = [
  { brand: 'Chromium', version: '139' },
  { brand: 'Microsoft Edge', version: '139' },
  { brand: 'Not_A Brand', version: '24' },
];

describe('detectSupportedBrowser', () => {
  it('accepts Google Chrome', () => {
    expect(detectSupportedBrowser({ userAgentData: { brands: chromeBrands } })).toBe('chrome');
  });

  it('accepts Microsoft Edge', () => {
    expect(detectSupportedBrowser({ userAgentData: { brands: edgeBrands } })).toBe('edge');
  });

  it('rejects Chromium builds that do not report Chrome or Edge', () => {
    const brands = [
      { brand: 'Chromium', version: '139' },
      { brand: 'Not_A Brand', version: '24' },
    ];

    expect(detectSupportedBrowser({ userAgentData: { brands } })).toBe('unsupported');
  });

  it('rejects Brave even though its user agent contains Chrome', () => {
    const brands = [
      { brand: 'Brave', version: '1.100' },
      { brand: 'Chromium', version: '139' },
    ];

    expect(detectSupportedBrowser({ userAgentData: { brands } })).toBe('unsupported');
  });

  it('falls back to the user agent for older Chrome without client hints', () => {
    const userAgent =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';

    expect(detectSupportedBrowser({ userAgent })).toBe('chrome');
  });

  it('falls back to the user agent for older Edge without client hints', () => {
    const userAgent =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 Edg/138.0.0.0';

    expect(detectSupportedBrowser({ userAgent })).toBe('edge');
  });

  it('rejects other Chromium browsers that only claim Chrome', () => {
    const opera =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 OPR/120.0.0.0';

    expect(detectSupportedBrowser({ userAgent: opera })).toBe('unsupported');
  });

  it('rejects browsers without a Web Speech recognizer', () => {
    const firefox =
      'Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0';
    const safari =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

    expect(detectSupportedBrowser({ userAgent: firefox })).toBe('unsupported');
    expect(detectSupportedBrowser({ userAgent: safari })).toBe('unsupported');
  });

  it('returns unsupported when no navigator information is available', () => {
    expect(detectSupportedBrowser({})).toBe('unsupported');
  });
});

describe('detectBraveBrowser', () => {
  it('detects Brave through its runtime probe', async () => {
    await expect(detectBraveBrowser({ brave: { isBrave: async () => true } })).resolves.toBe(true);
  });

  it('returns false for browsers without the Brave probe', async () => {
    await expect(detectBraveBrowser({ userAgent: 'Chrome/138' })).resolves.toBe(false);
  });

  it('returns false when the Brave probe fails', async () => {
    const isBrave = async () => {
      throw new Error('blocked');
    };

    await expect(detectBraveBrowser({ brave: { isBrave } })).resolves.toBe(false);
  });
});
