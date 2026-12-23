(() => {
  const canvas = document.getElementById("planimeter-canvas");
  const ctx = canvas.getContext("2d");

  const areaPxEl = document.getElementById("area-px");
  const areaCmEl = document.getElementById("area-cm");
  const wheelTurnsEl = document.getElementById("wheel-turns");
  const vertexCountEl = document.getElementById("vertex-count");
  const totalCmEl = document.getElementById("total-cm");
  const targetDiffEl = document.getElementById("target-diff");
  const scaleInput = document.getElementById("scale-input");
  const targetAreaInput = document.getElementById("target-area");
  const gridVisibleInput = document.getElementById("grid-visible");
  const gridSnapInput = document.getElementById("grid-snap");
  const gridSizeInput = document.getElementById("grid-size");
  const territoryNameInput = document.getElementById("territory-name");
  const btnSaveTerritory = document.getElementById("btn-save-territory");
  const territoryListEl = document.getElementById("territory-list");
  const btnTrace = document.getElementById("btn-trace");
  const btnClear = document.getElementById("btn-clear");
  const presetButtons = document.querySelectorAll(".preset-btn");

  const TERRITORY_COLORS = [
    { stroke: "#38d39f", fill: "rgba(56, 211, 159, 0.16)" },
    { stroke: "#d4b46a", fill: "rgba(212, 180, 106, 0.16)" },
    { stroke: "#6bc5d2", fill: "rgba(107, 197, 210, 0.16)" },
    { stroke: "#e39ec1", fill: "rgba(227, 158, 193, 0.16)" },
    { stroke: "#8fd175", fill: "rgba(143, 209, 117, 0.16)" },
  ];

  const state = {
    width: 0,
    height: 0,
    dpr: 1,
    points: [],
    territories: [],
    activeTerritoryId: null,
    nextTerritoryId: 1,
    isDrawing: false,
    isClosed: false,
    isAnimating: false,
    animIndex: 0,
    pointer: { x: 0, y: 0 },
    pole: { x: 140, y: 140 },
    poleArmLen: 220,
    tracerArmLen: 220,
    wheelRadius: 14,
    wheelAngle1: 0,
    wheelAngle2: 0,
    lastTarget: null,
    pulsePhase: 0,
    keys: new Set(),
    targetPointer: { x: 0, y: 0 },
    collisionFlash: 0,
  };

  function resize() {
    const rect = canvas.getBoundingClientRect();
    state.dpr = window.devicePixelRatio || 1;
    state.width = rect.width;
    state.height = rect.height;
    canvas.width = Math.max(1, Math.floor(rect.width * state.dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * state.dpr));
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    state.pole = {
      x: Math.max(80, state.width * 0.16),
      y: Math.max(80, state.height * 0.78),
    };
    const arm = Math.min(Math.max(180, Math.hypot(state.width, state.height) * 0.34), 380);
    state.poleArmLen = arm;
    state.tracerArmLen = arm;

    if (state.points.length === 0) {
      state.pointer = { x: state.width * 0.5, y: state.height * 0.5 };
      state.targetPointer = { ...state.pointer };
    }
    render();
  }

  function computeSignedArea(pts) {
    if (pts.length < 3) return 0;
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return 0.5 * sum;
  }

  function solveElbow(pole, target, r1, r2) {
    const dx = target.x - pole.x;
    const dy = target.y - pole.y;
    let d = Math.hypot(dx, dy);
    const maxReach = r1 + r2 - 0.5;
    const minReach = Math.abs(r1 - r2) + 0.5;

    if (d > maxReach) d = maxReach;
    if (d < minReach) d = minReach;

    const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
    const ux = dx / (Math.hypot(dx, dy) || 1);
    const uy = dy / (Math.hypot(dx, dy) || 1);

    const mx = pole.x + a * ux;
    const my = pole.y + a * uy;

    return {
      x: mx - h * uy,
      y: my + h * ux,
    };
  }

  function updateReadouts() {
    const signedArea = computeSignedArea(state.points);
    const areaPx = Math.abs(signedArea);
    const pxPerCm = Math.max(1, Number(scaleInput.value) || 38);
    const areaCm = areaPx / (pxPerCm * pxPerCm);
    const wheelCircumference = 2 * Math.PI * state.wheelRadius;
    const wheelTurns = signedArea / (state.tracerArmLen * wheelCircumference);

    areaPxEl.textContent = Math.round(areaPx).toLocaleString();
    areaCmEl.textContent = areaCm.toFixed(2);
    wheelTurnsEl.textContent = wheelTurns.toFixed(3);
    vertexCountEl.textContent = String(state.points.length);

    const totalPx = state.territories.reduce(
      (sum, t) => sum + Math.abs(computeSignedArea(t.points)),
      0
    );
    totalCmEl.textContent = (totalPx / (pxPerCm * pxPerCm)).toFixed(2);

    const targetCm = Math.max(0.01, Number(targetAreaInput.value) || 50);
    const diffCm = areaCm - targetCm;
    const pct = (areaCm / targetCm) * 100;
    const sign = diffCm >= 0 ? "+" : "";
    targetDiffEl.textContent = `${pct.toFixed(1)}% (${sign}${diffCm.toFixed(1)})`;
    const err = Math.abs(areaCm - targetCm) / targetCm;
    if (areaCm === 0) {
      targetDiffEl.style.color = "var(--muted)";
    } else if (err <= 0.05) {
      targetDiffEl.style.color = "var(--jade)";
    } else if (err <= 0.2) {
      targetDiffEl.style.color = "var(--brass)";
    } else {
      targetDiffEl.style.color = "var(--danger)";
    }
  }

  function getGridSize() {
    return Math.min(96, Math.max(8, Number(gridSizeInput.value) || 24));
  }

  function getGridBounds() {
    const pad = Math.min(44, Math.max(20, Math.min(state.width, state.height) * 0.055));
    const inset = 8;
    const left = pad + inset;
    const top = pad + inset;
    const right = Math.max(left + 40, state.width - pad - inset);
    const bottom = Math.max(top + 40, state.height - pad - inset);
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
    };
  }

  function clampToBounds(pos) {
    const b = getGridBounds();
    return {
      x: Math.min(b.right, Math.max(b.left, pos.x)),
      y: Math.min(b.bottom, Math.max(b.top, pos.y)),
    };
  }

  function snapPoint(pos) {
    const clamped = clampToBounds(pos);
    if (!gridSnapInput.checked) return clamped;
    const b = getGridBounds();
    const g = getGridSize();
    const sx = b.left + Math.round((clamped.x - b.left) / g) * g;
    const sy = b.top + Math.round((clamped.y - b.top) / g) * g;
    return clampToBounds({ x: sx, y: sy });
  }

  function pointToCell(pos) {
    const b = getGridBounds();
    const g = getGridSize();
    const col = Math.floor((pos.x - b.left) / g);
    const row = Math.floor((pos.y - b.top) / g);
    const maxCols = Math.max(0, Math.ceil(b.width / g) - 1);
    const maxRows = Math.max(0, Math.ceil(b.height / g) - 1);
    if (col < 0 || row < 0 || col > maxCols || row > maxRows) return null;
    return { col, row, x: b.left + col * g, y: b.top + row * g, size: g };
  }

  function isPointInPolygon(pt, polygon) {
    if (polygon.length < 3) return false;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].x, yi = polygon[i].y;
      const xj = polygon[j].x, yj = polygon[j].y;
      const intersect =
        yi > pt.y !== yj > pt.y &&
        pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi || 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function orientation(a, b, c) {
    return (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
  }

  function onSegment(a, b, p) {
    return (
      p.x <= Math.max(a.x, b.x) + 1e-6 &&
      p.x >= Math.min(a.x, b.x) - 1e-6 &&
      p.y <= Math.max(a.y, b.y) + 1e-6 &&
      p.y >= Math.min(a.y, b.y) - 1e-6
    );
  }

  function segmentsIntersect(a, b, c, d) {
    const o1 = orientation(a, b, c);
    const o2 = orientation(a, b, d);
    const o3 = orientation(c, d, a);
    const o4 = orientation(c, d, b);

    if (o1 * o2 < 0 && o3 * o4 < 0) return true;
    if (Math.abs(o1) < 1e-6 && onSegment(a, b, c)) return true;
    if (Math.abs(o2) < 1e-6 && onSegment(a, b, d)) return true;
    if (Math.abs(o3) < 1e-6 && onSegment(c, d, a)) return true;
    if (Math.abs(o4) < 1e-6 && onSegment(c, d, b)) return true;
    return false;
  }

  function wouldSelfIntersect(pts, newPt, closing = false) {
    const n = pts.length;
    if (n < 3) return false;
    const last = pts[n - 1];
    // For closing edge (last -> pts[0]), skip both adjacent edges: (0,1) and (n-2,n-1)
    const startIdx = closing ? 1 : 0;
    const endIdx = n - 2;
    for (let i = startIdx; i < endIdx; i++) {
      if (segmentsIntersect(last, newPt, pts[i], pts[i + 1])) {
        return true;
      }
    }
    return false;
  }

  function findTerritoryAt(pos) {
    for (let i = state.territories.length - 1; i >= 0; i--) {
      const t = state.territories[i];
      if (isPointInPolygon(pos, t.points)) return t;
    }
    return null;
  }

  function drawGridOverlay() {
    if (!gridVisibleInput.checked) return;
    const b = getGridBounds();
    const g = getGridSize();
    const cols = Math.floor(b.width / g);
    const rows = Math.floor(b.height / g);

    ctx.save();
    // Grid boundary highlight with corner brackets
    ctx.strokeStyle = "rgba(56, 211, 159, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(b.left, b.top, b.width, b.height);

    const br = 14;
    ctx.strokeStyle = "rgba(212, 180, 106, 0.85)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(b.left, b.top + br);
    ctx.lineTo(b.left, b.top);
    ctx.lineTo(b.left + br, b.top);
    // Top-right
    ctx.moveTo(b.right - br, b.top);
    ctx.lineTo(b.right, b.top);
    ctx.lineTo(b.right, b.top + br);
    // Bottom-right
    ctx.moveTo(b.right, b.bottom - br);
    ctx.lineTo(b.right, b.bottom);
    ctx.lineTo(b.right - br, b.bottom);
    // Bottom-left
    ctx.moveTo(b.left + br, b.bottom);
    ctx.lineTo(b.left, b.bottom);
    ctx.lineTo(b.left, b.bottom - br);
    ctx.stroke();

    // Shade territory cells for saved territories using their own colors
    for (const t of state.territories) {
      if (t.points.length < 3) continue;
      const isActive = t.id === state.activeTerritoryId;
      ctx.fillStyle = isActive ? "rgba(56, 211, 159, 0.14)" : t.color.fill;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const cx = b.left + (c + 0.5) * g;
          const cy = b.top + (r + 0.5) * g;
          if (isPointInPolygon({ x: cx, y: cy }, t.points)) {
            ctx.fillRect(b.left + c * g, b.top + r * g, g, g);
            if (isActive) {
              ctx.fillStyle = "rgba(56, 211, 159, 0.45)";
              ctx.fillRect(cx - 1, cy - 1, 2, 2);
              ctx.fillStyle = "rgba(56, 211, 159, 0.14)";
            }
          }
        }
      }
    }

    // Active traced shape territory cells & exposed cell boundary visualization
    const active = state.territories.find((t) => t.id === state.activeTerritoryId);
    const activePoly = active ? active.points : state.points;
    if (activePoly.length >= 3) {
      const occupied = new Set();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const cx = b.left + (c + 0.5) * g;
          const cy = b.top + (r + 0.5) * g;
          if (isPointInPolygon({ x: cx, y: cy }, activePoly)) {
            occupied.add(`${c},${r}`);
            if (!active) {
              ctx.fillStyle = "rgba(56, 211, 159, 0.11)";
              ctx.fillRect(b.left + c * g, b.top + r * g, g, g);
              ctx.fillStyle = "rgba(56, 211, 159, 0.4)";
              ctx.fillRect(cx - 1, cy - 1, 2, 2);
            }
          }
        }
      }

      // Draw crisp boundary visualization along exposed edges of occupied territory cells
      ctx.strokeStyle = "rgba(212, 180, 106, 0.78)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (const key of occupied) {
        const [c, r] = key.split(",").map(Number);
        const x = b.left + c * g;
        const y = b.top + r * g;
        if (!occupied.has(`${c},${r - 1}`)) {
          ctx.moveTo(x, y);
          ctx.lineTo(x + g, y);
        }
        if (!occupied.has(`${c + 1},${r}`)) {
          ctx.moveTo(x + g, y);
          ctx.lineTo(x + g, y + g);
        }
        if (!occupied.has(`${c},${r + 1}`)) {
          ctx.moveTo(x, y + g);
          ctx.lineTo(x + g, y + g);
        }
        if (!occupied.has(`${c - 1},${r}`)) {
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + g);
        }
      }
      ctx.stroke();
    }

    // Hovered grid cell highlight
    const cell = pointToCell(state.pointer);
    if (cell) {
      ctx.fillStyle = "rgba(212, 180, 106, 0.14)";
      ctx.fillRect(cell.x, cell.y, cell.size, cell.size);
      ctx.strokeStyle = "rgba(212, 180, 106, 0.65)";
      ctx.lineWidth = 1.25;
      ctx.strokeRect(cell.x + 0.5, cell.y + 0.5, cell.size - 1, cell.size - 1);
    }

    // Grid coordinate header labels along top & left boundaries
    const labelStep = g < 20 ? 2 : 1;
    ctx.font = "500 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.fillStyle = "rgba(134, 176, 162, 0.9)";

    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    for (let c = 0; c < cols; c += labelStep) {
      const x = b.left + c * g + g * 0.5;
      ctx.fillText(String(c), x, b.top - 10);
    }

    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let r = 0; r < rows; r += labelStep) {
      const y = b.top + r * g + g * 0.5;
      ctx.fillText(String(r), b.left - 12, y);
    }

    // Origin & max boundary coordinate stamps
    ctx.fillStyle = "rgba(212, 180, 106, 0.85)";
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText("(0,0)", b.left - 8, b.top - 8);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(`(${Math.max(0, cols - 1)},${Math.max(0, rows - 1)})`, b.right + 4, b.bottom + 4);

    // Floating coordinate badge near hovered cell
    if (cell) {
      const text = `(${cell.col}, ${cell.row})`;
      const bx = Math.min(b.right - 56, cell.x + cell.size + 6);
      const by = Math.max(b.top + 4, cell.y - 4);
      ctx.fillStyle = "rgba(7, 20, 17, 0.86)";
      ctx.fillRect(bx, by, 52, 18);
      ctx.strokeStyle = "rgba(56, 211, 159, 0.45)";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, 52, 18);
      ctx.fillStyle = "#38d39f";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, bx + 26, by + 9);
    }

    ctx.restore();
  }

  function getCentroid(pts) {
    if (pts.length === 0) return { x: 0, y: 0 };
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / pts.length, y: sy / pts.length };
  }

  function renderTerritoryList() {
    territoryListEl.innerHTML = "";
    const pxPerCm = Math.max(1, Number(scaleInput.value) || 38);

    for (const t of state.territories) {
      const li = document.createElement("li");
      li.className = "territory-item" + (t.id === state.activeTerritoryId ? " active" : "");

      const meta = document.createElement("div");
      meta.className = "territory-meta";

      const swatch = document.createElement("span");
      swatch.className = "territory-swatch";
      swatch.style.background = t.color.stroke;

      const name = document.createElement("span");
      name.className = "territory-name";
      name.textContent = t.name;

      meta.appendChild(swatch);
      meta.appendChild(name);

      const area = document.createElement("span");
      area.className = "territory-area";
      const areaCm = Math.abs(computeSignedArea(t.points)) / (pxPerCm * pxPerCm);
      area.textContent = `${areaCm.toFixed(1)}cm²`;

      const del = document.createElement("button");
      del.type = "button";
      del.className = "territory-del";
      del.title = "Delete territory";
      del.textContent = "×";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        state.territories = state.territories.filter((item) => item.id !== t.id);
        if (state.activeTerritoryId === t.id) {
          state.activeTerritoryId = null;
        }
        renderTerritoryList();
        render();
      });

      li.addEventListener("click", () => {
        state.activeTerritoryId = t.id;
        state.points = t.points.map((p) => ({ ...p }));
        if (state.points.length > 0) {
          state.pointer = { ...state.points[0] };
        }
        renderTerritoryList();
        render();
      });

      li.appendChild(meta);
      li.appendChild(area);
      li.appendChild(del);
      territoryListEl.appendChild(li);
    }
  }

  function saveCurrentTerritory() {
    if (state.points.length < 3) return;
    const rawName = territoryNameInput.value.trim();
    const name = rawName || `Territory ${state.nextTerritoryId}`;
    const color = TERRITORY_COLORS[(state.nextTerritoryId - 1) % TERRITORY_COLORS.length];
    const territory = {
      id: state.nextTerritoryId++,
      name,
      color,
      points: state.points.map((p) => ({ ...p })),
    };
    state.territories.push(territory);
    state.activeTerritoryId = territory.id;
    territoryNameInput.value = "";
    renderTerritoryList();
    render();
  }

  function drawTerritories() {
    const pxPerCm = Math.max(1, Number(scaleInput.value) || 38);
    ctx.save();
    for (const t of state.territories) {
      if (t.points.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(t.points[0].x, t.points[0].y);
      for (let i = 1; i < t.points.length; i++) {
        ctx.lineTo(t.points[i].x, t.points[i].y);
      }
      ctx.closePath();
      ctx.fillStyle = t.color.fill;
      ctx.fill();
      ctx.strokeStyle = t.color.stroke;
      ctx.lineWidth = t.id === state.activeTerritoryId ? 2.5 : 1.5;
      ctx.setLineDash(t.id === state.activeTerritoryId ? [] : [5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      const c = getCentroid(t.points);
      const areaCm = Math.abs(computeSignedArea(t.points)) / (pxPerCm * pxPerCm);
      ctx.font = "600 12px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(4, 18, 14, 0.72)";
      ctx.fillText(`${t.name} · ${areaCm.toFixed(1)} cm²`, c.x + 1, c.y + 1);
      ctx.fillStyle = t.color.stroke;
      ctx.fillText(`${t.name} · ${areaCm.toFixed(1)} cm²`, c.x, c.y);
    }
    ctx.restore();
  }

  function drawTerraceGarden() {
    const w = state.width;
    const h = state.height;
    const pad = Math.min(44, Math.max(20, Math.min(w, h) * 0.055));

    // Outer garden lawn / deep emerald moss ground
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.1, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
    bgGrad.addColorStop(0, "#103228");
    bgGrad.addColorStop(0.65, "#0a211b");
    bgGrad.addColorStop(1, "#05120f");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle stone courtyard terrace floor
    const tx = pad;
    const ty = pad;
    const tw = Math.max(40, w - pad * 2);
    const th = Math.max(40, h - pad * 2);

    ctx.save();
    ctx.fillStyle = "#0e2921";
    ctx.fillRect(tx, ty, tw, th);

    // Courtyard jade-stone tile grid
    const tile = 48;
    ctx.strokeStyle = "rgba(126, 200, 168, 0.075)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = tx; x <= tx + tw; x += tile) {
      ctx.moveTo(x, ty);
      ctx.lineTo(x, ty + th);
    }
    for (let y = ty; y <= ty + th; y += tile) {
      ctx.moveTo(tx, y);
      ctx.lineTo(tx + tw, y);
    }
    ctx.stroke();

    // Inner stone border (imperial stepped balustrade line)
    ctx.strokeStyle = "rgba(212, 180, 106, 0.42)";
    ctx.lineWidth = 2;
    ctx.strokeRect(tx, ty, tw, th);

    ctx.strokeStyle = "rgba(56, 211, 159, 0.2)";
    ctx.lineWidth = 1;
    ctx.strokeRect(tx + 8, ty + 8, Math.max(0, tw - 16), Math.max(0, th - 16));

    // Fine inlaid drafting grid inside the inner courtyard
    if (gridVisibleInput.checked) {
      const minor = getGridSize();
      ctx.strokeStyle = "rgba(56, 211, 159, 0.09)";
      ctx.beginPath();
      for (let x = tx + 8; x <= tx + tw - 8; x += minor) {
        ctx.moveTo(x, ty + 8);
        ctx.lineTo(x, ty + th - 8);
      }
      for (let y = ty + 8; y <= ty + th - 8; y += minor) {
        ctx.moveTo(tx + 8, y);
        ctx.lineTo(tx + tw - 8, y);
      }
      ctx.stroke();
    }

    // Tranquil reflecting lotus pond in the top-right terrace corner
    const pondR = Math.min(w, h) * 0.14;
    const pondX = tx + tw - pondR * 0.9;
    const pondY = ty + pondR * 0.85;
    if (pondR > 30) {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(pondX, pondY, pondR * 1.15, pondR * 0.82, -0.18, 0, Math.PI * 2);
      const waterGrad = ctx.createRadialGradient(pondX - pondR * 0.2, pondY - pondR * 0.2, 6, pondX, pondY, pondR * 1.2);
      waterGrad.addColorStop(0, "rgba(44, 138, 124, 0.42)");
      waterGrad.addColorStop(0.7, "rgba(17, 68, 62, 0.55)");
      waterGrad.addColorStop(1, "rgba(8, 36, 33, 0.7)");
      ctx.fillStyle = waterGrad;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(154, 178, 166, 0.32)";
      ctx.stroke();

      // Gentle concentric water ripples
      ctx.strokeStyle = "rgba(160, 235, 210, 0.14)";
      ctx.lineWidth = 1;
      for (const rr of [0.32, 0.54, 0.74]) {
        ctx.beginPath();
        ctx.ellipse(pondX + 6, pondY + 4, pondR * rr, pondR * rr * 0.7, -0.18, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Lotus pads
      const pads = [
        { dx: -pondR * 0.38, dy: pondR * 0.18, r: 12, notch: 0.4 },
        { dx: pondR * 0.28, dy: -pondR * 0.16, r: 14, notch: -1.1 },
        { dx: -pondR * 0.08, dy: -pondR * 0.28, r: 10, notch: 1.8 },
      ];
      for (const p of pads) {
        ctx.beginPath();
        ctx.moveTo(pondX + p.dx, pondY + p.dy);
        ctx.arc(pondX + p.dx, pondY + p.dy, p.r, p.notch + 0.35, p.notch + Math.PI * 2 - 0.15);
        ctx.closePath();
        ctx.fillStyle = "rgba(42, 132, 92, 0.78)";
        ctx.fill();
        ctx.strokeStyle = "rgba(116, 218, 172, 0.35)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Soft lotus blossom
      const bx = pondX + pondR * 0.28;
      const by = pondY - pondR * 0.16;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(bx + Math.cos(a) * 5, by + Math.sin(a) * 5, 5, 2.5, a, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(244, 194, 206, 0.85)";
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(bx, by, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = "#e8c872";
      ctx.fill();
      ctx.restore();
    }

    // Perimeter imperial garden shrubs (pruned jade bushes)
    const shrubs = [
      { x: tx + 18, y: ty + 18, r: 22 },
      { x: tx + 52, y: ty + 12, r: 14 },
      { x: tx + 12, y: ty + 52, r: 15 },
      { x: tx + tw - 18, y: ty + th - 18, r: 24 },
      { x: tx + tw - 54, y: ty + th - 14, r: 16 },
      { x: tx + tw - 14, y: ty + th - 56, r: 15 },
    ];
    for (const s of shrubs) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(20, 74, 56, 0.72)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(s.x - s.r * 0.22, s.y - s.r * 0.22, s.r * 0.62, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(42, 128, 96, 0.48)";
      ctx.fill();
    }

    // Four corner imperial stone lanterns with warm amber glow
    const corners = [
      { x: tx, y: ty },
      { x: tx + tw, y: ty },
      { x: tx + tw, y: ty + th },
      { x: tx, y: ty + th },
    ];
    for (const c of corners) {
      const glow = ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, 32);
      glow.addColorStop(0, "rgba(245, 204, 118, 0.45)");
      glow.addColorStop(1, "rgba(245, 204, 118, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(c.x, c.y, 32, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#d4b46a";
      ctx.strokeStyle = "#0a1c17";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(c.x, c.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Bamboo stalks accenting the lower-left edge
    const bambooBases = [tx - 6, tx + 6, tx + 18];
    for (let i = 0; i < bambooBases.length; i++) {
      const bx = bambooBases[i];
      const by = ty + th * (0.42 + i * 0.06);
      ctx.strokeStyle = "rgba(68, 168, 120, 0.55)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(bx, ty + th - 6);
      ctx.quadraticCurveTo(bx - 12, by + 40, bx - 4, by);
      ctx.stroke();

      ctx.fillStyle = "rgba(86, 196, 140, 0.5)";
      ctx.beginPath();
      ctx.ellipse(bx + 6, by + 18, 11, 3, -0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(bx - 12, by + 42, 10, 2.8, 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawShape() {
    if (state.points.length === 0) return;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(state.points[0].x, state.points[0].y);
    for (let i = 1; i < state.points.length; i++) {
      ctx.lineTo(state.points[i].x, state.points[i].y);
    }
    if (state.points.length >= 3) {
      ctx.closePath();
      ctx.fillStyle = "rgba(56, 211, 159, 0.14)";
      ctx.fill();
    }

    ctx.strokeStyle = "#38d39f";
    ctx.lineWidth = 2.2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();

    const start = state.points[0];
    ctx.beginPath();
    ctx.arc(start.x, start.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#d4b46a";
    ctx.fill();
    ctx.restore();
  }

  function drawMechanicalWheel(x, y, armAngle, spinAngle, label) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(armAngle);

    // Outer jade-rimmed carriage shadow
    ctx.fillStyle = "rgba(4, 16, 13, 0.55)";
    ctx.fillRect(-13, -11, 26, 22);

    // Brass axle bracket
    ctx.fillStyle = "#163b31";
    ctx.strokeStyle = "#d4b46a";
    ctx.lineWidth = 1.5;
    ctx.fillRect(-12, -8, 24, 16);
    ctx.strokeRect(-12, -8, 24, 16);

    // Spinning boundary wheel face (top-down banded cylinder effect)
    const ticks = 8;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-10, -5.5, 20, 11);
    ctx.clip();
    const wGrad = ctx.createLinearGradient(0, -6, 0, 6);
    wGrad.addColorStop(0, "#1d6b52");
    wGrad.addColorStop(0.5, "#38d39f");
    wGrad.addColorStop(1, "#124234");
    ctx.fillStyle = wGrad;
    ctx.fillRect(-10, -5.5, 20, 11);

    ctx.strokeStyle = "rgba(7, 20, 17, 0.72)";
    ctx.lineWidth = 1.5;
    for (let i = -2; i <= ticks; i++) {
      const offset = ((i * 5 + (spinAngle * 6)) % 28 + 28) % 28 - 14;
      ctx.beginPath();
      ctx.moveTo(offset, -6);
      ctx.lineTo(offset, 6);
      ctx.stroke();
    }
    ctx.restore();

    // Rim outline
    ctx.strokeStyle = "#e6f6f0";
    ctx.lineWidth = 0.8;
    ctx.strokeRect(-10, -5.5, 20, 11);

    // Center rivet
    ctx.beginPath();
    ctx.arc(0, 0, 2, 0, Math.PI * 2);
    ctx.fillStyle = "#d4b46a";
    ctx.fill();

    if (label) {
      ctx.rotate(-armAngle);
      ctx.font = "600 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "rgba(212, 180, 106, 0.85)";
      ctx.textAlign = "center";
      ctx.fillText(label, 0, -14);
    }

    ctx.restore();
  }

  function drawPivotPoint(x, y, radius, phase, isCentral) {
    const pulse = 0.5 + 0.5 * Math.sin(phase);
    ctx.save();

    // Animated jade aura
    const auraR = radius * (isCentral ? 2.4 + pulse * 0.6 : 1.9 + pulse * 0.35);
    const glow = ctx.createRadialGradient(x, y, radius * 0.4, x, y, auraR);
    glow.addColorStop(0, `rgba(56, 211, 159, ${isCentral ? 0.38 : 0.24})`);
    glow.addColorStop(1, "rgba(56, 211, 159, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, auraR, 0, Math.PI * 2);
    ctx.fill();

    // Rotating outer brass filigree ring
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(isCentral ? phase * 0.35 : -phase * 0.25);
    ctx.strokeStyle = "rgba(212, 180, 106, 0.72)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(0, 0, radius + 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Main pivot housing
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#0d221c";
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#d4b46a";
    ctx.stroke();

    // Jade cabochon core
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = isCentral ? "#38d39f" : "#229e76";
    ctx.fill();

    // Specular highlight
    ctx.beginPath();
    ctx.arc(x - radius * 0.16, y - radius * 0.16, radius * 0.18, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(230, 246, 240, 0.75)";
    ctx.fill();

    ctx.restore();
  }

  function drawMechanicalArm(x1, y1, x2, y2, thickness) {
    ctx.save();
    // Drop shadow
    ctx.beginPath();
    ctx.moveTo(x1, y1 + 3);
    ctx.lineTo(x2, y2 + 3);
    ctx.strokeStyle = "rgba(4, 16, 13, 0.45)";
    ctx.lineWidth = thickness + 4;
    ctx.lineCap = "round";
    ctx.stroke();

    // Outer brass girder
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = "#b89652";
    ctx.lineWidth = thickness + 2;
    ctx.lineCap = "round";
    ctx.stroke();

    // Inner jade inlay channel
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = "#163b31";
    ctx.lineWidth = Math.max(2, thickness - 3);
    ctx.lineCap = "round";
    ctx.stroke();

    // Luminous jade spine
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = "rgba(56, 211, 159, 0.65)";
    ctx.lineWidth = 1.4;
    ctx.lineCap = "round";
    ctx.stroke();

    // Decorative rivets along the arm
    for (const t of [0.22, 0.78]) {
      const rx = x1 + (x2 - x1) * t;
      const ry = y1 + (y2 - y1) * t;
      ctx.beginPath();
      ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = "#e6f6f0";
      ctx.fill();
    }
    ctx.restore();
  }

  function drawJadeTabletNode(x, y, size, phase, label, isPrimary) {
    const pulse = 0.5 + 0.5 * Math.sin(phase);
    const half = size * 0.5;
    const r = 6;

    ctx.save();
    ctx.translate(x, y);

    // Animated emerald glow behind the jade tablet
    const glowR = size * (isPrimary ? 1.45 + pulse * 0.25 : 1.25 + pulse * 0.18);
    const glow = ctx.createRadialGradient(0, 0, size * 0.2, 0, 0, glowR);
    glow.addColorStop(0, `rgba(56, 211, 159, ${isPrimary ? 0.36 : 0.24})`);
    glow.addColorStop(1, "rgba(56, 211, 159, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Tablet drop shadow
    ctx.fillStyle = "rgba(4, 14, 11, 0.65)";
    ctx.beginPath();
    ctx.roundRect(-half + 2, -half + 4, size, size, r);
    ctx.fill();

    // Carved jade tablet body
    const tGrad = ctx.createLinearGradient(-half, -half, half, half);
    tGrad.addColorStop(0, "#248f6c");
    tGrad.addColorStop(0.5, "#155943");
    tGrad.addColorStop(1, "#0b3327");
    ctx.fillStyle = tGrad;
    ctx.strokeStyle = "#d4b46a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-half, -half, size, size, r);
    ctx.fill();
    ctx.stroke();

    // Inner engraved brass inlay frame
    ctx.strokeStyle = "rgba(212, 180, 106, 0.5)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(-half + 4, -half + 4, size - 8, size - 8, 3);
    ctx.stroke();

    // Rotating jade seal ring inside tablet
    ctx.save();
    ctx.rotate(isPrimary ? phase * 0.45 : -phase * 0.32);
    ctx.strokeStyle = "rgba(56, 211, 159, 0.85)";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(0, 0, half * 0.48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Center cabochon pin
    ctx.beginPath();
    ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = isPrimary ? "#38d39f" : "#d4b46a";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-1.2, -1.2, 1.4, 0, Math.PI * 2);
    ctx.fillStyle = "#e6f6f0";
    ctx.fill();

    if (label) {
      ctx.font = "600 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillStyle = "rgba(230, 246, 240, 0.9)";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(label, 0, half + 5);
    }

    ctx.restore();
  }

  function drawPlanimeter(target) {
    if (state.lastTarget) {
      const dx = target.x - state.lastTarget.x;
      const dy = target.y - state.lastTarget.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.01) {
        const dir = dx >= 0 ? 1 : -1;
        state.wheelAngle1 += (dist / state.wheelRadius) * 0.45 * dir;
        state.wheelAngle2 += (dist / state.wheelRadius) * 0.85 * dir;
      }
    }
    state.lastTarget = { x: target.x, y: target.y };

    const elbow = solveElbow(state.pole, target, state.poleArmLen, state.tracerArmLen);

    ctx.save();
    // Mechanical connecting arms (Pole Arm & Tracer Arm)
    drawMechanicalArm(state.pole.x, state.pole.y, elbow.x, elbow.y, 9);
    drawMechanicalArm(elbow.x, elbow.y, target.x, target.y, 7);

    // Boundary Wheel 1 (Pole Arm midpoint)
    const w1x = (state.pole.x + elbow.x) * 0.5;
    const w1y = (state.pole.y + elbow.y) * 0.5;
    const armAngle1 = Math.atan2(elbow.y - state.pole.y, elbow.x - state.pole.x);
    drawMechanicalWheel(w1x, w1y, armAngle1, state.wheelAngle1, "W1");

    // Boundary Wheel 2 (Tracer Arm midpoint)
    const w2x = (elbow.x + target.x) * 0.5;
    const w2y = (elbow.y + target.y) * 0.5;
    const armAngle2 = Math.atan2(target.y - elbow.y, target.x - elbow.x);
    drawMechanicalWheel(w2x, w2y, armAngle2, state.wheelAngle2, "W2");

    // Two Jade-Tablet Nodes: Fixed Pole Tablet & Central Elbow Tablet
    drawJadeTabletNode(state.pole.x, state.pole.y, 34, state.pulsePhase, "NODE A", false);
    drawJadeTabletNode(elbow.x, elbow.y, 30, state.pulsePhase + 1.2, "NODE B", true);

    // Tracer lens reticle
    const hitFlash = state.collisionFlash > 0.01;
    if (hitFlash) {
      ctx.beginPath();
      ctx.arc(target.x, target.y, 14 + (1 - state.collisionFlash) * 10, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(224, 108, 117, ${state.collisionFlash * 0.85})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(target.x, target.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = hitFlash ? "rgba(224, 108, 117, 0.28)" : "rgba(56, 211, 159, 0.2)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = hitFlash ? "#e06c75" : "#e6f6f0";
    ctx.stroke();

    ctx.strokeStyle = "rgba(56, 211, 159, 0.9)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(target.x - 12, target.y);
    ctx.lineTo(target.x + 12, target.y);
    ctx.moveTo(target.x, target.y - 12);
    ctx.lineTo(target.x, target.y + 12);
    ctx.stroke();

    ctx.restore();
  }

  function render() {
    ctx.clearRect(0, 0, state.width, state.height);
    drawTerraceGarden();
    drawGridOverlay();
    drawTerritories();
    drawShape();
    drawPlanimeter(state.pointer);
    updateReadouts();
  }

  function getCanvasPos(e) {
    const rect = canvas.getBoundingClientRect();
    return snapPoint({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
  }

  function loadPreset(name) {
    state.isAnimating = false;
    const cx = state.width * 0.56;
    const cy = state.height * 0.48;
    const r = Math.min(state.width, state.height) * 0.22;

    if (name === "square") {
      state.points = [
        { x: cx - r, y: cy - r },
        { x: cx + r, y: cy - r },
        { x: cx + r, y: cy + r },
        { x: cx - r, y: cy + r },
      ];
    } else if (name === "triangle") {
      state.points = [
        { x: cx, y: cy - r * 1.1 },
        { x: cx + r * 1.15, y: cy + r * 0.85 },
        { x: cx - r * 1.15, y: cy + r * 0.85 },
      ];
    } else if (name === "lshape") {
      state.points = [
        { x: cx - r, y: cy - r },
        { x: cx, y: cy - r },
        { x: cx, y: cy },
        { x: cx + r, y: cy },
        { x: cx + r, y: cy + r },
        { x: cx - r, y: cy + r },
      ];
    } else if (name === "circle") {
      const steps = 64;
      state.points = Array.from({ length: steps }, (_, i) => {
        const a = (i / steps) * Math.PI * 2;
        return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
      });
    }

    if (state.points.length > 0) {
      state.isClosed = true;
      state.pointer = { ...state.points[0] };
      state.targetPointer = { ...state.points[0] };
    }
    render();
  }

  function animateTrace() {
    if (state.points.length < 2) return;
    state.isAnimating = true;
    state.animIndex = 0;

    function step() {
      if (!state.isAnimating) return;
      state.pointer = state.points[state.animIndex % state.points.length];
      render();
      state.animIndex += 1;
      if (state.animIndex <= state.points.length) {
        requestAnimationFrame(step);
      } else {
        state.isAnimating = false;
      }
    }

    requestAnimationFrame(step);
  }

  canvas.addEventListener("pointerdown", (e) => {
    state.isAnimating = false;
    const rawRect = canvas.getBoundingClientRect();
    const rawPos = { x: e.clientX - rawRect.left, y: e.clientY - rawRect.top };
    const hit = findTerritoryAt(rawPos);
    if (hit && state.points.length === 0) {
      state.activeTerritoryId = hit.id;
      state.pointer = clampToBounds(rawPos);
      renderTerritoryList();
      render();
      return;
    }

    const pos = getCanvasPos(e);
    if (state.isClosed) {
      state.points = [];
      state.isClosed = false;
    }

    // Detect closed path when clicking near the starting vertex
    if (state.points.length >= 3) {
      const start = state.points[0];
      if (Math.hypot(pos.x - start.x, pos.y - start.y) <= 14) {
        if (!wouldSelfIntersect(state.points, start, true)) {
          state.isClosed = true;
          state.isDrawing = false;
          state.pointer = { ...start };
          state.targetPointer = { ...start };
          render();
          return;
        }
        state.collisionFlash = 1;
        return;
      }
    }

    // Prevent invalid self-intersecting edges
    if (wouldSelfIntersect(state.points, pos, false)) {
      state.collisionFlash = 1;
      return;
    }

    state.activeTerritoryId = null;
    state.isDrawing = true;
    state.points.push(pos);
    state.pointer = pos;
    state.targetPointer = pos;
    renderTerritoryList();
    render();
  });

  canvas.addEventListener("pointermove", (e) => {
    const pos = getCanvasPos(e);
    state.targetPointer = pos;
    if (state.isDrawing && !state.isClosed) {
      const last = state.points[state.points.length - 1];
      if (!last || Math.hypot(pos.x - last.x, pos.y - last.y) >= 8) {
        if (wouldSelfIntersect(state.points, pos, false)) {
          state.collisionFlash = 1;
        } else {
          state.points.push(pos);
        }
      }
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.target && ["INPUT", "TEXTAREA"].includes(e.target.tagName)) return;
    const key = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d"].includes(key)) {
      e.preventDefault();
      state.isAnimating = false;
      state.keys.add(key);
    }
    if (key === "shift") state.keys.add("shift");
  });

  window.addEventListener("keyup", (e) => {
    state.keys.delete(e.key.toLowerCase());
  });

  window.addEventListener("pointerup", () => {
    state.isDrawing = false;
  });

  btnClear.addEventListener("click", () => {
    state.isAnimating = false;
    state.isClosed = false;
    state.points = [];
    render();
  });

  btnTrace.addEventListener("click", animateTrace);
  btnSaveTerritory.addEventListener("click", saveCurrentTerritory);
  gridVisibleInput.addEventListener("change", render);
  gridSizeInput.addEventListener("input", render);
  scaleInput.addEventListener("input", () => {
    renderTerritoryList();
    updateReadouts();
  });
  targetAreaInput.addEventListener("input", updateReadouts);

  presetButtons.forEach((btn) => {
    btn.addEventListener("click", () => loadPreset(btn.dataset.preset));
  });

  window.addEventListener("resize", resize);
  resize();
  loadPreset("square");

  function updateMovement() {
    let vx = 0;
    let vy = 0;
    if (state.keys.has("arrowleft") || state.keys.has("a")) vx -= 1;
    if (state.keys.has("arrowright") || state.keys.has("d")) vx += 1;
    if (state.keys.has("arrowup") || state.keys.has("w")) vy -= 1;
    if (state.keys.has("arrowdown") || state.keys.has("s")) vy += 1;

    if (vx !== 0 || vy !== 0) {
      const len = Math.hypot(vx, vy);
      const speed = state.keys.has("shift") ? 7.5 : 4.0;
      const next = {
        x: state.targetPointer.x + (vx / len) * speed,
        y: state.targetPointer.y + (vy / len) * speed,
      };
      const clamped = clampToBounds(next);
      if (clamped.x !== next.x || clamped.y !== next.y) {
        state.collisionFlash = 1;
      }
      state.targetPointer = clamped;
    }

    // Smoothly interpolate pointer toward targetPointer
    const ease = 0.22;
    const dx = state.targetPointer.x - state.pointer.x;
    const dy = state.targetPointer.y - state.pointer.y;
    if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
      state.pointer = {
        x: state.pointer.x + dx * ease,
        y: state.pointer.y + dy * ease,
      };
    }

    if (state.collisionFlash > 0) {
      state.collisionFlash = Math.max(0, state.collisionFlash - 0.06);
    }
  }

  function ambientLoop() {
    state.pulsePhase += 0.04;
    if (!state.isAnimating) {
      updateMovement();
      render();
    }
    requestAnimationFrame(ambientLoop);
  }
  requestAnimationFrame(ambientLoop);
})();
