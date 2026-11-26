/**
 * Timing Farbling Module
 *
 * Reduces precision of performance.now(), Date.now(), and performance.timeOrigin
 * to 100 µs (0.1 ms) in Standard mode, and adds monotonic seeded jitter in Strict mode.
 */
import type { FarbleContext } from '../context';
import { hookMethod, hookGetter } from '../../shared/hooks';

export function initTiming(ctx: FarbleContext, targetWin: any = globalThis): void {
  const PerfProto = targetWin.Performance?.prototype || targetWin.performance;
  const DateObj = targetWin.Date || Date;

  let lastPerf = 0;
  let lastDate = 0;
  let callIndex = 0;

  if (PerfProto && typeof PerfProto.now === 'function') {
    hookMethod(PerfProto, 'now', (orig, thisArg) => {
      const raw: number = orig.call(thisArg);
      if (!ctx.isEnabled('timing')) return raw;

      ctx.stats.increment('timing', 'performance.now');
      // Clamped to 100 µs (0.1 ms) resolution
      let clamped = Math.floor(raw * 10) / 10;

      if (ctx.getLevel() === 'strict') {
        const prng = ctx.getPrng('timing');
        if (prng) {
          const jitter = prng.subSeed(`p:${callIndex++}`).nextFloat(0, 0.1);
          clamped = Math.round((clamped + jitter) * 10) / 10;
        }
      }

      if (clamped < lastPerf) clamped = lastPerf;
      lastPerf = clamped;
      return clamped;
    });

    if ('timeOrigin' in PerfProto) {
      hookGetter(PerfProto, 'timeOrigin', (orig, thisArg) => {
        const raw: number = orig ? orig.call(thisArg) : DateObj.now();
        if (!ctx.isEnabled('timing')) return raw;
        ctx.stats.increment('timing', 'performance.timeOrigin');
        return Math.floor(raw * 10) / 10;
      });
    }
  }

  if (typeof DateObj?.now === 'function') {
    hookMethod(DateObj, 'now', (orig, thisArg) => {
      const raw: number = orig.call(thisArg);
      if (!ctx.isEnabled('timing')) return raw;

      ctx.stats.increment('timing', 'Date.now');
      let val = Math.floor(raw);
      if (ctx.getLevel() === 'strict') {
        const prng = ctx.getPrng('timing');
        if (prng) {
          val += prng.subSeed(`d:${callIndex++}`).nextInt(0, 2);
        }
      }
      if (val < lastDate) val = lastDate;
      lastDate = val;
      return val;
    });
  }
}
