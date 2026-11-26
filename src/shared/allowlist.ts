/**
 * Farble — Compatibility & user allowlist matching helpers.
 *
 * Supports:
 * - Exact hostnames: "example.com"
 * - Wildcard subdomains: "*.chase.com" (matches chase.com and a.b.chase.com)
 * - Path prefixes: "www.google.com/recaptcha"
 * - Optional level cap suffix: "domain:standard" (caps Strict -> Standard)
 *   Plain entries without a suffix lower protection to "off".
 */
import type { ProtectionLevel } from './types';

export interface AllowlistMatch {
  matched: boolean;
  maxLevel: ProtectionLevel;
}

function parseEntry(raw: string): { pattern: string; maxLevel: ProtectionLevel } {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.endsWith(':standard')) {
    return { pattern: trimmed.slice(0, -':standard'.length), maxLevel: 'standard' };
  }
  if (trimmed.endsWith(':off')) {
    return { pattern: trimmed.slice(0, -':off'.length), maxLevel: 'off' };
  }
  return { pattern: trimmed, maxLevel: 'off' };
}

function matchPattern(pattern: string, hostname: string, pathname: string): boolean {
  if (!pattern) return false;

  const slashIdx = pattern.indexOf('/');
  const hostPattern = slashIdx >= 0 ? pattern.slice(0, slashIdx) : pattern;
  const pathPattern = slashIdx >= 0 ? pattern.slice(slashIdx) : null;

  if (pathPattern && !pathname.toLowerCase().startsWith(pathPattern)) {
    return false;
  }

  const host = hostname.toLowerCase();
  if (hostPattern.startsWith('*.')) {
    const base = hostPattern.slice(2);
    return host === base || host.endsWith('.' + base);
  }
  return host === hostPattern;
}

/**
 * Evaluate whether a URL/site matches the allowlist and return the most restrictive
 * cap if multiple rules match (`off` overrides `standard`).
 */
export function matchAllowlist(
  allowlist: readonly string[],
  siteOrUrl: string,
  fallbackHost?: string
): AllowlistMatch {
  let hostname = fallbackHost || siteOrUrl;
  let pathname = '/';
  try {
    if (siteOrUrl.includes('://')) {
      const u = new URL(siteOrUrl);
      hostname = u.hostname;
      pathname = u.pathname || '/';
    }
  } catch {
    // use siteOrUrl as hostname
  }

  let matched = false;
  let maxLevel: ProtectionLevel = 'strict';

  for (const entry of allowlist) {
    const { pattern, maxLevel: entryMax } = parseEntry(entry);
    if (matchPattern(pattern, hostname, pathname)) {
      matched = true;
      if (entryMax === 'off') {
        return { matched: true, maxLevel: 'off' };
      }
      if (entryMax === 'standard') {
        maxLevel = 'standard';
      }
    }
  }

  return { matched, maxLevel };
}
