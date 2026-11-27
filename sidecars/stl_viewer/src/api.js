/**
 * Sidecar HTTP client, URL query helpers, project state endpoints,
 * SDK asset caching, and Antigravity agent messaging.
 */

export const urlParams = new URLSearchParams(location.search);
export const requestedFile = urlParams.get('file') || '';
export const requestedProject = urlParams.get('project') || '';
export const requestedTab = urlParams.get('tab') || '';

export function currentConversationId() {
  return window.sidecar?.conversationId || urlParams.get('conversationId') || '';
}

export function sidecarFetch(path, opts = {}) {
  const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
  return f(path, { method: 'GET', ...opts });
}

export async function fetchProjectState({ conversationId, project, file, etag } = {}) {
  const qs = new URLSearchParams();
  if (conversationId) qs.set('conversationId', conversationId);
  if (project) qs.set('project', project);
  if (file) qs.set('file', file);
  if (etag) qs.set('etag', etag);

  const res = await sidecarFetch(`/api/project-state?${qs.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchStlBuffer(filePath, cacheBust, projectDir = '') {
  const qs = new URLSearchParams({ path: filePath, t: String(cacheBust || Date.now()) });
  if (projectDir) qs.set('projectDir', projectDir);
  const res = await sidecarFetch(`/api/stl?${qs.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}

export async function fetchProjectHtml(projectDir, cacheBust) {
  const qs = new URLSearchParams({ dir: projectDir, t: String(cacheBust || Date.now()) });
  const res = await sidecarFetch(`/api/project-html?${qs.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

let cachedSdkAssets = null;
export async function fetchWalkthroughSdkAssets() {
  if (cachedSdkAssets) return cachedSdkAssets;
  const [threeJs, walkJs, walkCss] = await Promise.all([
    sidecarFetch('/sdk-three.js').then((r) => { if (!r.ok) throw new Error('sdk-three.js failed'); return r.text(); }),
    sidecarFetch('/sdk-walkthrough.js').then((r) => { if (!r.ok) throw new Error('sdk-walkthrough.js failed'); return r.text(); }),
    sidecarFetch('/sdk-walkthrough.css').then((r) => { if (!r.ok) throw new Error('sdk-walkthrough.css failed'); return r.text(); }),
  ]);
  cachedSdkAssets = { threeJs, walkJs, walkCss };
  return cachedSdkAssets;
}

export async function saveAnnotationSnapshots({ images, stlPath, conversationId }) {
  const res = await sidecarFetch('/api/annotations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ images, stlPath, conversationId }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function sendMessageToAgent(message) {
  const convId = currentConversationId();
  if (window.sidecar?.agent?.sendMessage) {
    return window.sidecar.agent.sendMessage(message, convId || undefined);
  }
  throw new Error('Sidecar agent messaging is unavailable in standalone mode');
}
