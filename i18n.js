// In-app i18n. We don't use chrome.i18n / _locales because that follows the
// browser UI language and isn't switchable from inside the extension.

(function () {
const LOCALES = {
  en: {
    brand: 'Browsing Memory',

    nav_general: 'General',
    nav_llm: 'LLM',
    nav_storage: 'Storage',
    nav_behavior: 'Behavior',
    nav_blocklist: 'Blocklist',

    general_h: 'General',
    general_hint: 'Interface preferences.',
    lang_label: 'Language',

    llm_h: 'LLM',
    llm_hint: 'OpenAI-compatible chat completions endpoint used to summarize pages.',
    api_url: 'API URL',
    api_key: 'API Key',
    model_label: 'Model',
    test_btn: 'Test API',

    storage_h: 'Storage',
    storage_hint: 'Where memory files get written. Pick a folder inside your Obsidian vault so memos show up automatically.',
    pick_btn: 'Pick memory folder',
    clear_btn: 'Clear',
    path_note: "Browsers only expose the folder's name, not its full filesystem path — Chromium security restriction.",
    selected_folder: 'Selected folder:',
    no_folder_msg: 'No folder selected. Memos cannot be saved until you pick one.',
    folder_cleared: 'Folder cleared',
    folder_linked: 'Folder linked ✓',
    permission_not_granted: 'Permission not granted',

    behavior_h: 'Behavior',
    behavior_hint: 'Tune how aggressively pages get summarized.',
    dwell_label: 'Dwell seconds before summarizing',
    max_chars_label: 'Max summary length (characters)',
    dedupe_label: 'Dedupe window (days)',
    dedupe_hint: "A URL summarized within this window won't be re-summarized.",

    blocklist_h: 'Blocklist',
    blocklist_hint: 'Pages matching these rules are skipped — no summary, no record.',
    domain_block_label: 'Domain blocklist (one host per line)',
    domain_block_hint: 'Subdomain match: example.com also covers foo.example.com.',
    url_block_label: 'URL substring blocklist (one per line)',
    url_block_hint: 'For scheme/path-level filters like chrome://, localhost, ?utm_. Substring match.',

    save_btn: 'Save settings',
    saved_ok: 'Saved ✓',
    testing: 'Testing...',

    summarize_btn: 'Summarize now',
    flush_btn: 'Flush pending',
    settings_btn: 'Settings',
    summarizing: 'Summarizing...',
    done: 'Done.',
    flushing: 'Flushing...',
    wrote_remaining: 'Wrote {0}, remaining {1}',
    permission_denied: 'Permission denied.',
    perm_expired: '⚠ Folder permission expired. Click "Flush pending" to re-grant.',
    pill_no_folder: 'No folder',
    pill_folder: 'Folder: {0}',
    pill_api_set: 'API set',
    pill_no_api: 'No API key',
    pill_pending: 'Pending: {0}'
  },

  zh: {
    brand: 'Browsing Memory',

    nav_general: '通用',
    nav_llm: '模型',
    nav_storage: '存储',
    nav_behavior: '行为',
    nav_blocklist: '屏蔽列表',

    general_h: '通用',
    general_hint: '界面相关设置。',
    lang_label: '界面语言',

    llm_h: '模型',
    llm_hint: '用于总结页面的 OpenAI 兼容 chat completions 接口。',
    api_url: 'API 地址',
    api_key: 'API Key',
    model_label: '模型',
    test_btn: '测试连接',

    storage_h: '存储',
    storage_hint: '记忆文件写入位置。选 Obsidian vault 内的目录可以自动出现在 Obsidian。',
    pick_btn: '选择目录',
    clear_btn: '清除',
    path_note: '浏览器只暴露目录名，不暴露完整文件系统路径（Chromium 安全限制）。',
    selected_folder: '已选目录:',
    no_folder_msg: '未选择目录。记忆无法写入，请先选一个。',
    folder_cleared: '已清除目录',
    folder_linked: '目录已绑定 ✓',
    permission_not_granted: '未获得权限',

    behavior_h: '行为',
    behavior_hint: '调整自动总结的触发条件。',
    dwell_label: '停留多少秒后开始总结',
    max_chars_label: '摘要最大长度（字符）',
    dedupe_label: '去重窗口（天）',
    dedupe_hint: '该窗口内总结过的 URL 不再重复总结。',

    blocklist_h: '屏蔽列表',
    blocklist_hint: '命中规则的页面会被跳过 —— 不总结、不记录。',
    domain_block_label: '域名屏蔽（每行一个）',
    domain_block_hint: '支持子域：example.com 也会覆盖 foo.example.com。',
    url_block_label: 'URL 子串屏蔽（每行一个）',
    url_block_hint: '用于 chrome://、localhost、?utm_ 等协议/路径过滤。子串匹配。',

    save_btn: '保存',
    saved_ok: '已保存 ✓',
    testing: '测试中...',

    summarize_btn: '立即总结',
    flush_btn: '刷新待写入',
    settings_btn: '设置',
    summarizing: '总结中...',
    done: '完成。',
    flushing: '写入中...',
    wrote_remaining: '已写入 {0}，剩余 {1}',
    permission_denied: '权限被拒绝。',
    perm_expired: '⚠ 目录权限已失效。点击「刷新待写入」重新授权。',
    pill_no_folder: '未选目录',
    pill_folder: '目录: {0}',
    pill_api_set: '已配置 API',
    pill_no_api: '未配置 API',
    pill_pending: '待写入: {0}'
  }
};

let currentLang = 'en';

function detectLang() {
  const ui = (chrome.i18n && chrome.i18n.getUILanguage && chrome.i18n.getUILanguage()) || navigator.language || 'en';
  return ui.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

async function loadLang() {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      const { config } = await chrome.storage.local.get(['config']);
      currentLang = (config && config.lang) || detectLang();
    } else {
      currentLang = detectLang();
    }
  } catch (e) {
    console.warn('[i18n] loadLang fallback:', e);
    currentLang = detectLang();
  }
  return currentLang;
}

function setLang(lang) {
  currentLang = LOCALES[lang] ? lang : 'en';
}

function t(key, ...args) {
  const dict = LOCALES[currentLang] || LOCALES.en;
  let s = dict[key];
  if (s == null) s = LOCALES.en[key];
  if (s == null) return key;
  args.forEach((a, i) => { s = s.replace(`{${i}}`, String(a)); });
  return s;
}

function applyI18n(root) {
  root = root || document;
  root.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  root.querySelectorAll('[data-i18n-title]').forEach(el => {
    el.title = t(el.dataset.i18nTitle);
  });
  if (root === document) {
    const titleKey = document.documentElement.dataset.i18nTitle;
    if (titleKey) document.title = t(titleKey);
  }
}

window.AMI18N = { t, applyI18n, loadLang, setLang, LOCALES, get currentLang() { return currentLang; } };
})();
