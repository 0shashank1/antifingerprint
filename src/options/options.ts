/**
 * Farble — Options Page Controller
 */
import {
  type FarblingModule,
  type FarbleResponse,
  type GlobalSettings,
  type ProtectionLevel,
  DEFAULT_SETTINGS,
  MODULE_LABELS,
  MODULE_NAMES,
} from '../shared/types';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;

let settings: GlobalSettings = structuredClone(DEFAULT_SETTINGS);
let saveTimer: ReturnType<typeof setTimeout> | null = null;

async function sendMsg<T extends FarbleResponse>(payload: Record<string, unknown>): Promise<T | null> {
  try {
    return (await browser.runtime.sendMessage(payload)) as T;
  } catch {
    return null;
  }
}

function showToast(message: string): void {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}

function debouncedSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    await sendMsg({ type: 'save-settings', settings });
    showToast('Settings saved');
  }, 350);
}

function renderDefaultLevel(): void {
  $<HTMLSelectElement>('#default-level').value = settings.defaultLevel;
}

function renderModuleControls(): void {
  const container = $('#module-controls');
  const rows = MODULE_NAMES.map((mod) => {
    const enabled = settings.enabledModules[mod] !== false;

    const row = document.createElement('div');
    row.className = 'form-row';

    const label = document.createElement('label');
    label.textContent = MODULE_LABELS[mod];

    const toggleLabel = document.createElement('label');
    toggleLabel.className = 'toggle';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.module = mod;
    input.checked = enabled;
    input.addEventListener('change', () => {
      settings.enabledModules[mod] = input.checked;
      debouncedSave();
    });

    const slider = document.createElement('span');
    slider.className = 'slider';

    toggleLabel.append(input, slider);
    row.append(label, toggleLabel);
    return row;
  });
  container.replaceChildren(...rows);
}

function renderAllowlist(): void {
  const container = $('#allowlist');
  if (settings.allowlist.length === 0) {
    const empty = document.createElement('span');
    empty.style.fontSize = '12px';
    empty.style.color = 'var(--text-secondary)';
    empty.textContent = 'No domains in allowlist';
    container.replaceChildren(empty);
    return;
  }

  const tags = settings.allowlist.map((entry) => {
    const tag = document.createElement('span');
    tag.className = 'domain-tag';
    tag.append(document.createTextNode(entry + ' '));

    const btn = document.createElement('button');
    btn.className = 'remove-domain';
    btn.textContent = '×';
    btn.addEventListener('click', () => {
      settings.allowlist = settings.allowlist.filter((d) => d !== entry);
      renderAllowlist();
      debouncedSave();
    });

    tag.append(btn);
    return tag;
  });
  container.replaceChildren(...tags);
}

function renderSiteOverrides(): void {
  const container = $('#overrides-container');
  const entries = Object.entries(settings.siteOverrides);
  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No site-specific overrides';
    container.replaceChildren(empty);
    return;
  }

  const table = document.createElement('table');
  table.className = 'overrides-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const heading of ['Site (eTLD+1)', 'Level', 'Modules', '']) {
    const th = document.createElement('th');
    th.textContent = heading;
    headRow.append(th);
  }
  thead.append(headRow);

  const tbody = document.createElement('tbody');
  for (const [site, override] of entries) {
    const modCount = override.enabledModules
      ? `${Object.values(override.enabledModules).filter(Boolean).length}/${Object.keys(override.enabledModules).length} custom`
      : 'Global';

    const tr = document.createElement('tr');

    const tdSite = document.createElement('td');
    tdSite.textContent = site;

    const tdLevel = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `level-badge ${override.level}`;
    badge.textContent = override.level;
    tdLevel.append(badge);

    const tdMods = document.createElement('td');
    tdMods.textContent = modCount;

    const tdAction = document.createElement('td');
    const removeBtn = document.createElement('button');
    removeBtn.className = 'btn btn-danger btn-sm';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => {
      delete settings.siteOverrides[site];
      renderSiteOverrides();
      debouncedSave();
    });
    tdAction.append(removeBtn);

    tr.append(tdSite, tdLevel, tdMods, tdAction);
    tbody.append(tr);
  }

  table.append(thead, tbody);
  container.replaceChildren(table);
}

function renderSessionInfo(): void {
  const secretStatus = $('#secret-status');
  secretStatus.textContent = 'Active (32-byte ephemeral)';
  secretStatus.style.color = 'var(--success)';

  const sessionCreated = $('#session-created');
  sessionCreated.textContent = settings.sessionCreated
    ? new Date(settings.sessionCreated).toLocaleString()
    : 'Current browser session';
}

function renderAll(): void {
  renderDefaultLevel();
  renderModuleControls();
  renderAllowlist();
  renderSiteOverrides();
  renderSessionInfo();
}

function bindEvents(): void {
  $<HTMLSelectElement>('#default-level').addEventListener('change', (e) => {
    settings.defaultLevel = (e.target as HTMLSelectElement).value as ProtectionLevel;
    debouncedSave();
  });

  const addAllowlist = () => {
    const input = $<HTMLInputElement>('#allowlist-input');
    const domain = input.value.trim().toLowerCase();
    if (!domain) return;
    if (!/^(\*\.)?[a-z0-9]+([-.][a-z0-9]+)*\.[a-z]{2,}(\/[^\s]*)?(:(off|standard))?$/i.test(domain)) {
      showToast('Invalid domain pattern (e.g. example.com or *.example.com:standard)');
      return;
    }
    if (settings.allowlist.includes(domain)) {
      showToast('Domain already in allowlist');
      return;
    }
    settings.allowlist.push(domain);
    input.value = '';
    renderAllowlist();
    debouncedSave();
  };

  $('#btn-add-allowlist').addEventListener('click', addAllowlist);
  $<HTMLInputElement>('#allowlist-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addAllowlist();
  });

  $('#btn-export').addEventListener('click', () => {
    const data = JSON.stringify(settings, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `farble-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Settings exported');
  });

  $('#btn-import').addEventListener('click', () => {
    $<HTMLInputElement>('#file-import').click();
  });

  $<HTMLInputElement>('#file-import').addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const imported = JSON.parse(String(reader.result)) as Partial<GlobalSettings>;
        if (!imported || typeof imported !== 'object' || !imported.defaultLevel) {
          showToast('Invalid settings JSON');
          return;
        }
        await sendMsg({ type: 'save-settings', settings: imported });
        const refreshed = await sendMsg<Extract<FarbleResponse, { type: 'settings-response' }>>({
          type: 'get-settings',
        });
        if (refreshed && refreshed.type === 'settings-response') {
          settings = refreshed.settings;
        }
        renderAll();
        showToast('Settings imported');
      } catch {
        showToast('Failed to parse JSON file');
      }
    };
    reader.readAsText(file);
    (e.target as HTMLInputElement).value = '';
  });

  $('#btn-regen-secret').addEventListener('click', async () => {
    const res = await sendMsg<Extract<FarbleResponse, { type: 'ack' }>>({ type: 'new-identity' });
    if (res && res.type === 'ack' && res.sessionCreated) {
      settings.sessionCreated = res.sessionCreated;
    } else {
      settings.sessionCreated = Date.now();
    }
    renderSessionInfo();
    showToast('Session secret regenerated');
  });

  $('#btn-reset-all').addEventListener('click', async () => {
    if (!confirm('Reset all Farble settings to defaults?')) return;
    settings = structuredClone(DEFAULT_SETTINGS);
    renderAll();
    await sendMsg({ type: 'save-settings', settings });
    showToast('Settings reset to defaults');
  });
}

async function init(): Promise<void> {
  try {
    const manifest = browser.runtime.getManifest();
    $('#version').textContent = `v${manifest.version}`;
    $('#about-version').textContent = manifest.version;
  } catch {
    // Ignore outside extension context
  }

  const [settingsRes, rfpRes] = await Promise.all([
    sendMsg<Extract<FarbleResponse, { type: 'settings-response' }>>({ type: 'get-settings' }),
    sendMsg<Extract<FarbleResponse, { type: 'rfp-response' }>>({ type: 'check-rfp' }),
  ]);

  if (settingsRes && settingsRes.type === 'settings-response') {
    settings = settingsRes.settings;
  }

  if (rfpRes && rfpRes.type === 'rfp-response') {
    const alertEl = $('.alert-warning');
    if (alertEl) {
      const icon = document.createElement('span');
      icon.className = 'alert-icon';
      const body = document.createElement('div');
      if (rfpRes.enabled) {
        icon.textContent = '⚠️';
        const strong1 = document.createElement('strong');
        strong1.textContent = 'CONFLICT ACTIVE:';
        const code = document.createElement('code');
        code.textContent = 'privacy.resistFingerprinting';
        const strong2 = document.createElement('strong');
        strong2.textContent = 'enabled';
        const codeCfg = document.createElement('code');
        codeCfg.textContent = 'about:config';
        body.append(
          strong1,
          ' ',
          code,
          ' is currently ',
          strong2,
          ' in Firefox. Disable it in ',
          codeCfg,
          ' or disable Farble to avoid conflicts.'
        );
      } else {
        icon.textContent = '✅';
        const strong = document.createElement('strong');
        strong.textContent = 'privacy.resistFingerprinting';
        body.append(strong, ' is currently disabled — no conflicts detected.');
      }
      alertEl.replaceChildren(icon, body);
    }
  }

  renderAll();
  bindEvents();
}

document.addEventListener('DOMContentLoaded', () => {
  void init();
});
