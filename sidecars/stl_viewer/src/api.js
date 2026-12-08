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

export async function fetchProject3mfBuffer(projectDir, cacheBust, plateNum = 0) {
  const qs = new URLSearchParams({ dir: projectDir, t: String(cacheBust || Date.now()) });
  if (Number(plateNum) >= 1) qs.set('plate', String(Math.round(Number(plateNum))));
  const res = await sidecarFetch(`/api/project-3mf?${qs.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}

export async function openProject3mfInSlicer(projectDir, plateNum = 0) {
  const payload = { dir: projectDir };
  if (Number(plateNum) >= 1) payload.plate = Math.round(Number(plateNum));
  const res = await sidecarFetch('/api/open-in-slicer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json();
}

let cachedSdkAssets = null;
let sdkCacheBust = '';

export function clearWalkthroughSdkCache() {
  cachedSdkAssets = null;
  sdkCacheBust = `?t=${Date.now()}`;
}

export async function fetchWalkthroughSdkAssets() {
  if (cachedSdkAssets) return cachedSdkAssets;
  const q = sdkCacheBust;
  const opts = q ? { cache: 'no-store' } : {};
  const [threeJs, walkJs, walkCss] = await Promise.all([
    sidecarFetch(`/sdk-three.js${q}`, opts).then((r) => { if (!r.ok) throw new Error('sdk-three.js failed'); return r.text(); }),
    sidecarFetch(`/sdk-walkthrough.js${q}`, { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error('sdk-walkthrough.js failed'); return r.text(); }),
    sidecarFetch(`/sdk-walkthrough.css${q}`, { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error('sdk-walkthrough.css failed'); return r.text(); }),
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

const LOCAL_PREFS_KEY = 'ag3d_user_preferences_v1';

function readLocalPrefsFallback() {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalPrefsFallback(prefs) {
  try {
    localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(prefs || {}));
  } catch {
    // Ignore storage quota / sandbox restrictions
  }
}

export function getCachedPreferencesSync() {
  return readLocalPrefsFallback();
}

export async function fetchUserPreferences() {
  try {
    const res = await sidecarFetch('/api/preferences', { cache: 'no-store' });
    if (!res.ok) return readLocalPrefsFallback();
    const data = await res.json();
    const prefs = data?.preferences && typeof data.preferences === 'object' ? data.preferences : {};
    if (Object.keys(prefs).length > 0) writeLocalPrefsFallback(prefs);
    return Object.keys(prefs).length > 0 ? prefs : readLocalPrefsFallback();
  } catch {
    return readLocalPrefsFallback();
  }
}

export async function saveUserPreferences(patch) {
  const mergedLocal = {
    ...readLocalPrefsFallback(),
    ...patch,
    viewer: { ...(readLocalPrefsFallback().viewer || {}), ...(patch?.viewer || {}) },
  };
  writeLocalPrefsFallback(mergedLocal);
  try {
    const res = await sidecarFetch('/api/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch || {}),
    });
    if (!res.ok) return mergedLocal;
    const data = await res.json();
    if (data?.preferences) {
      writeLocalPrefsFallback(data.preferences);
      return data.preferences;
    }
  } catch {
    // Keep localStorage fallback if backend hasn't reloaded yet
  }
  return mergedLocal;
}
