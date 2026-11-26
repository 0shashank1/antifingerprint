/**
 * Farble — Background Script / Service Worker
 *
 * Responsibilities:
 *  1. Session secret lifecycle (32-byte random token in browser.storage.session)
 *  2. Per-site seed derivation via HMAC-SHA256(sessionSecret, topLevel eTLD+1)
 *  3. Settings schema, migration, allowlist matching, and per-site overrides
 *  4. Unified message routing (content bridge, popup, options)
 *  5. HTTP header rewriting (User-Agent & Accept-Language consistency)
 *  6. privacy.resistFingerprinting conflict detection & warning
 *  7. WebRTC IP handling policy enforcement
 */

import {
  type GlobalSettings,
  type ProtectionLevel,
  type FarblingModule,
  type FarbleMessage,
  type FarbleResponse,
  type StatsReport,
  type TabStats,
  DEFAULT_SETTINGS,
  DEFAULT_ENABLED_MODULES,
  SETTINGS_SCHEMA_VERSION,
  MODULE_NAMES,
} from '../shared/types';
import { generateSessionSecret as genSecretHex, deriveSiteSeed } from '../shared/hmac';
import { createPRNG } from '../shared/prng';
import { pickProfile } from '../shared/profiles';
import { getETldPlusOne } from '../shared/psl';
import { matchAllowlist } from '../shared/allowlist';

const SESSION_SECRET_KEY = 'farble_session_secret';
const SESSION_CREATED_KEY = 'farble_session_created';
const SETTINGS_STORAGE_KEY = 'farble_settings';
const RFP_BADGE_TEXT = 'RFP';
const RFP_BADGE_COLOR = '#E74C3C';

let sessionSecret: string | null = null;
let sessionCreated: number = Date.now();
let currentSettings: GlobalSettings = structuredClone(DEFAULT_SETTINGS);
const tabStats = new Map<number, TabStats>();
/** In-memory cache of site -> derived seed hex for fast synchronous header rewriting. */
const siteSeedCache = new Map<string, string>();

// ---------------------------------------------------------------------------
// Badge Helper (MV3 action / MV2 browserAction compatible)
// ---------------------------------------------------------------------------

function getActionApi(): typeof browser.action | undefined {
  return (browser as any).action ?? (browser as any).browserAction;
}

async function setBadge(text: string, color?: string, title?: string): Promise<void> {
  const action = getActionApi();
  if (!action) return;
  try {
    await action.setBadgeText({ text });
    if (color) await action.setBadgeBackgroundColor({ color });
    if (title) await action.setTitle({ title });
  } catch {
    // Ignore when action API is unavailable
  }
}

// ---------------------------------------------------------------------------
// Session Secret Management
// ---------------------------------------------------------------------------

async function generateNewSessionSecret(): Promise<string> {
  const secret = await genSecretHex();
  sessionSecret = secret;
  sessionCreated = Date.now();
  siteSeedCache.clear();

  if (browser.storage?.session) {
    try {
      await browser.storage.session.set({
        [SESSION_SECRET_KEY]: secret,
        [SESSION_CREATED_KEY]: sessionCreated,
      });
    } catch {
      // Fallback to in-memory only
    }
  }
  return secret;
}

async function ensureSessionSecret(): Promise<string> {
  if (sessionSecret) return sessionSecret;

  if (browser.storage?.session) {
    try {
      const stored = await browser.storage.session.get([
        SESSION_SECRET_KEY,
        SESSION_CREATED_KEY,
      ]);
      if (typeof stored[SESSION_SECRET_KEY] === 'string' && stored[SESSION_SECRET_KEY].length === 64) {
        sessionSecret = stored[SESSION_SECRET_KEY];
        sessionCreated =
          typeof stored[SESSION_CREATED_KEY] === 'number'
            ? stored[SESSION_CREATED_KEY]
            : Date.now();
        return sessionSecret;
      }
    } catch {
      // Ignore session storage errors
    }
  }
  return generateNewSessionSecret();
}

// ---------------------------------------------------------------------------
// Site Extraction & Seed Derivation
// ---------------------------------------------------------------------------

function hostnameFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function siteFromUrl(url: string): string {
  const host = hostnameFromUrl(url);
  if (!host) return 'unknown';
  return getETldPlusOne(host) || host;
}

async function getOrDeriveSiteSeed(site: string): Promise<string> {
  const cached = siteSeedCache.get(site);
  if (cached) return cached;

  const secret = await ensureSessionSecret();
  const seed = await deriveSiteSeed(secret, site);
  siteSeedCache.set(site, seed);
  return seed;
}

// ---------------------------------------------------------------------------
// Settings Management & Migration
// ---------------------------------------------------------------------------

export function migrateAndMergeSettings(raw: Partial<GlobalSettings> | undefined): GlobalSettings {
  const merged: GlobalSettings = structuredClone(DEFAULT_SETTINGS);
  if (!raw || typeof raw !== 'object') return merged;

  const version = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 0;

  if (raw.defaultLevel === 'off' || raw.defaultLevel === 'standard' || raw.defaultLevel === 'strict') {
    merged.defaultLevel = raw.defaultLevel;
  }
  if (typeof raw.showNotifications === 'boolean') {
    merged.showNotifications = raw.showNotifications;
  }
  if (raw.siteOverrides && typeof raw.siteOverrides === 'object') {
    for (const [site, override] of Object.entries(raw.siteOverrides)) {
      if (override && typeof override === 'object' && override.level) {
        merged.siteOverrides[site] = {
          level: override.level,
          enabledModules: override.enabledModules ? { ...override.enabledModules } : undefined,
        };
      }
    }
  }
  if (Array.isArray(raw.allowlist)) {
    merged.allowlist = raw.allowlist.filter((d): d is string => typeof d === 'string' && d.trim().length > 0);
  }
  if (raw.enabledModules && typeof raw.enabledModules === 'object') {
    for (const mod of MODULE_NAMES) {
      if (typeof raw.enabledModules[mod] === 'boolean') {
        merged.enabledModules[mod] = raw.enabledModules[mod];
      }
    }
  }

  // Schema migrations
  if (version < 1) {
    // v0 -> v1: ensure timezone stays off unless explicitly turned on
    if (!raw.enabledModules || raw.enabledModules.timezone === undefined) {
      merged.enabledModules.timezone = DEFAULT_ENABLED_MODULES.timezone;
    }
  }

  merged.schemaVersion = SETTINGS_SCHEMA_VERSION;
  return merged;
}

async function loadSettings(): Promise<GlobalSettings> {
  try {
    const stored = await browser.storage.local.get(SETTINGS_STORAGE_KEY);
    const raw = stored[SETTINGS_STORAGE_KEY] as Partial<GlobalSettings> | undefined;
    if (!raw) {
      currentSettings = structuredClone(DEFAULT_SETTINGS);
      await saveSettings(currentSettings);
      return currentSettings;
    }
    currentSettings = migrateAndMergeSettings(raw);
    return currentSettings;
  } catch {
    currentSettings = structuredClone(DEFAULT_SETTINGS);
    return currentSettings;
  }
}

async function saveSettings(settings: GlobalSettings): Promise<void> {
  currentSettings = settings;
  await browser.storage.local.set({ [SETTINGS_STORAGE_KEY]: settings });
}

const LEVEL_RANK: Record<ProtectionLevel, number> = {
  off: 0,
  standard: 1,
  strict: 2,
};

function capLevel(current: ProtectionLevel, max: ProtectionLevel): ProtectionLevel {
  return LEVEL_RANK[current] > LEVEL_RANK[max] ? max : current;
}

/**
 * Resolve effective protection level for a site.
 * Explicit per-site override takes priority; otherwise global default is capped by allowlist.
 */
function getEffectiveLevel(site: string, fullUrl?: string): ProtectionLevel {
  const override = currentSettings.siteOverrides[site];
  const base = override?.level ?? currentSettings.defaultLevel;
  // If user explicitly set an override for this site, honor it; otherwise apply allowlist cap
  if (override?.level !== undefined) {
    return override.level;
  }
  const allowMatch = matchAllowlist(currentSettings.allowlist, fullUrl || site, site);
  if (allowMatch.matched) {
    return capLevel(base, allowMatch.maxLevel);
  }
  return base;
}

function getEnabledModules(site: string): Record<FarblingModule, boolean> {
  const result = { ...currentSettings.enabledModules };
  const override = currentSettings.siteOverrides[site]?.enabledModules;
  if (override) {
    for (const mod of MODULE_NAMES) {
      if (typeof override[mod] === 'boolean') {
        result[mod] = override[mod]!;
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Top-Level Site Resolution (Third-party iframes inherit top-level seed!)
// ---------------------------------------------------------------------------

async function resolveTopLevelContext(
  sender: browser.runtime.MessageSender,
  requestedUrl?: string
): Promise<{ site: string; topUrl: string }> {
  const tabId = sender.tab?.id;
  if (tabId !== undefined && tabId >= 0) {
    try {
      const tab = await browser.tabs.get(tabId);
      if (tab.url && !tab.url.startsWith('about:')) {
        return { site: siteFromUrl(tab.url), topUrl: tab.url };
      }
    } catch {
      // Tab unavailable
    }
  }
  if (sender.tab?.url && !sender.tab.url.startsWith('about:')) {
    return { site: siteFromUrl(sender.tab.url), topUrl: sender.tab.url };
  }
  const fallbackUrl = requestedUrl || sender.url || '';
  return { site: siteFromUrl(fallbackUrl), topUrl: fallbackUrl };
}

// ---------------------------------------------------------------------------
// Message Handling
// ---------------------------------------------------------------------------

async function handleMessage(
  message: FarbleMessage,
  sender: browser.runtime.MessageSender
): Promise<FarbleResponse> {
  switch (message.type) {
    case 'get-seed': {
      const { site, topUrl } = await resolveTopLevelContext(sender, message.url);
      const level = getEffectiveLevel(site, topUrl);
      const enabledModules = getEnabledModules(site);

      if (level === 'off') {
        return {
          type: 'seed-response',
          seed: null,
          site,
          level,
          enabledModules,
        };
      }

      const seed = await getOrDeriveSiteSeed(site);
      return {
        type: 'seed-response',
        seed,
        site,
        level,
        enabledModules,
      };
    }

    case 'get-settings': {
      return {
        type: 'settings-response',
        settings: {
          ...currentSettings,
          sessionCreated,
        },
      };
    }

    case 'save-settings': {
      const merged = migrateAndMergeSettings({
        ...currentSettings,
        ...message.settings,
      });
      await saveSettings(merged);
      return { type: 'ack' };
    }

    case 'update-site-level': {
      const site = getETldPlusOne(message.site) || message.site;
      const existing = currentSettings.siteOverrides[site];
      currentSettings.siteOverrides[site] = {
        level: message.level,
        enabledModules: existing?.enabledModules,
      };
      await saveSettings(currentSettings);
      return { type: 'ack' };
    }

    case 'update-site-module': {
      const site = getETldPlusOne(message.site) || message.site;
      const existing = currentSettings.siteOverrides[site];
      const level = existing?.level ?? getEffectiveLevel(site);
      currentSettings.siteOverrides[site] = {
        level,
        enabledModules: {
          ...(existing?.enabledModules || {}),
          [message.moduleId]: message.enabled,
        },
      };
      await saveSettings(currentSettings);
      return { type: 'ack' };
    }

    case 'report-broken-site': {
      const site = getETldPlusOne(message.site) || message.site;
      const existing = currentSettings.siteOverrides[site];
      currentSettings.siteOverrides[site] = {
        level: 'off',
        enabledModules: existing?.enabledModules,
      };
      await saveSettings(currentSettings);
      return { type: 'ack' };
    }

    case 'new-identity': {
      await generateNewSessionSecret();
      await setBadge('NEW', '#27AE60');
      setTimeout(() => {
        void warnIfRfpEnabled(true);
      }, 2500);
      return { type: 'ack', sessionCreated };
    }

    case 'get-stats': {
      const tabId = message.tabId ?? sender.tab?.id;
      if (tabId === undefined) {
        return { type: 'stats-response', stats: null };
      }
      return {
        type: 'stats-response',
        stats: tabStats.get(tabId) ?? null,
      };
    }

    case 'report-stats': {
      const tabId = sender.tab?.id;
      const stats: StatsReport = message.stats;
      if (tabId !== undefined && stats) {
        const existing = tabStats.get(tabId);
        if (existing && existing.site === stats.site) {
          for (const [api, count] of Object.entries(stats.apiCounts || {})) {
            existing.apiCounts[api] = (existing.apiCounts[api] ?? 0) + count;
          }
          for (const [mod, count] of Object.entries(stats.moduleCounts || {})) {
            existing.moduleCounts[mod] = (existing.moduleCounts[mod] ?? 0) + count;
          }
          existing.totalFarbled += stats.totalFarbled || 0;
        } else {
          tabStats.set(tabId, {
            site: stats.site,
            apiCounts: { ...(stats.apiCounts || {}) },
            moduleCounts: { ...(stats.moduleCounts || {}) },
            totalFarbled: stats.totalFarbled || 0,
          });
        }
      }
      return { type: 'ack' };
    }

    case 'check-rfp': {
      const enabled = await checkResistFingerprinting();
      return { type: 'rfp-response', enabled };
    }

    default:
      return {
        type: 'error',
        message: `Unknown message type: ${(message as { type: string }).type}`,
      };
  }
}

// ---------------------------------------------------------------------------
// Header Rewriting (Consistent User-Agent & Accept-Language)
// ---------------------------------------------------------------------------

function setupHeaderRewriting(): void {
  if (!browser.webRequest?.onBeforeSendHeaders) return;

  const filter: browser.webRequest.RequestFilter = {
    urls: ['<all_urls>'],
    types: ['main_frame', 'sub_frame', 'xmlhttprequest', 'other', 'script', 'stylesheet', 'image'],
  };

  browser.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      // Attribute sub-requests to top-level documentUrl/originUrl when available
      const topUrl = details.type === 'main_frame'
        ? details.url
        : details.documentUrl || details.originUrl || details.url;
      const site = siteFromUrl(topUrl);
      const level = getEffectiveLevel(site, topUrl);

      if (level === 'off') return {};
      const modules = getEnabledModules(site);
      if (!modules.navigator) return {};

      const seed = siteSeedCache.get(site);
      if (!seed || !details.requestHeaders) return {};

      const navPrng = createPRNG(seed).subSeed('navigator');
      const profile = pickProfile(navPrng);

      let modified = false;
      for (const header of details.requestHeaders) {
        const lower = header.name.toLowerCase();
        // Match User-Agent in Strict mode (when JS UA spoofing is active)
        if (lower === 'user-agent' && level === 'strict') {
          header.value = profile.userAgent;
          modified = true;
        }
        // Keep Accept-Language consistent with navigator.languages
        if (lower === 'accept-language') {
          header.value = profile.acceptLanguage;
          modified = true;
        }
      }

      if (modified) {
        return { requestHeaders: details.requestHeaders };
      }
      return {};
    },
    filter,
    ['blocking', 'requestHeaders']
  );
}

// ---------------------------------------------------------------------------
// RFP Conflict Detection & WebRTC IP Policy
// ---------------------------------------------------------------------------

async function checkResistFingerprinting(): Promise<boolean> {
  try {
    const res = await browser.privacy.websites.resistFingerprinting.get({});
    return res.value === true;
  } catch {
    return false;
  }
}

async function warnIfRfpEnabled(clearIfDisabled = false): Promise<void> {
  const rfpOn = await checkResistFingerprinting();
  if (rfpOn) {
    await setBadge(
      RFP_BADGE_TEXT,
      RFP_BADGE_COLOR,
      'Farble: privacy.resistFingerprinting is enabled and conflicts with Farble.'
    );
    if (currentSettings.showNotifications && browser.notifications?.create) {
      try {
        await browser.notifications.create('farble-rfp-warning', {
          type: 'basic',
          title: 'Farble — Conflict Detected',
          message:
            'Firefox privacy.resistFingerprinting is enabled. Farble recommends disabling one of them to avoid conflicts.',
          iconUrl: browser.runtime.getURL('icons/icon-48.png'),
        });
      } catch {
        // Ignore notification errors
      }
    }
  } else if (clearIfDisabled) {
    await setBadge('', '#4A90D9', 'Farble');
  }
}

async function enforceWebRtcPolicy(): Promise<void> {
  try {
    await browser.privacy.network.webRTCIPHandlingPolicy.set({
      value: 'default_public_interface_only',
    });
  } catch {
    // Unavailable or denied
  }
}

// ---------------------------------------------------------------------------
// Tab Lifecycle & Initialization
// ---------------------------------------------------------------------------

function setupTabTracking(): void {
  browser.tabs?.onRemoved?.addListener((tabId) => {
    tabStats.delete(tabId);
  });

  browser.webNavigation?.onCommitted?.addListener((details) => {
    if (details.frameId === 0) {
      tabStats.delete(details.tabId);
      const site = siteFromUrl(details.url);
      // Pre-warm seed cache for subsequent sub-requests on this page
      void getOrDeriveSiteSeed(site);
    }
  });
}

async function init(): Promise<void> {
  await loadSettings();
  await ensureSessionSecret();

  browser.runtime.onMessage.addListener(
    (message: unknown, sender: browser.runtime.MessageSender) => {
      if (
        !message ||
        typeof message !== 'object' ||
        !('type' in message) ||
        typeof (message as { type: unknown }).type !== 'string'
      ) {
        return undefined;
      }
      return handleMessage(message as FarbleMessage, sender);
    }
  );

  setupHeaderRewriting();
  setupTabTracking();
  await enforceWebRtcPolicy();
  await warnIfRfpEnabled();
}

if (typeof browser !== 'undefined') {
  browser.runtime?.onInstalled?.addListener(async () => {
    await loadSettings();
  });

  browser.runtime?.onStartup?.addListener(async () => {
    await generateNewSessionSecret();
  });

  browser.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[SETTINGS_STORAGE_KEY]) {
      const newVal = changes[SETTINGS_STORAGE_KEY].newValue as Partial<GlobalSettings> | undefined;
      if (newVal) {
        currentSettings = migrateAndMergeSettings(newVal);
      }
    }
  });

  init().catch((err) => {
    console.error('[Farble] Background initialization failed:', err);
  });
}
