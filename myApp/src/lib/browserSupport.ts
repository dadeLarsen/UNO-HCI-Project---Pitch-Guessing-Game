/**
 * The Web Speech API is exposed by several Chromium browsers, but only Chrome
 * and Edge ship a working recognition service. Other Chromium browsers (Brave,
 * Arc, Vivaldi, plain Chromium) often expose the constructor and then fail with
 * a misleading `network` error, so we gate the feature up front.
 */
export type SupportedBrowser = 'chrome' | 'edge' | 'unsupported';

interface UserAgentBrand {
  brand: string;
  version?: string;
}

interface NavigatorLike {
  userAgent?: string;
  userAgentData?: {
    brands?: UserAgentBrand[];
  };
}

export function detectSupportedBrowser(nav?: NavigatorLike): SupportedBrowser {
  const source =
    nav ?? (typeof navigator === 'undefined' ? undefined : (navigator as NavigatorLike));
  if (!source) return 'unsupported';

  // Chromium's User-Agent Client Hints are the most reliable signal: Chrome
  // reports "Google Chrome", Edge reports "Microsoft Edge", and forks such as
  // Brave/Chromium do not report either brand.
  const brands = source.userAgentData?.brands;
  if (brands && brands.length > 0) {
    if (brands.some(entry => entry.brand === 'Microsoft Edge')) return 'edge';
    if (brands.some(entry => entry.brand === 'Google Chrome')) return 'chrome';
    return 'unsupported';
  }

  // Fallback for older Chrome/Edge releases without User-Agent Client Hints.
  const userAgent = source.userAgent ?? '';
  if (/\bEdg\//.test(userAgent)) return 'edge';
  if (
    /\bChrome\//.test(userAgent) &&
    !/\b(OPR|Opera|Brave|Vivaldi|SamsungBrowser|YaBrowser|Chromium)\//.test(userAgent)
  ) {
    return 'chrome';
  }

  return 'unsupported';
}

/**
 * Brave hides its identity from the user agent and (in some versions) from
 * User-Agent Client Hints, so it can slip past UA-based detection and then fail
 * with the misleading `network` error. Brave exposes an async probe instead.
 */
export async function detectBraveBrowser(
  nav?: NavigatorLike & { brave?: { isBrave?: () => Promise<boolean> } },
): Promise<boolean> {
  const source =
    nav ??
    (typeof navigator === 'undefined'
      ? undefined
      : (navigator as NavigatorLike & { brave?: { isBrave?: () => Promise<boolean> } }));
  const probe = source?.brave?.isBrave;
  if (typeof probe !== 'function') return false;

  try {
    return (await probe.call(source?.brave)) === true;
  } catch {
    return false;
  }
}
