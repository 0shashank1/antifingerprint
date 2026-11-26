import { describe, expect, test } from 'bun:test';
import {
  patchToString,
  hookMethod,
  hookGetter,
  cleanStackString,
} from '../../src/shared/hooks';
import { createStaticContext } from '../../src/content/context';
import { initCanvas } from '../../src/content/modules/canvas';
import { initWebGL } from '../../src/content/modules/webgl';
import { initAudio } from '../../src/content/modules/audio';
import { initNavigator } from '../../src/content/modules/navigator';
import { initScreen } from '../../src/content/modules/screen';
import { initFonts } from '../../src/content/modules/fonts';
import { initTiming } from '../../src/content/modules/timing';
import { initSpeech } from '../../src/content/modules/speech';
import { initBattery } from '../../src/content/modules/battery';
import { initMediaDevices } from '../../src/content/modules/media-devices';
import { initConnection } from '../../src/content/modules/connection';
import { initWebRTC } from '../../src/content/modules/webrtc';
import { initTimezone } from '../../src/content/modules/timezone';
import { buildWorkerPrelude } from '../../src/content/worker-prelude';

const SEED_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SEED_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

describe('Anti-Detection Hardening', () => {
  test('Function.prototype.toString returns native code for hooked methods & getters', () => {
    patchToString();
    class FakeTarget {
      greet(a: number, b: number) { return a + b; }
      get val() { return 42; }
    }
    hookMethod(FakeTarget.prototype, 'greet', (orig, thisArg, args) => orig.apply(thisArg, args) + 1);
    hookGetter(FakeTarget.prototype, 'val', () => 99);

    const inst = new FakeTarget();
    expect(inst.greet(1, 2)).toBe(4);
    expect(inst.val).toBe(99);
    expect(FakeTarget.prototype.greet.name).toBe('greet');
    expect(FakeTarget.prototype.greet.length).toBe(2);
    expect(Function.prototype.toString.call(FakeTarget.prototype.greet)).toBe(
      'function greet() { [native code] }'
    );
    const desc = Object.getOwnPropertyDescriptor(FakeTarget.prototype, 'val')!;
    expect(Function.prototype.toString.call(desc.get!)).toBe(
      'function get val() { [native code] }'
    );
    expect(Function.prototype.toString.toString()).toBe('function toString() { [native code] }');
  });

  test('cleanStackString strips moz-extension and chrome-extension frames', () => {
    const raw = [
      'Error: boom',
      '    at pageFn (https://example.com/app.js:10:5)',
      '    at hooked (moz-extension://abc-123/content/main-world.js:55:12)',
      '    at other (chrome-extension://xyz/script.js:1:1)',
    ].join('\n');
    const cleaned = cleanStackString(raw);
    expect(cleaned).toContain('https://example.com/app.js');
    expect(cleaned).not.toContain('moz-extension://');
    expect(cleaned).not.toContain('chrome-extension://');
  });
});

describe('Farbling Modules', () => {
  function createMockCanvasEnv(seed: string, level: 'standard' | 'strict' = 'standard') {
    class MockImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, w: number, h: number) {
        this.data = data;
        this.width = w;
        this.height = h;
      }
    }

    function makeBacking() {
      // 10x10 canvas: first pixel transparent (alpha=0), rest opaque (rgba=100,120,140,255)
      const buf = new Uint8ClampedArray(10 * 10 * 4);
      for (let i = 4; i < buf.length; i += 4) {
        buf[i] = 100;
        buf[i + 1] = 120;
        buf[i + 2] = 140;
        buf[i + 3] = 255;
      }
      return buf;
    }

    class MockCtx2D {
      canvas: any;
      constructor(canvas: any) { this.canvas = canvas; }
      fillRect() { /* draw */ }
      getImageData(_sx: number, _sy: number, w: number, h: number) {
        return new MockImageData(new Uint8ClampedArray(this.canvas._backing), w, h);
      }
      putImageData(img: MockImageData) {
        this.canvas._backing.set(img.data);
      }
      measureText() {
        return {
          width: 50,
          actualBoundingBoxLeft: 1,
          actualBoundingBoxRight: 49,
          actualBoundingBoxAscent: 10,
          actualBoundingBoxDescent: 2,
        };
      }
      isPointInPath() { return true; }
    }

    class MockHTMLCanvasElement {
      width = 10;
      height = 10;
      _backing = makeBacking();
      private _ctx: MockCtx2D | null = null;
      getContext(type: string) {
        if (type !== '2d') return null;
        if (!this._ctx) this._ctx = new MockCtx2D(this);
        return this._ctx;
      }
      toDataURL() {
        return 'data:image/png;base64,' + Buffer.from(this._backing).toString('base64');
      }
      toBlob(cb: (b: Blob | null) => void) {
        cb(new Blob([this.toDataURL()], { type: 'image/png' }));
      }
    }

    const win: any = {
      ImageData: MockImageData,
      CanvasRenderingContext2D: MockCtx2D,
      HTMLCanvasElement: MockHTMLCanvasElement,
      document: {
        createElement: () => new MockHTMLCanvasElement(),
      },
    };
    const ctx = createStaticContext(seed, level);
    initCanvas(ctx, win);
    return { win, ctx };
  }

  test('Canvas farbling is stable per seed, skips alpha=0, does not mutate source, and differs across seeds', () => {
    const envA = createMockCanvasEnv(SEED_A);
    const cA = new envA.win.HTMLCanvasElement();
    const urlA1 = cA.toDataURL();
    const urlA2 = cA.toDataURL();
    expect(urlA1).toBe(urlA2);

    // Original canvas backing buffer remains completely untouched
    expect(cA._backing[4]).toBe(100);
    expect(cA._backing[5]).toBe(120);

    const imgData = cA.getContext('2d').getImageData(0, 0, 10, 10);
    // Transparent pixel (0..3) untouched
    expect(imgData.data[0]).toBe(0);
    expect(imgData.data[3]).toBe(0);

    const envB = createMockCanvasEnv(SEED_B);
    const cB = new envB.win.HTMLCanvasElement();
    const urlB = cB.toDataURL();
    expect(urlA1).not.toBe(urlB);
  });

  test('Canvas strict mode perturbs measureText width deterministically', () => {
    const env1 = createMockCanvasEnv(SEED_A, 'strict');
    const env2 = createMockCanvasEnv(SEED_B, 'strict');
    const m1 = new env1.win.HTMLCanvasElement().getContext('2d').measureText('hello');
    const m2 = new env2.win.HTMLCanvasElement().getContext('2d').measureText('hello');
    expect(m1.width).not.toBe(50);
    expect(m1.width).not.toBe(m2.width);
  });

  test('WebGL farbling spoofs vendor/renderer, shuffles extensions, and blocks debug info in strict', () => {
    class MockWebGL {
      readPixels(_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, buf: Uint8Array) {
        buf.fill(128);
      }
      getParameter(p: number) {
        if (p === 0x0d33) return 16384;
        if (p === 0x0d3a) return new Int32Array([16384, 16384]);
        return 'REAL';
      }
      getExtension(name: string) { return { name }; }
      getSupportedExtensions() {
        return ['EXT_a', 'EXT_b', 'EXT_float_blend', 'OES_fbo_render_mipmap'];
      }
      getShaderPrecisionFormat() { return { rangeMin: 127, rangeMax: 127, precision: 23 }; }
    }

    const winStd: any = { WebGLRenderingContext: MockWebGL, Int32Array };
    initWebGL(createStaticContext(SEED_A, 'standard'), winStd);
    const glStd = new MockWebGL();
    expect(glStd.getParameter(0x9245)).not.toBe('REAL');
    const px = new Uint8Array(64);
    glStd.readPixels(0, 0, 4, 4, 0, 0, px);
    expect(px.some((v) => v !== 128)).toBe(true);

    class MockWebGLStrict {
      readPixels(_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, buf: Uint8Array) {
        buf.fill(128);
      }
      getParameter(p: number) {
        if (p === 0x0d33) return 16384;
        if (p === 0x0d3a) return new Int32Array([16384, 16384]);
        return 'REAL';
      }
      getExtension(name: string) { return { name }; }
      getSupportedExtensions() {
        return ['EXT_a', 'EXT_b', 'EXT_float_blend', 'OES_fbo_render_mipmap'];
      }
      getShaderPrecisionFormat() { return { rangeMin: 127, rangeMax: 127, precision: 23 }; }
    }
    const winStrict: any = { WebGLRenderingContext: MockWebGLStrict, Int32Array };
    initWebGL(createStaticContext(SEED_A, 'strict'), winStrict);
    const glStrict = new winStrict.WebGLRenderingContext();
    expect(glStrict.getExtension('WEBGL_debug_renderer_info')).toBeNull();
    expect(glStrict.getParameter(0x9245)).toBe('');
  });

  test('Audio farbling adds ±1e-7 noise, skips zero samples, and caches per channel', async () => {
    class MockAudioBuffer {
      numberOfChannels = 1;
      private buf = new Float32Array([0, 0.5, -0.25, 0.8]);
      getChannelData() { return new Float32Array(this.buf); }
      copyFromChannel(dest: Float32Array) { dest.set(this.buf); }
    }
    class MockOfflineAudioContext {
      startRendering() { return Promise.resolve(new MockAudioBuffer()); }
    }
    const win: any = {
      AudioBuffer: MockAudioBuffer,
      OfflineAudioContext: MockOfflineAudioContext,
    };
    initAudio(createStaticContext(SEED_A, 'standard'), win);

    const ab = new MockAudioBuffer();
    const d1 = ab.getChannelData();
    const d2 = ab.getChannelData();
    expect(d1[0]).toBe(0); // Silence untouched
    expect(Math.abs(d1[1] - 0.5)).toBeGreaterThan(0);
    expect(Math.abs(d1[1] - 0.5)).toBeLessThan(1e-6);
    expect(Array.from(d1)).toEqual(Array.from(d2));

    // copyFromChannel after getChannelData must match getChannelData (no double-farbling)
    const copied = new Float32Array(4);
    ab.copyFromChannel(copied, 0);
    expect(Array.from(copied)).toEqual(Array.from(d1));

    const rendered = await new MockOfflineAudioContext().startRendering();
    expect(rendered.getChannelData()[0]).toBe(0);
    expect(rendered.getChannelData()[1]).not.toBe(0.5);
  });

  test('Navigator, Screen, Fonts, Timing, Speech, Battery, MediaDevices, Connection, WebRTC, Timezone', async () => {
    class MockNav {
      get hardwareConcurrency() { return 16; }
      get deviceMemory() { return 16; }
      get languages() { return ['de-DE']; }
      get language() { return 'de-DE'; }
      get plugins() { return []; }
      get mimeTypes() { return []; }
      get userAgent() { return 'RealUA'; }
      get platform() { return 'RealPlat'; }
      get appVersion() { return 'RealApp'; }
      get oscpu() { return 'RealOS'; }
      get userAgentData() { return undefined; }
      getBattery() { return Promise.resolve({ level: 0.42 }); }
    }
    class MockScreen {
      get width() { return 1234; }
      get height() { return 777; }
      get availWidth() { return 1234; }
      get availHeight() { return 777; }
      get colorDepth() { return 30; }
      get pixelDepth() { return 30; }
    }
    class MockElement {
      tagName = 'SPAN';
      textContent = 'Helvetica test';
      getBoundingClientRect() { return { x: 0, y: 0, width: 100, height: 20 }; }
      getClientRects() { return [{ x: 0, y: 0, width: 100, height: 20 }]; }
    }
    class MockHTMLElement extends MockElement {
      get offsetWidth() { return 100; }
      get offsetHeight() { return 20; }
    }
    class MockMediaDevices {
      async enumerateDevices() {
        return [{ deviceId: 'real-mic-1', kind: 'audioinput', label: 'Real Mic', groupId: 'grp1' }];
      }
    }
    class MockPeer {
      onicecandidate: any = null;
      get localDescription() { return { sdp: 'a=candidate:1 1 udp 1 192.168.1.55 5000 typ host\r\n' }; }
      async createOffer() { return { sdp: 'c=IN IP4 10.0.0.5\r\na=candidate:1 1 udp 1 192.168.1.55 5000 typ host\r\n' }; }
      async createAnswer() { return { sdp: '' }; }
      addEventListener() {}
    }

    const win: any = {
      Navigator: MockNav,
      navigator: new MockNav(),
      Screen: MockScreen,
      screen: new MockScreen(),
      devicePixelRatio: 3,
      outerWidth: 1200,
      outerHeight: 800,
      screenX: 17,
      screenY: 23,
      Element: MockElement,
      HTMLElement: MockHTMLElement,
      DOMRect: class { constructor(public x: number, public y: number, public width: number, public height: number) {} },
      Performance: class { now() { return 123.456789; } get timeOrigin() { return 1700000000123.456; } },
      Date: class extends Date {},
      SpeechSynthesis: class { getVoices() { return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; } },
      MediaDevices: MockMediaDevices,
      RTCPeerConnection: MockPeer,
      Intl: { DateTimeFormat: Intl.DateTimeFormat },
      document: {
        fonts: { check: () => true },
      },
    };
    Object.defineProperty(win, 'devicePixelRatio', { get: () => 3, configurable: true });
    Object.defineProperty(win, 'outerWidth', { get: () => 1200, configurable: true });
    Object.defineProperty(win, 'outerHeight', { get: () => 800, configurable: true });
    Object.defineProperty(win, 'screenX', { get: () => 17, configurable: true });
    Object.defineProperty(win, 'screenY', { get: () => 23, configurable: true });

    const ctx = createStaticContext(SEED_A, 'strict', { timezone: true });
    initNavigator(ctx, win);
    initScreen(ctx, win);
    initFonts(ctx, win);
    initTiming(ctx, win);
    initSpeech(ctx, win);
    initBattery(ctx, win);
    initMediaDevices(ctx, win);
    initConnection(ctx, win);
    initWebRTC(ctx, win);
    initTimezone(ctx, win);

    const nav = new win.Navigator();
    expect([2, 4, 6, 8]).toContain(nav.hardwareConcurrency);
    expect([2, 4, 8]).toContain(nav.deviceMemory);
    expect(nav.userAgent).not.toBe('RealUA');

    const scr = new win.Screen();
    expect(scr.colorDepth).toBe(24);
    expect(win.screenX % 10).toBe(0);

    const el = new win.HTMLElement();
    expect(el.getBoundingClientRect().width).not.toBe(100);
    expect(win.document.fonts.check('16px "NonExistentFont"')).toBe(false);
    expect(win.document.fonts.check('16px Arial')).toBe(true);

    const perf = new win.Performance();
    const t = perf.now();
    expect(Math.round(t * 10)).toBeCloseTo(t * 10, 5);

    const voices = new win.SpeechSynthesis().getVoices();
    expect(voices.length).toBeLessThanOrEqual(5);

    const devs = await new win.MediaDevices().enumerateDevices();
    expect(devs[0].label).toBe('');
    expect(devs[0].deviceId).not.toBe('real-mic-1');

    const offer = await new win.RTCPeerConnection().createOffer();
    expect(offer.sdp).not.toContain('10.0.0.5');
    expect(offer.sdp).not.toContain('192.168.1.55');

    const fmt = new win.Intl.DateTimeFormat('en-US');
    expect(fmt.resolvedOptions().timeZone).toBeTruthy();
  });

  test('Worker prelude executes cleanly and produces site-consistent navigator values', () => {
    const prelude = buildWorkerPrelude(SEED_A, 'strict', {
      canvas: true,
      webgl: true,
      navigator: true,
      timing: true,
    });
    expect(prelude.length).toBeGreaterThan(200);

    class MockWorkerNav {
      get hardwareConcurrency() { return 16; }
      get languages() { return ['fr-FR']; }
      get language() { return 'fr-FR'; }
      get userAgent() { return 'RealWorkerUA'; }
      get platform() { return 'Real'; }
      get appVersion() { return 'Real'; }
    }
    const navInst = new MockWorkerNav();
    const run = new Function('WorkerNavigator', 'self', prelude);
    run(MockWorkerNav, { navigator: navInst });
    expect([2, 4, 6, 8]).toContain(navInst.hardwareConcurrency);
    expect(navInst.userAgent).not.toBe('RealWorkerUA');
  });
});
