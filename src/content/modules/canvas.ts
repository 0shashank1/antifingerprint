/**
 * Canvas Farbling Module
 *
 * Protects:
 * - HTMLCanvasElement.prototype.toDataURL
 * - HTMLCanvasElement.prototype.toBlob
 * - CanvasRenderingContext2D.prototype.getImageData
 * - OffscreenCanvas.prototype.convertToBlob
 * - Strict mode: CanvasRenderingContext2D.prototype.measureText & isPointInPath
 *
 * Standard mode copies pixel data and flips the LSB of a small seeded subset of
 * RGB channels on the copy (never mutating the original canvas), skipping fully
 * transparent pixels (alpha === 0), and caches results per canvas until dirty.
 */
import type { FarbleContext } from '../context';
import { hookMethod } from '../../shared/hooks';
import { createPRNG } from '../../shared/prng';

export function initCanvas(ctx: FarbleContext, targetWin: any = globalThis): void {
  const HTMLCanvas = targetWin.HTMLCanvasElement;
  const Ctx2D = targetWin.CanvasRenderingContext2D;
  const Offscreen = targetWin.OffscreenCanvas;

  if (!HTMLCanvas || !Ctx2D) return;

  const canvasDirtyMap = new WeakMap<object, boolean>();
  const dataUrlCache = new WeakMap<object, Map<string, string>>();
  const blobCache = new WeakMap<object, Map<string, Blob>>();
  const imageDataCache = new WeakMap<object, Map<string, ImageData>>();

  const origGetContext = HTMLCanvas.prototype.getContext;
  const origGetImageData = Ctx2D.prototype.getImageData;
  const origPutImageData = Ctx2D.prototype.putImageData;

  function farblePixels(
    data: Uint8ClampedArray,
    width: number,
    height: number
  ): Uint8ClampedArray {
    const copy = new Uint8ClampedArray(data);
    const prng = ctx.getPrng('canvas');
    if (!prng || width <= 0 || height <= 0) return copy;

    const totalPixels = width * height;
    const dimPrng = prng.subSeed(`px:${width}x${height}`);
    const targetCount = Math.max(1, Math.min(256, Math.floor(totalPixels * 0.02)));

    for (let i = 0; i < targetCount; i++) {
      const pixelIdx = dimPrng.nextInt(0, totalPixels - 1);
      const offset = pixelIdx * 4;
      // Skip fully transparent pixels
      if (copy[offset + 3] === 0) continue;

      const mask = dimPrng.nextInt(1, 7);
      if (mask & 1) copy[offset] ^= 1;
      if (mask & 2) copy[offset + 1] ^= 1;
      if (mask & 4) copy[offset + 2] ^= 1;
    }
    return copy;
  }

  function createFarbledCanvas(source: HTMLCanvasElement): HTMLCanvasElement | null {
    const w = source.width;
    const h = source.height;
    if (w <= 0 || h <= 0) return null;

    const context = origGetContext.call(source, '2d');
    if (!context) return null;

    let imgData: ImageData;
    try {
      imgData = origGetImageData.call(context, 0, 0, w, h);
    } catch {
      return null;
    }

    const farbled = farblePixels(imgData.data, w, h);
    const temp = targetWin.document.createElement('canvas') as HTMLCanvasElement;
    temp.width = w;
    temp.height = h;
    const tempCtx = origGetContext.call(temp, '2d');
    if (!tempCtx) return null;

    const ImageDataCtor = targetWin.ImageData || ImageData;
    origPutImageData.call(tempCtx, new ImageDataCtor(farbled, w, h), 0, 0);
    return temp;
  }

  // Track canvas mutations to invalidate cached farbled results
  const drawingMethods = [
    'fillRect', 'strokeRect', 'clearRect',
    'fillText', 'strokeText', 'drawImage',
    'fill', 'stroke', 'putImageData',
    'arc', 'arcTo', 'bezierCurveTo', 'quadraticCurveTo',
    'lineTo', 'moveTo', 'rect', 'ellipse',
  ];

  for (const method of drawingMethods) {
    if (typeof Ctx2D.prototype[method] === 'function') {
      hookMethod(Ctx2D.prototype, method, (orig, thisArg, args) => {
        if (thisArg && thisArg.canvas) {
          canvasDirtyMap.set(thisArg.canvas, true);
        }
        return orig.apply(thisArg, args);
      });
    }
  }

  function isDirty(canvas: object): boolean {
    return canvasDirtyMap.get(canvas) !== false;
  }

  hookMethod(HTMLCanvas.prototype, 'toDataURL', (orig, thisArg, args) => {
    if (!ctx.isEnabled('canvas')) {
      return orig.apply(thisArg, args);
    }
    ctx.stats.increment('canvas', 'toDataURL');

    const key = `${ctx.getSeedGeneration()}:${thisArg.width}x${thisArg.height}:${args[0] ?? ''}:${args[1] ?? ''}`;
    if (!isDirty(thisArg)) {
      const cached = dataUrlCache.get(thisArg)?.get(key);
      if (cached !== undefined) return cached;
    }

    const farbledCanvas = createFarbledCanvas(thisArg);
    const res = farbledCanvas
      ? orig.apply(farbledCanvas, args)
      : orig.apply(thisArg, args);

    let map = dataUrlCache.get(thisArg);
    if (!map) {
      map = new Map();
      dataUrlCache.set(thisArg, map);
    }
    map.set(key, res);
    canvasDirtyMap.set(thisArg, false);
    return res;
  });

  hookMethod(HTMLCanvas.prototype, 'toBlob', (orig, thisArg, args) => {
    if (!ctx.isEnabled('canvas')) {
      return orig.apply(thisArg, args);
    }
    ctx.stats.increment('canvas', 'toBlob');

    const [callback, mimeType, quality] = args;
    const key = `${ctx.getSeedGeneration()}:${thisArg.width}x${thisArg.height}:${mimeType ?? ''}:${quality ?? ''}`;
    if (!isDirty(thisArg)) {
      const cached = blobCache.get(thisArg)?.get(key);
      if (cached !== undefined) {
        setTimeout(() => callback(cached), 0);
        return;
      }
    }

    const farbledCanvas = createFarbledCanvas(thisArg);
    const target = farbledCanvas || thisArg;
    return orig.call(
      target,
      (blob: Blob | null) => {
        if (blob) {
          let map = blobCache.get(thisArg);
          if (!map) {
            map = new Map();
            blobCache.set(thisArg, map);
          }
          map.set(key, blob);
          canvasDirtyMap.set(thisArg, false);
        }
        callback(blob);
      },
      mimeType,
      quality
    );
  });

  hookMethod(Ctx2D.prototype, 'getImageData', (orig, thisArg, args) => {
    const [sx, sy, sw, sh, ...rest] = args;
    const original: ImageData = orig.call(thisArg, sx, sy, sw, sh, ...rest);
    if (!ctx.isEnabled('canvas')) {
      return original;
    }
    ctx.stats.increment('canvas', 'getImageData');

    const canvas = thisArg.canvas;
    const key = `${ctx.getSeedGeneration()}:${sx},${sy},${sw},${sh}`;
    if (canvas && !isDirty(canvas)) {
      const cached = imageDataCache.get(thisArg)?.get(key);
      if (cached) {
        const ImageDataCtor = targetWin.ImageData || ImageData;
        return new ImageDataCtor(new Uint8ClampedArray(cached.data), cached.width, cached.height);
      }
    }

    const farbledData = farblePixels(original.data, original.width, original.height);
    const ImageDataCtor = targetWin.ImageData || ImageData;
    const farbledImg = new ImageDataCtor(farbledData, original.width, original.height);

    let map = imageDataCache.get(thisArg);
    if (!map) {
      map = new Map();
      imageDataCache.set(thisArg, map);
    }
    map.set(key, farbledImg);
    if (canvas) canvasDirtyMap.set(canvas, false);

    return new ImageDataCtor(new Uint8ClampedArray(farbledImg.data), farbledImg.width, farbledImg.height);
  });

  if (Offscreen && Offscreen.prototype && typeof Offscreen.prototype.convertToBlob === 'function') {
    hookMethod(Offscreen.prototype, 'convertToBlob', (orig, thisArg, args) => {
      if (!ctx.isEnabled('canvas')) {
        return orig.apply(thisArg, args);
      }
      ctx.stats.increment('canvas', 'convertToBlob');

      const w = thisArg.width;
      const h = thisArg.height;
      if (w <= 0 || h <= 0) return orig.apply(thisArg, args);

      try {
        const offCtx = thisArg.getContext('2d');
        if (!offCtx) return orig.apply(thisArg, args);
        const imgData = origGetImageData.call(offCtx, 0, 0, w, h);
        const farbled = farblePixels(imgData.data, w, h);
        const temp = new Offscreen(w, h);
        const tempCtx = temp.getContext('2d');
        const ImageDataCtor = targetWin.ImageData || ImageData;
        tempCtx.putImageData(new ImageDataCtor(farbled, w, h), 0, 0);
        return orig.apply(temp, args);
      } catch {
        return orig.apply(thisArg, args);
      }
    });
  }

  // Strict mode: measureText & isPointInPath
  hookMethod(Ctx2D.prototype, 'measureText', (orig, thisArg, args) => {
    const metrics: TextMetrics = orig.apply(thisArg, args);
    if (!ctx.isEnabled('canvas') || ctx.getLevel() !== 'strict') {
      return metrics;
    }
    ctx.stats.increment('canvas', 'measureText');

    const prng = ctx.getPrng('canvas');
    if (!prng) return metrics;

    const mtRng = createPRNG(ctx.getSeedHex() || '0').subSeed(`mt:${String(args[0] ?? '')}`);
    const wDelta = mtRng.nextFloat(-0.08, 0.08);
    const bDelta = mtRng.nextFloat(-0.04, 0.04);

    return new Proxy(metrics, {
      get(target, prop, receiver) {
        switch (prop) {
          case 'width':
            return target.width + wDelta;
          case 'actualBoundingBoxLeft':
            return target.actualBoundingBoxLeft + bDelta;
          case 'actualBoundingBoxRight':
            return target.actualBoundingBoxRight + bDelta;
          case 'actualBoundingBoxAscent':
            return target.actualBoundingBoxAscent + bDelta;
          case 'actualBoundingBoxDescent':
            return target.actualBoundingBoxDescent + bDelta;
          default:
            return Reflect.get(target, prop, receiver);
        }
      },
    });
  });

  hookMethod(Ctx2D.prototype, 'isPointInPath', (orig, thisArg, args) => {
    const result: boolean = orig.apply(thisArg, args);
    if (!ctx.isEnabled('canvas') || ctx.getLevel() !== 'strict') {
      return result;
    }
    ctx.stats.increment('canvas', 'isPointInPath');

    const ipRng = createPRNG(ctx.getSeedHex() || '0').subSeed(`ipip:${args[0]}:${args[1]}`);
    if (ipRng.nextBool(0.02)) {
      return !result;
    }
    return result;
  });
}
