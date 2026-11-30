/**
 * Bottom-left 3D axis gizmo for the Objects tab — Carbon Forge Machined Edition.
 *
 * Draws the STL coordinate frame (X Signal Orange, Y Laser Emerald, Z Cyan-Blue —
 * Z is the print-up axis) projected from the live camera orientation, depth-sorted
 * with machined rounded-square caps. Clicking an axis snaps the camera view.
 */
import * as THREE from 'three';

// Three.js world -> STL frame: STL X = world X, STL Y = world -Z, STL Z = world Y
const AXES = [
  { label: 'X', dir: new THREE.Vector3(1, 0, 0), color: '#ff5722', pos: 'right', neg: 'left' },
  { label: 'Y', dir: new THREE.Vector3(0, 0, -1), color: '#10b981', pos: 'back', neg: 'front' },
  { label: 'Z', dir: new THREE.Vector3(0, 1, 0), color: '#38bdf8', pos: 'top', neg: 'bottom' },
];

const VIEW_NAMES = {
  right: 'Right view (+X)',
  left: 'Left view (−X)',
  back: 'Back view (+Y)',
  front: 'Front view (−Y)',
  top: 'Top view (+Z)',
  bottom: 'Bottom view (−Z)',
};

export class AxisGizmo {
  constructor(canvas, viewer) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.viewer = viewer;
    this.dpr = 1;
    this.hoverView = '';
    this.hitTargets = [];
    this._q = new THREE.Quaternion();

    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();

    canvas.addEventListener('pointermove', (e) => {
      const hit = this._hit(e);
      if (hit !== this.hoverView) {
        this.hoverView = hit;
        canvas.style.cursor = hit ? 'pointer' : 'default';
        canvas.title = hit ? VIEW_NAMES[hit] : 'Click an axis to snap the view';
      }
    });
    canvas.addEventListener('pointerleave', () => {
      this.hoverView = '';
    });
    canvas.addEventListener('click', (e) => {
      const hit = this._hit(e);
      if (hit && this.viewer.hasModel()) this.viewer.setCameraView(hit);
    });

    viewer.onFrame(() => this.draw());
  }

  resize() {
    const w = this.canvas.clientWidth || 90;
    const h = this.canvas.clientHeight || 90;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
  }

  _hit(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best = '';
    let bestD = Infinity;
    for (const t of this.hitTargets) {
      const d = Math.hypot(x - t.x, y - t.y);
      if (d <= t.r + 3 && d < bestD) {
        bestD = d;
        best = t.view;
      }
    }
    return best;
  }

  draw() {
    if (this.canvas.offsetParent === null) return;
    const ctx = this.ctx;
    const w = this.canvas.width / this.dpr;
    const h = this.canvas.height / this.dpr;
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.31;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.scale(this.dpr, this.dpr);

    this._q.copy(this.viewer.camera.quaternion).invert();
    const items = [];
    for (const ax of AXES) {
      for (const sign of [1, -1]) {
        const v = ax.dir.clone().multiplyScalar(sign).applyQuaternion(this._q);
        items.push({
          ax,
          positive: sign > 0,
          view: sign > 0 ? ax.pos : ax.neg,
          x: cx + v.x * R,
          y: cy - v.y * R,
          z: v.z,
        });
      }
    }
    items.sort((a, b) => a.z - b.z);

    this.hitTargets = [];
    ctx.lineCap = 'round';
    for (const it of items) {
      const hovered = it.view === this.hoverView;
      const facing = 0.55 + 0.45 * Math.max(0, it.z);
      if (it.positive) {
        ctx.strokeStyle = it.ax.color;
        ctx.globalAlpha = 0.88 * facing;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(it.x, it.y);
        ctx.stroke();

        const half = hovered ? 8.5 : 7.5;
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.roundRect(it.x - half, it.y - half, half * 2, half * 2, 3.5);
        ctx.fillStyle = it.ax.color;
        ctx.fill();
        if (hovered) {
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(it.ax.label, it.x, it.y + 0.5);
        this.hitTargets.push({ view: it.view, x: it.x, y: it.y, r: half + 1.5 });
      } else {
        const half = hovered ? 6 : 4.5;
        ctx.globalAlpha = hovered ? 0.92 : 0.48 * facing;
        ctx.beginPath();
        ctx.roundRect(it.x - half, it.y - half, half * 2, half * 2, 2.5);
        ctx.fillStyle = it.ax.color;
        ctx.fill();
        this.hitTargets.push({ view: it.view, x: it.x, y: it.y, r: half + 2 });
      }
    }
    ctx.globalAlpha = 1;

    // Center hub
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = getComputedStyle(this.canvas).color || '#94a3b8';
    ctx.fill();
  }
}
