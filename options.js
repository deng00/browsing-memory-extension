const DEFAULTS = {
  apiUrl: 'https://api.openai.com/v1/chat/completions',
  apiKey: '',
  model: 'gpt-4o-mini',
  dwellSeconds: 15,
  maxSummaryChars: 80,
  dedupeDays: 7,
  lang: '',
  blocklist: [
    'chrome://', 'chrome-extension://', 'about:', 'edge://',
    'localhost', '127.0.0.1', 'file://'
  ],
  domainBlocklist: [
    'taobao.com', 'tmall.com', 'jd.com', 'pinduoduo.com', 'amazon.com',
    'mail.google.com', 'web.whatsapp.com', 'web.telegram.org'
  ]
};

const { t, applyI18n, loadLang, setLang } = window.AMI18N;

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
  $('lang').value = c.lang || window.AMI18N.currentLang;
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
    lang: $('lang').value,
    blocklist: $('blocklist').value.split('\n').map(s => s.trim()).filter(Boolean),
    domainBlocklist: parseHostList($('domainBlocklist').value)
  };
  await chrome.storage.local.set({ config });
  flash('saveResult', t('saved_ok'), 'ok');
}

function flash(id, msg, kind) {
  const el = $(id);
  el.textContent = msg;
  el.className = 'status ' + (kind || '');
  setTimeout(() => { el.textContent = ''; el.className = 'hint'; }, 3500);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

async function refreshDirState() {
  const el = $('dirState');
  const handle = await idbGet('dirHandle');
  if (!handle) {
    el.innerHTML = `<span>${escapeHtml(t('no_folder_msg'))}</span>`;
    return;
  }
  let perm = 'unknown';
  try {
    perm = await handle.queryPermission({ mode: 'readwrite' });
  } catch {}
  const name = handle.name || '(unnamed)';
  const pillKind = perm === 'granted' ? 'ok' : perm === 'prompt' ? 'warn' : 'err';
  el.innerHTML =
    `<span>${escapeHtml(t('selected_folder'))}</span>` +
    `<span class="folder-name">${escapeHtml(name)}</span>` +
    `<span class="pill ${pillKind}">${escapeHtml(perm)}</span>`;
}

async function pickDir() {
  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    const perm = await handle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      flash('saveResult', t('permission_not_granted'), 'err');
      return;
    }
    await idbSet('dirHandle', handle);
    await refreshDirState();
    flash('saveResult', t('folder_linked'), 'ok');
  } catch (e) {
    if (e.name !== 'AbortError') flash('saveResult', String(e.message || e), 'err');
  }
}

async function clearDir() {
  await idbDelete('dirHandle');
  await refreshDirState();
  flash('saveResult', t('folder_cleared'), 'warn');
}

async function testApi() {
  $('testResult').textContent = t('testing');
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
      const text = await resp.text();
      $('testResult').textContent = `HTTP ${resp.status}: ${text.slice(0, 120)}`;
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

function showPanel(name) {
  document.querySelectorAll('section.panel').forEach(p => {
    p.classList.toggle('active', p.dataset.panel === name);
  });
  document.querySelectorAll('nav a').forEach(a => {
    a.classList.toggle('active', a.dataset.panel === name);
  });
  if (history.replaceState) history.replaceState(null, '', '#' + name);
  if (name === 'storage') refreshDirState();
}

async function onLangChange() {
  const newLang = $('lang').value;
  setLang(newLang);
  applyI18n();
  await refreshDirState();
  // Persist immediately so popup picks up the change too.
  const { config } = await chrome.storage.local.get(['config']);
  await chrome.storage.local.set({ config: { ...(config || {}), lang: newLang } });
}

document.querySelectorAll('nav a').forEach(a => {
  a.addEventListener('click', () => showPanel(a.dataset.panel));
});

$('save').addEventListener('click', saveConfig);
$('pickDir').addEventListener('click', pickDir);
$('clearDir').addEventListener('click', clearDir);
$('test').addEventListener('click', testApi);
$('lang').addEventListener('change', onLangChange);

(async () => {
  await loadLang();
  applyI18n();
  await loadConfig();
  await refreshDirState();

  const initial = location.hash.slice(1);
  if (initial && document.querySelector(`section.panel[data-panel="${initial}"]`)) {
    showPanel(initial);
  }
})();
