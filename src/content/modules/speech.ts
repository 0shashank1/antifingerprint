/**
 * Speech Synthesis Farbling Module
 *
 * Trims and/or deterministically reorders speechSynthesis.getVoices()
 * to prevent OS/voice enumeration fingerprinting.
 */
import type { FarbleContext } from '../context';
import { hookMethod } from '../../shared/hooks';

export function initSpeech(ctx: FarbleContext, targetWin: any = globalThis): void {
  const synthProto =
    targetWin.SpeechSynthesis?.prototype || targetWin.speechSynthesis;
  if (!synthProto || typeof synthProto.getVoices !== 'function') return;

  hookMethod(synthProto, 'getVoices', (orig, thisArg, args) => {
    const voices: SpeechSynthesisVoice[] = orig.apply(thisArg, args);
    if (!ctx.isEnabled('speech') || !Array.isArray(voices) || voices.length === 0) {
      return voices;
    }

    const prng = ctx.getPrng('speech');
    if (!prng) return voices;
    ctx.stats.increment('speech', 'getVoices');

    const rng = prng.subSeed('voices');
    const isStrict = ctx.getLevel() === 'strict';
    const limit = isStrict ? rng.nextInt(3, 5) : rng.nextInt(5, 10);

    const copy = [...voices];
    if (isStrict) {
      rng.shuffle(copy);
    }
    return copy.slice(0, Math.min(limit, copy.length));
  });
}
