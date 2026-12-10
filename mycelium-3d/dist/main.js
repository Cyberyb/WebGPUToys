import { MyceliumEngine } from './engine.js';
import { DEFAULT_SETTINGS, MYCELIUM_PRESETS } from './presets.js';
import { MyceliumUI, showFatalError } from './ui.js';
function normalize3(v) {
    const l = Math.hypot(v[0], v[1], v[2]);
    return l > 1e-8 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, -1];
}
function cross3(a, b) {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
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
        showFatalError(uiRoot, '未检测到可用 GPU', '无法获取 WebGPU 硬件适配器。');
        return;
    }
    const device = await adapter.requestDevice();
    const context = canvas.getContext('webgpu');
    if (!context) {
        showFatalError(uiRoot, 'WebGPU 上下文初始化失败', '无法获取 canvas webgpu context。');
        return;
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    const engine = new MyceliumEngine(device, format);
    const settings = { ...DEFAULT_SETTINGS };
    const applyPreset = (id) => {
        const p = MYCELIUM_PRESETS.find((x) => x.id === id) ?? MYCELIUM_PRESETS[0];
        settings.presetId = p.id;
        settings.habitat = p.habitat;
        settings.paletteId = p.paletteId;
        settings.sensorAngleDeg = p.sensorAngleDeg;
        settings.sensorDist = p.sensorDist;
        settings.turnSpeed = p.turnSpeed;
        settings.moveSpeed = p.moveSpeed;
        settings.decayRate = p.decayRate;
        settings.diffuseRate = p.diffuseRate;
        settings.speciesInteraction = p.speciesInteraction;
        settings.densityGain = p.densityGain;
        engine.reset(settings);
    };
    engine.reset(settings);
    // Canvas DPR sizing (cap at 1.35 for razor-sharp 128-step volumetric raymarching at 60-100 FPS)
    let cssW = window.innerWidth;
    let cssH = window.innerHeight;
    const resize = () => {
        cssW = window.innerWidth;
        cssH = window.innerHeight;
        const dpr = Math.min(window.devicePixelRatio || 1, 1.35);
        canvas.width = Math.max(2, Math.round(cssW * dpr));
        canvas.height = Math.max(2, Math.round(cssH * dpr));
    };
    resize();
    window.addEventListener('resize', resize);
    const ui = new MyceliumUI(uiRoot, settings, {
        onSelectPreset(id) {
            applyPreset(id);
            ui.sync(settings);
        },
        onUpdateSettings(partial) {
            Object.assign(settings, partial);
            ui.sync(settings);
        },
        onResetSimulation() {
            engine.reset(settings);
        },
        onClearBeacons() {
            engine.clearBeacons();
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
    // Smooth 3D Orbital Camera
    let yaw = 0.45;
    let pitch = 0.28;
    let dist = 2.85;
    let targetYaw = yaw;
    let targetPitch = pitch;
    let targetDist = dist;
    const fovY = (44 * Math.PI) / 180;
    let currentCam = {
        eye: [0, 0, 2.85],
        forward: [0, 0, -1],
        right: [1, 0, 0],
        up: [0, 1, 0],
        tanHalfFov: Math.tan(fovY * 0.5),
        aspect: 1,
    };
    const updateCamera = (dt) => {
        if (settings.autoRotate && dragMode !== 'orbit') {
            targetYaw += dt * 0.14;
        }
        const s = 1 - Math.exp(-Math.min(dt, 0.05) * 12);
        yaw += (targetYaw - yaw) * s;
        pitch += (targetPitch - pitch) * s;
        dist += (targetDist - dist) * s;
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        const sy = Math.sin(yaw);
        const cy = Math.cos(yaw);
        const eye = [dist * cp * sy, dist * sp, dist * cp * cy];
        const forward = normalize3([-eye[0], -eye[1], -eye[2]]);
        const right = normalize3(cross3(forward, [0, 1, 0]));
        const up = cross3(right, forward);
        currentCam = {
            eye,
            forward,
            right,
            up,
            tanHalfFov: Math.tan(fovY * 0.5),
            aspect: canvas.width / Math.max(1, canvas.height),
        };
    };
    // Project cursor ray onto the camera-facing central plane passing through origin (0,0,0) inside [-0.82, 0.82]^3
    const projectCursorToVolume = (clientX, clientY) => {
        const ndcX = (clientX / Math.max(1, cssW)) * 2 - 1;
        const ndcY = 1 - (clientY / Math.max(1, cssH)) * 2;
        const t = currentCam.tanHalfFov;
        const rd = normalize3([
            currentCam.forward[0] + currentCam.right[0] * ndcX * currentCam.aspect * t + currentCam.up[0] * ndcY * t,
            currentCam.forward[1] + currentCam.right[1] * ndcX * currentCam.aspect * t + currentCam.up[1] * ndcY * t,
            currentCam.forward[2] + currentCam.right[2] * ndcX * currentCam.aspect * t + currentCam.up[2] * ndcY * t,
        ]);
        // Intersect ray with plane perpendicular to cam.forward at origin: dot(eye + k*rd, forward) = 0
        const denom = rd[0] * currentCam.forward[0] + rd[1] * currentCam.forward[1] + rd[2] * currentCam.forward[2];
        const numer = -(currentCam.eye[0] * currentCam.forward[0] + currentCam.eye[1] * currentCam.forward[1] + currentCam.eye[2] * currentCam.forward[2]);
        const k = Math.abs(denom) > 1e-4 ? numer / denom : dist;
        const px = Math.max(-0.82, Math.min(0.82, currentCam.eye[0] + rd[0] * k));
        const py = Math.max(-0.82, Math.min(0.82, currentCam.eye[1] + rd[1] * k));
        const pz = Math.max(-0.82, Math.min(0.82, currentCam.eye[2] + rd[2] * k));
        return [px, py, pz];
    };
    // Pointer interaction
    let dragMode = 'none';
    let prevX = 0;
    let prevY = 0;
    const toolState = { active: false, pos: [0, 0, 0] };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
        canvas.setPointerCapture(e.pointerId);
        prevX = e.clientX;
        prevY = e.clientY;
        canvas.classList.add('dragging');
        if (e.button === 2 || e.altKey || settings.tool === 'orbit') {
            dragMode = 'orbit';
            return;
        }
        dragMode = 'tool';
        toolState.active = true;
        toolState.pos = projectCursorToVolume(e.clientX, e.clientY);
        if (settings.tool === 'nutrient') {
            engine.dropBeacon(toolState.pos);
        }
    });
    canvas.addEventListener('pointermove', (e) => {
        const dx = e.clientX - prevX;
        const dy = e.clientY - prevY;
        prevX = e.clientX;
        prevY = e.clientY;
        if (dragMode === 'orbit') {
            targetYaw -= dx * 0.0068;
            targetPitch = Math.max(-1.42, Math.min(1.42, targetPitch + dy * 0.0068));
        }
        else if (dragMode === 'tool') {
            toolState.pos = projectCursorToVolume(e.clientX, e.clientY);
        }
    });
    const endDrag = (e) => {
        dragMode = 'none';
        toolState.active = false;
        canvas.classList.remove('dragging');
        if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
        }
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        targetDist = Math.max(1.55, Math.min(5.8, targetDist * Math.exp(e.deltaY * 0.001)));
    }, { passive: false });
    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
        if (e.target instanceof HTMLInputElement)
            return;
        const tMap = {
            '1': 'orbit',
            '2': 'nutrient',
            '3': 'repel',
            '4': 'burst',
        };
        if (tMap[e.key]) {
            settings.tool = tMap[e.key];
            ui.sync(settings);
        }
        else if (e.key === 'r' || e.key === 'R') {
            engine.reset(settings);
        }
        else if (e.key === ' ') {
            e.preventDefault();
            settings.paused = !settings.paused;
            ui.sync(settings);
        }
    });
    // Main Render Loop
    let lastTime = performance.now();
    let smoothFps = 60;
    const frame = (now) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
        lastTime = now;
        smoothFps = smoothFps * 0.9 + (1 / dt) * 0.1;
        updateCamera(dt);
        const swapTex = context.getCurrentTexture();
        engine.stepAndRender(swapTex, dt, settings, currentCam, toolState);
        ui.updateFps(smoothFps);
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