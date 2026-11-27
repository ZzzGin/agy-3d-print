/**
 * Antigravity 3D Printing Project — Declarative Walkthrough Engine (/sdk-walkthrough.js).
 *
 * Features:
 * - Minimalist centered vertical pill scrubber (no text clutter, no arrows, no play button,
 *   clean step dots + hover tooltip + drag/scroll scrubbing)
 * - Aspect-aware camera framing pullback so the assembly sits comfortably in the viewport
 * - Vertical scrollable parts list & bottom-right gesture hints
 * - Full Antigravity Day/Night & font-size token sync
 */
(function () {
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth01 = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
  const utils = { clamp, lerp, smooth01 };

  // Pull camera back comfortably so floating UI never crowds the assembly
  const BASE_ZOOM_OUT = 1.48;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  window.initProjectWalkthrough = async function initProjectWalkthrough(spec) {
    const THREE = window.THREE;
    if (!THREE) throw new Error('window.THREE is required before calling initProjectWalkthrough');

    const parts = Array.isArray(spec?.parts) ? spec.parts : [];
    const steps = Array.isArray(spec?.steps) && spec.steps.length
      ? spec.steps
      : [{
          phase: 'Overview',
          title: spec?.title || 'Assembled Project',
          desc: 'Scroll up and down to inspect the assembly.',
          cam: { yaw: 0.65, pitch: 0.45, dist: 190, target: [0, 20, 0] },
          callout: { pos: [0, 30, 0], text: 'Ready' },
          highlights: [],
        }];

    document.body.textContent = '';
    const stage = el('div', 'wk-stage');
    const canvas = el('canvas', 'wk-canvas');
    const calloutEl = el('div', 'wk-callout', 'Loading…');

    // 1. Minimalist centered vertical scrubber pill (no text/arrows/play button)
    const scrubber = el('aside', 'wk-scrubber');
    scrubber.setAttribute('aria-label', 'Step timeline');
    const track = el('div', 'wk-scrubber-track');
    const trackFill = el('div', 'wk-scrubber-fill');
    const trackThumb = el('div', 'wk-scrubber-thumb');
    const tipEl = el('div', 'wk-scrubber-tip', '');
    track.append(trackFill, trackThumb, tipEl);
    scrubber.appendChild(track);
    if (steps.length <= 1) scrubber.classList.add('hidden');

    // 2. Unified right vertical scrollable parts list (matches Objects tab)
    const partsPanel = el('aside', 'wk-parts-panel');
    const partsHeader = el('button', 'wk-parts-header');
    partsHeader.type = 'button';
    partsHeader.setAttribute('aria-expanded', 'true');
    const partsHeaderTitle = el('span', 'wk-parts-header-title');
    partsHeaderTitle.append(el('span', '', 'Parts'), el('span', 'wk-parts-count', String(parts.length)));
    const partsHeaderChevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    partsHeaderChevron.setAttribute('class', 'wk-parts-chevron');
    partsHeaderChevron.setAttribute('width', '12');
    partsHeaderChevron.setAttribute('height', '12');
    partsHeaderChevron.setAttribute('viewBox', '0 0 24 24');
    partsHeaderChevron.setAttribute('fill', 'none');
    partsHeaderChevron.setAttribute('stroke', 'currentColor');
    partsHeaderChevron.setAttribute('stroke-width', '2.2');
    partsHeaderChevron.setAttribute('stroke-linecap', 'round');
    partsHeaderChevron.setAttribute('stroke-linejoin', 'round');
    const chevronPoly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    chevronPoly.setAttribute('points', '6 9 12 15 18 9');
    partsHeaderChevron.appendChild(chevronPoly);
    partsHeader.append(partsHeaderTitle, partsHeaderChevron);
    const partsList = el('div', 'wk-parts-list');
    partsPanel.append(partsHeader, partsList);
    if (parts.length === 0) partsPanel.classList.add('hidden');

    partsHeader.addEventListener('click', () => {
      const collapsed = partsPanel.classList.toggle('wk-parts-collapsed');
      partsHeader.setAttribute('aria-expanded', String(!collapsed));
    });

    // 3. Bottom-center step caption card
    const stepCard = el('section', 'wk-step-card');
    const stepMeta = el('div', 'wk-step-meta');
    const phaseEl = el('span', 'wk-phase', 'OVERVIEW');
    const stepNumEl = el('span', 'wk-step-num', '0 / 0');
    stepMeta.append(phaseEl, stepNumEl);
    const stepTitleEl = el('h3', 'wk-step-title', 'Loading 3D parts…');
    const stepDescEl = el('p', 'wk-step-desc', 'Reading STL meshes from 3d-output/stl/…');
    stepCard.append(stepMeta, stepTitleEl, stepDescEl);

    // 4. Bottom-right vertical gesture hint card
    const hint = el('div', 'wk-hint');
    const hints = [
      ['Scroll', 'Scrub steps'],
      ['Drag', 'Rotate view'],
      ['Ctrl / Cmd + Drag', 'Pan view'],
      ['Ctrl / Cmd + Scroll', 'Zoom in / out'],
    ];
    for (const [k, label] of hints) {
      const row = el('div', 'wk-hint-row');
      row.append(el('kbd', '', k), el('span', '', label));
      hint.appendChild(row);
    }

    stage.append(canvas, calloutEl, scrubber, partsPanel, stepCard, hint);
    document.body.appendChild(stage);

    // Three.js scene setup
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 8000);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 0.88));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.22);
    keyLight.position.set(160, 260, 180);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.5);
    rimLight.position.set(-180, 130, -150);
    scene.add(rimLight);
    const bottomLight = new THREE.DirectionalLight(0xe2e8f0, 0.52);
    bottomLight.position.set(30, -200, 60);
    scene.add(bottomLight);

    // Load printable STL parts + populate vertical parts list
    const meshesById = {};
    const partBtnsById = {};
    let pinnedHighlightId = '';

    for (let pIdx = 0; pIdx < parts.length; pIdx++) {
      const part = parts[pIdx];
      const geom = await window.loadProjectSTL(part.file);
      geom.rotateX(-Math.PI / 2);
      geom.computeVertexNormals();

      const mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(part.color || '#3b82f6'),
        roughness: 0.34,
        metalness: 0.08,
        clearcoat: 0.16,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = part.id;
      scene.add(mesh);
      meshesById[part.id] = mesh;

      const btn = el('button', 'wk-part-item');
      btn.type = 'button';
      const cleanName = String(part.label || part.id || '').replace(/^\d+[\s._·-]*/, '').trim() || part.label || part.id;
      btn.title = cleanName;
      const idxSpan = el('span', 'wk-part-idx', String(pIdx + 1).padStart(2, '0'));
      const nameSpan = el('span', 'wk-part-name', cleanName);
      const sw = el('span', 'wk-swatch');
      sw.style.background = part.color || '#3b82f6';
      btn.append(idxSpan, nameSpan, sw);
      btn.addEventListener('click', () => {
        pinnedHighlightId = pinnedHighlightId === part.id ? '' : part.id;
        Object.entries(partBtnsById).forEach(([id, b]) => b.classList.toggle('active', id === pinnedHighlightId));
      });
      partsList.appendChild(btn);
      partBtnsById[part.id] = btn;
    }

    if (typeof spec?.buildReferenceObjects === 'function') {
      spec.buildReferenceObjects(scene, meshesById, THREE);
    }

    // Build clean step dots along the vertical scrubber track
    const maxT = Math.max(1, steps.length - 1);
    const dotBtns = steps.map((st, idx) => {
      const dot = el('button', 'wk-scrubber-dot');
      dot.type = 'button';
      dot.setAttribute('aria-label', `Step ${idx}: ${st.title}`);
      const pct = steps.length > 1 ? (idx / maxT) * 100 : 0;
      dot.style.top = `${pct}%`;
      dot.addEventListener('click', (e) => {
        e.stopPropagation();
        jumpToStep(idx);
      });
      track.appendChild(dot);
      return dot;
    });

    function aspectPullback() {
      const aspect = Math.max(0.45, camera.aspect || 1);
      // Automatically pull back further in narrow side panes so horizontal framing stays airy
      return aspect < 1 ? BASE_ZOOM_OUT / Math.pow(aspect, 0.62) : BASE_ZOOM_OUT;
    }

    const state = {
      targetT: 0,
      smoothT: 0,
      autoCam: true,
      xray: false,
      userOrbit: false,
      activeIdx: -1,
    };

    function stepFramedDist(rawDist) {
      return (rawDist || 160) * aspectPullback();
    }

    const camState = {
      yaw: steps[0].cam.yaw,
      pitch: steps[0].cam.pitch,
      dist: stepFramedDist(steps[0].cam.dist),
      target: new THREE.Vector3(...steps[0].cam.target),
    };
    const camGoal = {
      yaw: camState.yaw,
      pitch: camState.pitch,
      dist: camState.dist,
      target: camState.target.clone(),
    };

    function notifyParentConfig() {
      try {
        window.parent?.postMessage({
          type: 'AGY_WALKTHROUGH_STATE',
          autoCam: state.autoCam,
          xray: state.xray,
        }, '*');
      } catch {}
    }

    function jumpToStep(idx) {
      state.userOrbit = false;
      state.targetT = clamp(idx, 0, steps.length - 1);
    }

    window.addEventListener('message', (e) => {
      const d = e.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'AGY_WALKTHROUGH_CONFIG') {
        if (typeof d.autoCam === 'boolean') {
          state.autoCam = d.autoCam;
          if (state.autoCam) state.userOrbit = false;
        }
        if (typeof d.xray === 'boolean') {
          state.xray = d.xray;
        }
        if (d.resetView) {
          state.userOrbit = false;
          const sc = steps[Math.max(0, state.activeIdx)]?.cam || steps[0].cam;
          camGoal.yaw = sc.yaw;
          camGoal.pitch = sc.pitch;
          camGoal.dist = stepFramedDist(sc.dist);
          camGoal.target.set(...sc.target);
        }
        if (d.restart) {
          state.targetT = 0;
          state.smoothT = 0;
          state.userOrbit = false;
        }
        notifyParentConfig();
      }
    });
    notifyParentConfig();

    // Vertical scrubber hover preview & smooth drag scrubbing
    let scrubbingRail = false;

    function updateTooltipAtFraction(frac) {
      const idx = clamp(Math.round(frac * maxT), 0, steps.length - 1);
      tipEl.style.top = `${frac * 100}%`;
      tipEl.textContent = `Step ${idx} · ${steps[idx].title}`;
    }

    function scrubFromPointer(clientY) {
      const rect = track.getBoundingClientRect();
      const frac = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      state.userOrbit = false;
      state.targetT = frac * maxT;
      updateTooltipAtFraction(frac);
    }

    scrubber.addEventListener('pointerenter', (e) => {
      const rect = track.getBoundingClientRect();
      const frac = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      updateTooltipAtFraction(frac);
    });

    scrubber.addEventListener('pointermove', (e) => {
      if (scrubbingRail) {
        scrubFromPointer(e.clientY);
      } else {
        const rect = track.getBoundingClientRect();
        const frac = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
        updateTooltipAtFraction(frac);
      }
    });

    scrubber.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.wk-scrubber-dot')) return;
      scrubbingRail = true;
      scrubber.classList.add('dragging');
      scrubber.setPointerCapture(e.pointerId);
      scrubFromPointer(e.clientY);
    });

    const endScrub = (e) => {
      if (!scrubbingRail) return;
      scrubbingRail = false;
      scrubber.classList.remove('dragging');
      try { scrubber.releasePointerCapture(e.pointerId); } catch {}
    };
    scrubber.addEventListener('pointerup', endScrub);
    scrubber.addEventListener('pointercancel', endScrub);

    // Canvas orbit, pan, zoom, and scroll-to-scrub
    let dragging = false;
    let panMode = false;
    let prev = { x: 0, y: 0 };
    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      state.userOrbit = true;
      panMode = e.button === 2 || e.ctrlKey || e.metaKey;
      prev = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev = { x: e.clientX, y: e.clientY };
      if (!panMode) {
        camGoal.yaw -= dx * 0.0075;
        camGoal.pitch = clamp(camGoal.pitch + dy * 0.0075, -1.35, 1.45);
      } else {
        const s = camGoal.dist * 0.0014;
        camGoal.target.x -= dx * Math.cos(camGoal.yaw) * s;
        camGoal.target.z += dx * Math.sin(camGoal.yaw) * s;
        camGoal.target.y += dy * s;
      }
    });
    canvas.addEventListener('pointerup', (e) => {
      dragging = false;
      try { canvas.releasePointerCapture(e.pointerId); } catch {}
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    stage.addEventListener('wheel', (e) => {
      if (e.target.closest('.wk-parts-list')) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        state.userOrbit = true;
        camGoal.dist = clamp(camGoal.dist * (e.deltaY > 0 ? 1.07 : 0.93), 25, 3500);
      } else {
        state.userOrbit = false;
        let dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 20;
        state.targetT = clamp(state.targetT + dy * 0.0022, 0, maxT);
      }
    }, { passive: false });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        jumpToStep(Math.round(state.targetT) + 1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        jumpToStep(Math.round(state.targetT) - 1);
      }
    });

    function resize() {
      const w = stage.clientWidth || 1;
      const h = stage.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }
    new ResizeObserver(resize).observe(stage);
    resize();

    // Re-sync initial distance now that actual aspect ratio is known
    camState.dist = stepFramedDist(steps[0].cam.dist);
    camGoal.dist = camState.dist;

    const projVec = new THREE.Vector3();

    function animate() {
      requestAnimationFrame(animate);

      state.smoothT += (state.targetT - state.smoothT) * 0.12;
      if (Math.abs(state.targetT - state.smoothT) < 0.0005) state.smoothT = state.targetT;

      const pct = steps.length > 1 ? (state.smoothT / maxT) * 100 : 100;
      trackFill.style.height = `${pct}%`;
      trackThumb.style.top = `${pct}%`;

      const idx = clamp(Math.round(state.smoothT), 0, steps.length - 1);
      if (idx !== state.activeIdx) {
        state.activeIdx = idx;
        const st = steps[idx];
        phaseEl.textContent = st.phase || 'STEP';
        stepNumEl.textContent = `STEP ${idx} / ${steps.length - 1}`;
        stepTitleEl.textContent = st.title || '';
        stepDescEl.textContent = st.desc || '';
        calloutEl.textContent = st.callout?.text || '';
      }

      dotBtns.forEach((b, nIdx) => {
        b.classList.toggle('reached', nIdx <= state.smoothT + 0.05);
      });

      if (state.autoCam && !state.userOrbit && steps.length > 0) {
        const i0 = clamp(Math.floor(state.smoothT), 0, steps.length - 1);
        const i1 = Math.min(steps.length - 1, i0 + 1);
        const f = smooth01(state.smoothT - i0);
        const c0 = steps[i0].cam, c1 = steps[i1].cam;
        const pb = aspectPullback();
        camGoal.yaw = lerp(c0.yaw, c1.yaw, f);
        camGoal.pitch = lerp(c0.pitch, c1.pitch, f);
        camGoal.dist = lerp(c0.dist, c1.dist, f) * pb;
        camGoal.target.set(
          lerp(c0.target[0], c1.target[0], f),
          lerp(c0.target[1], c1.target[1], f),
          lerp(c0.target[2], c1.target[2], f),
        );
      }

      camState.yaw += (camGoal.yaw - camState.yaw) * 0.1;
      camState.pitch += (camGoal.pitch - camState.pitch) * 0.1;
      camState.dist += (camGoal.dist - camState.dist) * 0.1;
      camState.target.lerp(camGoal.target, 0.1);

      const cosP = Math.cos(camState.pitch);
      camera.position.set(
        camState.target.x + Math.sin(camState.yaw) * cosP * camState.dist,
        camState.target.y + Math.sin(camState.pitch) * camState.dist,
        camState.target.z + Math.cos(camState.yaw) * cosP * camState.dist,
      );
      camera.lookAt(camState.target);

      if (typeof spec?.evaluateTimeline === 'function') {
        spec.evaluateTimeline(state.smoothT, meshesById, { xray: state.xray }, utils);
      }

      const hlSet = new Set(steps[state.activeIdx]?.highlights || []);
      for (const [id, mesh] of Object.entries(meshesById)) {
        if (!mesh.material?.emissive) continue;
        if (pinnedHighlightId === id) {
          mesh.material.emissive.setHex(0x3b82f6);
          mesh.material.emissiveIntensity = 0.34;
        } else if (hlSet.has(id)) {
          mesh.material.emissive.setHex(0x38bdf8);
          mesh.material.emissiveIntensity = 0.15;
        } else {
          mesh.material.emissive.setHex(0x000000);
          mesh.material.emissiveIntensity = 0;
        }
      }

      const co = steps[state.activeIdx]?.callout;
      if (co?.pos && co?.text) {
        projVec.set(co.pos[0], co.pos[1], co.pos[2]).project(camera);
        if (projVec.z < 1) {
          const sx = (projVec.x * 0.5 + 0.5) * stage.clientWidth;
          const sy = (-projVec.y * 0.5 + 0.5) * stage.clientHeight;
          calloutEl.style.left = `${clamp(sx, 80, stage.clientWidth - 80)}px`;
          calloutEl.style.top = `${clamp(sy, 72, stage.clientHeight - 130)}px`;
          calloutEl.style.opacity = '1';
        } else {
          calloutEl.style.opacity = '0';
        }
      } else {
        calloutEl.style.opacity = '0';
      }

      renderer.render(scene, camera);
    }

    requestAnimationFrame(animate);
  };
})();
