const { t, applyI18n, loadLang } = window.AMI18N;
const $ = id => document.getElementById(id);

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function pill(text, kind) {
  return `<span class="pill ${kind || ''}">${escapeHtml(text)}</span>`;
}

async function refresh() {
  const tab = await getActiveTab();
  const handle = await idbGet('dirHandle');
  let perm = 'no-handle';
  if (handle) {
    try { perm = await handle.queryPermission({ mode: 'readwrite' }); } catch {}
  }

  const { pendingWrites, config } = await chrome.storage.local.get(['pendingWrites', 'config']);
  const pendingCount = (pendingWrites || []).length;
  const hasApiKey = !!(config?.apiKey);

  const stateResp = await chrome.runtime.sendMessage({ type: 'GET_TAB_STATE', tabId: tab.id });
  const state = stateResp?.state;

  const parts = [];
  parts.push(handle
    ? pill(t('pill_folder', handle.name), perm === 'granted' ? 'ok' : 'warn')
    : pill(t('pill_no_folder'), 'err'));
  parts.push(hasApiKey ? pill(t('pill_api_set'), 'ok') : pill(t('pill_no_api'), 'err'));
  if (pendingCount > 0) parts.push(pill(t('pill_pending', pendingCount), 'warn'));
  if (state) {
    const elapsed = Math.floor((Date.now() - state.startTime) / 1000);
    parts.push(pill(`${state.status} · ${elapsed}s`, state.status === 'saved' ? 'ok' : 'info'));
  }

  let html = parts.join(' ');
  if (state?.lastSummary) {
    html += `<div class="summary">${escapeHtml(state.lastSummary)}</div>`;
  }
  if (perm === 'prompt' && handle) {
    html += `<div class="muted" style="margin-top:6px;">${escapeHtml(t('perm_expired'))}</div>`;
  }
  $('status').innerHTML = html;

  $('trigger').disabled = !tab?.url || !hasApiKey;
  $('flush').disabled = pendingCount === 0 && perm === 'granted';
}

async function trigger() {
  const tab = await getActiveTab();
  $('message').textContent = t('summarizing');
  const r = await chrome.runtime.sendMessage({ type: 'TRIGGER_NOW', tabId: tab.id });
  $('message').textContent = r?.ok ? t('done') : ('Error: ' + (r?.error || 'unknown'));
  await refresh();
}

async function flush() {
  // Need user activation here for requestPermission if needed.
  const handle = await idbGet('dirHandle');
  if (handle) {
    try {
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        perm = await handle.requestPermission({ mode: 'readwrite' });
      }
      if (perm !== 'granted') {
        $('message').textContent = t('permission_denied');
        return;
      }
    } catch (e) {
      $('message').textContent = String(e.message || e);
      return;
    }
  }
  $('message').textContent = t('flushing');
  const r = await chrome.runtime.sendMessage({ type: 'FLUSH_PENDING' });
  $('message').textContent = r?.ok
    ? t('wrote_remaining', r.written, r.remaining)
    : ('Error: ' + (r?.error || 'unknown'));
  await refresh();
}

$('trigger').addEventListener('click', trigger);
$('flush').addEventListener('click', flush);
$('openOptions').addEventListener('click', () => {
  try {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
      return;
    }
  } catch (e) {
    $('message').textContent = 'openOptionsPage failed: ' + (e.message || e);
  }
  chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
});

(async () => {
  await loadLang();
  applyI18n();
  await refresh();
  setInterval(refresh, 1000);
})();
