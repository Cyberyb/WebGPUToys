import { RadianceCascadesEngine } from './engine.js';
import { DEFAULT_SETTINGS, getSwatch, hslToRgb, SCENE_PRESETS } from './presets.js';
import { LumenUI, showFatalError } from './ui.js';
function stepOrbsPhysics(orbs, strokes, dt, simW, simH, gravityOn) {
    const aspect = simW / simH;
    for (const o of orbs) {
        if (gravityOn) {
            o.vy += 0.42 * dt;
        }
        o.x += o.vx * dt;
        o.y += o.vy * dt;
        const rx = (o.radius + 2) / simW;
        const ry = (o.radius + 2) / simH;
        // Bounce off screen boundaries
        if (o.x < rx) {
            o.x = rx;
            o.vx = Math.abs(o.vx) * 0.96;
        }
        if (o.x > 1 - rx) {
            o.x = 1 - rx;
            o.vx = -Math.abs(o.vx) * 0.96;
        }
        if (o.y < ry) {
            o.y = ry;
            o.vy = Math.abs(o.vy) * 0.96;
        }
        if (o.y > 1 - ry) {
            o.y = 1 - ry;
            o.vy = -Math.abs(o.vy) * (gravityOn ? 0.88 : 0.96);
            if (gravityOn && Math.abs(o.vy) < 0.08) {
                o.vy = -0.32 - Math.random() * 0.14;
            }
        }
        // Analytical circle-capsule collision against all painted solid walls & glass strokes!
        const px = o.x * aspect;
        const py = o.y;
        const orbR = o.radius / simH;
        for (const s of strokes) {
            if (s.tool === 'eraser' || s.tool === 'neon')
                continue;
            const ax = s.x0 * aspect;
            const ay = s.y0;
            const bx = s.x1 * aspect;
            const by = s.y1;
            const abx = bx - ax;
            const aby = by - ay;
            const len2 = abx * abx + aby * aby;
            const t = len2 > 1e-8 ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / len2)) : 0;
            const cx = ax + abx * t;
            const cy = ay + aby * t;
            const dx = px - cx;
            const dy = py - cy;
            const dist = Math.hypot(dx, dy);
            const minDist = orbR + s.radius;
            if (dist < minDist && dist > 1e-6) {
                const nx = dx / dist;
                const ny = dy / dist;
                const pen = minDist - dist;
                o.x += (nx * pen) / aspect;
                o.y += ny * pen;
                // Reflect velocity along normal
                const vn = o.vx * aspect * nx + o.vy * ny;
                if (vn < 0) {
                    const rest = gravityOn ? 0.86 : 0.98;
                    o.vx -= ((1 + rest) * vn * nx) / aspect;
                    o.vy -= (1 + rest) * vn * ny;
                }
            }
        }
    }
}
async function bootstrap() {
    const canvas = document.getElementById('gpu-canvas');
    const uiRoot = document.getElementById('ui-root');
    if (!navigator.gpu) {
        showFatalError(uiRoot, '需要 WebGPU 支持', '当前浏览器未暴露 navigator.gpu 接口。');
        return;
    }
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
        showFatalError(uiRoot, '未找到可用的 GPU 适配器', '无法获取 WebGPU 硬件适配器。');
        return;
    }
    const device = await adapter.requestDevice();
    const context = canvas.getContext('webgpu');
    if (!context) {
        showFatalError(uiRoot, 'WebGPU 上下文创建失败', 'canvas.getContext("webgpu") 返回空值。');
        return;
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    const engine = new RadianceCascadesEngine(device, format);
    const settings = { ...DEFAULT_SETTINGS };
    // Stroke history grouped per drag gesture for crisp Ctrl+Z undo!
    let strokeGroups = [];
    let flatStrokes = [];
    let orbs = [];
    let rainbowHue = 0.55;
    const rebuildFlat = () => {
        flatStrokes = strokeGroups.flat();
        engine.rebuildPaintFromStrokes(flatStrokes);
    };
    const loadPreset = (id) => {
        const p = SCENE_PRESETS.find((x) => x.id === id) ?? SCENE_PRESETS[0];
        settings.presetId = p.id;
        settings.ambientSky = p.ambientSky;
        settings.gravity = p.gravity;
        strokeGroups = p.strokes.length > 0 ? [p.strokes.map((s) => ({ ...s }))] : [];
        orbs = p.orbs.map((o) => ({ ...o, rgb: [...o.rgb] }));
        rebuildFlat();
    };
    // Resize handling
    let cssW = window.innerWidth;
    let cssH = window.innerHeight;
    const resize = () => {
        cssW = window.innerWidth;
        cssH = window.innerHeight;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(2, Math.round(cssW * dpr));
        canvas.height = Math.max(2, Math.round(cssH * dpr));
        if (engine.resizeForAspect(cssW / Math.max(1, cssH))) {
            rebuildFlat();
        }
    };
    loadPreset(DEFAULT_SETTINGS.presetId);
    resize();
    window.addEventListener('resize', resize);
    const ui = new LumenUI(uiRoot, settings, {
        onSelectPreset(id) {
            loadPreset(id);
            ui.sync(settings);
        },
        onUpdateSettings(partial) {
            Object.assign(settings, partial);
            ui.sync(settings);
        },
        onUndo() {
            if (strokeGroups.length > 0) {
                strokeGroups.pop();
                rebuildFlat();
            }
        },
        onClearAll() {
            strokeGroups = [];
            flatStrokes = [];
            orbs = [];
            engine.clearPaint();
        },
        onClearOrbs() {
            orbs = [];
        },
        onToggleFullscreen() {
            if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen?.().catch(() => { });
            }
            else {
                document.exitFullscreen?.().catch(() => { });
            }
        },
    });
    // Pointer & Painting Interaction
    let painting = false;
    let lineStart = null;
    let lastUV = [0.5, 0.5];
    let orbLaunchStart = null;
    let cursorInside = false;
    const getCurrentRGB = () => {
        if (settings.rainbowBrush) {
            return hslToRgb(rainbowHue, 0.95, 0.56);
        }
        if (settings.tool === 'wall')
            return [0.14, 0.17, 0.22];
        return getSwatch(settings.colorId).rgb;
    };
    const toUV = (e) => [
        Math.max(0, Math.min(1, e.clientX / Math.max(1, cssW))),
        Math.max(0, Math.min(1, e.clientY / Math.max(1, cssH))),
    ];
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
        canvas.setPointerCapture(e.pointerId);
        const uv = toUV(e);
        lastUV = uv;
        cursorInside = true;
        // Right-click acts as quick eraser!
        const activeTool = e.button === 2 ? 'eraser' : settings.tool;
        if (activeTool === 'torch')
            return;
        if (activeTool === 'orb') {
            orbLaunchStart = uv;
            return;
        }
        painting = true;
        const rgb = getCurrentRGB();
        const stroke = {
            x0: uv[0],
            y0: uv[1],
            x1: uv[0],
            y1: uv[1],
            radius: settings.brushRadius / engine.simH,
            tool: activeTool,
            rgb,
            intensity: settings.lightIntensity,
        };
        if (e.shiftKey) {
            lineStart = uv;
            strokeGroups.push([stroke]);
        }
        else {
            lineStart = null;
            strokeGroups.push([stroke]);
            flatStrokes.push(stroke);
            engine.stampStroke(stroke);
        }
    });
    canvas.addEventListener('pointermove', (e) => {
        const uv = toUV(e);
        cursorInside = true;
        if (!painting) {
            lastUV = uv;
            return;
        }
        const activeTool = e.buttons === 2 ? 'eraser' : settings.tool;
        if (settings.rainbowBrush) {
            rainbowHue = (rainbowHue + 0.008) % 1;
        }
        const rgb = getCurrentRGB();
        if (lineStart) {
            // Shift straight-line preview: update last group's single segment cleanly
            const seg = {
                x0: lineStart[0],
                y0: lineStart[1],
                x1: uv[0],
                y1: uv[1],
                radius: settings.brushRadius / engine.simH,
                tool: activeTool,
                rgb,
                intensity: settings.lightIntensity,
            };
            strokeGroups[strokeGroups.length - 1] = [seg];
            rebuildFlat();
        }
        else {
            const seg = {
                x0: lastUV[0],
                y0: lastUV[1],
                x1: uv[0],
                y1: uv[1],
                radius: settings.brushRadius / engine.simH,
                tool: activeTool,
                rgb,
                intensity: settings.lightIntensity,
            };
            strokeGroups[strokeGroups.length - 1].push(seg);
            flatStrokes.push(seg);
            engine.stampStroke(seg);
        }
        lastUV = uv;
    });
    const endPointer = (e) => {
        if (orbLaunchStart) {
            const uv = toUV(e);
            const dx = (uv[0] - orbLaunchStart[0]) * 1.6;
            const dy = (uv[1] - orbLaunchStart[1]) * 1.6;
            const vx = Math.abs(dx) + Math.abs(dy) > 0.02 ? dx : (Math.random() - 0.5) * 0.28;
            const vy = Math.abs(dx) + Math.abs(dy) > 0.02 ? dy : (Math.random() - 0.5) * 0.28;
            orbs.push({
                x: orbLaunchStart[0],
                y: orbLaunchStart[1],
                vx,
                vy,
                radius: Math.max(6, Math.min(14, settings.brushRadius)),
                rgb: getCurrentRGB(),
                intensity: settings.lightIntensity * 1.15,
            });
            if (orbs.length > 32)
                orbs.shift();
            if (settings.rainbowBrush)
                rainbowHue = (rainbowHue + 0.13) % 1;
            orbLaunchStart = null;
        }
        painting = false;
        lineStart = null;
        if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
        }
    };
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('pointerleave', () => {
        if (!painting)
            cursorInside = false;
    });
    // Scroll adjusts brush radius smoothly
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        settings.brushRadius = Math.max(3, Math.min(28, Math.round(settings.brushRadius - Math.sign(e.deltaY) * 1.5)));
        ui.sync(settings);
    }, { passive: false });
    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
        if (e.target instanceof HTMLInputElement)
            return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            if (strokeGroups.length > 0) {
                strokeGroups.pop();
                rebuildFlat();
            }
            return;
        }
        const map = {
            '1': 'neon',
            '2': 'wall',
            '3': 'bounce',
            '4': 'glass',
            '5': 'orb',
            '6': 'torch',
            '7': 'eraser',
        };
        if (map[e.key]) {
            settings.tool = map[e.key];
            ui.sync(settings);
        }
        else if (e.key === ' ') {
            e.preventDefault();
            settings.orbsPaused = !settings.orbsPaused;
            ui.sync(settings);
        }
    });
    // Main Animation Loop
    let lastTime = performance.now();
    let smoothFps = 60;
    const frame = (now) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
        lastTime = now;
        smoothFps = smoothFps * 0.9 + (1 / dt) * 0.1;
        if (!settings.orbsPaused && orbs.length > 0) {
            stepOrbsPhysics(orbs, flatStrokes, dt, engine.simW, engine.simH, settings.gravity);
        }
        const cursor = {
            u: lastUV[0],
            v: lastUV[1],
            visible: cursorInside,
            torchActive: cursorInside && settings.tool === 'torch',
            rgb: getCurrentRGB(),
        };
        const swapTex = context.getCurrentTexture();
        engine.renderFrame(swapTex, orbs, settings, cursor);
        ui.updateTelemetry(smoothFps, engine.simW, engine.simH, orbs.length);
        requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
}
bootstrap().catch((err) => {
    const uiRoot = document.getElementById('ui-root');
    if (uiRoot)
        showFatalError(uiRoot, '初始化失败', String(err?.message || err));
    console.error(err);
});
//# sourceMappingURL=main.js.map