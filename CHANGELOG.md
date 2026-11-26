# Changelog

All notable changes to **Farble** will be documented in this file.

## [1.0.0] - 2026-11-26

### Added
- **Core Farbling Engine**:
  - Ephemeral 32-byte session secret generated on browser startup and stored in `browser.storage.session` (with "New Identity" rotation).
  - Per-site seed derivation via `HMAC-SHA256(sessionSecret, topLevel eTLD+1)` using an offline Public Suffix List (`src/shared/psl.ts`), ensuring third-party iframes share the top-level frame's seed.
  - Deterministic `sfc32` PRNG with synchronous pure-JS `HMAC-SHA256` sub-seed derivation (`src/shared/prng.ts`).
  - Three per-site protection levels (`off`, `standard`, `strict`) with versioned settings schema (`v1`) and migration.
  - Built-in compatibility allowlist (`:standard` and `:off` caps) plus user-editable allowlist and per-site overrides.
- **13 Farbling Modules**:
  - Canvas (`toDataURL`, `toBlob`, `getImageData`, `OffscreenCanvas.convertToBlob`; Strict `measureText` & `isPointInPath`)
  - WebGL / WebGL2 (`readPixels`, `getParameter`, `getSupportedExtensions`, `getShaderPrecisionFormat`, Strict `WEBGL_debug_renderer_info` blocking)
  - Audio (`getChannelData`, `copyFromChannel`, `AnalyserNode` float/byte methods, `OfflineAudioContext.startRendering`)
  - Navigator (`hardwareConcurrency`, `deviceMemory`, `plugins`/`mimeTypes`, `languages`, Strict coherent `userAgent`/`platform`/`appVersion`/`oscpu`/`userAgentData` + HTTP header rewriting)
  - Screen & Window (`screen` metrics, `devicePixelRatio`, `outerWidth`/`outerHeight`, `screenX`/`screenY`)
  - Fonts & Layout (`getBoundingClientRect`, `getClientRects`, `offsetWidth`/`offsetHeight`, Strict `document.fonts.check`)
  - Timing (`performance.now`, `performance.timeOrigin`, `Date.now` clamping + Strict monotonic jitter)
  - Speech Synthesis (`speechSynthesis.getVoices`)
  - Battery API (`navigator.getBattery`)
  - Media Devices (`mediaDevices.enumerateDevices` ID hashing & label stripping)
  - Network Information (`navigator.connection` normalization)
  - WebRTC (`webRTCIPHandlingPolicy` enforcement + SDP/ICE candidate sanitization)
  - Timezone & Intl (opt-in `getTimezoneOffset` and `Intl.DateTimeFormat` spoofing)
- **Anti-Detection & Frame/Worker Coverage**:
  - `document_start` injection in `MAIN` world (`all_frames: true`, `match_about_blank: true`), plus MV2 `<script>` fallback injection.
  - `Function.prototype.toString` Proxy masking (`[native code]`) and `Error.prototype.stack` extension-frame sanitization.
  - Synchronous `HTMLIFrameElement.contentWindow` / `contentDocument` hooks and `MutationObserver` for dynamic iframe race protection.
  - `Worker` and `SharedWorker` constructor wrapping with a self-contained farbling prelude.
- **UI & Build System**:
  - Popup shield UI with dark/light theme, live API call counters, per-site module toggles, New Identity rotation, and broken-site reporting.
  - Options page with global defaults, module toggles, allowlist management, site overrides table, JSON import/export, and `privacy.resistFingerprinting` conflict detection.
  - Dual MV3 (`dist/`) and MV2 (`dist-mv2/`) build pipeline with `web-ext` linting and zip packaging.
  - Unit test suite (`tests/unit`) and Playwright Firefox E2E test harness (`tests/e2e`).
