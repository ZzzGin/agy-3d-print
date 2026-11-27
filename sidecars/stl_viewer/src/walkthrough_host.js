/**
 * Sandboxed host for `/3d-output/project.html` inside the Walkthrough tab.
 *
 * Injects the offline Three.js runtime + declarative Walkthrough Engine,
 * forwards Antigravity Day/Night CSS theme tokens live, bridges zero-copy
 * `.stl` loading, and syncs top-right Config controls (Auto-Cam, X-Ray, Reset).
 */
import { fetchProjectHtml, fetchStlBuffer, fetchWalkthroughSdkAssets } from './api.js';

const HOST_THEME_VARS = [
  '--background',
  '--foreground',
  '--card',
  '--secondary',
  '--muted',
  '--secondary-foreground',
  '--muted-foreground',
  '--placeholder',
  '--border',
  '--card-border',
  '--primary',
  '--primary-foreground',
  '--font-family',
  '--editor-font-family',
];

function collectHostThemeTokens() {
  const tokens = {};
  const inlineStyle = document.documentElement.style;
  for (let i = 0; i < inlineStyle.length; i++) {
    const name = inlineStyle[i];
    if (!name.startsWith('--')) continue;
    const v = inlineStyle.getPropertyValue(name).trim();
    if (v && v.length <= 240 && !/[;{}<>\\]|url\(|expression/i.test(v)) {
      tokens[name] = v;
    }
  }
  if (inlineStyle.fontSize && !tokens['--font-size']) {
    const fs = inlineStyle.fontSize.trim();
    if (fs && fs.length <= 32 && !/[;{}<>\\]/i.test(fs)) {
      tokens['--font-size'] = fs;
    }
  }
  const cs = getComputedStyle(document.documentElement);
  for (const name of HOST_THEME_VARS) {
    if (tokens[name]) continue;
    const v = cs.getPropertyValue(name).trim();
    if (v && v.length <= 240 && !/[;{}<>\\]|url\(|expression/i.test(v)) {
      tokens[name] = v;
    }
  }
  return tokens;
}

const BOOTSTRAP_BRIDGE = `
(function() {
  let nextReqId = 1;
  const pending = new Map();

  function applyThemePayload(d) {
    if (d.theme === 'dark' || d.theme === 'light') {
      document.documentElement.dataset.theme = d.theme;
      document.documentElement.classList.toggle('dark', d.theme === 'dark');
      document.documentElement.classList.toggle('light', d.theme === 'light');
    }
    if (d.tokens && typeof d.tokens === 'object') {
      for (const [k, v] of Object.entries(d.tokens)) {
        document.documentElement.style.setProperty(k, v);
      }
    }
    window.dispatchEvent(new CustomEvent('agy-theme-change', { detail: { theme: d.theme } }));
  }

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'AGY_THEME') {
      applyThemePayload(d);
    } else if (d.type === 'AGY_STL_RESULT') {
      const entry = pending.get(d.reqId);
      if (!entry) return;
      pending.delete(d.reqId);
      if (d.error) entry.reject(new Error(d.error));
      else entry.resolve(d.buffer);
    }
  });

  function requestStlBuffer(relPath) {
    return new Promise((resolve, reject) => {
      const reqId = nextReqId++;
      pending.set(reqId, { resolve, reject });
      window.parent.postMessage({ type: 'AGY_FETCH_STL', reqId, relPath: String(relPath || '') }, '*');
    });
  }

  window.loadProjectSTLBuffer = requestStlBuffer;
  window.loadProjectSTL = async function(relPath) {
    const buf = await requestStlBuffer(relPath);
    const loader = new window.STLLoader();
    return loader.parse(buf);
  };

  const origFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = async function(input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/^(?:\\.\\/)?stl\\/[^?#]+\\.stl(?:[?#].*)?$/i.test(url)) {
      const clean = url.replace(/^\\.\\//, '').replace(/[?#].*$/, '');
      const buf = await requestStlBuffer(clean);
      return new Response(buf, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
    }
    if (origFetch) return origFetch(input, init);
    throw new Error('Network fetch disabled in sandboxed project view');
  };
})();
`;

export class WalkthroughHost {
  constructor(iframeEl, {
    onStateChange,
    onAnnotationAdded,
    onAnnotationSelect,
    onWalkthroughReset,
    onMeasureStatus,
    onShortcutKey,
  } = {}) {
    this.iframe = iframeEl;
    this.onStateChange = onStateChange || (() => {});
    this.onAnnotationAdded = onAnnotationAdded || (() => {});
    this.onAnnotationSelect = onAnnotationSelect || (() => {});
    this.onWalkthroughReset = onWalkthroughReset || (() => {});
    this.onMeasureStatus = onMeasureStatus || (() => {});
    this.onShortcutKey = onShortcutKey || (() => {});
    this.projectDir = '';
    this.loadedSignature = '';
    this._nextSnapId = 1;
    this._pendingSnaps = new Map();

    window.addEventListener('message', (e) => this._onMessage(e));
    this.iframe.addEventListener('load', () => {
      this.syncTheme();
    });
  }

  syncTheme() {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    const tokens = collectHostThemeTokens();
    try {
      this.iframe.contentWindow?.postMessage({ type: 'AGY_THEME', theme, tokens }, '*');
    } catch {}
  }

  sendConfig(patch) {
    try {
      this.iframe.contentWindow?.postMessage({ type: 'AGY_WALKTHROUGH_CONFIG', ...patch }, '*');
    } catch {}
  }

  sendAnnotCommand(cmd) {
    try {
      this.iframe.contentWindow?.postMessage({ type: 'AGY_WK_ANNOT_CMD', ...cmd }, '*');
    } catch {}
  }

  sendMeasureCommand(cmd) {
    try {
      this.iframe.contentWindow?.postMessage({ type: 'AGY_WK_MEASURE_CMD', ...cmd }, '*');
    } catch {}
  }

  captureSnapshots() {
    return new Promise((resolve, reject) => {
      if (!this.iframe.contentWindow) {
        reject(new Error('Walkthrough frame is not ready'));
        return;
      }
      const snapReqId = this._nextSnapId++;
      const timer = setTimeout(() => {
        if (this._pendingSnaps.has(snapReqId)) {
          this._pendingSnaps.delete(snapReqId);
          reject(new Error('Timed out capturing walkthrough snapshots'));
        }
      }, 8000);
      this._pendingSnaps.set(snapReqId, { resolve, reject, timer });
      this.iframe.contentWindow.postMessage({ type: 'AGY_WK_ANNOT_CMD', action: 'captureSnapshots', snapReqId }, '*');
    });
  }

  async _onMessage(e) {
    if (!this.iframe.contentWindow || e.source !== this.iframe.contentWindow) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;

    if (d.type === 'AGY_WALKTHROUGH_STATE') {
      this.onStateChange({ autoCam: Boolean(d.autoCam), xray: Boolean(d.xray) });
      return;
    }

    if (d.type === 'AGY_WK_ANNOT_ADDED') {
      if (d.item) this.onAnnotationAdded(d.item);
      return;
    }

    if (d.type === 'AGY_WK_ANNOT_SELECT') {
      if (d.uid) this.onAnnotationSelect(d.uid);
      return;
    }

    if (d.type === 'AGY_WK_MEASURE_STATUS') {
      this.onMeasureStatus({
        count: Number(d.count || 0),
        readout: String(d.readout || ''),
      });
      return;
    }

    if (d.type === 'AGY_WK_KEY') {
      if (d.key) this.onShortcutKey(String(d.key));
      return;
    }

    if (d.type === 'AGY_WK_SNAPSHOTS_RESULT') {
      const pending = this._pendingSnaps.get(d.snapReqId);
      if (pending) {
        clearTimeout(pending.timer);
        this._pendingSnaps.delete(d.snapReqId);
        if (d.error) pending.reject(new Error(d.error));
        else pending.resolve({ snapshots: d.snapshots || [], items: d.items || [] });
      }
      return;
    }

    if (d.type !== 'AGY_FETCH_STL') return;
    const reqId = d.reqId;
    const relPath = String(d.relPath || '').replace(/^\.\//, '');
    if (!this.projectDir || !relPath || relPath.includes('..') || !relPath.toLowerCase().endsWith('.stl')) {
      this.iframe.contentWindow.postMessage({ type: 'AGY_STL_RESULT', reqId, error: 'Invalid STL path' }, '*');
      return;
    }

    try {
      const buffer = await fetchStlBuffer(relPath, Date.now(), this.projectDir);
      this.iframe.contentWindow.postMessage({ type: 'AGY_STL_RESULT', reqId, buffer }, '*', [buffer]);
    } catch (err) {
      this.iframe.contentWindow.postMessage({ type: 'AGY_STL_RESULT', reqId, error: err.message }, '*');
    }
  }

  async load(projectDir, signature, { force = false } = {}) {
    if (!projectDir) return;
    if (!force && this.projectDir === projectDir && this.loadedSignature === signature) {
      return;
    }

    const [assets, rawHtml] = await Promise.all([
      fetchWalkthroughSdkAssets(),
      fetchProjectHtml(projectDir, signature),
    ]);

    this.projectDir = projectDir;
    this.loadedSignature = signature;
    this.onWalkthroughReset();

    const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    const tokens = collectHostThemeTokens();
    const tokenDecl = Object.entries(tokens).map(([k, v]) => `${k}: ${v};`).join(' ');

    const safeThree = assets.threeJs.replace(/<\/script>/gi, '<\\/script>');
    const safeWalk = assets.walkJs.replace(/<\/script>/gi, '<\\/script>');
    const safeCss = assets.walkCss.replace(/<\/style>/gi, '<\\/style>');

    // Strip external SDK script/link tags since they are injected inline for offline srcdoc
    const cleanedHtml = rawHtml
      .replace(/<script[^>]+src=["'](?:\.\/|\/)?sdk-(?:three|walkthrough)\.js["'][^>]*>\s*<\/script>/gi, '')
      .replace(/<link[^>]+href=["'](?:\.\/|\/)?sdk-walkthrough\.css["'][^>]*\/?>/gi, '');

    const injectedHead = [
      `<style>:root { ${tokenDecl} }\n${safeCss}</style>`,
      `<script>document.documentElement.dataset.theme=${JSON.stringify(theme)};</script>`,
      `<script>${safeThree}</script>`,
      `<script>${BOOTSTRAP_BRIDGE}</script>`,
      `<script>${safeWalk}</script>`,
    ].join('\n');

    let finalDoc;
    if (/<head[^>]*>/i.test(cleanedHtml)) {
      finalDoc = cleanedHtml.replace(/<head([^>]*)>/i, `<head$1>\n${injectedHead}`);
    } else {
      finalDoc = `<!DOCTYPE html><html data-theme="${theme}"><head>${injectedHead}</head><body>${cleanedHtml}</body></html>`;
    }

    this.iframe.srcdoc = finalDoc;
  }

  clear() {
    this.projectDir = '';
    this.loadedSignature = '';
    this.onWalkthroughReset();
    this.iframe.removeAttribute('srcdoc');
  }
}
