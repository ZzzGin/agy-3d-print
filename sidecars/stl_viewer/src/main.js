/**
 * 3D Printing Project Viewer frontend entry point.
 *
 * Features:
 * - Zero-mode 3D spatial annotation (always-on orbit, Double-click to pin,
 *   Shift + Drag to paint 3D surface ink, camera fly-to bookmarks, and
 *   automatic multi-angle screenshot capture on submit)
 * - Clean Display popover menu & silent file-change auto-reload
 */
import {
  currentConversationId,
  fetchConversationFiles,
  fetchStlBuffer,
  requestedFile,
  saveAnnotationSnapshots,
  sendMessageToAgent,
} from './api.js';
import { SpatialAnnotator } from './annotator.js';
import { StlViewer } from './viewer.js';

const POLL_MS = 1500;
const HIDDEN_POLL_MS = 10000;

const $ = (id) => document.getElementById(id);

// Sync :root[data-theme="dark"|"light"] with Antigravity host CSS variables
function syncHostTheme() {
  const rawBg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
  const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : '';
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;';
  probe.style.color = rawBg ? 'var(--background)' : (bodyBg || '#11141a');
  document.documentElement.appendChild(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  const nums = (c.match(/[\d.]+/g) || []).map(Number);
  if (nums.length >= 3) {
    const scale = c.startsWith('color(') ? 1 : 255;
    const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    document.documentElement.dataset.theme = lum < 0.5 ? 'dark' : 'light';
  }
}
syncHostTheme();
new MutationObserver(syncHostTheme).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['style'],
});
window.addEventListener('message', (e) => {
  if (e.data?.type === 'theme-change') requestAnimationFrame(syncHostTheme);
});

window.addEventListener('error', (e) => {
  $('model-pill').classList.remove('hidden');
  $('file-title').textContent = `Error: ${e.message || 'Viewer failed'}`;
});

const viewer = new StlViewer($('viewport'));

const state = {
  files: [],
  etag: '',
  currentPath: requestedFile,
  currentName: '',
  currentMtime: 0,
  localMode: false,
  firstPoll: true,
  menuOpen: false,
  submitting: false,
};

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

// ---------------------------------------------------------------------------
// Display Popover Menu
// ---------------------------------------------------------------------------
function setDisplayMenuOpen(open) {
  state.menuOpen = Boolean(open);
  $('display-menu').classList.toggle('hidden', !state.menuOpen);
  $('btn-display-menu').classList.toggle('open', state.menuOpen);
  $('btn-display-menu').setAttribute('aria-expanded', String(state.menuOpen));
}

document.addEventListener('pointerdown', (e) => {
  if (!state.menuOpen) return;
  if (!e.target.closest('.menu-anchor')) setDisplayMenuOpen(false);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.menuOpen) {
    setDisplayMenuOpen(false);
  }
});

// ---------------------------------------------------------------------------
// 3D Spatial Annotations & Floating Dock
// ---------------------------------------------------------------------------
const commentInputs = [];

function syncDockVisibility() {
  const hasModel = viewer.hasModel();
  const count = annotator.getItems().length;
  $('comments-drawer').classList.toggle('hidden', count === 0);
  $('gesture-hint').classList.toggle('hidden', !hasModel || count > 0);
  $('dock-count').textContent = `3D Annotations (${count})`;
  updateSubmitButton();
}

function updateSubmitButton() {
  const items = annotator.getItems();
  const btn = $('btn-submit-comments');
  btn.disabled = state.submitting || items.length === 0;
  if (state.submitting) {
    btn.textContent = 'Sending…';
  } else {
    btn.textContent = items.length > 0 ? `Send (${items.length})` : 'Send to Agent';
  }
}

function renderCommentsList(items, { focusIndex = -1 } = {}) {
  const list = $('comments-list');
  list.innerHTML = '';
  commentInputs.length = 0;

  items.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'comment-row';

    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'comment-badge';
    badge.style.background = item.color;
    badge.title = `Fly camera to #${idx + 1} (${item.bookmark.viewInfo.viewLabel})`;
    badge.textContent = String(idx + 1);
    badge.addEventListener('click', () => {
      annotator.focusItem(idx);
      input.focus();
    });

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'comment-input';
    input.placeholder = `Comment on #${idx + 1} (${item.kind === 'pin' ? 'pin' : '3D stroke'})…`;
    input.value = item.comment || '';
    input.addEventListener('focus', () => annotator.setSelectedIndex(idx));
    input.addEventListener('input', (e) => {
      annotator.setComment(idx, e.target.value);
      updateSubmitButton();
    });
    input.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        submitAnnotations();
      }
    });
    commentInputs.push(input);

    const viewTag = document.createElement('span');
    viewTag.className = 'comment-view-tag';
    viewTag.title = 'Click to fly back to saved camera angle';
    viewTag.textContent = item.bookmark.viewInfo.viewLabel;
    viewTag.addEventListener('click', () => {
      annotator.focusItem(idx);
      input.focus();
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'comment-del';
    del.title = `Remove #${idx + 1}`;
    del.textContent = '×';
    del.addEventListener('click', () => annotator.removeItem(idx));

    row.appendChild(badge);
    row.appendChild(input);
    row.appendChild(viewTag);
    row.appendChild(del);
    list.appendChild(row);

    if (idx === focusIndex) {
      requestAnimationFrame(() => input.focus());
    }
  });

  syncDockVisibility();
}

const annotator = new SpatialAnnotator($('annotate-canvas'), viewer, {
  onChange: (items, opts) => renderCommentsList(items, opts),
  onSelect: (idx) => {
    if (commentInputs[idx]) commentInputs[idx].focus();
  },
});

function buildAgentPrompt(snapshots, imagePaths) {
  const items = annotator.getItems();
  const note = $('general-note').value.trim();
  const metrics = viewer.lastMetrics;
  const targetLabel = state.currentPath || state.currentName || 'current STL model';

  const lines = [
    `Please update the 3D model based on my multi-angle 3D annotations on \`${targetLabel}\`.`,
  ];

  if (metrics?.dimensions) {
    const d = metrics.dimensions;
    lines.push(`Model size: ${d.x.toFixed(1)} × ${d.y.toFixed(1)} × ${d.z.toFixed(1)} mm`);
  }

  // Map each item index to which view snapshot shows it clearly
  const itemToViewNum = new Map();
  lines.push('', 'Annotated view snapshots (inspect all with `read_file`):');
  snapshots.forEach((snap, vIdx) => {
    const viewNum = vIdx + 1;
    snap.itemIndices.forEach((i) => itemToViewNum.set(i, viewNum));
    const shown = snap.itemIndices.map((i) => `#${i + 1}`).join(', ');
    const imgPath = imagePaths[vIdx] || imagePaths[0];
    lines.push(`- **View ${viewNum} (${snap.viewInfo.viewLabel}${shown ? `, shows ${shown}` : ''})**: \`${imgPath}\``);
  });

  lines.push('', 'Annotations:');
  items.forEach((item, idx) => {
    const viewNum = itemToViewNum.get(idx) || 1;
    const p = item.rawPoint;
    let loc = `View ${viewNum} | STL (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) mm`;
    if (item.rawBounds) {
      const b = item.rawBounds;
      loc += `, span X[${b.min.x.toFixed(1)}..${b.max.x.toFixed(1)}] Y[${b.min.y.toFixed(1)}..${b.max.y.toFixed(1)}] Z[${b.min.z.toFixed(1)}..${b.max.z.toFixed(1)}]`;
    }
    if (item.rawNormal) {
      const n = item.rawNormal;
      loc += `, normal (${n.x.toFixed(2)}, ${n.y.toFixed(2)}, ${n.z.toFixed(2)})`;
    }
    const text = item.comment.trim() || '(see marked region in screenshot)';
    lines.push(`${idx + 1}. **[#${idx + 1} — ${loc}]**: ${text}`);
  });

  if (note) {
    lines.push('', `Overall note: ${note}`);
  }

  if (state.currentPath) {
    lines.push('', `After updating the CAD source and re-exporting \`${state.currentPath}\`, the viewer will auto-reload.`);
  }

  return lines.join('\n');
}

async function submitAnnotations() {
  if (state.submitting) return;
  const items = annotator.getItems();
  if (!items.length) return;

  state.submitting = true;
  updateSubmitButton();

  try {
    const snapshots = annotator.captureMultiAngleSnapshots();
    const saved = await saveAnnotationSnapshots({
      images: snapshots.map((s) => ({
        imageDataUrl: s.imageDataUrl,
        viewLabel: s.viewInfo.viewLabel,
      })),
      stlPath: state.currentPath || state.currentName,
      conversationId: currentConversationId(),
    });

    const prompt = buildAgentPrompt(snapshots, saved.imagePaths || [saved.imagePath]);

    try {
      await sendMessageToAgent(prompt);
      const count = items.length;
      const views = snapshots.length;
      $('general-note').value = '';
      annotator.clear();
      showToast(`Sent ${count} note${count > 1 ? 's' : ''} (${views} view${views > 1 ? 's' : ''}) to Antigravity`);
    } catch (sendErr) {
      try {
        await navigator.clipboard.writeText(prompt);
        showToast('Copied feedback to clipboard (paste in chat)');
      } catch {
        showToast(`Send failed: ${sendErr.message}`);
      }
    }
  } catch (err) {
    showToast(`Failed to save snapshots: ${err.message}`);
  } finally {
    state.submitting = false;
    updateSubmitButton();
  }
}

// ---------------------------------------------------------------------------
// Model loading & HUD updates
// ---------------------------------------------------------------------------
function onModelLoaded(meta) {
  const titleEl = $('file-title');
  titleEl.textContent = meta.name || 'Model.stl';
  titleEl.title = meta.path || meta.name || '';

  $('empty-state').classList.add('hidden');
  $('model-pill').classList.remove('hidden');
  $('hud-actions').classList.remove('hidden');
  syncDockVisibility();
}

function updateFilePicker(files) {
  const sel = $('file-select');
  const title = $('file-title');
  if (files.length > 1) {
    sel.innerHTML = '';
    for (const f of files) {
      const opt = document.createElement('option');
      opt.value = f.path;
      opt.textContent = f.name;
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
    const switchingFile = state.currentPath && state.currentPath !== fileEntry.path;
    if (switchingFile) annotator.clear();

    const buf = await fetchStlBuffer(fileEntry.path, fileEntry.mtimeMs);
    viewer.loadBuffer(buf, { preserveCamera });
    state.localMode = false;
    state.currentPath = fileEntry.path;
    state.currentName = fileEntry.name;
    state.currentMtime = fileEntry.mtimeMs || 0;
    onModelLoaded(fileEntry);
    if (preserveCamera) showToast(`Reloaded ${fileEntry.name}`);
  } catch (err) {
    showToast(`Failed to load STL: ${err.message}`);
  }
}

async function loadLocalFile(file) {
  try {
    annotator.clear();
    const buf = await file.arrayBuffer();
    viewer.loadBuffer(buf, { preserveCamera: false });
    state.localMode = true;
    state.currentPath = '';
    state.currentName = file.name;
    state.currentMtime = 0;
    $('file-select').classList.add('hidden');
    $('file-title').classList.remove('hidden');
    onModelLoaded({ name: file.name });
    showToast(`Opened ${file.name}`);
  } catch (err) {
    showToast(`Failed to parse STL: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Silent background polling for file updates and newly generated STLs
// ---------------------------------------------------------------------------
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

    // Do not interrupt while the user has unsent 3D annotations on the model
    if (annotator.getItems().length > 0) return;

    if (state.currentPath) {
      const cur = state.files.find((f) => f.path === state.currentPath);
      if (cur && cur.mtimeMs !== state.currentMtime) {
        await loadFromServer(cur, true);
        return;
      }
    }

    if (!state.localMode) {
      const prevPaths = new Set(prevFiles.map((f) => f.path));
      const added = state.files.find((f) => !prevPaths.has(f.path));
      if (added) {
        await loadFromServer(added, false);
        updateFilePicker(state.files);
        showToast(`Loaded ${added.name}`);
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

// ---------------------------------------------------------------------------
// UI Event Bindings
// ---------------------------------------------------------------------------
$('file-select').addEventListener('change', (e) => {
  const entry = state.files.find((f) => f.path === e.target.value);
  if (entry) loadFromServer(entry, false);
});

$('btn-display-menu').addEventListener('click', () => setDisplayMenuOpen(!state.menuOpen));
$('btn-undo').addEventListener('click', () => annotator.undo());
$('btn-clear-marks').addEventListener('click', () => annotator.clear());
$('btn-submit-comments').addEventListener('click', () => submitAnnotations());

$('general-note').addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    submitAnnotations();
  }
});

document.querySelectorAll('[data-draw-color]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-draw-color]').forEach((b) => b.classList.toggle('active', b === btn));
    annotator.setColor(btn.dataset.drawColor);
  });
});

document.querySelectorAll('[data-shade]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-shade]').forEach((b) => b.classList.toggle('active', b === btn));
    viewer.setShadeMode(btn.dataset.shade);
  });
});

document.querySelectorAll('[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    viewer.setCameraView(btn.dataset.view);
  });
});

document.querySelectorAll('[data-plate]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-plate]').forEach((b) => b.classList.toggle('active', b === btn));
    viewer.setPlateSize(btn.dataset.plate);
  });
});

$('btn-bbox').addEventListener('click', (e) => {
  const active = !e.currentTarget.classList.contains('active');
  e.currentTarget.classList.toggle('active', active);
  e.currentTarget.setAttribute('aria-checked', String(active));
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
