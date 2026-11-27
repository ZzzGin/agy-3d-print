/**
 * Self-contained Three.js STL viewer component.
 *
 * Handles WebGL rendering, Z-up to Y-up bed alignment, build plate grid,
 * shading modes, camera presets, bounding-box helper, theme sync, and
 * mesh metrics (dimensions, signed volume, triangle count).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

function isDarkTheme() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (!bg) return true;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return true;
  ctx.fillStyle = bg;
  const parsed = ctx.fillStyle;
  if (parsed.startsWith('#') && parsed.length === 7) {
    const r = parseInt(parsed.slice(1, 3), 16);
    const g = parseInt(parsed.slice(3, 5), 16);
    const b = parseInt(parsed.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
  }
  return true;
}

function makeMaterial(mode) {
  if (mode === 'wireframe') {
    return new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      wireframe: true,
      roughness: 0.5,
      metalness: 0.1,
    });
  }
  if (mode === 'xray') {
    return new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      roughness: 0.35,
      metalness: 0.1,
      side: THREE.DoubleSide,
    });
  }
  return new THREE.MeshStandardMaterial({
    color: 0x4f8ef7,
    roughness: 0.38,
    metalness: 0.12,
    flatShading: false,
  });
}

function computeSignedVolumeMm3(geometry) {
  const pos = geometry.attributes.position;
  if (!pos) return 0;
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const cross = new THREE.Vector3();
  let sum = 0;

  if (geometry.index) {
    const idx = geometry.index;
    for (let i = 0; i < idx.count; i += 3) {
      v0.fromBufferAttribute(pos, idx.getX(i));
      v1.fromBufferAttribute(pos, idx.getX(i + 1));
      v2.fromBufferAttribute(pos, idx.getX(i + 2));
      cross.crossVectors(v1, v2);
      sum += v0.dot(cross) / 6.0;
    }
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      v0.fromBufferAttribute(pos, i);
      v1.fromBufferAttribute(pos, i + 1);
      v2.fromBufferAttribute(pos, i + 2);
      cross.crossVectors(v1, v2);
      sum += v0.dot(cross) / 6.0;
    }
  }
  return Math.abs(sum);
}

export class StlViewer {
  constructor(container) {
    this.container = container;
    this.shadeMode = 'solid';
    this.showBbox = false;
    this.plateSize = 256;
    this.modelRadius = 60;
    this.modelCenter = new THREE.Vector3(0, 20, 0);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 10000);
    this.camera.position.set(140, 120, 140);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444b58, 0.95);
    hemiLight.position.set(0, 300, 0);
    this.scene.add(hemiLight);

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 1.05);
    dirLight1.position.set(160, 240, 180);
    this.scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0xbcd4ff, 0.45);
    dirLight2.position.set(-180, 100, -140);
    this.scene.add(dirLight2);

    this.modelGroup = new THREE.Group();
    this.scene.add(this.modelGroup);

    this.plateGroup = new THREE.Group();
    this.scene.add(this.plateGroup);

    this.currentMesh = null;
    this.bboxHelper = null;
    this.loader = new STLLoader();

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();

    new MutationObserver(() => this.syncTheme()).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme'],
    });
    this.syncTheme();

    const animate = () => {
      requestAnimationFrame(animate);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    animate();
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  syncTheme() {
    const dark = isDarkTheme();
    this.scene.background = new THREE.Color(dark ? 0x16191e : 0xf1f4f8);
    this.rebuildBuildPlate();
  }

  setPlateSize(size) {
    this.plateSize = Number(size) || 0;
    this.rebuildBuildPlate();
  }

  rebuildBuildPlate() {
    this.scene.remove(this.plateGroup);
    this.plateGroup.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) obj.material.dispose();
    });
    this.plateGroup = new THREE.Group();
    this.scene.add(this.plateGroup);

    const size = this.plateSize;
    if (!size || size <= 0) return;

    const dark = isDarkTheme();
    const divisions = Math.max(2, Math.round(size / 10));
    const grid = new THREE.GridHelper(
      size,
      divisions,
      dark ? 0x3b4454 : 0xb5c0d0,
      dark ? 0x252b35 : 0xd7dfe9,
    );
    grid.position.y = -0.02;
    this.plateGroup.add(grid);

    const half = size / 2;
    const borderPts = [
      new THREE.Vector3(-half, 0, -half),
      new THREE.Vector3(half, 0, -half),
      new THREE.Vector3(half, 0, half),
      new THREE.Vector3(-half, 0, half),
      new THREE.Vector3(-half, 0, -half),
    ];
    const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
    const borderMat = new THREE.LineBasicMaterial({ color: dark ? 0x4b5563 : 0x94a3b8 });
    this.plateGroup.add(new THREE.Line(borderGeo, borderMat));

    const axLen = Math.min(35, size * 0.14);
    const ox = -half;
    const oz = half;
    const makeAxis = (dx, dy, dz, color) => {
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ox, 0.05, oz),
        new THREE.Vector3(ox + dx, 0.05 + dy, oz + dz),
      ]);
      return new THREE.Line(g, new THREE.LineBasicMaterial({ color }));
    };
    this.plateGroup.add(makeAxis(axLen, 0, 0, 0xef4444));   // +X
    this.plateGroup.add(makeAxis(0, 0, -axLen, 0x22c55e));  // +Y
    this.plateGroup.add(makeAxis(0, axLen, 0, 0x3b82f6));   // +Z (up)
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

  setCameraView(preset) {
    const c = this.modelCenter;
    const dist = Math.max(this.modelRadius * 2.5, 40);
    if (preset === 'top') {
      this.camera.position.set(c.x, c.y + dist, c.z + 0.01);
    } else if (preset === 'front') {
      this.camera.position.set(c.x, c.y, c.z + dist);
    } else if (preset === 'right') {
      this.camera.position.set(c.x + dist, c.y, c.z);
    } else {
      const d = dist * 0.62;
      this.camera.position.set(c.x + d, c.y + d * 0.85, c.z + d);
    }
    this.controls.target.copy(c);
    this.controls.update();
  }

  loadBuffer(arrayBuffer, { preserveCamera = false } = {}) {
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
    const volumeCm3 = computeSignedVolumeMm3(geometry) / 1000.0;
    const triangles = geometry.index
      ? geometry.index.count / 3
      : geometry.attributes.position.count / 3;

    // Convert STL Z-up to Three.js Y-up, center X/Z, and rest bottom on bed (Y=0)
    geometry.rotateX(-Math.PI / 2);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    geometry.translate(-cx, -box.min.y, -cz);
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
    this.camera.far = Math.max(4000, this.modelRadius * 40);
    this.camera.updateProjectionMatrix();

    if (!preserveCamera) {
      this.setCameraView('iso');
    }

    return { dimensions, volumeCm3, triangles };
  }
}
