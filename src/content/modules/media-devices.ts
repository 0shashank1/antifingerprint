/**
 * MediaDevices Farbling Module
 *
 * Randomizes deviceId and groupId per site via seeded PRNG hashes,
 * strips all device labels, and in Strict mode trims to 1 device per kind.
 */
import type { FarbleContext } from '../context';
import { hookMethod, registerNativeFunction } from '../../shared/hooks';
import { hmacSha256Sync, bytesToHexSync } from '../../shared/prng';

export function initMediaDevices(ctx: FarbleContext, targetWin: any = globalThis): void {
  const mediaProto =
    targetWin.MediaDevices?.prototype || targetWin.navigator?.mediaDevices;
  if (!mediaProto || typeof mediaProto.enumerateDevices !== 'function') return;

  hookMethod(mediaProto, 'enumerateDevices', async (orig, thisArg, args) => {
    const devices: MediaDeviceInfo[] = await orig.apply(thisArg, args);
    if (!ctx.isEnabled('mediaDevices') || !Array.isArray(devices)) {
      return devices;
    }

    const seedHex = ctx.getSeedHex();
    if (!seedHex) return devices;

    ctx.stats.increment('mediaDevices', 'enumerateDevices');
    const isStrict = ctx.getLevel() === 'strict';
    const seenKinds = new Set<string>();
    const out: MediaDeviceInfo[] = [];

    for (const dev of devices) {
      if (isStrict && seenKinds.has(dev.kind)) {
        continue;
      }
      seenKinds.add(dev.kind);

      const newDeviceId = dev.deviceId
        ? bytesToHexSync(hmacSha256Sync(seedHex, `dev:${dev.kind}:${dev.deviceId}`))
        : '';
      const newGroupId = dev.groupId
        ? bytesToHexSync(hmacSha256Sync(seedHex, `grp:${dev.groupId}`))
        : '';

      const toJSON = function () {
        return {
          deviceId: newDeviceId,
          kind: dev.kind,
          label: '',
          groupId: newGroupId,
        };
      };
      registerNativeFunction(toJSON, 'toJSON');

      const fakeInfo = Object.create(
        targetWin.MediaDeviceInfo?.prototype || Object.prototype,
        {
          deviceId: { value: newDeviceId, enumerable: true },
          kind: { value: dev.kind, enumerable: true },
          label: { value: '', enumerable: true },
          groupId: { value: newGroupId, enumerable: true },
          toJSON: { value: toJSON, enumerable: true },
        }
      );
      out.push(fakeInfo);
    }

    return out;
  });
}
