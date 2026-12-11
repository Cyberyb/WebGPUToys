import { HybridCamera } from './camera.js';
import { PrismaHybridEngine } from './engine.js';
import { intersectRayPlaneY } from './math.js';
import { BENCH_PRESETS, DEFAULT_SETTINGS } from './presets.js';
import { PrismaHybridUI, showFatalError } from './ui.js';
async function bootstrap() {
    const canvas = document.getElementById('gpu-canvas');
    const uiRoot = document.getElementById('ui-root');
    if (!navigator.gpu) {
        showFatalError(uiRoot, '需要 WebGPU 支持', '当前浏览器未暴露 navigator.gpu。');
        return;
    }
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
        showFatalError(uiRoot, '未检测到可用 GPU', '无法获取 WebGPU 适配器。');
        return;
    }
    const device = await adapter.requestDevice();
    const context = canvas.getContext('webgpu');
    if (!context) {
        showFatalError(uiRoot, 'WebGPU 上下文创建失败', '无法初始化 canvas webgpu context。');
        return;
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    const engine = new PrismaHybridEngine(device, format);
    const camera = new HybridCamera();
    const settings = { ...DEFAULT_SETTINGS };
    let light = { ...BENCH_PRESETS[0].light };
    let nextId = 1;
    let objects = [];
    let selectedId = null;
    let primaryBaseYaw = 0.14;
    const getSelected = () => objects.find((o) => o.id === selectedId) ?? null;
    const loadPreset = (presetId) => {
        const preset = BENCH_PRESETS.find((p) => p.id === presetId) ?? BENCH_PRESETS[0];
        settings.presetId = preset.id;
        settings.overheadSpot = preset.overheadSpot;
        settings.hazeDensity = preset.hazeDensity;
        settings.dispersionBoost = preset.dispersionBoost;
        light = { ...preset.light };
        objects = preset.objects.map((o) => ({ ...o, id: nextId++ }));
        selectedId = objects[0]?.id ?? null;
        primaryBaseYaw = objects[0]?.yaw ?? 0.14;
        camera.setPose(preset.cameraYaw, preset.cameraPitch, preset.cameraDist);
    };
    loadPreset(BENCH_PRESETS[0].id);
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
    const ui = new PrismaHybridUI(uiRoot, settings, light, getSelected(), {
        onSelectPreset(presetId) {
            loadPreset(presetId);
            ui.syncState(settings, light, getSelected());
        },
        onAddObject(type) {
            const defaults = {
                prism: { radius: 0.56, height: 0.94, materialId: 'hyper-crystal', extra: 1.0 },
                lens: { radius: 0.58, height: 0.94, materialId: 'crown-bk7', extra: 0.4 },
                sphere: { radius: 0.44, height: 0.88, materialId: 'flint-sf11', extra: 1.0 },
                diamond: { radius: 0.54, height: 0.92, materialId: 'diamond', extra: 1.0 },
                mirror: { radius: 0.76, height: 0.94, materialId: 'silver-mirror', extra: 0.06 },
                cylinder: { radius: 0.38, height: 0.9, materialId: 'flint-sf11', extra: 1.0 },
            };
            const d = defaults[type];
            const newObj = {
                id: nextId++,
                type,
                x: (Math.random() - 0.5) * 1.4,
                z: (Math.random() - 0.5) * 1.4,
                radius: d.radius ?? 0.5,
                height: d.height ?? 0.9,
                yaw: 0.25,
                materialId: d.materialId ?? 'flint-sf11',
                extra: d.extra ?? 1.0,
            };
            objects.push(newObj);
            selectedId = newObj.id;
            ui.renderSelectedSection(newObj);
        },
        onUpdateSelected(partial) {
            const sel = getSelected();
            if (!sel)
                return;
            Object.assign(sel, partial);
            if (sel === objects[0] && partial.yaw !== undefined) {
                primaryBaseYaw = partial.yaw;
            }
            if (partial.materialId !== undefined) {
                ui.renderSelectedSection(sel);
            }
        },
        onDeleteSelected() {
            if (selectedId === null)
                return;
            objects = objects.filter((o) => o.id !== selectedId);
            selectedId = objects[0]?.id ?? null;
            ui.renderSelectedSection(getSelected());
        },
        onUpdateLight(partial) {
            Object.assign(light, partial);
            if (partial.spectrumMode !== undefined) {
                ui.syncState(settings, light, getSelected());
            }
        },
        onUpdateSettings(partial) {
            Object.assign(settings, partial);
            ui.syncState(settings, light, getSelected());
        },
        onCameraView(view) {
            if (view === 'top') {
                camera.setPose(0.0, 1.46, 6.2, [0.0, 0.2, 0.0]);
            }
            else {
                camera.setPose(0.28, 0.66, 5.55, [0.15, 0.25, 0.05]);
            }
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
    let dragMode = 'none';
    let prevX = 0;
    let prevY = 0;
    let dragOffsetX = 0;
    let dragOffsetZ = 0;
    const clientToBench = (clientX, clientY) => {
        const ndcX = (clientX / Math.max(1, cssW)) * 2 - 1;
        const ndcY = 1 - (clientY / Math.max(1, cssH)) * 2;
        const ray = camera.getRay(ndcX, ndcY);
        const hit = intersectRayPlaneY(ray.origin, ray.dir, 0.42);
        return hit ? [hit[0], hit[2]] : null;
    };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
        canvas.setPointerCapture(e.pointerId);
        prevX = e.clientX;
        prevY = e.clientY;
        canvas.classList.add('dragging');
        if (e.button === 2 || e.altKey) {
            dragMode = 'orbit';
            return;
        }
        if (e.button === 1) {
            dragMode = 'pan';
            return;
        }
        const pt = clientToBench(e.clientX, e.clientY);
        if (!pt) {
            dragMode = 'orbit';
            return;
        }
        if (Math.hypot(pt[0] - light.x, pt[1] - light.z) < 0.48) {
            dragMode = e.shiftKey ? 'rotate-light' : 'move-light';
            dragOffsetX = light.x - pt[0];
            dragOffsetZ = light.z - pt[1];
            return;
        }
        let picked = null;
        let bestD = 1e9;
        for (const o of objects) {
            const d = Math.hypot(pt[0] - o.x, pt[1] - o.z);
            const hitR = Math.max(o.radius + 0.14, 0.42);
            if (d < hitR && d < bestD) {
                bestD = d;
                picked = o;
            }
        }
        if (picked) {
            selectedId = picked.id;
            ui.renderSelectedSection(picked);
            if (e.shiftKey) {
                dragMode = 'rotate-obj';
            }
            else {
                dragMode = 'move-obj';
                dragOffsetX = picked.x - pt[0];
                dragOffsetZ = picked.z - pt[1];
            }
            return;
        }
        dragMode = 'orbit';
    });
    canvas.addEventListener('pointermove', (e) => {
        const dx = e.clientX - prevX;
        const dy = e.clientY - prevY;
        prevX = e.clientX;
        prevY = e.clientY;
        if (dragMode === 'orbit') {
            camera.orbit(dx, dy);
        }
        else if (dragMode === 'pan') {
            camera.pan(dx, dy);
        }
        else if (dragMode === 'move-obj') {
            const sel = getSelected();
            const pt = clientToBench(e.clientX, e.clientY);
            if (sel && pt) {
                sel.x = Math.max(-3.3, Math.min(3.3, pt[0] + dragOffsetX));
                sel.z = Math.max(-3.3, Math.min(3.3, pt[1] + dragOffsetZ));
            }
        }
        else if (dragMode === 'rotate-obj') {
            const sel = getSelected();
            if (sel) {
                sel.yaw += dx * 0.014;
                if (sel === objects[0])
                    primaryBaseYaw = sel.yaw;
                ui.renderSelectedSection(sel);
            }
        }
        else if (dragMode === 'move-light') {
            const pt = clientToBench(e.clientX, e.clientY);
            if (pt) {
                light.x = Math.max(-3.5, Math.min(3.5, pt[0] + dragOffsetX));
                light.z = Math.max(-3.5, Math.min(3.5, pt[1] + dragOffsetZ));
            }
        }
        else if (dragMode === 'rotate-light') {
            light.yaw += dx * 0.012;
            ui.syncState(settings, light, getSelected());
        }
    });
    const endDrag = (e) => {
        dragMode = 'none';
        canvas.classList.remove('dragging');
        if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
        }
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (e.shiftKey) {
            const sel = getSelected();
            if (sel) {
                sel.yaw += Math.sign(e.deltaY) * ((3 * Math.PI) / 180);
                if (sel === objects[0])
                    primaryBaseYaw = sel.yaw;
                ui.renderSelectedSection(sel);
                return;
            }
        }
        camera.zoom(e.deltaY);
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
        if (e.target instanceof HTMLInputElement)
            return;
        const sel = getSelected();
        if (sel && (e.key === 'q' || e.key === 'Q')) {
            sel.yaw -= (4 * Math.PI) / 180;
            if (sel === objects[0])
                primaryBaseYaw = sel.yaw;
            ui.renderSelectedSection(sel);
        }
        else if (sel && (e.key === 'e' || e.key === 'E')) {
            sel.yaw += (4 * Math.PI) / 180;
            if (sel === objects[0])
                primaryBaseYaw = sel.yaw;
            ui.renderSelectedSection(sel);
        }
        else if (sel && (e.key === 'Delete' || e.key === 'Backspace')) {
            objects = objects.filter((o) => o.id !== sel.id);
            selectedId = objects[0]?.id ?? null;
            ui.renderSelectedSection(getSelected());
        }
    });
    let lastTime = performance.now();
    let spinClock = 0;
    let smoothFps = 60;
    const frame = (now) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
        lastTime = now;
        smoothFps = smoothFps * 0.9 + (1 / dt) * 0.1;
        // Gentle live harmonic sweep (or 360° spin for diamond) to showcase ZERO-LAG real-time spectral rendering!
        if (settings.autoSpinPrism && objects.length > 0 && dragMode !== 'rotate-obj') {
            spinClock += dt;
            if (objects[0].type === 'diamond') {
                objects[0].yaw = primaryBaseYaw + spinClock * 0.34;
            }
            else {
                objects[0].yaw = primaryBaseYaw + Math.sin(spinClock * 0.72) * 0.15;
            }
        }
        camera.update(dt, canvas.width / Math.max(1, canvas.height), settings.autoOrbit, dragMode === 'orbit');
        const targetTexture = context.getCurrentTexture();
        engine.renderFrame(targetTexture, canvas.width, canvas.height, camera.getBasis(), light, objects, selectedId, settings);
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