import { AureliaEngine } from './engine.js';
import { DEFAULT_SETTINGS } from './presets.js';
import { AureliaUI, showFatalError } from './ui.js';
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
        showFatalError(uiRoot, '未找到可用的 GPU', '无法获取 WebGPU 硬件适配器。');
        return;
    }
    const device = await adapter.requestDevice();
    const context = canvas.getContext('webgpu');
    if (!context) {
        showFatalError(uiRoot, 'WebGPU 上下文创建失败', '无法获取 canvas webgpu context。');
        return;
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    const engine = new AureliaEngine(device, format);
    const settings = { ...DEFAULT_SETTINGS };
    // Up to 6 concurrent damped elastic capillary wave ripples
    const ripples = [];
    const spawnRipple = (dir, strength, freq = 14) => {
        ripples.unshift({ dir: normalize3(dir), age: 0, strength, freq });
        if (ripples.length > 6)
            ripples.pop();
    };
    let cssW = window.innerWidth;
    let cssH = window.innerHeight;
    const resize = () => {
        cssW = window.innerWidth;
        cssH = window.innerHeight;
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        canvas.width = Math.max(2, Math.round(cssW * dpr));
        canvas.height = Math.max(2, Math.round(cssH * dpr));
    };
    resize();
    window.addEventListener('resize', resize);
    const ui = new AureliaUI(uiRoot, settings, {
        onUpdateSettings(partial) {
            Object.assign(settings, partial);
            ui.sync(settings);
        },
        onResetFluid() {
            engine.resetFluid();
        },
        onPulseBubble() {
            spawnRipple([Math.random() - 0.5, 0.4 + Math.random() * 0.5, Math.random() - 0.5], 1.15, 13);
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
    ui.sync(settings);
    // Smooth orbital camera around floating bubble
    let yaw = 0.35;
    let pitch = 0.14;
    let dist = 3.85;
    let targetYaw = yaw;
    let targetPitch = pitch;
    let targetDist = dist;
    const fovY = (40 * Math.PI) / 180;
    let currentCam = {
        eye: [0, 0, 3.15],
        forward: [0, 0, -1],
        right: [1, 0, 0],
        up: [0, 1, 0],
        tanHalfFov: Math.tan(fovY * 0.5),
        aspect: 1,
    };
    const updateCamera = (dt) => {
        if (settings.autoRotate && dragMode !== 'orbit') {
            targetYaw += dt * 0.12;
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
    // Ray-unit-sphere intersection to map 3D pointer directly onto spherical fluid (u, v)!
    const hitBubbleSurface = (clientX, clientY) => {
        const ndcX = (clientX / Math.max(1, cssW)) * 2 - 1;
        const ndcY = 1 - (clientY / Math.max(1, cssH)) * 2;
        const t = currentCam.tanHalfFov;
        const rd = normalize3([
            currentCam.forward[0] + currentCam.right[0] * ndcX * currentCam.aspect * t + currentCam.up[0] * ndcY * t,
            currentCam.forward[1] + currentCam.right[1] * ndcX * currentCam.aspect * t + currentCam.up[1] * ndcY * t,
            currentCam.forward[2] + currentCam.right[2] * ndcX * currentCam.aspect * t + currentCam.up[2] * ndcY * t,
        ]);
        const ro = currentCam.eye;
        const b = ro[0] * rd[0] + ro[1] * rd[1] + ro[2] * rd[2];
        const c = ro[0] * ro[0] + ro[1] * ro[1] + ro[2] * ro[2] - 1.02 * 1.02;
        const disc = b * b - c;
        if (disc < 0)
            return null;
        const hitT = -b - Math.sqrt(disc);
        if (hitT <= 0)
            return null;
        const dir = normalize3([ro[0] + rd[0] * hitT, ro[1] + rd[1] * hitT, ro[2] + rd[2] * hitT]);
        const phi = Math.atan2(dir[2], dir[0]);
        const u = ((phi / (Math.PI * 2)) % 1 + 1) % 1;
        const v = Math.acos(Math.max(-1, Math.min(1, dir[1]))) / Math.PI;
        return { dir, u, v };
    };
    let dragMode = 'none';
    let prevX = 0;
    let prevY = 0;
    let prevHitUV = null;
    let lastRippleTime = 0;
    const cursorInput = { active: false, u: 0.5, v: 0.5, du: 0, dv: 0 };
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
        const hit = hitBubbleSurface(e.clientX, e.clientY);
        if (!hit) {
            dragMode = 'orbit';
            return;
        }
        dragMode = 'fluid';
        prevHitUV = [hit.u, hit.v];
        cursorInput.active = true;
        cursorInput.u = hit.u;
        cursorInput.v = hit.v;
        cursorInput.du = 0;
        cursorInput.dv = 0;
        if (settings.tool === 'poke') {
            spawnRipple(hit.dir, 1.25, 16);
            lastRippleTime = performance.now();
        }
        else if (settings.tool === 'blow') {
            spawnRipple(hit.dir, 0.55, 12);
            lastRippleTime = performance.now();
        }
    });
    canvas.addEventListener('pointermove', (e) => {
        const dx = e.clientX - prevX;
        const dy = e.clientY - prevY;
        prevX = e.clientX;
        prevY = e.clientY;
        if (dragMode === 'orbit') {
            targetYaw -= dx * 0.0068;
            targetPitch = Math.max(-1.35, Math.min(1.35, targetPitch + dy * 0.0068));
            return;
        }
        if (dragMode === 'fluid') {
            const hit = hitBubbleSurface(e.clientX, e.clientY);
            if (hit) {
                let du = prevHitUV ? hit.u - prevHitUV[0] : 0;
                if (du > 0.5)
                    du -= 1;
                if (du < -0.5)
                    du += 1;
                const dv = prevHitUV ? hit.v - prevHitUV[1] : 0;
                cursorInput.active = true;
                cursorInput.u = hit.u;
                cursorInput.v = hit.v;
                cursorInput.du = du * 18;
                cursorInput.dv = dv * 18;
                prevHitUV = [hit.u, hit.v];
                const now = performance.now();
                if (settings.tool === 'poke' && now - lastRippleTime > 180) {
                    spawnRipple(hit.dir, 0.9, 16);
                    lastRippleTime = now;
                }
                else if (settings.tool === 'blow' && now - lastRippleTime > 260 && Math.hypot(dx, dy) > 4) {
                    spawnRipple(hit.dir, 0.45, 11);
                    lastRippleTime = now;
                }
            }
            else {
                cursorInput.active = false;
                prevHitUV = null;
            }
        }
    });
    const endDrag = (e) => {
        dragMode = 'none';
        cursorInput.active = false;
        cursorInput.du = 0;
        cursorInput.dv = 0;
        prevHitUV = null;
        canvas.classList.remove('dragging');
        if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
        }
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        targetDist = Math.max(1.85, Math.min(6.2, targetDist * Math.exp(e.deltaY * 0.001)));
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
        if (e.target instanceof HTMLInputElement)
            return;
        const tMap = {
            '1': 'blow',
            '2': 'poke',
            '3': 'inject',
            '4': 'orbit',
        };
        if (tMap[e.key]) {
            settings.tool = tMap[e.key];
            ui.sync(settings);
        }
        else if (e.key === 'r' || e.key === 'R') {
            engine.resetFluid();
        }
        else if (e.key === ' ') {
            e.preventDefault();
            spawnRipple([Math.random() - 0.5, 0.3 + Math.random() * 0.6, Math.random() - 0.5], 1.15, 13);
        }
    });
    // Main Animation Loop
    let lastTime = performance.now();
    let smoothFps = 60;
    const frame = (now) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
        lastTime = now;
        smoothFps = smoothFps * 0.9 + (1 / dt) * 0.1;
        // Advance elastic capillary ripples
        for (let i = ripples.length - 1; i >= 0; i--) {
            ripples[i].age += dt;
            if (ripples[i].age > 3.5)
                ripples.splice(i, 1);
        }
        updateCamera(dt);
        const swapTex = context.getCurrentTexture();
        engine.stepAndRender(swapTex, dt, settings, currentCam, cursorInput, ripples);
        // Decay transient drag velocity cleanly
        cursorInput.du *= 0.65;
        cursorInput.dv *= 0.65;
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