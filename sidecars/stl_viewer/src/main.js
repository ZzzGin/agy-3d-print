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
  clearWalkthroughSdkCache,
  currentConversationId,
  fetchProject3mfBuffer,
  fetchProjectState,
  fetchStlBuffer,
  fetchUserPreferences,
  getCachedPreferencesSync,
  openProject3mfInSlicer,
  requestedFile,
  requestedProject,
  requestedTab,
  saveAnnotationSnapshots,
  saveUserPreferences,
  sendMessageToAgent,
} from './api.js';
import { SpatialAnnotator } from './annotator.js';
import { AxisGizmo } from './axis_gizmo.js';
import { SpatialMeasurer } from './measurer.js';
import { computeFilamentEstimate, PlateStage } from './plate_viewer.js';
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
  tab: requestedTab === 'walkthrough' ? 'walkthrough' : (requestedTab === 'plate' ? 'plate' : 'objects'),
  tabExplicitlyChosen: Boolean(requestedTab),
  projectDir: '',
  projectName: '',
  hasWalkthrough: false,
  walkthroughMtime: 0,
  walkthroughAutoCam: true,
  walkthroughXray: false,
  has3mf: false,
  plate3mfMtime: 0,
  loaded3mfSig: '',
  plateBuffer: null,
  plateManifest: null,
  plateSetupOpen: false,
  plateGenerating: false,
  plateSetupInfill: 20,
  platePreviewInfill: null, // null = use manifest's per-part infill
  partSetupPrefs: new Map(), // fileName -> { qty, material }
  hasSavedPrinterPref: false,
  customPrinters: [],
  preferredPrinter: { name: 'Bambu Lab P1S', bedW: 256, bedD: 256, bedH: 256 },
  preferredMaterial: 'PETG',
  preferredInfill: 20,
  preferredAutoCam: true,
  wkNeedsInitialAutoCamSync: true,
  drawColor: '#ff5722',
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

function isFileCots(fileEntryOrName) {
  if (fileEntryOrName && typeof fileEntryOrName === 'object') {
    if (fileEntryOrName.isCots || fileEntryOrName.printable === false) return true;
    return /^cots[_-]/i.test(String(fileEntryOrName.name || ''));
  }
  return /^cots[_-]/i.test(String(fileEntryOrName || ''));
}

function formatPartLabel(filename) {
  const raw = String(filename || '')
    .replace(/\.stl$/i, '')
    .replace(/^cots[_-]+(?:\d+[_-]+)?/i, '')
    .replace(/^\d+[\s._-]*/, '');
  const words = raw.split(/[_\s-]+/).filter(Boolean);
  if (!words.length) return String(filename || 'Part');
  return words
    .map((w) => (w.length <= 2 && /^[a-z0-9]+$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

const walkthrough = new WalkthroughHost($('walkthrough-frame'), {
  onStateChange: ({ autoCam, xray }) => {
    if (state.wkNeedsInitialAutoCamSync) {
      state.wkNeedsInitialAutoCamSync = false;
      if (state.preferredAutoCam !== autoCam) {
        walkthrough.sendConfig({ autoCam: state.preferredAutoCam });
        return;
      }
    }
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
    state.wkNeedsInitialAutoCamSync = true;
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
    plateStage.setSelectedUid('');
    const inp = inputByUid.get(uid);
    if (inp) {
      inp.focus();
      inp.scrollIntoView({ block: 'nearest' });
    }
  },
});

const plateStage = new PlateStage($('plate-viewport'), $('plate-annotate-canvas'), {
  isMeasureActive: () => false,
  onAnnotationAdded: (pltItem) => {
    unifiedAnnotations.push({
      uid: pltItem.uid,
      source: 'plate',
      item: pltItem,
      displayNum: unifiedAnnotations.length + 1,
    });
    syncUnifiedAnnotations({ focusUid: pltItem.uid });
  },
  onAnnotationSelect: (uid) => {
    annotator.setSelectedUid('');
    walkthrough.sendAnnotCommand({ action: 'select', uid: '' });
    const inp = inputByUid.get(uid);
    if (inp) {
      inp.focus();
      inp.scrollIntoView({ block: 'nearest' });
    }
  },
  onItemHighlight: (instId) => {
    document.querySelectorAll('[data-plate-inst]').forEach((row) => {
      row.classList.toggle('active', row.dataset.plateInst === instId);
    });
  },
});
new AxisGizmo($('plate-axis-gizmo'), plateStage);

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
    plateStage.setTheme(lum < 0.5);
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
// Tab Switching, Right Vertical Parts Panel & 3MF Print Plate UI
// ---------------------------------------------------------------------------
function activeTabKind() {
  const showTabs = Boolean(state.projectDir || state.hasWalkthrough || state.has3mf || state.plateManifest);
  if (!showTabs) return 'objects';
  if (state.tab === 'walkthrough') return 'walkthrough';
  if (state.tab === 'plate') return 'plate';
  return 'objects';
}

function isWalkthroughActive() {
  return activeTabKind() === 'walkthrough';
}

function isPlateActive() {
  return activeTabKind() === 'plate';
}

const BUILTIN_PRINTER_PRESETS = [
  { name: 'Bambu Lab P1S', label: 'Bambu P1S / X1C' },
  { name: 'Bambu Lab A1', label: 'Bambu A1' },
  { name: 'Bambu Lab A1 mini', label: 'A1 mini' },
  { name: 'Bambu Lab H2D', label: 'Bambu H2D' },
  { name: 'Prusa MK4S', label: 'Prusa MK4S' },
  { name: 'Prusa CORE One', label: 'Prusa CORE One' },
  { name: 'Creality K1 Max', label: 'Creality K1 Max' },
  { name: 'Voron 2.4 350', label: 'Voron 2.4' },
];

function isBuiltinPrinter(spec) {
  if (!spec?.name) return false;
  const n = spec.name.trim().toLowerCase();
  return BUILTIN_PRINTER_PRESETS.some((b) => b.name.toLowerCase() === n);
}

function formatPrinterChipLabel(p) {
  return p.label || p.name;
}

function currentInputPrinterSpec() {
  return {
    name: ($('inp-printer-name')?.value || '').trim() || 'Bambu Lab P1S',
  };
}

function printerMatchesInput(p, cur) {
  return p.name.trim().toLowerCase() === cur.name.trim().toLowerCase();
}

function selectPrinterSpec(p, { persist = true } = {}) {
  if (!p?.name) return;
  const nameInput = $('inp-printer-name');
  if (nameInput) nameInput.value = p.name;
  renderPrinterPresets();
  if (persist) scheduleSaveSetupPrefs();
}

function renderPrinterPresets() {
  const wrapEl = $('printer-presets');
  if (!wrapEl) return;
  const cur = currentInputPrinterSpec();
  wrapEl.textContent = '';

  state.customPrinters.forEach((cp, idx) => {
    const pill = document.createElement('span');
    pill.className = 'custom-chip-pill' + (printerMatchesInput(cp, cur) ? ' active' : '');

    const selBtn = document.createElement('button');
    selBtn.type = 'button';
    selBtn.className = 'custom-chip-select';
    selBtn.title = `Saved printer: ${cp.name}`;
    selBtn.textContent = formatPrinterChipLabel(cp);
    selBtn.addEventListener('click', () => selectPrinterSpec(cp, { persist: true }));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'custom-chip-del';
    delBtn.title = `Remove saved printer "${cp.name}"`;
    delBtn.setAttribute('aria-label', `Remove ${cp.name}`);
    delBtn.textContent = '×';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.customPrinters.splice(idx, 1);
      renderPrinterPresets();
      saveUserPreferences({ customPrinters: state.customPrinters });
    });

    pill.append(selBtn, delBtn);
    wrapEl.appendChild(pill);
  });

  for (const bp of BUILTIN_PRINTER_PRESETS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'preset-chip' + (printerMatchesInput(bp, cur) ? ' active' : '');
    chip.textContent = bp.label;
    chip.addEventListener('click', () => selectPrinterSpec(bp, { persist: true }));
    wrapEl.appendChild(chip);
  }
}

function rememberCustomPrinter(spec) {
  if (!spec?.name) return false;
  const clean = { name: spec.name.trim() };
  if (!clean.name || isBuiltinPrinter(clean)) return false;
  const key = clean.name.toLowerCase();
  const filtered = state.customPrinters
    .filter((x) => x?.name)
    .map((x) => ({ name: x.name.trim() }))
    .filter((x) => x.name.toLowerCase() !== key);
  const changed =
    filtered.length === state.customPrinters.length ||
    (state.customPrinters[0]?.name || '').trim().toLowerCase() !== key;
  state.customPrinters = [clean, ...filtered].slice(0, 8);
  return changed;
}

function syncMaterialUi(material) {
  if (!material) return;
  const matInput = $('inp-plate-material');
  if (matInput) matInput.value = material;
  const upper = material.trim().toUpperCase();
  document.querySelectorAll('#material-presets [data-mat]').forEach((c) => {
    c.classList.toggle('active', c.dataset.mat === upper);
  });
}

function restoreSetupInputsFromPrefs() {
  selectPrinterSpec(state.preferredPrinter, { persist: false });
  syncMaterialUi(state.preferredMaterial);
}

let setupPrefsSaveTimer = null;
function scheduleSaveSetupPrefs() {
  clearTimeout(setupPrefsSaveTimer);
  setupPrefsSaveTimer = setTimeout(() => {
    const pr = currentInputPrinterSpec();
    const mat = ($('inp-plate-material')?.value || '').trim() || 'PETG';
    state.hasSavedPrinterPref = true;
    state.preferredPrinter = pr;
    state.preferredMaterial = mat;
    saveUserPreferences({ printer: pr, material: mat });
  }, 320);
}

function applyPreferencesToUi(prefs, { overwriteSetupInputs = true } = {}) {
  if (!prefs || typeof prefs !== 'object') return;

  if (Array.isArray(prefs.customPrinters)) {
    state.customPrinters = prefs.customPrinters
      .filter((p) => p && typeof p.name === 'string' && p.name.trim())
      .map((p) => ({ name: p.name.trim() }))
      .filter((p) => !isBuiltinPrinter(p));
  }
  if (prefs.printer?.name) {
    state.hasSavedPrinterPref = true;
    state.preferredPrinter = { name: prefs.printer.name.trim() };
  }
  if (typeof prefs.material === 'string' && prefs.material.trim()) {
    state.preferredMaterial = prefs.material.trim();
  }

  if (overwriteSetupInputs) {
    restoreSetupInputsFromPrefs();
  } else {
    renderPrinterPresets();
  }

  const v = prefs.viewer;
  if (v && typeof v === 'object') {
    if (v.plateSize !== undefined && [0, 180, 256, 350].includes(Number(v.plateSize))) {
      viewer.setPlateSize(v.plateSize);
      document.querySelectorAll('[data-plate]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.plate) === Number(v.plateSize));
      });
    }
    if (typeof v.showEdges === 'boolean') {
      viewer.setEdgesVisible(v.showEdges);
      $('btn-edges').classList.toggle('active', v.showEdges);
      $('btn-edges').setAttribute('aria-checked', String(v.showEdges));
    }
    if (typeof v.showBbox === 'boolean') {
      viewer.setBoundingBoxVisible(v.showBbox);
      $('btn-bbox').classList.toggle('active', v.showBbox);
      $('btn-bbox').setAttribute('aria-checked', String(v.showBbox));
      measurer.redraw();
    }
    if (typeof v.shadeMode === 'string' && ['solid', 'wireframe', 'xray'].includes(v.shadeMode)) {
      viewer.setShadeMode(v.shadeMode);
      document.querySelectorAll('[data-shade]').forEach((b) => {
        b.classList.toggle('active', b.dataset.shade === v.shadeMode);
      });
    }
    if (typeof v.drawColor === 'string' && /^#[0-9a-f]{6}$/i.test(v.drawColor)) {
      const migratedColor = v.drawColor.toLowerCase() === '#ef4444' ? '#ff5722' : v.drawColor;
      state.drawColor = migratedColor;
      annotator.setColor(migratedColor);
      plateStage.setColor(migratedColor);
      walkthrough.sendAnnotCommand({ action: 'setColor', color: migratedColor });
      document.querySelectorAll('[data-draw-color]').forEach((b) => {
        b.classList.toggle('active', b.dataset.drawColor.toLowerCase() === migratedColor.toLowerCase());
      });
    }
    if (typeof v.partsCollapsed === 'boolean') {
      $('objects-parts-panel').classList.toggle('collapsed', v.partsCollapsed);
      $('btn-toggle-parts').setAttribute('aria-expanded', String(!v.partsCollapsed));
    }
    if (typeof v.plateItemsCollapsed === 'boolean') {
      $('plate-items-panel').classList.toggle('collapsed', v.plateItemsCollapsed);
      $('btn-toggle-plate-items').setAttribute('aria-expanded', String(!v.plateItemsCollapsed));
    }
    if (typeof v.slicerGuideCollapsed === 'boolean') {
      $('plate-slicer-guide')?.classList.toggle('collapsed', v.slicerGuideCollapsed);
      $('btn-toggle-slicer-guide')?.setAttribute('aria-expanded', String(!v.slicerGuideCollapsed));
    }
    if (typeof v.walkthroughAutoCam === 'boolean') {
      state.preferredAutoCam = v.walkthroughAutoCam;
    }
  }
}

function getSlicerChecklistStorageKey(mf) {
  const proj = state.projectDir || state.projectName || 'local';
  const pr = mf?.printer?.name || 'printer';
  const mat = mf?.defaults?.material || 'mat';
  return `ag_slicer_chk:${proj}:${pr}:${mat}`;
}

function loadSlicerCheckedSet(mf) {
  try {
    const raw = localStorage.getItem(getSlicerChecklistStorageKey(mf));
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.map(String));
    }
  } catch {}
  return new Set();
}

function saveSlicerCheckedSet(mf, checkedSet) {
  try {
    localStorage.setItem(getSlicerChecklistStorageKey(mf), JSON.stringify([...checkedSet]));
  } catch {}
}

function buildFallbackSlicerSetup(mf) {
  const d = mf?.defaults || {};
  const mat = d.material || 'PLA';
  const walls = d.wallLoops ?? 3;
  const infill = d.infillPct ?? 20;
  const pattern = d.infillPattern || 'gyroid';
  const lh = Number(d.layerHeightMm || 0.2).toFixed(2);
  const isHighTemp = /abs|asa|pc|pa/i.test(mat);
  const rows = [
    {
      id: 'fb_layer',
      location: 'Quality → Layer height',
      setting: 'Layer height / Initial',
      value: `${lh} / ${lh} mm`,
      reason: 'Aligns horizontal mating steps and internal bridges to exact layer multiples.',
    },
    {
      id: 'fb_xy',
      location: 'Quality → Precision',
      setting: 'X-Y hole / contour comp.',
      value: '0.0 / 0.0 mm',
      reason: 'Avoid double-expanding CAD-calibrated bores and fastener sockets.',
    },
    {
      id: 'fb_avoid',
      location: 'Quality → Walls & surfaces',
      setting: 'Avoid crossing walls',
      value: 'Enabled (200)',
      reason: 'Prevents nozzle travel from dragging ooze across internal slots and bores.',
    },
    {
      id: 'fb_shells',
      location: 'Strength → Walls / Infill',
      setting: 'Walls & Sparse infill',
      value: `${walls} walls · ${infill}% ${pattern}`,
      reason: 'Structural shell stiffness with low directional shrinkage stress.',
    },
    {
      id: 'fb_fl',
      location: 'Speed → Initial layer',
      setting: 'First layer speed',
      value: '30 mm/s',
      reason: 'Maximizes PEI first-layer wet-out to prevent corner peel.',
    },
    {
      id: 'fb_ovh',
      location: 'Speed → Overhang speed',
      setting: 'Slow down for overhangs',
      value: 'Unchecked (OFF)',
      reason: 'Keeps outer-wall speed uniform to prevent gloss/matte horizontal banding.',
    },
  ];
  if (isHighTemp) {
    rows.push({
      id: 'fb_ears',
      location: 'Others → Bed adhesion',
      setting: 'Brim / Mouse ears',
      value: 'Brim Ears · 0.0 mm gap',
      reason: `Anchors ${mat} outer corners without wrapping precision edges in full brim.`,
    });
  }

  const filRows = [];
  if (d.nozzleTemp || d.bedTemp) {
    filRows.push({
      id: 'fb_temp',
      location: 'Filament → Temperatures',
      setting: 'Nozzle / Bed temp',
      value: `${d.nozzleTemp || 220}°C / ${d.bedTemp || 60}°C`,
      reason: isHighTemp ? 'Pre-soak enclosed chamber ~10 min before starting.' : `Target thermal profile for ${mat}.`,
    });
  }
  if (isHighTemp) {
    filRows.push({
      id: 'fb_aux',
      location: 'Filament → Cooling',
      setting: 'Aux part cooling fan',
      value: '0% (OFF)',
      reason: 'Prevents uneven side draft warping and layer splitting.',
    });
  }
  filRows.push(
    {
      id: 'fb_cool',
      location: 'Filament → Cooling',
      setting: 'Slow down for layer cooling',
      value: 'Unchecked (OFF)',
      reason: 'Locks constant outer-wall flow and uniform surface sheen.',
    },
    {
      id: 'fb_zhop',
      location: 'Printer → Extruder',
      setting: 'Z hop when retracted',
      value: '0 mm',
      reason: 'Eliminates circular Z-hop dwell wisps on rigid parts.',
    },
  );

  return {
    title: 'Slicer Settings & Checklist',
    sections: [
      { id: 'process', title: 'Global Process', rows },
      { id: 'filament', title: 'Filament & Printer', rows: filRows },
    ],
    previewChecks: [
      { id: 'chk_speed', label: 'Speed view: verify uniform outer-wall speed with no horizontal slowdown bands.' },
      { id: 'chk_l1', label: 'Layer 1 path: verify circular bases start outside-in (nudge Initial layer width ±0.04 mm if center-out).' },
      { id: 'chk_dots', label: 'Top surfaces: nudge Top surface line width ±0.02 mm if isolated single-dot extrusions appear.' },
    ],
  };
}

function createCheckmarkBoxEl() {
  const box = document.createElement('span');
  box.className = 'slicer-chk-box';
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  return box;
}

function renderPlateSlicerGuide(mf) {
  const guideWrap = $('plate-slicer-guide');
  const bodyEl = $('plate-slicer-guide-body');
  const titleEl = $('slicer-guide-title');
  const progEl = $('slicer-guide-progress');
  const resetBtn = $('btn-reset-slicer-checks');
  if (!guideWrap || !bodyEl) return;

  const setup = (mf?.slicerSetup && Array.isArray(mf.slicerSetup.sections) && mf.slicerSetup.sections.length > 0)
    ? mf.slicerSetup
    : buildFallbackSlicerSetup(mf);

  if (titleEl) {
    titleEl.textContent = setup.title || 'Slicer Settings & Checklist';
  }

  const checkedSet = loadSlicerCheckedSet(mf);
  const allItemIds = [];
  for (const sec of setup.sections || []) {
    for (const r of sec.rows || []) {
      allItemIds.push(`row:${sec.id || sec.title}:${r.id || r.setting}`);
    }
  }
  for (const chk of setup.previewChecks || []) {
    const cid = typeof chk === 'string' ? chk : (chk.id || chk.label);
    allItemIds.push(`chk:${cid}`);
  }

  const updateProgressUi = () => {
    const doneCount = allItemIds.filter((k) => checkedSet.has(k)).length;
    const totalCount = allItemIds.length;
    if (progEl) {
      progEl.textContent = `${doneCount}/${totalCount}`;
      progEl.classList.toggle('done', totalCount > 0 && doneCount === totalCount);
    }
    if (resetBtn) {
      resetBtn.classList.toggle('hidden', doneCount === 0);
    }
  };

  bodyEl.textContent = '';

  const hasCjk = /[\u4e00-\u9fff]/.test(JSON.stringify(setup));
  const valHeaderLabel = hasCjk ? '推荐设定' : 'Setting';
  const checklistHeaderLabel = setup.checklistTitle || (hasCjk ? '切片预览 30 秒终检 Checklist' : 'Preview Final Checklist');

  for (const sec of setup.sections || []) {
    if (!sec.rows?.length) continue;
    const card = document.createElement('div');
    card.className = 'slicer-section-card';

    const table = document.createElement('table');
    table.className = 'slicer-spec-table';

    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    const thParam = document.createElement('th');
    thParam.textContent = sec.title;
    const thVal = document.createElement('th');
    thVal.className = 'col-val';
    thVal.textContent = valHeaderLabel;
    htr.append(thParam, thVal);
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const r of sec.rows) {
      const itemKey = `row:${sec.id || sec.title}:${r.id || r.setting}`;
      const tr = document.createElement('tr');
      tr.className = 'slicer-spec-row' + (checkedSet.has(itemKey) ? ' is-checked' : '');
      tr.tabIndex = 0;
      tr.setAttribute('role', 'checkbox');
      tr.setAttribute('aria-checked', String(checkedSet.has(itemKey)));

      const tdLeft = document.createElement('td');
      const headWrap = document.createElement('div');
      headWrap.className = 'slicer-param-head';
      const chkBox = createCheckmarkBoxEl();
      const stack = document.createElement('div');
      stack.className = 'slicer-param-stack';

      const nameEl = document.createElement('span');
      nameEl.className = 'slicer-param-name';
      nameEl.textContent = r.setting || '';
      stack.appendChild(nameEl);

      if (r.location) {
        const locEl = document.createElement('span');
        locEl.className = 'slicer-param-loc';
        locEl.textContent = r.location;
        stack.appendChild(locEl);
      }
      if (r.reason) {
        const whyEl = document.createElement('span');
        whyEl.className = 'slicer-param-reason';
        whyEl.textContent = r.reason;
        stack.appendChild(whyEl);
      }

      headWrap.append(chkBox, stack);
      tdLeft.appendChild(headWrap);

      const tdVal = document.createElement('td');
      tdVal.className = 'cell-val';
      const valPill = document.createElement('span');
      valPill.className = 'slicer-val-pill';
      valPill.textContent = r.value || '';
      tdVal.appendChild(valPill);

      const toggleRow = () => {
        const next = !checkedSet.has(itemKey);
        if (next) checkedSet.add(itemKey);
        else checkedSet.delete(itemKey);
        tr.classList.toggle('is-checked', next);
        tr.setAttribute('aria-checked', String(next));
        saveSlicerCheckedSet(mf, checkedSet);
        updateProgressUi();
      };
      tr.addEventListener('click', toggleRow);
      tr.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          toggleRow();
        }
      });

      tr.append(tdLeft, tdVal);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    card.appendChild(table);
    bodyEl.appendChild(card);
  }

  if (Array.isArray(setup.previewChecks) && setup.previewChecks.length > 0) {
    const chkCard = document.createElement('div');
    chkCard.className = 'slicer-section-card';

    const hdr = document.createElement('div');
    hdr.className = 'slicer-checklist-header';
    hdr.textContent = checklistHeaderLabel;
    chkCard.appendChild(hdr);

    const list = document.createElement('div');
    list.className = 'slicer-checklist-list';

    for (const rawChk of setup.previewChecks) {
      const label = typeof rawChk === 'string' ? rawChk : (rawChk.label || rawChk.text || '');
      if (!label) continue;
      const cid = typeof rawChk === 'string' ? rawChk : (rawChk.id || label);
      const itemKey = `chk:${cid}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slicer-check-item' + (checkedSet.has(itemKey) ? ' is-checked' : '');
      btn.setAttribute('role', 'checkbox');
      btn.setAttribute('aria-checked', String(checkedSet.has(itemKey)));

      const chkBox = createCheckmarkBoxEl();
      const txt = document.createElement('span');
      txt.className = 'slicer-check-text';
      txt.textContent = label;

      btn.append(chkBox, txt);
      btn.addEventListener('click', () => {
        const next = !checkedSet.has(itemKey);
        if (next) checkedSet.add(itemKey);
        else checkedSet.delete(itemKey);
        btn.classList.toggle('is-checked', next);
        btn.setAttribute('aria-checked', String(next));
        saveSlicerCheckedSet(mf, checkedSet);
        updateProgressUi();
      });
      list.appendChild(btn);
    }

    chkCard.appendChild(list);
    bodyEl.appendChild(chkCard);
  }

  updateProgressUi();
}

function renderPlateViewUi() {
  const hasManifest = Boolean(state.plateManifest && state.plateManifest.plates?.length > 0);
  const showSetup = !hasManifest || state.plateSetupOpen;

  $('plate-setup-overlay').classList.toggle('hidden', !showSetup);
  $('btn-plate-setup-cancel').classList.toggle('hidden', !hasManifest);
  $('plate-summary-card').classList.toggle('hidden', showSetup);
  $('plate-items-panel').classList.toggle('hidden', showSetup);
  $('plate-axis-gizmo').classList.toggle('hidden', showSetup || !plateStage.hasPlate());

  const genBtn = $('btn-generate-3mf');
  genBtn.disabled = state.plateGenerating;
  $('btn-generate-3mf-label').textContent = state.plateGenerating
    ? 'Sent to Antigravity (check chat)…'
    : (hasManifest ? 'Regenerate 3MF Build Plate' : 'Generate 3MF Build Plate');

  if (showSetup) return;

  const mf = state.plateManifest;
  const pr = mf.printer || {};
  const kickerEl = $('plate-kicker');
  if (kickerEl) {
    kickerEl.textContent = 'BUILD PLATE & SLICER GUIDE';
  }
  $('plate-printer-title').textContent = `${pr.name || 'Printer'} · ${pr.bedW || 256} × ${pr.bedD || 256} mm`;

  const plates = mf.plates || [];
  const pIdx = Math.max(0, Math.min(plates.length - 1, plateStage.activePlateIdx));
  const activePlate = plates[pIdx];

  const openLbl = $('btn-open-slicer-label');
  if (openLbl) {
    openLbl.textContent = plates.length > 1 ? `Open Plate ${pIdx + 1} in Slicer` : 'Open in Slicer';
  }
  const dlLbl = $('btn-download-3mf-label');
  if (dlLbl) {
    dlLbl.textContent = plates.length > 1 ? `P${pIdx + 1} .3mf` : '.3mf';
  }

  // Multi-plate switcher
  const switcher = $('plate-switcher');
  switcher.classList.toggle('hidden', plates.length <= 1);
  switcher.textContent = '';
  if (plates.length > 1) {
    plates.forEach((pl, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'plate-switch-btn' + (idx === pIdx ? ' active' : '');
      btn.textContent = pl.name || `Plate ${idx + 1}`;
      btn.addEventListener('click', () => {
        plateStage.setActivePlate(idx, { preserveCamera: false });
        renderPlateViewUi();
      });
      switcher.appendChild(btn);
    });
  }

  // Compute filament stats (supporting live preview infill override!)
  const overrideInfill = state.platePreviewInfill;
  const calcItemEst = (it) => {
    if (overrideInfill !== null && it.meshStats) {
      return computeFilamentEstimate(it.meshStats, {
        density: it.density || 1.24,
        infillPct: overrideInfill,
        wallLoops: it.wallLoops || 3,
      });
    }
    return { grams: it.grams || 0, meters: it.meters || 0 };
  };

  let plateGrams = 0;
  let plateMeters = 0;
  for (const it of activePlate.items || []) {
    const e = calcItemEst(it);
    plateGrams += e.grams;
    plateMeters += e.meters;
  }

  let allGrams = 0;
  let allMeters = 0;
  for (const pl of plates) {
    for (const it of pl.items || []) {
      const e = calcItemEst(it);
      allGrams += e.grams;
      allMeters += e.meters;
    }
  }

  const shownInfill = overrideInfill !== null ? overrideInfill : (mf.defaults?.infillPct ?? 20);
  const infillPattern = mf.defaults?.infillPattern || 'infill';
  $('plate-grams-val').textContent = `${plateGrams.toFixed(1)} g`;
  $('plate-grams-lbl').textContent = plates.length > 1
    ? `${activePlate.name}`
    : `${activePlate.material || mf.defaults?.material || 'Filament'} · ${activePlate.items.length} item${activePlate.items.length === 1 ? '' : 's'}`;
  $('plate-meters-val').textContent = `${plateMeters.toFixed(2)} m`;
  $('plate-profile-lbl').textContent = `Ø1.75 · ${shownInfill}% ${infillPattern} · ${mf.defaults?.wallLoops ?? 3} walls`;

  const allTotalsEl = $('plate-all-totals');
  allTotalsEl.classList.toggle('hidden', plates.length <= 1);
  if (plates.length > 1) {
    allTotalsEl.textContent = `All ${plates.length} plates total: ${allGrams.toFixed(1)} g · ${allMeters.toFixed(2)} m`;
  }

  document.querySelectorAll('[data-preview-infill]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.previewInfill) === Number(shownInfill));
  });

  // Right-side per-object breakdown list
  $('plate-items-count').textContent = String(activePlate.items.length);
  const itemList = $('plate-items-list');
  itemList.textContent = '';

  for (const it of activePlate.items || []) {
    const e = calcItemEst(it);
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'plate-item-row' + (plateStage.highlightedInstanceId === it.instanceId ? ' active' : '');
    row.dataset.plateInst = it.instanceId;

    const sw = document.createElement('span');
    sw.className = 'plate-item-swatch';
    sw.style.background = it.color || '#3b82f6';

    const info = document.createElement('span');
    info.className = 'plate-item-info';
    const nm = document.createElement('span');
    nm.className = 'plate-item-name';
    const copyTag = it.copyCount > 1 ? ` #${it.copyIndex + 1}` : '';
    nm.textContent = `${it.label}${copyTag}`;
    const sub = document.createElement('span');
    sub.className = 'plate-item-sub';
    sub.textContent = `${it.material || 'PLA'} · ${e.meters.toFixed(2)} m`;
    info.append(nm, sub);

    const gramsEl = document.createElement('span');
    gramsEl.className = 'plate-item-grams';
    gramsEl.textContent = `${e.grams.toFixed(1)} g`;

    row.append(sw, info, gramsEl);
    row.addEventListener('click', () => plateStage.highlightInstance(it.instanceId));
    itemList.appendChild(row);
  }

  renderPlateSlicerGuide(mf);
}

async function load3mfFromServer(projectDir, sig, { preserveCamera = false } = {}) {
  if (!projectDir) return;
  if (!preserveCamera && state.loaded3mfSig === sig && state.plateManifest) return;
  try {
    const buf = await fetchProject3mfBuffer(projectDir, sig);
    state.plateBuffer = buf;
    state.loaded3mfSig = sig;
    state.plateManifest = plateStage.load3mfBuffer(buf, { preserveCamera });
    state.platePreviewInfill = null;
    state.plateSetupOpen = false;
    state.plateGenerating = false;

    // Pre-fill setup inputs from loaded manifest for easy reconfiguration
    if (state.plateManifest?.printer) {
      const p = state.plateManifest.printer;
      if (p.name) $('inp-printer-name').value = p.name;
      const addedCustom = rememberCustomPrinter(p);
      if (!state.hasSavedPrinterPref && p.name) {
        state.hasSavedPrinterPref = true;
        state.preferredPrinter = { name: p.name };
        if (state.plateManifest?.defaults?.material) {
          state.preferredMaterial = state.plateManifest.defaults.material;
        }
        saveUserPreferences({
          printer: state.preferredPrinter,
          customPrinters: state.customPrinters,
          material: state.preferredMaterial,
        });
      } else if (addedCustom) {
        saveUserPreferences({ customPrinters: state.customPrinters });
      }
    }
    if (typeof state.plateManifest?.notes === 'string' && $('inp-plate-notes') && !$('inp-plate-notes').value.trim()) {
      $('inp-plate-notes').value = state.plateManifest.notes;
    }
    syncMaterialUi(state.plateManifest?.defaults?.material);
    renderPrinterPresets();
    updateHudForTab();
  } catch (err) {
    state.loaded3mfSig = sig;
    if (state.has3mf && String(err.message || '').includes('404')) {
      showToast('Plugin backend needs reload: toggle 3D Printing Project Viewer off & on in Customizations');
    } else {
      showToast(`Failed to load project.3mf: ${err.message}`);
    }
  }
}

async function requestAgentGenerate3mf() {
  if (!state.projectDir && !state.files.length) {
    showToast('No printable STL parts in project yet');
    return;
  }
  const printer = ($('inp-printer-name')?.value || '').trim() || 'Bambu Lab P1S';
  const defaultMat = ($('inp-plate-material')?.value || '').trim() || 'PETG';
  const notes = ($('inp-plate-notes')?.value || '').trim();

  // Persist user's chosen printer, custom printer chip, and filament material
  state.hasSavedPrinterPref = true;
  state.preferredPrinter = { name: printer };
  state.preferredMaterial = defaultMat;
  rememberCustomPrinter(state.preferredPrinter);
  renderPrinterPresets();
  saveUserPreferences({
    printer: state.preferredPrinter,
    customPrinters: state.customPrinters,
    material: defaultMat,
  });

  const outDir = state.projectDir || '(current project 3d-output)';
  const printableFiles = state.files.filter((f) => !isFileCots(f));
  const cotsFiles = state.files.filter((f) => isFileCots(f));
  const partNames = printableFiles.map((f) => f.name);
  const promptLines = [
    `Please arrange a clean geometry-only 3MF build plate \`${outDir}/project.3mf\` using the \`3mf-slicer-export\` and \`fdm-slicer-optimization\` skills:`,
    `- **Printer**: ${printer}`,
    `- **Filament Material**: ${defaultMat}`,
  ];
  if (notes) {
    promptLines.push(`- **Additional Notes**: ${notes}`);
  }
  if (partNames.length) {
    promptLines.push(`- **Printable STL Parts (${partNames.length})**: ${partNames.map((n) => `\`${n}\``).join(', ')}`);
  }
  if (cotsFiles.length) {
    promptLines.push(`- **Excluded COTS Hardware (do NOT place on build plate)**: ${cotsFiles.map((f) => `\`${f.name}\``).join(', ')}`);
  }
  promptLines.push(
    '',
    'Follow the `3mf-slicer-export` + `fdm-slicer-optimization` workflow:',
    `1. Query and verify the exact hardware specs for **${printer}** (printable build volume \`W × D × H\`, CoreXY vs. bed-slinger Y-axis orientation, chamber/bed-temp limits, and physical keep-out zones).`,
    `2. Check whether **${defaultMat}**${notes ? ' (and my notes above)' : ''} requires any CAD model / assembly clearance update in \`model.mjs\` — **confirm with me first ONLY if CAD geometry needs modifying** (do not inject brand-specific slicer settings XMLs into \`.3mf\`).`,
    `3. Arrange the printable models cleanly onto \`${outDir}/project.3mf\` (plus individual \`plate_1.3mf .. plate_N.3mf\` files if spanning multiple plates so every plate opens 100% inside the bed) via \`pack_3mf_plate.mjs --spec ...\`, embedding a tailored \`slicerSetup\` (\`sections\` settings table + \`previewChecks\` checklist) so it renders directly in the **Print Plate** tab, and output the matching **Table + Checklist** with clear reasons in chat.`,
  );
  const prompt = promptLines.join('\n');

  state.plateGenerating = true;
  renderPlateViewUi();

  try {
    await sendMessageToAgent(prompt);
    showToast('Sent 3MF request — check chat if confirmation is needed');
    setTimeout(() => {
      if (state.plateGenerating) {
        state.plateGenerating = false;
        renderPlateViewUi();
      }
    }, 2500);
  } catch (err) {
    state.plateGenerating = false;
    renderPlateViewUi();
    try {
      await navigator.clipboard.writeText(prompt);
      showToast('Copied 3MF request to clipboard (paste in chat)');
    } catch {
      showToast(`Failed to send: ${err.message}`);
    }
  }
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
    const cots = isFileCots(f);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'part-row-btn' + (f.path === state.currentPath ? ' active' : '') + (cots ? ' is-cots' : '');
    btn.title = cots ? `${f.name} (Non-printed COTS hardware)` : f.name;

    const idxSpan = document.createElement('span');
    idxSpan.className = 'part-idx';
    idxSpan.textContent = String(idx + 1).padStart(2, '0');

    const nameSpan = document.createElement('span');
    nameSpan.className = 'part-name';
    nameSpan.textContent = formatPartLabel(f.name);

    btn.append(idxSpan, nameSpan);
    if (cots) {
      const cotsBadge = document.createElement('span');
      cotsBadge.className = 'part-cots-badge';
      cotsBadge.textContent = 'COTS';
      cotsBadge.title = 'Commercial Off-The-Shelf hardware (excluded from 3D printing)';
      btn.appendChild(cotsBadge);
    }
    btn.addEventListener('click', () => loadFromServer(f, false));
    list.appendChild(btn);
  });
}

function updateHudForTab() {
  const hasAnyContent = state.files.length > 0 || state.hasWalkthrough || state.has3mf || Boolean(state.plateManifest) || state.localMode;
  $('empty-state').classList.toggle('hidden', hasAnyContent);
  $('model-pill').classList.toggle('hidden', !hasAnyContent);
  $('btn-measure').classList.toggle('hidden', !hasAnyContent);
  $('config-menu-anchor').classList.toggle('hidden', !hasAnyContent);

  const showTabs = Boolean(state.projectDir || state.hasWalkthrough || state.has3mf || state.plateManifest);
  $('mode-tabs').classList.toggle('hidden', !showTabs);
  $('objects-count').textContent = String(state.files.length);

  const plateCount = state.plateManifest?.plates?.length || (state.has3mf ? 1 : 0);
  $('plate-tab-badge').classList.toggle('hidden', plateCount === 0);
  if (plateCount > 0) $('plate-tab-badge').textContent = String(plateCount);

  const tabKind = activeTabKind();
  const isObj = tabKind === 'objects';
  const isWalk = tabKind === 'walkthrough';
  const isPlate = tabKind === 'plate';

  // Use .pane-inactive instead of display:none so WebGL viewports preserve dimensions & state!
  $('objects-pane').classList.toggle('pane-inactive', !isObj);
  $('walkthrough-pane').classList.remove('hidden');
  $('walkthrough-pane').classList.toggle('pane-inactive', !isWalk);
  $('plate-pane').classList.toggle('pane-inactive', !isPlate);

  $('tab-objects').classList.toggle('active', isObj);
  $('tab-objects').setAttribute('aria-selected', String(isObj));
  $('tab-walkthrough').classList.toggle('active', isWalk);
  $('tab-walkthrough').setAttribute('aria-selected', String(isWalk));
  $('tab-plate').classList.toggle('active', isPlate);
  $('tab-plate').setAttribute('aria-selected', String(isPlate));
  syncModeTabsGlider();

  $('btn-measure').classList.toggle('hud-btn-invisible', isPlate);
  $('config-objects-section').classList.toggle('hidden', !isObj);
  $('config-walkthrough-section').classList.toggle('hidden', !isWalk);
  $('config-plate-section').classList.toggle('hidden', !isPlate);
  $('walkthrough-empty').classList.toggle('hidden', !isWalk || state.hasWalkthrough);

  if (isWalk) {
    $('file-title').textContent = state.projectName || 'Project Walkthrough';
    $('file-title').title = state.projectDir ? `${state.projectDir}/project.html` : '';
    const n = state.files.length;
    $('model-meta').textContent = n ? `${n} part${n > 1 ? 's' : ''}` : '';
  } else if (isPlate) {
    $('file-title').textContent = state.plateManifest ? 'project.3mf' : (state.projectName || 'Print Plate');
    $('file-title').title = state.projectDir ? `${state.projectDir}/project.3mf` : 'project.3mf';
    const tot = state.plateManifest?.totals;
    $('model-meta').textContent = tot ? `${tot.plateCount} plate${tot.plateCount > 1 ? 's' : ''} · ${tot.grams.toFixed(1)} g` : 'Setup';
    plateStage.resize();
    renderPlateViewUi();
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
  $('axis-gizmo').classList.toggle('hidden', !isObj || !viewer.hasModel());
  syncDockVisibility();
  updateMeasureUi();
}

function syncModeTabsGlider() {
  const nav = $('mode-tabs');
  const glider = $('tab-glider');
  if (!nav || !glider || nav.classList.contains('hidden')) return;
  const activeBtn = nav.querySelector('.mode-tab.active');
  if (!activeBtn || activeBtn.offsetWidth === 0) return;
  nav.classList.add('glider-ready');
  glider.style.opacity = '1';
  glider.style.width = `${activeBtn.offsetWidth}px`;
  glider.style.transform = `translateX(${activeBtn.offsetLeft - 3}px)`;
}

if ($('mode-tabs')) {
  new ResizeObserver(() => syncModeTabsGlider()).observe($('mode-tabs'));
}

function setActiveTab(tabName, { userInitiated = false } = {}) {
  if (userInitiated) state.tabExplicitlyChosen = true;
  setConfigMenuOpen(false);
  if (tabName === 'plate' && state.measureEnabled) {
    setMeasureEnabled(false);
  }
  state.tab = tabName === 'walkthrough' ? 'walkthrough' : (tabName === 'plate' ? 'plate' : 'objects');
  updateHudForTab();
  if (state.tab === 'walkthrough' && state.hasWalkthrough && state.projectDir) {
    const sig = `${state.walkthroughMtime}:${state.files.map((f) => f.mtimeMs).join(',')}`;
    walkthrough.load(state.projectDir, sig).catch((err) => {
      showToast(`Walkthrough error: ${err.message}`);
    });
  } else if (state.tab === 'plate' && state.has3mf && state.projectDir) {
    const sig = `${state.plate3mfMtime}`;
    load3mfFromServer(state.projectDir, sig);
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
  const hasPlate = plateStage.hasPlate() && !state.plateSetupOpen;
  $('comments-drawer').classList.toggle('hidden', count === 0);
  $('gesture-hint').classList.toggle('hidden', !hasModel || count > 0 || state.measureEnabled);
  $('plate-gesture-hint').classList.toggle('hidden', !hasPlate || count > 0);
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
    plateStage.setSelectedUid('');
    if (!isWalkthroughActive()) {
      setActiveTab('walkthrough', { userInitiated: true });
    }
    walkthrough.sendAnnotCommand({ action: 'focus', uid: entry.uid });
  } else if (entry.source === 'plate') {
    annotator.setSelectedUid('');
    walkthrough.sendAnnotCommand({ action: 'select', uid: '' });
    state.plateSetupOpen = false;
    if (!isPlateActive()) {
      setActiveTab('plate', { userInitiated: true });
    }
    plateStage.focusByUid(entry.uid);
    renderPlateViewUi();
  } else {
    walkthrough.sendAnnotCommand({ action: 'select', uid: '' });
    plateStage.setSelectedUid('');
    if (activeTabKind() !== 'objects') {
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
  } else if (removed.source === 'plate') {
    plateStage.removeByUid(uid);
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
  plateStage.clearAnnotations();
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
  plateStage.redrawBadges();
  pushDisplayNumbersToWalkthrough();

  const list = $('comments-list');
  list.textContent = '';
  inputByUid.clear();

  const multiFileProject = Boolean(state.projectDir) || state.files.length > 1;

  for (const entry of unifiedAnnotations) {
    const num = entry.displayNum;
    const item = entry.item;
    const isWalk = entry.source === 'walkthrough';
    const isPlt = entry.source === 'plate';

    const row = document.createElement('div');
    row.className = 'comment-row';

    let tagLabel;
    let placeholderCtx;
    if (isWalk) {
      tagLabel = `Walkthrough · Step ${item.stepIdx}`;
      placeholderCtx = `Walkthrough · ${item.partLabel || 'Assembly'}`;
    } else if (isPlt) {
      const targetLbl = item.partItem ? item.partItem.label : `Bed (${item.bedPoint.x}, ${item.bedPoint.y})`;
      tagLabel = `Plate ${item.plateNumber} · ${targetLbl}`;
      placeholderCtx = `Plate ${item.plateNumber} · ${targetLbl}`;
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
    badge.textContent = String(num).padStart(2, '0');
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
        plateStage.setSelectedUid('');
        walkthrough.sendAnnotCommand({ action: 'select', uid: entry.uid });
      } else if (isPlt) {
        annotator.setSelectedUid('');
        walkthrough.sendAnnotCommand({ action: 'select', uid: '' });
        plateStage.setSelectedUid(entry.uid);
      } else {
        walkthrough.sendAnnotCommand({ action: 'select', uid: '' });
        plateStage.setSelectedUid('');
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
    } else if (entry.source === 'plate') {
      const pTarget = item.partItem
        ? `Object \`${item.partItem.fileName}\` (${item.partItem.label}, currently at bed (${item.partItem.bedX}, ${item.partItem.bedY}) mm, rotZ=${item.partItem.rotZ || 0}°)`
        : 'Build Plate surface';
      loc = `View ${viewNum} | Print Plate #${item.plateNumber} (${item.plateName}) | ${pTarget}`;
      if (item.kind === 'stroke' && item.bedStart && item.bedEnd) {
        loc += ` | Stroke from bed (${item.bedStart.x}, ${item.bedStart.y}) -> (${item.bedEnd.x}, ${item.bedEnd.y}) mm`;
      } else if (item.bedPoint) {
        loc += ` | Bed (${item.bedPoint.x}, ${item.bedPoint.y}, Z=${item.bedPoint.z}) mm`;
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
    lines.push('', `After updating the CAD source, assembly kinematics, and/or 3MF build-plate spec, re-export affected STLs under \`${state.projectDir}/stl/\`, update \`${state.projectDir}/project.html\` if assembly changed, and re-pack \`${state.projectDir}/project.3mf\` if build-plate layout/parts changed. All viewer tabs will auto-reload.`);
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

  // 3. Capture clustered snapshots for Print Plate annotations (multi-plate + multi-angle)
  const pltEntries = unifiedAnnotations.filter((e) => e.source === 'plate');
  if (pltEntries.length > 0) {
    allSnapshots.push(...plateStage.captureSnapshots());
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
    state.has3mf = Boolean(data.has3mf);
    state.plate3mfMtime = data.plate3mfMtime || 0;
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
      if (state.has3mf && state.projectDir) {
        await load3mfFromServer(state.projectDir, `${state.plate3mfMtime}`);
      } else {
        restoreSetupInputsFromPrefs();
      }
      updateHudForTab();
      return;
    }

    // Auto-load newly generated or updated project.3mf immediately!
    if (state.has3mf && state.projectDir && `${state.plate3mfMtime}` !== state.loaded3mfSig) {
      const preserveCam = Boolean(state.plateManifest);
      await load3mfFromServer(state.projectDir, `${state.plate3mfMtime}`, { preserveCamera: preserveCam });
      if (preserveCam || state.tab === 'plate') {
        showToast('Loaded updated project.3mf build plate');
      }
    } else if (!state.has3mf && state.loaded3mfSig) {
      state.loaded3mfSig = '';
      state.plateManifest = null;
      state.plateBuffer = null;
      restoreSetupInputsFromPrefs();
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
$('tab-plate').addEventListener('click', () => setActiveTab('plate', { userInitiated: true }));

$('btn-toggle-parts').addEventListener('click', () => {
  const collapsed = $('objects-parts-panel').classList.toggle('collapsed');
  $('btn-toggle-parts').setAttribute('aria-expanded', String(!collapsed));
  saveUserPreferences({ viewer: { partsCollapsed: collapsed } });
});

$('btn-toggle-plate-items').addEventListener('click', () => {
  const collapsed = $('plate-items-panel').classList.toggle('collapsed');
  $('btn-toggle-plate-items').setAttribute('aria-expanded', String(!collapsed));
  saveUserPreferences({ viewer: { plateItemsCollapsed: collapsed } });
});

$('btn-toggle-slicer-guide')?.addEventListener('click', () => {
  const guideEl = $('plate-slicer-guide');
  if (!guideEl) return;
  const collapsed = guideEl.classList.toggle('collapsed');
  $('btn-toggle-slicer-guide').setAttribute('aria-expanded', String(!collapsed));
  saveUserPreferences({ viewer: { slicerGuideCollapsed: collapsed } });
});

$('btn-reset-slicer-checks')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!state.plateManifest) return;
  saveSlicerCheckedSet(state.plateManifest, new Set());
  renderPlateSlicerGuide(state.plateManifest);
});

$('plate-slicer-guide-body')?.addEventListener('wheel', (e) => {
  e.stopPropagation();
}, { passive: true });

// Print Plate Setup & Slicer Handoff Bindings
$('inp-printer-name')?.addEventListener('input', () => {
  renderPrinterPresets();
  scheduleSaveSetupPrefs();
});

$('inp-printer-name')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    requestAgentGenerate3mf();
  }
});

document.querySelectorAll('#material-presets [data-mat]').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#material-presets [data-mat]').forEach((c) => c.classList.toggle('active', c === chip));
    $('inp-plate-material').value = chip.dataset.mat;
    scheduleSaveSetupPrefs();
  });
});

$('inp-plate-material')?.addEventListener('input', () => {
  const val = $('inp-plate-material').value.trim().toUpperCase();
  document.querySelectorAll('#material-presets [data-mat]').forEach((c) => {
    c.classList.toggle('active', c.dataset.mat === val);
  });
  scheduleSaveSetupPrefs();
});

$('inp-plate-material')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    requestAgentGenerate3mf();
  }
});

$('inp-plate-notes')?.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    requestAgentGenerate3mf();
  }
});

document.querySelectorAll('[data-preview-infill]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.platePreviewInfill = Number(btn.dataset.previewInfill) || 20;
    renderPlateViewUi();
  });
});

$('btn-generate-3mf').addEventListener('click', () => requestAgentGenerate3mf());

$('btn-plate-reconfig').addEventListener('click', () => {
  state.plateSetupOpen = true;
  updateHudForTab();
});

$('btn-plate-setup-cancel').addEventListener('click', () => {
  state.plateSetupOpen = false;
  updateHudForTab();
});

$('btn-plate-reset-cam').addEventListener('click', () => {
  plateStage.resetCameraView();
  setConfigMenuOpen(false);
});

$('btn-plate-menu-reconfig').addEventListener('click', () => {
  state.plateSetupOpen = true;
  setConfigMenuOpen(false);
  updateHudForTab();
});

$('btn-open-slicer').addEventListener('click', async () => {
  if (!state.projectDir) {
    showToast('Use Download .3mf for local files');
    return;
  }
  try {
    const plates = state.plateManifest?.plates || [];
    const plateNum = plates.length > 1 ? (plateStage.activePlateIdx + 1) : 0;
    const res = await openProject3mfInSlicer(state.projectDir, plateNum);
    showToast(`Opening ${res?.fileName || (plateNum ? `plate_${plateNum}.3mf` : 'project.3mf')} in default 3D slicer…`);
  } catch (err) {
    showToast(`Could not launch slicer automatically: ${err.message}`);
  }
});

$('btn-download-3mf').addEventListener('click', async () => {
  if (!state.plateBuffer) {
    showToast('No .3mf archive loaded');
    return;
  }
  const plates = state.plateManifest?.plates || [];
  const plateNum = plates.length > 1 ? (plateStage.activePlateIdx + 1) : 0;
  let bufToSave = state.plateBuffer;
  let dlName = `${state.projectName || 'project'}.3mf`;
  if (plateNum >= 1 && !state.localMode && state.projectDir) {
    try {
      bufToSave = await fetchProject3mfBuffer(state.projectDir, Date.now(), plateNum);
      dlName = `${state.projectName || 'project'}_plate_${plateNum}.3mf`;
    } catch {
      // Fallback to main buffer if per-plate file is absent
    }
  }
  const blob = new Blob([bufToSave], { type: 'model/3mf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = dlName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});

let isRefreshing = false;

async function refreshViewer({ hard = false } = {}) {
  if (hard) {
    window.location.reload();
    return;
  }
  if (isRefreshing) return;
  isRefreshing = true;
  setConfigMenuOpen(false);

  const btn = $('btn-refresh');
  btn.classList.remove('refreshing');
  void btn.offsetWidth;
  btn.classList.add('refreshing');

  try {
    // Refresh host stylesheet in-place without losing state
    const styleLink = document.querySelector('link[href^="/styles.css"]');
    if (styleLink) {
      const nextLink = styleLink.cloneNode();
      nextLink.href = `/styles.css?t=${Date.now()}`;
      nextLink.addEventListener('load', () => styleLink.remove(), { once: true });
      styleLink.after(nextLink);
    }

    stlBufferCache.clear();
    clearWalkthroughSdkCache();
    state.etag = '';
    state.loaded3mfSig = '';
    state.localMode = false;

    const conv = currentConversationId();
    const data = await fetchProjectState({
      conversationId: conv,
      project: requestedProject,
      file: requestedFile,
      etag: '',
    });

    state.etag = data.etag || '';
    state.projectDir = data.projectDir || '';
    state.projectName = data.projectName || '';
    state.hasWalkthrough = Boolean(data.hasWalkthrough);
    state.walkthroughMtime = data.walkthroughMtime || 0;
    state.has3mf = Boolean(data.has3mf);
    state.plate3mfMtime = data.plate3mfMtime || 0;
    state.files = data.files || [];

    if (state.files.length > 0) {
      const cur = (state.currentPath && state.files.find((f) => f.path === state.currentPath)) || state.files[0];
      if (cur) {
        await loadFromServer(cur, Boolean(viewer.hasModel() && cur.path === state.currentPath));
      }
    }

    if (state.hasWalkthrough && state.projectDir) {
      const sig = `${state.walkthroughMtime}:${state.files.map((f) => f.mtimeMs).join(',')}:${Date.now()}`;
      await walkthrough.load(state.projectDir, sig, { force: true });
    } else if (!state.hasWalkthrough) {
      walkthrough.clear();
    }

    if (state.has3mf && state.projectDir) {
      await load3mfFromServer(state.projectDir, `${state.plate3mfMtime}:${Date.now()}`, {
        preserveCamera: Boolean(state.plateManifest),
      });
    } else if (!state.has3mf) {
      state.plateManifest = null;
      state.plateBuffer = null;
    }

    updateHudForTab();
    showToast('Refreshed project files');
  } catch (err) {
    showToast(`Refresh failed: ${err.message}`);
  } finally {
    setTimeout(() => btn.classList.remove('refreshing'), 560);
    isRefreshing = false;
  }
}

$('btn-refresh').addEventListener('click', (e) => refreshViewer({ hard: e.shiftKey }));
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
    plateStage.setColor(state.drawColor);
    walkthrough.sendAnnotCommand({ action: 'setColor', color: state.drawColor });
    saveUserPreferences({ viewer: { drawColor: state.drawColor } });
  });
});

document.querySelectorAll('[data-shade]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-shade]').forEach((b) => b.classList.toggle('active', b === btn));
    viewer.setShadeMode(btn.dataset.shade);
    saveUserPreferences({ viewer: { shadeMode: btn.dataset.shade } });
  });
});

document.querySelectorAll('[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => viewer.setCameraView(btn.dataset.view));
});

document.querySelectorAll('[data-plate]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-plate]').forEach((b) => b.classList.toggle('active', b === btn));
    viewer.setPlateSize(btn.dataset.plate);
    saveUserPreferences({ viewer: { plateSize: Number(btn.dataset.plate) } });
  });
});

$('btn-edges').addEventListener('click', (e) => {
  const active = !e.currentTarget.classList.contains('active');
  e.currentTarget.classList.toggle('active', active);
  e.currentTarget.setAttribute('aria-checked', String(active));
  viewer.setEdgesVisible(active);
  saveUserPreferences({ viewer: { showEdges: active } });
});

$('btn-bbox').addEventListener('click', (e) => {
  const active = !e.currentTarget.classList.contains('active');
  e.currentTarget.classList.toggle('active', active);
  e.currentTarget.setAttribute('aria-checked', String(active));
  viewer.setBoundingBoxVisible(active);
  measurer.redraw();
  saveUserPreferences({ viewer: { showBbox: active } });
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
  const nextAutoCam = !state.walkthroughAutoCam;
  state.preferredAutoCam = nextAutoCam;
  walkthrough.sendConfig({ autoCam: nextAutoCam });
  saveUserPreferences({ viewer: { walkthroughAutoCam: nextAutoCam } });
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
wrap.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('drop-overlay').classList.add('hidden');
  const dropped = [...(e.dataTransfer?.files || [])];
  const f3mf = dropped.find((x) => x.name.toLowerCase().endsWith('.3mf'));
  if (f3mf) {
    try {
      const buf = await f3mf.arrayBuffer();
      state.plateBuffer = buf;
      state.plateManifest = plateStage.load3mfBuffer(buf, { preserveCamera: false });
      state.plateSetupOpen = false;
      state.localMode = true;
      setActiveTab('plate', { userInitiated: true });
      showToast(`Opened ${f3mf.name}`);
    } catch (err) {
      showToast(`Failed to parse .3mf: ${err.message}`);
    }
    return;
  }
  const f = dropped.find((x) => x.name.toLowerCase().endsWith('.stl'));
  if (f) loadLocalFile(f);
  else showToast('Please drop an .stl or .3mf file');
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) pollProject();
  schedulePoll();
});

applyPreferencesToUi(getCachedPreferencesSync(), { overwriteSetupInputs: true });
renderPrinterPresets();
fetchUserPreferences()
  .then((prefs) => applyPreferencesToUi(prefs, { overwriteSetupInputs: true }))
  .finally(() => pollProject().then(schedulePoll));
