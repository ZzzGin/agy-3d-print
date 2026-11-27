/**
 * 3D Printing Project Viewer frontend entry point.
 *
 * Features:
 * - Native Antigravity Day/Night theme & responsive font scaling
 * - Unified project-wide 3D Spatial Annotations across ALL STL parts in Objects
 *   AND all steps in Walkthrough — preserved across file switches & tab switches,
 *   globally numbered #1..#N, click-to-fly across tabs/parts, and batch-submitted!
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
import { AxisGizmo } from './axis_gizmo.js';
import { SpatialMeasurer } from './measurer.js';
import { StlViewer } from './viewer.js';
import { WalkthroughHost } from './walkthrough_host.js';

const POLL_MS = 1500;
const HIDDEN_POLL_MS = 10000;

const $ = (id) => document.getElementById(id);

const viewer = new StlViewer($('viewport'));
new AxisGizmo($('axis-gizmo'), viewer);

// Cache parsed ArrayBuffers by modelKey so switching parts & batch snapshots are instant
const stlBufferCache = new Map();

// Unified project-wide chronological list of annotations across Objects parts & Walkthrough:
// [{ uid, source: 'objects' | 'walkthrough', item, displayNum }]
const unifiedAnnotations = [];
const inputByUid = new Map();

const state = {
  tab: requestedTab === 'walkthrough' ? 'walkthrough' : 'objects',
  tabExplicitlyChosen: Boolean(requestedTab),
  projectDir: '',
  projectName: '',
  hasWalkthrough: false,
  walkthroughMtime: 0,
  walkthroughAutoCam: true,
  walkthroughXray: false,
  drawColor: '#ef4444',
  files: [],
  etag: '',
  currentPath: requestedFile,
  currentName: '',
  currentMtime: 0,
  localMode: false,
  firstPoll: true,
  menuOpen: false,
  measureEnabled: false,
  measureTool: 'distance',
  objMeasureStatus: { count: 0, readout: '' },
  wkMeasureStatus: { count: 0, readout: '' },
  submitting: false,
};

function formatPartLabel(filename) {
  const raw = String(filename || '').replace(/\.stl$/i, '').replace(/^\d+[\s._-]*/, '');
  const words = raw.split(/[_\s-]+/).filter(Boolean);
  if (!words.length) return String(filename || 'Part');
  return words
    .map((w) => (w.length <= 2 && /^[a-z0-9]+$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

const walkthrough = new WalkthroughHost($('walkthrough-frame'), {
  onStateChange: ({ autoCam, xray }) => {
    state.walkthroughAutoCam = autoCam;
    state.walkthroughXray = xray;
    $('btn-wk-autocam').classList.toggle('active', autoCam);
    $('btn-wk-autocam').setAttribute('aria-checked', String(autoCam));
    $('btn-wk-xray').classList.toggle('active', xray);
    $('btn-wk-xray').setAttribute('aria-checked', String(xray));
    walkthrough.sendAnnotCommand({ action: 'setColor', color: state.drawColor });
    walkthrough.sendAnnotCommand({ action: 'setDockOpen', open: unifiedAnnotations.length > 0 || state.measureEnabled });
    walkthrough.sendMeasureCommand({ enabled: state.measureEnabled, tool: state.measureTool });
    pushDisplayNumbersToWalkthrough();
  },
  onAnnotationAdded: (wkItem) => {
    unifiedAnnotations.push({
      uid: wkItem.uid,
      source: 'walkthrough',
      item: wkItem,
      displayNum: unifiedAnnotations.length + 1,
    });
    syncUnifiedAnnotations({ focusUid: wkItem.uid });
  },
  onAnnotationSelect: (uid) => {
    annotator.setSelectedUid('');
    walkthrough.sendAnnotCommand({ action: 'select', uid });
    const inp = inputByUid.get(uid);
    if (inp) {
      inp.focus();
      inp.scrollIntoView({ block: 'nearest' });
    }
  },
  onWalkthroughReset: () => {
    // Only triggered when project.html / STLs actually reloaded from disk
    state.wkMeasureStatus = { count: 0, readout: '' };
    updateMeasureUi();
    let changed = false;
    for (let i = unifiedAnnotations.length - 1; i >= 0; i--) {
      if (unifiedAnnotations[i].source === 'walkthrough') {
        unifiedAnnotations.splice(i, 1);
        changed = true;
      }
    }
    if (changed) syncUnifiedAnnotations();
  },
  onMeasureStatus: (st) => {
    state.wkMeasureStatus = st;
    updateMeasureUi();
  },
  onShortcutKey: (key) => {
    if (key === 'm') setMeasureEnabled(!state.measureEnabled);
    else if (key === 'Escape' && state.measureEnabled) setMeasureEnabled(false);
  },
});

const measurer = new SpatialMeasurer($('measure-canvas'), viewer, {
  onStatusChange: (st) => {
    state.objMeasureStatus = { count: st.count, readout: st.readout };
    updateMeasureUi();
  },
});

const annotator = new SpatialAnnotator($('annotate-canvas'), viewer, {
  isMeasureActive: () => state.measureEnabled,
  onItemAdded: (objItem) => {
    unifiedAnnotations.push({
      uid: objItem.uid,
      source: 'objects',
      item: objItem,
      displayNum: unifiedAnnotations.length + 1,
    });
    syncUnifiedAnnotations({ focusUid: objItem.uid });
  },
  onSelectUid: (uid) => {
    walkthrough.sendAnnotCommand({ action: 'select', uid: '' });
    const inp = inputByUid.get(uid);
    if (inp) {
      inp.focus();
      inp.scrollIntoView({ block: 'nearest' });
    }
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
    viewer.setTheme(lum < 0.5);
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
// 3D Measurement Mode & Config Popover Menu
// ---------------------------------------------------------------------------
function updateMeasureUi() {
  const isWalk = isWalkthroughActive();
  const activeSt = isWalk ? state.wkMeasureStatus : state.objMeasureStatus;

  $('btn-measure').classList.toggle('active', state.measureEnabled);
  $('btn-measure').setAttribute('aria-pressed', String(state.measureEnabled));
  $('measure-bar').classList.toggle('hidden', !state.measureEnabled);

  const count = activeSt.count || 0;
  const clearBtn = $('btn-measure-clear');
  clearBtn.disabled = count === 0;
  clearBtn.textContent = count > 0 ? `Clear (${count})` : 'Clear';

  const fallbackPrompt = state.measureTool === 'diameter'
    ? 'Hover & click any hole, arch, or shaft edge'
    : state.measureTool === 'wallgap'
      ? (isWalk ? 'Click surface for Clearance / Gap / Wall (X-Ray sees inside)' : 'Click any surface to measure Wall / Gap')
      : 'Click two points to measure';
  $('measure-readout').textContent = activeSt.readout || fallbackPrompt;
}

function setMeasureEnabled(enabled) {
  state.measureEnabled = Boolean(enabled);
  if (state.measureEnabled) setConfigMenuOpen(false);
  measurer.setEnabled(state.measureEnabled);
  walkthrough.sendMeasureCommand({ enabled: state.measureEnabled, tool: state.measureTool });
  syncDockVisibility();
  updateMeasureUi();
}

function setMeasureTool(tool) {
  if (!['distance', 'diameter', 'wallgap'].includes(tool)) return;
  state.measureTool = tool;
  document.querySelectorAll('[data-measure-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.measureTool === tool);
  });
  measurer.setTool(tool);
  walkthrough.sendMeasureCommand({ tool });
  updateMeasureUi();
}

function clearActiveMeasurements() {
  if (isWalkthroughActive()) {
    walkthrough.sendMeasureCommand({ clear: true });
  } else {
    measurer.clearActive();
  }
}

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
  const tag = e.target?.tagName;
  const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable;
  if (!isTyping && (e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    setMeasureEnabled(!state.measureEnabled);
    return;
  }
  if (e.key === 'Escape') {
    if (state.menuOpen) {
      setConfigMenuOpen(false);
    } else if (!isWalkthroughActive() && measurer.cancelPending()) {
      // Cancelled pending rubber-band start point
    } else if (state.measureEnabled) {
      setMeasureEnabled(false);
    }
  }
});

// ---------------------------------------------------------------------------
// Tab Switching & Right Vertical Parts Panel
// ---------------------------------------------------------------------------
function isWalkthroughActive() {
  const showTabs = Boolean(state.projectDir || state.hasWalkthrough);
  return state.tab === 'walkthrough' && showTabs;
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

  const isWalk = isWalkthroughActive();
  // Use .pane-inactive instead of display:none so both WebGL viewports preserve dimensions & state!
  $('objects-pane').classList.toggle('pane-inactive', isWalk);
  $('walkthrough-pane').classList.remove('hidden');
  $('walkthrough-pane').classList.toggle('pane-inactive', !isWalk);

  $('tab-objects').classList.toggle('active', !isWalk);
  $('tab-objects').setAttribute('aria-selected', String(!isWalk));
  $('tab-walkthrough').classList.toggle('active', isWalk);
  $('tab-walkthrough').setAttribute('aria-selected', String(isWalk));

  $('config-objects-section').classList.toggle('hidden', isWalk);
  $('config-walkthrough-section').classList.toggle('hidden', !isWalk);
  $('walkthrough-empty').classList.toggle('hidden', !isWalk || state.hasWalkthrough);

  if (isWalk) {
    $('file-title').textContent = state.projectName || 'Project Walkthrough';
    $('file-title').title = state.projectDir ? `${state.projectDir}/project.html` : '';
    const n = state.files.length;
    $('model-meta').textContent = n ? `${n} part${n > 1 ? 's' : ''}` : '';
  } else {
    $('file-title').textContent = state.currentName || state.projectName || 'No STL loaded';
    $('file-title').title = state.currentPath || state.currentName || '';
    const d = viewer.hasModel() ? viewer.lastMetrics?.dimensions : null;
    $('model-meta').textContent = d ? `${d.x.toFixed(1)} × ${d.y.toFixed(1)} × ${d.z.toFixed(1)} mm` : '';
    const defTotal = viewer.hasModel() ? (viewer.lastMetrics?.defects?.total || 0) : 0;
    const badge = $('mesh-check-badge');
    if (badge) {
      badge.textContent = defTotal > 0 ? `${defTotal} issue${defTotal > 1 ? 's' : ''}` : 'Clean';
      badge.classList.toggle('ok', defTotal === 0);
      badge.classList.toggle('warn', defTotal > 0);
    }
    renderObjectsPartsList(state.files);
    viewer.resize();
    annotator.resize();
    measurer.resize();
  }
  $('model-meta').classList.toggle('hidden', !$('model-meta').textContent);
  $('axis-gizmo').classList.toggle('hidden', isWalk || !viewer.hasModel());
  syncDockVisibility();
  updateMeasureUi();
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
// Unified Persistent 3D Spatial Annotations & Batch Submission
// ---------------------------------------------------------------------------
function pushDisplayNumbersToWalkthrough() {
  const wkMap = {};
  for (const entry of unifiedAnnotations) {
    if (entry.source === 'walkthrough') {
      wkMap[entry.uid] = entry.displayNum;
    }
  }
  walkthrough.sendAnnotCommand({ action: 'setDisplayNumbers', map: wkMap });
}

function syncDockVisibility() {
  const count = unifiedAnnotations.length;
  const hasModel = viewer.hasModel();
  $('comments-drawer').classList.toggle('hidden', count === 0);
  $('gesture-hint').classList.toggle('hidden', !hasModel || count > 0 || state.measureEnabled);
  walkthrough.sendAnnotCommand({ action: 'setDockOpen', open: count > 0 || state.measureEnabled });
  $('dock-count').textContent = `3D Annotations (${count})`;
  updateSubmitButton();
}

function updateSubmitButton() {
  const count = unifiedAnnotations.length;
  const btn = $('btn-submit-comments');
  btn.disabled = state.submitting || count === 0;
  if (state.submitting) {
    btn.textContent = 'Sending…';
  } else {
    btn.textContent = count > 0 ? `Send (${count})` : 'Send to Agent';
  }
}

async function focusUnifiedEntry(entry) {
  if (!entry) return;
  if (entry.source === 'walkthrough') {
    annotator.setSelectedUid('');
    if (!isWalkthroughActive()) {
      setActiveTab('walkthrough', { userInitiated: true });
    }
    walkthrough.sendAnnotCommand({ action: 'focus', uid: entry.uid });
  } else {
    walkthrough.sendAnnotCommand({ action: 'select', uid: '' });
    if (isWalkthroughActive()) {
      setActiveTab('objects', { userInitiated: true });
    }
    const objItem = entry.item;
    if (annotator.modelContext.key !== objItem.modelKey) {
      const serverFile = state.files.find((f) => f.path === objItem.filePath);
      if (serverFile) {
        await loadFromServer(serverFile, false);
      } else if (stlBufferCache.has(objItem.modelKey)) {
        viewer.loadBuffer(stlBufferCache.get(objItem.modelKey), {
          preserveCamera: false,
          modelKey: objItem.modelKey,
        });
        annotator.setModelContext({
          key: objItem.modelKey,
          filePath: objItem.filePath,
          fileName: objItem.fileName,
          partLabel: objItem.partLabel,
        });
        state.currentPath = objItem.filePath;
        state.currentName = objItem.fileName;
        updateHudForTab();
      }
    }
    annotator.focusByUid(entry.uid);
  }
}

function removeUnifiedEntryByUid(uid) {
  const idx = unifiedAnnotations.findIndex((e) => e.uid === uid);
  if (idx < 0) return;
  const [removed] = unifiedAnnotations.splice(idx, 1);
  if (removed.source === 'walkthrough') {
    walkthrough.sendAnnotCommand({ action: 'remove', uid });
  } else {
    annotator.removeByUid(uid);
  }
  syncUnifiedAnnotations();
}

function undoLastAnnotation() {
  if (!unifiedAnnotations.length) return;
  const last = unifiedAnnotations[unifiedAnnotations.length - 1];
  removeUnifiedEntryByUid(last.uid);
}

function clearAllAnnotations() {
  unifiedAnnotations.length = 0;
  annotator.clear();
  walkthrough.sendAnnotCommand({ action: 'clear' });
  syncUnifiedAnnotations();
}

function syncUnifiedAnnotations({ focusUid = '' } = {}) {
  // Recompute sequential global numbers #1..#N across all parts & tabs
  unifiedAnnotations.forEach((entry, idx) => {
    entry.displayNum = idx + 1;
    entry.item.displayNum = idx + 1;
  });
  annotator.redrawBadges();
  pushDisplayNumbersToWalkthrough();

  const list = $('comments-list');
  list.textContent = '';
  inputByUid.clear();

  const multiFileProject = Boolean(state.projectDir) || state.files.length > 1;

  for (const entry of unifiedAnnotations) {
    const num = entry.displayNum;
    const item = entry.item;
    const isWalk = entry.source === 'walkthrough';

    const row = document.createElement('div');
    row.className = 'comment-row';

    let tagLabel;
    let placeholderCtx;
    if (isWalk) {
      tagLabel = `Walkthrough · Step ${item.stepIdx}`;
      placeholderCtx = `Walkthrough · ${item.partLabel || 'Assembly'}`;
    } else {
      const viewLbl = item.bookmark.viewInfo.viewLabel;
      tagLabel = multiFileProject && item.partLabel
        ? `${item.partLabel} · ${viewLbl}`
        : viewLbl;
      placeholderCtx = item.partLabel || (item.kind === 'pin' ? 'pin' : '3D stroke');
    }

    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'comment-badge';
    badge.style.background = item.color;
    badge.title = `Jump to #${num} (${tagLabel})`;
    badge.textContent = String(num);
    badge.addEventListener('click', async () => {
      await focusUnifiedEntry(entry);
      input.focus();
    });

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'comment-input';
    input.placeholder = `Comment on #${num} (${placeholderCtx})…`;
    input.value = item.comment || '';
    input.addEventListener('focus', () => {
      if (isWalk) {
        annotator.setSelectedUid('');
        walkthrough.sendAnnotCommand({ action: 'select', uid: entry.uid });
      } else {
        walkthrough.sendAnnotCommand({ action: 'select', uid: '' });
        annotator.setSelectedUid(entry.uid);
      }
    });
    input.addEventListener('input', (e) => {
      const val = e.target.value;
      item.comment = val;
      if (isWalk) {
        walkthrough.sendAnnotCommand({ action: 'setComment', uid: entry.uid, comment: val });
      }
      updateSubmitButton();
    });
    input.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        submitAnnotations();
      }
    });
    inputByUid.set(entry.uid, input);

    const viewTag = document.createElement('span');
    viewTag.className = 'comment-view-tag';
    viewTag.title = `Jump to ${tagLabel}`;
    viewTag.textContent = tagLabel;
    viewTag.addEventListener('click', async () => {
      await focusUnifiedEntry(entry);
      input.focus();
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'comment-del';
    del.title = `Remove #${num}`;
    del.textContent = '×';
    del.addEventListener('click', () => removeUnifiedEntryByUid(entry.uid));

    row.append(badge, input, viewTag, del);
    list.appendChild(row);

    if (entry.uid === focusUid) {
      requestAnimationFrame(() => {
        input.focus();
        input.scrollIntoView({ block: 'nearest' });
      });
    }
  }

  syncDockVisibility();
}

function buildUnifiedAgentPrompt(snapshots, imagePaths) {
  const note = $('general-note').value.trim();
  const targetHeader = state.projectDir
    ? `3D printing project \`${state.projectDir}\``
    : `STL model \`${state.currentPath || state.currentName || 'current model'}\``;

  const lines = [
    `Please update the ${targetHeader} based on my 3D spatial annotations (#1–#${unifiedAnnotations.length}):`,
  ];

  const uidToViewNum = new Map();
  lines.push('', 'Annotated view snapshots (inspect all with `read_file`):');
  snapshots.forEach((snap, vIdx) => {
    const viewNum = vIdx + 1;
    for (const uid of snap.itemUids || []) {
      uidToViewNum.set(uid, viewNum);
    }
    const shown = (snap.displayNums || []).map((n) => `#${n}`).join(', ');
    const imgPath = imagePaths[vIdx] || imagePaths[0];
    lines.push(`- **View ${viewNum} (${snap.viewLabel}${shown ? `, shows ${shown}` : ''})**: \`${imgPath}\``);
  });

  lines.push('', 'Annotations:');
  for (const entry of unifiedAnnotations) {
    const n = entry.displayNum;
    const item = entry.item;
    const viewNum = uidToViewNum.get(entry.uid) || 1;
    let loc;

    if (entry.source === 'walkthrough') {
      const targetDesc = item.isPart && item.partFile
        ? `Part \`${item.partFile}\` (${item.partLabel})`
        : `Object \`${item.partLabel || item.partId}\``;
      loc = `View ${viewNum} | Walkthrough Step ${item.stepIdx} (t=${item.stepT}, "${item.stepTitle}") | ${targetDesc}`;
      if (item.isPart && item.rawPoint) {
        const p = item.rawPoint;
        loc += ` | Part STL (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) mm`;
        if (item.rawBounds) {
          const b = item.rawBounds;
          loc += `, span X[${b.min.x.toFixed(1)}..${b.max.x.toFixed(1)}] Y[${b.min.y.toFixed(1)}..${b.max.y.toFixed(1)}] Z[${b.min.z.toFixed(1)}..${b.max.z.toFixed(1)}]`;
        }
      } else if (item.worldPoint) {
        const w = item.worldPoint;
        loc += ` | Assembly (${w.x}, ${w.y}, ${w.z}) mm`;
      }
    } else {
      const partRef = item.filePath || item.fileName || 'STL';
      loc = `View ${viewNum} | Objects \`${partRef}\``;
      if (item.dimensions) {
        const d = item.dimensions;
        loc += ` (${d.x.toFixed(1)}×${d.y.toFixed(1)}×${d.z.toFixed(1)} mm)`;
      }
      const p = item.rawPoint;
      loc += ` | STL (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) mm`;
      if (item.rawBounds) {
        const b = item.rawBounds;
        loc += `, span X[${b.min.x.toFixed(1)}..${b.max.x.toFixed(1)}] Y[${b.min.y.toFixed(1)}..${b.max.y.toFixed(1)}] Z[${b.min.z.toFixed(1)}..${b.max.z.toFixed(1)}]`;
      }
      if (item.rawNormal) {
        const nr = item.rawNormal;
        loc += `, normal (${nr.x.toFixed(2)}, ${nr.y.toFixed(2)}, ${nr.z.toFixed(2)})`;
      }
    }

    const text = (item.comment || '').trim() || '(see marked region in screenshot)';
    lines.push(`${n}. **[#${n} — ${loc}]**: ${text}`);
  }

  if (note) {
    lines.push('', `Overall note: ${note}`);
  }

  if (state.projectDir) {
    lines.push('', `After updating the CAD source and/or assembly kinematics, re-export affected STLs under \`${state.projectDir}/stl/\` and update \`${state.projectDir}/project.html\` if assembly geometry or motion changed. Both viewer tabs will auto-reload.`);
  } else if (state.currentPath) {
    lines.push('', `After updating the CAD source and re-exporting \`${state.currentPath}\`, the viewer will auto-reload.`);
  }

  return lines.join('\n');
}

async function captureAllUnifiedSnapshots() {
  const allSnapshots = [];

  // 1. Capture clustered snapshots for every STL part that has Objects-tab annotations
  const objectEntries = unifiedAnnotations.filter((e) => e.source === 'objects');
  if (objectEntries.length > 0) {
    viewer.resize();
    annotator.resize();

    const savedModelCtx = { ...annotator.modelContext };
    const savedBookmark = viewer.hasModel() ? viewer.getCameraBookmark() : null;
    const savedBuffer = stlBufferCache.get(savedModelCtx.key) || null;

    const modelKeysInOrder = [];
    const seenKeys = new Set();
    for (const e of objectEntries) {
      if (!seenKeys.has(e.item.modelKey)) {
        seenKeys.add(e.item.modelKey);
        modelKeysInOrder.push(e.item.modelKey);
      }
    }

    let switchedModel = false;
    for (const mKey of modelKeysInOrder) {
      const sampleItem = objectEntries.find((e) => e.item.modelKey === mKey).item;
      if (annotator.modelContext.key !== mKey) {
        let buf = stlBufferCache.get(mKey);
        if (!buf && sampleItem.filePath) {
          buf = await fetchStlBuffer(sampleItem.filePath, Date.now());
          stlBufferCache.set(mKey, buf);
        }
        if (buf) {
          viewer.loadBuffer(buf, { preserveCamera: false, modelKey: mKey });
          annotator.setModelContext({
            key: mKey,
            filePath: sampleItem.filePath,
            fileName: sampleItem.fileName,
            partLabel: sampleItem.partLabel,
          });
          switchedModel = true;
        }
      }
      const partSnaps = annotator.captureSnapshotsForActiveModel();
      allSnapshots.push(...partSnaps);
    }

    // Restore user's live Objects STL & camera angle seamlessly
    if (switchedModel && savedBuffer) {
      viewer.loadBuffer(savedBuffer, { preserveCamera: false, modelKey: savedModelCtx.key });
      annotator.setModelContext(savedModelCtx);
      if (savedBookmark) viewer.setCameraBookmarkImmediate(savedBookmark);
      annotator.redrawBadges();
    }
  }

  // 2. Capture clustered snapshots for Walkthrough-tab annotations (multi-step + multi-angle)
  const wkEntries = unifiedAnnotations.filter((e) => e.source === 'walkthrough');
  if (wkEntries.length > 0) {
    pushDisplayNumbersToWalkthrough();
    const wkCaptured = await walkthrough.captureSnapshots();
    allSnapshots.push(...(wkCaptured.snapshots || []));
  }

  return allSnapshots;
}

async function submitAnnotations() {
  if (state.submitting || !unifiedAnnotations.length) return;

  state.submitting = true;
  updateSubmitButton();

  try {
    const snapshots = await captureAllUnifiedSnapshots();
    const sentCount = unifiedAnnotations.length;
    const viewCount = snapshots.length;

    const saved = await saveAnnotationSnapshots({
      images: snapshots.map((s) => ({
        imageDataUrl: s.imageDataUrl,
        viewLabel: s.viewLabel,
      })),
      stlPath: state.projectDir || state.currentPath || state.currentName || 'project',
      conversationId: currentConversationId(),
    });

    const prompt = buildUnifiedAgentPrompt(snapshots, saved.imagePaths || [saved.imagePath]);

    try {
      await sendMessageToAgent(prompt);
      $('general-note').value = '';
      clearAllAnnotations();
      showToast(`Sent ${sentCount} note${sentCount > 1 ? 's' : ''} (${viewCount} view${viewCount > 1 ? 's' : ''}) to Antigravity`);
    } catch (sendErr) {
      try {
        await navigator.clipboard.writeText(prompt);
        showToast('Copied feedback to clipboard (paste in chat)');
      } catch {
        showToast(`Send failed: ${sendErr.message}`);
      }
    }
  } catch (err) {
    showToast(`Failed to capture snapshots: ${err.message}`);
  } finally {
    state.submitting = false;
    updateSubmitButton();
  }
}

// ---------------------------------------------------------------------------
// Objects Tab: Part Loading (preserves all annotations across STL switches!)
// ---------------------------------------------------------------------------
async function loadFromServer(fileEntry, preserveCamera = false) {
  try {
    const modelKey = fileEntry.path;
    let buf = !preserveCamera ? stlBufferCache.get(modelKey) : null;
    if (!buf) {
      buf = await fetchStlBuffer(fileEntry.path, fileEntry.mtimeMs);
      stlBufferCache.set(modelKey, buf);
    }

    viewer.loadBuffer(buf, { preserveCamera, modelKey });
    if (preserveCamera) measurer.notifyMeshReloaded(modelKey);
    else measurer.setModelKey(modelKey);
    annotator.setModelContext({
      key: modelKey,
      filePath: fileEntry.path,
      fileName: fileEntry.name,
      partLabel: formatPartLabel(fileEntry.name),
    });

    state.localMode = false;
    state.currentPath = fileEntry.path;
    state.currentName = fileEntry.name;
    state.currentMtime = fileEntry.mtimeMs || 0;
    updateHudForTab();
    if (preserveCamera) showToast(`Reloaded ${fileEntry.name}`);
  } catch (err) {
    showToast(`Failed to load STL: ${err.message}`);
  }
}

async function loadLocalFile(file) {
  try {
    const buf = await file.arrayBuffer();
    const modelKey = `local:${file.name}`;
    stlBufferCache.set(modelKey, buf);

    viewer.loadBuffer(buf, { preserveCamera: false, modelKey });
    measurer.notifyMeshReloaded(modelKey);
    measurer.setModelKey(modelKey);
    annotator.setModelContext({
      key: modelKey,
      filePath: '',
      fileName: file.name,
      partLabel: formatPartLabel(file.name),
    });

    state.localMode = true;
    state.currentPath = '';
    state.currentName = file.name;
    state.currentMtime = 0;
    state.tab = 'objects';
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
    const prevMtimeByPath = new Map(prevFiles.map((f) => [f.path, f.mtimeMs]));

    state.projectDir = data.projectDir || '';
    state.projectName = data.projectName || '';
    state.hasWalkthrough = Boolean(data.hasWalkthrough);
    state.walkthroughMtime = data.walkthroughMtime || 0;
    state.files = data.files || [];

    // Invalidate buffer cache for any STL whose mtime changed on disk
    for (const f of state.files) {
      const oldMtime = prevMtimeByPath.get(f.path);
      if (oldMtime !== undefined && oldMtime !== f.mtimeMs) {
        stlBufferCache.delete(f.path);
      }
    }

    if (state.firstPoll) {
      state.firstPoll = false;
      if (!state.tabExplicitlyChosen && requestedProject && !requestedFile && state.hasWalkthrough) {
        state.tab = 'walkthrough';
      }
      if (state.files.length > 0) {
        const target = (requestedFile && state.files.find((f) => f.path === requestedFile)) || state.files[0];
        if (target) await loadFromServer(target, false);
      }
      if (state.hasWalkthrough && state.projectDir) {
        const sig = `${state.walkthroughMtime}:${state.files.map((f) => f.mtimeMs).join(',')}`;
        await walkthrough.load(state.projectDir, sig);
      }
      updateHudForTab();
      return;
    }

    updateHudForTab();

    // Pause destructive reloads while user has unsent annotations queued up
    if (unifiedAnnotations.length > 0) return;

    if (state.hasWalkthrough && state.projectDir) {
      const sig = `${state.walkthroughMtime}:${state.files.map((f) => f.mtimeMs).join(',')}`;
      await walkthrough.load(state.projectDir, sig);
    }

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

$('btn-measure').addEventListener('click', () => setMeasureEnabled(!state.measureEnabled));
$('btn-measure-close').addEventListener('click', () => setMeasureEnabled(false));
$('btn-measure-clear').addEventListener('click', () => clearActiveMeasurements());

document.querySelectorAll('[data-measure-tool]').forEach((btn) => {
  btn.addEventListener('click', () => setMeasureTool(btn.dataset.measureTool));
});

$('btn-config-menu').addEventListener('click', () => setConfigMenuOpen(!state.menuOpen));

$('btn-undo').addEventListener('click', () => undoLastAnnotation());
$('btn-clear-marks').addEventListener('click', () => clearAllAnnotations());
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
    state.drawColor = btn.dataset.drawColor;
    annotator.setColor(state.drawColor);
    walkthrough.sendAnnotCommand({ action: 'setColor', color: state.drawColor });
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

$('btn-edges').addEventListener('click', (e) => {
  const active = !e.currentTarget.classList.contains('active');
  e.currentTarget.classList.toggle('active', active);
  e.currentTarget.setAttribute('aria-checked', String(active));
  viewer.setEdgesVisible(active);
});

$('btn-bbox').addEventListener('click', (e) => {
  const active = !e.currentTarget.classList.contains('active');
  e.currentTarget.classList.toggle('active', active);
  e.currentTarget.setAttribute('aria-checked', String(active));
  viewer.setBoundingBoxVisible(active);
  measurer.redraw();
});

$('btn-mesh-check').addEventListener('click', (e) => {
  const active = !e.currentTarget.classList.contains('active');
  e.currentTarget.classList.toggle('active', active);
  e.currentTarget.setAttribute('aria-checked', String(active));
  viewer.setDefectsVisible(active);
  if (active && viewer.hasModel()) {
    const def = viewer.lastMetrics?.defects || { openEdges: 0, nonManifoldEdges: 0, total: 0 };
    if (def.total === 0) {
      showToast('Mesh Check: 100% watertight 2-manifold (0 defect edges)');
    } else {
      showToast(`Mesh Check: ${def.openEdges} open, ${def.nonManifoldEdges} non-manifold edge(s)`);
    }
  }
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
