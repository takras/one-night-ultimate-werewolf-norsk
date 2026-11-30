import { assetUrl } from './assetUrl';

// Persistent browser cache (Cache API) for narration/noise/music files, so
// a replay - or the next visit - never waits on the network. Entries are
// keyed by URL + the recording's uploadedAt stamp, so re-recording a clip
// (same filename) gets a fresh download instead of the stale copy.
const CACHE_NAME = 'one-night-audio-v2';

const isRemote = (fullUrl) => !/^(blob:|data:)/.test(fullUrl);

function cacheRequest(fullUrl, version) {
  const u = new URL(fullUrl, window.location.href);
  if (version) u.searchParams.set('v', version);
  return new Request(u.toString());
}

async function openCache() {
  try {
    return 'caches' in window ? await caches.open(CACHE_NAME) : null;
  } catch {
    return null; // private mode / blocked storage
  }
}

// Returns the response for a clip, from the cache when present, otherwise
// from the network (and stored for next time)
export async function fetchAudioResponse(url, version) {
  const fullUrl = assetUrl(url);
  if (!isRemote(fullUrl)) return fetch(fullUrl);
  const cache = await openCache();
  const key = cacheRequest(fullUrl, version);
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) return hit;
  }
  const response = await fetch(fullUrl);
  if (cache && response.ok) {
    cache.put(key, response.clone()).catch(() => {});
  }
  return response;
}

// ---- Background prefetch (selection screen) ----
// One shared queue, a few downloads at a time. Items pushed with
// priority go to the front (e.g. roles the player just selected).
const queue = [];
const queuedKeys = new Set();
let active = 0;
const MAX_ACTIVE = 3;

async function pump() {
  while (active < MAX_ACTIVE && queue.length > 0) {
    const item = queue.shift();
    active++;
    (async () => {
      try {
        const response = await fetchAudioResponse(item.url, item.version);
        await response.arrayBuffer(); // drain so the connection frees up
      } catch { /* retried when needed during the game */ }
      active--;
      pump();
    })();
  }
}

// entries: [{ url, uploadedAt }]
export function prefetchAudio(entries, { priority = false } = {}) {
  const fresh = [];
  for (const e of entries) {
    if (!e?.url) continue;
    const key = `${e.url}|${e.uploadedAt || ''}`;
    if (queuedKeys.has(key)) continue;
    queuedKeys.add(key);
    fresh.push({ url: e.url, version: e.uploadedAt || '' });
  }
  if (priority) queue.unshift(...fresh); else queue.push(...fresh);
  pump();
}
