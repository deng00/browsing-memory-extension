const { idbGet, idbSet, idbDelete } = window.AMIDB;

const DEFAULTS = {
  apiUrl: 'https://api.openai.com/v1/chat/completions',
  apiKey: '',
  model: 'gpt-4o-mini',
  dwellSeconds: 15,
  maxSummaryChars: 80,
  dedupeDays: 7,
  blocklist: [
    'chrome://', 'chrome-extension://', 'about:', 'edge://',
    'localhost', '127.0.0.1', 'file://'
  ],
  domainBlocklist: [
    'taobao.com', 'tmall.com', 'jd.com', 'pinduoduo.com', 'amazon.com',
    'mail.google.com', 'web.whatsapp.com', 'web.telegram.org'
  ]
};

function parseHostList(text) {
  return text.split('\n')
    .map(s => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
    .filter(Boolean);
}

const $ = id => document.getElementById(id);

async function loadConfig() {
  const { config } = await chrome.storage.local.get(['config']);
  const c = { ...DEFAULTS, ...(config || {}) };
  $('apiUrl').value = c.apiUrl;
  $('apiKey').value = c.apiKey;
  $('model').value = c.model;
  $('dwellSeconds').value = c.dwellSeconds;
  $('maxSummaryChars').value = c.maxSummaryChars;
  $('dedupeDays').value = c.dedupeDays;
  $('blocklist').value = (c.blocklist || []).join('\n');
  $('domainBlocklist').value = (c.domainBlocklist || []).join('\n');
}

async function saveConfig() {
  const config = {
    apiUrl: $('apiUrl').value.trim(),
    apiKey: $('apiKey').value.trim(),
    model: $('model').value.trim(),
    dwellSeconds: Math.max(3, parseInt($('dwellSeconds').value, 10) || 15),
    maxSummaryChars: Math.max(20, parseInt($('maxSummaryChars').value, 10) || 80),
    dedupeDays: Math.max(0, parseInt($('dedupeDays').value, 10) || 7),
    blocklist: $('blocklist').value.split('\n').map(s => s.trim()).filter(Boolean),
    domainBlocklist: parseHostList($('domainBlocklist').value)
  };
  await chrome.storage.local.set({ config });
  flash('saveResult', 'Saved ✓', 'ok');
}

function flash(id, msg, kind) {
  const el = $(id);
  el.textContent = msg;
  el.className = 'status ' + (kind || '');
  setTimeout(() => { el.textContent = ''; el.className = 'hint'; }, 3500);
}

async function refreshDirState() {
  const handle = await idbGet('dirHandle');
  if (!handle) {
    $('dirState').textContent = 'No directory selected. Memos cannot be saved until you pick one.';
    return;
  }
  let perm = 'unknown';
  try {
    perm = await handle.queryPermission({ mode: 'readwrite' });
  } catch {}
  const name = handle.name || '(unnamed)';
  $('dirState').textContent = `Folder: ${name} · permission: ${perm}`;
}

async function pickDir() {
  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    const perm = await handle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      flash('saveResult', 'Permission not granted', 'err');
      return;
    }
    await idbSet('dirHandle', handle);
    await refreshDirState();
    flash('saveResult', 'Folder linked ✓', 'ok');
  } catch (e) {
    if (e.name !== 'AbortError') flash('saveResult', String(e.message || e), 'err');
  }
}

async function clearDir() {
  await idbDelete('dirHandle');
  await refreshDirState();
  flash('saveResult', 'Folder cleared', 'warn');
}

async function testApi() {
  $('testResult').textContent = 'Testing...';
  $('testResult').className = 'hint';
  try {
    const resp = await fetch($('apiUrl').value.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${$('apiKey').value.trim()}`
      },
      body: JSON.stringify({
        model: $('model').value.trim(),
        messages: [{ role: 'user', content: 'Say "ok" in JSON like {"reply":"ok"}.' }],
        temperature: 0
      })
    });
    if (!resp.ok) {
      const t = await resp.text();
      $('testResult').textContent = `HTTP ${resp.status}: ${t.slice(0, 120)}`;
      $('testResult').className = 'status err';
    } else {
      const data = await resp.json();
      const content = data?.choices?.[0]?.message?.content || '(no content)';
      $('testResult').textContent = 'OK: ' + content.slice(0, 80);
      $('testResult').className = 'status ok';
    }
  } catch (e) {
    $('testResult').textContent = String(e.message || e);
    $('testResult').className = 'status err';
  }
}

$('save').addEventListener('click', saveConfig);
$('pickDir').addEventListener('click', pickDir);
$('clearDir').addEventListener('click', clearDir);
$('test').addEventListener('click', testApi);

loadConfig();
refreshDirState();
