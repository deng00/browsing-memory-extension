// Offscreen document: holds FileSystemDirectoryHandle and appends to memory.jsonl.
// Cannot request permission here (no user activation). Reads existing grants only.

const { idbGet } = window.AMIDB;
const MEMORY_FILE = 'memory.jsonl';

function buildLine(entry) {
  const row = {
    ts: entry.timestamp,
    url: entry.url,
    title: entry.title || '',
    summary: entry.summary,
    tags: entry.tags || []
  };
  if (entry.sourceUrl && entry.sourceUrl !== entry.url) {
    row.sourceUrl = entry.sourceUrl;
  }
  return JSON.stringify(row) + '\n';
}

async function readPermission(handle) {
  if (!handle) return 'no-handle';
  try {
    return await handle.queryPermission({ mode: 'readwrite' });
  } catch {
    return 'error';
  }
}

async function appendEntry(handle, entry) {
  const line = buildLine(entry);
  const fileHandle = await handle.getFileHandle(MEMORY_FILE, { create: true });
  const file = await fileHandle.getFile();
  const writable = await fileHandle.createWritable({ keepExistingData: true });
  try {
    await writable.seek(file.size);
    await writable.write(line);
  } finally {
    await writable.close();
  }
}

async function handleSave(entry) {
  const handle = await idbGet('dirHandle');
  if (!handle) return { ok: false, error: 'No directory selected. Open options page.' };
  const perm = await readPermission(handle);
  if (perm !== 'granted') {
    return { ok: false, error: `Permission ${perm}. Click extension icon to re-grant.` };
  }
  await appendEntry(handle, entry);
  return { ok: true, file: MEMORY_FILE };
}

async function handleFlush() {
  const handle = await idbGet('dirHandle');
  if (!handle) return { ok: false, error: 'No directory selected' };
  const perm = await readPermission(handle);
  if (perm !== 'granted') return { ok: false, error: `Permission ${perm}` };
  const { pendingWrites } = await chrome.storage.local.get(['pendingWrites']);
  const queue = pendingWrites || [];
  if (queue.length === 0) return { ok: true, written: 0, remaining: 0 };

  // Batch all queued entries into a single open/seek/write to avoid N file ops.
  const fileHandle = await handle.getFileHandle(MEMORY_FILE, { create: true });
  const file = await fileHandle.getFile();
  const writable = await fileHandle.createWritable({ keepExistingData: true });
  let written = 0;
  const failed = [];
  try {
    await writable.seek(file.size);
    for (const entry of queue) {
      try {
        await writable.write(buildLine(entry));
        written++;
      } catch (e) {
        failed.push(entry);
      }
    }
  } finally {
    await writable.close();
  }
  await chrome.storage.local.set({ pendingWrites: failed });
  return { ok: true, written, remaining: failed.length };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return false;
  (async () => {
    try {
      if (msg.type === 'SAVE_MEMORY') {
        sendResponse(await handleSave(msg.entry));
      } else if (msg.type === 'FLUSH_PENDING') {
        sendResponse(await handleFlush());
      } else if (msg.type === 'CHECK_PERMISSION') {
        const handle = await idbGet('dirHandle');
        sendResponse({ ok: true, status: await readPermission(handle), hasHandle: !!handle });
      } else {
        sendResponse({ ok: false, error: 'unknown type' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e.message || e) });
    }
  })();
  return true;
});
