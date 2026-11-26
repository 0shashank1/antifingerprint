/**
 * Fonts & Layout Farbling Module
 *
 * Adds tiny seeded sub-pixel noise to text-measuring APIs:
 * - Element.prototype.getBoundingClientRect
 * - Element.prototype.getClientRects
 * - HTMLElement.prototype.offsetWidth & offsetHeight
 * - Strict mode: document.fonts.check limited to web-safe fonts
 */
import type { FarbleContext } from '../context';
import { hookMethod, hookGetter, registerNativeFunction } from '../../shared/hooks';

const WEB_SAFE_FONTS: ReadonlySet<string> = new Set([
  'arial',
  'courier new',
  'georgia',
  'helvetica',
  'times new roman',
  'trebuchet ms',
  'verdana',
  'monospace',
  'sans-serif',
  'serif',
]);

const TEXT_TAGS: ReadonlySet<string> = new Set([
  'SPAN', 'P', 'DIV', 'A', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'LI', 'TD', 'TH', 'LABEL', 'BUTTON', 'STRONG', 'EM', 'B', 'I',
  'U', 'S', 'SMALL', 'SUB', 'SUP', 'CODE', 'PRE', 'BLOCKQUOTE',
  'CITE', 'Q', 'ABBR', 'DFN', 'SAMP', 'KBD', 'VAR', 'MARK', 'TIME',
  'DT', 'DD', 'FIGCAPTION', 'LEGEND', 'SUMMARY', 'OPTION',
]);

function fnv1a(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function isTextMeasuringElement(el: Element): boolean {
  if (!el || !TEXT_TAGS.has(el.tagName)) return false;
  const text = el.textContent;
  return text !== null && text.trim().length > 0;
}

function extractFontFamilies(fontSpec: string): string[] {
  const sizeRe = /[\d.]+(?:px|em|rem|pt|%|ex|ch|vw|vh|vmin|vmax)(?:\s*\/\s*[\d.]+(?:px|em|rem|pt|%|ex|ch|vw|vh|vmin|vmax)?)?\s*/gi;
  let lastEnd = 0;
  let match: RegExpExecArray | null;
  while ((match = sizeRe.exec(fontSpec)) !== null) {
    lastEnd = match.index + match[0].length;
  }
  const rest = lastEnd > 0 ? fontSpec.slice(lastEnd) : fontSpec;
  return rest
    .split(',')
    .map((f) => f.trim().replace(/^['"]|['"]$/g, '').toLowerCase())
    .filter((f) => f.length > 0);
}

export function initFonts(ctx: FarbleContext, targetWin: any = globalThis): void {
  const ElemProto = targetWin.Element?.prototype;
  const HtmlElemProto = targetWin.HTMLElement?.prototype;
  const DOMRectCtor = targetWin.DOMRect || DOMRect;

  function stableNoise(el: Element, channel: number, magnitude: number): number {
    const prng = ctx.getPrng('fonts');
    if (!prng) return 0;
    const base = prng.subSeed('layout').nextU32();
    const textHash = fnv1a(el.textContent || '');
    const mixed = Math.imul(base ^ textHash, 2654435761) ^ Math.imul(channel, 0x85ebca6b);
    const norm = ((mixed >>> 0) / 0xffffffff) * 2 - 1;
    return norm * magnitude;
  }

  function noisyRect(rect: DOMRect, el: Element, channelOffset: number): DOMRect {
    const wNoise = stableNoise(el, channelOffset, 0.25);
    const hNoise = stableNoise(el, channelOffset + 1, 0.25);
    return new DOMRectCtor(rect.x, rect.y, rect.width + wNoise, rect.height + hNoise);
  }

  if (ElemProto) {
    hookMethod(ElemProto, 'getBoundingClientRect', (orig, thisArg) => {
      const rect: DOMRect = orig.call(thisArg);
      if (!ctx.isEnabled('fonts') || !isTextMeasuringElement(thisArg)) return rect;
      ctx.stats.increment('fonts', 'getBoundingClientRect');
      return noisyRect(rect, thisArg, 0);
    });

    hookMethod(ElemProto, 'getClientRects', (orig, thisArg) => {
      const rects: DOMRectList = orig.apply(thisArg);
      if (!ctx.isEnabled('fonts') || !isTextMeasuringElement(thisArg)) return rects;
      ctx.stats.increment('fonts', 'getClientRects');

      const noisy: DOMRect[] = [];
      for (let i = 0; i < rects.length; i++) {
        noisy.push(noisyRect(rects[i], thisArg, (i + 1) * 4));
      }

      const DOMRectListProto = targetWin.DOMRectList?.prototype || Object.prototype;
      const result = Object.create(DOMRectListProto);
      for (let i = 0; i < noisy.length; i++) {
        Object.defineProperty(result, i, { value: noisy[i], enumerable: true });
      }
      Object.defineProperty(result, 'length', { value: noisy.length, enumerable: true });
      result.item = function (idx: number) { return noisy[idx] ?? null; };
      result[Symbol.iterator] = function* () { yield* noisy; };
      registerNativeFunction(result.item, 'item');
      return result;
    });
  }

  if (HtmlElemProto) {
    hookGetter(HtmlElemProto, 'offsetWidth', (orig, thisArg) => {
      const val: number = orig ? orig.call(thisArg) : 0;
      if (!ctx.isEnabled('fonts') || !isTextMeasuringElement(thisArg)) return val;
      ctx.stats.increment('fonts', 'offsetWidth');
      return Math.max(0, Math.round(val + stableNoise(thisArg, 10, 1)));
    });

    hookGetter(HtmlElemProto, 'offsetHeight', (orig, thisArg) => {
      const val: number = orig ? orig.call(thisArg) : 0;
      if (!ctx.isEnabled('fonts') || !isTextMeasuringElement(thisArg)) return val;
      ctx.stats.increment('fonts', 'offsetHeight');
      return Math.max(0, Math.round(val + stableNoise(thisArg, 11, 1)));
    });
  }

  const fontFaceSetProto = targetWin.FontFaceSet?.prototype || targetWin.document?.fonts;
  if (fontFaceSetProto && typeof fontFaceSetProto.check === 'function') {
    hookMethod(fontFaceSetProto, 'check', (orig, thisArg, args) => {
      if (!ctx.isEnabled('fonts') || ctx.getLevel() !== 'strict') {
        return orig.apply(thisArg, args);
      }
      ctx.stats.increment('fonts', 'fonts.check');
      const families = extractFontFamilies(String(args[0] ?? ''));
      for (const fam of families) {
        if (!WEB_SAFE_FONTS.has(fam)) return false;
      }
      return orig.apply(thisArg, args);
    });
  }
}
