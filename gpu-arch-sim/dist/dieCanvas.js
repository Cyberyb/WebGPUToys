const STAGE_COLOR = {
    VS: '#38bdf8',
    MESH: '#818cf8',
    PS: '#34d399',
    CS: '#c084fc',
    RT: '#fbbf24',
    IDLE: '#334155',
};
const STALL_COLOR = {
    alu: '#34d399',
    tex: '#fbbf24',
    vram: '#fb7185',
    sync: '#64748b',
    idle: '#1e293b',
};
function heatColor(load) {
    if (load > 0.86)
        return '#fb7185';
    if (load > 0.65)
        return '#fbbf24';
    if (load > 0.3)
        return '#38bdf8';
    return '#475569';
}
function heatBg(load) {
    if (load > 0.86)
        return 'rgba(251, 113, 133, 0.14)';
    if (load > 0.65)
        return 'rgba(251, 191, 36, 0.11)';
    if (load > 0.3)
        return 'rgba(56, 189, 248, 0.08)';
    return 'rgba(15, 23, 36, 0.72)';
}
// Normalized layout rectangles inside Die viewport (leaving clean NoC spine at x=0.695..0.765)
const BLOCKS = {
    host: { rect: { x: 0.03, y: 0.05, w: 0.16, h: 0.14 }, title: 'HOST / PCIe', subtitle: 'Gen4×16 · 32 GB/s' },
    cmd: { rect: { x: 0.24, y: 0.05, w: 0.23, h: 0.14 }, title: 'COMMAND PROCESSOR', subtitle: 'GigaThread · Gfx + AsyncQ' },
    geom: { rect: { x: 0.52, y: 0.05, w: 0.20, h: 0.14 }, title: 'IA / PRIMITIVE (VPC)', subtitle: 'Vertex Fetch · Clip · Cull' },
    raster: { rect: { x: 0.765, y: 0.05, w: 0.205, h: 0.14 }, title: 'RASTER + Hi-Z', subtitle: 'Early-Z & 2×2 Quads' },
    sm: { rect: { x: 0.03, y: 0.26, w: 0.665, h: 0.45 }, title: 'UNIFIED SHADER CORE ARRAY (24 SMs · 4 GPCs)', subtitle: '64K Regs · 128KB L1/SMEM · 48 Warps/SM' },
    l1tex: { rect: { x: 0.765, y: 0.26, w: 0.205, h: 0.20 }, title: 'L1 / TEX & TMUs', subtitle: '96 TMUs · Texture Filter' },
    rop: { rect: { x: 0.765, y: 0.51, w: 0.205, h: 0.20 }, title: '96 ROPs + DCC', subtitle: 'Blend / Depth / Compress' },
    l2: { rect: { x: 0.03, y: 0.78, w: 0.57, h: 0.16 }, title: '48 MB L2 UNIFIED CACHE & NoC CROSSBAR', subtitle: '2,400 GB/s On-Die Fabric' },
    vram: { rect: { x: 0.66, y: 0.78, w: 0.31, h: 0.16 }, title: 'GDDR6X / HBM VRAM', subtitle: '768 GB/s External Memory' },
};
const BUSES = [
    { id: 'hostToCmd', points: [[0.19, 0.12], [0.24, 0.12]], color: '#94a3b8', label: 'CmdBuf', labelT: 0.5 },
    { id: 'cmdToGeom', points: [[0.47, 0.12], [0.52, 0.12]], color: '#38bdf8', label: 'Draws', labelT: 0.5 },
    { id: 'cmdToSm', points: [[0.355, 0.19], [0.355, 0.26]], color: '#c084fc', label: 'Warps', labelT: 0.5 },
    // L2 -> IA/Primitive (Index Buffer & Vertex Buffer Fetch!)
    { id: 'l2ToGeom', points: [[0.38, 0.78], [0.38, 0.735], [0.715, 0.735], [0.715, 0.19]], color: '#38bdf8', label: 'IB/VB', labelT: 0.58 },
    // SM -> IA/Primitive (Vertex Shader Output -> Parameter Ring / VPC!)
    { id: 'smToGeom', points: [[0.56, 0.26], [0.56, 0.19]], color: '#60a5fa', label: 'VS Out', labelT: 0.5 },
    { id: 'geomToRaster', points: [[0.72, 0.12], [0.765, 0.12]], color: '#2dd4bf', label: 'Tris', labelT: 0.5 },
    // Raster -> SM (2x2 Pixel Quads -> PS Warps!)
    { id: 'rasterToSm', points: [[0.84, 0.19], [0.84, 0.228], [0.64, 0.228], [0.64, 0.26]], color: '#34d399', label: 'Quads', labelT: 0.52 },
    { id: 'smToL1', points: [[0.695, 0.36], [0.765, 0.36]], color: '#fbbf24', label: 'TEX', labelT: 0.5, bidirectional: true },
    { id: 'l1ToL2', points: [[0.765, 0.42], [0.742, 0.42], [0.742, 0.752], [0.47, 0.752], [0.47, 0.78]], color: '#fbbf24', label: 'L1 Miss', labelT: 0.38, bidirectional: true },
    { id: 'smToRop', points: [[0.695, 0.61], [0.765, 0.61]], color: '#34d399', label: 'Pixels', labelT: 0.5 },
    { id: 'ropToL2', points: [[0.865, 0.71], [0.865, 0.758], [0.55, 0.758], [0.55, 0.78]], color: '#fb7185', label: 'RT/Z', labelT: 0.5, bidirectional: true },
    { id: 'l2ToVram', points: [[0.60, 0.86], [0.66, 0.86]], color: '#fb7185', label: 'DRAM', labelT: 0.5, bidirectional: true },
];
export class DieShotCanvas {
    canvas;
    ctx;
    width = 800;
    height = 500;
    packets = [];
    hovered = null;
    selected = 'sm';
    onSelect;
    animClock = 0;
    constructor(canvas, onSelect) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.onSelect = onSelect;
        // Pre-seed glowing packets across all 12 hardware interconnects
        for (let b = 0; b < BUSES.length; b++) {
            for (let k = 0; k < 14; k++) {
                this.packets.push({
                    busIdx: b,
                    t: Math.random(),
                    speed: 0.36 + Math.random() * 0.42,
                    dir: BUSES[b].bidirectional && k % 2 === 1 ? -1 : 1,
                    size: 2.3 + Math.random() * 1.4,
                });
            }
        }
        this.bindPointer();
    }
    bindPointer() {
        const hitTest = (clientX, clientY) => {
            const r = this.canvas.getBoundingClientRect();
            const nx = (clientX - r.left) / Math.max(1, r.width);
            const ny = (clientY - r.top) / Math.max(1, r.height);
            for (const id of Object.keys(BLOCKS)) {
                const b = BLOCKS[id].rect;
                if (nx >= b.x && nx <= b.x + b.w && ny >= b.y && ny <= b.y + b.h) {
                    return id;
                }
            }
            return null;
        };
        this.canvas.addEventListener('pointermove', (e) => {
            this.hovered = hitTest(e.clientX, e.clientY);
            this.canvas.style.cursor = this.hovered ? 'pointer' : 'default';
        });
        this.canvas.addEventListener('pointerleave', () => {
            this.hovered = null;
        });
        this.canvas.addEventListener('pointerdown', (e) => {
            const hit = hitTest(e.clientX, e.clientY);
            if (hit) {
                this.selected = hit;
                this.onSelect(hit);
            }
        });
    }
    resize() {
        const parent = this.canvas.parentElement;
        const rect = parent.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.width = Math.max(320, rect.width);
        this.height = Math.max(260, rect.height);
        this.canvas.width = Math.round(this.width * dpr);
        this.canvas.height = Math.round(this.height * dpr);
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    evalPolyline(pts, t) {
        let totalLen = 0;
        const segLens = [];
        for (let i = 0; i < pts.length - 1; i++) {
            const dx = (pts[i + 1][0] - pts[i][0]) * this.width;
            const dy = (pts[i + 1][1] - pts[i][1]) * this.height;
            const l = Math.hypot(dx, dy);
            segLens.push(l);
            totalLen += l;
        }
        let target = Math.max(0, Math.min(1, t)) * totalLen;
        for (let i = 0; i < segLens.length; i++) {
            if (target <= segLens[i] || i === segLens.length - 1) {
                const frac = segLens[i] > 1e-4 ? target / segLens[i] : 0;
                const x0 = pts[i][0] * this.width;
                const y0 = pts[i][1] * this.height;
                const x1 = pts[i + 1][0] * this.width;
                const y1 = pts[i + 1][1] * this.height;
                return {
                    x: x0 + (x1 - x0) * frac,
                    y: y0 + (y1 - y0) * frac,
                    angle: Math.atan2(y1 - y0, x1 - x0),
                };
            }
            target -= segLens[i];
        }
        return { x: pts[0][0] * this.width, y: pts[0][1] * this.height, angle: 0 };
    }
    drawRoundRect(x, y, w, h, r) {
        const ctx = this.ctx;
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }
    render(dt, state, speedScale, paused) {
        const ctx = this.ctx;
        const W = this.width;
        const H = this.height;
        if (!paused)
            this.animClock += dt;
        ctx.clearRect(0, 0, W, H);
        // Subtle silicon wafer blueprint grid backdrop
        ctx.save();
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.045)';
        ctx.lineWidth = 1;
        const step = 28;
        ctx.beginPath();
        for (let x = 0; x < W; x += step) {
            ctx.moveTo(x, 0);
            ctx.lineTo(x, H);
        }
        for (let y = 0; y < H; y += step) {
            ctx.moveTo(0, y);
            ctx.lineTo(W, y);
        }
        ctx.stroke();
        // Outer silicon die frame
        this.drawRoundRect(W * 0.015, H * 0.02, W * 0.97, H * 0.96, 14);
        ctx.strokeStyle = 'rgba(148, 198, 232, 0.14)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
        const isMicroTrace = Boolean(state.micro && state.micro.style === 'trace');
        const highlightedSet = state.micro ? new Set(state.micro.highlightedModules) : null;
        // 1. Draw Interconnect Buses + Directional Chevrons
        for (let b = 0; b < BUSES.length; b++) {
            const bus = BUSES[b];
            const intensity = state.flows[bus.id];
            const congested = intensity > 0.86;
            const isNamedActive = Boolean(state.micro?.activeBusLabels[bus.id]);
            ctx.save();
            ctx.beginPath();
            bus.points.forEach(([px, py], idx) => {
                if (idx === 0)
                    ctx.moveTo(px * W, py * H);
                else
                    ctx.lineTo(px * W, py * H);
            });
            if (isNamedActive) {
                ctx.strokeStyle = congested ? 'rgba(251, 113, 133, 0.78)' : bus.color;
                ctx.globalAlpha = 0.72;
                ctx.lineWidth = 2.8 + intensity * 2.0;
                ctx.shadowColor = congested ? '#fb7185' : bus.color;
                ctx.shadowBlur = 10;
            }
            else {
                ctx.strokeStyle = congested
                    ? 'rgba(251, 113, 133, 0.55)'
                    : `rgba(148, 184, 214, ${isMicroTrace ? 0.07 + intensity * 0.25 : 0.12 + intensity * 0.34})`;
                ctx.lineWidth = 1.8 + intensity * 2.3;
            }
            ctx.lineJoin = 'round';
            ctx.stroke();
            // Draw crisp directional arrow at midpoint for active buses so signal direction is unmistakable!
            if (intensity > 0.25) {
                const mid = this.evalPolyline(bus.points, bus.labelT ?? 0.5);
                ctx.save();
                ctx.translate(mid.x, mid.y);
                ctx.rotate(mid.angle);
                ctx.fillStyle = congested ? '#fb7185' : bus.color;
                ctx.globalAlpha = Math.min(0.95, 0.4 + intensity * 0.6);
                ctx.beginPath();
                ctx.moveTo(5, 0);
                ctx.lineTo(-4, -3.5);
                ctx.lineTo(-4, 3.5);
                ctx.closePath();
                ctx.fill();
                ctx.restore();
            }
            ctx.restore();
        }
        // Update & draw glowing data packets
        const simDt = paused ? 0 : dt * Math.max(0.18, Math.min(2.0, speedScale * 1.4));
        for (const pk of this.packets) {
            const bus = BUSES[pk.busIdx];
            const intensity = state.flows[bus.id];
            if (intensity < 0.08)
                continue;
            const congested = intensity > 0.88;
            const moveSpeed = pk.speed * (congested ? 0.42 : 0.48 + intensity * 0.92);
            pk.t += pk.dir * moveSpeed * simDt;
            if (pk.t > 1)
                pk.t -= 1;
            if (pk.t < 0)
                pk.t += 1;
            const pt = this.evalPolyline(bus.points, pk.t);
            const col = congested ? '#fb7185' : bus.color;
            ctx.save();
            ctx.fillStyle = col;
            ctx.shadowColor = col;
            ctx.shadowBlur = 9;
            ctx.globalAlpha = Math.min(1, 0.35 + intensity * 0.75);
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, pk.size * (0.75 + intensity * 0.45), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
        // 2. Draw Hardware Modules
        const loads = {
            host: state.loadHost,
            cmd: state.loadCmd,
            geom: state.loadGeom,
            raster: state.loadRaster,
            sm: state.loadSmAlu,
            l1tex: state.loadTex,
            rop: state.loadRop,
            l2: state.loadL2,
            vram: state.loadVram,
        };
        const microFunnel = state.micro?.funnel;
        const metricsText = {
            host: microFunnel ? `${microFunnel.drawCalls} Draws · PCIe` : `Load ${Math.round(state.loadHost * 100)}%`,
            cmd: state.micro
                ? state.micro.style === 'pipelined'
                    ? 'Pipelined Multi-Batch'
                    : `Stage S${state.micro.activeStageIndex + 1} Dispatch`
                : state.inBarrierBubble
                    ? 'SYNC BARRIER DRAIN'
                    : state.activePasses.length > 1
                        ? 'GFX + ASYNC OVERLAP'
                        : `${state.activePasses[0]?.spec.shortName ?? 'IDLE'}`,
            geom: microFunnel
                ? `PTVC ${Math.round(microFunnel.ptvcHitRate * 100)}% · Cull -${Math.round(microFunnel.backfaceCullRate * 100)}%`
                : `Load ${Math.round(state.loadGeom * 100)}%`,
            raster: `Quad ${Math.round(state.quadEfficiency * 100)}% · HiZ ${Math.round(state.earlyZKillRate * 100)}%`,
            sm: `Occ ${Math.round(state.occupancy * 100)}% (${state.activeWarpsPerSm}/48 Warps) · ALU ${Math.round(state.loadSmAlu * 100)}%`,
            l1tex: `Hit ${Math.round(state.l1HitRate * 100)}% · TMU ${Math.round(state.loadTex * 100)}%`,
            rop: microFunnel ? `DCC -${microFunnel.dccSavedPct}% · Fill ${Math.round(state.loadRop * 100)}%` : `Fill ${Math.round(state.loadRop * 100)}%`,
            l2: `Hit ${Math.round(state.l2HitRate * 100)}% · ${Math.round(state.l2BandwidthGBs)} GB/s`,
            vram: `${Math.round(state.vramBandwidthGBs)} / 768 GB/s (${Math.round(state.loadVram * 100)}%)`,
        };
        for (const id of Object.keys(BLOCKS)) {
            const b = BLOCKS[id];
            const x = b.rect.x * W;
            const y = b.rect.y * H;
            const w = b.rect.w * W;
            const h = b.rect.h * H;
            const load = loads[id];
            const isSel = this.selected === id;
            const isHov = this.hovered === id;
            const isStageHot = Boolean(highlightedSet && highlightedSet.has(id));
            const dimThis = isMicroTrace && !isStageHot && !isSel;
            const hc = heatColor(load);
            ctx.save();
            if (dimThis)
                ctx.globalAlpha = 0.42;
            this.drawRoundRect(x, y, w, h, 10);
            ctx.fillStyle = heatBg(load);
            ctx.fill();
            const pulse = 0.55 + 0.45 * Math.sin(this.animClock * 4.5);
            ctx.strokeStyle = isSel
                ? '#7dd3fc'
                : isMicroTrace && isStageHot
                    ? `rgba(56, 189, 248, ${0.65 + pulse * 0.35})`
                    : isHov
                        ? 'rgba(186, 230, 253, 0.6)'
                        : load > 0.85
                            ? 'rgba(251, 113, 133, 0.72)'
                            : 'rgba(148, 198, 232, 0.24)';
            ctx.lineWidth = isSel || (isMicroTrace && isStageHot) ? 2.1 : 1.15;
            if (isSel || (isMicroTrace && isStageHot)) {
                ctx.shadowColor = isSel ? 'rgba(56, 189, 248, 0.48)' : 'rgba(56, 189, 248, 0.36)';
                ctx.shadowBlur = 14;
            }
            ctx.stroke();
            ctx.restore();
            // Header text inside module
            ctx.save();
            if (dimThis)
                ctx.globalAlpha = 0.46;
            ctx.font = '600 11px ui-monospace, "JetBrains Mono", monospace';
            ctx.fillStyle = isSel || (isMicroTrace && isStageHot) ? '#ffffff' : '#d8eaf8';
            ctx.fillText(b.title, x + 10, y + 18, id === 'raster' ? w - 42 : w - 20);
            ctx.font = '400 10px Inter, system-ui, sans-serif';
            ctx.fillStyle = 'rgba(186, 212, 234, 0.62)';
            ctx.fillText(b.subtitle, x + 10, y + 32, id === 'raster' ? w - 42 : w - 20);
            // Live 2x2 Pixel Quad mini-visualizer inside RASTER + Hi-Z!
            if (id === 'raster') {
                const covered = Math.max(1, Math.min(4, Math.round(state.quadEfficiency * 4)));
                const qSize = 7;
                const qGap = 2;
                const qx0 = x + w - 28;
                const qy0 = y + 10;
                for (let qr = 0; qr < 2; qr++) {
                    for (let qc = 0; qc < 2; qc++) {
                        const qi = qr * 2 + qc;
                        ctx.fillStyle = qi < covered ? '#34d399' : 'rgba(251, 191, 36, 0.35)';
                        ctx.fillRect(qx0 + qc * (qSize + qGap), qy0 + qr * (qSize + qGap), qSize, qSize);
                        ctx.strokeStyle = qi < covered ? '#a7f3d0' : '#fbbf24';
                        ctx.lineWidth = 0.8;
                        ctx.strokeRect(qx0 + qc * (qSize + qGap), qy0 + qr * (qSize + qGap), qSize, qSize);
                    }
                }
            }
            // Live metric badge
            ctx.font = '500 10.5px ui-monospace, "JetBrains Mono", monospace';
            ctx.fillStyle = load > 0.85 ? '#fda4af' : '#bae6fd';
            if (id !== 'sm') {
                ctx.fillText(metricsText[id], x + 10, y + h - 20, w - 20);
                const barX = x + 10;
                const barY = y + h - 11;
                const barW = w - 20;
                ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
                ctx.fillRect(barX, barY, barW, 4);
                ctx.fillStyle = hc;
                ctx.fillRect(barX, barY, barW * Math.min(1, load), 4);
            }
            else {
                ctx.textAlign = 'right';
                ctx.fillText(metricsText.sm, x + w - 12, y + 18);
                ctx.textAlign = 'left';
                this.drawSmArray(x + 10, y + 40, w - 20, h - 50, state);
            }
            ctx.restore();
        }
        // 3. Draw Floating Dataflow Pill Labels on active buses in Micro-Pipeline mode!
        if (state.micro) {
            const labels = state.micro.activeBusLabels;
            ctx.save();
            ctx.font = '600 9.5px ui-monospace, "JetBrains Mono", monospace';
            for (const bus of BUSES) {
                const text = labels[bus.id];
                if (!text)
                    continue;
                const pt = this.evalPolyline(bus.points, bus.labelT ?? 0.5);
                const padX = 7;
                const tw = ctx.measureText(text).width + padX * 2;
                const th = 18;
                const lx = Math.max(8, Math.min(W - tw - 8, pt.x - tw * 0.5));
                const ly = Math.max(6, Math.min(H - th - 6, pt.y - th * 0.5));
                this.drawRoundRect(lx, ly, tw, th, 9);
                ctx.fillStyle = 'rgba(6, 12, 20, 0.92)';
                ctx.fill();
                ctx.strokeStyle = bus.color;
                ctx.lineWidth = 1.15;
                ctx.stroke();
                ctx.fillStyle = '#f1f5f9';
                ctx.textBaseline = 'middle';
                ctx.fillText(text, lx + padX, ly + th * 0.5 + 0.5);
            }
            ctx.restore();
        }
    }
    drawSmArray(x, y, w, h, state) {
        const ctx = this.ctx;
        const cols = 6;
        const rows = 4;
        const gapX = 7;
        const gapY = 7;
        const cellW = (w - gapX * (cols - 1)) / cols;
        const cellH = (h - gapY * (rows - 1)) / rows;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const idx = r * cols + c;
                const cx = x + c * (cellW + gapX);
                const cy = y + r * (cellH + gapY);
                const stage = state.smStages[idx] ?? 'IDLE';
                const stall = state.smStalls[idx] ?? 'idle';
                const stgColor = STAGE_COLOR[stage];
                const stlColor = STALL_COLOR[stall];
                ctx.save();
                this.drawRoundRect(cx, cy, cellW, cellH, 6);
                ctx.fillStyle = stage === 'IDLE' ? 'rgba(15, 23, 36, 0.55)' : 'rgba(14, 24, 38, 0.92)';
                ctx.fill();
                ctx.strokeStyle = stage === 'IDLE' ? 'rgba(100, 116, 139, 0.25)' : stgColor;
                ctx.lineWidth = stage === 'IDLE' ? 0.9 : 1.25;
                ctx.stroke();
                ctx.font = '600 9.5px ui-monospace, monospace';
                ctx.fillStyle = 'rgba(203, 224, 242, 0.72)';
                ctx.fillText(`SM${idx < 10 ? '0' + idx : idx}`, cx + 6, cy + 13);
                ctx.textAlign = 'right';
                ctx.fillStyle = stgColor;
                ctx.fillText(stage, cx + cellW - 6, cy + 13);
                ctx.textAlign = 'left';
                const slots = 8;
                const activeSlots = stage === 'IDLE' ? 0 : Math.max(1, Math.round(state.occupancy * slots));
                const slotGap = 2.5;
                const padX = 6;
                const slotW = (cellW - padX * 2 - slotGap * (slots - 1)) / slots;
                const slotY = cy + cellH - 13;
                const slotH = 7;
                for (let s = 0; s < slots; s++) {
                    const sx = cx + padX + s * (slotW + slotGap);
                    if (s < activeSlots) {
                        ctx.fillStyle = s === activeSlots - 1 && stall !== 'alu' ? stlColor : stgColor;
                        ctx.globalAlpha = stall === 'vram' && s % 2 === 1 ? 0.55 : 0.92;
                    }
                    else {
                        ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
                        ctx.globalAlpha = 1.0;
                    }
                    ctx.fillRect(sx, slotY, slotW, slotH);
                }
                ctx.restore();
            }
        }
    }
}
//# sourceMappingURL=dieCanvas.js.map