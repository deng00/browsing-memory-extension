const { idbGet } = window.AMIDB;
const $ = id => document.getElementById(id);

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function pill(text, kind) {
  return `<span class="pill ${kind || ''}">${text}</span>`;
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
    ? pill(`Folder: ${handle.name}`, perm === 'granted' ? 'ok' : 'warn')
    : pill('No folder', 'err'));
  parts.push(hasApiKey ? pill('API set', 'ok') : pill('No API key', 'err'));
  if (pendingCount > 0) parts.push(pill(`Pending: ${pendingCount}`, 'warn'));
  if (state) {
    const elapsed = Math.floor((Date.now() - state.startTime) / 1000);
    parts.push(pill(`${state.status} · ${elapsed}s`, state.status === 'saved' ? 'ok' : 'info'));
  }

  let html = parts.join(' ');
  if (state?.lastSummary) {
    html += `<div class="summary">${state.lastSummary}</div>`;
  }
  if (perm === 'prompt' && handle) {
    html += `<div class="muted" style="margin-top:6px;">⚠ Folder permission expired. Click "Flush pending" to re-grant.</div>`;
  }
  $('status').innerHTML = html;

  $('trigger').disabled = !tab?.url || !hasApiKey;
  $('flush').disabled = pendingCount === 0 && perm === 'granted';
}

async function trigger() {
  const tab = await getActiveTab();
  $('message').textContent = 'Summarizing...';
  const r = await chrome.runtime.sendMessage({ type: 'TRIGGER_NOW', tabId: tab.id });
  $('message').textContent = r?.ok ? 'Done.' : ('Error: ' + (r?.error || 'unknown'));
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
        $('message').textContent = 'Permission denied.';
        return;
      }
    } catch (e) {
      $('message').textContent = String(e.message || e);
      return;
    }
  }
  $('message').textContent = 'Flushing...';
  const r = await chrome.runtime.sendMessage({ type: 'FLUSH_PENDING' });
  $('message').textContent = r?.ok
    ? `Wrote ${r.written}, remaining ${r.remaining}`
    : ('Error: ' + (r?.error || 'unknown'));
  await refresh();
}

$('trigger').addEventListener('click', trigger);
$('flush').addEventListener('click', flush);
$('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

refresh();
