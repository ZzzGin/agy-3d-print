/**
 * 3D Spatial Annotator (Option D):
 * - Always-on 3D orbit (no camera lock required!)
 * - Double-click surface -> drops a 3D surface pin
 * - Shift + drag (or optional one-hand Draw toggle) -> paints 3D surface ink ribbons
 * - Projected Retina #1, #2, ... badges with automatic occlusion ghosting
 * - Click any #N badge or comment card to smoothly fly back to its camera angle
 * - Multi-angle view clustering & automatic multi-shot PNG capture on submit
 */
import { isDarkTheme } from './viewer.js';

export class SpatialAnnotator {
  constructor(badgeCanvas, viewer, { onChange, onSelect } = {}) {
    this.canvas = badgeCanvas;
    this.ctx = badgeCanvas.getContext('2d');
    this.viewer = viewer;
    this.onChange = onChange || (() => {});
    this.onSelect = onSelect || (() => {});

    this.drawMode = false; // Optional one-handed draw toggle (Shift+drag always works!)
    this.color = '#ef4444';
    this.items = []; // [{ kind, color, meshObj, anchorWorld, anchorNormal, rawPoint, rawNormal, rawBounds, bookmark, comment }]
    this.selectedIndex = -1;
    this.screenBadges = []; // [{ index, x, y, occluded }] updated each frame

    this.activeStroke = null; // { samples: [], previewObj: null, color }
    this.dpr = 1;
    this.shiftDown = false;

    new ResizeObserver(() => this.resize()).observe(badgeCanvas.parentElement);
    this.resize();

    this._bindEvents();
    this.viewer.onFrame(() => this.redrawBadges());
  }

  setDrawMode(enabled) {
    this.drawMode = Boolean(enabled);
    this._syncCursor();
  }

  setColor(color) {
    if (color) this.color = color;
  }

  getItems() {
    return this.items;
  }

  setSelectedIndex(index) {
    this.selectedIndex = index;
    this.redrawBadges();
  }

  setComment(index, text) {
    if (this.items[index]) {
      this.items[index].comment = text;
    }
  }

  focusItem(index) {
    const item = this.items[index];
    if (!item) return;
    this.selectedIndex = index;
    this.viewer.flyToBookmark(item.bookmark);
    this.redrawBadges();
  }

  removeItem(index) {
    if (index < 0 || index >= this.items.length) return;
    const [removed] = this.items.splice(index, 1);
    if (removed?.meshObj) this.viewer.removeAnnotationObject(removed.meshObj);
    if (this.selectedIndex >= this.items.length) {
      this.selectedIndex = this.items.length - 1;
    }
    this.redrawBadges();
    this.onChange(this.items, { focusIndex: -1 });
  }

  undo() {
    if (!this.items.length) return;
    this.removeItem(this.items.length - 1);
  }

  clear() {
    this.viewer.clearAnnotationObjects();
    this.items = [];
    this.selectedIndex = -1;
    this.activeStroke = null;
    this.redrawBadges();
    this.onChange(this.items, { focusIndex: -1 });
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth || 1;
    const h = parent.clientHeight || 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.redrawBadges();
  }

  _localPoint(e) {
    const rect = this.viewer.getDomElement().getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _hitTestBadge(x, y) {
    // Prefer unoccluded badges first, topmost last-drawn first
    for (let pass = 0; pass < 2; pass++) {
      for (let i = this.screenBadges.length - 1; i >= 0; i--) {
        const b = this.screenBadges[i];
        if ((pass === 0 && b.occluded) || (pass === 1 && !b.occluded)) continue;
        if (Math.hypot(x - b.x, y - b.y) <= 13) return b.index;
      }
    }
    return -1;
  }

  _syncCursor(hoverBadge = false) {
    const dom = this.viewer.getDomElement();
    if (hoverBadge) {
      dom.style.cursor = 'pointer';
    } else if (this.drawMode || this.shiftDown || this.activeStroke) {
      dom.style.cursor = 'crosshair';
    } else {
      dom.style.cursor = '';
    }
  }

  _bindEvents() {
    const dom = this.viewer.getDomElement();

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') {
        this.shiftDown = true;
        this._syncCursor();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') {
        this.shiftDown = false;
        this._syncCursor();
      }
    });
    window.addEventListener('blur', () => {
      this.shiftDown = false;
      this._syncCursor();
    });

    // Double-click anywhere on the 3D mesh drops a 3D surface pin
    dom.addEventListener('dblclick', (e) => {
      if (!this.viewer.hasModel()) return;
      const pt = this._localPoint(e);
      if (this._hitTestBadge(pt.x, pt.y) >= 0) return;

      const sample = this.viewer.pickSurfaceWorld(pt.x, pt.y);
      if (!sample) return;
      e.preventDefault();
      this._addPinItem(sample, this.color);
    });

    // Capture-phase pointerdown intercepts badge clicks and Shift+drag / Draw-mode strokes
    dom.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.viewer.hasModel() || e.button !== 0) return;
        const pt = this._localPoint(e);

        // 1. Clicking a #N badge flies camera to its bookmark & focuses its input
        const badgeIdx = this._hitTestBadge(pt.x, pt.y);
        if (badgeIdx >= 0) {
          e.stopPropagation();
          e.preventDefault();
          this.focusItem(badgeIdx);
          this.onSelect(badgeIdx);
          return;
        }

        // 2. Shift + drag (or active Draw toggle) paints 3D surface ink
        if (e.shiftKey || this.drawMode) {
          const firstHit = this.viewer.pickSurfaceWorld(pt.x, pt.y);
          // In Draw-toggle mode, allow orbiting if dragging empty background!
          if (!firstHit && !e.shiftKey) return;

          e.stopPropagation();
          e.preventDefault();
          this.viewer.setControlsEnabled(false);
          try { dom.setPointerCapture(e.pointerId); } catch {}

          this.activeStroke = {
            pointerId: e.pointerId,
            color: this.color,
            samples: firstHit ? [firstHit] : [],
            previewObj: null,
          };
          this._syncCursor();
        }
      },
      true,
    );

    dom.addEventListener('pointermove', (e) => {
      const pt = this._localPoint(e);
      if (!this.activeStroke) {
        const overBadge = this._hitTestBadge(pt.x, pt.y) >= 0;
        this._syncCursor(overBadge);
        return;
      }

      const hit = this.viewer.pickSurfaceWorld(pt.x, pt.y);
      if (!hit) return;

      const samples = this.activeStroke.samples;
      const minStep = Math.max(0.25, this.viewer.modelRadius * 0.012);
      if (!samples.length || samples[samples.length - 1].worldPoint.distanceTo(hit.worldPoint) >= minStep) {
        samples.push(hit);
        if (samples.length >= 2) {
          if (this.activeStroke.previewObj) {
            this.viewer.removeAnnotationObject(this.activeStroke.previewObj);
          }
          this.activeStroke.previewObj = this.viewer.createSurfaceStrokeObject(samples, this.activeStroke.color);
        }
      }
    });

    const finishPointer = (e) => {
      if (!this.activeStroke || e.pointerId !== this.activeStroke.pointerId) return;
      try { dom.releasePointerCapture(e.pointerId); } catch {}
      const stroke = this.activeStroke;
      this.activeStroke = null;
      this.viewer.setControlsEnabled(true);
      this._syncCursor();

      const samples = stroke.samples;
      if (!samples.length) return;

      // Calculate total 3D arc length
      let arcLen = 0;
      for (let i = 1; i < samples.length; i++) {
        arcLen += samples[i].worldPoint.distanceTo(samples[i - 1].worldPoint);
      }

      const pinThreshold = Math.max(0.8, this.viewer.modelRadius * 0.025);
      if (samples.length < 2 || arcLen < pinThreshold) {
        if (stroke.previewObj) this.viewer.removeAnnotationObject(stroke.previewObj);
        this._addPinItem(samples[0], stroke.color);
      } else {
        this._addStrokeItem(samples, stroke.previewObj, stroke.color);
      }
    };

    dom.addEventListener('pointerup', finishPointer);
    dom.addEventListener('pointercancel', finishPointer);
  }

  _addPinItem(sample, color) {
    const meshObj = this.viewer.createSurfacePinObject(sample, color);
    const bookmark = this.viewer.getCameraBookmark();
    this.items.push({
      kind: 'pin',
      color,
      meshObj,
      anchorWorld: sample.worldPoint.clone(),
      anchorNormal: sample.worldNormal.clone(),
      rawPoint: sample.rawPoint,
      rawNormal: sample.rawNormal,
      rawBounds: null,
      bookmark,
      comment: '',
    });
    this.selectedIndex = this.items.length - 1;
    this.redrawBadges();
    this.onChange(this.items, { focusIndex: this.selectedIndex });
  }

  _addStrokeItem(samples, meshObj, color) {
    // Compute 3D centroid of stroke & pick closest sample as badge anchor
    let cx = 0, cy = 0, cz = 0;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    for (const s of samples) {
      cx += s.worldPoint.x;
      cy += s.worldPoint.y;
      cz += s.worldPoint.z;
      minX = Math.min(minX, s.rawPoint.x); maxX = Math.max(maxX, s.rawPoint.x);
      minY = Math.min(minY, s.rawPoint.y); maxY = Math.max(maxY, s.rawPoint.y);
      minZ = Math.min(minZ, s.rawPoint.z); maxZ = Math.max(maxZ, s.rawPoint.z);
    }
    cx /= samples.length; cy /= samples.length; cz /= samples.length;

    // Place the numbered badge at the highest Y (topmost in 3D view) sample so it sits neatly on the rim of a circle
    let anchorSample = samples[0];
    for (const s of samples) {
      if (s.worldPoint.y > anchorSample.worldPoint.y) anchorSample = s;
    }

    // Representative raw coordinate: raw centroid of the stroke
    const rawCenter = this.viewer.worldToRawStl({ x: cx, y: cy, z: cz });
    const bookmark = this.viewer.getCameraBookmark();

    this.items.push({
      kind: 'stroke',
      color,
      meshObj,
      anchorWorld: anchorSample.worldPoint.clone(),
      anchorNormal: anchorSample.worldNormal.clone(),
      rawPoint: rawCenter,
      rawNormal: anchorSample.rawNormal,
      rawBounds: {
        min: { x: minX, y: minY, z: minZ },
        max: { x: maxX, y: maxY, z: maxZ },
      },
      bookmark,
      comment: '',
    });
    this.selectedIndex = this.items.length - 1;
    this.redrawBadges();
    this.onChange(this.items, { focusIndex: this.selectedIndex });
  }

  /**
   * Draw crisp Retina #1, #2, ... badges projected from 3D world anchors.
   */
  redrawBadges({ onlyIndices = null } = {}) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.scale(this.dpr, this.dpr);

    this.screenBadges = [];

    this.items.forEach((item, idx) => {
      if (onlyIndices && !onlyIndices.has(idx)) return;
      const proj = this.viewer.projectWorldAnchor(item.anchorWorld, item.anchorNormal);
      if (!proj.visible) return;

      this.screenBadges.push({ index: idx, x: proj.x, y: proj.y, occluded: proj.occluded });

      const isSelected = idx === this.selectedIndex && !onlyIndices;
      const r = isSelected ? 12 : 10.5;

      ctx.save();
      ctx.globalAlpha = proj.occluded ? 0.3 : 1.0;

      if (!proj.occluded) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 2;
      }

      ctx.beginPath();
      ctx.arc(proj.x, proj.y, r, 0, Math.PI * 2);
      ctx.fillStyle = item.color;
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.lineWidth = isSelected ? 2.6 : 2;
      ctx.strokeStyle = '#ffffff';
      if (proj.occluded) ctx.setLineDash([3, 2]);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), proj.x, proj.y + 0.5);

      ctx.restore();
    });
  }

  _compositeCurrentFrame() {
    const webglCanvas = this.viewer.getCanvasElement();
    const out = document.createElement('canvas');
    out.width = webglCanvas.width;
    out.height = webglCanvas.height;
    const ctx = out.getContext('2d');

    const dark = isDarkTheme();
    const grad = ctx.createRadialGradient(
      out.width * 0.5, out.height * 0.44, out.width * 0.05,
      out.width * 0.5, out.height * 0.5, Math.max(out.width, out.height) * 0.75,
    );
    if (dark) {
      grad.addColorStop(0, '#232b3b');
      grad.addColorStop(1, '#0e1219');
    } else {
      grad.addColorStop(0, '#f8fafc');
      grad.addColorStop(1, '#dae3f0');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, out.width, out.height);

    ctx.drawImage(webglCanvas, 0, 0, out.width, out.height);
    ctx.drawImage(this.canvas, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  }

  /**
   * Automatically cluster annotations by camera angle and render a dedicated
   * composite PNG snapshot for each distinct viewing angle!
   */
  captureMultiAngleSnapshots() {
    if (!this.items.length) {
      return [{
        imageDataUrl: this._compositeCurrentFrame(),
        viewInfo: this.viewer.getCameraViewInfo(),
        itemIndices: [],
      }];
    }

    // Group annotations captured from similar camera directions & distances
    const clusters = [];
    this.items.forEach((item, idx) => {
      const dirA = item.bookmark.position.clone().sub(item.bookmark.target);
      const distA = dirA.length() || 1;
      dirA.divideScalar(distA);

      const match = clusters.find((c) => {
        const dirB = c.bookmark.position.clone().sub(c.bookmark.target);
        const distB = dirB.length() || 1;
        dirB.divideScalar(distB);
        const dot = dirA.dot(dirB);
        const distRatio = Math.abs(distA - distB) / Math.max(distA, distB);
        return dot >= 0.90 && distRatio < 0.35;
      });

      if (match) {
        match.itemIndices.push(idx);
      } else if (clusters.length < 6) {
        clusters.push({
          bookmark: item.bookmark,
          viewInfo: item.bookmark.viewInfo,
          itemIndices: [idx],
        });
      } else {
        clusters[clusters.length - 1].itemIndices.push(idx);
      }
    });

    const savedBookmark = this.viewer.getCameraBookmark();
    const snapshots = [];

    for (const cluster of clusters) {
      this.viewer.setCameraBookmarkImmediate(cluster.bookmark);
      this.redrawBadges({ onlyIndices: new Set(cluster.itemIndices) });
      snapshots.push({
        imageDataUrl: this._compositeCurrentFrame(),
        viewInfo: cluster.viewInfo,
        itemIndices: cluster.itemIndices,
      });
    }

    // Restore user's live camera angle seamlessly
    this.viewer.setCameraBookmarkImmediate(savedBookmark);
    this.redrawBadges();
    return snapshots;
  }
}
