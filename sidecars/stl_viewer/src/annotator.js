/**
 * Multi-File 3D Spatial Annotator (Objects Tab):
 * - Preserves 3D pins, 3D ink tubes, and camera bookmarks across multiple STL parts!
 * - Double-click surface -> drops a 3D surface pin
 * - Shift + drag -> paints 3D surface ink ribbons
 * - Renders global #1..#N Retina badges (matching the unified Comments Dock)
 * - Supports multi-part, multi-angle clustered PNG snapshot capture at submit time
 */
import { isDarkTheme } from './viewer.js';

let nextObjAnnotUid = 1;

export class SpatialAnnotator {
  constructor(badgeCanvas, viewer, { onItemAdded, onSelectUid, isMeasureActive } = {}) {
    this.canvas = badgeCanvas;
    this.ctx = badgeCanvas.getContext('2d');
    this.viewer = viewer;
    this.onItemAdded = onItemAdded || (() => {});
    this.onSelectUid = onSelectUid || (() => {});
    this.isMeasureActive = isMeasureActive || (() => false);

    this.drawMode = false;
    this.color = '#ef4444';
    this.modelContext = {
      key: '__default__',
      filePath: '',
      fileName: '',
      partLabel: '',
    };
    this.items = []; // Persistent across all STL files in the session
    this.selectedUid = '';
    this.screenBadges = []; // [{ uid, x, y, occluded }] for currently active STL

    this.activeStroke = null;
    this.dpr = 1;
    this.shiftDown = false;

    new ResizeObserver(() => this.resize()).observe(badgeCanvas.parentElement);
    this.resize();

    this._bindEvents();
    this.viewer.onFrame(() => this.redrawBadges());
  }

  setModelContext({ key, filePath = '', fileName = '', partLabel = '' }) {
    this.modelContext = {
      key: key || filePath || fileName || '__default__',
      filePath,
      fileName,
      partLabel,
    };
    this.viewer.setActiveModelKey(this.modelContext.key);
    this.redrawBadges();
  }

  setColor(color) {
    if (color) this.color = color;
  }

  getItems() {
    return this.items;
  }

  setSelectedUid(uid) {
    this.selectedUid = uid || '';
    this.redrawBadges();
  }

  focusByUid(uid) {
    const item = this.items.find((x) => x.uid === uid);
    if (!item) return;
    this.selectedUid = uid;
    this.viewer.flyToBookmark(item.bookmark);
    this.redrawBadges();
  }

  removeByUid(uid) {
    const idx = this.items.findIndex((x) => x.uid === uid);
    if (idx < 0) return;
    const [removed] = this.items.splice(idx, 1);
    if (removed?.meshObj) this.viewer.removeAnnotationObject(removed.meshObj);
    if (this.selectedUid === uid) this.selectedUid = '';
    this.redrawBadges();
  }

  clear() {
    this.viewer.clearAnnotationObjects();
    this.items = [];
    this.selectedUid = '';
    this.activeStroke = null;
    this.redrawBadges();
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
    for (let pass = 0; pass < 2; pass++) {
      for (let i = this.screenBadges.length - 1; i >= 0; i--) {
        const b = this.screenBadges[i];
        if ((pass === 0 && b.occluded) || (pass === 1 && !b.occluded)) continue;
        if (Math.hypot(x - b.x, y - b.y) <= 13) return b.uid;
      }
    }
    return '';
  }

  _syncCursor(hoverBadge = false, eShift = false, eAlt = false) {
    const dom = this.viewer.getDomElement();
    if (hoverBadge) {
      dom.style.cursor = 'pointer';
    } else if (this.drawMode || this.shiftDown || eShift || this.activeStroke) {
      dom.style.cursor = 'crosshair';
    } else if (!this.isMeasureActive() && !eAlt) {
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

    dom.addEventListener('dblclick', (e) => {
      if (!this.viewer.hasModel() || this.isMeasureActive() || e.altKey) return;
      const pt = this._localPoint(e);
      if (this._hitTestBadge(pt.x, pt.y)) return;

      const sample = this.viewer.pickSurfaceWorld(pt.x, pt.y);
      if (!sample) return;
      e.preventDefault();
      this._addPinItem(sample, this.color);
    });

    dom.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.viewer.hasModel() || e.button !== 0) return;
        const pt = this._localPoint(e);

        const badgeUid = this._hitTestBadge(pt.x, pt.y);
        if (badgeUid) {
          e.stopPropagation();
          e.preventDefault();
          this.focusByUid(badgeUid);
          this.onSelectUid(badgeUid);
          return;
        }

        if (e.shiftKey || this.drawMode) {
          const firstHit = this.viewer.pickSurfaceWorld(pt.x, pt.y);
          if (!firstHit && !e.shiftKey) return;

          e.stopPropagation();
          e.preventDefault();
          this.viewer.setControlsEnabled(false);
          try { dom.setPointerCapture(e.pointerId); } catch {}

          this.activeStroke = {
            pointerId: e.pointerId,
            color: this.color,
            modelKey: this.modelContext.key,
            samples: firstHit ? [firstHit] : [],
            previewObj: null,
          };
          this._syncCursor(false, true);
        }
      },
      true,
    );

    dom.addEventListener('pointermove', (e) => {
      const pt = this._localPoint(e);
      if (!this.activeStroke) {
        const overBadge = Boolean(this._hitTestBadge(pt.x, pt.y));
        this._syncCursor(overBadge, e.shiftKey, e.altKey);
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
          this.activeStroke.previewObj = this.viewer.createSurfaceStrokeObject(
            samples,
            this.activeStroke.color,
            this.activeStroke.modelKey,
          );
        }
      }
    });

    const finishPointer = (e) => {
      if (!this.activeStroke || e.pointerId !== this.activeStroke.pointerId) return;
      try { dom.releasePointerCapture(e.pointerId); } catch {}
      const stroke = this.activeStroke;
      this.activeStroke = null;
      this.viewer.setControlsEnabled(true);
      this._syncCursor(false, e.shiftKey);

      const samples = stroke.samples;
      if (!samples.length) return;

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
    const ctx = this.modelContext;
    const meshObj = this.viewer.createSurfacePinObject(sample, color, ctx.key);
    const bookmark = this.viewer.getCameraBookmark();
    const uid = `obj_${nextObjAnnotUid++}`;
    const item = {
      uid,
      displayNum: this.items.length + 1,
      modelKey: ctx.key,
      filePath: ctx.filePath,
      fileName: ctx.fileName,
      partLabel: ctx.partLabel,
      dimensions: this.viewer.lastMetrics?.dimensions || null,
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
    };
    this.items.push(item);
    this.selectedUid = uid;
    this.onItemAdded(item);
    this.redrawBadges();
  }

  _addStrokeItem(samples, meshObj, color) {
    const ctx = this.modelContext;
    let cx = 0, cy = 0, cz = 0;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    let anchorSample = samples[0];
    for (const s of samples) {
      cx += s.worldPoint.x;
      cy += s.worldPoint.y;
      cz += s.worldPoint.z;
      minX = Math.min(minX, s.rawPoint.x); maxX = Math.max(maxX, s.rawPoint.x);
      minY = Math.min(minY, s.rawPoint.y); maxY = Math.max(maxY, s.rawPoint.y);
      minZ = Math.min(minZ, s.rawPoint.z); maxZ = Math.max(maxZ, s.rawPoint.z);
      if (s.worldPoint.y > anchorSample.worldPoint.y) anchorSample = s;
    }
    cx /= samples.length; cy /= samples.length; cz /= samples.length;

    const rawCenter = this.viewer.worldToRawStl({ x: cx, y: cy, z: cz });
    const bookmark = this.viewer.getCameraBookmark();
    const uid = `obj_${nextObjAnnotUid++}`;

    const item = {
      uid,
      displayNum: this.items.length + 1,
      modelKey: ctx.key,
      filePath: ctx.filePath,
      fileName: ctx.fileName,
      partLabel: ctx.partLabel,
      dimensions: this.viewer.lastMetrics?.dimensions || null,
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
    };
    this.items.push(item);
    this.selectedUid = uid;
    this.onItemAdded(item);
    this.redrawBadges();
  }

  redrawBadges({ onlyUids = null } = {}) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.scale(this.dpr, this.dpr);

    if (!onlyUids) this.screenBadges = [];
    const activeKey = this.modelContext.key;

    for (const item of this.items) {
      if (item.modelKey !== activeKey) continue;
      if (onlyUids && !onlyUids.has(item.uid)) continue;

      const proj = this.viewer.projectWorldAnchor(item.anchorWorld, item.anchorNormal);
      if (!proj.visible) continue;

      if (!onlyUids) {
        this.screenBadges.push({ uid: item.uid, x: proj.x, y: proj.y, occluded: proj.occluded });
      }

      const isSelected = item.uid === this.selectedUid && !onlyUids;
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
      ctx.fillText(String(item.displayNum || 1), proj.x, proj.y + 0.5);

      ctx.restore();
    }
  }

  _compositeCurrentFrame() {
    const webglCanvas = this.viewer.getCanvasElement();
    const out = document.createElement('canvas');
    out.width = webglCanvas.width;
    out.height = webglCanvas.height;
    const ctx = out.getContext('2d');

    const dark = isDarkTheme();
    const bgComputed = getComputedStyle(document.body).backgroundColor;
    ctx.fillStyle = bgComputed && bgComputed !== 'rgba(0, 0, 0, 0)'
      ? bgComputed
      : (dark ? '#141618' : '#f7f7f8');
    ctx.fillRect(0, 0, out.width, out.height);

    ctx.drawImage(webglCanvas, 0, 0, out.width, out.height);
    ctx.drawImage(this.canvas, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  }

  /**
   * Capture multi-angle clustered snapshots for all annotations belonging to the
   * currently loaded `modelKey`.
   */
  captureSnapshotsForActiveModel() {
    const activeKey = this.modelContext.key;
    const modelItems = this.items.filter((x) => x.modelKey === activeKey);
    if (!modelItems.length) return [];

    const clusters = [];
    for (const item of modelItems) {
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
        match.items.push(item);
      } else if (clusters.length < 6) {
        clusters.push({
          bookmark: item.bookmark,
          viewInfo: item.bookmark.viewInfo,
          items: [item],
        });
      } else {
        clusters[clusters.length - 1].items.push(item);
      }
    }

    const savedBookmark = this.viewer.getCameraBookmark();
    const snapshots = [];

    for (const cluster of clusters) {
      this.viewer.setCameraBookmarkImmediate(cluster.bookmark);
      const uidSet = new Set(cluster.items.map((x) => x.uid));
      this.redrawBadges({ onlyUids: uidSet });
      const sampleItem = cluster.items[0];
      const labelPrefix = sampleItem.partLabel || sampleItem.fileName || 'Part';
      snapshots.push({
        source: 'objects',
        imageDataUrl: this._compositeCurrentFrame(),
        viewLabel: `${labelPrefix} · ${cluster.viewInfo.viewLabel}`,
        itemUids: cluster.items.map((x) => x.uid),
        displayNums: cluster.items.map((x) => x.displayNum),
      });
    }

    this.viewer.setCameraBookmarkImmediate(savedBookmark);
    this.redrawBadges();
    return snapshots;
  }
}
