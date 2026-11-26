/**
 * Timezone & Intl Farbling Module (Optional — OFF by default)
 *
 * When enabled, consistently spoofs:
 * - Date.prototype.getTimezoneOffset
 * - Intl.DateTimeFormat & resolvedOptions().timeZone
 */
import type { FarbleContext } from '../context';
import { hookMethod, hookConstructor } from '../../shared/hooks';

interface TimezoneEntry {
  zone: string;
  /** Offset in minutes as returned by Date.getTimezoneOffset() (UTC - local). */
  offsetMinutes: number;
}

const TIMEZONES: readonly TimezoneEntry[] = [
  { zone: 'UTC', offsetMinutes: 0 },
  { zone: 'Europe/London', offsetMinutes: 0 },
  { zone: 'Europe/Berlin', offsetMinutes: -60 },
  { zone: 'America/New_York', offsetMinutes: 300 },
  { zone: 'America/Chicago', offsetMinutes: 360 },
  { zone: 'America/Los_Angeles', offsetMinutes: 480 },
  { zone: 'Asia/Tokyo', offsetMinutes: -540 },
];

export function initTimezone(ctx: FarbleContext, targetWin: any = globalThis): void {
  const DateCtor = targetWin.Date || Date;
  const IntlObj = targetWin.Intl || Intl;

  function getSpoofedZone(): TimezoneEntry | null {
    if (!ctx.isEnabled('timezone')) return null;
    const prng = ctx.getPrng('timezone');
    if (!prng) return null;
    return prng.subSeed('tz').pick(TIMEZONES);
  }

  if (DateCtor?.prototype) {
    hookMethod(DateCtor.prototype, 'getTimezoneOffset', (orig, thisArg) => {
      const tz = getSpoofedZone();
      if (!tz) return orig.call(thisArg);
      ctx.stats.increment('timezone', 'getTimezoneOffset');
      return tz.offsetMinutes;
    });
  }

  if (IntlObj && typeof IntlObj.DateTimeFormat === 'function') {
    const OrigDateTimeFormat = IntlObj.DateTimeFormat;

    hookMethod(OrigDateTimeFormat.prototype, 'resolvedOptions', (orig, thisArg) => {
      const opts = orig.call(thisArg);
      const tz = getSpoofedZone();
      if (!tz) return opts;
      ctx.stats.increment('timezone', 'resolvedOptions');
      return { ...opts, timeZone: tz.zone };
    });

    hookConstructor(IntlObj, 'DateTimeFormat', (Target, args, newTarget) => {
      const tz = getSpoofedZone();
      if (!tz) {
        return Reflect.construct(Target, args, newTarget);
      }
      const [locales, options] = args;
      const patchedOpts = options && typeof options === 'object'
        ? { ...options, timeZone: options.timeZone ?? tz.zone }
        : { timeZone: tz.zone };
      ctx.stats.increment('timezone', 'DateTimeFormat');
      return Reflect.construct(Target, [locales, patchedOpts], newTarget);
    });
  }
}
