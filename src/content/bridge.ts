/**
 * Farble — Isolated-World Bridge Content Script
 *
 * Runs at `document_start` in `"world": "ISOLATED"` (`all_frames: true`, `match_about_blank: true`).
 * Fetches the per-site seed from the background script and delivers it to the
 * `"world": "MAIN"` script via a non-global `window.postMessage` handshake with a
 * one-time cryptographic nonce.
 *
 * In Manifest V2 fallback builds (where `"world": "MAIN"` is unavailable),
 * dynamically injects `content/main-world.js` via `<script src=...>`.
 */
import type { SeedPayload } from '../shared/types';

const HANDSHAKE_CHANNEL = 'farble:internal:seed';
const STATS_CHANNEL = 'farble:internal:stats';
const PING_CHANNEL = 'farble:internal:ping';

function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function fetchSeedWithRetry(retries = 3, delayMs = 30): Promise<SeedPayload | null> {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await browser.runtime.sendMessage({
        type: 'get-seed',
        url: window.location.href,
      });
      if (res && res.type === 'seed-response') {
        return res as SeedPayload;
      }
    } catch {
      if (i < retries - 1) {
        await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
      }
    }
  }
  return null;
}

function injectMainWorldFallbackIfMV2(): void {
  try {
    const manifest = browser.runtime.getManifest();
    if (manifest && (manifest as any).manifest_version === 2) {
      const script = document.createElement('script');
      script.src = browser.runtime.getURL('content/main-world.js');
      script.async = false;
      const root = document.documentElement || document.head || document.body;
      if (root) {
        root.insertBefore(script, root.firstChild);
        script.addEventListener('load', () => script.remove());
        script.addEventListener('error', () => script.remove());
      }
    }
  } catch {
    // Ignore if manifest API unavailable
  }
}

(function initBridge(): void {
  const href = window.location.href;
  if (
    href.startsWith('moz-extension://') ||
    (href.startsWith('about:') && href !== 'about:blank' && href !== 'about:srcdoc')
  ) {
    return;
  }

  injectMainWorldFallbackIfMV2();

  const nonce = generateNonce();
  let lastPayload: SeedPayload | null = null;

  function dispatchSeedToMainWorld(payload: SeedPayload): void {
    window.postMessage(
      {
        __farbleChannel: HANDSHAKE_CHANNEL,
        nonce,
        seed: payload.seed,
        level: payload.level,
        enabledModules: payload.enabledModules,
      },
      '*'
    );
  }

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.__farbleChannel === PING_CHANNEL && lastPayload) {
      dispatchSeedToMainWorld(lastPayload);
      return;
    }

    if (data.__farbleChannel === STATS_CHANNEL && data.nonce === nonce) {
      browser.runtime
        .sendMessage({
          type: 'report-stats',
          stats: {
            site: lastPayload?.site || window.location.hostname || 'unknown',
            moduleCounts: data.moduleCounts || {},
            apiCounts: data.apiCounts || {},
            totalFarbled: Number(data.totalFarbled || 0),
          },
        })
        .catch(() => {
          // Ignore if background is asleep
        });
    }
  });

  fetchSeedWithRetry()
    .then((payload) => {
      if (!payload) return;
      lastPayload = payload;
      dispatchSeedToMainWorld(payload);
    })
    .catch(() => {
      // Fail open without breaking page
    });
})();
