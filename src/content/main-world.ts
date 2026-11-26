/**
 * Farble — Main-World Entry Point
 *
 * Runs at `document_start` in `"world": "MAIN"` (all_frames: true, match_about_blank: true).
 * Zero globals or DOM attributes are ever exposed to the page.
 *
 * Initialization order:
 * 1. Patch Function.prototype.toString and Error.prototype.stack sanitizer immediately
 * 2. Capture-phase window message listener for secure seed handshake (stopped before page sees it)
 * 3. Install all 13 farbling modules on `window` backed by MutableFarbleContext
 * 4. Patch HTMLIFrameElement.contentWindow / contentDocument & MutationObserver for iframe races
 * 5. Patch Worker & SharedWorker constructors to inject the farbling prelude
 */
import {
  patchToString,
  installStackSanitizer,
  hookGetter,
  hookConstructor,
} from '../shared/hooks';
import { MutableFarbleContext } from './context';
import { installAllModules } from './modules';
import { buildWorkerPrelude } from './worker-prelude';
import type { FarbleStats, ProtectionLevel } from '../shared/types';

const HANDSHAKE_CHANNEL = 'farble:internal:seed';
const STATS_CHANNEL = 'farble:internal:stats';
const PING_CHANNEL = 'farble:internal:ping';

(function mainWorldBootstrap(): void {
  'use strict';

  // Avoid double-patching if a parent frame already patched this about:blank window
  const patchedWindows = new WeakSet<Window>();
  if (patchedWindows.has(window)) return;
  patchedWindows.add(window);

  // 1. Harden anti-detection before any page script executes
  patchToString();
  installStackSanitizer();

  // 2. Stats collector (flushes to isolated-world bridge with verified nonce)
  let handshakeNonce: string | null = null;
  const pendingModuleCounts: Record<string, number> = {};
  const pendingApiCounts: Record<string, number> = {};
  let pendingTotal = 0;

  const stats: FarbleStats = {
    increment(module: string, method?: string) {
      const apiKey = method ? `${module}.${method}` : module;
      pendingModuleCounts[module] = (pendingModuleCounts[module] ?? 0) + 1;
      pendingApiCounts[apiKey] = (pendingApiCounts[apiKey] ?? 0) + 1;
      pendingTotal++;
    },
    get(key: string) {
      return pendingApiCounts[key] ?? pendingModuleCounts[key] ?? 0;
    },
    getAll() {
      return { ...pendingApiCounts };
    },
  };

  function flushStats(): void {
    if (!handshakeNonce || pendingTotal === 0) return;
    const payload = {
      __farbleChannel: STATS_CHANNEL,
      nonce: handshakeNonce,
      moduleCounts: { ...pendingModuleCounts },
      apiCounts: { ...pendingApiCounts },
      totalFarbled: pendingTotal,
    };
    for (const k of Object.keys(pendingModuleCounts)) delete pendingModuleCounts[k];
    for (const k of Object.keys(pendingApiCounts)) delete pendingApiCounts[k];
    pendingTotal = 0;
    window.postMessage(payload, '*');
  }

  const origSetInterval = window.setInterval.bind(window);
  origSetInterval(flushStats, 2500);
  window.addEventListener('pagehide', flushStats);

  // 3. Shared reactive context + install all 13 modules immediately
  const ctx = new MutableFarbleContext(stats);
  installAllModules(ctx, window);

  // 4. Secure capture-phase listener for seed delivery from isolated-world bridge
  window.addEventListener(
    'message',
    (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.__farbleChannel === HANDSHAKE_CHANNEL) {
        event.stopImmediatePropagation();
        handshakeNonce = typeof data.nonce === 'string' ? data.nonce : handshakeNonce;
        ctx.applySeed(
          data.seed ?? null,
          (data.level as ProtectionLevel) || 'off',
          data.enabledModules || {}
        );
      }
    },
    true
  );

  // Let bridge know main-world is ready in case bridge ran first
  window.postMessage({ __farbleChannel: PING_CHANNEL }, '*');

  // 5. Synchronous iframe contentWindow / contentDocument race protection
  function patchChildWindow(childWin: Window | null | undefined): void {
    if (!childWin || patchedWindows.has(childWin)) return;
    try {
      // Throws SecurityError on cross-origin iframes (those have their own content script)
      void childWin.Object;
      patchedWindows.add(childWin);
      installAllModules(ctx, childWin);
    } catch {
      // Cross-origin frame — handled by its own document_start injection
    }
  }

  if (typeof HTMLIFrameElement !== 'undefined' && HTMLIFrameElement.prototype) {
    hookGetter(HTMLIFrameElement.prototype, 'contentWindow', (orig, thisArg) => {
      const win = orig ? orig.call(thisArg) : null;
      patchChildWindow(win);
      return win;
    });

    hookGetter(HTMLIFrameElement.prototype, 'contentDocument', (orig, thisArg) => {
      const doc = orig ? orig.call(thisArg) : null;
      if (doc && doc.defaultView) {
        patchChildWindow(doc.defaultView);
      }
      return doc;
    });
  }

  if (typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (let i = 0; i < m.addedNodes.length; i++) {
          const node = m.addedNodes[i];
          if (node instanceof HTMLIFrameElement) {
            try {
              patchChildWindow(node.contentWindow);
            } catch {
              // ignore
            }
          } else if (node instanceof Element) {
            const frames = node.getElementsByTagName('iframe');
            for (let j = 0; j < frames.length; j++) {
              try {
                patchChildWindow(frames[j].contentWindow);
              } catch {
                // ignore
              }
            }
          }
        }
      }
    });
    const root = document.documentElement || document;
    if (root) {
      observer.observe(root, { childList: true, subtree: true });
    }
  }

  // 6. Patch Web Workers & SharedWorkers via Blob prelude wrapper
  const origCreateObjectURL = URL.createObjectURL.bind(URL);

  function wrapWorkerArgs(args: any[]): any[] | null {
    const seedHex = ctx.getSeedHex();
    const level = ctx.getLevel();
    if (!seedHex || level === 'off') return null;

    const rawUrl = args[0];
    if (!rawUrl) return null;

    let absUrl: string;
    try {
      absUrl = new URL(String(rawUrl), window.location.href).href;
    } catch {
      return null;
    }

    const opts = args[1] as WorkerOptions | undefined;
    const isModule = opts?.type === 'module';
    const prelude = buildWorkerPrelude(seedHex, level, {
      canvas: ctx.isEnabled('canvas'),
      webgl: ctx.isEnabled('webgl'),
      navigator: ctx.isEnabled('navigator'),
      timing: ctx.isEnabled('timing'),
      connection: ctx.isEnabled('connection'),
      timezone: ctx.isEnabled('timezone'),
    });
    if (!prelude) return null;

    const loader = isModule
      ? `${prelude}\nimport ${JSON.stringify(absUrl)};\n`
      : `${prelude}\nimportScripts(${JSON.stringify(absUrl)});\n`;

    const wrapperBlob = new Blob([loader], { type: 'application/javascript' });
    const wrapperUrl = origCreateObjectURL(wrapperBlob);
    return [wrapperUrl, opts];
  }

  if (typeof Worker !== 'undefined') {
    hookConstructor(window, 'Worker', (OrigWorker, args, newTarget) => {
      const wrapped = wrapWorkerArgs(args);
      if (!wrapped) {
        return Reflect.construct(OrigWorker, args, newTarget);
      }
      try {
        return Reflect.construct(OrigWorker, wrapped, newTarget);
      } catch {
        // Fallback if CSP forbids blob: worker-src
        return Reflect.construct(OrigWorker, args, newTarget);
      }
    });
  }

  if (typeof SharedWorker !== 'undefined') {
    hookConstructor(window, 'SharedWorker', (OrigSharedWorker, args, newTarget) => {
      const wrapped = wrapWorkerArgs(args);
      if (!wrapped) {
        return Reflect.construct(OrigSharedWorker, args, newTarget);
      }
      try {
        return Reflect.construct(OrigSharedWorker, wrapped, newTarget);
      } catch {
        return Reflect.construct(OrigSharedWorker, args, newTarget);
      }
    });
  }
})();
