# Farble — Fingerprint Randomization for Firefox

**Farble** is a Firefox 128+ WebExtension (Manifest V3 primary, Manifest V2 fallback) that replicates Brave Browser's fingerprint randomization (*farbling*) system. It generates **per-session, per-site deterministic fingerprints** that stay stable within a session on a given top-level site (`eTLD+1`)—preventing site breakage—while remaining unlinkable across different sites and across browser restarts or user-triggered identity rotations.

Zero remote code, zero external network requests, zero telemetry.

---

## Features

- **Ephemeral Session Identity**: Generates a 32-byte random session secret in `browser.storage.session` (never written to disk). Rotates automatically on browser restart or on demand via **New Identity**.
- **Top-Level eTLD+1 Seed Derivation**: Computes `HMAC-SHA256(sessionSecret, "farble:site:" + topLevelETldPlusOne)` using an offline Public Suffix List (`src/shared/psl.ts`). Third-party iframes inherit the top-level site's seed so embedded trackers cannot correlate users across sites.
- **Independent Per-API PRNG Streams**: Uses an `sfc32` PRNG seeded via synchronous `HMAC-SHA256` sub-keys (`farble:sub:<api>`) so perturbation in one API never correlates with another.
- **13 Protection Modules**: Canvas, WebGL/WebGL2, AudioContext, Navigator (+ HTTP `User-Agent`/`Accept-Language` header rewriting), Screen & Window, Fonts & Layout, Performance/Date Timing, Speech Synthesis, Battery API, Media Devices, Network Info, WebRTC (`webRTCIPHandlingPolicy` + SDP/ICE sanitization), and opt-in Timezone & Intl.
- **Three Per-Site Protection Levels**: `Off`, `Standard` (subtle noise, high compatibility), and `Strict` (aggressive spoofing and blocking), with a built-in compatibility allowlist for banking, video conferencing, and CAPTCHA endpoints.
- **Anti-Detection Hardening**: Proxy-based hooking with `Function.prototype.toString` (`[native code]`) preservation, `Error.prototype.stack` frame sanitization, synchronous `HTMLIFrameElement.contentWindow`/`contentDocument` + `MutationObserver` race protection, and `Worker`/`SharedWorker` Blob prelude injection.
- **Conflict Detection**: Detects Firefox's built-in `privacy.resistFingerprinting` (`RFP`) preference and alerts the user when both are enabled.

See [ARCHITECTURE.md](ARCHITECTURE.md) for a module-by-module breakdown of every hook and noise algorithm.

---

## Installation (via `about:debugging`)

1. **Build the extension** (or use the pre-built `dist/` folder):
   ```bash
   bun run build
   ```
   *(For older/MV2-only environments, run `bun run build:mv2` to build into `dist-mv2/`.)*
2. Open Firefox (128+) and navigate to `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…**.
4. Select `dist/manifest.json` (or `web-ext-artifacts/farble-1.0.0-mv3.zip`).
5. Pin the **Farble** shield icon in the toolbar to inspect farbled API counts, switch between `Off` / `Standard` / `Strict`, toggle individual modules per site, or click **New Identity**.

---

## Build, Lint, Package, and Test Commands

All scripts are defined in [package.json](package.json):

| Command | Description |
|---|---|
| `bun run build` | Build MV3 bundle into `dist/` |
| `bun run build:mv2` | Build MV2 fallback bundle into `dist-mv2/` |
| `bun run build:all` | Build both `dist/` (MV3) and `dist-mv2/` (MV2) |
| `bun run package` | Build MV3 and package `web-ext-artifacts/farble-1.0.0-mv3.zip` |
| `bun run lint:ext` | Run `web-ext lint` against `dist/` |
| `bun run build:web-ext` | Build signed-ready `.zip` artifact via `web-ext build` |
| `bun test tests/unit` | Run unit tests for engine, PRNG, PSL, anti-detection, and all 13 modules |
| `bun run test:e2e` | Run Playwright Firefox E2E tests (`tests/e2e/farble.spec.ts`) |

---

## Architecture Overview

1. **Background (`src/background/index.ts`)**: Holds the 32-byte `sessionSecret` in `browser.storage.session`, derives site seeds, enforces `browser.privacy.network.webRTCIPHandlingPolicy`, checks `privacy.resistFingerprinting`, manages versioned settings/allowlists, and rewrites `User-Agent` (Strict) and `Accept-Language` via `webRequest.onBeforeSendHeaders`.
2. **Isolated-World Bridge (`src/content/bridge.ts`)**: Runs at `document_start` across all frames (`all_frames: true`, `match_about_blank: true`), fetches the top-level site seed via `browser.runtime.sendMessage`, and passes it to the main world over `window.postMessage` protected by a one-time 16-byte nonce. In MV2 builds, it also injects `content/main-world.js`.
3. **Main-World Injector (`src/content/main-world.ts`)**: Runs at `document_start` in `"world": "MAIN"` with zero exposed globals, installs `Function.prototype.toString` and `Error.prototype.stack` hardening, attaches all 13 modules backed by `MutableFarbleContext`, guards dynamic `<iframe>` creation, and wraps `Worker` / `SharedWorker` constructors with `src/content/worker-prelude.ts`.

---

## Threat Model

### What Farble Protects Against
- **Stateless cross-site browser fingerprinting**: Sites on different `eTLD+1` domains observe unlinkable Canvas, WebGL, Audio, Font/Rect, Screen, Hardware, MediaDevice, and Speech fingerprints.
- **Cross-session tracking**: Restarting Firefox or clicking **New Identity** rotates the session secret, invalidating all previously derived per-site fingerprints.
- **Third-party tracker correlation via iframes**: Embedded third-party frames receive the **top-level document's** `eTLD+1` seed, preventing an ad/analytics iframe embedded on `site-a.com` and `site-b.com` from computing the same device fingerprint across both publishers.
- **Naive hook detection**: `Function.prototype.toString` masking (`[native code]`), descriptor preservation, and `Error.prototype.stack` sanitization resist common script-level integrity probes.

### Out-of-Scope / Non-Goals
- **Stateful tracking**: Cookies, `localStorage`, IndexedDB, cache partitioning, or account logins (use Firefox Enhanced Tracking Protection / Containers alongside Farble).
- **IP-level tracking**: Use a VPN or Tor if IP unlinkability is required.
- **Targeted browser exploitation or nation-state adversaries** analyzing subtle C++-level execution side channels.

---

## Known Limitations vs. Brave's Native Implementation

Because Farble operates as a WebExtension rather than compiled into the browser engine (like Brave's C++/Blink `FarblingService`), the following gaps exist:

1. **TLS / JA3 / JA4 & HTTP/2 / QUIC Fingerprinting**: An extension cannot alter NSS/BoringSSL ClientHello cipher suites, ALPN, extensions, or HTTP/2 `SETTINGS` frames. Network-level TLS fingerprints remain those of standard Firefox 128+.
2. **TCP/IP Stack & Passive Network Fingerprinting**: OS-level TCP window sizes, TTL, and congestion-control signatures are outside WebExtension control.
3. **Early-Startup Async Handshake Window**: `world: "MAIN"` hooks install synchronously at `document_start`, *before* page scripts run, but the per-site seed arrives asynchronously via `bridge.ts -> background -> postMessage`. If an inline `<script>` executes synchronously in the very first microtask before the seed message lands, hooks temporarily pass through until the seed arrives (usually `< 5 ms`, after which `MutableFarbleContext` binds the seed and invalidates caches). Native Brave injects the per-site key directly into the renderer process before document parsing begins.
4. **ServiceWorker Process Isolation**: Extension content scripts cannot intercept `ServiceWorker` globals running in a background thread loaded from an HTTP response. `Worker` and `SharedWorker` are covered via constructor Blob wrapping (subject to page `worker-src blob:` CSP), whereas `ServiceWorker` scripts fetched from origin servers are not rewritten.
5. **CSS Media Queries & System Colors**: CSS-only probes (e.g., `@media (prefers-color-scheme)`, `@media (device-width)`, system font metrics inside pure CSS without JS measurement) are not altered by JS API hooks.
6. **Sub-pixel Font Rasterization Differences in SVG / Canvas Text**: While 2D canvas readbacks and DOM rect APIs are farbled, native Blink-level Skia glyph-hinting randomization is deeper than what JS wrappers can reach.
7. **Deep Realm / `iframe` Prototype Forensics**: Determined fingerprinters using freshly created cross-realm frames or `Object.getOwnPropertyDescriptor` prototype-chain timing checks can occasionally detect Proxy-wrapped methods via micro-benchmarking (`performance.now()` clamping mitigates timing attacks, though JS-proxy overhead remains slightly higher than native C++).

---

## Compatibility & `privacy.resistFingerprinting`

- **Do not combine Farble with `privacy.resistFingerprinting` (`RFP`)**: Firefox's `RFP` forces fixed spoofed values (e.g., UTC timezone, letterboxed window sizes, uniform canvas blocking/randomization) that override or conflict with Farble's per-site farbled values, creating an anomalous hybrid fingerprint. Farble checks `browser.privacy.websites.resistFingerprinting` on startup and displays a warning banner in both the Popup and Options pages if `RFP` is enabled.
- **Compatibility Allowlist**: Common banking, video-call, and CAPTCHA hosts (e.g., `*.chase.com:standard`, `www.google.com/recaptcha:standard`, `challenges.cloudflare.com:standard`, `meet.google.com:standard`, `zoom.us:standard`, `figma.com:standard`) are capped to `Standard` mode by default so WebGL, WebRTC, and Canvas editors continue working. Users can edit the allowlist or override any domain in the Popup or Options UI.

---

## Manual Validation Checklist

Test Farble in Firefox (`about:debugging`) against standard fingerprinting test suites under both **Standard** and **Strict** modes:

| Test Suite | What to Check | Expected Result (**Standard**) | Expected Result (**Strict**) |
|---|---|---|---|
| **EFF Cover Your Tracks** (`coveryourtracks.eff.org`) | Canvas, WebGL, Audio, Fonts, Screen, Navigator | Randomized Canvas/WebGL/Audio hashes that stay **identical on reload** for `eff.org`, but **differ** from other sites and change after **New Identity**. | Aggressive spoofing: `WEBGL_debug_renderer_info` blocked, UA/platform/oscpu spoofed to profile pool, `document.fonts.check` restricted to web-safe fonts. |
| **BrowserLeaks — Canvas** (`browserleaks.com/canvas`) | Signature / Hash | Stable signature across reloads on `browserleaks.com`; different signature after **New Identity**; subtle pixel LSB noise invisible to the eye. | Same plus perturbed `TextMetrics` (`measureText`) and `isPointInPath`. |
| **BrowserLeaks — WebGL** (`browserleaks.com/webgl`) | Unmasked Vendor/Renderer, Extensions, Image Hash | Spoofed vendor/renderer from `GPU_POOL`, shuffled extension list, farbled `readPixels` hash. | `WEBGL_debug_renderer_info` returns `null` / empty strings, uncommon extensions dropped, `getShaderPrecisionFormat` perturbed. |
| **BrowserLeaks — Audio** (`browserleaks.com/audio`) | AudioContext / Oscillator hash | Unique per-session/per-site audio fingerprint (`±1e-7` noise), consistent on reload, changes on **New Identity**. | Same deterministic audio noise; consistent between `getChannelData` and `copyFromChannel`. |
| **BrowserLeaks — Fonts** (`browserleaks.com/fonts`) | Font enumeration via JS metrics & FontFaceSet | Sub-pixel noise on `getBoundingClientRect` / `offsetWidth` perturbs metric-based font detection while keeping layout usable. | `document.fonts.check` returns `false` for non-web-safe local fonts, collapsing detectable local font list. |
| **BrowserLeaks — WebRTC** (`browserleaks.com/webrtc`) | Local IP / mDNS leak check | `webRTCIPHandlingPolicy = default_public_interface_only` + SDP/ICE sanitizer strips `10.x`, `172.16-31.x`, `192.168.x`, `127.x`, and `.local` candidates. | Same + randomized candidate ports (`10000..60000`). |
| **FingerprintJS Demo** (`fingerprint.com/demo`) | Visitor ID stability & cross-site | Visitor ID stays stable on reload, changes after **New Identity**. | Visitor ID changes significantly due to UA/WebGL/Font strict rules. |
| **CreepJS** (`abrahamjuliot.github.io/creepjs`) | Lies / Stealth detection & FP ID | Hooked methods report `[native code]` via `Function.prototype.toString`; no `moz-extension://` stack traces leaked. | Expect strict UA/platform/screen mismatches to be flagged as intentional spoofing/lies if CSS/TLS signals differ from spoofed OS profile. |
| **AmIUnique** (`amiunique.org`) | HTTP headers vs JS attributes | `Accept-Language` header matches `navigator.languages`; `navigator.hardwareConcurrency` and `deviceMemory` normalized. | `User-Agent` HTTP header matches spoofed `navigator.userAgent`, `platform`, and `oscpu`. |
