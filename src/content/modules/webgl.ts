/**
 * WebGL / WebGL2 Farbling Module
 *
 * - readPixels: seeded LSB noise on copied/returned pixel buffers
 * - getParameter: spoof UNMASKED_VENDOR_WEBGL / UNMASKED_RENDERER_WEBGL from coherent pool,
 *   plus minor seeded clamping for MAX_TEXTURE_SIZE / MAX_VIEWPORT_DIMS
 * - getSupportedExtensions: deterministic shuffle; Strict drops 1-2 uncommon extensions
 * - getShaderPrecisionFormat: Strict only minor rangeMin/rangeMax variation
 * - getExtension: Strict blocks/blanks WEBGL_debug_renderer_info
 */
import type { FarbleContext } from '../context';
import { hookMethod, nearestPow2 } from '../../shared/hooks';

const GPU_POOL: readonly [string, string][] = [
  ['NVIDIA Corporation', 'NVIDIA GeForce GTX 1660 Ti'],
  ['NVIDIA Corporation', 'NVIDIA GeForce RTX 3060'],
  ['Intel Inc.', 'Intel Iris Plus Graphics 640'],
  ['AMD', 'AMD Radeon RX 580'],
  ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1080 Direct3D11 vs_5_0 ps_5_0)'],
];

const UNCOMMON_EXTENSIONS: readonly string[] = [
  'WEBGL_compressed_texture_s3tc_srgb',
  'EXT_disjoint_timer_query',
  'EXT_disjoint_timer_query_webgl2',
  'OES_fbo_render_mipmap',
  'WEBGL_compressed_texture_pvrtc',
  'WEBGL_compressed_texture_etc1',
  'EXT_float_blend',
  'OVR_multiview2',
  'KHR_parallel_shader_compile',
];

const UNMASKED_VENDOR_WEBGL = 0x9245;
const UNMASKED_RENDERER_WEBGL = 0x9246;
const MAX_TEXTURE_SIZE = 0x0d33;
const MAX_VIEWPORT_DIMS = 0x0d3a;

export function initWebGL(ctx: FarbleContext, targetWin: any = globalThis): void {
  const protos: any[] = [];
  if (targetWin.WebGLRenderingContext?.prototype) {
    protos.push(targetWin.WebGLRenderingContext.prototype);
  }
  if (targetWin.WebGL2RenderingContext?.prototype) {
    protos.push(targetWin.WebGL2RenderingContext.prototype);
  }
  if (protos.length === 0) return;

  function getWebGLParams() {
    const prng = ctx.getPrng('webgl');
    if (!prng) return null;
    const base = prng.subSeed('params');
    const [vendor, renderer] = base.pick(GPU_POOL);
    const texOffset = (base.nextInt(0, 2) - 1) * 256;
    const vpOffset = (base.nextInt(0, 2) - 1) * 256;
    const dropCount = base.nextInt(1, 2);
    const shuffledUncommon = base.shuffle([...UNCOMMON_EXTENSIONS]);
    const dropped = new Set(shuffledUncommon.slice(0, dropCount));
    return { prng, vendor, renderer, texOffset, vpOffset, dropped };
  }

  for (const proto of protos) {
    hookMethod(proto, 'readPixels', (orig, thisArg, args) => {
      const res = orig.apply(thisArg, args);
      if (!ctx.isEnabled('webgl')) return res;

      const params = getWebGLParams();
      if (!params) return res;

      const pixels = args[args.length - 1];
      if (pixels && ArrayBuffer.isView(pixels) && 'length' in pixels) {
        const arr = pixels as Uint8Array | Uint8ClampedArray | Float32Array;
        const len = arr.length;
        if (len > 0) {
          const pxRng = params.prng.subSeed(`rp:${len}`);
          const count = Math.max(1, Math.min(256, Math.floor(len * 0.05)));
          for (let i = 0; i < count; i++) {
            const idx = pxRng.nextInt(0, len - 1);
            if (arr instanceof Float32Array) {
              arr[idx] += pxRng.nextFloat(-1e-7, 1e-7);
            } else {
              arr[idx] ^= 1;
            }
          }
          ctx.stats.increment('webgl', 'readPixels');
        }
      }
      return res;
    });

    hookMethod(proto, 'getParameter', (orig, thisArg, args) => {
      const pname = args[0] as number;
      if (!ctx.isEnabled('webgl')) return orig.apply(thisArg, args);

      const params = getWebGLParams();
      if (!params) return orig.apply(thisArg, args);

      if (pname === UNMASKED_VENDOR_WEBGL) {
        ctx.stats.increment('webgl', 'getParameter');
        return ctx.getLevel() === 'strict' ? '' : params.vendor;
      }
      if (pname === UNMASKED_RENDERER_WEBGL) {
        ctx.stats.increment('webgl', 'getParameter');
        return ctx.getLevel() === 'strict' ? '' : params.renderer;
      }

      const result = orig.apply(thisArg, args);
      if (pname === MAX_TEXTURE_SIZE && typeof result === 'number') {
        ctx.stats.increment('webgl', 'getParameter');
        return nearestPow2(Math.max(1024, result + params.texOffset));
      }
      if (pname === MAX_VIEWPORT_DIMS && result && typeof result.length === 'number' && result.length >= 2) {
        ctx.stats.increment('webgl', 'getParameter');
        const Int32Ctor = targetWin.Int32Array || Int32Array;
        const dims = new Int32Ctor(2);
        dims[0] = nearestPow2(Math.max(1024, result[0] + params.vpOffset));
        dims[1] = nearestPow2(Math.max(1024, result[1] + params.vpOffset));
        return dims;
      }
      return result;
    });

    hookMethod(proto, 'getExtension', (orig, thisArg, args) => {
      if (
        ctx.isEnabled('webgl') &&
        ctx.getLevel() === 'strict' &&
        args[0] === 'WEBGL_debug_renderer_info'
      ) {
        ctx.stats.increment('webgl', 'getExtension.blocked');
        return null;
      }
      return orig.apply(thisArg, args);
    });

    hookMethod(proto, 'getSupportedExtensions', (orig, thisArg, args) => {
      const exts: string[] | null = orig.apply(thisArg, args);
      if (!exts || !ctx.isEnabled('webgl')) return exts;

      const params = getWebGLParams();
      if (!params) return exts;

      let out = [...exts];
      if (ctx.getLevel() === 'strict') {
        out = out.filter((e) => !params.dropped.has(e));
      }
      const extRng = params.prng.subSeed('exts');
      extRng.shuffle(out);
      ctx.stats.increment('webgl', 'getSupportedExtensions');
      return out;
    });

    hookMethod(proto, 'getShaderPrecisionFormat', (orig, thisArg, args) => {
      const res: WebGLShaderPrecisionFormat | null = orig.apply(thisArg, args);
      if (!res || !ctx.isEnabled('webgl') || ctx.getLevel() !== 'strict') {
        return res;
      }
      const params = getWebGLParams();
      if (!params) return res;

      const spRng = params.prng.subSeed(`shader:${args[0]}:${args[1]}`);
      const minDelta = spRng.nextInt(-1, 1);
      const maxDelta = spRng.nextInt(-1, 1);
      ctx.stats.increment('webgl', 'getShaderPrecisionFormat');

      return new Proxy(res, {
        get(target, prop, receiver) {
          if (prop === 'rangeMin') return Math.max(0, target.rangeMin + minDelta);
          if (prop === 'rangeMax') return Math.max(0, target.rangeMax + maxDelta);
          return Reflect.get(target, prop, receiver);
        },
      });
    });
  }
}
