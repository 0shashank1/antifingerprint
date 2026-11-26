/**
 * Shared runtime context passed to every farbling module.
 * Allows synchronous hook installation at document_start with reactive seed binding,
 * as well as static seed binding for workers, iframes, and tests.
 */
import type { FarbleStats, FarblingModule, PRNG, ProtectionLevel } from '../shared/types';
import { createPRNG } from '../shared/prng';

export interface FarbleContext {
  getLevel(): ProtectionLevel;
  isEnabled(mod: FarblingModule): boolean;
  getPrng(mod: FarblingModule): PRNG | null;
  getSeedHex(): string | null;
  getSeedGeneration(): number;
  onSeedUpdate(cb: () => void): void;
  stats: FarbleStats;
}

export class MutableFarbleContext implements FarbleContext {
  private level: ProtectionLevel = 'standard';
  private seedHex: string | null = null;
  private seedGeneration = 0;
  private rootPrng: PRNG | null = null;
  private enabledModules: Record<string, boolean> = {};
  private modulePrngs = new Map<string, PRNG>();
  private listeners: Array<() => void> = [];
  public readonly stats: FarbleStats;

  constructor(stats: FarbleStats) {
    this.stats = stats;
  }

  public applySeed(
    seedHex: string | null,
    level: ProtectionLevel,
    enabledModules: Record<string, boolean>
  ): void {
    this.level = level;
    this.seedHex = seedHex;
    this.seedGeneration++;
    this.enabledModules = { ...enabledModules };
    this.modulePrngs.clear();
    this.rootPrng = seedHex ? createPRNG(seedHex) : null;

    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        // Ignore listener errors
      }
    }
  }

  public onSeedUpdate(cb: () => void): void {
    this.listeners.push(cb);
  }

  public getLevel(): ProtectionLevel {
    return this.level;
  }

  public getSeedHex(): string | null {
    return this.seedHex;
  }

  public getSeedGeneration(): number {
    return this.seedGeneration;
  }

  public isEnabled(mod: FarblingModule): boolean {
    if (this.level === 'off' || !this.rootPrng) return false;
    return this.enabledModules[mod] !== false;
  }

  public getPrng(mod: FarblingModule): PRNG | null {
    if (!this.rootPrng || !this.isEnabled(mod)) return null;
    let sub = this.modulePrngs.get(mod);
    if (!sub) {
      sub = this.rootPrng.subSeed(mod);
      this.modulePrngs.set(mod, sub);
    }
    return sub;
  }
}

export function createStaticStats(): FarbleStats {
  const counts: Record<string, number> = {};
  return {
    increment(module: string, method?: string) {
      const key = method ? `${module}.${method}` : module;
      counts[key] = (counts[key] ?? 0) + 1;
    },
    get(key: string) {
      return counts[key] ?? 0;
    },
    getAll() {
      return { ...counts };
    },
  };
}

export function createStaticContext(
  seedHex: string,
  level: ProtectionLevel = 'standard',
  enabledModules: Partial<Record<FarblingModule, boolean>> = {}
): MutableFarbleContext {
  const ctx = new MutableFarbleContext(createStaticStats());
  ctx.applySeed(seedHex, level, {
    canvas: true,
    webgl: true,
    audio: true,
    navigator: true,
    screen: true,
    fonts: true,
    timing: true,
    speech: true,
    battery: true,
    mediaDevices: true,
    webrtc: true,
    timezone: false,
    connection: true,
    ...enabledModules,
  });
  return ctx;
}
