/**
 * Shared type definitions, constants, and messaging contracts for Farble.
 */

export type ProtectionLevel = 'off' | 'standard' | 'strict';

export const SETTINGS_SCHEMA_VERSION = 1;

export const MODULE_NAMES = [
  'canvas',
  'webgl',
  'audio',
  'navigator',
  'screen',
  'fonts',
  'timing',
  'speech',
  'battery',
  'mediaDevices',
  'webrtc',
  'timezone',
  'connection',
] as const;

export type FarblingModule = (typeof MODULE_NAMES)[number];

export const MODULE_LABELS: Record<FarblingModule, string> = {
  canvas: 'Canvas',
  webgl: 'WebGL / WebGL2',
  audio: 'AudioContext',
  navigator: 'Navigator',
  screen: 'Screen & Window',
  fonts: 'Fonts & Layout',
  timing: 'Performance Timing',
  speech: 'Speech Synthesis',
  battery: 'Battery API',
  mediaDevices: 'Media Devices',
  webrtc: 'WebRTC',
  timezone: 'Timezone & Intl',
  connection: 'Network Info',
};

export interface SiteSettings {
  level: ProtectionLevel;
  enabledModules?: Partial<Record<FarblingModule, boolean>>;
}

export interface GlobalSettings {
  schemaVersion: number;
  defaultLevel: ProtectionLevel;
  siteOverrides: Record<string, SiteSettings>;
  /**
   * Domains in the allowlist.
   * Built-in compatibility entries use `:standard` suffix to auto-lower Strict -> Standard,
   * while plain domain entries default to `'off'`.
   */
  allowlist: string[];
  enabledModules: Record<FarblingModule, boolean>;
  showNotifications: boolean;
  sessionCreated?: number;
}

export const DEFAULT_ENABLED_MODULES: Record<FarblingModule, boolean> = {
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
  timezone: false, // Off by default per spec
  connection: true,
};

export const DEFAULT_COMPAT_ALLOWLIST: string[] = [
  // Banking / Financial (auto-capped to Standard to avoid breaking anti-fraud flows)
  '*.chase.com:standard',
  '*.bankofamerica.com:standard',
  '*.wellsfargo.com:standard',
  // CAPTCHAs
  'challenges.cloudflare.com:standard',
  'www.google.com/recaptcha:standard',
  'hcaptcha.com:standard',
  // Video Calls
  '*.zoom.us:standard',
  '*.teams.microsoft.com:standard',
  'meet.google.com:standard',
  // Canvas / WebGL Editors
  '*.figma.com:standard',
  '*.photopea.com:standard',
];

export const DEFAULT_SETTINGS: GlobalSettings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  defaultLevel: 'standard',
  siteOverrides: {},
  allowlist: [...DEFAULT_COMPAT_ALLOWLIST],
  enabledModules: { ...DEFAULT_ENABLED_MODULES },
  showNotifications: true,
};

export interface PRNG {
  next(): number;
  nextU32(): number;
  nextInt(min: number, max: number): number;
  nextBool(probability?: number): boolean;
  nextFloat(min: number, max: number): number;
  shuffle<T>(arr: T[]): T[];
  pick<T>(arr: readonly T[]): T;
  subSeed(name: string): PRNG;
}

export type PRNGFn = () => number;

export interface FarbleStats {
  increment(module: string, method?: string): void;
  get(key: string): number;
  getAll(): Record<string, number>;
}

export interface StatsReport {
  site: string;
  apiCounts: Record<string, number>;
  moduleCounts: Record<string, number>;
  totalFarbled: number;
}

export interface TabStats {
  site: string;
  apiCounts: Record<string, number>;
  moduleCounts: Record<string, number>;
  totalFarbled: number;
}

export interface BrowserProfile {
  userAgent: string;
  platform: string;
  appVersion: string;
  oscpu: string;
  brands: Array<{ brand: string; version: string }>;
  uaPlatform: string;
  mobile: boolean;
  acceptLanguage: string;
  languages: readonly string[];
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
}

export interface SeedPayload {
  seed: string | null;
  site: string;
  level: ProtectionLevel;
  enabledModules: Record<FarblingModule, boolean>;
}

export type FarbleMessage =
  | { type: 'get-seed'; url?: string }
  | { type: 'get-settings' }
  | { type: 'save-settings'; settings: Partial<GlobalSettings> }
  | { type: 'update-site-level'; site: string; level: ProtectionLevel }
  | { type: 'update-site-module'; site: string; moduleId: FarblingModule; enabled: boolean }
  | { type: 'report-broken-site'; site: string }
  | { type: 'new-identity' }
  | { type: 'get-stats'; tabId?: number }
  | { type: 'report-stats'; stats: StatsReport }
  | { type: 'check-rfp' };

export type FarbleResponse =
  | ({ type: 'seed-response' } & SeedPayload)
  | { type: 'settings-response'; settings: GlobalSettings }
  | { type: 'stats-response'; stats: TabStats | null }
  | { type: 'rfp-response'; enabled: boolean }
  | { type: 'ack'; sessionCreated?: number }
  | { type: 'error'; message: string };
