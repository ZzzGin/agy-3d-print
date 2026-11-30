/**
 * agy-3d-print — Interactive Product Deck & 1:1 Workflow Simulator
 * Zero brand references · Gated Next button while playing · Full 7-Slide Story & Demo
 */
(function () {
  const THREE = window.THREE;
  const OrbitControls = window.OrbitControls;
  const STLLoader = window.STLLoader;
  const RoomEnvironment = window.RoomEnvironment;
  const DEMO = window.AGY_DEMO_DATA;

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth01 = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
  const easeOutCubic = (x) => { const t = clamp(x, 0, 1); return 1 - Math.pow(1 - t, 3); };

  // ==========================================================================
  // 1. Decode Embedded Binary STLs & Walkthrough Spec
  // ==========================================================================
  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  let walkthroughSpec = null;
  window.initProjectWalkthrough = function (s) { walkthroughSpec = s; };
  new Function(DEMO.walkthroughScript)();

  const stlLoader = new STLLoader();
  const rawGeometries = {};
  const partMetaList = [
    { file: '01_lower_edc_frame.stl',     id: 'lower_frame',  label: '01 Lower EDC Frame',     color: '#3b82f6', wkColor: '#334155', dims: '79.6 × 36.0 × 8.2 mm',  grams: 12.1 },
    { file: '02_upper_guide_shell.stl',   id: 'upper_shell',  label: '02 Upper Mortise Shell', color: '#10b981', wkColor: '#475569', dims: '64.6 × 32.4 × 9.3 mm',  grams: 12.1 },
    { file: '03_knife_thumb_slider.stl',  id: 'thumb_slider', label: '03 Deadbolt Blade Sled', color: '#38bdf8', wkColor: '#38bdf8', dims: '8.0 × 8.1 × 11.2 mm',   grams: 0.4 },
    { file: '04_shovel_clamp_jaw.stl',    id: 'shovel_jaw',   label: '04 Shovel Clamp Jaw',    color: '#8b5cf6', wkColor: '#1e293b', dims: '14.7 × 36.0 × 10.2 mm', grams: 4.0 },
    { file: '05_knurled_thumb_wheel.stl', id: 'thumb_wheel',  label: '05 Shovel Clamp Wheel',  color: '#f59e0b', wkColor: '#d97706', dims: '15.4 × 15.4 × 5.1 mm',  grams: 0.8 },
    { file: '06_slider_lock_wheel.stl',   id: 'slider_wheel', label: '06 Slider Lock Wheel',   color: '#06b6d4', wkColor: '#f59e0b', dims: '14.2 × 14.3 × 4.2 mm',  grams: 0.7 },
  ];

  for (const pm of partMetaList) {
    const geom = stlLoader.parse(base64ToArrayBuffer(DEMO.stls[pm.file]));
    geom.computeVertexNormals();
    geom.computeBoundingBox();
    rawGeometries[pm.file] = geom;
  }

  // ==========================================================================
  // 2. DOM References
  // ==========================================================================
  const $ = (id) => document.getElementById(id);
  const deckShell = $('deck-shell');
  const coverSlide = $('cover-slide');
  const intro3dSlot = $('intro-3d-slot');
  const stageSlide = $('stage-slide');

  const stepBadge = $('step-badge');
  const pitchHeading = $('pitch-heading');
  const pitchDesc = $('pitch-desc');
  const beatList = $('beat-list');
  const btnPrev = $('btn-prev');
  const btnNext = $('btn-next');
  const btnNextLabel = $('btn-next-label');
  const btnNextProg = $('btn-next-prog');

  // Complex CAD Workbench Elements (Slide 1)
  const storyWindow = $('story-window');
  const cadSimCanvas = $('cad-sim-canvas');
  const cadSimCtx = cadSimCanvas.getContext('2d');
  const cadViewportWrap = $('cad-viewport-wrap');
  const cadClockPill = $('cad-clock-pill');
  const cadTimeStage = $('cad-time-stage');
  const cadBigClock = $('cad-big-clock');
  const cadBigUnit = $('cad-big-unit');
  const cadStoryPhase = $('cad-story-phase');
  const cadStoryQuote = $('cad-story-quote');
  const cadTimeBarFill = $('cad-time-bar-fill');
  const cadPartsRatio = $('cad-parts-ratio');
  const cadModeLbl = $('cad-mode-lbl');
  const cadDofLbl = $('cad-dof-lbl');
  const cadErrorBanner = $('cad-error-banner');
  const cadTakeoverCard = $('cad-takeover-card');
  const cadCoords = $('cad-coords');
  const ciD1 = $('ci-d1');
  const ciD2 = $('ci-d2');
  const ciD3 = $('ci-d3');
  const ciD4 = $('ci-d4');
  const ciFillet = $('ci-fillet');
  const ciSolverBox = $('ci-solver-box');
  const ctPartsDone = $('ct-parts-done');

  // Demo App Window Elements (Slides 2–6) & Skill Window (Slide 7)
  const demoWindow = $('demo-window');
  const skillWindow = $('skill-window');
  const skillQaPill = $('skill-qa-pill');
  const demoWindowTitle = $('demo-window-title');
  const agyOnlyView = $('agy-only-view');
  const agyMessages = $('agy-messages');
  const agyAttachmentPreview = $('agy-attachment-preview');
  const agyInputBox = $('agy-input-box');
  const agyInputText = $('agy-input-text');
  const agySendBtn = $('agy-send-btn');

  const pluginPane = $('plugin-pane');
  const webglStage = $('webgl-stage');
  const overlayCanvas = $('overlay-2d');
  const overlayCtx = overlayCanvas.getContext('2d');
  const gizmoCanvas = $('gizmo-canvas');
  const gizmoCtx = gizmoCanvas.getContext('2d');

  const pFileTitle = $('p-file-title');
  const pModelMeta = $('p-model-meta');
  const pObjCount = $('p-obj-count');
  const pPlateCount = $('p-plate-count');
  const pTabObjects = $('p-tab-objects');
  const pTabWalkthrough = $('p-tab-walkthrough');
  const pTabPlate = $('p-tab-plate');
  const btnPMeasure = $('btn-p-measure');
  const btnPXray = $('btn-p-xray');

  const aiWorkingCard = $('ai-working-card');
  const aiWorkingTitle = $('ai-working-title');
  const aiWorkingSub = $('ai-working-sub');
  const pluginToast = $('plugin-toast');

  const pPartsHdrLbl = $('p-parts-hdr-lbl');
  const pPartsHdrCnt = $('p-parts-hdr-cnt');
  const pPartsList = $('p-parts-list');

  const wkScrubber = $('wk-scrubber');
  const wkTrackFill = $('wk-track-fill');
  const wkStepCard = $('wk-step-card');
  const wkPhase = $('wk-phase');
  const wkCounter = $('wk-counter');
  const wkTitle = $('wk-title');
  const wkDesc = $('wk-desc');
  const wkSegs = $('wk-segs');

  const pMeasureBar = $('p-measure-bar');
  const mBtnRuler = $('m-btn-ruler');
  const mBtnCircle = $('m-btn-circle');
  const mReadout = $('m-readout');

  const pAnnotDock = $('p-annot-dock');
  const annotCountLbl = $('annot-count-lbl');
  const annotItemsMini = $('annot-items-mini');
  const annotNoteInp = $('annot-note-inp');
  const annotSendBtn = $('annot-send-btn');

  const plateSetupModal = $('plate-setup-modal');
  const psChipPla = $('ps-chip-pla');
  const psChipPetg = $('ps-chip-petg');
  const psGenBtn = $('ps-gen-btn');
  const plateSummaryOverlay = $('plate-summary-overlay');
  const btnOpenSlicer = $('btn-open-slicer');

  const simCursorLayer = $('sim-cursor-layer');
  const simCursor = $('sim-cursor');
  const simCursorBadge = $('sim-cursor-badge');
  const simWheelWidget = $('sim-wheel-widget');

  for (let i = 0; i < 7; i++) {
    const seg = document.createElement('div');
    seg.className = 'wk-seg';
    wkSegs.appendChild(seg);
  }

  // Copy Install Prompt & Terminal Clone Buttons on Cover Slide
  $('btn-copy-install').addEventListener('click', () => {
    const raw = 'Install https://github.com/ZzzGin/agy-3d-print into ~/.gemini/config/plugins/antigravity-3d-print';
    if (navigator.clipboard) navigator.clipboard.writeText(raw).catch(() => {});
    const btn = $('btn-copy-install');
    btn.textContent = 'Copied ✓';
    setTimeout(() => { btn.textContent = 'Copy Prompt'; }, 1800);
  });

  const btnCopyGit = $('btn-copy-git');
  if (btnCopyGit) {
    btnCopyGit.addEventListener('click', () => {
      const raw = 'git clone https://github.com/ZzzGin/agy-3d-print.git ~/.gemini/config/plugins/antigravity-3d-print';
      if (navigator.clipboard) navigator.clipboard.writeText(raw).catch(() => {});
      btnCopyGit.textContent = 'Copied ✓';
      setTimeout(() => { btnCopyGit.textContent = 'Copy'; }, 1800);
    });
  }

  // ==========================================================================
  // 3. Three.js Carbon Forge WebGL Studio
  // ==========================================================================
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  scene.add(new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 0.78));
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.45);
  keyLight.position.set(140, 240, 160);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
  rimLight.position.set(-160, 120, -140);
  scene.add(rimLight);

  const camera = new THREE.PerspectiveCamera(36, 1, 1, 2200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;

  function createCarbonPeiPlate(widthMm, depthMm, showOrangeRim = true) {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 1024;
    const ctx = c.getContext('2d');
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';

    const cells = 64;
    const step = 1024 / cells;
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        const odd = (x + y) & 1;
        ctx.fillStyle = isLight ? (odd ? '#e4e7ec' : '#dce0e6') : (odd ? '#161b25' : '#12161f');
        ctx.fillRect(x * step, y * step, step, step);
      }
    }

    const pxPerMmX = 1024 / widthMm;
    const pxPerMmZ = 1024 / depthMm;
    ctx.lineWidth = 1;
    ctx.strokeStyle = isLight ? 'rgba(15,23,42,0.09)' : 'rgba(148,163,184,0.12)';
    for (let mm = 10; mm < widthMm; mm += 10) {
      const px = mm * pxPerMmX;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, 1024); ctx.stroke();
    }
    for (let mm = 10; mm < depthMm; mm += 10) {
      const pz = mm * pxPerMmZ;
      ctx.beginPath(); ctx.moveTo(0, pz); ctx.lineTo(1024, pz); ctx.stroke();
    }

    ctx.lineWidth = 2;
    ctx.strokeStyle = isLight ? 'rgba(15,23,42,0.20)' : 'rgba(148,163,184,0.26)';
    for (let mm = 50; mm < widthMm; mm += 50) {
      const px = mm * pxPerMmX;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, 1024); ctx.stroke();
    }
    for (let mm = 50; mm < depthMm; mm += 50) {
      const pz = mm * pxPerMmZ;
      ctx.beginPath(); ctx.moveTo(0, pz); ctx.lineTo(1024, pz); ctx.stroke();
    }

    ctx.strokeStyle = showOrangeRim ? '#ff5722' : (isLight ? 'rgba(15,23,42,0.25)' : 'rgba(148,163,184,0.32)');
    ctx.lineWidth = showOrangeRim ? 10 : 6;
    ctx.strokeRect(5, 5, 1014, 1014);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 8;
    const planeGeom = new THREE.PlaneGeometry(widthMm, depthMm);
    planeGeom.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.72,
      metalness: 0.12,
      side: THREE.FrontSide,
    });
    const mesh = new THREE.Mesh(planeGeom, mat);
    mesh.position.y = -0.05;
    return mesh;
  }

  function addCreaseLines(mesh, opacity = 0.22) {
    const edges = new THREE.EdgesGeometry(mesh.geometry, 28);
    mesh.add(new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x0b0f17, transparent: true, opacity })));
  }

  // Group A: Objects
  const objectsGroup = new THREE.Group();
  let objPeiPlate = createCarbonPeiPlate(256, 256, true);
  objectsGroup.add(objPeiPlate);
  const singlePartMeshes = {};

  for (const pm of partMetaList) {
    const g = rawGeometries[pm.file].clone();
    g.computeBoundingBox();
    const bb = g.boundingBox;
    g.translate(-(bb.min.x + bb.max.x) * 0.5, -(bb.min.y + bb.max.y) * 0.5, -bb.min.z);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: pm.color, roughness: 0.42, metalness: 0.14 }));
    addCreaseLines(m, 0.22);
    m.visible = pm.file === '01_lower_edc_frame.stl';
    objectsGroup.add(m);
    singlePartMeshes[pm.file] = m;
  }
  scene.add(objectsGroup);

  // Group B: Walkthrough
  const walkthroughGroup = new THREE.Group();
  walkthroughGroup.visible = false;
  let wkBenchPlate = createCarbonPeiPlate(154, 96, false);
  wkBenchPlate.position.set(39.8, -0.08, 0);
  walkthroughGroup.add(wkBenchPlate);

  const wkMeshesById = {};
  for (const pm of partMetaList) {
    const g = rawGeometries[pm.file].clone();
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: pm.wkColor, roughness: 0.44, metalness: 0.16 }));
    m.name = pm.id;
    addCreaseLines(m, 0.20);
    walkthroughGroup.add(m);
    wkMeshesById[pm.id] = m;
  }
  walkthroughSpec.buildReferenceObjects(walkthroughGroup, wkMeshesById, THREE);
  if (wkMeshesById._workbench) wkMeshesById._workbench.visible = false;

  function createV1ThumbCap() {
    const grp = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.40, metalness: 0.16 });
    const neck = new THREE.Mesh(new THREE.BoxGeometry(7.6, 3.8, 3.0), mat);
    neck.position.set(0, 1.9, 0);
    addCreaseLines(neck, 0.22);
    grp.add(neck);

    const pad = new THREE.Mesh(new THREE.BoxGeometry(12.6, 1.9, 5.8), mat);
    pad.position.set(0, 4.45, 0);
    addCreaseLines(pad, 0.24);
    grp.add(pad);

    for (const dx of [-3.2, 0, 3.2]) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.55, 5.2), mat);
      rib.position.set(dx, 5.55, 0);
      addCreaseLines(rib, 0.22);
      grp.add(rib);
    }
    return grp;
  }

  const v1ObjThumbCap = createV1ThumbCap();
  v1ObjThumbCap.position.set(0, 7.6, 1.1);
  if (singlePartMeshes['03_knife_thumb_slider.stl']) {
    singlePartMeshes['03_knife_thumb_slider.stl'].add(v1ObjThumbCap);
  }

  // v1 Before-Iteration Meshes (Unified across Steps 01, 02, 03, and Step 04 pre-upgrade!)
  const v1SliderCapGroup = createV1ThumbCap();
  const v1OpenSlotVoid = new THREE.Mesh(new THREE.BoxGeometry(22.0, 0.85, 4.4), new THREE.MeshStandardMaterial({ color: '#090c12', roughness: 0.95 }));
  const v1RoundScrewHead = new THREE.Mesh(new THREE.CylinderGeometry(2.75, 2.75, 2.2, 24), new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.25, metalness: 0.85 }));
  v1SliderCapGroup.visible = v1OpenSlotVoid.visible = v1RoundScrewHead.visible = false;
  walkthroughGroup.add(v1SliderCapGroup, v1OpenSlotVoid, v1RoundScrewHead);
  scene.add(walkthroughGroup);

  // Group C: Print Plate (Spread cleanly across 256x256 bed so multi-object layout pops on Zoom-Out!)
  const plateGroup = new THREE.Group();
  plateGroup.visible = false;
  let platePeiMesh = createCarbonPeiPlate(256, 256, true);
  plateGroup.add(platePeiMesh);

  // Well-spaced visual plate layout on 256x256 bed so zooming out showcases all 6 distinct objects clearly!
  const visualPlatePlacements = [
    { fileName: '01_lower_edc_frame.stl',    color: '#3b82f6', x: -46, z: -30, rotZ: 0 },
    { fileName: '02_upper_guide_shell.stl',  color: '#10b981', x:  46, z: -30, rotZ: 0 },
    { fileName: '04_shovel_clamp_jaw.stl',   color: '#8b5cf6', x: -56, z:  32, rotZ: 90 },
    { fileName: '05_knurled_thumb_wheel.stl',color: '#ec4899', x: -14, z:  32, rotZ: 0 },
    { fileName: '06_slider_lock_wheel.stl',  color: '#06b6d4', x:  22, z:  32, rotZ: 0 },
    { fileName: '03_knife_thumb_slider.stl', color: '#f59e0b', x:  58, z:  32, rotZ: 90 },
  ];

  for (const item of visualPlatePlacements) {
    const g = rawGeometries[item.fileName].clone();
    g.computeBoundingBox();
    const bb = g.boundingBox;
    g.translate(-(bb.min.x + bb.max.x) * 0.5, -(bb.min.y + bb.max.y) * 0.5, -bb.min.z);
    if (item.rotZ) g.rotateZ((item.rotZ * Math.PI) / 180);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: item.color, roughness: 0.42, metalness: 0.15 }));
    addCreaseLines(m, 0.20);
    m.position.set(item.x, 0, item.z);
    plateGroup.add(m);
  }
  scene.add(plateGroup);

  function rebuildPlatesForTheme() {
    objectsGroup.remove(objPeiPlate);
    objPeiPlate = createCarbonPeiPlate(256, 256, true);
    objectsGroup.add(objPeiPlate);

    walkthroughGroup.remove(wkBenchPlate);
    wkBenchPlate = createCarbonPeiPlate(154, 96, false);
    wkBenchPlate.position.set(39.8, -0.08, 0);
    walkthroughGroup.add(wkBenchPlate);

    plateGroup.remove(platePeiMesh);
    platePeiMesh = createCarbonPeiPlate(256, 256, true);
    plateGroup.add(platePeiMesh);
  }

  // ==========================================================================
  // 4. Viewer State, Camera Framing & High-Visibility 2D Overlays
  // ==========================================================================
  let currentHostEl = intro3dSlot;

  function mountRendererTo(targetEl) {
    if (renderer.domElement.parentElement !== targetEl) {
      targetEl.insertBefore(renderer.domElement, targetEl.firstChild);
      currentHostEl = targetEl;
    }
    resizeRenderer();
  }

  function resizeRenderer() {
    if (!currentHostEl) return;
    const w = Math.max(1, currentHostEl.clientWidth);
    const h = Math.max(1, currentHostEl.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }
  new ResizeObserver(resizeRenderer).observe(intro3dSlot);
  new ResizeObserver(resizeRenderer).observe(webglStage);

  const vState = {
    tab: 'objects',
    partCount: 5,
    selectedObjectFile: '01_lower_edc_frame.stl',
    wkT: 0.0,
    wkTargetT: 0.0,
    xray: false,
    v1BeforeMode: false,
    upgradeAnimProgress: -1, // 0..1 drop-in + shockwave highlight when AI updates CAD!
    hiddenParts: new Set(),
    platePacked: false,
    userControllingCam: false,
    camGoal: { yaw: 0.62, pitch: 0.48, dist: 140, target: [0, 4, 0], active: true },
    ruler: null,
    circleCallout: null,
    callouts: [],
    ink3d: null,
  };

  function getEffectiveDist(rawDist) {
    const aspect = camera.aspect || 1;
    const pullback = aspect < 1.25 ? Math.pow(1.25 / Math.max(0.5, aspect), 0.52) : 1.0;
    return rawDist * pullback;
  }

  function setCamSpherical(yaw, pitch, dist, target) {
    vState.camGoal = { yaw, pitch, dist, target: [...target], active: true };
    vState.userControllingCam = false;
  }

  function applyImmediateCamera(yaw, pitch, dist, target) {
    setCamSpherical(yaw, pitch, dist, target);
    const effDist = getEffectiveDist(dist);
    const cosP = Math.cos(pitch);
    camera.position.set(
      target[0] + Math.sin(yaw) * cosP * effDist,
      target[1] + Math.sin(pitch) * effDist,
      target[2] + Math.cos(yaw) * cosP * effDist
    );
    controls.target.set(target[0], target[1], target[2]);
    controls.update();
  }

  renderer.domElement.addEventListener('pointerdown', () => {
    vState.userControllingCam = true;
    vState.camGoal.active = false;
  });

  renderer.domElement.addEventListener('wheel', (e) => {
    if (activeSlide >= 2 && vState.tab === 'walkthrough') {
      e.preventDefault();
      e.stopPropagation();
      vState.wkTargetT = clamp(vState.wkTargetT + e.deltaY * 0.0045, 0, 6);
    }
  }, { passive: false });

  const v1StepOverrides = {
    0: {
      title: 'Compact Pocket-Safe Carry State (v1)',
      desc: '79.6 × 32.4 × 15.0 mm chassis with 62 mm utility blade seated inside and top thumb-tab slider.',
    },
    2: {
      title: 'Seat 62 mm Blade & One-Piece Thumb Slider',
      desc: 'Drop the utility blade onto the lower bed and seat 03’s twin notch pillars into both 3.3 mm U-notches.',
    },
    3: {
      title: 'Bolt Upper Guide Shell & Rear Shovel Clamp',
      desc: 'Fasten the upper shell with 2× M3 spine screws and mount the transverse rear shovel jaw & thumb wheel.',
    },
    5: {
      title: 'Corner Knife Mode (Thumb-Tab Slider)',
      desc: 'Depress the top cyan thumb-tab slider and push +14.5 mm forward along the top guide slot to expose the tip.',
    },
  };

  function evaluateWalkthroughPose() {
    walkthroughSpec.evaluateTimeline(vState.wkT, wkMeshesById, { xray: vState.xray }, { clamp, lerp, smooth01 });
    v1ObjThumbCap.visible = !!vState.v1BeforeMode;

    if (vState.v1BeforeMode) {
      if (wkMeshesById.slider_wheel) wkMeshesById.slider_wheel.visible = false;
      for (let idx = 0; idx < 5; idx++) {
        if (wkMeshesById[`_m3_slid_h${idx}`]) wkMeshesById[`_m3_slid_h${idx}`].visible = false;
        if (wkMeshesById[`_m3_shov_h${idx}`]) wkMeshesById[`_m3_shov_h${idx}`].visible = false;
      }
      if (wkMeshesById._m3_slid_shaft) wkMeshesById._m3_slid_shaft.visible = false;
      for (const k of Object.keys(wkMeshesById)) {
        if (k.startsWith('_nuts_')) wkMeshesById[k].visible = false;
      }
      if (!vState.xray && vState.wkT >= 2.32 && wkMeshesById.upper_shell?.material) {
        wkMeshesById.upper_shell.material.opacity = 1;
        wkMeshesById.upper_shell.material.transparent = false;
        wkMeshesById.upper_shell.material.depthWrite = true;
      }

      const sl = wkMeshesById.thumb_slider;
      v1SliderCapGroup.visible = !!(sl && sl.visible && !vState.hiddenParts.has('thumb_slider'));
      if (sl) {
        v1SliderCapGroup.position.set(sl.position.x, sl.position.y + 7.25, 1.1);
      }

      const up = wkMeshesById.upper_shell;
      v1OpenSlotVoid.visible = !!(up && up.visible && !vState.xray && !vState.hiddenParts.has('upper_shell') && vState.wkT >= 2.32);
      if (up) {
        v1OpenSlotVoid.position.set(57.0, up.position.y - 0.33, -2.6);
      }

      const sh = wkMeshesById._m3_shov_shaft;
      v1RoundScrewHead.visible = !!(sh && sh.visible);
      if (sh) {
        v1RoundScrewHead.position.set(10.6, sh.position.y + 9.0, 0.0);
      }
    } else {
      v1OpenSlotVoid.visible = v1SliderCapGroup.visible = v1RoundScrewHead.visible = false;
      if (vState.partCount < 6 && wkMeshesById.slider_wheel) {
        wkMeshesById.slider_wheel.visible = false;
      }
    }

    // Animated Drop-In + Emissive Glow when AI updates the model in Step 04 (#8)!
    if (vState.upgradeAnimProgress >= 0 && vState.upgradeAnimProgress <= 1) {
      const p = vState.upgradeAnimProgress;
      const dropEase = 1 - easeOutCubic(clamp(p / 0.55, 0, 1));
      const glowAmt = Math.sin(clamp(p, 0, 1) * Math.PI);

      if (wkMeshesById.slider_wheel) {
        wkMeshesById.slider_wheel.position.y += dropEase * 24;
        wkMeshesById.slider_wheel.rotation.y += dropEase * 2.4;
        wkMeshesById.slider_wheel.material.emissive.setRGB(0.08 * glowAmt, 0.45 * glowAmt, 0.25 * glowAmt);
      }
      if (wkMeshesById.thumb_wheel) {
        wkMeshesById.thumb_wheel.position.y += dropEase * 12;
        wkMeshesById.thumb_wheel.material.emissive.setRGB(0.08 * glowAmt, 0.45 * glowAmt, 0.25 * glowAmt);
      }
    } else {
      if (wkMeshesById.slider_wheel?.material) wkMeshesById.slider_wheel.material.emissive.setRGB(0, 0, 0);
      if (wkMeshesById.thumb_wheel?.material) wkMeshesById.thumb_wheel.material.emissive.setRGB(0, 0, 0);
    }

    for (const hid of vState.hiddenParts) {
      if (wkMeshesById[hid]) wkMeshesById[hid].visible = false;
    }

    if (activeSlide >= 2) {
      const pct = (vState.wkT / 6) * 100;
      wkTrackFill.style.height = `${pct}%`;
      document.querySelectorAll('.wk-dot').forEach((d, idx) => {
        d.classList.toggle('reached', idx <= vState.wkT + 0.08);
      });
      const sIdx = clamp(Math.round(vState.wkT), 0, walkthroughSpec.steps.length - 1);
      const st = walkthroughSpec.steps[sIdx];
      const ov = vState.v1BeforeMode ? v1StepOverrides[sIdx] : null;
      wkPhase.textContent = st.phase || 'STEP';
      wkCounter.textContent = `STEP ${sIdx} / 6`;
      wkTitle.textContent = ov ? ov.title : st.title;
      wkDesc.textContent = ov ? ov.desc : st.desc;
      Array.from(wkSegs.children).forEach((seg, idx) => {
        seg.classList.toggle('done', idx < sIdx);
        seg.classList.toggle('active', idx === sIdx);
      });
    }
  }

  function renderPartsPanel() {
    const visibleParts = partMetaList.slice(0, vState.partCount);
    pObjCount.textContent = String(vState.partCount);
    pPartsHdrCnt.textContent = String(vState.partCount);
    pPartsHdrLbl.textContent = vState.tab === 'plate' ? 'Plate Objects' : 'Object List';
    pPartsList.innerHTML = '';

    visibleParts.forEach((pm, idx) => {
      const row = document.createElement('div');
      row.id = `part-row-${idx}`;
      const isHidden = vState.hiddenParts.has(pm.id);
      const isSelected = vState.tab === 'objects' && vState.selectedObjectFile === pm.file;
      row.className = 'part-row' + (isSelected ? ' active' : '') + (isHidden ? ' dimmed' : '');

      const sw = document.createElement('span');
      sw.className = 'part-swatch';
      sw.style.background = vState.tab === 'walkthrough' ? pm.wkColor : pm.color;

      const nm = document.createElement('span');
      nm.className = 'part-name';
      nm.textContent = vState.tab === 'plate' ? `${pm.label.slice(3)} (${pm.grams}g)` : pm.label;

      row.appendChild(sw);
      row.appendChild(nm);

      if (vState.tab === 'walkthrough') {
        const eye = document.createElement('button');
        eye.type = 'button';
        eye.className = 'part-eye-btn';
        eye.id = `eye-${pm.id}`;
        eye.innerHTML = isHidden
          ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
          : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
        eye.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (vState.hiddenParts.has(pm.id)) vState.hiddenParts.delete(pm.id);
          else vState.hiddenParts.add(pm.id);
          renderPartsPanel();
        });
        row.appendChild(eye);
      }

      row.addEventListener('click', () => {
        if (vState.tab === 'objects') selectSingleObject(pm.file);
      });
      pPartsList.appendChild(row);
    });
  }

  function selectSingleObject(fileName) {
    vState.selectedObjectFile = fileName;
    for (const [f, mesh] of Object.entries(singlePartMeshes)) mesh.visible = (f === fileName);
    const pm = partMetaList.find((p) => p.file === fileName) || partMetaList[0];
    pFileTitle.textContent = pm.file;
    pModelMeta.textContent = pm.dims;
    renderPartsPanel();
  }

  function switchPluginTab(tab) {
    vState.tab = tab;
    pTabObjects.classList.toggle('active', tab === 'objects');
    pTabWalkthrough.classList.toggle('active', tab === 'walkthrough');
    pTabPlate.classList.toggle('active', tab === 'plate');

    objectsGroup.visible = (tab === 'objects');
    walkthroughGroup.visible = (tab === 'walkthrough');
    plateGroup.visible = (tab === 'plate' && vState.platePacked);

    wkScrubber.classList.toggle('hidden', tab !== 'walkthrough');
    wkStepCard.classList.toggle('hidden', tab !== 'walkthrough' || !pAnnotDock.classList.contains('hidden'));

    plateSetupModal.classList.toggle('hidden', !(tab === 'plate' && !vState.platePacked));
    plateSummaryOverlay.classList.toggle('hidden', !(tab === 'plate' && vState.platePacked));
    $('p-parts-panel').classList.toggle('hidden', tab === 'plate' && !vState.platePacked);

    if (tab === 'objects') {
      selectSingleObject(vState.selectedObjectFile);
    } else if (tab === 'walkthrough') {
      pFileTitle.textContent = 'project.html';
      pModelMeta.textContent = `${vState.partCount} parts · 7 steps`;
      renderPartsPanel();
    } else {
      pFileTitle.textContent = vState.platePacked ? 'project.3mf' : 'Plate Setup';
      pModelMeta.textContent = vState.platePacked ? '256 × 256 mm · 6 objects' : 'Configure Bed';
      renderPartsPanel();
    }
  }

  pTabObjects.addEventListener('click', () => switchPluginTab('objects'));
  pTabWalkthrough.addEventListener('click', () => {
    switchPluginTab('walkthrough');
    const st = walkthroughSpec.steps[clamp(Math.round(vState.wkT), 0, 6)];
    setCamSpherical(st.cam.yaw, st.cam.pitch, st.cam.dist * 1.12, st.cam.target);
  });
  pTabPlate.addEventListener('click', () => {
    switchPluginTab('plate');
    if (vState.platePacked) setCamSpherical(-0.2, 0.68, 265, [0, 2, 0]);
  });

  btnPXray.addEventListener('click', () => {
    vState.xray = !vState.xray;
    btnPXray.classList.toggle('active', vState.xray);
  });

  $('wk-prev').addEventListener('click', () => { vState.wkTargetT = clamp(Math.round(vState.wkTargetT) - 1, 0, 6); });
  $('wk-next').addEventListener('click', () => { vState.wkTargetT = clamp(Math.round(vState.wkTargetT) + 1, 0, 6); });
  document.querySelectorAll('.wk-dot').forEach((d) => {
    d.addEventListener('click', () => { vState.wkTargetT = Number(d.dataset.step || 0); });
  });

  const tmpProj = new THREE.Vector3();
  function projectWorldToPlugin(worldArr) {
    tmpProj.set(worldArr[0], worldArr[1], worldArr[2]);
    tmpProj.project(camera);
    if (tmpProj.z > 1) return null;
    const w = pluginPane.clientWidth || 1;
    const h = pluginPane.clientHeight || 1;
    const x = (tmpProj.x * 0.5 + 0.5) * w;
    const y = (-tmpProj.y * 0.5 + 0.5) * h;
    const r = pluginPane.getBoundingClientRect();
    const sr = deckShell.getBoundingClientRect();
    return { x, y, gx: r.left - sr.left + x, gy: r.top - sr.top + y };
  }

  function drawTetheredCallout2D(ctx, ax, ay, side, dyOffset, badge, text, accent, highlightPulse = 0) {
    ctx.save();
    ctx.font = '700 15px Inter, -apple-system, sans-serif';
    const displayStr = text || ' ';
    const textW = Math.max(40, ctx.measureText(displayStr).width);
    const badgeW = Math.max(34, badge.length * 9 + 14);
    const cardW = badgeW + textW + 28;
    const cardH = 36;
    const w = overlayCanvas.clientWidth || 600;
    const h = overlayCanvas.clientHeight || 450;

    let cardLeft = side === 'left' ? Math.max(18, ax - cardW - 56) : Math.min(w - cardW - 18, ax + 56);
    let cardTop = clamp(ay + dyOffset - cardH * 0.5, 62, h - 140);
    const attachX = (cardLeft + cardW * 0.5 < ax) ? (cardLeft + cardW) : cardLeft;
    const attachY = cardTop + cardH * 0.5;
    const shelfDir = attachX < ax ? 1 : -1;
    const elbowX = attachX + shelfDir * 26;

    // Optional shockwave / recall pulse ring on 3D surface!
    if (highlightPulse > 0) {
      const rWave = 12 + highlightPulse * 38;
      ctx.beginPath();
      ctx.arc(ax, ay, rWave, 0, Math.PI * 2);
      ctx.strokeStyle = accent;
      ctx.globalAlpha = Math.max(0, 1 - highlightPulse);
      ctx.lineWidth = 3.2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(elbowX, attachY);
    ctx.lineTo(attachX, attachY);
    ctx.strokeStyle = 'rgba(8, 10, 14, 0.85)';
    ctx.lineWidth = 4.6;
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(ax, ay, 9.5, 0, Math.PI * 2);
    ctx.fillStyle = accent + '40';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = accent;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(ax, ay, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = 'rgba(14, 18, 25, 0.96)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(cardLeft, cardTop, cardW, cardH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(cardLeft + 4, cardTop + 4, badgeW, cardH - 8, 5);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 12.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, cardLeft + 4 + badgeW * 0.5, cardTop + cardH * 0.5 + 0.5);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 15px Inter, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(displayStr, cardLeft + badgeW + 12, cardTop + cardH * 0.5 + 0.5);
    ctx.restore();
  }

  function render2DOverlays() {
    if (activeSlide < 2 || pluginPane.classList.contains('hidden')) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = pluginPane.clientWidth || 1;
    const h = pluginPane.clientHeight || 1;
    if (overlayCanvas.width !== Math.round(w * dpr) || overlayCanvas.height !== Math.round(h * dpr)) {
      overlayCanvas.width = Math.round(w * dpr);
      overlayCanvas.height = Math.round(h * dpr);
    }
    overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    overlayCtx.clearRect(0, 0, w, h);

    if (vState.ruler) {
      const pa = projectWorldToPlugin(vState.ruler.a);
      const pb = projectWorldToPlugin(vState.ruler.b);
      if (pa && pb) {
        const prog = vState.ruler.progress ?? 1;
        const ex = lerp(pa.x, pb.x, prog);
        const ey = lerp(pa.y, pb.y, prog);
        overlayCtx.save();
        overlayCtx.beginPath();
        overlayCtx.moveTo(pa.x, pa.y);
        overlayCtx.lineTo(ex, ey);
        overlayCtx.strokeStyle = 'rgba(8,10,14,0.88)';
        overlayCtx.lineWidth = 5;
        overlayCtx.stroke();
        overlayCtx.strokeStyle = '#22d3ee';
        overlayCtx.lineWidth = 2.6;
        overlayCtx.stroke();

        for (const pt of prog >= 0.98 ? [pa, pb] : [pa]) {
          overlayCtx.beginPath();
          overlayCtx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
          overlayCtx.fillStyle = '#22d3ee';
          overlayCtx.fill();
          overlayCtx.lineWidth = 2;
          overlayCtx.strokeStyle = '#ffffff';
          overlayCtx.stroke();
        }
        overlayCtx.restore();

        if (prog >= 0.98) {
          const mid = [
            (vState.ruler.a[0] + vState.ruler.b[0]) * 0.5,
            (vState.ruler.a[1] + vState.ruler.b[1]) * 0.5,
            (vState.ruler.a[2] + vState.ruler.b[2]) * 0.5,
          ];
          const pm = projectWorldToPlugin(mid);
          if (pm) drawTetheredCallout2D(overlayCtx, pm.x, pm.y, 'right', -64, 'LENGTH', vState.ruler.label, '#0ea5e9');
        }
      }
    }

    if (vState.ink3d && vState.ink3d.progress > 0.02) {
      const pts = vState.ink3d.pts;
      const maxIdx = Math.max(1, Math.round(vState.ink3d.progress * (pts.length - 1)));
      const screenPts = [];
      for (let i = 0; i <= maxIdx; i++) {
        const sp = projectWorldToPlugin(pts[i]);
        if (sp) screenPts.push(sp);
      }
      if (screenPts.length >= 2) {
        overlayCtx.save();
        overlayCtx.lineCap = 'round';
        overlayCtx.lineJoin = 'round';
        overlayCtx.beginPath();
        screenPts.forEach((p, idx) => (idx === 0 ? overlayCtx.moveTo(p.x, p.y) : overlayCtx.lineTo(p.x, p.y)));
        overlayCtx.strokeStyle = 'rgba(255, 87, 34, 0.38)';
        overlayCtx.lineWidth = 10;
        overlayCtx.stroke();
        overlayCtx.strokeStyle = '#ff6a1a';
        overlayCtx.lineWidth = 3.6;
        overlayCtx.stroke();
        overlayCtx.restore();
      }
    }

    for (const c of vState.callouts) {
      const sp = projectWorldToPlugin(c.world);
      if (sp) {
        drawTetheredCallout2D(
          overlayCtx,
          sp.x,
          sp.y,
          c.side || 'left',
          c.dy ?? -52,
          c.badge,
          c.text,
          c.color || '#ff5722',
          c.pulse || 0
        );
      }
    }
  }

  const gizmoAxesSpec = [
    { label: 'X', dir: new THREE.Vector3(1, 0, 0), color: '#ef4444' },
    { label: 'Y', dir: new THREE.Vector3(0, 0, -1), color: '#22c55e' },
    { label: 'Z', dir: new THREE.Vector3(0, 1, 0), color: '#3b82f6' },
  ];
  const invQuat = new THREE.Quaternion();
  function renderAxisGizmo() {
    if (activeSlide < 2 || pluginPane.classList.contains('hidden')) return;
    const cx = 80, cy = 80, R = 48;
    gizmoCtx.clearRect(0, 0, 160, 160);
    gizmoCtx.beginPath();
    gizmoCtx.arc(cx, cy, 64, 0, Math.PI * 2);
    gizmoCtx.fillStyle = 'rgba(13, 17, 24, 0.82)';
    gizmoCtx.fill();
    gizmoCtx.lineWidth = 2;
    gizmoCtx.strokeStyle = 'rgba(255,255,255,0.12)';
    gizmoCtx.stroke();

    invQuat.copy(camera.quaternion).invert();
    const items = gizmoAxesSpec.map((ax) => {
      const v = ax.dir.clone().applyQuaternion(invQuat);
      return { label: ax.label, color: ax.color, x: cx + v.x * R, y: cy - v.y * R, z: v.z };
    }).sort((a, b) => a.z - b.z);

    for (const it of items) {
      gizmoCtx.beginPath();
      gizmoCtx.moveTo(cx, cy);
      gizmoCtx.lineTo(it.x, it.y);
      gizmoCtx.strokeStyle = it.color;
      gizmoCtx.lineWidth = 4.2;
      gizmoCtx.stroke();

      gizmoCtx.beginPath();
      gizmoCtx.roundRect(it.x - 12, it.y - 12, 24, 24, 6);
      gizmoCtx.fillStyle = it.color;
      gizmoCtx.fill();

      gizmoCtx.fillStyle = '#ffffff';
      gizmoCtx.font = '800 14px "JetBrains Mono", monospace';
      gizmoCtx.textAlign = 'center';
      gizmoCtx.textBaseline = 'middle';
      gizmoCtx.fillText(it.label, it.x, it.y + 0.5);
    }
  }

  // ==========================================================================
  // 5. Beats, Gated Next Button (#5) & Simulated Cursor Helpers
  // ==========================================================================
  const cursorPos = { x: 600, y: 400 };

  function setNextLocked(locked, pct = 0) {
    btnNext.disabled = locked;
    btnNext.classList.toggle('is-disabled', locked);
    btnNextProg.style.width = `${clamp(pct, 0, 100)}%`;
  }

  function setBeats(beatTexts) {
    beatList.innerHTML = '';
    beatTexts.forEach((txt, i) => {
      const el = document.createElement('div');
      el.className = 'beat-item' + (i === 0 ? ' active' : '');
      el.innerHTML = `<span class="beat-num">${i + 1}</span><span>${txt}</span>`;
      beatList.appendChild(el);
    });
  }

  function activateBeat(activeIdx) {
    Array.from(beatList.children).forEach((el, i) => {
      el.classList.toggle('done', i < activeIdx);
      el.classList.toggle('active', i === activeIdx);
      const numEl = el.querySelector('.beat-num');
      if (numEl) numEl.textContent = i < activeIdx ? '✓' : String(i + 1);
    });
  }

  function getElCenterInShell(el) {
    if (!el) return { x: cursorPos.x, y: cursorPos.y };
    const r = el.getBoundingClientRect();
    const sr = deckShell.getBoundingClientRect();
    return { x: r.left - sr.left + r.width * 0.5, y: r.top - sr.top + r.height * 0.5 };
  }

  function setCursorXY(x, y) {
    cursorPos.x = x;
    cursorPos.y = y;
    simCursor.style.left = `${x}px`;
    simCursor.style.top = `${y}px`;
  }

  function spawnRipple(x, y, doubleRing = false) {
    const r1 = document.createElement('div');
    r1.className = 'sim-ripple';
    r1.style.left = `${x}px`;
    r1.style.top = `${y}px`;
    simCursorLayer.appendChild(r1);
    setTimeout(() => r1.remove(), 650);

    if (doubleRing) {
      setTimeout(() => {
        const r2 = document.createElement('div');
        r2.className = 'sim-ripple';
        r2.style.left = `${x}px`;
        r2.style.top = `${y}px`;
        simCursorLayer.appendChild(r2);
        setTimeout(() => r2.remove(), 650);
      }, 140);
    }
  }

  function setCursorBadge(text) {
    if (!text) simCursorBadge.classList.add('hidden');
    else {
      simCursorBadge.textContent = text;
      simCursorBadge.classList.remove('hidden');
    }
  }

  function showPluginToast(msg) {
    if (!msg) pluginToast.classList.add('hidden');
    else {
      pluginToast.textContent = msg;
      pluginToast.classList.remove('hidden');
    }
  }

  function showAiWorking(title, sub) {
    if (!title) {
      aiWorkingCard.classList.add('hidden');
    } else {
      aiWorkingTitle.textContent = title;
      aiWorkingSub.textContent = sub || '';
      aiWorkingCard.classList.remove('hidden');
    }
  }

  function appendChatMsg(role, htmlContent) {
    const wrap = document.createElement('div');
    wrap.className = `chat-msg ${role}`;
    const roleEl = document.createElement('div');
    roleEl.className = 'chat-role';
    roleEl.textContent = role === 'user' ? 'You' : 'Antigravity';
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.innerHTML = htmlContent;
    wrap.appendChild(roleEl);
    wrap.appendChild(bubble);
    agyMessages.appendChild(wrap);
    agyMessages.scrollTop = agyMessages.scrollHeight;
    return bubble;
  }

  function showStoryMode() {
    storyWindow.classList.remove('hidden');
    demoWindow.classList.add('hidden');
    skillWindow.classList.add('hidden');
  }

  function showChatInDemoWindow() {
    storyWindow.classList.add('hidden');
    demoWindow.classList.remove('hidden');
    skillWindow.classList.add('hidden');
    agyOnlyView.classList.remove('hidden');
    pluginPane.classList.add('hidden');
    demoWindowTitle.textContent = 'Antigravity — Conversation';
  }

  function showPluginInDemoWindow() {
    storyWindow.classList.add('hidden');
    demoWindow.classList.remove('hidden');
    skillWindow.classList.add('hidden');
    agyOnlyView.classList.add('hidden');
    pluginPane.classList.remove('hidden');
    demoWindowTitle.textContent = '3D Printing Project Viewer — utility-blade-edc';
    mountRendererTo(webglStage);
  }

  function showSkillMode() {
    storyWindow.classList.add('hidden');
    demoWindow.classList.add('hidden');
    skillWindow.classList.remove('hidden');
  }

  // ==========================================================================
  // 6. Seven Slides (0: Cover/Install, 1: Why Story, 2..6: 5 Live Workflow Steps)
  // ==========================================================================
  // ==========================================================================
  // 5B. Complex Parametric CAD Canvas Renderer (Slide 1)
  // ==========================================================================
  const cadSimState = {
    outerProg: 0,
    showDim1: false,
    innerProg: 0,
    extrudeProg: 0,
    cutProg: 0,
    filletErr: false,
    errPulse: 0,
  };

  function getCadMetrics() {
    const w = Math.max(1, cadViewportWrap.clientWidth);
    const h = Math.max(1, cadViewportWrap.clientHeight);
    const scale = Math.min(w / 132, h / 98);
    const cx = w * 0.50;
    const cy = h * 0.61;
    return { w, h, scale, cx, cy };
  }

  function cadIsoToLocal(x, y, z) {
    const { scale, cx, cy } = getCadMetrics();
    const cos30 = 0.8660254;
    const sin30 = 0.5;
    return {
      x: cx + (x - y) * cos30 * scale,
      y: cy + (x + y) * sin30 * scale - z * 1.15 * scale,
    };
  }

  function cadIsoToShell(x, y, z) {
    const loc = cadIsoToLocal(x, y, z);
    const vr = cadViewportWrap.getBoundingClientRect();
    const sr = deckShell.getBoundingClientRect();
    return { x: vr.left - sr.left + loc.x, y: vr.top - sr.top + loc.y };
  }

  function setCadToolActive(toolId, isErr = false) {
    document.querySelectorAll('.cad-tbtn').forEach((b) => {
      b.classList.remove('active', 'err-active');
    });
    if (toolId) {
      const el = $(toolId);
      if (el) el.classList.add(isErr ? 'err-active' : 'active');
    }
  }

  function renderCadWorkbench() {
    if (activeSlide !== 1) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { w, h } = getCadMetrics();
    if (cadSimCanvas.width !== Math.round(w * dpr) || cadSimCanvas.height !== Math.round(h * dpr)) {
      cadSimCanvas.width = Math.round(w * dpr);
      cadSimCanvas.height = Math.round(h * dpr);
    }
    const ctx = cadSimCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const P = cadIsoToLocal;
    const poly = (pts, close = true) => {
      ctx.beginPath();
      pts.forEach((pt, i) => {
        const s = P(pt[0], pt[1], pt[2] || 0);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      if (close) ctx.closePath();
    };

    // 1. Isometric Millimeter Grid on Z = 0
    ctx.lineWidth = 1;
    for (let gx = -50; gx <= 50; gx += 10) {
      ctx.strokeStyle = gx === 0 ? 'rgba(34, 197, 94, 0.40)' : 'rgba(148, 163, 184, 0.10)';
      poly([[gx, -35, 0], [gx, 35, 0]], false);
      ctx.stroke();
    }
    for (let gy = -30; gy <= 30; gy += 10) {
      ctx.strokeStyle = gy === 0 ? 'rgba(239, 68, 68, 0.40)' : 'rgba(148, 163, 184, 0.10)';
      poly([[-55, gy, 0], [55, gy, 0]], false);
      ctx.stroke();
    }

    // Translucent XY Datum Plane
    poly([[-46, -24, 0], [46, -24, 0], [46, 24, 0], [-46, 24, 0]], true);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.04)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Origin Z-Axis
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.55)';
    poly([[0, 0, 0], [0, 0, 22]], false);
    ctx.stroke();

    const zH = 8.2 * cadSimState.extrudeProg;

    // 2. Extruded 3D B-Rep Solid Block (when extrudeProg > 0)
    if (cadSimState.extrudeProg > 0.01) {
      const x0 = -39.8, x1 = 39.8, y0 = -18.0, y1 = 18.0;
      poly([[x1, y0, 0], [x1, y1, 0], [x1, y1, zH], [x1, y0, zH]], true);
      ctx.fillStyle = '#243247';
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      poly([[x0, y1, 0], [x1, y1, 0], [x1, y1, zH], [x0, y1, zH]], true);
      ctx.fillStyle = '#1b2638';
      ctx.fill();
      ctx.stroke();

      poly([[x0, y0, zH], [x1, y0, zH], [x1, y1, zH], [x0, y1, zH]], true);
      ctx.fillStyle = '#33445c';
      ctx.fill();
      ctx.stroke();

      if (cadSimState.extrudeProg < 0.99) {
        const bPt = P(0, 0, zH);
        const tPt = P(0, 0, zH + 13);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(bPt.x, bPt.y);
        ctx.lineTo(tPt.x, tPt.y);
        ctx.stroke();
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.moveTo(tPt.x, tPt.y - 6);
        ctx.lineTo(tPt.x - 6, tPt.y + 5);
        ctx.lineTo(tPt.x + 6, tPt.y + 5);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = 'rgba(12, 17, 26, 0.92)';
        ctx.fillRect(tPt.x + 10, tPt.y - 11, 86, 20);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1;
        ctx.strokeRect(tPt.x + 10, tPt.y - 11, 86, 20);
        ctx.fillStyle = '#fde68a';
        ctx.font = '700 11px "JetBrains Mono", monospace';
        ctx.fillText(`d4 = ${zH.toFixed(1)} mm`, tPt.x + 15, tPt.y + 3);
      }
    }

    // 3. Boolean Pocket Cut on Top Face (when cutProg > 0)
    if (cadSimState.cutProg > 0.05) {
      const cz = zH;
      const depth = 3.8 * cadSimState.cutProg;
      poly([[-24, -9.6, cz - depth], [39.8, -9.6, cz - depth], [39.8, 9.6, cz - depth], [-24, 9.6, cz - depth]], true);
      ctx.fillStyle = '#131c29';
      ctx.fill();
      poly([[-24, -9.6, cz], [-24, 9.6, cz], [-24, 9.6, cz - depth], [-24, -9.6, cz - depth]], true);
      ctx.fillStyle = '#1b2636';
      ctx.fill();
      poly([[-24, -9.6, cz], [39.8, -9.6, cz], [39.8, -9.6, cz - depth], [-24, -9.6, cz - depth]], true);
      ctx.fillStyle = '#202d40';
      ctx.fill();
      poly([[-24, -9.6, cz], [39.8, -9.6, cz], [39.8, 9.6, cz], [-24, 9.6, cz]], true);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      for (const [hx, hy] of [[-31, 0], [26, -13.5]]) {
        const hp = P(hx, hy, cz);
        ctx.beginPath();
        ctx.ellipse(hp.x, hp.y, 5.5, 3.3, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#0d131d';
        ctx.fill();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }

    // 4. 2D Sketch1 Outer Profile & Dimensions
    if (cadSimState.outerProg > 0.01) {
      const p = cadSimState.outerProg;
      const x1 = lerp(-39.8, 39.8, p);
      const y1 = lerp(-18.0, 18.0, p);
      const skZ = zH + 0.05;
      const corners = [[-39.8, -18.0, skZ], [x1, -18.0, skZ], [x1, y1, skZ], [-39.8, y1, skZ]];
      poly(corners, true);
      ctx.strokeStyle = cadSimState.extrudeProg > 0.2 ? 'rgba(56, 189, 248, 0.45)' : '#38bdf8';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      if (cadSimState.extrudeProg < 0.2) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
        ctx.lineWidth = 1.1;
        poly([corners[0], corners[2]], false);
        ctx.stroke();
        ctx.restore();
      }

      for (const c of corners) {
        const sp = P(c[0], c[1], c[2]);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(sp.x - 3, sp.y - 3, 6, 6);
      }

      if (cadSimState.showDim1) {
        const dA = P(-39.8, 23.5, 0);
        const dB = P(39.8, 23.5, 0);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(dA.x, dA.y);
        ctx.lineTo(dB.x, dB.y);
        ctx.stroke();
        const mx = (dA.x + dB.x) * 0.5, my = (dA.y + dB.y) * 0.5;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(mx - 44, my - 9, 88, 18);
        ctx.strokeStyle = '#38bdf8';
        ctx.strokeRect(mx - 44, my - 9, 88, 18);
        ctx.fillStyle = '#bae6fd';
        ctx.font = '700 10.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('d1 = 79.60 mm', mx, my + 3.5);

        const wA = P(-45.5, -18.0, 0);
        const wB = P(-45.5, 18.0, 0);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
        ctx.beginPath();
        ctx.moveTo(wA.x, wA.y);
        ctx.lineTo(wB.x, wB.y);
        ctx.stroke();
        const wx = (wA.x + wB.x) * 0.5 - 14, wy = (wA.y + wB.y) * 0.5;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(wx - 40, wy - 9, 80, 18);
        ctx.strokeStyle = '#38bdf8';
        ctx.strokeRect(wx - 40, wy - 9, 80, 18);
        ctx.fillStyle = '#bae6fd';
        ctx.fillText('36.00 mm', wx, wy + 3.5);
        ctx.textAlign = 'start';
      }
    }

    // 5. Sketch2 Inner Blade Slot & Notch Lugs
    if (cadSimState.innerProg > 0.01 && cadSimState.cutProg < 0.8) {
      const skZ = zH + 0.1;
      const innerPts = [
        [-24, -9.6, skZ],
        [39.8, -9.6, skZ],
        [39.8, 9.6, skZ],
        [14.0, 9.6, skZ],
        [14.0, 6.2, skZ],
        [8.0, 6.2, skZ],
        [8.0, 9.6, skZ],
        [-24, 9.6, skZ],
      ];
      const count = Math.max(2, Math.ceil(cadSimState.innerProg * innerPts.length));
      poly(innerPts.slice(0, count), count === innerPts.length);
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 1.8;
      ctx.stroke();
      for (let i = 0; i < count; i++) {
        const sp = P(innerPts[i][0], innerPts[i][1], skZ);
        ctx.fillStyle = '#22d3ee';
        ctx.fillRect(sp.x - 2.5, sp.y - 2.5, 5, 5);
      }
    }

    // 6. Sketch3 Undercut Rail + Fillet1 Solver Conflict Highlight
    if (cadSimState.filletErr) {
      const pulse = 0.55 + 0.45 * Math.sin(cadSimState.errPulse * 10);
      const cz = zH + 0.15;
      ctx.save();
      ctx.strokeStyle = `rgba(244, 63, 94, ${0.65 + 0.35 * pulse})`;
      ctx.lineWidth = 3.2;
      poly([[-24, -9.6, cz], [39.8, -9.6, cz], [39.8, 9.6, cz], [-24, 9.6, cz]], true);
      ctx.stroke();

      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 1.8;
      poly([[6, -9.6, cz], [18, 9.6, cz], [32, -9.6, cz]], false);
      ctx.stroke();
      ctx.setLineDash([]);

      const ePt = P(12, -9.6, cz);
      ctx.fillStyle = 'rgba(127, 29, 29, 0.95)';
      ctx.fillRect(ePt.x - 62, ePt.y - 34, 138, 22);
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(ePt.x - 62, ePt.y - 34, 138, 22);
      ctx.fillStyle = '#fecdd3';
      ctx.font = '800 10.5px "JetBrains Mono", monospace';
      ctx.fillText('! R1.20 SELF-INTERSECT', ePt.x - 56, ePt.y - 19);
      ctx.restore();
    }
  }

  const inkLoopWorldPts = [];
  for (let k = 0; k <= 24; k++) {
    const ang = -Math.PI * 0.65 + (k / 24) * Math.PI * 1.95;
    inkLoopWorldPts.push([60.5 + Math.cos(ang) * 7.2, 15.35, -3.2 + Math.sin(ang) * 4.2]);
  }

  const SLIDES = [
    // ------------------------------------------------------------------------
    // SLIDE 0: PRODUCT COVER, GITHUB INSTALL & ROTATING UTILITY BLADE EDC (#1, #2)
    // ------------------------------------------------------------------------
    {
      id: 0,
      duration: 0,
      setup() {
        mountRendererTo(intro3dSlot);
        objectsGroup.visible = false;
        plateGroup.visible = false;
        walkthroughGroup.visible = true;
        vState.partCount = 6;
        vState.v1BeforeMode = false;
        vState.upgradeAnimProgress = -1;
        vState.xray = false;
        vState.hiddenParts.clear();
        vState.wkT = 5.0;
        vState.wkTargetT = 5.0;
        evaluateWalkthroughPose();
        applyImmediateCamera(0.65, 0.46, 145, [42, 8, 0]);
      },
      tick(t) {
        setCamSpherical(0.65 + t * 0.22, 0.46, 145, [42, 8, 0]);
      },
    },

    // ------------------------------------------------------------------------
    // SLIDE 1: WHY AGY-3D-PRINT? COMPLEX PARAMETRIC CAD WORKBENCH GRIND
    // ------------------------------------------------------------------------
    {
      id: 1,
      duration: 12.2,
      badge: 'WHY AGY-3D-PRINT',
      heading: 'Everyday Sparks Fade When CAD Takes Hours.',
      desc: 'You get a sudden idea for a useful 3D print—until you watch an hour and a half vanish into sketch constraints, extrusions, and solver errors, and abandon the idea.',
      beats: [
        '00:00 -> 00:40 · “Quick 10-min idea” turns into tedious 2D constraints',
        '00:40 -> 01:25 hrs · Extrude 1 rough block, hit red fillet solver errors',
        '85 mins wasted on 1 of 6 parts -> Spark dies (vs ~3 mins with AI)',
      ],
      nextLabel: 'Next: Describe Your Idea',
      setup(ctx) {
        showStoryMode();
        simCursor.classList.remove('hidden');
        simWheelWidget.classList.add('hidden');
        setCursorBadge(null);

        cadSimState.outerProg = 0;
        cadSimState.showDim1 = false;
        cadSimState.innerProg = 0;
        cadSimState.extrudeProg = 0;
        cadSimState.cutProg = 0;
        cadSimState.filletErr = false;
        cadSimState.errPulse = 0;

        cadClockPill.textContent = '0 / 6 PARTS';
        cadClockPill.classList.remove('danger');
        cadTimeStage.className = 'cad-time-stage';
        cadBigClock.textContent = '00:00';
        cadBigUnit.textContent = 'min';
        cadStoryPhase.textContent = 'INITIAL SPARK';
        cadStoryQuote.textContent = '“Just a quick pocket blade holder — 10 mins max.”';
        cadTimeBarFill.style.width = '0%';
        cadPartsRatio.textContent = '0 / 6 PARTS';

        cadModeLbl.textContent = 'ACTIVE: SKETCH PLANE XY';
        cadDofLbl.textContent = 'Unconstrained';
        cadDofLbl.classList.remove('err');
        cadErrorBanner.classList.add('hidden');
        cadTakeoverCard.classList.add('hidden');
        setCadToolActive('cad-t-sketch');

        ['ct-sk1', 'ct-sk2', 'ct-ext1', 'ct-cut1', 'ct-sk3', 'ct-fil1'].forEach((id) => $(id)?.classList.add('hidden'));
        ['cts-1', 'cts-2', 'cts-3', 'cts-4', 'cts-5', 'cts-6'].forEach((id) => {
          const el = $(id);
          if (el) el.className = 'ct-step';
        });
        const sk1Tag = $('ct-sk1-tag');
        if (sk1Tag) { sk1Tag.className = 'ct-tag warn'; sk1Tag.textContent = '14 DOF'; }

        ciD1.textContent = '--';
        ciD2.textContent = '--';
        ciD3.textContent = '--';
        ciD4.textContent = '--';
        ciFillet.textContent = '--';
        ciSolverBox.className = 'cad-insp-status';
        ciSolverBox.textContent = 'Solver: Select 2D tool';
        ctPartsDone.textContent = 'Completed: 0 / 6 (0%)';
        cadCoords.textContent = 'X: 0.00  Y: 0.00  Z: 0.00 mm';

        const vp = getElCenterInShell(cadViewportWrap);
        setCursorXY(vp.x, vp.y + 40);
        activateBeat(0);
        ctx.flags = {};
        renderCadWorkbench();
      },
      tick(t, ctx) {
        const f = ctx.flags;

        // Dramatic narrative clock climbing 00:00 -> 01:25 hrs over 0..8.2s
        const mins = Math.min(85, Math.floor(clamp(t / 8.0, 0, 1) * 85));
        const hh = String(Math.floor(mins / 60)).padStart(2, '0');
        const mm = String(mins % 60).padStart(2, '0');
        cadBigClock.textContent = `${hh}:${mm}`;
        cadBigUnit.textContent = mins >= 60 ? 'hrs' : 'min';
        cadTimeBarFill.style.width = `${clamp((mins / 85) * 100, 0, 100)}%`;

        if (mins < 22) {
          cadTimeStage.className = 'cad-time-stage';
          cadStoryPhase.textContent = 'INITIAL SPARK';
          cadStoryQuote.textContent = '“Just a quick pocket blade holder — 10 mins max.”';
        } else if (mins < 48) {
          cadTimeStage.className = 'cad-time-stage stage-warn';
          cadStoryPhase.textContent = 'TEDIOUS SKETCHING';
          cadStoryQuote.textContent = '“30+ mins in… still typing sketch dimensions & fixing DOF.”';
        } else if (mins < 72) {
          cadTimeStage.className = 'cad-time-stage stage-late';
          cadStoryPhase.textContent = 'LOSING STEAM';
          cadStoryQuote.textContent = '“Nearly an hour gone — and I only have 1 rough base block.”';
        } else {
          cadTimeStage.className = 'cad-time-stage stage-danger';
          cadClockPill.classList.add('danger');
          cadStoryPhase.textContent = 'FRUSTRATION PEAKS';
          cadStoryQuote.textContent = '“1 hr 25 min wasted. Fillet broke. 5 parts still unbuilt.”';
        }

        if (t < 0.6) {
          const u = easeOutCubic(t / 0.55);
          const vp = getElCenterInShell(cadViewportWrap);
          const btn = getElCenterInShell($('cad-t-rect'));
          setCursorXY(lerp(vp.x, btn.x, u), lerp(vp.y, btn.y, u));
        }
        if (t >= 0.6 && !f.rectTool) {
          f.rectTool = true;
          const btn = getElCenterInShell($('cad-t-rect'));
          spawnRipple(btn.x, btn.y);
          setCadToolActive('cad-t-rect');
          setCursorBadge('2-Pt Rect');
          cadModeLbl.textContent = 'SKETCH 1: OUTER PROFILE';
          $('ct-sk1')?.classList.remove('hidden');
          $('cts-1')?.classList.add('on');
          ciSolverBox.textContent = 'Solver: 4 under-constrained lines';
        }
        if (t >= 0.7 && t < 1.9) {
          const u = easeOutCubic((t - 0.7) / 1.15);
          cadSimState.outerProg = u;
          const curPt = cadIsoToShell(lerp(-39.8, 39.8, u), lerp(-18.0, 18.0, u), 0);
          setCursorXY(curPt.x, curPt.y);
          cadCoords.textContent = `X: ${lerp(-39.8, 39.8, u).toFixed(2)}  Y: ${lerp(-18.0, 18.0, u).toFixed(2)}  Z: 0.00 mm`;
        }
        if (t >= 1.9 && !f.dim1) {
          f.dim1 = true;
          cadSimState.outerProg = 1;
          cadSimState.showDim1 = true;
          const curPt = cadIsoToShell(39.8, 18.0, 0);
          spawnRipple(curPt.x, curPt.y);
          setCursorBadge('d1 = 79.60 mm');
          ciD1.textContent = '79.60 mm';
          ciD2.textContent = '36.00 mm';
          const sk1Tag = $('ct-sk1-tag');
          if (sk1Tag) { sk1Tag.className = 'ct-tag ok'; sk1Tag.textContent = '0 DOF'; }
          cadDofLbl.textContent = '2 Constraints';
        }

        if (t >= 2.2 && t < 2.7) {
          const u = easeOutCubic((t - 2.2) / 0.45);
          const p0 = cadIsoToShell(39.8, 18.0, 0);
          const btn = getElCenterInShell($('cad-t-line'));
          setCursorXY(lerp(p0.x, btn.x, u), lerp(p0.y, btn.y, u));
        }
        if (t >= 2.7 && !f.lineTool) {
          f.lineTool = true;
          const btn = getElCenterInShell($('cad-t-line'));
          spawnRipple(btn.x, btn.y);
          setCadToolActive('cad-t-line');
          setCursorBadge('Polyline');
          cadModeLbl.textContent = 'SKETCH 2: BLADE CHANNEL';
          cadDofLbl.textContent = '8 DOF Remaining';
          $('ct-sk2')?.classList.remove('hidden');
          $('cts-2')?.classList.add('on');
        }
        if (t >= 2.8 && t < 4.2) {
          const u = clamp((t - 2.8) / 1.35, 0, 1);
          cadSimState.innerProg = u;
          const wayPts = [[-24, -9.6], [39.8, -9.6], [39.8, 9.6], [14, 9.6], [11, 6.2], [-24, 9.6]];
          const segF = u * (wayPts.length - 1);
          const idx = Math.min(wayPts.length - 2, Math.floor(segF));
          const lf = segF - idx;
          const wx = lerp(wayPts[idx][0], wayPts[idx + 1][0], lf);
          const wy = lerp(wayPts[idx][1], wayPts[idx + 1][1], lf);
          const sp = cadIsoToShell(wx, wy, 0);
          setCursorXY(sp.x, sp.y);
          setCursorBadge('Snap Vertex');
          ciD3.textContent = '19.20 mm';
          cadCoords.textContent = `X: ${wx.toFixed(2)}  Y: ${wy.toFixed(2)}  Z: 0.00 mm`;
        }

        if (t >= 4.3 && t < 4.8) {
          activateBeat(1);
          const u = easeOutCubic((t - 4.3) / 0.45);
          const p0 = cadIsoToShell(-24, 9.6, 0);
          const btn = getElCenterInShell($('cad-t-extrude'));
          setCursorXY(lerp(p0.x, btn.x, u), lerp(p0.y, btn.y, u));
        }
        if (t >= 4.8 && !f.extTool) {
          f.extTool = true;
          const btn = getElCenterInShell($('cad-t-extrude'));
          spawnRipple(btn.x, btn.y);
          setCadToolActive('cad-t-extrude');
          setCursorBadge('Extrude');
          cadModeLbl.textContent = 'SOLID: EXTRUDE (+8.2 mm)';
          $('ct-ext1')?.classList.remove('hidden');
          $('cts-3')?.classList.add('on');
        }
        if (t >= 4.9 && t < 5.8) {
          const u = easeOutCubic((t - 4.9) / 0.85);
          cadSimState.extrudeProg = u;
          const hPt = cadIsoToShell(0, 0, u * 8.2 + 10);
          setCursorXY(hPt.x, hPt.y);
          setCursorBadge(`Pull +${(u * 8.2).toFixed(1)} mm`);
          ciD4.textContent = `${(u * 8.2).toFixed(2)} mm`;
          ctPartsDone.textContent = 'Completed: 1 / 6 (16%)';
          cadPartsRatio.textContent = '1 / 6 PARTS';
          cadClockPill.textContent = '1 / 6 PARTS';
        }
        if (t >= 5.8 && !f.cutTool) {
          f.cutTool = true;
          cadSimState.extrudeProg = 1;
          const btn = getElCenterInShell($('cad-t-cut'));
          setCursorXY(btn.x, btn.y);
          spawnRipple(btn.x, btn.y);
          setCadToolActive('cad-t-cut');
          setCursorBadge('Boolean Cut');
          cadModeLbl.textContent = 'MODIFY: BOOLEAN POCKET CUT';
          $('ct-cut1')?.classList.remove('hidden');
          $('cts-4')?.classList.add('on');
        }
        if (t >= 5.9 && t < 6.5) {
          cadSimState.cutProg = easeOutCubic((t - 5.9) / 0.55);
        }

        if (t >= 6.5 && t < 7.0) {
          const u = easeOutCubic((t - 6.5) / 0.45);
          const b0 = getElCenterInShell($('cad-t-cut'));
          const b1 = getElCenterInShell($('cad-t-fillet'));
          setCursorXY(lerp(b0.x, b1.x, u), lerp(b0.y, b1.y, u));
        }
        if (t >= 7.0 && !f.filTool) {
          f.filTool = true;
          cadSimState.cutProg = 1;
          const b1 = getElCenterInShell($('cad-t-fillet'));
          spawnRipple(b1.x, b1.y);
          setCadToolActive('cad-t-fillet', true);
          ciFillet.textContent = 'R 1.20 mm';
          const edgePt = cadIsoToShell(-8, 9.6, 8.2);
          setCursorXY(edgePt.x, edgePt.y);
          spawnRipple(edgePt.x, edgePt.y, true);
          setCursorBadge('Compute Failed');

          cadSimState.filletErr = true;
          cadModeLbl.textContent = 'SOLVER HALTED: 4 CONFLICTS';
          cadDofLbl.textContent = 'Over-Constrained';
          cadDofLbl.classList.add('err');
          $('ct-sk3')?.classList.remove('hidden');
          $('ct-fil1')?.classList.remove('hidden');
          $('cts-5')?.classList.add('err');
          $('cts-6')?.classList.add('err');
          ciSolverBox.className = 'cad-insp-status err';
          ciSolverBox.textContent = 'ERROR: Self-intersecting fillet & 4 conflicting dims';
          cadErrorBanner.classList.remove('hidden');
        }
        if (t >= 7.0 && t < 8.8) {
          cadSimState.errPulse = t - 7.0;
        }

        if (t >= 8.8 && !f.takeover) {
          f.takeover = true;
          activateBeat(2);
          setCursorBadge(null);
          simCursor.classList.add('hidden');
          cadTakeoverCard.classList.remove('hidden');
        }

        renderCadWorkbench();
      },
    },

    // ------------------------------------------------------------------------
    // SLIDE 2: STEP 01 — DESCRIBE YOUR IDEA + BLADE IMAGE -> WALKTHROUGH -> OBJECTS (#4, #5)
    // ------------------------------------------------------------------------
    {
      id: 2,
      duration: 12.6,
      badge: 'STEP 01 / 05',
      heading: 'Describe Your Idea. Attach Any Reference.',
      desc: 'Drop in a photo or dimension sketch of a real-world part and say what you want. Antigravity models it step by step and sends a link to open the studio.',
      beats: [
        'Attach replaceable blade dimensions & type your idea',
        'Antigravity works step-by-step & outputs the viewer link',
        'Open Walkthrough first, then switch to Objects tab',
      ],
      nextLabel: 'Next: Preview & Measure',
      setup(ctx) {
        showChatInDemoWindow();
        agyMessages.innerHTML = '';
        agyAttachmentPreview.classList.remove('hidden');
        agyInputBox.classList.remove('typing');
        agyInputText.className = 'agy-input-text placeholder';
        agyInputText.textContent = 'Describe what you want to 3D print…';

        vState.partCount = 5;
        vState.hiddenParts.clear();
        vState.platePacked = false;
        vState.v1BeforeMode = true;
        vState.upgradeAnimProgress = -1;
        vState.xray = false;
        vState.wkT = 0;
        vState.wkTargetT = 0;
        vState.ruler = null;
        vState.circleCallout = null;
        vState.callouts = [];
        vState.ink3d = null;
        pMeasureBar.classList.add('hidden');
        pAnnotDock.classList.add('hidden');
        pPlateCount.classList.add('hidden');
        showAiWorking(null);
        showPluginToast(null);

        simCursor.classList.remove('hidden');
        simWheelWidget.classList.add('hidden');
        setCursorBadge(null);
        const inp = getElCenterInShell(agyInputBox);
        setCursorXY(inp.x - 60, inp.y);
        activateBeat(0);

        ctx.promptStr = 'I saw these replaceable utility blades as shown in the image—please design a compact, strong 3-in-1 EDC: corner knife, wire-cutting U-groove, and full-blade shovel.';
        ctx.flags = {};
      },
      tick(t, ctx) {
        const f = ctx.flags;

        // 0.2..3.1s: Type prompt with blade image attached
        if (t >= 0.2 && t < 3.1) {
          agyInputBox.classList.add('typing');
          agyInputText.className = 'agy-input-text';
          const chars = Math.floor(clamp((t - 0.2) / 2.8, 0, 1) * ctx.promptStr.length);
          agyInputText.innerHTML = `${ctx.promptStr.slice(0, chars)}<span class="typing-caret"></span>`;
          setCursorBadge('Typing…');
        }

        // 3.1s: Send message (with embedded blade dimension diagram!)
        if (t >= 3.1 && !f.sent) {
          f.sent = true;
          activateBeat(1);
          const sendPt = getElCenterInShell(agySendBtn);
          setCursorXY(sendPt.x, sendPt.y);
          spawnRipple(sendPt.x, sendPt.y);
          setCursorBadge('Enter');
          agyAttachmentPreview.classList.add('hidden');
          agyInputBox.classList.remove('typing');
          agyInputText.className = 'agy-input-text placeholder';
          agyInputText.textContent = 'Describe what you want to 3D print…';

          appendChatMsg('user', `
            <div>${ctx.promptStr}</div>
            <img src="./blade-dims.svg" alt="Blade dimensions 62 x 19 mm" class="chat-blade-img" />
          `);

          ctx.agentBubble = appendChatMsg('agent', `
            <div id="step01-agent-status"><strong>Working on your 3-in-1 Utility Blade EDC…</strong></div>
            <div id="step01-steps" class="tool-step-list">
              <div id="st-row-1" class="tool-step"><span class="step-spin"></span><span>Reading 62 × 19 mm blade &amp; dual 3.3 mm notch geometry…</span></div>
            </div>
          `);
        }

        // Step-by-step Antigravity working progression!
        if (t >= 4.4 && !f.step2) {
          f.step2 = true;
          setCursorBadge(null);
          const r1 = $('st-row-1');
          if (r1) r1.innerHTML = `<span class="ok-icon">OK</span><span>Calibrated to 62 × 19 mm blade &amp; dual 3.3 mm notches</span>`;
          const list = $('step01-steps');
          if (list) {
            list.insertAdjacentHTML('beforeend', `<div id="st-row-2" class="tool-step"><span class="step-spin"></span><span>Modeling 5 support-free STL parts flat on Z = 0…</span></div>`);
            agyMessages.scrollTop = agyMessages.scrollHeight;
          }
        }

        if (t >= 5.7 && !f.step3) {
          f.step3 = true;
          const r2 = $('st-row-2');
          if (r2) r2.innerHTML = `<span class="ok-icon">OK</span><span>Exported 5 watertight STL parts flat on Z = 0</span>`;
          const list = $('step01-steps');
          if (list) {
            list.insertAdjacentHTML('beforeend', `<div id="st-row-3" class="tool-step"><span class="step-spin"></span><span>Building 3D walkthrough &amp; verifying 0 collisions…</span></div>`);
            agyMessages.scrollTop = agyMessages.scrollHeight;
          }
        }

        if (t >= 7.0 && !f.doneWork) {
          f.doneWork = true;
          const r3 = $('st-row-3');
          if (r3) r3.innerHTML = `<span class="ok-icon">OK</span><span>Verified 0 manifold errors &amp; 0 assembly collisions</span>`;
          const hdr = $('step01-agent-status');
          if (hdr) hdr.innerHTML = `<strong>Done! Your 3-in-1 Utility Blade EDC is ready:</strong>`;
          if (ctx.agentBubble) {
            ctx.agentBubble.insertAdjacentHTML('beforeend', `
              <button type="button" id="chat-open-sidecar-pill" class="sidecar-launch-pill">
                <span>Open 3D Printing Project Viewer</span>
                <span>-&gt;</span>
              </button>
            `);
            ctx.pillEl = $('chat-open-sidecar-pill');
            agyMessages.scrollTop = agyMessages.scrollHeight;
          }
        }

        // 7.2..8.3s: Glide cursor to plugin link & click -> Opens WALKTHROUGH first!
        if (t >= 7.2 && t < 8.3 && ctx.pillEl) {
          activateBeat(2);
          const u = easeOutCubic((t - 7.2) / 1.0);
          const sendPt = getElCenterInShell(agySendBtn);
          const tgt = getElCenterInShell(ctx.pillEl);
          setCursorXY(lerp(sendPt.x, tgt.x, u), lerp(sendPt.y, tgt.y, u));
          if (u > 0.7) {
            ctx.pillEl.classList.add('sim-hover');
            setCursorBadge('Click Link');
          }
        }

        if (t >= 8.3 && !f.openedWk) {
          f.openedWk = true;
          const tgt = getElCenterInShell(ctx.pillEl);
          spawnRipple(tgt.x, tgt.y, true);
          setCursorBadge(null);

          showPluginInDemoWindow();
          vState.wkT = 0;
          vState.wkTargetT = 0;
          switchPluginTab('walkthrough');
          applyImmediateCamera(0.62, 0.48, 148, [39, 8, 0]);
          showPluginToast('Opened in Walkthrough View');
        }

        if (t >= 8.4 && t < 10.5) {
          const u = (t - 8.4) / 2.1;
          setCamSpherical(0.62 + u * 0.28, 0.48, 148, [39, 8, 0]);
        }

        // 10.5..11.6s: Wait a moment, then user clicks Objects tab!
        if (t >= 10.5 && t < 11.6) {
          const u = easeOutCubic((t - 10.5) / 1.0);
          const vp = getElCenterInShell(pluginPane);
          const objTab = getElCenterInShell(pTabObjects);
          setCursorXY(lerp(vp.x, objTab.x, u), lerp(vp.y + 40, objTab.y, u));
          if (u > 0.75) setCursorBadge('Click Objects');
        }

        if (t >= 11.6 && !f.clickedObj) {
          f.clickedObj = true;
          const objTab = getElCenterInShell(pTabObjects);
          spawnRipple(objTab.x, objTab.y);
          setCursorBadge(null);
          showPluginToast(null);
          switchPluginTab('objects');
          selectSingleObject('01_lower_edc_frame.stl');
          applyImmediateCamera(0.58, 0.50, 134, [0, 4, 0]);
        }
      },
    },

    // ------------------------------------------------------------------------
    // SLIDE 3: STEP 02 — PREVIEW VIA OBJECT LIST & MEASURE LENGTH (#6, #5)
    // ------------------------------------------------------------------------
    {
      id: 3,
      duration: 10.6,
      badge: 'STEP 02 / 05',
      heading: 'Preview Every Part & Measure Length.',
      desc: 'Click through the Object List to inspect each printable STL part on the build plate, then snap exact millimeter lengths with the 3D ruler.',
      beats: [
        'Switch parts in Object List to preview each STL',
        'Open Measure tool & snap 2-point part length',
      ],
      nextLabel: 'Next: Assemble & Test',
      setup(ctx) {
        showPluginInDemoWindow();
        vState.partCount = 5;
        vState.hiddenParts.clear();
        vState.platePacked = false;
        vState.v1BeforeMode = true;
        vState.upgradeAnimProgress = -1;
        vState.xray = false;
        vState.ruler = null;
        vState.circleCallout = null;
        vState.callouts = [];
        vState.ink3d = null;
        pMeasureBar.classList.add('hidden');
        pAnnotDock.classList.add('hidden');
        btnPMeasure.classList.remove('active');
        showAiWorking(null);
        showPluginToast(null);

        switchPluginTab('objects');
        selectSingleObject('01_lower_edc_frame.stl');
        applyImmediateCamera(0.58, 0.50, 132, [0, 4, 0]);

        simCursor.classList.remove('hidden');
        simWheelWidget.classList.add('hidden');
        setCursorBadge(null);
        const vp = getElCenterInShell(pluginPane);
        setCursorXY(vp.x, vp.y);
        activateBeat(0);
        ctx.flags = {};
      },
      tick(t, ctx) {
        const f = ctx.flags;

        // Helper to move & click rows in Object List
        const row0 = $('part-row-0');
        const row1 = $('part-row-1');
        const row3 = $('part-row-3');
        const row4 = $('part-row-4');

        // 0.2..1.1s -> Click Part 02 (Upper Shell)
        if (t < 1.1 && row1) {
          const u = easeOutCubic(t / 1.0);
          const vp = getElCenterInShell(pluginPane);
          const r1 = getElCenterInShell(row1);
          setCursorXY(lerp(vp.x, r1.x, u), lerp(vp.y, r1.y, u));
        }
        if (t >= 1.1 && !f.p1) {
          f.p1 = true;
          const r1 = getElCenterInShell(row1);
          spawnRipple(r1.x, r1.y);
          selectSingleObject('02_upper_guide_shell.stl');
          setCursorBadge('02 Upper Shell');
        }

        // 1.7..2.4s -> Click Part 04 (Shovel Clamp Jaw)
        if (t >= 1.7 && t < 2.4) {
          const u = easeOutCubic((t - 1.7) / 0.65);
          const r1 = getElCenterInShell($('part-row-1'));
          const r3 = getElCenterInShell($('part-row-3'));
          setCursorXY(lerp(r1.x, r3.x, u), lerp(r1.y, r3.y, u));
        }
        if (t >= 2.4 && !f.p3) {
          f.p3 = true;
          const r3 = getElCenterInShell($('part-row-3'));
          spawnRipple(r3.x, r3.y);
          selectSingleObject('04_shovel_clamp_jaw.stl');
          setCursorBadge('04 Clamp Jaw');
        }

        // 3.0..3.7s -> Click Part 05 (Clamp Wheel)
        if (t >= 3.0 && t < 3.7) {
          const u = easeOutCubic((t - 3.0) / 0.65);
          const r3 = getElCenterInShell($('part-row-3'));
          const r4 = getElCenterInShell($('part-row-4'));
          setCursorXY(lerp(r3.x, r4.x, u), lerp(r3.y, r4.y, u));
        }
        if (t >= 3.7 && !f.p4) {
          f.p4 = true;
          const r4 = getElCenterInShell($('part-row-4'));
          spawnRipple(r4.x, r4.y);
          selectSingleObject('05_knurled_thumb_wheel.stl');
          setCursorBadge('05 Clamp Wheel');
        }

        // 4.3..5.0s -> Click back to Part 01 (Lower EDC Frame)
        if (t >= 4.3 && t < 5.0) {
          const u = easeOutCubic((t - 4.3) / 0.65);
          const r4 = getElCenterInShell($('part-row-4'));
          const r0 = getElCenterInShell($('part-row-0'));
          setCursorXY(lerp(r4.x, r0.x, u), lerp(r4.y, r0.y, u));
        }
        if (t >= 5.0 && !f.p0) {
          f.p0 = true;
          const r0 = getElCenterInShell($('part-row-0'));
          spawnRipple(r0.x, r0.y);
          selectSingleObject('01_lower_edc_frame.stl');
          setCursorBadge(null);
        }

        // 5.4..6.3s -> Click Measure Icon & Measure Length!
        if (t >= 5.4 && t < 6.3) {
          activateBeat(1);
          const u = easeOutCubic((t - 5.4) / 0.85);
          const r0 = getElCenterInShell($('part-row-0') || pPartsList);
          const mBtn = getElCenterInShell(btnPMeasure);
          setCursorXY(lerp(r0.x, mBtn.x, u), lerp(r0.y, mBtn.y, u));
        }
        if (t >= 6.3 && !f.openM) {
          f.openM = true;
          const mBtn = getElCenterInShell(btnPMeasure);
          spawnRipple(mBtn.x, mBtn.y);
          btnPMeasure.classList.add('active');
          pMeasureBar.classList.remove('hidden');
          mBtnRuler.classList.add('active');
          mBtnCircle.classList.remove('active');
          mReadout.textContent = 'Ruler: Click start & end corners to measure length';
          setCursorBadge('Measure');
        }

        const ptA = [-39.8, 7.2, 16.0];
        const ptB = [39.8, 7.2, 16.0];
        if (t >= 6.5 && t < 7.5) {
          const u = easeOutCubic((t - 6.5) / 0.9);
          const mBtn = getElCenterInShell(btnPMeasure);
          const pA = projectWorldToPlugin(ptA);
          if (pA) setCursorXY(lerp(mBtn.x, pA.gx, u), lerp(mBtn.y, pA.gy, u));
        }
        if (t >= 7.5 && !f.ptA) {
          f.ptA = true;
          const pA = projectWorldToPlugin(ptA);
          if (pA) spawnRipple(pA.gx, pA.gy);
          setCursorBadge('Start Corner');
          vState.ruler = { a: ptA, b: ptB, progress: 0.01, label: '79.60 mm' };
        }
        if (t >= 7.6 && t < 9.3) {
          const u = easeOutCubic((t - 7.6) / 1.6);
          const pA = projectWorldToPlugin(ptA);
          const pB = projectWorldToPlugin(ptB);
          if (pA && pB) setCursorXY(lerp(pA.gx, pB.gx, u), lerp(pA.gy, pB.gy, u));
          if (vState.ruler) vState.ruler.progress = u;
        }
        if (t >= 9.3 && !f.ptB) {
          f.ptB = true;
          const pB = projectWorldToPlugin(ptB);
          if (pB) spawnRipple(pB.gx, pB.gy);
          if (vState.ruler) vState.ruler.progress = 1;
          mReadout.textContent = 'Measured Length: 79.60 mm  (dX 79.60 · dY 0.00 · dZ 0.00)';
          setCursorBadge(null);
        }
      },
    },

    // ------------------------------------------------------------------------
    // SLIDE 4: STEP 03 — CLICK WALKTHROUGH TAB & SLOWLY SCROLL TO ASSEMBLE + TEST (#7, #5)
    // ------------------------------------------------------------------------
    {
      id: 4,
      duration: 11.8,
      badge: 'STEP 03 / 05',
      heading: 'Scroll Slowly to Assemble & Test.',
      desc: 'Click the Walkthrough tab and gently roll your mouse wheel to watch every component assemble, then test all three blade modes in motion.',
      beats: [
        'Click Walkthrough tab from Objects view',
        'Scroll down slowly to assemble frame, blade & slider',
        'Keep scrolling to test wire groove, knife & shovel modes',
      ],
      nextLabel: 'Next: 3D Annotate & Iterate',
      setup(ctx) {
        showPluginInDemoWindow();
        vState.partCount = 5;
        vState.hiddenParts.clear();
        vState.platePacked = false;
        vState.v1BeforeMode = true;
        vState.upgradeAnimProgress = -1;
        vState.xray = false;
        vState.ruler = null;
        vState.circleCallout = null;
        vState.callouts = [];
        vState.ink3d = null;
        pMeasureBar.classList.add('hidden');
        pAnnotDock.classList.add('hidden');
        btnPMeasure.classList.remove('active');
        btnPXray.classList.remove('active');
        showAiWorking(null);
        showPluginToast(null);

        // Start on Objects tab so user sees clicking Walkthrough tab first!
        switchPluginTab('objects');
        selectSingleObject('01_lower_edc_frame.stl');
        vState.wkT = 0;
        vState.wkTargetT = 0;
        applyImmediateCamera(0.58, 0.50, 134, [0, 4, 0]);

        simCursor.classList.remove('hidden');
        simWheelWidget.classList.add('hidden');
        setCursorBadge(null);
        const vp = getElCenterInShell(pluginPane);
        setCursorXY(vp.x, vp.y);
        activateBeat(0);
        ctx.flags = {};
      },
      tick(t, ctx) {
        const f = ctx.flags;
        const vp = getElCenterInShell(pluginPane);

        // 0.2..1.3s: Move to Walkthrough tab & click!
        if (t < 1.3) {
          const u = easeOutCubic(t / 1.15);
          const wkTab = getElCenterInShell(pTabWalkthrough);
          setCursorXY(lerp(vp.x, wkTab.x, u), lerp(vp.y, wkTab.y, u));
          if (u > 0.7) setCursorBadge('Walkthrough');
        }
        if (t >= 1.3 && !f.clickedWk) {
          f.clickedWk = true;
          const wkTab = getElCenterInShell(pTabWalkthrough);
          spawnRipple(wkTab.x, wkTab.y);
          switchPluginTab('walkthrough');
          applyImmediateCamera(0.62, 0.48, 148, [39, 8, 0]);
        }

        // 1.5..2.3s: Move cursor comfortably onto 3D viewport
        if (t >= 1.5 && t < 2.3) {
          const u = easeOutCubic((t - 1.5) / 0.75);
          const wkTab = getElCenterInShell(pTabWalkthrough);
          setCursorXY(lerp(wkTab.x, vp.x - 45, u), lerp(wkTab.y, vp.y - 15, u));
          setCursorBadge(null);
        }

        // 2.3..11.4s: Slow, deliberate mouse-wheel scroll through Assemble (Steps 1..3) & Test (Modes 4..6)!
        if (t >= 2.3) {
          simWheelWidget.classList.remove('hidden', 'up');
          const u = (t - 2.3) / 9.0;
          // Gentle paced timeline with subtle dwells so each step is super clear
          const timelineVal = clamp(u * 6.0, 0, 6.0);
          vState.wkTargetT = timelineVal;
          vState.wkT = timelineVal;

          if (timelineVal < 3.3) {
            activateBeat(1);
            setCursorBadge('Scroll · Assemble');
          } else {
            activateBeat(2);
            setCursorBadge('Scroll · Test Modes');
          }

          const i0 = clamp(Math.floor(vState.wkT), 0, 6);
          const i1 = Math.min(6, i0 + 1);
          const frac = smooth01(vState.wkT - i0);
          const c0 = walkthroughSpec.steps[i0].cam;
          const c1 = walkthroughSpec.steps[i1].cam;
          setCamSpherical(
            lerp(c0.yaw, c1.yaw, frac),
            lerp(c0.pitch, c1.pitch, frac),
            lerp(c0.dist, c1.dist, frac) * 1.22,
            [
              lerp(c0.target[0], c1.target[0], frac) + 6,
              lerp(c0.target[1], c1.target[1], frac),
              lerp(c0.target[2], c1.target[2], frac),
            ]
          );
        }
      },
    },

    // ------------------------------------------------------------------------
    // SLIDE 5: STEP 04 — DOUBLE-CLICK + TYPE -> ROTATE -> CIRCLE + TYPE ->
    //          CLICK #01 TO RECALL VIEW -> SEND -> AI WORKING -> ANIMATED UPDATE (#8, #5)
    // ------------------------------------------------------------------------
    {
      id: 5,
      duration: 17.8,
      badge: 'STEP 04 / 05',
      heading: 'Pin, Circle & Recall Views. AI Rebuilds Live.',
      desc: 'Double-click to pin, rotate & circle any area, click previous notes to jump back to their saved view, and send—watch AI upgrade the CAD with live motion.',
      beats: [
        'Double-click & type #01 · Rotate & circle area #02',
        'Click #01 to recall its saved view, then Send to AI',
        'AI works on it -> Animated Dual-Lock & Hex Bolt upgrade',
      ],
      nextLabel: 'Next: Build Plate (.3mf)',
      setup(ctx) {
        showPluginInDemoWindow();
        vState.partCount = 5;
        vState.hiddenParts.clear();
        vState.platePacked = false;
        vState.v1BeforeMode = true;
        vState.upgradeAnimProgress = -1;
        vState.xray = false;
        vState.wkT = 5.0;
        vState.wkTargetT = 5.0;
        vState.ruler = null;
        vState.circleCallout = null;
        vState.callouts = [];
        vState.ink3d = null;

        pMeasureBar.classList.add('hidden');
        pAnnotDock.classList.add('hidden');
        annotItemsMini.innerHTML = '';
        annotNoteInp.value = '';
        btnPXray.classList.remove('active');
        showAiWorking(null);
        showPluginToast(null);

        // Saved Camera Angle 1 (focused nicely on rear knob screw)
        ctx.cam1 = { yaw: 0.42, pitch: 0.56, dist: 136, target: [34, 10, 0] };
        // Camera Angle 2 after user rotates view (focused on front slider 3.6mm side gap)
        ctx.cam2 = { yaw: 0.96, pitch: 0.64, dist: 130, target: [54, 10, -1] };

        switchPluginTab('walkthrough');
        applyImmediateCamera(ctx.cam1.yaw, ctx.cam1.pitch, ctx.cam1.dist, ctx.cam1.target);

        simCursor.classList.remove('hidden');
        simWheelWidget.classList.add('hidden');
        setCursorBadge(null);
        const vp = getElCenterInShell(pluginPane);
        setCursorXY(vp.x, vp.y);
        activateBeat(0);

        ctx.note1 = 'Use hex bolt so knob won’t slip';
        ctx.note2 = '3.6 mm gap — lock feels unsafe';
        ctx.flags = {};
      },
      tick(t, ctx) {
        const f = ctx.flags;
        const knobScrew3d = [10.6, 18.8, 0.0];
        const gapAnchor3d = [60.5, 15.4, -3.6];
        const vp = getElCenterInShell(pluginPane);

        // 1) 0.2..1.4s: Move to rear knob screw & Double-Click!
        if (t >= 0.2 && t < 1.4) {
          const u = easeOutCubic((t - 0.2) / 1.1);
          const p1 = projectWorldToPlugin(knobScrew3d);
          if (p1) setCursorXY(lerp(vp.x, p1.gx, u), lerp(vp.y, p1.gy, u));
        }
        if (t >= 1.4 && !f.dbl1) {
          f.dbl1 = true;
          const p1 = projectWorldToPlugin(knobScrew3d);
          if (p1) spawnRipple(p1.gx, p1.gy, true);
          setCursorBadge('Double-Click');

          vState.callouts.push({
            world: knobScrew3d,
            side: 'left',
            dy: -58,
            badge: '01',
            text: '▏',
            color: '#ff5722',
            pulse: 0,
          });
          wkStepCard.classList.add('hidden');
          pAnnotDock.classList.remove('hidden');
          annotCountLbl.textContent = '3D Spatial Annotations (1)';
          annotItemsMini.innerHTML = `
            <div id="annot-row-1" class="annot-mini-row selected-view">
              <span class="num">01</span>
              <span id="annot-txt-1">▏</span>
              <span class="annot-view-tag">[View 1]</span>
            </div>
          `;
        }

        // 2) 1.6..3.8s: Type Annotation #01 character-by-character!
        if (t >= 1.6 && t < 3.8) {
          const chars = Math.floor(clamp((t - 1.6) / 2.0, 0, 1) * ctx.note1.length);
          const sub = ctx.note1.slice(0, chars) + (chars < ctx.note1.length ? '▏' : '');
          if (vState.callouts[0]) vState.callouts[0].text = sub;
          const rowTxt1 = $('annot-txt-1');
          if (rowTxt1) rowTxt1.textContent = sub;
          setCursorBadge('Typing #01…');
        }

        // 3) 4.0..5.8s: Drag to Rotate View toward front slider gap!
        if (t >= 4.0 && t < 5.8) {
          const u = smooth01((t - 4.0) / 1.7);
          setCursorXY(vp.x + 50 - u * 110, vp.y - 10 + u * 25);
          setCursorBadge('Drag · Rotate View');
          setCamSpherical(
            lerp(ctx.cam1.yaw, ctx.cam2.yaw, u),
            lerp(ctx.cam1.pitch, ctx.cam2.pitch, u),
            lerp(ctx.cam1.dist, ctx.cam2.dist, u),
            [
              lerp(ctx.cam1.target[0], ctx.cam2.target[0], u),
              lerp(ctx.cam1.target[1], ctx.cam2.target[1], u),
              lerp(ctx.cam1.target[2], ctx.cam2.target[2], u),
            ]
          );
          const r1 = $('annot-row-1');
          if (r1) r1.classList.remove('selected-view');
        }

        // 4) 6.0..7.8s: Circle the 3.6 mm side gap with Shift + Drag!
        if (t >= 5.9 && t < 6.4) {
          const u = easeOutCubic((t - 5.9) / 0.45);
          const sInk = projectWorldToPlugin(inkLoopWorldPts[0]);
          if (sInk) setCursorXY(lerp(vp.x - 60, sInk.gx, u), lerp(vp.y + 15, sInk.gy, u));
          setCursorBadge('Shift');
        }
        if (t >= 6.4 && t < 8.0) {
          const prog = clamp((t - 6.4) / 1.5, 0, 1);
          vState.ink3d = { pts: inkLoopWorldPts, progress: prog };
          const idx = Math.min(inkLoopWorldPts.length - 1, Math.floor(prog * (inkLoopWorldPts.length - 1)));
          const curInk = projectWorldToPlugin(inkLoopWorldPts[idx]);
          if (curInk) setCursorXY(curInk.gx, curInk.gy);
          setCursorBadge('Shift + Drag · Circle');
        }
        if (t >= 8.0 && !f.pin2Created) {
          f.pin2Created = true;
          const p2 = projectWorldToPlugin(gapAnchor3d);
          if (p2) spawnRipple(p2.gx, p2.gy);
          vState.callouts.push({
            world: gapAnchor3d,
            side: 'left',
            dy: 58,
            badge: '02',
            text: '▏',
            color: '#ff5722',
            pulse: 0,
          });
          annotCountLbl.textContent = '3D Spatial Annotations (2)';
          annotItemsMini.insertAdjacentHTML('beforeend', `
            <div id="annot-row-2" class="annot-mini-row selected-view">
              <span class="num">02</span>
              <span id="annot-txt-2">▏</span>
              <span class="annot-view-tag">[View 2]</span>
            </div>
          `);
        }

        // 8.1..10.0s: Type Annotation #02 character-by-character!
        if (t >= 8.1 && t < 10.0) {
          const chars = Math.floor(clamp((t - 8.1) / 1.75, 0, 1) * ctx.note2.length);
          const sub = ctx.note2.slice(0, chars) + (chars < ctx.note2.length ? '▏' : '');
          if (vState.callouts[1]) vState.callouts[1].text = sub;
          const rowTxt2 = $('annot-txt-2');
          if (rowTxt2) rowTxt2.textContent = sub;
          setCursorBadge('Typing #02…');
        }

        // 5) 10.1..12.3s: Click Previous Annotation #01 in Dock -> Camera Flies Back to #01's Saved View!
        if (t >= 10.1 && t < 11.0) {
          activateBeat(1);
          const u = easeOutCubic((t - 10.1) / 0.85);
          const p2 = projectWorldToPlugin(gapAnchor3d);
          const row1El = getElCenterInShell($('annot-row-1'));
          if (p2) setCursorXY(lerp(p2.gx, row1El.x, u), lerp(p2.gy, row1El.y, u));
          setCursorBadge(null);
        }
        if (t >= 11.0 && !f.recall1) {
          f.recall1 = true;
          const row1El = getElCenterInShell($('annot-row-1'));
          spawnRipple(row1El.x, row1El.y);
          setCursorBadge('Recall #01 View');
          $('annot-row-1')?.classList.add('selected-view');
          $('annot-row-2')?.classList.remove('selected-view');
          setCamSpherical(ctx.cam1.yaw, ctx.cam1.pitch, ctx.cam1.dist, ctx.cam1.target);
        }
        if (t >= 11.0 && t < 12.2 && vState.callouts[0]) {
          vState.callouts[0].pulse = clamp((t - 11.0) / 1.0, 0, 1);
        }

        // 6) 12.3..13.2s: Move to "Send to AI" button & Click!
        if (t >= 12.3 && t < 13.2) {
          const u = easeOutCubic((t - 12.3) / 0.85);
          const r1 = getElCenterInShell($('annot-row-1'));
          const sBtn = getElCenterInShell(annotSendBtn);
          setCursorXY(lerp(r1.x, sBtn.x, u), lerp(r1.y, sBtn.y, u));
          setCursorBadge(null);
        }
        if (t >= 13.2 && !f.sentAi) {
          f.sentAi = true;
          activateBeat(2);
          const sBtn = getElCenterInShell(annotSendBtn);
          spawnRipple(sBtn.x, sBtn.y, true);
          setCursorBadge('Send to AI');
          showAiWorking('Antigravity is working on 2 annotations…', 'Inspecting View 1 & View 2 snapshots + 3D coordinates');
        }

        // 7) 14.3s: Update AI Working sub-step
        if (t >= 14.3 && !f.aiStep2) {
          f.aiStep2 = true;
          setCursorBadge(null);
          simCursor.classList.add('hidden');
          showAiWorking('Rebuilding CAD & Verifying Kinematics…', 'Adding 06_slider_lock_wheel + 5.72 mm hex-bolt sockets');
        }

        // 8) 15.5..17.8s: Animated Hot-Reload Highlighting the New Modifications!
        if (t >= 15.5 && !f.upgraded) {
          f.upgraded = true;
          showAiWorking(null);
          vState.v1BeforeMode = false;
          vState.partCount = 6;
          vState.xray = true;
          btnPXray.classList.add('active');
          vState.ink3d = null;
          pAnnotDock.classList.add('hidden');
          wkStepCard.classList.add('hidden');
          renderPartsPanel();
          showPluginToast('Model Updated · Hex Socket + Dual-Lock Wheel Added');
          setCamSpherical(0.62, 0.54, 138, [42, 10, 0]);

          vState.callouts = [
            {
              world: [10.6, 18.8, 0.0],
              side: 'left',
              dy: -56,
              badge: '01',
              text: 'Upgraded: 5.72 mm Hex Bolt Socket',
              color: '#10b981',
              pulse: 0,
            },
            {
              world: [60.5, 19.2, 0.0],
              side: 'left',
              dy: 66,
              badge: '02',
              text: 'Added: Dual-Lock Wheel + 90° Mortise',
              color: '#10b981',
              pulse: 0,
            },
          ];
        }

        if (t >= 15.5) {
          const p = clamp((t - 15.5) / 1.9, 0, 1);
          vState.upgradeAnimProgress = p;
          const wave = (p * 2) % 1;
          for (const c of vState.callouts) c.pulse = wave;
        }
      },
    },

    // ------------------------------------------------------------------------
    // SLIDE 6: STEP 05 — BUILD PLATE ZOOM-OUT & "OPEN 3MF FILE IN SLICER" (#9, #5)
    // ------------------------------------------------------------------------
    {
      id: 6,
      duration: 10.8,
      badge: 'STEP 05 / 05',
      heading: 'Pack Multi-Object Plate & Open 3MF in Slicer.',
      desc: 'Select your build volume and filament, zoom out to inspect all 6 packed objects across the bed, and open the .3mf file in your favorite slicer.',
      beats: [
        'Choose bed volume & PLA structural profile',
        'Zoom out to inspect all 6 packed objects on plate',
        'Click "Open 3MF File in Slicer"',
      ],
      nextLabel: 'Next: Printability Skill',
      setup(ctx) {
        showPluginInDemoWindow();
        vState.partCount = 6;
        vState.hiddenParts.clear();
        vState.platePacked = false;
        vState.v1BeforeMode = false;
        vState.upgradeAnimProgress = -1;
        vState.xray = false;
        vState.wkT = 0;
        vState.wkTargetT = 0;
        vState.ruler = null;
        vState.circleCallout = null;
        vState.callouts = [];
        vState.ink3d = null;

        pMeasureBar.classList.add('hidden');
        pAnnotDock.classList.add('hidden');
        pPlateCount.classList.add('hidden');
        psChipPla.classList.remove('active');
        psChipPetg.classList.add('active');
        showAiWorking(null);
        showPluginToast(null);

        switchPluginTab('walkthrough');
        applyImmediateCamera(0.62, 0.48, 145, [39, 8, 0]);

        simCursor.classList.remove('hidden');
        simWheelWidget.classList.add('hidden');
        setCursorBadge(null);
        const wTab = getElCenterInShell(pTabWalkthrough);
        setCursorXY(wTab.x, wTab.y);
        activateBeat(0);
        ctx.flags = {};
      },
      tick(t, ctx) {
        const f = ctx.flags;
        const vp = getElCenterInShell(pluginPane);

        // 0.2..1.0s: Click Print Plate tab
        if (t < 1.0) {
          const u = easeOutCubic(t / 0.85);
          const a = getElCenterInShell(pTabWalkthrough);
          const b = getElCenterInShell(pTabPlate);
          setCursorXY(lerp(a.x, b.x, u), lerp(a.y, b.y, u));
        }
        if (t >= 1.0 && !f.tabP) {
          f.tabP = true;
          const b = getElCenterInShell(pTabPlate);
          spawnRipple(b.x, b.y);
          switchPluginTab('plate');
        }

        // 1.2..2.1s: Select PLA · 4 Walls
        if (t >= 1.2 && t < 2.1) {
          const u = easeOutCubic((t - 1.2) / 0.8);
          const b = getElCenterInShell(pTabPlate);
          const pla = getElCenterInShell(psChipPla);
          setCursorXY(lerp(b.x, pla.x, u), lerp(b.y, pla.y, u));
        }
        if (t >= 2.1 && !f.pla) {
          f.pla = true;
          const pla = getElCenterInShell(psChipPla);
          spawnRipple(pla.x, pla.y);
          psChipPetg.classList.remove('active');
          psChipPla.classList.add('active');
          setCursorBadge('PLA · 4 Walls');
        }

        // 2.4..3.3s: Click Generate 3MF Build Plate
        if (t >= 2.4 && t < 3.3) {
          const u = easeOutCubic((t - 2.4) / 0.8);
          const pla = getElCenterInShell(psChipPla);
          const gen = getElCenterInShell(psGenBtn);
          setCursorXY(lerp(pla.x, gen.x, u), lerp(pla.y, gen.y, u));
        }
        if (t >= 3.3 && !f.gen) {
          f.gen = true;
          const gen = getElCenterInShell(psGenBtn);
          spawnRipple(gen.x, gen.y, true);
          setCursorBadge('Pack Plate');
          showAiWorking('Packing 6 objects onto build plate…', 'Optimizing flat Z = 0 orientation & spacing -> project.3mf');
        }

        // 4.5s: Reveal Plate Close-Up, then Smoothly ZOOM OUT (#9) to showcase all 6 packed objects!
        if (t >= 4.5 && !f.packed) {
          f.packed = true;
          activateBeat(1);
          showAiWorking(null);
          vState.platePacked = true;
          pPlateCount.classList.remove('hidden');
          switchPluginTab('plate');
          applyImmediateCamera(-0.14, 0.54, 148, [0, 2, 0]);
        }

        if (t >= 4.6 && t < 8.3) {
          const u = smooth01((t - 4.6) / 3.4);
          simWheelWidget.classList.remove('hidden');
          simWheelWidget.classList.add('up');
          setCursorXY(vp.x + 10, vp.y + 20);
          setCursorBadge('Zoom Out · 6 Objects');
          setCamSpherical(
            lerp(-0.14, 0.22, u),
            lerp(0.54, 0.78, u),
            lerp(148, 415, u),
            [0, lerp(2, 18, u), lerp(0, -8, u)]
          );
        }

        // 8.4..9.5s: Move cursor to "Open 3MF File in Slicer" & Click!
        if (t >= 8.4 && t < 9.5) {
          activateBeat(2);
          simWheelWidget.classList.add('hidden');
          const u = easeOutCubic((t - 8.4) / 0.95);
          const oBtn = getElCenterInShell(btnOpenSlicer);
          setCursorXY(lerp(vp.x + 10, oBtn.x, u), lerp(vp.y + 20, oBtn.y, u));
          setCursorBadge(null);
        }
        if (t >= 9.5 && !f.launched) {
          f.launched = true;
          const oBtn = getElCenterInShell(btnOpenSlicer);
          spawnRipple(oBtn.x, oBtn.y, true);
          setCursorBadge('Open .3mf');
          showPluginToast('Opened project.3mf in Slicer — Ready to Print');
        }
      },
    },

    // ------------------------------------------------------------------------
    // SLIDE 7: BUILT-IN PRINTABILITY SKILL & AUTOMATED VERIFICATION
    // ------------------------------------------------------------------------
    {
      id: 7,
      duration: 7.4,
      badge: 'BUILT-IN SKILL',
      heading: 'Built-In Printability Skill & Verification.',
      desc: 'A bundled FDM skill shapes geometry for clean printing upfront and verifies every assembly automatically.',
      beats: [
        '45° support-free overhangs & teardrop bores',
        'Anti-warping chamfers, XY loops & fit gaps',
        'Automated manifold, collision & stability QA',
      ],
      nextLabel: 'Back to Cover',
      setup(ctx) {
        showSkillMode();
        simCursor.classList.add('hidden');
        simWheelWidget.classList.add('hidden');
        setCursorBadge(null);
        activateBeat(0);

        for (let i = 0; i < 4; i++) {
          const card = $(`sk-card-${i}`);
          if (card) {
            card.classList.remove('active', 'done');
            if (i === 0) card.classList.add('active');
          }
          const chk = $(`sk-chk-${i}`);
          const st = $(`sk-st-${i}`);
          if (chk) chk.classList.remove('checking', 'pass');
          if (st) st.textContent = 'WAIT';
        }
        if (skillQaPill) {
          skillQaPill.className = 'skill-qa-pill';
          skillQaPill.textContent = 'WAITING FOR CHECK';
        }
        ctx.flags = {};
      },
      tick(t, ctx) {
        const f = ctx.flags;

        const setCardState = (idx, mode) => {
          const c = $(`sk-card-${idx}`);
          if (!c) return;
          c.classList.toggle('active', mode === 'active');
          c.classList.toggle('done', mode === 'done');
        };

        const setCheckState = (idx, mode, txt) => {
          const chk = $(`sk-chk-${idx}`);
          const st = $(`sk-st-${idx}`);
          if (chk) {
            chk.classList.toggle('checking', mode === 'checking');
            chk.classList.toggle('pass', mode === 'pass');
          }
          if (st) st.textContent = txt;
        };

        if (t >= 0.95 && !f.c1) {
          f.c1 = true;
          setCardState(0, 'done');
          setCardState(1, 'active');
        }
        if (t >= 1.95 && !f.c2) {
          f.c2 = true;
          activateBeat(1);
          setCardState(1, 'done');
          setCardState(2, 'active');
        }
        if (t >= 2.95 && !f.c3) {
          f.c3 = true;
          setCardState(2, 'done');
          setCardState(3, 'active');
        }
        if (t >= 3.95 && !f.c4) {
          f.c4 = true;
          activateBeat(2);
          setCardState(3, 'done');
          if (skillQaPill) {
            skillQaPill.className = 'skill-qa-pill running';
            skillQaPill.textContent = 'VERIFYING 6 STLs…';
          }
          setCheckState(0, 'checking', 'RUN');
        }
        if (t >= 4.65 && !f.v0) {
          f.v0 = true;
          setCheckState(0, 'pass', 'PASS');
          setCheckState(1, 'checking', 'RUN');
        }
        if (t >= 5.30 && !f.v1) {
          f.v1 = true;
          setCheckState(1, 'pass', 'PASS');
          setCheckState(2, 'checking', 'RUN');
        }
        if (t >= 5.95 && !f.v2) {
          f.v2 = true;
          setCheckState(2, 'pass', 'PASS');
          setCheckState(3, 'checking', 'RUN');
        }
        if (t >= 6.60 && !f.v3) {
          f.v3 = true;
          activateBeat(3);
          setCheckState(3, 'pass', 'PASS');
          if (skillQaPill) {
            skillQaPill.className = 'skill-qa-pill pass';
            skillQaPill.textContent = '6 / 6 PARTS VERIFIED · PASS';
          }
        }
      },
    },
  ];

  // ==========================================================================
  // 7. Manual Click-to-Continue Controller (with Gated Next Button!)
  // ==========================================================================
  let activeSlide = 0;
  let slideElapsed = 0;
  let slideCtx = {};
  let simActive = false;
  let lastNow = performance.now();

  function goToSlide(idx) {
    activeSlide = clamp(idx, 0, SLIDES.length - 1);
    slideElapsed = 0;
    slideCtx = {};

    document.querySelectorAll('.deck-dot').forEach((d) => {
      d.classList.toggle('active', Number(d.dataset.slide) === activeSlide);
    });

    const sl = SLIDES[activeSlide];
    if (activeSlide === 0) {
      coverSlide.classList.remove('hidden');
      stageSlide.classList.add('hidden');
      simCursor.classList.add('hidden');
      simWheelWidget.classList.add('hidden');
      setCursorBadge(null);
      simActive = false;
      sl.setup(slideCtx);
    } else {
      coverSlide.classList.add('hidden');
      stageSlide.classList.remove('hidden');
      stepBadge.textContent = sl.badge;
      pitchHeading.textContent = sl.heading;
      pitchDesc.textContent = sl.desc;
      btnNextLabel.textContent = sl.nextLabel;
      setBeats(sl.beats);
      simActive = true;
      setNextLocked(true, 0); // Lock & gray out Next button while playing!
      sl.setup(slideCtx);
    }
  }

  $('btn-cover-next').addEventListener('click', () => goToSlide(1));
  btnPrev.addEventListener('click', () => goToSlide(activeSlide - 1));
  btnNext.addEventListener('click', () => {
    if (btnNext.disabled) return;
    if (activeSlide >= SLIDES.length - 1) goToSlide(0);
    else goToSlide(activeSlide + 1);
  });
  $('btn-replay').addEventListener('click', () => goToSlide(activeSlide));

  document.querySelectorAll('.deck-dot').forEach((d) => {
    d.addEventListener('click', () => goToSlide(Number(d.dataset.slide)));
  });

  const sunIconSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  const moonIconSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  const btnTheme = $('btn-theme');
  btnTheme.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    btnTheme.innerHTML = next === 'light' ? moonIconSvg : sunIconSvg;
    rebuildPlatesForTheme();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ') {
      if (activeSlide > 0 && btnNext.disabled) return; // Respect gated Next state!
      e.preventDefault();
      if (activeSlide >= SLIDES.length - 1) goToSlide(0);
      else goToSlide(activeSlide + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (activeSlide > 0) goToSlide(activeSlide - 1);
    }
  });

  function mainLoop(now) {
    requestAnimationFrame(mainLoop);
    const dt = Math.min(0.06, (now - lastNow) / 1000);
    lastNow = now;

    const sl = SLIDES[activeSlide];
    if (activeSlide === 0) {
      slideElapsed += dt;
      sl.tick(slideElapsed, slideCtx);
    } else if (simActive) {
      slideElapsed += dt;
      sl.tick(slideElapsed, slideCtx);
      const pct = (slideElapsed / sl.duration) * 100;
      setNextLocked(true, pct);

      if (slideElapsed >= sl.duration) {
        simActive = false;
        setNextLocked(false, 100); // Unlock vibrant Next button when animation completes!
        simWheelWidget.classList.add('hidden');
        setCursorBadge(null);
        simCursor.classList.add('hidden');
      }
    }

    vState.wkT += (vState.wkTargetT - vState.wkT) * 0.16;
    if (Math.abs(vState.wkTargetT - vState.wkT) < 0.0005) vState.wkT = vState.wkTargetT;

    if (walkthroughGroup.visible) {
      evaluateWalkthroughPose();
    }

    if (vState.camGoal.active && !vState.userControllingCam) {
      const g = vState.camGoal;
      const effDist = getEffectiveDist(g.dist);
      const cosP = Math.cos(g.pitch);
      const dx = g.target[0] + Math.sin(g.yaw) * cosP * effDist;
      const dy = g.target[1] + Math.sin(g.pitch) * effDist;
      const dz = g.target[2] + Math.cos(g.yaw) * cosP * effDist;
      camera.position.x = lerp(camera.position.x, dx, 0.14);
      camera.position.y = lerp(camera.position.y, dy, 0.14);
      camera.position.z = lerp(camera.position.z, dz, 0.14);
      controls.target.x = lerp(controls.target.x, g.target[0], 0.14);
      controls.target.y = lerp(controls.target.y, g.target[1], 0.14);
      controls.target.z = lerp(controls.target.z, g.target[2], 0.14);
    }

    controls.update();
    renderer.render(scene, camera);
    render2DOverlays();
    renderAxisGizmo();
  }

  goToSlide(0);
  requestAnimationFrame(mainLoop);
})();
