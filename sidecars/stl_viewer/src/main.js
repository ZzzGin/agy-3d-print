/**
 * STL Viewer frontend entry point.
 * Wires UI controls, drag-and-drop, and silent file-change auto-reload
 * to the StlViewer Three.js component.
 */
import { currentConversationId, fetchConversationFiles, fetchStlBuffer, requestedFile } from './api.js';
import { StlViewer } from './viewer.js';

const POLL_MS = 1500;
const HIDDEN_POLL_MS = 10000;

const $ = (id) => document.getElementById(id);

window.addEventListener('error', (e) => {
  $('file-title').textContent = `Error: ${e.message || 'Failed to initialize viewer'}`;
});

const viewer = new StlViewer($('viewport'));

const state = {
  files: [],
  etag: '',
  currentPath: requestedFile,
  currentMtime: 0,
  localMode: false,
  firstPoll: true,
};

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2200);
}

function updateMetrics(metrics, meta) {
  const { dimensions, volumeCm3, triangles } = metrics;
  const titleEl = $('file-title');
  titleEl.textContent = meta.name || 'Model.stl';
  titleEl.title = meta.path || meta.name || '';

  $('m-dims').textContent = `${dimensions.x.toFixed(1)} × ${dimensions.y.toFixed(1)} × ${dimensions.z.toFixed(1)} mm`;
  $('m-vol').textContent = `${volumeCm3.toFixed(2)} cm³`;
  $('m-tris').textContent = `${Math.round(triangles).toLocaleString()}`;
  $('m-file').textContent = meta.size
    ? `${formatBytes(meta.size)}${meta.mtimeMs ? ' · ' + formatTime(meta.mtimeMs) : ''}`
    : 'Local';

  $('empty-state').classList.add('hidden');
  $('controls-bar').classList.remove('hidden');
}

function updateFilePicker(files) {
  const sel = $('file-select');
  const title = $('file-title');
  if (files.length > 1) {
    sel.innerHTML = '';
    for (const f of files) {
      const opt = document.createElement('option');
      opt.value = f.path;
      opt.textContent = `${f.name} (${formatBytes(f.size)})`;
      if (f.path === state.currentPath) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.classList.remove('hidden');
    title.classList.add('hidden');
  } else {
    sel.classList.add('hidden');
    title.classList.remove('hidden');
  }
}

async function loadFromServer(fileEntry, preserveCamera = false) {
  try {
    const buf = await fetchStlBuffer(fileEntry.path, fileEntry.mtimeMs);
    const metrics = viewer.loadBuffer(buf, { preserveCamera });
    state.localMode = false;
    state.currentPath = fileEntry.path;
    state.currentMtime = fileEntry.mtimeMs || 0;
    updateMetrics(metrics, fileEntry);
    if (preserveCamera) showToast(`Reloaded: ${fileEntry.name}`);
  } catch (err) {
    showToast(`Failed to load STL: ${err.message}`);
  }
}

async function loadLocalFile(file) {
  try {
    const buf = await file.arrayBuffer();
    const metrics = viewer.loadBuffer(buf, { preserveCamera: false });
    state.localMode = true;
    state.currentPath = '';
    state.currentMtime = 0;
    $('file-select').classList.add('hidden');
    $('file-title').classList.remove('hidden');
    updateMetrics(metrics, { name: file.name, size: file.size, mtimeMs: file.lastModified });
    showToast(`Opened: ${file.name}`);
  } catch (err) {
    showToast(`Failed to parse STL: ${err.message}`);
  }
}

// Silent background polling for file updates and newly generated conversation STLs
let pollTimer = null;

async function pollFiles() {
  try {
    const conv = currentConversationId();
    const data = await fetchConversationFiles({
      conversationId: conv,
      file: requestedFile,
      etag: state.etag,
    });

    if (data.unchanged) return;
    state.etag = data.etag || '';
    const prevFiles = state.files;
    state.files = data.files || [];

    if (!state.localMode) updateFilePicker(state.files);

    if (!state.files.length) {
      if (conv) state.firstPoll = false;
      return;
    }

    if (state.firstPoll) {
      state.firstPoll = false;
      const target = (requestedFile && state.files.find((f) => f.path === requestedFile)) || state.files[0];
      if (target) {
        await loadFromServer(target, false);
        updateFilePicker(state.files);
      }
      return;
    }

    // Hot-reload currently open file if modified on disk (preserving camera)
    if (state.currentPath) {
      const cur = state.files.find((f) => f.path === state.currentPath);
      if (cur && cur.mtimeMs !== state.currentMtime) {
        await loadFromServer(cur, true);
        return;
      }
    }

    // Auto-load newly generated STL in this conversation
    if (!state.localMode) {
      const prevPaths = new Set(prevFiles.map((f) => f.path));
      const added = state.files.find((f) => !prevPaths.has(f.path));
      if (added) {
        await loadFromServer(added, false);
        updateFilePicker(state.files);
        showToast(`Loaded: ${added.name}`);
      }
    }
  } catch {
    // Ignore transient poll errors while sidecar restarts
  }
}

function schedulePoll() {
  clearTimeout(pollTimer);
  const fastBoot = !state.currentPath && !currentConversationId();
  const delay = document.hidden ? HIDDEN_POLL_MS : (fastBoot ? 300 : POLL_MS);
  pollTimer = setTimeout(async () => {
    await pollFiles();
    schedulePoll();
  }, delay);
}

// UI event bindings
$('file-select').addEventListener('change', (e) => {
  const entry = state.files.find((f) => f.path === e.target.value);
  if (entry) loadFromServer(entry, false);
});

$('btn-open-local').addEventListener('click', () => $('local-file-input').click());
$('local-file-input').addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (f) loadLocalFile(f);
  e.target.value = '';
});

document.querySelectorAll('[data-shade]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-shade]').forEach((b) => b.classList.toggle('active', b === btn));
    viewer.setShadeMode(btn.dataset.shade);
  });
});

document.querySelectorAll('[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => viewer.setCameraView(btn.dataset.view));
});

$('plate-size').addEventListener('change', (e) => {
  viewer.setPlateSize(e.target.value);
});

$('btn-bbox').addEventListener('click', (e) => {
  const active = !e.currentTarget.classList.contains('active');
  e.currentTarget.classList.toggle('active', active);
  viewer.setBoundingBoxVisible(active);
});

// Drag and drop STL anywhere
const wrap = $('viewport-wrap');
let dragDepth = 0;
wrap.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  $('drop-overlay').classList.remove('hidden');
});
wrap.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) $('drop-overlay').classList.add('hidden');
});
wrap.addEventListener('dragover', (e) => e.preventDefault());
wrap.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('drop-overlay').classList.add('hidden');
  const f = [...(e.dataTransfer?.files || [])].find((x) => x.name.toLowerCase().endsWith('.stl'));
  if (f) loadLocalFile(f);
  else showToast('Please drop an .stl file');
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) pollFiles();
  schedulePoll();
});

pollFiles().then(schedulePoll);
