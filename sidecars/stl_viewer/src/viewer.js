/**
 * Self-contained Three.js STL viewer component.
 *
 * Features:
 * - Image-based studio lighting (RoomEnvironment PMREM) + key/rim/fill lights
 * - Baked soft contact shadow (blurred top-down footprint) on the build plate
 * - CAD-style feature edge overlay (EdgesGeometry) with theme-aware tint
 * - Theme-aware PEI build plate (Day / Night), invisible from underneath so
 *   the bottom Z=0 layer can be inspected unobstructed
 * - True 3D spatial annotations: 3D surface ink tubes & 3D surface pins
 * - Smooth camera fly-to bookmarks + 3D-to-2D projection with occlusion check
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export function isDarkTheme() {
  return document.documentElement.dataset.theme !== 'light';
}

function makeMaterial(mode) {
  if (mode === 'wireframe') {
    return new THREE.MeshStandardMaterial({
      color: 0xff5722,
      wireframe: true,
      roughness: 0.42,
      metalness: 0.12,
    });
  }
  if (mode === 'xray') {
    return new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      roughness: 0.2,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
  }
  return new THREE.MeshPhysicalMaterial({
    color: 0x5c6d84,
    roughness: 0.38,
    metalness: 0.08,
    clearcoat: 0.32,
    clearcoatRoughness: 0.30,
    flatShading: false,
    // Push faces back slightly so feature edge lines never z-fight
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

function makeCarbonTilePattern(ctx, dark) {
  const tile = document.createElement('canvas');
  tile.width = 16;
  tile.height = 16;
  const tctx = tile.getContext('2d');
  tctx.fillStyle = dark ? '#1b1f27' : '#e2e4e1';
  tctx.fillRect(0, 0, 16, 16);
  tctx.fillStyle = dark ? '#222732' : '#d8dbd7';
  tctx.fillRect(0, 0, 8, 8);
  tctx.fillRect(8, 8, 8, 8);
  tctx.fillStyle = dark ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.025)';
  tctx.fillRect(0, 4, 8, 4);
  tctx.fillRect(8, 12, 8, 4);
  return ctx.createPattern(tile, 'repeat');
}

/**
 * Generates a crisp high-DPI Carbon Forge woven PEI build plate texture with
 * 10mm minor grid, 50mm major grid, calibration tab, Signal Orange perimeter trim, and watermark.
 */
function createBuildPlateTexture(sizeMm, maxAnisotropy = 4, dark = true) {
  const res = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d');

  const pal = dark
    ? {
        vignette: 'rgba(8, 10, 14, 0.42)',
        minor: 'rgba(255, 255, 255, 0.075)',
        major: 'rgba(255, 255, 255, 0.19)',
        axis: 'rgba(255, 255, 255, 0.28)',
        border: 'rgba(255, 87, 34, 0.62)',
        innerBorder: 'rgba(255, 255, 255, 0.14)',
        label: 'rgba(255, 255, 255, 0.56)',
        accent: '#ff5722',
      }
    : {
        vignette: 'rgba(15, 23, 42, 0.10)',
        minor: 'rgba(15, 23, 42, 0.065)',
        major: 'rgba(15, 23, 42, 0.16)',
        axis: 'rgba(15, 23, 42, 0.24)',
        border: 'rgba(255, 77, 0, 0.55)',
        innerBorder: 'rgba(15, 23, 42, 0.15)',
        label: 'rgba(15, 23, 42, 0.50)',
        accent: '#ff4d00',
      };

  const pxPerMm = res / sizeMm;
  const cornerRadiusPx = Math.max(22, Math.round(7 * pxPerMm));
  const margin = 18;

  const roundRectPath = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  ctx.clearRect(0, 0, res, res);

  ctx.save();
  // Main PEI bed body + front calibration tab
  ctx.beginPath();
  ctx.moveTo(margin + cornerRadiusPx, margin);
  ctx.arcTo(res - margin, margin, res - margin, res - margin, cornerRadiusPx);
  ctx.arcTo(res - margin, res - margin, margin, res - margin, cornerRadiusPx);
  ctx.arcTo(margin, res - margin, margin, margin, cornerRadiusPx);
  ctx.arcTo(margin, margin, res - margin, margin, cornerRadiusPx);
  ctx.closePath();
  ctx.roundRect(res * 0.39, res - margin - 6, res * 0.22, margin + 4, 8);
  ctx.clip();

  ctx.fillStyle = makeCarbonTilePattern(ctx, dark);
  ctx.fillRect(0, 0, res, res);

  const grad = ctx.createRadialGradient(res * 0.5, res * 0.46, res * 0.08, res * 0.5, res * 0.5, res * 0.76);
  grad.addColorStop(0, 'rgba(255,255,255,0.03)');
  grad.addColorStop(1, pal.vignette);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, res, res);

  const halfMm = sizeMm / 2;
  const startMm = -Math.floor(halfMm / 10) * 10;
  const endMm = Math.floor(halfMm / 10) * 10;

  // 10mm minor lines
  ctx.strokeStyle = pal.minor;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let m = startMm; m <= endMm; m += 10) {
    if (m % 50 === 0) continue;
    const p = (m + halfMm) * pxPerMm;
    ctx.moveTo(p, 0);
    ctx.lineTo(p, res);
    ctx.moveTo(0, p);
    ctx.lineTo(res, p);
  }
  ctx.stroke();

  // 50mm major lines
  ctx.strokeStyle = pal.major;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  for (let m = startMm; m <= endMm; m += 10) {
    if (m % 50 !== 0 || m === 0) continue;
    const p = (m + halfMm) * pxPerMm;
    ctx.moveTo(p, 0);
    ctx.lineTo(p, res);
    ctx.moveTo(0, p);
    ctx.lineTo(res, p);
  }
  ctx.stroke();

  // Center axes lines (0, 0)
  const centerPx = res / 2;
  ctx.strokeStyle = pal.axis;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(centerPx, 0);
  ctx.lineTo(centerPx, res);
  ctx.moveTo(0, centerPx);
  ctx.lineTo(res, centerPx);
  ctx.stroke();

  // Printable area inset border + Signal Orange outer perimeter trim
  const inset = margin + 12;
  roundRectPath(inset, inset, res - inset * 2, res - inset * 2, Math.max(12, cornerRadiusPx - 8));
  ctx.strokeStyle = pal.innerBorder;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  roundRectPath(margin + 2, margin + 2, res - (margin + 2) * 2, res - (margin + 2) * 2, Math.max(14, cornerRadiusPx - 2));
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 4;
  ctx.stroke();

  // Front-left X/Y orientation indicator (Signal Orange +X, Laser Emerald +Y)
  const ox = inset + 26;
  const oy = res - inset - 26;
  const axisPx = Math.round(Math.min(140, res * 0.08));

  ctx.lineCap = 'round';
  ctx.lineWidth = 6.5;
  ctx.strokeStyle = pal.accent;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + axisPx, oy);
  ctx.stroke();

  ctx.strokeStyle = '#10b981';
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox, oy - axisPx);
  ctx.stroke();

  // Plate size watermark
  ctx.fillStyle = pal.label;
  ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${sizeMm} × ${sizeMm} MM`, res - inset - 26, res - inset - 18);

  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

function makeAnnotationMaterial(colorHex) {
  const c = new THREE.Color(colorHex);
  return new THREE.MeshStandardMaterial({
    color: c,
    emissive: c,
    emissiveIntensity: 0.55,
    roughness: 0.28,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
}

export class StlViewer {
  constructor(container) {
    this.container = container;
    this.shadeMode = 'solid';
    this.showBbox = false;
    this.showEdges = true;
    this.showDefects = false;
    this.dark = isDarkTheme();
    this.plateSize = 256;
    this.modelRadius = 60;
    this.modelCenter = new THREE.Vector3(0, 20, 0);
    this.alignOffset = { cx: 0, minY: 0, cz: 0 };
    this.lastMetrics = null;
    this.flyAnim = null;
    this.frameListeners = new Set();
    this.edgeLines = null;
    this.defectGroup = null;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
    this.camera.position.set(140, 120, 140);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    container.appendChild(this.renderer.domElement);

    // Image-based studio reflections (soft clearcoat highlights on printed plastic)
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.55;
      pmrem.dispose();
    } catch {
      // Environment lighting is optional; fall back to analytic lights only
    }

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    // Cancel camera fly-to animation if user grabs the controls manually
    this.controls.addEventListener('start', () => {
      this.flyAnim = null;
    });

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x334155, 0.5);
    hemiLight.position.set(0, 300, 0);
    this.scene.add(hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    this.keyLight.position.set(120, 260, 150);
    this.scene.add(this.keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
    rimLight.position.set(-190, 130, -160);
    this.scene.add(rimLight);

    const bottomFillLight = new THREE.DirectionalLight(0xe2e8f0, 0.42);
    bottomFillLight.position.set(40, -240, 80);
    this.scene.add(bottomFillLight);

    this.modelGroup = new THREE.Group();
    this.scene.add(this.modelGroup);

    this.annotationsGroup = new THREE.Group();
    this.scene.add(this.annotationsGroup);
    this.activeModelKey = '__default__';
    this.fileAnnotationGroups = new Map();

    this.plateGroup = new THREE.Group();
    this.scene.add(this.plateGroup);

    // Baked soft contact shadow (blurred top-down footprint), rebuilt per STL
    this.contactShadow = null;

    this.currentMesh = null;
    this.bboxHelper = null;
    this.loader = new STLLoader();
    this.raycaster = new THREE.Raycaster();

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.rebuildBuildPlate();

    const animate = (now) => {
      requestAnimationFrame(animate);
      if (this.flyAnim) {
        const elapsed = now - this.flyAnim.startTime;
        const p = Math.min(1, elapsed / this.flyAnim.duration);
        const ease = 1 - Math.pow(1 - p, 3);
        this.camera.position.lerpVectors(this.flyAnim.startPos, this.flyAnim.endPos, ease);
        this.controls.target.lerpVectors(this.flyAnim.startTarget, this.flyAnim.endTarget, ease);
        if (p >= 1) this.flyAnim = null;
      }
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      for (const fn of this.frameListeners) {
        fn();
      }
    };
    requestAnimationFrame(animate);
  }

  onFrame(fn) {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  hasModel() {
    return Boolean(this.currentMesh);
  }

  setControlsEnabled(enabled) {
    this.controls.enabled = Boolean(enabled);
  }

  getDomElement() {
    return this.renderer.domElement;
  }

  getCanvasElement() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement;
  }

  worldToRawStl(point) {
    const ux = point.x + this.alignOffset.cx;
    const uy = point.y + this.alignOffset.minY;
    const uz = point.z + this.alignOffset.cz;
    return { x: ux, y: -uz, z: uy };
  }

  worldNormalToRawStl(normal) {
    return { x: normal.x, y: -normal.z, z: normal.y };
  }

  /**
   * Raycast a viewport-local point onto the STL mesh, returning both 3D world
   * coordinates (for spatial ink/pins) and raw STL coordinates (for the agent).
   */
  pickSurfaceWorld(localX, localY) {
    if (!this.currentMesh) return null;
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const ndc = new THREE.Vector2((localX / w) * 2 - 1, -(localY / h) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    this.raycaster.far = Infinity;
    const hits = this.raycaster.intersectObject(this.currentMesh, false);
    if (!hits.length) return null;

    const hit = hits[0];
    const worldPoint = hit.point.clone();
    const worldNormal = hit.face
      ? hit.face.normal.clone().normalize()
      : new THREE.Vector3(0, 1, 0);

    // Ensure normal faces toward the camera if hitting a double-sided / thin face
    const toCam = this.camera.position.clone().sub(worldPoint).normalize();
    const orientedNormal = worldNormal.dot(toCam) < 0 ? worldNormal.clone().negate() : worldNormal;

    return {
      worldPoint,
      worldNormal: orientedNormal,
      rawPoint: this.worldToRawStl(worldPoint),
      rawNormal: this.worldNormalToRawStl(worldNormal),
    };
  }

  setActiveModelKey(key) {
    const k = key || '__default__';
    this.activeModelKey = k;
    if (!this.fileAnnotationGroups.has(k)) {
      const g = new THREE.Group();
      this.annotationsGroup.add(g);
      this.fileAnnotationGroups.set(k, g);
    }
    for (const [gk, grp] of this.fileAnnotationGroups.entries()) {
      grp.visible = gk === k;
    }
  }

  _getGroupForModelKey(key) {
    const k = key || this.activeModelKey || '__default__';
    if (!this.fileAnnotationGroups.has(k)) {
      const g = new THREE.Group();
      g.visible = k === this.activeModelKey;
      this.annotationsGroup.add(g);
      this.fileAnnotationGroups.set(k, g);
    }
    return this.fileAnnotationGroups.get(k);
  }

  /**
   * Build a glowing 3D surface tube ribbon along sampled surface points.
   */
  createSurfaceStrokeObject(samples, colorHex, modelKey = '') {
    if (!samples || samples.length < 2) return null;
    const lift = Math.min(0.42, Math.max(0.08, this.modelRadius * 0.0045));
    const tubeRadius = Math.min(0.8, Math.max(0.16, this.modelRadius * 0.01));

    const pts = [];
    for (const s of samples) {
      const lifted = s.worldPoint.clone().addScaledVector(s.worldNormal, lift);
      if (!pts.length || pts[pts.length - 1].distanceToSquared(lifted) > 1e-4) {
        pts.push(lifted);
      }
    }
    if (pts.length < 2) return null;

    const group = new THREE.Group();
    const mat = makeAnnotationMaterial(colorHex);

    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35);
    const segments = Math.min(240, Math.max(16, pts.length * 3));
    const tubeGeo = new THREE.TubeGeometry(curve, segments, tubeRadius, 8, false);
    group.add(new THREE.Mesh(tubeGeo, mat));

    // Rounded end caps
    const capGeo = new THREE.SphereGeometry(tubeRadius, 10, 10);
    const startCap = new THREE.Mesh(capGeo, mat);
    startCap.position.copy(pts[0]);
    const endCap = new THREE.Mesh(capGeo, mat);
    endCap.position.copy(pts[pts.length - 1]);
    group.add(startCap, endCap);

    this._getGroupForModelKey(modelKey).add(group);
    return group;
  }

  /**
   * Build a glowing 3D surface pin + contact ring anchored to a surface hit.
   */
  createSurfacePinObject(sample, colorHex, modelKey = '') {
    const r = Math.min(1.5, Math.max(0.32, this.modelRadius * 0.02));
    const lift = Math.min(0.35, Math.max(0.06, this.modelRadius * 0.004));

    const group = new THREE.Group();
    const mat = makeAnnotationMaterial(colorHex);

    // Contact ring flat on the surface
    const ringGeo = new THREE.RingGeometry(r * 0.95, r * 1.5, 24);
    const ringMesh = new THREE.Mesh(ringGeo, mat);
    ringMesh.position.copy(sample.worldPoint).addScaledVector(sample.worldNormal, lift);
    ringMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), sample.worldNormal);
    group.add(ringMesh);

    // 3D sphere bead
    const sphereGeo = new THREE.SphereGeometry(r * 0.72, 18, 18);
    const sphereMesh = new THREE.Mesh(sphereGeo, mat);
    sphereMesh.position.copy(sample.worldPoint).addScaledVector(sample.worldNormal, r * 0.65);
    group.add(sphereMesh);

    this._getGroupForModelKey(modelKey).add(group);
    return group;
  }

  removeAnnotationObject(obj) {
    if (!obj) return;
    if (obj.parent) obj.parent.remove(obj);
    const mats = new Set();
    const geos = new Set();
    obj.traverse((child) => {
      if (child.geometry) geos.add(child.geometry);
      if (child.material) mats.add(child.material);
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  }

  clearAnnotationObjects() {
    for (const grp of this.fileAnnotationGroups.values()) {
      while (grp.children.length > 0) {
        this.removeAnnotationObject(grp.children[0]);
      }
      this.annotationsGroup.remove(grp);
    }
    this.fileAnnotationGroups.clear();
    this.setActiveModelKey(this.activeModelKey);
  }

  /**
   * Project a 3D surface anchor to 2D viewport coordinates and check whether
   * the mesh currently occludes it from the active camera.
   */
  projectWorldAnchor(worldPoint, worldNormal) {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const pinLift = Math.min(0.6, Math.max(0.14, this.modelRadius * 0.009));
    const rayLift = Math.min(2.2, Math.max(0.4, this.modelRadius * 0.03));
    const surfacePt = worldPoint.clone().addScaledVector(worldNormal, pinLift);
    const rayTarget = worldPoint.clone().addScaledVector(worldNormal, rayLift);

    const ndc = surfacePt.clone().project(this.camera);
    if (ndc.z > 1 || ndc.z < -1) {
      return { visible: false, x: 0, y: 0, occluded: true, centerX: w * 0.5, centerY: h * 0.5, normDx: 0, normDy: -1 };
    }

    const x = (ndc.x * 0.5 + 0.5) * w;
    const y = (-ndc.y * 0.5 + 0.5) * h;

    const tipNdc = worldPoint.clone().addScaledVector(worldNormal, Math.max(2.0, this.modelRadius * 0.08)).project(this.camera);
    const tx = (tipNdc.x * 0.5 + 0.5) * w;
    const ty = (-tipNdc.y * 0.5 + 0.5) * h;
    const nLen = Math.hypot(tx - x, ty - y) || 1;
    const normDx = (tx - x) / nLen;
    const normDy = (ty - y) / nLen;

    const cNdc = this.modelCenter.clone().project(this.camera);
    const centerX = (cNdc.x * 0.5 + 0.5) * w;
    const centerY = (-cNdc.y * 0.5 + 0.5) * h;

    let occluded = false;
    if (this.currentMesh) {
      const toAnchor = rayTarget.clone().sub(this.camera.position);
      const dist = toAnchor.length();
      if (dist > 1e-3) {
        this.raycaster.set(this.camera.position, toAnchor.divideScalar(dist));
        this.raycaster.far = dist;
        const hits = this.raycaster.intersectObject(this.currentMesh, false);
        const tol = Math.max(0.4, this.modelRadius * 0.02);
        if (hits.length > 0 && hits[0].distance < dist - tol) {
          occluded = true;
        }
        this.raycaster.far = Infinity;
      }
    }

    return { visible: true, x, y, occluded, centerX, centerY, normDx, normDy };
  }

  getCameraBookmark() {
    return {
      position: this.camera.position.clone(),
      target: this.controls.target.clone(),
      viewInfo: this.getCameraViewInfo(),
    };
  }

  setCameraBookmarkImmediate(bookmark) {
    if (!bookmark) return;
    this.flyAnim = null;
    this.camera.position.copy(bookmark.position);
    this.controls.target.copy(bookmark.target);
    this.camera.lookAt(bookmark.target);
    this.camera.updateMatrixWorld();
    this.controls.update();
  }

  flyToBookmark(bookmark, duration = 420) {
    if (!bookmark) return;
    this.flyAnim = {
      startPos: this.camera.position.clone(),
      endPos: bookmark.position.clone(),
      startTarget: this.controls.target.clone(),
      endTarget: bookmark.target.clone(),
      startTime: performance.now(),
      duration,
    };
  }

  getCameraViewInfo() {
    const dirWorld = this.camera.position.clone().sub(this.controls.target).normalize();
    const dir = { x: dirWorld.x, y: -dirWorld.z, z: dirWorld.y };
    const labels = [];
    if (dir.z > 0.45) labels.push('Top');
    else if (dir.z < -0.45) labels.push('Bottom');
    if (dir.y < -0.35) labels.push('Front');
    else if (dir.y > 0.35) labels.push('Back');
    if (dir.x > 0.35) labels.push('Right');
    else if (dir.x < -0.35) labels.push('Left');
    const viewLabel = labels.length ? labels.join('-') : 'Isometric';

    return {
      viewLabel,
      direction: {
        x: Number(dir.x.toFixed(2)),
        y: Number(dir.y.toFixed(2)),
        z: Number(dir.z.toFixed(2)),
      },
    };
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  setPlateSize(size) {
    this.plateSize = Number(size) || 0;
    this.rebuildBuildPlate();
  }

  rebuildBuildPlate() {
    this.scene.remove(this.plateGroup);
    this.plateGroup.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (obj.material.map) obj.material.map.dispose();
        obj.material.dispose();
      }
    });
    this.plateGroup = new THREE.Group();
    this.scene.add(this.plateGroup);

    const size = this.plateSize;
    if (!size || size <= 0) return;

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const texture = createBuildPlateTexture(size, maxAniso, this.dark);

    const geo = new THREE.PlaneGeometry(size, size);
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.5,
      side: THREE.FrontSide,
      toneMapped: false,
      // No depth write + fixed draw order: the contact shadow sits only 0.025 mm
      // above the plate, far below depth-buffer precision, so relying on depth
      // would z-fight (flicker) while orbiting.
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 3,
      polygonOffsetUnits: 3,
    });

    const bedMesh = new THREE.Mesh(geo, mat);
    bedMesh.position.y = -0.08;
    bedMesh.renderOrder = -2;
    this.plateGroup.add(bedMesh);
  }

  setShadeMode(mode) {
    this.shadeMode = mode;
    if (this.currentMesh) {
      this.currentMesh.material.dispose();
      this.currentMesh.material = makeMaterial(mode);
    }
    if (this.contactShadow) this.contactShadow.visible = mode !== 'wireframe';
    this._styleEdges();
  }

  setTheme(dark) {
    const next = Boolean(dark);
    if (next === this.dark) return;
    this.dark = next;
    if (this.contactShadow) this.contactShadow.material.opacity = this.dark ? 0.78 : 0.42;
    this.rebuildBuildPlate();
    this._styleEdges();
  }

  setEdgesVisible(visible) {
    this.showEdges = Boolean(visible);
    this._styleEdges();
  }

  setDefectsVisible(visible) {
    this.showDefects = Boolean(visible);
    if (this.defectGroup) this.defectGroup.visible = this.showDefects;
  }

  _disposeEdges() {
    if (this.edgeLines) {
      this.edgeLines.parent?.remove(this.edgeLines);
      this.edgeLines.geometry.dispose();
      this.edgeLines.material.dispose();
      this.edgeLines = null;
    }
    if (this.defectGroup) {
      this.defectGroup.parent?.remove(this.defectGroup);
      this.defectGroup.traverse((ch) => {
        if (ch.geometry) ch.geometry.dispose();
        if (ch.material) ch.material.dispose();
      });
      this.defectGroup = null;
    }
  }

  /**
   * Separate true outer geometric creases (>= 28°) from topological mesh defects
   * (open boundary edges & non-manifold >2-face seams caused by unmerged internal walls).
   */
  _rebuildEdges() {
    this._disposeEdges();
    if (!this.currentMesh) return { openEdges: 0, nonManifoldEdges: 0, total: 0 };

    const geom = this.currentMesh.geometry;
    const pos = geom.getAttribute('position');
    if (!pos || pos.count < 3) return { openEdges: 0, nonManifoldEdges: 0, total: 0 };

    const verts = [];
    const vertMap = new Map();
    const qKey = (v) => `${Math.round(v.x * 2000)},${Math.round(v.y * 2000)},${Math.round(v.z * 2000)}`;
    const getVid = (v) => {
      const k = qKey(v);
      let id = vertMap.get(k);
      if (id === undefined) {
        id = verts.length;
        verts.push(v.clone());
        vertMap.set(k, id);
      }
      return id;
    };

    const edgeMap = new Map();
    const nTris = Math.floor(pos.count / 3);
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();

    for (let t = 0; t < nTris; t++) {
      const i = t * 3;
      va.fromBufferAttribute(pos, i);
      vb.fromBufferAttribute(pos, i + 1);
      vc.fromBufferAttribute(pos, i + 2);
      e1.subVectors(vb, va);
      e2.subVectors(vc, va);
      const n = new THREE.Vector3().crossVectors(e1, e2);
      if (n.lengthSq() < 1e-12) continue;
      n.normalize();

      const ia = getVid(va), ib = getVid(vb), ic = getVid(vc);
      for (const [p0, p1] of [[ia, ib], [ib, ic], [ic, ia]]) {
        if (p0 === p1) continue;
        const a = Math.min(p0, p1), b = Math.max(p0, p1);
        const ek = `${a}:${b}`;
        let entry = edgeMap.get(ek);
        if (!entry) {
          entry = { a, b, fwd: 0, rev: 0, normals: [] };
          edgeMap.set(ek, entry);
        }
        if (p0 === a) entry.fwd++;
        else entry.rev++;
        entry.normals.push(n);
      }
    }

    const thresholdCos = Math.cos((28 * Math.PI) / 180);
    const creaseCoords = [];
    const defectCoords = [];
    let openEdges = 0;
    let nonManifoldEdges = 0;

    for (const { a, b, fwd, rev, normals } of edgeMap.values()) {
      const pA = verts[a], pB = verts[b];
      const count = normals.length;

      if (count === 1) {
        openEdges++;
        defectCoords.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
        creaseCoords.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
        continue;
      }

      if (count !== 2 || fwd !== 1 || rev !== 1) {
        nonManifoldEdges++;
        defectCoords.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
      }

      if (count === 2) {
        if (normals[0].dot(normals[1]) <= thresholdCos) {
          creaseCoords.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
        }
      } else {
        // Cancel back-to-back internal zero-thickness wall normal pairs (dot < -0.995)
        const used = new Uint8Array(count);
        for (let i = 0; i < count; i++) {
          if (used[i]) continue;
          for (let j = i + 1; j < count; j++) {
            if (!used[j] && normals[i].dot(normals[j]) < -0.995) {
              used[i] = 1;
              used[j] = 1;
              break;
            }
          }
        }
        const rem = normals.filter((_, idx) => !used[idx]);
        let sharpOuter = false;
        for (let i = 0; i < rem.length && !sharpOuter; i++) {
          for (let j = i + 1; j < rem.length; j++) {
            if (rem[i].dot(rem[j]) <= thresholdCos) {
              sharpOuter = true;
              break;
            }
          }
        }
        if (sharpOuter) {
          creaseCoords.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
        }
      }
    }

    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(creaseCoords, 3));
    const edgeMat = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false });
    this.edgeLines = new THREE.LineSegments(edgeGeo, edgeMat);
    this.edgeLines.renderOrder = 2;
    this.edgeLines.raycast = () => {};
    this.currentMesh.add(this.edgeLines);
    this._styleEdges();

    if (defectCoords.length > 0) {
      const defGeo = new THREE.BufferGeometry();
      defGeo.setAttribute('position', new THREE.Float32BufferAttribute(defectCoords, 3));
      const grp = new THREE.Group();
      grp.visible = this.showDefects;

      const frontLines = new THREE.LineSegments(
        defGeo,
        new THREE.LineBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 1.0, depthWrite: false }),
      );
      frontLines.renderOrder = 5;
      frontLines.raycast = () => {};

      const xrayLines = new THREE.LineSegments(
        defGeo.clone(),
        new THREE.LineBasicMaterial({ color: 0xfb7185, transparent: true, opacity: 0.42, depthTest: false, depthWrite: false }),
      );
      xrayLines.renderOrder = 6;
      xrayLines.raycast = () => {};

      grp.add(frontLines, xrayLines);
      this.defectGroup = grp;
      this.currentMesh.add(grp);
    }

    return { openEdges, nonManifoldEdges, total: openEdges + nonManifoldEdges };
  }

  _styleEdges() {
    if (!this.edgeLines) return;
    const mat = this.edgeLines.material;
    if (this.shadeMode === 'xray') {
      mat.color.setHex(this.dark ? 0x7dd3fc : 0x0284c7);
      mat.opacity = 0.82;
    } else {
      mat.color.setHex(this.dark ? 0xe2e8f0 : 0x0f172a);
      mat.opacity = this.dark ? 0.26 : 0.42;
    }
    this.edgeLines.visible = this.showEdges && this.shadeMode !== 'wireframe';
  }

  _disposeContactShadow() {
    if (!this.contactShadow) return;
    this.scene.remove(this.contactShadow);
    this.contactShadow.geometry.dispose();
    this.contactShadow.material.map?.dispose();
    this.contactShadow.material.dispose();
    this.contactShadow = null;
  }

  /**
   * Bake a soft contact shadow: project every triangle top-down onto a canvas
   * (wide blurred silhouette = ambient occlusion, tight blurred footprint of the
   * lowest layers = contact darkening) and lay it just under the model.
   */
  _rebuildContactShadow() {
    this._disposeContactShadow();
    const geo = this.currentMesh?.geometry;
    const pos = geo?.getAttribute('position');
    if (!pos || !geo.boundingBox) return;

    const box = geo.boundingBox;
    const height = Math.max(box.max.y - box.min.y, 0.5);
    const pad = Math.max(6, this.modelRadius * 0.45);
    const minX = box.min.x - pad;
    const minZ = box.min.z - pad;
    const spanX = box.max.x - box.min.x + pad * 2;
    const spanZ = box.max.z - box.min.z + pad * 2;
    const res = 512;
    const scale = res / Math.max(spanX, spanZ);
    const cw = Math.max(16, Math.ceil(spanX * scale));
    const ch = Math.max(16, Math.ceil(spanZ * scale));

    const makeLayer = (maxY) => {
      const c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#000';
      ctx.beginPath();
      let subPaths = 0;
      const n = Math.floor(pos.count / 3);
      for (let t = 0; t < n; t++) {
        const i = t * 3;
        const y0 = pos.getY(i), y1 = pos.getY(i + 1), y2 = pos.getY(i + 2);
        if (Math.min(y0, y1, y2) > maxY) continue;
        let ax = (pos.getX(i) - minX) * scale, az = (pos.getZ(i) - minZ) * scale;
        let bx = (pos.getX(i + 1) - minX) * scale, bz = (pos.getZ(i + 1) - minZ) * scale;
        const cx = (pos.getX(i + 2) - minX) * scale, cz = (pos.getZ(i + 2) - minZ) * scale;
        const det2 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
        // Skip degenerate/vertical wall slivers (< 0.04 px^2) and flush path in 512-tri batches
        if (Math.abs(det2) < 0.08) continue;
        if (det2 < 0) {
          [ax, bx] = [bx, ax];
          [az, bz] = [bz, az];
        }
        ctx.moveTo(ax, az);
        ctx.lineTo(bx, bz);
        ctx.lineTo(cx, cz);
        ctx.closePath();
        if (++subPaths >= 512) {
          ctx.fill();
          ctx.beginPath();
          subPaths = 0;
        }
      }
      if (subPaths > 0) ctx.fill();
      return c;
    };

    const silhouette = makeLayer(Infinity);
    const footprint = makeLayer(box.min.y + Math.max(0.6, height * 0.12));

    const out = document.createElement('canvas');
    out.width = cw;
    out.height = ch;
    const octx = out.getContext('2d');
    const wideBlur = Math.max(6, Math.round(pad * scale * 0.55));
    const tightBlur = Math.max(2, Math.round(pad * scale * 0.14));
    octx.filter = `blur(${wideBlur}px)`;
    octx.globalAlpha = 0.5;
    octx.drawImage(silhouette, 0, 0);
    octx.filter = `blur(${tightBlur}px)`;
    octx.globalAlpha = 0.75;
    octx.drawImage(footprint, 0, 0);
    octx.filter = 'none';

    const tex = new THREE.CanvasTexture(out);
    tex.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(spanX, spanZ).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        opacity: this.dark ? 0.78 : 0.42,
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
      }),
    );
    plane.position.set(minX + spanX / 2, -0.04, minZ + spanZ / 2);
    plane.renderOrder = -1; // Always after the plate (-2), before any other transparent object
    plane.raycast = () => {};
    plane.visible = this.shadeMode !== 'wireframe';
    this.contactShadow = plane;
    this.scene.add(plane);
  }

  setBoundingBoxVisible(visible) {
    this.showBbox = Boolean(visible);
    if (this.bboxHelper) this.bboxHelper.visible = this.showBbox;
  }

  getFitDistance() {
    const plateRadius = this.plateSize > 0 ? this.plateSize * 0.56 : Math.max(this.modelRadius * 1.4, 40);
    const fitRadius = Math.max(plateRadius, this.modelRadius * 1.15);
    const vFov = (this.camera.fov * Math.PI) / 180;
    const aspect = Math.max(0.55, this.camera.aspect || 1);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const minFov = Math.min(vFov, hFov);
    return fitRadius / Math.sin(minFov / 2);
  }

  setCameraView(preset) {
    const c = this.modelCenter;
    const dist = this.getFitDistance();
    let endPos;
    if (preset === 'top') {
      endPos = new THREE.Vector3(c.x, c.y + dist, c.z + 0.01);
    } else if (preset === 'bottom') {
      endPos = new THREE.Vector3(c.x, c.y - dist, c.z + 0.01);
    } else if (preset === 'front') {
      endPos = new THREE.Vector3(c.x, c.y, c.z + dist);
    } else if (preset === 'back') {
      endPos = new THREE.Vector3(c.x, c.y, c.z - dist);
    } else if (preset === 'right') {
      endPos = new THREE.Vector3(c.x + dist, c.y, c.z);
    } else if (preset === 'left') {
      endPos = new THREE.Vector3(c.x - dist, c.y, c.z);
    } else {
      const dir = new THREE.Vector3(0.62, 0.54, 0.57).normalize();
      endPos = c.clone().addScaledVector(dir, dist);
    }
    this.flyToBookmark({ position: endPos, target: c.clone() }, 340);
  }

  loadBuffer(arrayBuffer, { preserveCamera = false, modelKey = '' } = {}) {
    if (modelKey) this.setActiveModelKey(modelKey);
    const geometry = this.loader.parse(arrayBuffer);

    if (this.currentMesh) {
      this._disposeEdges();
      this.modelGroup.remove(this.currentMesh);
      this.currentMesh.geometry.dispose();
      this.currentMesh.material.dispose();
      this.currentMesh = null;
    }
    if (this.bboxHelper) {
      this.modelGroup.remove(this.bboxHelper);
      this.bboxHelper.dispose();
      this.bboxHelper = null;
    }

    geometry.computeBoundingBox();
    const rawBox = geometry.boundingBox;
    const dimensions = {
      x: rawBox.max.x - rawBox.min.x,
      y: rawBox.max.y - rawBox.min.y,
      z: rawBox.max.z - rawBox.min.z,
    };

    geometry.rotateX(-Math.PI / 2);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    const minY = box.min.y;
    this.alignOffset = { cx, minY, cz };

    geometry.translate(-cx, -minY, -cz);
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    this.currentMesh = new THREE.Mesh(geometry, makeMaterial(this.shadeMode));
    this.modelGroup.add(this.currentMesh);
    const defects = this._rebuildEdges();

    this.bboxHelper = new THREE.BoxHelper(this.currentMesh, 0xf59e0b);
    this.bboxHelper.visible = this.showBbox;
    this.modelGroup.add(this.bboxHelper);

    geometry.boundingBox.getCenter(this.modelCenter);
    this.modelRadius = Math.max(geometry.boundingSphere?.radius || 40, 10);
    this._rebuildContactShadow();

    this.camera.near = Math.max(0.05, this.modelRadius / 500);
    this.camera.far = Math.max(4000, this.getFitDistance() * 12);
    this.camera.updateProjectionMatrix();

    if (!preserveCamera) {
      const dist = this.getFitDistance();
      const dir = new THREE.Vector3(0.62, 0.54, 0.57).normalize();
      const c = this.modelCenter;
      this.camera.position.copy(c).addScaledVector(dir, dist);
      this.controls.target.copy(c);
      this.controls.update();
    }

    this.lastMetrics = { dimensions, defects };
    return this.lastMetrics;
  }
}
