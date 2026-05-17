// Content script: extract a clean-ish view of the page on demand.

function extractMainText() {
  // Prefer <article> / <main> if present, fall back to body.
  const candidates = [
    document.querySelector('article'),
    document.querySelector('main'),
    document.querySelector('[role="main"]'),
    document.body
  ].filter(Boolean);
  const root = candidates[0];
  if (!root) return '';

  // Clone so we can strip noisy elements without affecting the page.
  const clone = root.cloneNode(true);
  const drop = clone.querySelectorAll(
    'script, style, noscript, nav, footer, header, aside, form, iframe, svg, [aria-hidden="true"]'
  );
  drop.forEach(el => el.remove());

  return (clone.innerText || '').replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function getMeta(name) {
  const el = document.querySelector(`meta[name="${name}"], meta[property="${name}"]`);
  return el ? el.getAttribute('content') : '';
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'EXTRACT_CONTENT') return false;
  try {
    const text = extractMainText();
    sendResponse({
      ok: true,
      url: location.href,
      title: document.title,
      description: getMeta('description') || getMeta('og:description') || '',
      text
    });
  } catch (e) {
    sendResponse({ ok: false, error: String(e.message || e) });
  }
  return true;
});
