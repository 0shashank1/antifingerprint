/**
 * Navigator Farbling Module
 *
 * Standard:
 * - hardwareConcurrency: seeded from [2, 4, 6, 8], capped to real value
 * - deviceMemory: seeded from [2, 4, 8]
 * - plugins & mimeTypes: standard-looking list (Strict adds synthetic entries)
 * - languages & language: consistent with Accept-Language header
 *
 * Strict:
 * - userAgent, platform, appVersion, oscpu, userAgentData: coherent common profile
 */
import type { FarbleContext } from '../context';
import { hookGetter, registerNativeFunction } from '../../shared/hooks';
import { pickProfile } from '../../shared/profiles';

function createFakeMimeAndPlugins(
  targetWin: any,
  isStrict: boolean
): { plugins: any; mimeTypes: any } {
  const baseEntries = [
    {
      name: 'PDF Viewer',
      filename: 'internal-pdf-viewer',
      description: 'Portable Document Format',
      mimeType: 'application/pdf',
      suffixes: 'pdf',
    },
    {
      name: 'Firefox PDF Viewer',
      filename: 'internal-pdf-viewer',
      description: 'Portable Document Format',
      mimeType: 'text/pdf',
      suffixes: 'pdf',
    },
  ];

  if (isStrict) {
    baseEntries.push({
      name: 'Widevine Content Decryption Module',
      filename: 'widevinecdmadapter.dll',
      description: 'Enables Widevine licenses for playback of HTML audio/video content.',
      mimeType: 'application/x-gmp-eme-drm',
      suffixes: '',
    });
  }

  const PluginProto = targetWin.Plugin?.prototype || Object.prototype;
  const MimeProto = targetWin.MimeType?.prototype || Object.prototype;
  const PluginArrayProto = targetWin.PluginArray?.prototype || Object.prototype;
  const MimeArrayProto = targetWin.MimeTypeArray?.prototype || Object.prototype;

  const mimeObjs: any[] = [];
  const pluginObjs: any[] = [];

  for (const entry of baseEntries) {
    const plugin = Object.create(PluginProto);
    const mime = Object.create(MimeProto);

    Object.defineProperties(mime, {
      type: { value: entry.mimeType, enumerable: true },
      suffixes: { value: entry.suffixes, enumerable: true },
      description: { value: entry.description, enumerable: true },
      enabledPlugin: { value: plugin, enumerable: true },
    });

    Object.defineProperties(plugin, {
      name: { value: entry.name, enumerable: true },
      filename: { value: entry.filename, enumerable: true },
      description: { value: entry.description, enumerable: true },
      length: { value: 1, enumerable: true },
      0: { value: mime, enumerable: true },
    });

    plugin.item = function (i: number) { return i === 0 ? mime : null; };
    plugin.namedItem = function (n: string) { return n === entry.mimeType ? mime : null; };
    registerNativeFunction(plugin.item, 'item');
    registerNativeFunction(plugin.namedItem, 'namedItem');

    mimeObjs.push(mime);
    pluginObjs.push(plugin);
  }

  const plugins = Object.create(PluginArrayProto);
  pluginObjs.forEach((p, idx) => {
    Object.defineProperty(plugins, idx, { value: p, enumerable: true });
    Object.defineProperty(plugins, p.name, { value: p, enumerable: false });
  });
  Object.defineProperty(plugins, 'length', { value: pluginObjs.length, enumerable: true });
  plugins.item = function (i: number) { return pluginObjs[i] ?? null; };
  plugins.namedItem = function (n: string) { return pluginObjs.find((p) => p.name === n) ?? null; };
  plugins.refresh = function () {};
  plugins[Symbol.iterator] = function* () { yield* pluginObjs; };
  registerNativeFunction(plugins.item, 'item');
  registerNativeFunction(plugins.namedItem, 'namedItem');
  registerNativeFunction(plugins.refresh, 'refresh');

  const mimeTypes = Object.create(MimeArrayProto);
  mimeObjs.forEach((m, idx) => {
    Object.defineProperty(mimeTypes, idx, { value: m, enumerable: true });
    Object.defineProperty(mimeTypes, m.type, { value: m, enumerable: false });
  });
  Object.defineProperty(mimeTypes, 'length', { value: mimeObjs.length, enumerable: true });
  mimeTypes.item = function (i: number) { return mimeObjs[i] ?? null; };
  mimeTypes.namedItem = function (n: string) { return mimeObjs.find((m) => m.type === n) ?? null; };
  mimeTypes[Symbol.iterator] = function* () { yield* mimeObjs; };
  registerNativeFunction(mimeTypes.item, 'item');
  registerNativeFunction(mimeTypes.namedItem, 'namedItem');

  return { plugins, mimeTypes };
}

export function initNavigator(ctx: FarbleContext, targetWin: any = globalThis): void {
  const navProto = targetWin.Navigator?.prototype || targetWin.navigator;
  if (!navProto) return;

  const realCores = typeof targetWin.navigator?.hardwareConcurrency === 'number'
    ? targetWin.navigator.hardwareConcurrency
    : 8;

  hookGetter(navProto, 'hardwareConcurrency', (orig, thisArg) => {
    const real = orig ? orig.call(thisArg) : realCores;
    if (!ctx.isEnabled('navigator')) return real;
    const prng = ctx.getPrng('navigator');
    if (!prng) return real;
    ctx.stats.increment('navigator', 'hardwareConcurrency');
    const pool = [2, 4, 6, 8].filter((c) => c <= (real || 8));
    const chosen = prng.subSeed('hwc').pick(pool.length > 0 ? pool : [2]);
    return chosen;
  });

  hookGetter(navProto, 'deviceMemory', (orig, thisArg) => {
    const real = orig ? orig.call(thisArg) : undefined;
    if (!ctx.isEnabled('navigator')) return real;
    const prng = ctx.getPrng('navigator');
    if (!prng) return real;
    ctx.stats.increment('navigator', 'deviceMemory');
    return prng.subSeed('mem').pick([2, 4, 8]);
  });

  hookGetter(navProto, 'languages', (orig, thisArg) => {
    const real = orig ? orig.call(thisArg) : ['en-US', 'en'];
    if (!ctx.isEnabled('navigator')) return real;
    const prng = ctx.getPrng('navigator');
    if (!prng) return real;
    ctx.stats.increment('navigator', 'languages');
    const profile = pickProfile(prng);
    return Object.freeze([...profile.languages]);
  });

  hookGetter(navProto, 'language', (orig, thisArg) => {
    const real = orig ? orig.call(thisArg) : 'en-US';
    if (!ctx.isEnabled('navigator')) return real;
    const prng = ctx.getPrng('navigator');
    if (!prng) return real;
    ctx.stats.increment('navigator', 'language');
    const profile = pickProfile(prng);
    return profile.languages[0];
  });

  hookGetter(navProto, 'plugins', (orig, thisArg) => {
    if (!ctx.isEnabled('navigator')) return orig ? orig.call(thisArg) : undefined;
    ctx.stats.increment('navigator', 'plugins');
    return createFakeMimeAndPlugins(targetWin, ctx.getLevel() === 'strict').plugins;
  });

  hookGetter(navProto, 'mimeTypes', (orig, thisArg) => {
    if (!ctx.isEnabled('navigator')) return orig ? orig.call(thisArg) : undefined;
    ctx.stats.increment('navigator', 'mimeTypes');
    return createFakeMimeAndPlugins(targetWin, ctx.getLevel() === 'strict').mimeTypes;
  });

  // Strict mode profile spoofing: userAgent, platform, appVersion, oscpu, userAgentData
  const profileProps: Array<[string, (p: ReturnType<typeof pickProfile>) => any]> = [
    ['userAgent', (p) => p.userAgent],
    ['platform', (p) => p.platform],
    ['appVersion', (p) => p.appVersion],
    ['oscpu', (p) => p.oscpu],
  ];

  for (const [prop, extractor] of profileProps) {
    if (prop in navProto || (targetWin.navigator && prop in targetWin.navigator)) {
      hookGetter(navProto, prop, (orig, thisArg) => {
        const real = orig ? orig.call(thisArg) : undefined;
        if (!ctx.isEnabled('navigator') || ctx.getLevel() !== 'strict') return real;
        const prng = ctx.getPrng('navigator');
        if (!prng) return real;
        ctx.stats.increment('navigator', prop);
        return extractor(pickProfile(prng));
      });
    }
  }

  hookGetter(navProto, 'userAgentData', (orig, thisArg) => {
    const real = orig ? orig.call(thisArg) : undefined;
    if (!ctx.isEnabled('navigator') || ctx.getLevel() !== 'strict') return real;
    const prng = ctx.getPrng('navigator');
    if (!prng) return real;
    ctx.stats.increment('navigator', 'userAgentData');
    const profile = pickProfile(prng);
    const getHighEntropyValues = async (hints: string[]) => {
      const out: Record<string, any> = {
        brands: profile.brands,
        mobile: profile.mobile,
        platform: profile.uaPlatform,
      };
      if (hints.includes('architecture')) out.architecture = 'x86';
      if (hints.includes('bitness')) out.bitness = '64';
      if (hints.includes('platformVersion')) out.platformVersion = '10.0.0';
      if (hints.includes('uaFullVersion')) out.uaFullVersion = '128.0';
      return out;
    };
    const toJSON = () => ({
      brands: profile.brands,
      mobile: profile.mobile,
      platform: profile.uaPlatform,
    });
    registerNativeFunction(getHighEntropyValues, 'getHighEntropyValues');
    registerNativeFunction(toJSON, 'toJSON');
    return {
      brands: profile.brands,
      mobile: profile.mobile,
      platform: profile.uaPlatform,
      getHighEntropyValues,
      toJSON,
    };
  });
}
