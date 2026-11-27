/**
 * Sidecar HTTP client and URL query helpers.
 */

export const urlParams = new URLSearchParams(location.search);
export const requestedFile = urlParams.get('file') || '';

export function currentConversationId() {
  return window.sidecar?.conversationId || urlParams.get('conversationId') || '';
}

export function sidecarFetch(path, opts = {}) {
  const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
  return f(path, { method: 'GET', ...opts });
}

export async function fetchConversationFiles({ conversationId, file, etag } = {}) {
  const qs = new URLSearchParams();
  if (conversationId) qs.set('conversationId', conversationId);
  if (file) qs.set('file', file);
  if (etag) qs.set('etag', etag);

  const res = await sidecarFetch(`/api/conversation-files?${qs.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchStlBuffer(filePath, cacheBust) {
  const qs = new URLSearchParams({ path: filePath, t: String(cacheBust || Date.now()) });
  const res = await sidecarFetch(`/api/stl?${qs.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}
