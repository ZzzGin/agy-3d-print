/**
 * Carbon Forge Tethered 3D Callout Renderer (`callout_renderer.js`).
 *
 * Replaces overlapping on-feature dots with CAD-style 45°-elbow leader lines
 * routed outward from the model center with automatic vertical anti-overlap
 * spacing and live-updating machined callout pills (`[01] Comment preview…`).
 */

function truncateComment(raw, maxChars = 28) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s;
}

function resolveVerticalCollisions(group, minY, maxY, minGap = 32) {
  if (group.length <= 1) {
    if (group.length === 1) {
      group[0].shelfY = Math.max(minY, Math.min(maxY, group[0].shelfY));
    }
    return;
  }
  group.sort((a, b) => a.shelfY - b.shelfY);
  // Forward pass (push down)
  group[0].shelfY = Math.max(minY, group[0].shelfY);
  for (let i = 1; i < group.length; i++) {
    if (group[i].shelfY < group[i - 1].shelfY + minGap) {
      group[i].shelfY = group[i - 1].shelfY + minGap;
    }
  }
  // Backward pass (pull up if overflowed maxY)
  const last = group.length - 1;
  if (group[last].shelfY > maxY) {
    group[last].shelfY = maxY;
    for (let i = last - 1; i >= 0; i--) {
      if (group[i].shelfY > group[i + 1].shelfY - minGap) {
        group[i].shelfY = Math.max(minY, group[i + 1].shelfY - minGap);
      }
    }
  }
}

/**
 * Draw all visible 3D callouts onto a 2D canvas context (already scaled by DPR)
 * and return hit-test bounding boxes in CSS pixels.
 */
export function drawTetheredCallouts(ctx, entries, {
  width,
  height,
  dark = true,
  selectedUid = '',
  isSnapshot = false,
  pulsePhase = 0,
} = {}) {
  const hitBoxes = [];
  if (!entries?.length) return hitBoxes;

  const minY = 58;
  const maxY = Math.max(minY + 24, height - (isSnapshot ? 26 : 64));
  const marginX = 12;
  const boxH = 25;
  const badgeW = 24;
  const elbowDx = 28;
  const shelfDx = 18;
  const reachX = elbowDx + shelfDx;

  // Measure each callout pill & pick optimal side (+1 right, -1 left)
  const layoutItems = entries.map((e) => {
    const numStr = String(e.displayNum || 1).padStart(2, '0');
    const commentTxt = truncateComment(e.comment, isSnapshot ? 34 : 28);
    const displayTxt = commentTxt || (isSnapshot ? '' : (e.fallbackLabel || 'Pin'));
    const hasComment = Boolean(commentTxt);

    let boxW = badgeW;
    if (displayTxt) {
      ctx.font = '550 11.5px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      boxW = Math.ceil(badgeW + ctx.measureText(displayTxt).width + 18);
    }

    const cx = Number.isFinite(e.centerX) ? e.centerX : width * 0.5;
    const cy = Number.isFinite(e.centerY) ? e.centerY : height * 0.5;
    const nBias = (e.normDx || 0) * 18;
    let dir = (e.x - cx + nBias) >= 0 ? 1 : -1;

    // Flip side if chosen side would clip off viewport and opposite side has room
    if (dir === 1 && e.x + reachX + boxW > width - marginX && e.x - reachX - boxW >= marginX) {
      dir = -1;
    } else if (dir === -1 && e.x - reachX - boxW < marginX && e.x + reachX + boxW <= width - marginX) {
      dir = 1;
    }

    const dyPref = (e.y < cy ? -26 : 24) + (e.normDy || 0) * 8;
    const shelfY = Math.max(minY, Math.min(maxY, e.y + dyPref));

    return {
      ...e,
      numStr,
      displayTxt,
      hasComment,
      boxW,
      dir,
      shelfY,
    };
  });

  const leftGroup = layoutItems.filter((it) => it.dir < 0);
  const rightGroup = layoutItems.filter((it) => it.dir > 0);
  resolveVerticalCollisions(leftGroup, minY, maxY, 31);
  resolveVerticalCollisions(rightGroup, minY, maxY, 31);

  for (const it of layoutItems) {
    const isSel = !isSnapshot && it.uid === selectedUid;
    const occluded = Boolean(it.occluded);
    const dir = it.dir;

    const elbowX = Math.max(marginX + 8, Math.min(width - marginX - 8, it.x + dir * elbowDx));
    let attachX = elbowX + dir * shelfDx;
    let boxX = dir > 0 ? attachX : attachX - it.boxW;
    boxX = Math.max(marginX, Math.min(Math.max(marginX, width - marginX - it.boxW), boxX));
    attachX = dir > 0 ? boxX : boxX + it.boxW;
    const boxY = it.shelfY - boxH * 0.5;

    ctx.save();
    ctx.globalAlpha = occluded ? 0.32 : 1.0;

    // 1. Subtle sonar pulse on selected/active surface anchor
    if (!occluded && !isSnapshot && (isSel || layoutItems.length <= 4)) {
      ctx.save();
      ctx.strokeStyle = it.color;
      ctx.globalAlpha = (1 - pulsePhase) * (isSel ? 0.72 : 0.42);
      ctx.lineWidth = isSel ? 1.6 : 1.2;
      ctx.beginPath();
      ctx.arc(it.x, it.y, 5.5 + pulsePhase * (isSel ? 11 : 7.5), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Crisp 45°-elbow CAD leader line
    ctx.strokeStyle = it.color;
    ctx.lineWidth = isSel ? 2.1 : 1.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (occluded) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(it.x, it.y);
    ctx.lineTo(elbowX, it.shelfY);
    ctx.lineTo(attachX, it.shelfY);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3. Precision surface target dot (keeps geometry feature 100% unobstructed)
    ctx.beginPath();
    ctx.arc(it.x, it.y, isSel ? 5.2 : 4.4, 0, Math.PI * 2);
    ctx.fillStyle = it.color;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // 4. Machined Carbon Forge Callout Pill
    if (!occluded) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
    }
    ctx.fillStyle = dark ? 'rgba(20, 23, 30, 0.94)' : 'rgba(255, 255, 255, 0.96)';
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, it.boxW, boxH, 5);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Colored index block on left edge
    ctx.fillStyle = it.color;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, badgeW, boxH, it.displayTxt ? [5, 0, 0, 5] : 5);
    ctx.fill();

    // Pill border
    ctx.strokeStyle = isSel
      ? it.color
      : (dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.16)');
    ctx.lineWidth = isSel ? 1.6 : 1;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, it.boxW, boxH, 5);
    ctx.stroke();

    // Monospace index text (`01`, `02`, ...)
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(it.numStr, boxX + badgeW * 0.5, it.shelfY + 0.5);

    // Comment snippet or fallback label
    if (it.displayTxt) {
      ctx.fillStyle = it.hasComment
        ? (dark ? '#f1f3f7' : '#15171a')
        : (dark ? '#8a94a6' : '#68707d');
      ctx.font = '550 11.5px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(it.displayTxt, boxX + badgeW + 8, it.shelfY + 0.5);
    }

    ctx.restore();

    if (!isSnapshot) {
      hitBoxes.push({
        uid: it.uid,
        occluded,
        ax: it.x,
        ay: it.y,
        x0: boxX,
        y0: boxY,
        x1: boxX + it.boxW,
        y1: boxY + boxH,
      });
    }
  }

  return hitBoxes;
}

export function hitTestCallout(hitBoxes, x, y) {
  if (!hitBoxes?.length) return '';
  for (let pass = 0; pass < 2; pass++) {
    for (let i = hitBoxes.length - 1; i >= 0; i--) {
      const b = hitBoxes[i];
      if ((pass === 0 && b.occluded) || (pass === 1 && !b.occluded)) continue;
      if (x >= b.x0 - 2 && x <= b.x1 + 2 && y >= b.y0 - 2 && y <= b.y1 + 2) {
        return b.uid;
      }
      if (Math.hypot(x - b.ax, y - b.ay) <= 12) {
        return b.uid;
      }
    }
  }
  return '';
}
