/**
 * NetworkInformation (navigator.connection) Farbling Module
 *
 * Normalizes downlink, effectiveType, rtt, saveData, and type
 * to common baseline values to prevent connection-based fingerprinting.
 */
import type { FarbleContext } from '../context';
import { hookGetter, registerNativeFunction } from '../../shared/hooks';

export function initConnection(ctx: FarbleContext, targetWin: any = globalThis): void {
  const navProto = targetWin.Navigator?.prototype || targetWin.navigator;
  if (!navProto) return;

  const NetInfoProto = targetWin.NetworkInformation?.prototype;

  const normalized = {
    effectiveType: '4g',
    downlink: 10,
    rtt: 50,
    saveData: false,
    type: 'wifi',
    onchange: null,
  };

  if (NetInfoProto) {
    for (const [prop, val] of Object.entries(normalized)) {
      if (prop in NetInfoProto) {
        hookGetter(NetInfoProto, prop, (orig, thisArg) => {
          if (!ctx.isEnabled('connection')) return orig ? orig.call(thisArg) : val;
          ctx.stats.increment('connection', prop);
          return val;
        });
      }
    }
  } else if (targetWin.navigator && 'connection' in targetWin.navigator) {
    hookGetter(navProto, 'connection', (orig, thisArg) => {
      const real = orig ? orig.call(thisArg) : undefined;
      if (!ctx.isEnabled('connection') || !real) return real;
      ctx.stats.increment('connection', 'connection');
      const addEventListener = function () {};
      const removeEventListener = function () {};
      registerNativeFunction(addEventListener, 'addEventListener');
      registerNativeFunction(removeEventListener, 'removeEventListener');
      return {
        ...normalized,
        addEventListener,
        removeEventListener,
        dispatchEvent: () => true,
      };
    });
  }
}
