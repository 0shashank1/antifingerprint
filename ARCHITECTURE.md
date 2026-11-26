# Farble Architecture

This document describes the architecture of **Farble**, its cryptographic seed pipeline, anti-detection hardening, and the exact farbling strategy used by each of the 13 protection modules.

---

## 1. High-Level Architecture

Farble separates privileged state (the ephemeral session secret, persistent settings, and HTTP header rewriting) from untrusted web page contexts (`world: "MAIN"`).

```text
+-------------------------------------------------------------------+
| Background Script (src/background/index.ts)                       |
|  - 32-byte session secret in browser.storage.session              |
|  - Settings & schema migration in browser.storage.local           |
|  - Site seed derivation: HMAC-SHA256(secret, "farble:site:" + eTLD+1)
|  - webRequest.onBeforeSendHeaders (User-Agent, Accept-Language)   |
|  - privacy.network.webRTCIPHandlingPolicy & RFP conflict check    |
+-------------------------^-----------------------------------------+
                          | browser.runtime.sendMessage
+-------------------------v-----------------------------------------+
| Isolated-World Bridge (src/content/bridge.ts)                     |
|  - Runs at document_start in ISOLATED world (all_frames)          |
|  - Generates 16-byte cryptographic handshake nonce                |
|  - In MV2 fallback builds, injects content/main-world.js <script> |
|  - Forwards seed & stats via window.postMessage + nonce check     |
+-------------------------^-----------------------------------------+
                          | window.postMessage (nonce-verified)
+-------------------------v-----------------------------------------+
| Main-World Injector (src/content/main-world.ts)                   |
|  - Runs at document_start in MAIN world (zero globals exposed)    |
|  - Installs Function.prototype.toString & Error.stack sanitizer   |
|  - Installs all 13 modules on MutableFarbleContext                |
|  - Guards iframe.contentWindow/contentDocument + MutationObserver |
|  - Wraps Worker & SharedWorker constructors with worker-prelude   |
+-------------------------------------------------------------------+
```

### Core Components

| Component | File | Responsibility |
|---|---|---|
| Session & Seed Engine | [src/background/index.ts](src/background/index.ts), [src/shared/hmac.ts](src/shared/hmac.ts) | Generates a 32-byte random token on startup (`browser.storage.session`), derives `HMAC-SHA256(secret, "farble:site:" + eTLD+1)` using the top-level frame's eTLD+1 so third-party iframes share the top-level site's seed. |
| Public Suffix List | [src/shared/psl.ts](src/shared/psl.ts) | Self-contained offline eTLD+1 extractor covering multi-label ccTLDs (e.g., `co.uk`, `com.au`, `co.jp`) and hosting suffixes (`github.io`, `blogspot.com`, `vercel.app`), plus IP and `localhost` handling. |
| PRNG & Sync HMAC | [src/shared/prng.ts](src/shared/prng.ts) | Deterministic `sfc32` PRNG (16-step warmup) with synchronous pure-JS `hmacSha256Sync` for deriving independent per-API sub-seeds (`farble:sub:<name>`) without async WebCrypto delays in main-world hooks. |
| Anti-Detection Hooks | [src/shared/hooks.ts](src/shared/hooks.ts) | Proxy-based `hookMethod`, `hookGetter`, `hookProperty`, and `hookConstructor`. Patches `Function.prototype.toString` to return `[native code]` strings and sanitizes `Error.prototype.stack` to strip `moz-extension://` and `chrome-extension://` frames. |
| Reactive Context | [src/content/context.ts](src/content/context.ts) | `MutableFarbleContext` lets all 13 hooks install synchronously at `document_start` and bind to the site seed as soon as the handshake completes, tracking `seedGeneration` for cache invalidation on "New Identity". |
| Worker Prelude | [src/content/worker-prelude.ts](src/content/worker-prelude.ts) | Generates a self-contained IIFE prepended to Blob-wrapped `Worker` and `SharedWorker` scripts, enforcing matching Navigator, OffscreenCanvas, WebGL, Timing, NetworkInformation, and Timezone values plus `Function.prototype.toString` hardening. |
| Allowlist & Profiles | [src/shared/allowlist.ts](src/shared/allowlist.ts), [src/shared/profiles.ts](src/shared/profiles.ts) | Evaluates built-in/user allowlist rules (`:standard` cap vs `:off`) and provides coherent `BROWSER_PROFILES` shared between `navigator` hooks and HTTP header rewriting. |
| UI (Popup & Options) | [src/popup/popup.ts](src/popup/popup.ts), [src/options/options.ts](src/options/options.ts) | Per-site shield toggle (`off` / `standard` / `strict`), live farbled API counters, per-module toggles, New Identity rotation, broken-site reporting, JSON import/export, and RFP conflict detection. |

---

## 2. Protection Levels & Precedence

Farble supports three protection levels per site:
1. **`off`**: Hooks become pass-throughs (returning unperturbed values); HTTP header rewriting is skipped for the site.
2. **`standard`** *(default)*: Subtle deterministic noise and baseline normalization designed for minimal site breakage (CAPTCHA, WebGL games, canvas editors).
3. **`strict`**: Aggressive spoofing, tighter clamping/blocking (e.g., blocking `WEBGL_debug_renderer_info`, rejecting `getBattery`, restricting `document.fonts.check`, spoofing `User-Agent` / `oscpu` / `userAgentData`).

Effective level resolution:
- Explicit per-site overrides (`siteOverrides[eTLD+1]`) take top priority.
- Otherwise, `defaultLevel` is capped by matching allowlist entries (`:standard` caps `strict` → `standard`; plain entries or `:off` lower to `off`).

---

## 3. Farbling Modules & Noise Strategies

Every module receives an independent `PRNG` stream via `ctx.getPrng(moduleName)` (`HMAC-SHA256(siteSeed, "farble:sub:" + moduleName)`), ensuring noise in one API never correlates with another.

### 3.1 Canvas (`src/content/modules/canvas.ts`)
- **Hooked APIs**: `HTMLCanvasElement.prototype.toDataURL`, `HTMLCanvasElement.prototype.toBlob`, `CanvasRenderingContext2D.prototype.getImageData`, `OffscreenCanvas.prototype.convertToBlob`; Strict also hooks `measureText` and `isPointInPath`.
- **Standard strategy**:
  - Copies pixel data into a temporary buffer/canvas (never mutating the original canvas).
  - Derives a dimension-keyed sub-seed (`px:<width>x<height>`) and selects `max(1, min(256, floor(totalPixels * 0.02)))` pixels.
  - Skips fully transparent pixels (`alpha === 0`).
  - Flips the least significant bit (XOR `1`) on a seeded 3-bit RGB channel mask (`1..7`).
  - Caches `toDataURL`, `toBlob`, and `getImageData` outputs per canvas and `seedGeneration`, invalidating on 2D drawing calls (`fillRect`, `fillText`, `drawImage`, `putImageData`, etc.).
- **Strict additions**:
  - `measureText`: wraps `TextMetrics` in a `Proxy` adding deterministic per-text deltas (`[-0.08, 0.08]` px on `width`, `[-0.04, 0.04]` px on bounding boxes).
  - `isPointInPath`: flips boolean output with 2% seeded probability per `(x, y)` coordinate.

### 3.2 WebGL / WebGL2 (`src/content/modules/webgl.ts`)
- **Hooked APIs**: `WebGLRenderingContext.prototype` & `WebGL2RenderingContext.prototype` (`readPixels`, `getParameter`, `getExtension`, `getSupportedExtensions`, `getShaderPrecisionFormat`).
- **Standard strategy**:
  - `readPixels`: flips LSBs on non-transparent pixels in the returned `Uint8Array` / `Uint16Array` / `Float32Array` buffer (same `<= 256` / 2% seeded pixel strategy).
  - `getParameter`: spoofs `UNMASKED_VENDOR_WEBGL` (`0x9245`) and `UNMASKED_RENDERER_WEBGL` (`0x9246`) from a consistent 5-GPU `GPU_POOL`; clamps `MAX_TEXTURE_SIZE` (`0x0d33`) and `MAX_VIEWPORT_DIMS` (`0x0d3a`) to a power-of-two cap (`nearestPow2`).
  - `getSupportedExtensions`: deterministically shuffles the extension array.
- **Strict additions**:
  - `getExtension('WEBGL_debug_renderer_info')` returns `null`, and `UNMASKED_VENDOR_WEBGL` / `UNMASKED_RENDERER_WEBGL` return `''`.
  - `getSupportedExtensions` drops 1–2 uncommon extensions before shuffling.
  - `getShaderPrecisionFormat` returns a `Proxy` with `[-1, 1]` integer clamping deltas on `rangeMin` / `rangeMax` (floored at 0).

### 3.3 AudioContext (`src/content/modules/audio.ts`)
- **Hooked APIs**: `AudioBuffer.prototype.getChannelData`, `copyFromChannel`, `AnalyserNode.prototype.getFloatFrequencyData`, `getByteFrequencyData`, `getFloatTimeDomainData`, `OfflineAudioContext.prototype.startRendering`.
- **Strategy**:
  - `getChannelData`: copies the underlying `Float32Array` before applying `±1e-7` relative noise (skipping `0` samples) and caches per `(AudioBuffer, channel, seedGeneration)` so repeated reads are identical and the original buffer is never mutated.
  - `copyFromChannel`: applies the identical `ch:<channel>` sub-seeded `±1e-7` noise to the copied destination array (matching `getChannelData`).
  - `AnalyserNode`: adds `±1e-7` noise to float frequency/time-domain arrays and flips LSB on ~5% of non-zero bytes in `getByteFrequencyData`.
  - `OfflineAudioContext.startRendering`: pre-populates `getChannelData` caches for all channels once rendering resolves.

### 3.4 Navigator (`src/content/modules/navigator.ts`)
- **Hooked APIs**: `hardwareConcurrency`, `deviceMemory`, `plugins`, `mimeTypes`, `languages`, `language`; Strict also hooks `userAgent`, `platform`, `appVersion`, `oscpu`, `userAgentData`.
- **Standard strategy**:
  - `hardwareConcurrency`: deterministic pick from `[2, 4, 6, 8]` capped to `realValue`.
  - `deviceMemory`: deterministic pick from `[2, 4, 8]`.
  - `plugins` & `mimeTypes`: synthetic `PluginArray` / `MimeTypeArray` containing standard `PDF Viewer` and `Firefox PDF Viewer` entries.
  - `languages` / `language`: derived from the site's selected `BrowserProfile`, matching the `Accept-Language` header rewritten by `webRequest.onBeforeSendHeaders`.
- **Strict additions**:
  - Adds `Widevine Content Decryption Module` to `plugins`.
  - Spoofs `userAgent`, `platform`, `appVersion`, `oscpu`, and `userAgentData` (`brands`, `mobile`, `platform`, `getHighEntropyValues`, `toJSON`) from `BROWSER_PROFILES`, synchronized with the `User-Agent` HTTP header.

### 3.5 Screen & Window (`src/content/modules/screen.ts`)
- **Hooked APIs**: `Screen.prototype` (`width`, `height`, `availWidth`, `availHeight`, `colorDepth`, `pixelDepth`) and `window` (`devicePixelRatio`, `outerWidth`, `outerHeight`, `screenX`, `screenY`).
- **Strategy**:
  - Picks screen dimensions from `COMMON_RESOLUTIONS` (`1920x1080`, `2560x1440`, `1366x768`, `1536x864`, `1440x900`), subtracts a seeded taskbar height (`32..48` px) for `availHeight`, and normalizes `colorDepth`/`pixelDepth` to `24`.
  - Picks `devicePixelRatio` from `[1, 1.25, 1.5, 2]`, applies `[-8, 8]` px seeded jitter to `outerWidth`/`outerHeight` (minimum `320x240`), and snaps `screenX`/`screenY` to seeded multiples of 10 (`0..80`, `0..60`).

### 3.6 Fonts & Layout (`src/content/modules/fonts.ts`)
- **Hooked APIs**: `Element.prototype.getBoundingClientRect`, `Element.prototype.getClientRects`, `HTMLElement.prototype.offsetWidth`, `offsetHeight`; Strict also hooks `FontFaceSet.prototype.check` (`document.fonts.check`).
- **Standard strategy**:
  - Targets text-measuring elements (`TEXT_TAGS` with non-empty `textContent`).
  - Derives element-stable noise from the site seed + FNV-1a hash of `tagName:textContent` (`[-0.08, 0.08]` px for `DOMRect` coordinates/dimensions; `Math.round(val + [-1, 1])` for `offsetWidth`/`offsetHeight`).
- **Strict additions**:
  - `document.fonts.check` returns `false` unless all requested font families belong to a 10-font `WEB_SAFE_FONTS` baseline (`arial`, `courier new`, `georgia`, `helvetica`, `times new roman`, `trebuchet ms`, `verdana`, `monospace`, `sans-serif`, `serif`).

### 3.7 Performance & Date Timing (`src/content/modules/timing.ts`)
- **Hooked APIs**: `Performance.prototype.now`, `Performance.prototype.timeOrigin`, `Date.now`.
- **Standard strategy**:
  - Clamps `performance.now()` and `performance.timeOrigin` to 100 µs (`0.1` ms) steps and floors `Date.now()` to whole milliseconds while enforcing monotonicity.
- **Strict additions**:
  - Adds monotonic seeded jitter (`[0, 0.1]` ms on `performance.now`, `0..2` ms on `Date.now`).

### 3.8 Speech Synthesis (`src/content/modules/speech.ts`)
- **Hooked APIs**: `SpeechSynthesis.prototype.getVoices`.
- **Strategy**:
  - Standard trims returned voices to a seeded limit of `5..10`.
  - Strict shuffles a copy of the voice list and trims to `3..5` voices.

### 3.9 Battery Status (`src/content/modules/battery.ts`)
- **Hooked APIs**: `Navigator.prototype.getBattery`.
- **Standard strategy**: resolves to a fixed neutral object (`charging: true`, `chargingTime: 0`, `dischargingTime: Infinity`, `level: 1.0`).
- **Strict strategy**: rejects with `DOMException('Battery Status API is disabled', 'NotAllowedError')` and attempts to `delete Navigator.prototype.getBattery`.

### 3.10 Media Devices (`src/content/modules/media-devices.ts`)
- **Hooked APIs**: `MediaDevices.prototype.enumerateDevices`.
- **Strategy**:
  - Replaces `deviceId` and `groupId` with `HMAC-SHA256(siteSeed, "dev:<kind>:<id>")` / `"grp:<id>"` hex digests and strips all `label` strings (`''`).
  - Strict deduplicates to at most 1 device per `kind` (`audioinput`, `videoinput`, `audiooutput`).

### 3.11 Network Information (`src/content/modules/connection.ts`)
- **Hooked APIs**: `NetworkInformation.prototype` properties / `Navigator.prototype.connection`.
- **Strategy**: normalizes `effectiveType` (`'4g'`), `downlink` (`10`), `rtt` (`50`), `saveData` (`false`), and `type` (`'wifi'`).

### 3.12 WebRTC (`src/content/modules/webrtc.ts`)
- **Hooked APIs**: `RTCPeerConnection.prototype.createOffer`, `createAnswer`, `localDescription`, `addEventListener('icecandidate')`, and `onicecandidate`.
- **Background policy**: sets `browser.privacy.network.webRTCIPHandlingPolicy = 'default_public_interface_only'`.
- **Strategy**:
  - Strips RFC 1918 private IPv4 (`10.x`, `172.16-31.x`, `192.168.x`), loopback (`127.x`), link-local (`169.254.x`), and `.local` mDNS hostnames from SDP lines (`a=candidate:`, `c=IN `, `o=`) and `RTCIceCandidate` strings (replacing with `0.0.0.0`).
  - Strict also replaces candidate port numbers with a deterministic seeded port (`10000..60000`).

### 3.13 Timezone & Intl (`src/content/modules/timezone.ts`)
- **Enabled**: **OFF by default** (opt-in in Popup or Options).
- **Hooked APIs**: `Date.prototype.getTimezoneOffset`, `Intl.DateTimeFormat` constructor, `Intl.DateTimeFormat.prototype.resolvedOptions`.
- **Strategy**: picks a deterministic timezone from a 7-entry pool (`UTC`, `Europe/London`, `Europe/Berlin`, `America/New_York`, `America/Chicago`, `America/Los_Angeles`, `Asia/Tokyo`) and keeps both `getTimezoneOffset()` and `Intl.DateTimeFormat().resolvedOptions().timeZone` consistent.
