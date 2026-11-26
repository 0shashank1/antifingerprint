import { describe, expect, test } from 'bun:test';
import {
  createPRNG,
  hmacSha256Sync,
  bytesToHexSync,
} from '../../src/shared/prng';
import {
  generateSessionSecret,
  hmacSHA256Hex,
  deriveSiteSeed,
  deriveModuleSeed,
} from '../../src/shared/hmac';
import { getETldPlusOne } from '../../src/shared/psl';
import { matchAllowlist } from '../../src/shared/allowlist';
import { pickProfile, BROWSER_PROFILES } from '../../src/shared/profiles';
import { DEFAULT_COMPAT_ALLOWLIST, DEFAULT_SETTINGS } from '../../src/shared/types';
import { migrateAndMergeSettings } from '../../src/background/index';

describe('Farble Core Engine', () => {
  test('sync HMAC-SHA256 matches Web Crypto SubtleCrypto HMAC-SHA256', async () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const msg = 'farble:sub:canvas';
    const expected = await hmacSHA256Hex(key, msg);
    const actual = bytesToHexSync(hmacSha256Sync(key, msg));
    expect(actual).toBe(expected);
  });

  test('session secret generation produces 64-char random hex tokens', async () => {
    const s1 = await generateSessionSecret();
    const s2 = await generateSessionSecret();
    expect(s1).toMatch(/^[0-9a-f]{64}$/);
    expect(s2).toMatch(/^[0-9a-f]{64}$/);
    expect(s1).not.toBe(s2);
  });

  test('site seed derivation is deterministic per site and unlinkable across sites', async () => {
    const secret = await generateSessionSecret();
    const a1 = await deriveSiteSeed(secret, 'example.com');
    const a2 = await deriveSiteSeed(secret, 'example.com');
    const b = await deriveSiteSeed(secret, 'other.com');
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);

    const modCanvas = await deriveModuleSeed(a1, 'canvas');
    const modAudio = await deriveModuleSeed(a1, 'audio');
    expect(modCanvas).not.toBe(modAudio);
  });

  test('PRNG is deterministic and sub-seeds do not correlate', () => {
    const seed = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const p1 = createPRNG(seed);
    const p2 = createPRNG(seed);
    expect([p1.next(), p1.next(), p1.nextInt(1, 100)]).toEqual([
      p2.next(),
      p2.next(),
      p2.nextInt(1, 100),
    ]);

    const c1 = p1.subSeed('canvas');
    const a1 = p1.subSeed('audio');
    expect(c1.next()).not.toBe(a1.next());
  });

  test('PSL eTLD+1 extraction handles standard, multi-label, IP, and localhost', () => {
    expect(getETldPlusOne('www.example.com')).toBe('example.com');
    expect(getETldPlusOne('a.b.c.example.co.uk.')).toBe('example.co.uk');
    expect(getETldPlusOne('sub.myapp.github.io')).toBe('myapp.github.io');
    expect(getETldPlusOne('192.168.1.1')).toBe('192.168.1.1');
    expect(getETldPlusOne('localhost')).toBe('localhost');
  });

  test('Allowlist matching supports wildcards, paths, and :standard vs :off caps', () => {
    const m1 = matchAllowlist(DEFAULT_COMPAT_ALLOWLIST, 'https://secure.chase.com/login');
    expect(m1.matched).toBe(true);
    expect(m1.maxLevel).toBe('standard');

    const m2 = matchAllowlist(DEFAULT_COMPAT_ALLOWLIST, 'https://www.google.com/recaptcha/api2/anchor');
    expect(m2.matched).toBe(true);
    expect(m2.maxLevel).toBe('standard');

    const m3 = matchAllowlist(['example.com'], 'https://example.com/test');
    expect(m3.matched).toBe(true);
    expect(m3.maxLevel).toBe('off');

    const m4 = matchAllowlist(DEFAULT_COMPAT_ALLOWLIST, 'https://unlisted-site.org/');
    expect(m4.matched).toBe(false);
  });

  test('pickProfile returns a coherent BrowserProfile deterministically', () => {
    const prng1 = createPRNG('1234567890abcdef1234567890abcdef');
    const prng2 = createPRNG('1234567890abcdef1234567890abcdef');
    const prof1 = pickProfile(prng1);
    const prof2 = pickProfile(prng2);
    expect(prof1).toEqual(prof2);
    expect(BROWSER_PROFILES).toContain(prof1);
  });

  test('settings migration preserves overrides and upgrades schemaVersion', () => {
    const oldRaw = {
      defaultLevel: 'strict' as const,
      siteOverrides: { 'example.com': { level: 'off' as const } },
    };
    const migrated = migrateAndMergeSettings(oldRaw);
    expect(migrated.schemaVersion).toBe(DEFAULT_SETTINGS.schemaVersion);
    expect(migrated.defaultLevel).toBe('strict');
    expect(migrated.siteOverrides['example.com'].level).toBe('off');
    expect(migrated.enabledModules.timezone).toBe(false);
    expect(migrated.enabledModules.canvas).toBe(true);
  });
});
