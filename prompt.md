# TASK
Build a production-quality Firefox browser extension called "Farble" that replicates Brave's fingerprint randomization ("farbling") system. It must produce per-session, per-site randomized fingerprints that are stable within a session on a given site (so sites don't break) but unlinkable across sites and across sessions.

# TARGET PLATFORM
- Firefox 128+ (desktop). Use Manifest V3 with `"world": "MAIN"` content scripts, with a Manifest V2 fallback build if needed for webRequest blocking.
- Use the `browser.*` namespace with the webextension-polyfill where useful.
- Language: TypeScript, bundled with esbuild or Vite. No remote code, no external network calls, no telemetry.

# CORE DESIGN: FARBLING ENGINE
1. Session secret: generate a 32-byte random token at browser startup (stored in `browser.storage.session`, never persisted to disk). Regenerate on browser restart, and optionally on a user-triggered "New identity" button.
2. Per-site seed: seed = HMAC-SHA256(sessionSecret, eTLD+1 of the TOP-LEVEL frame). Use the public suffix list to compute eTLD+1. Third-party iframes must use the top-level site's seed, not their own, so trackers can't correlate across sites.
3. PRNG: deterministic seeded PRNG (sfc32 or xoshiro128**) initialized from the seed. Each API gets its own derived sub-seed (HMAC of seed + API name) so noise in one API doesn't correlate with another.
4. Protection levels per site: Off / Standard (subtle noise, minimal breakage) / Strict (aggressive spoofing and blocking). Global default plus per-site overrides, with a popup UI toggle.

# APIs TO PROTECT (implement each as its own module)
Canvas
- Hook `HTMLCanvasElement.toDataURL`, `toBlob`, `CanvasRenderingContext2D.getImageData`, and `OffscreenCanvas.convertToBlob`.
- Standard: copy the pixel data and flip the least significant bit of a small seeded subset of RGB channels on the COPY (never mutate the original canvas). Skip fully transparent pixels.
- Strict: also randomize `measureText` width slightly and `isPointInPath` edge cases.
- Cache results so repeated reads return identical output within the session.

WebGL / WebGL2
- Noise on `readPixels`.
- Spoof `getParameter` for UNMASKED_VENDOR_WEBGL / UNMASKED_RENDERER_WEBGL (pick from a plausible, internally consistent pool seeded per site), plus MAX_TEXTURE_SIZE, MAX_VIEWPORT_DIMS and similar parameters, with slight randomization where plausible.
- Randomize or reorder `getSupportedExtensions`, and perturb `getShaderPrecisionFormat` only when safe.

Audio
- Perturb `AudioBuffer.getChannelData`, `copyFromChannel`, `AnalyserNode.getFloatFrequencyData`, `getByteFrequencyData`, `getFloatTimeDomainData`, and `OfflineAudioContext` rendering with tiny seeded noise (±1e-7 relative scale).

Navigator / Screen / Window
- `hardwareConcurrency`: seeded value from [2, 4, 6, 8] capped to the real value.
- `deviceMemory`: seeded from [2, 4, 8].
- `navigator.plugins` and `mimeTypes`: return a standard-looking list, in Strict add fake entries.
- `languages` and `language`: keep consistent with the Accept-Language header.
- `userAgent`, `platform`, `appVersion`, `oscpu`, `userAgentData`: spoof a coherent, common profile (OS/browser version pool) and keep the HTTP header consistent via `webRequest.onBeforeSendHeaders`.
- `screen.width/height/availWidth/availHeight/colorDepth/pixelDepth`, `window.outerWidth/outerHeight`, `devicePixelRatio`: apply seeded jitter or snap to common values.
- `screenX/screenY`: round or randomize.

Fonts and layout
- Add tiny seeded sub-pixel noise to `Element.getBoundingClientRect`, `getClientRects`, and `offsetWidth/offsetHeight` for text-measuring elements (the font-enumeration vector).
- Limit `document.fonts.check` to a base set of fonts in Strict mode.

Other vectors
- `performance.now()` / `Date.now()`: reduce precision (to 100 µs, with jitter in Strict).
- `speechSynthesis.getVoices()`: return a trimmed or seeded subset.
- `navigator.getBattery`: return undefined or a fixed value.
- `navigator.mediaDevices.enumerateDevices`: randomize device IDs per site, strip labels.
- `navigator.connection`: normalize values.
- WebRTC: force `media.peerconnection.ice.default_address_only` behavior via `browser.privacy.network.webRTCIPHandlingPolicy = "default_public_interface_only"` and strip local IPs from ICE candidates.
- Block or blank `WEBGL_debug_renderer_info` in Strict mode.
- Timezone and Intl: optional spoof module (off by default) with consistent `Date`, `Intl.DateTimeFormat`, and `getTimezoneOffset`.

# ANTI-DETECTION AND ROBUSTNESS
- Inject at `document_start`, `all_frames: true`, `match_about_blank: true`, so every frame, including srcdoc and sandboxed iframes, is covered before page scripts run.
- Also patch Web Workers, SharedWorkers, and ServiceWorkers (wrap the `Worker` constructor and inject the farbling code into worker blob scripts via a prelude).
- Make overridden functions indistinguishable: preserve `name`, `length`, property descriptors, prototype chain, and `Function.prototype.toString` output (returns "function x() { [native code] }"). Use Proxy wrappers with a hardened shared `toString` patch, and make sure `Object.getOwnPropertyDescriptor` results look native.
- Avoid leaking via thrown stack traces; sanitize error stacks so extension frames don't appear.
- Do not expose any global variables or DOM attributes that pages could detect.
- Handle `iframe.contentWindow` access races: patch new frames synchronously on creation via a MutationObserver plus prototype hooks on `HTMLIFrameElement.contentWindow/contentDocument`.

# ARCHITECTURE
/src
  /background  (session secret, seed derivation, header rewriting, settings, PSL lookup)
  /content     (main-world injector, farbling modules, one file per API)
  /popup       (UI: per-site level, shield-style toggle, "new identity", counters of blocked or farbled calls)
  /options     (global defaults, per-module toggles, import/export settings JSON, allowlist)
  /shared      (prng.ts, hmac.ts, psl.ts, profiles.ts, types.ts)
- The main-world script receives its seed from the background via a secure handshake (`runtime.sendMessage` to an isolated-world bridge, then `window.postMessage` with a one-time nonce, or inject through `scripting.registerContentScripts` with per-site params).
- Include a settings schema with versioning and migration.

# UI/UX
- Clean popup showing: current site, protection level (Off/Standard/Strict), a list of APIs farbled on this page with counts, per-module toggles for this site, and a "Report broken site / disable for this site" button.
- Dark and light theme.

# TESTING (must include)
- Write automated tests (Playwright with Firefox) that load local test pages and verify:
  1. Same site, same session gives identical canvas, audio, and WebGL hashes across reloads.
  2. Different site gives different hashes.
  3. After "New identity", hashes change.
  4. Iframes and workers return the same farbled values as the top frame.
  5. `Function.prototype.toString` checks on hooked APIs show native code.
- Manual validation checklist against: coveryourtracks.eff.org, browserleaks.com (canvas, webgl, audio, fonts, webrtc), fingerprintjs demo, creepjs, amiunique.org. Document expected results.

# COMPATIBILITY AND SAFETY
- Detect and warn if `privacy.resistFingerprinting` is enabled, because the two conflict. Recommend using only one.
- Maintain a built-in compatibility allowlist (e.g., common banking, video-call, and CAPTCHA sites) that auto-lowers protection to Standard or Off, and make it user-editable.
- Ensure Google/Cloudflare CAPTCHAs, WebGL games, and canvas-based editors (Figma, Photopea) still function in Standard mode.

# DELIVERABLES
1. Full source code with a README (install via about:debugging, build commands, architecture explanation, threat model, known limitations compared to Brave's native implementation).
2. `manifest.json` with minimal permissions (storage, scripting, webRequest, webRequestBlocking if MV2, privacy, `<all_urls>`).
3. Signed-ready build via `web-ext build`, with lint passing (`web-ext lint`).
4. A CHANGELOG and an ARCHITECTURE.md describing each farbling module and the noise strategy used.

# WORKING INSTRUCTIONS
- Plan first: produce an implementation plan and task list before coding.
- Build incrementally: engine and canvas first, test, then audio, WebGL, navigator, etc.
- After each module, run the tests and fix failures before moving on.
- Be explicit about anything an extension cannot do compared to a native browser implementation (e.g., TLS/JA3 fingerprints, network-level stack fingerprinting, early-startup timing) and document those gaps honestly in the README.
