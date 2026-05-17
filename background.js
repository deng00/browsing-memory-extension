// Service worker: tracks tab dwell time, triggers summary, dispatches file writes.

const DEFAULTS = {
  apiUrl: 'https://api.openai.com/v1/chat/completions',
  apiKey: '',
  model: 'gpt-4o-mini',
  dwellSeconds: 15,
  maxSummaryChars: 80,
  contentCharLimit: 8000,
  dedupeDays: 7,
  blocklist: [
    'chrome://', 'chrome-extension://', 'about:', 'edge://',
    'localhost', '127.0.0.1', 'file://'
  ],
  // Hostnames whose every page is ignored — e.g. shopping, banking, chats.
  // Matches `host === d` or `host endsWith '.' + d` (so example.com covers foo.example.com).
  domainBlocklist: [
    'taobao.com', 'tmall.com', 'jd.com', 'pinduoduo.com', 'amazon.com',
    'mail.google.com', 'web.whatsapp.com', 'web.telegram.org'
  ]
};

const ALARM_NAME = 'auto-memory-tick';
const tabState = new Map(); // tabId -> { url, title, startTime, status }

async function getConfig() {
  const stored = await chrome.storage.local.get(['config']);
  return { ...DEFAULTS, ...(stored.config || {}) };
}

function isBlocked(url, blocklist, domainBlocklist) {
  if (!url) return true;
  if ((blocklist || []).some(prefix => url.includes(prefix))) return true;
  if (domainBlocklist && domainBlocklist.length) {
    try {
      const host = new URL(url).hostname;
      if (domainBlocklist.some(d => host === d || host.endsWith('.' + d))) return true;
    } catch {}
  }
  return false;
}

// Site-specific URL normalization rules. Different paths of the "same thing"
// collapse to a representative URL (used as dedupe key AND entry.url).
const GITHUB_NON_REPO_PATHS = new Set([
  'orgs', 'settings', 'marketplace', 'features', 'pricing', 'enterprise',
  'about', 'topics', 'explore', 'notifications', 'pulls', 'issues',
  'codespaces', 'sponsors', 'login', 'join', 'signup', 'new', 'search',
  'trending', 'collections', 'events', 'discussions', 'readme'
]);

const TWITTER_RESERVED_PATHS = new Set([
  'home', 'explore', 'notifications', 'messages', 'settings', 'i',
  'search', 'compose', 'hashtag', 'login', 'signup', 'about',
  'tos', 'privacy', 'jobs', 'help'
]);

const ETHERSCAN_HOSTS = new Set([
  'etherscan.io', 'bscscan.com', 'polygonscan.com', 'arbiscan.io',
  'basescan.org', 'snowtrace.io', 'ftmscan.com', 'optimistic.etherscan.io',
  'celoscan.io', 'lineascan.build', 'scrollscan.com', 'gnosisscan.io'
]);

const ETHERSCAN_ENTITY_PATHS = new Set([
  'address', 'token', 'contract', 'tx', 'block', 'nft'
]);

const URL_RULES = [
  {
    name: 'github-repo',
    test: u => u.hostname === 'github.com',
    normalize: u => {
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && !GITHUB_NON_REPO_PATHS.has(parts[0])) {
        return `https://github.com/${parts[0]}/${parts[1]}`;
      }
      return `${u.origin}${u.pathname}${u.search}`;
    }
  },
  {
    name: 'gitlab-repo',
    test: u => u.hostname === 'gitlab.com',
    normalize: u => {
      // /group/sub/repo/-/issues/123 -> /group/sub/repo
      const before = u.pathname.split('/-/')[0];
      return `https://gitlab.com${before}`;
    }
  },
  {
    name: 'npm-package',
    test: u => u.hostname === 'www.npmjs.com',
    normalize: u => {
      const m = u.pathname.match(/^\/package\/(@?[^/]+(?:\/[^/]+)?)/);
      return m ? `https://www.npmjs.com/package/${m[1]}` : `${u.origin}${u.pathname}`;
    }
  },
  {
    name: 'pypi-project',
    test: u => u.hostname === 'pypi.org',
    normalize: u => {
      const m = u.pathname.match(/^\/project\/([^/]+)/);
      return m ? `https://pypi.org/project/${m[1]}/` : `${u.origin}${u.pathname}`;
    }
  },
  {
    name: 'crates-package',
    test: u => u.hostname === 'crates.io',
    normalize: u => {
      const m = u.pathname.match(/^\/crates\/([^/]+)/);
      return m ? `https://crates.io/crates/${m[1]}` : `${u.origin}${u.pathname}`;
    }
  },
  {
    name: 'youtube-channel',
    test: u => /(^|\.)youtube\.com$/.test(u.hostname),
    normalize: u => {
      // Channel sub-pages (/videos, /about, /community, ...) -> channel root.
      // Video URLs (/watch?v=...) and others fall through to default.
      const m = u.pathname.match(/^\/(@[^/]+|c\/[^/]+|channel\/[^/]+|user\/[^/]+)(\/.*)?$/);
      if (m && m[2]) return `https://www.youtube.com/${m[1]}`;
      return `${u.origin}${u.pathname}${u.search}`;
    }
  },
  {
    name: 'twitter',
    test: u => /^(www\.|mobile\.)?(x|twitter)\.com$/.test(u.hostname),
    normalize: u => {
      const parts = u.pathname.split('/').filter(Boolean);
      // Unify domain on x.com.
      if (parts.length === 0) return 'https://x.com/';
      if (TWITTER_RESERVED_PATHS.has(parts[0])) return `https://x.com${u.pathname}`;
      // /user/status/{id} -> tweet (keep as-is, each tweet independent)
      if (parts.length >= 3 && parts[1] === 'status') {
        return `https://x.com/${parts[0]}/status/${parts[2]}`;
      }
      // /user/{with_replies|media|likes|following|...} -> /user
      return `https://x.com/${parts[0]}`;
    }
  },
  {
    name: 'zhihu',
    test: u => u.hostname === 'www.zhihu.com' || u.hostname === 'zhihu.com',
    normalize: u => {
      const parts = u.pathname.split('/').filter(Boolean);
      // /question/{qid}/answer/{aid} -> /question/{qid}
      if (parts[0] === 'question' && parts[1]) {
        return `https://www.zhihu.com/question/${parts[1]}`;
      }
      // /people/{user}/{anything} -> /people/{user}
      if (parts[0] === 'people' && parts[1]) {
        return `https://www.zhihu.com/people/${parts[1]}`;
      }
      // /column/{cid}/anything -> /column/{cid}
      if (parts[0] === 'column' && parts[1]) {
        return `https://www.zhihu.com/column/${parts[1]}`;
      }
      // /p/{id}, /zvideo/{id}, /topic/{id} -> keep as-is at depth 2.
      if (parts.length >= 2 && ['p', 'zvideo', 'topic'].includes(parts[0])) {
        return `https://www.zhihu.com/${parts[0]}/${parts[1]}`;
      }
      return `${u.origin}${u.pathname}`;
    }
  },
  {
    name: 'etherscan-family',
    test: u => ETHERSCAN_HOSTS.has(u.hostname),
    normalize: u => {
      const parts = u.pathname.split('/').filter(Boolean);
      // /address/0x..., /token/0x..., /tx/0x..., /block/N, /contract/0x..., /nft/0x.../id
      // Drop pagination and any other query/fragment by only keeping the entity segments.
      if (parts.length >= 2 && ETHERSCAN_ENTITY_PATHS.has(parts[0])) {
        // For /nft/{addr}/{id} keep three segments; others keep two.
        const keep = parts[0] === 'nft' ? Math.min(3, parts.length) : 2;
        return `${u.origin}/${parts.slice(0, keep).join('/')}`;
      }
      return `${u.origin}${u.pathname}`;
    }
  }
];

function normalizeUrl(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return rawUrl; }
  for (const rule of URL_RULES) {
    if (rule.test(u)) return rule.normalize(u);
  }
  // Default for any site without a specific rule: collapse to the site root.
  // Multiple sub-pages of the same host (incl. i18n prefixes like /zh-CN/) all
  // dedupe to one entry. Sites that warrant per-page memory should add a rule
  // to URL_RULES above.
  return `${u.origin}/`;
}

function dedupeKey(url) {
  return `url:${normalizeUrl(url)}`;
}

async function getRecentlySummarized() {
  const { recentSummaries } = await chrome.storage.local.get(['recentSummaries']);
  return recentSummaries || {};
}

async function markSummarized(url) {
  const recent = await getRecentlySummarized();
  recent[dedupeKey(url)] = Date.now();
  // Prune entries older than 30 days to bound storage.
  const cutoff = Date.now() - 30 * 86400 * 1000;
  for (const k of Object.keys(recent)) {
    if (recent[k] < cutoff) delete recent[k];
  }
  await chrome.storage.local.set({ recentSummaries: recent });
}

async function wasRecentlySummarized(url, dedupeDays) {
  const recent = await getRecentlySummarized();
  const ts = recent[dedupeKey(url)];
  if (!ts) return false;
  return (Date.now() - ts) < dedupeDays * 86400 * 1000;
}

function resetTab(tabId, url, title) {
  tabState.set(tabId, {
    url,
    title: title || '',
    startTime: Date.now(),
    status: 'watching'
  });
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.url) resetTab(tabId, tab.url, tab.title);
  } catch (e) {}
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    resetTab(tabId, changeInfo.url, tab.title);
  } else if (changeInfo.title) {
    const state = tabState.get(tabId);
    if (state) state.title = changeInfo.title;
  }
});

chrome.tabs.onRemoved.addListener(tabId => tabState.delete(tabId));

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.1 }); // every 6s
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.1 });
});

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== ALARM_NAME) return;
  await tick();
});

async function tick() {
  const config = await getConfig();
  const now = Date.now();
  for (const [tabId, state] of tabState.entries()) {
    if (state.status !== 'watching') continue;
    if (isBlocked(state.url, config.blocklist, config.domainBlocklist)) {
      state.status = 'blocked';
      continue;
    }
    if (now - state.startTime < config.dwellSeconds * 1000) continue;
    if (await wasRecentlySummarized(state.url, config.dedupeDays)) {
      state.status = 'deduped';
      continue;
    }
    state.status = 'processing';
    summarizeTab(tabId, state, config).catch(err => {
      console.warn('[auto-memory] summarize failed', state.url, err);
      state.status = 'error';
      state.error = String(err.message || err);
    });
  }
}

async function extractPageContent(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_CONTENT' });
    return response;
  } catch (e) {
    // Content script may not be ready; inject programmatically as fallback.
    try {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => ({
          title: document.title,
          url: location.href,
          text: (document.body && document.body.innerText) || ''
        })
      });
      return result.result;
    } catch (err) {
      throw new Error(`Cannot extract content: ${err.message}`);
    }
  }
}

async function callLLM(config, title, url, text) {
  if (!config.apiKey) throw new Error('API key not configured');
  const truncated = text.slice(0, config.contentCharLimit);
  const sys = `You write extremely concise page memos for a personal AI agent.
Output STRICT JSON with keys:
  "summary": Chinese, <= ${config.maxSummaryChars} characters, capturing the main point of the page.
  "tags": 1-4 short kebab-case English tags (e.g. ["react","performance"]).
No prose outside JSON.`;
  const user = `URL: ${url}
TITLE: ${title}
CONTENT:
${truncated}`;
  const resp = await fetch(config.apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.apiKey}`
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: user }
      ],
      temperature: 0.2,
      response_format: { type: 'json_object' }
    })
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`LLM HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }
  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM returned empty content');
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    // Some models ignore response_format; try to extract JSON manually.
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('LLM returned non-JSON');
    parsed = JSON.parse(match[0]);
  }
  return {
    summary: String(parsed.summary || '').slice(0, config.maxSummaryChars * 2),
    tags: Array.isArray(parsed.tags) ? parsed.tags.slice(0, 4).map(String) : []
  };
}

async function summarizeTab(tabId, state, config) {
  const extracted = await extractPageContent(tabId);
  if (!extracted || !extracted.text || extracted.text.trim().length < 50) {
    state.status = 'skipped-empty';
    return;
  }
  const { summary, tags } = await callLLM(config, extracted.title || state.title, state.url, extracted.text);
  const normalized = normalizeUrl(state.url);
  const entry = {
    url: normalized,
    title: extracted.title || state.title,
    summary,
    tags,
    timestamp: new Date().toISOString()
  };
  if (normalized !== state.url) entry.sourceUrl = state.url;
  // Mark before save so a failed write doesn't trigger a re-summarize next tick.
  await markSummarized(state.url);
  state.lastSummary = summary;
  try {
    await saveMemory(entry);
    state.status = 'saved';
  } catch (e) {
    state.status = 'queued';
    state.error = String(e.message || e);
  }
}

// --- Offscreen document management for File System Access ---

async function ensureOffscreen() {
  try {
    if (await chrome.offscreen.hasDocument()) return;
  } catch {}
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS'],
      justification: 'Hold FileSystemDirectoryHandle and write memory files.'
    });
  } catch (e) {
    // Tolerate the "Only a single offscreen document" race.
    if (!String(e.message || e).includes('single offscreen document')) throw e;
  }
}

async function saveMemory(entry) {
  await ensureOffscreen();
  const result = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'SAVE_MEMORY',
    entry
  });
  if (!result || !result.ok) {
    // Queue for later if permission not granted.
    const { pendingWrites } = await chrome.storage.local.get(['pendingWrites']);
    const queue = pendingWrites || [];
    queue.push(entry);
    await chrome.storage.local.set({ pendingWrites: queue });
    throw new Error(result?.error || 'Save failed; queued for next activation');
  }
}

// --- Message router for popup/options ---

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target && msg.target !== 'background') return false;
  (async () => {
    try {
      if (msg.type === 'GET_TAB_STATE') {
        const tabId = msg.tabId;
        const state = tabState.get(tabId) || null;
        sendResponse({ ok: true, state });
      } else if (msg.type === 'TRIGGER_NOW') {
        const tabId = msg.tabId;
        const tab = await chrome.tabs.get(tabId);
        const state = tabState.get(tabId) || {
          url: tab.url, title: tab.title, startTime: Date.now(), status: 'manual'
        };
        tabState.set(tabId, state);
        const config = await getConfig();
        state.status = 'processing';
        await summarizeTab(tabId, state, config);
        sendResponse({ ok: true, state });
      } else if (msg.type === 'FLUSH_PENDING') {
        await ensureOffscreen();
        const { pendingWrites } = await chrome.storage.local.get(['pendingWrites']);
        const queue = pendingWrites || [];
        const r = await chrome.runtime.sendMessage({
          target: 'offscreen', type: 'FLUSH_PENDING', queue
        });
        if (r && r.ok) {
          await chrome.storage.local.set({ pendingWrites: r.failed || [] });
          sendResponse({ ok: true, written: r.written, remaining: (r.failed || []).length });
        } else {
          sendResponse(r);
        }
      } else if (msg.type === 'GET_PENDING_COUNT') {
        const { pendingWrites } = await chrome.storage.local.get(['pendingWrites']);
        sendResponse({ ok: true, count: (pendingWrites || []).length });
      } else {
        sendResponse({ ok: false, error: 'unknown message type' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e.message || e) });
    }
  })();
  return true; // async
});
