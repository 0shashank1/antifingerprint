/**
 * Battery Status API Farbling Module
 *
 * Standard: resolves to a fixed, common BatteryManager-like object.
 * Strict: hides navigator.getBattery (returns undefined / deleted).
 */
import type { FarbleContext } from '../context';
import { hookMethod, registerNativeFunction } from '../../shared/hooks';

export function initBattery(ctx: FarbleContext, targetWin: any = globalThis): void {
  const navProto = targetWin.Navigator?.prototype || targetWin.navigator;
  if (!navProto) return;

  const originalDesc =
    Object.getOwnPropertyDescriptor(navProto, 'getBattery') ||
    (targetWin.navigator ? Object.getOwnPropertyDescriptor(targetWin.navigator, 'getBattery') : undefined);

  if (!originalDesc || typeof originalDesc.value !== 'function') return;

  const noop = function () {};
  registerNativeFunction(noop, 'addEventListener');
  const noopRemove = function () {};
  registerNativeFunction(noopRemove, 'removeEventListener');

  const fixedBattery = {
    charging: true,
    chargingTime: 0,
    dischargingTime: Infinity,
    level: 1.0,
    onchargingchange: null,
    onchargingtimechange: null,
    ondischargingtimechange: null,
    onlevelchange: null,
    addEventListener: noop,
    removeEventListener: noopRemove,
    dispatchEvent: () => true,
  };

  hookMethod(navProto, 'getBattery', (orig, thisArg, args) => {
    if (!ctx.isEnabled('battery')) return orig.apply(thisArg, args);
    ctx.stats.increment('battery', 'getBattery');

    if (ctx.getLevel() === 'strict') {
      return Promise.reject(new DOMException('Battery Status API is disabled', 'NotAllowedError'));
    }
    return Promise.resolve({ ...fixedBattery });
  });

  // In Strict mode also make `'getBattery' in navigator` false via getter/delete when seed arrives
  ctx.onSeedUpdate(() => {
    if (ctx.isEnabled('battery') && ctx.getLevel() === 'strict') {
      try {
        delete navProto.getBattery;
      } catch {
        // Ignore if non-configurable
      }
    }
  });
}
