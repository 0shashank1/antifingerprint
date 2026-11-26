/**
 * Farble — Popup Controller
 */
import {
  type FarblingModule,
  type FarbleResponse,
  type ProtectionLevel,
  type TabStats,
  DEFAULT_ENABLED_MODULES,
  MODULE_LABELS,
  MODULE_NAMES,
} from '../shared/types';
import { getETldPlusOne } from '../shared/psl';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const $$ = (sel: string): NodeListOf<HTMLElement> => document.querySelectorAll(sel);

let currentTabId: number | undefined;
let currentSite = '';
let currentLevel: ProtectionLevel = 'standard';
let currentModules: Record<FarblingModule, boolean> = { ...DEFAULT_ENABLED_MODULES };
let statsInterval: ReturnType<typeof setInterval> | null = null;

async function sendMsg<T extends FarbleResponse>(payload: Record<string, unknown>): Promise<T | null> {
  try {
    return (await browser.runtime.sendMessage(payload)) as T;
  } catch {
    return null;
  }
}

function updateShield(level: ProtectionLevel): void {
  $('#shield').className = `shield ${level}`;
  $$('.level-btn').forEach((btn) => {
    btn.classList.remove('active-off', 'active-standard', 'active-strict');
    if (btn.dataset.level === level) {
      btn.classList.add(`active-${level}`);
    }
  });
}

function renderStats(stats: TabStats | null): void {
  const grid = $('#stats-grid');
  const totalEl = $('#total-count');

  if (!stats || Object.keys(stats.apiCounts).length === 0) {
    totalEl.textContent = '0';
    const empty = document.createElement('div');
    empty.className = 'no-stats';
    empty.textContent = 'No API calls farbled yet';
    grid.replaceChildren(empty);
    return;
  }

  totalEl.textContent = String(stats.totalFarbled);
  const entries = Object.entries(stats.apiCounts).sort(([, a], [, b]) => b - a);
  const items = entries.map(([api, count]) => {
    const item = document.createElement('div');
    item.className = 'stat-item';
    item.title = api;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'api-name';
    nameSpan.textContent = api;

    const countSpan = document.createElement('span');
    countSpan.className = 'api-count';
    countSpan.textContent = String(count);

    item.append(nameSpan, countSpan);
    return item;
  });
  grid.replaceChildren(...items);
}

function renderModules(modules: Record<FarblingModule, boolean>): void {
  const list = $('#module-list');
  const rows = MODULE_NAMES.map((mod) => {
    const enabled = modules[mod] !== false;

    const row = document.createElement('div');
    row.className = 'module-row';

    const labelSpan = document.createElement('span');
    labelSpan.className = 'module-name';
    labelSpan.textContent = MODULE_LABELS[mod];

    const toggleLabel = document.createElement('label');
    toggleLabel.className = 'toggle';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.module = mod;
    input.checked = enabled;
    input.addEventListener('change', () => {
      currentModules[mod] = input.checked;
      void sendMsg({
        type: 'update-site-module',
        site: currentSite,
        moduleId: mod,
        enabled: input.checked,
      });
    });

    const slider = document.createElement('span');
    slider.className = 'slider';

    toggleLabel.append(input, slider);
    row.append(labelSpan, toggleLabel);
    return row;
  });
  list.replaceChildren(...rows);
}

async function handleLevelChange(level: ProtectionLevel): Promise<void> {
  currentLevel = level;
  updateShield(level);
  await sendMsg({
    type: 'update-site-level',
    site: currentSite,
    level,
  });
}

async function refreshStats(): Promise<void> {
  if (currentTabId === undefined) return;
  const res = await sendMsg<Extract<FarbleResponse, { type: 'stats-response' }>>({
    type: 'get-stats',
    tabId: currentTabId,
  });
  if (res && res.type === 'stats-response') {
    renderStats(res.stats);
  }
}

async function init(): Promise<void> {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  currentTabId = tab?.id;
  const url = tab?.url;

  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    $('#hostname').textContent = 'Internal or unsupported page';
    updateShield('off');
    return;
  }

  const host = new URL(url).hostname;
  currentSite = getETldPlusOne(host) || host;
  $('#hostname').textContent = currentSite === host ? host : `${host} (${currentSite})`;

  const [seedRes, rfpRes] = await Promise.all([
    sendMsg<Extract<FarbleResponse, { type: 'seed-response' }>>({ type: 'get-seed', url }),
    sendMsg<Extract<FarbleResponse, { type: 'rfp-response' }>>({ type: 'check-rfp' }),
  ]);

  if (rfpRes && rfpRes.type === 'rfp-response' && rfpRes.enabled) {
    $('#rfp-banner').classList.add('visible');
  }

  if (seedRes && seedRes.type === 'seed-response') {
    currentLevel = seedRes.level;
    currentModules = { ...DEFAULT_ENABLED_MODULES, ...seedRes.enabledModules };
  }

  updateShield(currentLevel);
  renderModules(currentModules);
  await refreshStats();

  $$('.level-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      void handleLevelChange(btn.dataset.level as ProtectionLevel);
    });
  });

  $('#btn-new-identity').addEventListener('click', async () => {
    const btn = $('#btn-new-identity') as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = '⏳ Rotating…';
    await sendMsg({ type: 'new-identity' });
    btn.textContent = '✅ Identity Rotated';
    if (currentTabId !== undefined) {
      browser.tabs.reload(currentTabId).catch(() => {});
    }
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = '🔄 New Identity';
    }, 1200);
  });

  $('#btn-report').addEventListener('click', async () => {
    await handleLevelChange('off');
    await sendMsg({ type: 'report-broken-site', site: currentSite });
    const btn = $('#btn-report') as HTMLButtonElement;
    btn.textContent = '✅ Disabled for site';
    btn.disabled = true;
    setTimeout(() => {
      btn.textContent = '⚠️ Disable / Report';
      btn.disabled = false;
    }, 1800);
  });

  $('#open-options').addEventListener('click', (e) => {
    e.preventDefault();
    browser.runtime.openOptionsPage();
    window.close();
  });

  statsInterval = setInterval(() => {
    void refreshStats();
  }, 2000);
}

window.addEventListener('unload', () => {
  if (statsInterval !== null) clearInterval(statsInterval);
});

document.addEventListener('DOMContentLoaded', () => {
  void init();
});
