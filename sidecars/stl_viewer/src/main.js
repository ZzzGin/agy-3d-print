/**
 * 3D Printing Project Viewer frontend entry point.
 *
 * Styled in native Antigravity Day/Night theme tokens with two tabs:
 * 1. Objects tab: vertical scrollable parts list + gray build plate +
 *    3D spatial annotations + icon-only Config menu.
 * 2. Walkthrough tab: sandboxed `3d-output/project.html` with left vertical
 *    scroll timeline, vertical parts list, gesture hints, and shared top-right
 *    Config menu (Auto-Cam, X-Ray, Reset).
 */
import {
  currentConversationId,
  fetchProjectState,
  fetchStlBuffer,
  requestedFile,
  requestedProject,
  requestedTab,
  saveAnnotationSnapshots,
  sendMessageToAgent,
} from './api.js';
import { SpatialAnnotator } from './annotator.js';
import { StlViewer } from './viewer.js';
import { WalkthroughHost } from './walkthrough_host.js';

const POLL_MS = 1500;
const HIDDEN_POLL_MS = 10000;

const $ = (id) => document.getElementById(id);

const viewer = new StlViewer($('viewport'));

const state = {
  tab: requestedTab === 'walkthrough' ? 'walkthrough' : 'objects',
  tabExplicitlyChosen: Boolean(requestedTab),
  projectDir: '',
  projectName: '',
  hasWalkthrough: false,
  walkthroughMtime: 0,
  walkthroughAutoCam: true,
  walkthroughXray: false,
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

const walkthrough = new WalkthroughHost($('walkthrough-frame'), {
  onStateChange: ({ autoCam, xray }) => {
    state.walkthroughAutoCam = autoCam;
    state.walkthroughXray = xray;
    $('btn-wk-autocam').classList.toggle('active', autoCam);
    $('btn-wk-autocam').setAttribute('aria-checked', String(autoCam));
    $('btn-wk-xray').classList.toggle('active', xray);
    $('btn-wk-xray').setAttribute('aria-checked', String(xray));
  },
});

// Sync :root[data-theme="dark"|"light"] with Antigravity host CSS variables
function syncHostTheme() {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--background, #f7f7f8)';
  document.documentElement.appendChild(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  const nums = (c.match(/[\d.]+/g) || []).map(Number);
  if (nums.length >= 3) {
    const scale = c.startsWith('color(') ? 1 : 255;
    const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    document.documentElement.dataset.theme = lum < 0.5 ? 'dark' : 'light';
    walkthrough.syncTheme();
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

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

// ---------------------------------------------------------------------------
// Config Popover Menu (Context-sensitive for Objects vs Walkthrough tab)
// ---------------------------------------------------------------------------
function setConfigMenuOpen(open) {
  state.menuOpen = Boolean(open);
  $('config-menu').classList.toggle('hidden', !state.menuOpen);
  $('btn-config-menu').classList.toggle('open', state.menuOpen);
  $('btn-config-menu').setAttribute('aria-expanded', String(state.menuOpen));
}

document.addEventListener('pointerdown', (e) => {
  if (!state.menuOpen) return;
  if (!e.target.closest('.menu-anchor')) setConfigMenuOpen(false);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.menuOpen) {
    setConfigMenuOpen(false);
  }
});

// ---------------------------------------------------------------------------
// Tab Switching & Vertical Parts Panel
// ---------------------------------------------------------------------------
function formatPartLabel(filename) {
  const raw = filename.replace(/\.stl$/i, '').replace(/^\d+[\s._-]*/, '');
  const words = raw.split(/[_\s-]+/).filter(Boolean);
  if (!words.length) return filename;
  return words
    .map((w) => (w.length <= 2 && /^[a-z0-9]+$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

function renderObjectsPartsList(files) {
  const panel = $('objects-parts-panel');
  const list = $('objects-parts-list');
  const showPanel = !state.localMode && files.length > 0 && (Boolean(state.projectDir) || files.length > 1);
  panel.classList.toggle('hidden', !showPanel);
  if (!showPanel) return;

  $('parts-panel-count').textContent = String(files.length);
  list.textContent = '';

  files.forEach((f, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'part-row-btn' + (f.path === state.currentPath ? ' active' : '');
    btn.title = f.name;

    const idxSpan = document.createElement('span');
    idxSpan.className = 'part-idx';
    idxSpan.textContent = String(idx + 1).padStart(2, '0');

    const nameSpan = document.createElement('span');
    nameSpan.className = 'part-name';
    nameSpan.textContent = formatPartLabel(f.name);

    btn.append(idxSpan, nameSpan);
    btn.addEventListener('click', () => loadFromServer(f, false));
    list.appendChild(btn);
  });
}

function updateHudForTab() {
  const hasAnyContent = state.files.length > 0 || state.hasWalkthrough || state.localMode;
  $('empty-state').classList.toggle('hidden', hasAnyContent);
  $('model-pill').classList.toggle('hidden', !hasAnyContent);
  $('hud-actions').classList.toggle('hidden', !hasAnyContent);

  const showTabs = Boolean(state.projectDir || state.hasWalkthrough);
  $('mode-tabs').classList.toggle('hidden', !showTabs);
  $('objects-count').textContent = String(state.files.length);

  const isWalk = state.tab === 'walkthrough' && showTabs;
  $('objects-pane').classList.toggle('hidden', isWalk);
  $('walkthrough-pane').classList.toggle('hidden', !isWalk);

  $('tab-objects').classList.toggle('active', !isWalk);
  $('tab-objects').setAttribute('aria-selected', String(!isWalk));
  $('tab-walkthrough').classList.toggle('active', isWalk);
  $('tab-walkthrough').setAttribute('aria-selected', String(isWalk));

  // Switch active Config menu section to match current tab
  $('config-objects-section').classList.toggle('hidden', isWalk);
  $('config-walkthrough-section').classList.toggle('hidden', !isWalk);
  $('walkthrough-empty').classList.toggle('hidden', !isWalk || state.hasWalkthrough);

  if (isWalk) {
    $('file-title').textContent = state.projectName || 'Project Walkthrough';
    $('file-title').title = state.projectDir ? `${state.projectDir}/project.html` : '';
  } else {
    $('file-title').textContent = state.currentName || state.projectName || 'No STL loaded';
    $('file-title').title = state.currentPath || state.currentName || '';
    renderObjectsPartsList(state.files);
    viewer.resize();
    annotator.resize();
  }
}

function setActiveTab(tabName, { userInitiated = false } = {}) {
  if (userInitiated) state.tabExplicitlyChosen = true;
  setConfigMenuOpen(false);
  state.tab = tabName === 'walkthrough' ? 'walkthrough' : 'objects';
  updateHudForTab();
  if (state.tab === 'walkthrough' && state.hasWalkthrough && state.projectDir) {
    const sig = `${state.walkthroughMtime}:${state.files.map((f) => f.mtimeMs).join(',')}`;
    walkthrough.load(state.projectDir, sig).catch((err) => {
      showToast(`Walkthrough error: ${err.message}`);
    });
  }
}

// ---------------------------------------------------------------------------
// 3D Spatial Annotations & Floating Dock (Objects Tab)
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
  list.textContent = '';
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

    row.append(badge, input, viewTag, del);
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
    lines.push(`Part size: ${d.x.toFixed(1)} × ${d.y.toFixed(1)} × ${d.z.toFixed(1)} mm`);
  }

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

  if (state.projectDir) {
    lines.push('', `After updating the CAD source, re-export affected STLs under \`${state.projectDir}/stl/\` and update \`${state.projectDir}/project.html\` if assembly geometry changed.`);
  } else if (state.currentPath) {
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
// Objects Tab: Part Loading
// ---------------------------------------------------------------------------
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
    syncDockVisibility();
    updateHudForTab();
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
    state.tab = 'objects';
    syncDockVisibility();
    updateHudForTab();
    showToast(`Opened ${file.name}`);
  } catch (err) {
    showToast(`Failed to parse STL: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Project State Polling & Auto-Reload
// ---------------------------------------------------------------------------
let pollTimer = null;

async function pollProject() {
  try {
    const conv = currentConversationId();
    const data = await fetchProjectState({
      conversationId: conv,
      project: requestedProject,
      file: requestedFile,
      etag: state.etag,
    });

    if (data.unchanged) return;
    state.etag = data.etag || '';

    const prevFiles = state.files;
    state.projectDir = data.projectDir || '';
    state.projectName = data.projectName || '';
    state.hasWalkthrough = Boolean(data.hasWalkthrough);
    state.walkthroughMtime = data.walkthroughMtime || 0;
    state.files = data.files || [];

    if (state.firstPoll) {
      state.firstPoll = false;
      if (!state.tabExplicitlyChosen && requestedProject && !requestedFile && state.hasWalkthrough) {
        state.tab = 'walkthrough';
      }
      if (state.files.length > 0) {
        const target = (requestedFile && state.files.find((f) => f.path === requestedFile)) || state.files[0];
        if (target) await loadFromServer(target, false);
      }
      updateHudForTab();
      if (state.tab === 'walkthrough' && state.hasWalkthrough && state.projectDir) {
        const sig = `${state.walkthroughMtime}:${state.files.map((f) => f.mtimeMs).join(',')}`;
        await walkthrough.load(state.projectDir, sig);
      }
      return;
    }

    updateHudForTab();

    if (state.tab === 'walkthrough' && state.hasWalkthrough && state.projectDir) {
      const sig = `${state.walkthroughMtime}:${state.files.map((f) => f.mtimeMs).join(',')}`;
      await walkthrough.load(state.projectDir, sig);
    }

    if (annotator.getItems().length > 0) return;

    if (state.currentPath) {
      const cur = state.files.find((f) => f.path === state.currentPath);
      if (cur && cur.mtimeMs !== state.currentMtime) {
        await loadFromServer(cur, true);
        return;
      }
    } else if (!state.localMode && state.files.length > 0) {
      await loadFromServer(state.files[0], false);
      return;
    }

    if (!state.localMode && !state.projectDir) {
      const prevPaths = new Set(prevFiles.map((f) => f.path));
      const added = state.files.find((f) => !prevPaths.has(f.path));
      if (added) {
        await loadFromServer(added, false);
        showToast(`Loaded ${added.name}`);
      }
    }
  } catch {
    // Ignore transient poll errors while sidecar restarts
  }
}

function schedulePoll() {
  clearTimeout(pollTimer);
  const fastBoot = !state.currentPath && !state.projectDir && !currentConversationId();
  const delay = document.hidden ? HIDDEN_POLL_MS : (fastBoot ? 300 : POLL_MS);
  pollTimer = setTimeout(async () => {
    await pollProject();
    schedulePoll();
  }, delay);
}

// ---------------------------------------------------------------------------
// UI Event Bindings
// ---------------------------------------------------------------------------
$('tab-objects').addEventListener('click', () => setActiveTab('objects', { userInitiated: true }));
$('tab-walkthrough').addEventListener('click', () => setActiveTab('walkthrough', { userInitiated: true }));

$('btn-toggle-parts').addEventListener('click', () => {
  const collapsed = $('objects-parts-panel').classList.toggle('collapsed');
  $('btn-toggle-parts').setAttribute('aria-expanded', String(!collapsed));
});

$('btn-config-menu').addEventListener('click', () => setConfigMenuOpen(!state.menuOpen));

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
  btn.addEventListener('click', () => viewer.setCameraView(btn.dataset.view));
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

// Walkthrough Config Menu Actions
$('btn-wk-autocam').addEventListener('click', () => {
  walkthrough.sendConfig({ autoCam: !state.walkthroughAutoCam });
});

$('btn-wk-xray').addEventListener('click', () => {
  walkthrough.sendConfig({ xray: !state.walkthroughXray });
});

$('btn-wk-reset-view').addEventListener('click', () => {
  walkthrough.sendConfig({ resetView: true });
  setConfigMenuOpen(false);
});

$('btn-wk-restart').addEventListener('click', () => {
  walkthrough.sendConfig({ restart: true });
  setConfigMenuOpen(false);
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
  if (!document.hidden) pollProject();
  schedulePoll();
});

pollProject().then(schedulePoll);
