/**
 * Screen & Window Dimensions Farbling Module
 *
 * Protects:
 * - screen.width, height, availWidth, availHeight, colorDepth, pixelDepth
 * - window.devicePixelRatio, outerWidth, outerHeight, screenX, screenY
 */
import type { FarbleContext } from '../context';
import { hookGetter } from '../../shared/hooks';

const COMMON_RESOLUTIONS: readonly [number, number][] = [
  [1920, 1080],
  [2560, 1440],
  [1366, 768],
  [1536, 864],
  [1440, 900],
];

const COMMON_DPR = [1, 1.25, 1.5, 2] as const;

export function initScreen(ctx: FarbleContext, targetWin: any = globalThis): void {
  const ScreenProto = targetWin.Screen?.prototype || targetWin.screen;

  function getSpoofedMetrics() {
    const prng = ctx.getPrng('screen');
    if (!prng) return null;
    const rng = prng.subSeed('dims');
    const [w, h] = rng.pick(COMMON_RESOLUTIONS);
    const taskbar = rng.nextInt(32, 48);
    const dpr = rng.pick(COMMON_DPR);
    const widthJitter = rng.nextInt(-8, 8);
    const heightJitter = rng.nextInt(-8, 8);
    const screenX = rng.nextInt(0, 8) * 10;
    const screenY = rng.nextInt(0, 6) * 10;
    return { w, h, taskbar, dpr, widthJitter, heightJitter, screenX, screenY };
  }

  if (ScreenProto) {
    hookGetter(ScreenProto, 'width', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 1920;
      if (!ctx.isEnabled('screen')) return real;
      const m = getSpoofedMetrics();
      if (!m) return real;
      ctx.stats.increment('screen', 'width');
      return m.w;
    });

    hookGetter(ScreenProto, 'height', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 1080;
      if (!ctx.isEnabled('screen')) return real;
      const m = getSpoofedMetrics();
      if (!m) return real;
      ctx.stats.increment('screen', 'height');
      return m.h;
    });

    hookGetter(ScreenProto, 'availWidth', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 1920;
      if (!ctx.isEnabled('screen')) return real;
      const m = getSpoofedMetrics();
      if (!m) return real;
      ctx.stats.increment('screen', 'availWidth');
      return m.w;
    });

    hookGetter(ScreenProto, 'availHeight', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 1040;
      if (!ctx.isEnabled('screen')) return real;
      const m = getSpoofedMetrics();
      if (!m) return real;
      ctx.stats.increment('screen', 'availHeight');
      return m.h - m.taskbar;
    });

    hookGetter(ScreenProto, 'colorDepth', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 24;
      if (!ctx.isEnabled('screen')) return real;
      ctx.stats.increment('screen', 'colorDepth');
      return 24;
    });

    hookGetter(ScreenProto, 'pixelDepth', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 24;
      if (!ctx.isEnabled('screen')) return real;
      ctx.stats.increment('screen', 'pixelDepth');
      return 24;
    });
  }

  if (targetWin && typeof targetWin === 'object') {
    hookGetter(targetWin, 'devicePixelRatio', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 1;
      if (!ctx.isEnabled('screen')) return real;
      const m = getSpoofedMetrics();
      if (!m) return real;
      ctx.stats.increment('screen', 'devicePixelRatio');
      return m.dpr;
    });

    hookGetter(targetWin, 'outerWidth', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 1920;
      if (!ctx.isEnabled('screen')) return real;
      const m = getSpoofedMetrics();
      if (!m) return real;
      ctx.stats.increment('screen', 'outerWidth');
      return Math.max(320, (typeof real === 'number' ? real : m.w) + m.widthJitter);
    });

    hookGetter(targetWin, 'outerHeight', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 1080;
      if (!ctx.isEnabled('screen')) return real;
      const m = getSpoofedMetrics();
      if (!m) return real;
      ctx.stats.increment('screen', 'outerHeight');
      return Math.max(240, (typeof real === 'number' ? real : m.h) + m.heightJitter);
    });

    hookGetter(targetWin, 'screenX', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 0;
      if (!ctx.isEnabled('screen')) return real;
      const m = getSpoofedMetrics();
      if (!m) return real;
      ctx.stats.increment('screen', 'screenX');
      return m.screenX;
    });

    hookGetter(targetWin, 'screenY', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : 0;
      if (!ctx.isEnabled('screen')) return real;
      const m = getSpoofedMetrics();
      if (!m) return real;
      ctx.stats.increment('screen', 'screenY');
      return m.screenY;
    });
  }
}
