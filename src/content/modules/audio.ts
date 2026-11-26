/**
 * AudioContext Farbling Module
 *
 * Perturbs AudioBuffer.getChannelData, copyFromChannel,
 * AnalyserNode.getFloatFrequencyData, getByteFrequencyData, getFloatTimeDomainData,
 * and OfflineAudioContext.startRendering with tiny seeded noise (±1e-7 relative scale),
 * skipping silent (zero) samples and caching per-buffer channel data.
 */
import type { FarbleContext } from '../context';
import { hookMethod } from '../../shared/hooks';

export function initAudio(ctx: FarbleContext, targetWin: any = globalThis): void {
  const AudioBuf = targetWin.AudioBuffer;
  const Analyser = targetWin.AnalyserNode;
  const OfflineCtx = targetWin.OfflineAudioContext || targetWin.webkitOfflineAudioContext;

  const channelCache = new WeakMap<object, Map<number, { gen: number; data: Float32Array }>>();

  function applyFloatNoise(arr: Float32Array, subName: string): void {
    const prng = ctx.getPrng('audio');
    if (!prng || arr.length === 0) return;
    const rng = prng.subSeed(`${subName}:${arr.length}`);

    // Perturb every sample (or deterministic pattern) at ±1e-7 scale, skipping 0
    for (let i = 0; i < arr.length; i++) {
      const val = arr[i];
      if (val === 0) continue;
      const noise = rng.nextFloat(-1e-7, 1e-7);
      arr[i] = val + noise * (Math.abs(val) > 1e-3 ? Math.abs(val) : 1);
    }
  }

  if (AudioBuf?.prototype) {
    hookMethod(AudioBuf.prototype, 'getChannelData', (orig, thisArg, args) => {
      const data: Float32Array = orig.apply(thisArg, args);
      if (!ctx.isEnabled('audio')) return data;

      const channel = Number(args[0] ?? 0);
      const gen = ctx.getSeedGeneration();
      let map = channelCache.get(thisArg);
      if (!map) {
        map = new Map();
        channelCache.set(thisArg, map);
      }

      const cached = map.get(channel);
      if (cached && cached.gen === gen) {
        ctx.stats.increment('audio', 'getChannelData');
        return cached.data;
      }

      // Copy before farbling so original AudioBuffer samples stay uncorrupted
      // and subsequent copyFromChannel calls do not double-farble.
      const copy = new Float32Array(data);
      applyFloatNoise(copy, `ch:${channel}`);
      map.set(channel, { gen, data: copy });
      ctx.stats.increment('audio', 'getChannelData');
      return copy;
    });

    hookMethod(AudioBuf.prototype, 'copyFromChannel', (orig, thisArg, args) => {
      const res = orig.apply(thisArg, args);
      if (!ctx.isEnabled('audio')) return res;

      const dest = args[0] as Float32Array;
      const channel = Number(args[1] ?? 0);
      if (dest && dest.length > 0) {
        applyFloatNoise(dest, `ch:${channel}`);
        ctx.stats.increment('audio', 'copyFromChannel');
      }
      return res;
    });
  }

  if (Analyser?.prototype) {
    hookMethod(Analyser.prototype, 'getFloatFrequencyData', (orig, thisArg, args) => {
      const res = orig.apply(thisArg, args);
      if (!ctx.isEnabled('audio')) return res;
      const arr = args[0] as Float32Array;
      if (arr) {
        applyFloatNoise(arr, 'analyser:ffreq');
        ctx.stats.increment('audio', 'getFloatFrequencyData');
      }
      return res;
    });

    hookMethod(Analyser.prototype, 'getByteFrequencyData', (orig, thisArg, args) => {
      const res = orig.apply(thisArg, args);
      if (!ctx.isEnabled('audio')) return res;
      const arr = args[0] as Uint8Array;
      const prng = ctx.getPrng('audio');
      if (arr && prng && arr.length > 0) {
        const rng = prng.subSeed(`analyser:bfreq:${arr.length}`);
        const count = Math.max(1, Math.floor(arr.length * 0.05));
        for (let i = 0; i < count; i++) {
          const idx = rng.nextInt(0, arr.length - 1);
          if (arr[idx] !== 0) arr[idx] ^= 1;
        }
        ctx.stats.increment('audio', 'getByteFrequencyData');
      }
      return res;
    });

    hookMethod(Analyser.prototype, 'getFloatTimeDomainData', (orig, thisArg, args) => {
      const res = orig.apply(thisArg, args);
      if (!ctx.isEnabled('audio')) return res;
      const arr = args[0] as Float32Array;
      if (arr) {
        applyFloatNoise(arr, 'analyser:ftime');
        ctx.stats.increment('audio', 'getFloatTimeDomainData');
      }
      return res;
    });
  }

  if (OfflineCtx?.prototype) {
    hookMethod(OfflineCtx.prototype, 'startRendering', (orig, thisArg, args) => {
      const promise: Promise<AudioBuffer> = orig.apply(thisArg, args);
      if (!ctx.isEnabled('audio') || !promise || typeof promise.then !== 'function') {
        return promise;
      }
      return promise.then((renderedBuffer: AudioBuffer) => {
        if (ctx.isEnabled('audio') && renderedBuffer) {
          for (let ch = 0; ch < renderedBuffer.numberOfChannels; ch++) {
            // Triggering getChannelData populates the cache and farbles the buffer in place
            renderedBuffer.getChannelData(ch);
          }
          ctx.stats.increment('audio', 'startRendering');
        }
        return renderedBuffer;
      });
    });
  }
}
