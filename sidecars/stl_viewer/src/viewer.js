/**
 * Self-contained Three.js STL viewer component.
 *
 * Features:
 * - Studio lighting (key, cool rim, hemisphere, and underside inspection fill)
 * - Neutral gray PEI build plate (visible from top via FrontSide, invisible
 *   from underneath so the bottom Z=0 layer can be inspected unobstructed)
 * - True 3D spatial annotations: 3D surface ink tubes & 3D surface pins
 * - Smooth camera fly-to bookmarks + 3D-to-2D projection with occlusion check
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

export function isDarkTheme() {
  return document.documentElement.dataset.theme !== 'light';
}

function makeMaterial(mode) {
  if (mode === 'wireframe') {
    return new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      wireframe: true,
      roughness: 0.45,
      metalness: 0.1,
    });
  }
  if (mode === 'xray') {
    return new THREE.MeshPhysicalMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      roughness: 0.25,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
  }
  return new THREE.MeshPhysicalMaterial({
    color: 0x4f8ff7,
    roughness: 0.34,
    metalness: 0.08,
    clearcoat: 0.18,
    clearcoatRoughness: 0.38,
    flatShading: false,
  });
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

/**
 * Generates a crisp high-DPI neutral gray build plate texture with 10mm minor grid,
 * 50mm major grid, rounded plate corners, perimeter trim, and size label.
 */
function createBuildPlateTexture(sizeMm, maxAnisotropy = 4) {
  const res = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d');

  const pxPerMm = res / sizeMm;
  const cornerRadiusPx = Math.max(24, Math.round(8 * pxPerMm));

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
  roundRectPath(4, 4, res - 8, res - 8, cornerRadiusPx);
  ctx.clip();

  // Neutral medium-slate gray surface
  const grad = ctx.createRadialGradient(res * 0.5, res * 0.48, res * 0.04, res * 0.5, res * 0.5, res * 0.75);
  grad.addColorStop(0, '#687382');
  grad.addColorStop(0.6, '#586270');
  grad.addColorStop(1, '#4a5361');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, res, res);

  const halfMm = sizeMm / 2;
  const startMm = -Math.floor(halfMm / 10) * 10;
  const endMm = Math.floor(halfMm / 10) * 10;

  // 10mm minor lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
  ctx.lineWidth = 1.5;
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
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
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
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(centerPx, 0);
  ctx.lineTo(centerPx, res);
  ctx.moveTo(0, centerPx);
  ctx.lineTo(res, centerPx);
  ctx.stroke();

  // Printable area inset border
  const inset = 14;
  roundRectPath(inset, inset, res - inset * 2, res - inset * 2, Math.max(12, cornerRadiusPx - 10));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Front-left X/Y orientation indicator
  const ox = inset + 26;
  const oy = res - inset - 26;
  const axisPx = Math.round(Math.min(140, res * 0.08));

  ctx.lineCap = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#ef4444';
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + axisPx, oy);
  ctx.stroke();

  ctx.strokeStyle = '#22c55e';
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox, oy - axisPx);
  ctx.stroke();

  // Plate size watermark
  ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
  ctx.font = '600 34px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${sizeMm} × ${sizeMm} mm`, res - inset - 28, res - inset - 20);

  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

export class StlViewer {
  constructor(container) {
    this.container = container;
    this.shadeMode = 'solid';
    this.showBbox = false;
    this.plateSize = 256;
    this.modelRadius = 60;
    this.modelCenter = new THREE.Vector3(0, 20, 0);
    this.alignOffset = { cx: 0, minY: 0, cz: 0 };
    this.lastMetrics = null;
    this.flyAnim = null;
    this.frameListeners = new Set();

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
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    // Cancel camera fly-to animation if user grabs the controls manually
    this.controls.addEventListener('start', () => {
      this.flyAnim = null;
    });

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x334155, 0.85);
    hemiLight.position.set(0, 300, 0);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
    keyLight.position.set(170, 260, 190);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    rimLight.position.set(-190, 130, -160);
    this.scene.add(rimLight);

    const bottomFillLight = new THREE.DirectionalLight(0xe2e8f0, 0.58);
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
    const lift = Math.min(2.2, Math.max(0.4, this.modelRadius * 0.03));
    const anchor = worldPoint.clone().addScaledVector(worldNormal, lift);

    const ndc = anchor.clone().project(this.camera);
    if (ndc.z > 1 || ndc.z < -1) {
      return { visible: false, x: 0, y: 0, occluded: true };
    }

    const x = (ndc.x * 0.5 + 0.5) * w;
    const y = (-ndc.y * 0.5 + 0.5) * h;

    let occluded = false;
    if (this.currentMesh) {
      const toAnchor = anchor.clone().sub(this.camera.position);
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

    return { visible: true, x, y, occluded };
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
    const texture = createBuildPlateTexture(size, maxAniso);

    const geo = new THREE.PlaneGeometry(size, size);
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.5,
      side: THREE.FrontSide,
      toneMapped: false,
    });

    const bedMesh = new THREE.Mesh(geo, mat);
    bedMesh.position.y = -0.04;
    this.plateGroup.add(bedMesh);
  }

  setShadeMode(mode) {
    this.shadeMode = mode;
    if (this.currentMesh) {
      this.currentMesh.material.dispose();
      this.currentMesh.material = makeMaterial(mode);
    }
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
    } else if (preset === 'right') {
      endPos = new THREE.Vector3(c.x + dist, c.y, c.z);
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

    this.bboxHelper = new THREE.BoxHelper(this.currentMesh, 0xf59e0b);
    this.bboxHelper.visible = this.showBbox;
    this.modelGroup.add(this.bboxHelper);

    geometry.boundingBox.getCenter(this.modelCenter);
    this.modelRadius = Math.max(geometry.boundingSphere?.radius || 40, 10);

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

    this.lastMetrics = { dimensions };
    return this.lastMetrics;
  }
}
