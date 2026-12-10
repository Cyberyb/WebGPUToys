import { FabricAudioEngine } from './audio.js';
import { OrbitCamera } from './camera.js';
import { unprojectRay } from './math.js';
import { ToolOverlay } from './overlay.js';
import { DEFAULT_CONFIG } from './presets.js';
import { ClothRenderer } from './renderer.js';
import { ClothSimulation } from './simulation.js';
import { showFatalError, StudioUI } from './ui.js';
async function bootstrap() {
    const appEl = document.getElementById('app');
    const canvas = document.getElementById('gpu-canvas');
    const uiRoot = document.getElementById('ui-root');
    if (!navigator.gpu) {
        showFatalError(uiRoot, '需要 WebGPU 支持', '当前浏览器环境未暴露 navigator.gpu 接口。');
        return;
    }
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
        showFatalError(uiRoot, '未找到可用的 GPU 适配器', '无法获取 WebGPU 硬件或软件渲染适配器。');
        return;
    }
    const device = await adapter.requestDevice();
    const context = canvas.getContext('webgpu');
    if (!context) {
        showFatalError(uiRoot, '无法创建 WebGPU 上下文', 'canvas.getContext("webgpu") 返回空值。');
        return;
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({
        device,
        format,
        alphaMode: 'premultiplied',
    });
    // Core modules
    const config = { ...DEFAULT_CONFIG };
    const sim = new ClothSimulation(device);
    sim.reset(config.pinMode, config.collider);
    const renderer = new ClothRenderer(device, format, sim);
    const camera = new OrbitCamera();
    const audio = new FabricAudioEngine();
    const overlay = new ToolOverlay(appEl);
    // Canvas & DPR sizing
    let cssWidth = window.innerWidth;
    let cssHeight = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
        cssWidth = window.innerWidth;
        cssHeight = window.innerHeight;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.round(cssWidth * dpr));
        canvas.height = Math.max(1, Math.round(cssHeight * dpr));
        overlay.resize(cssWidth, cssHeight, dpr);
    };
    resize();
    window.addEventListener('resize', resize);
    // Studio UI
    const ui = new StudioUI(uiRoot, config, {
        onConfigChange(partial) {
            Object.assign(config, partial);
            if (partial.audioEnabled !== undefined) {
                audio.setEnabled(partial.audioEnabled);
            }
        },
        onResetCloth() {
            sim.reset(config.pinMode, config.collider);
        },
        onCameraPreset(preset) {
            camera.setViewPreset(preset);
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
    // Pointer & Camera Interaction state
    let pointerMode = 'none';
    let prevX = 0;
    let prevY = 0;
    let currNDC = [0, 0];
    let prevNDC = [0, 0];
    let justPressed = false;
    let justReleased = false;
    let shiftPin = false;
    let pointerSpeed = 0;
    let worldVel = [0, 0, 0];
    const toNDC = (clientX, clientY) => [
        (clientX / Math.max(1, cssWidth)) * 2 - 1,
        1 - (clientY / Math.max(1, cssHeight)) * 2,
    ];
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
        audio.unlock();
        canvas.setPointerCapture(e.pointerId);
        prevX = e.clientX;
        prevY = e.clientY;
        currNDC = toNDC(e.clientX, e.clientY);
        prevNDC = [...currNDC];
        overlay.setPointer(e.clientX, e.clientY, true);
        if (e.button === 2 || e.altKey) {
            pointerMode = 'orbit';
        }
        else if (e.button === 1) {
            pointerMode = 'pan';
        }
        else if (e.button === 0) {
            pointerMode = 'tool';
            justPressed = true;
            shiftPin = e.shiftKey;
            if (config.tool === 'cut') {
                overlay.pushBladePoint(e.clientX, e.clientY);
            }
        }
    });
    canvas.addEventListener('pointermove', (e) => {
        const dx = e.clientX - prevX;
        const dy = e.clientY - prevY;
        prevX = e.clientX;
        prevY = e.clientY;
        currNDC = toNDC(e.clientX, e.clientY);
        overlay.setPointer(e.clientX, e.clientY, true);
        if (pointerMode === 'orbit') {
            camera.orbit(dx, dy);
        }
        else if (pointerMode === 'pan') {
            camera.pan(dx, dy);
        }
        else if (pointerMode === 'tool') {
            pointerSpeed = Math.hypot(dx, dy);
            const rightX = Math.cos(camera.yaw);
            const rightZ = -Math.sin(camera.yaw);
            worldVel = [rightX * dx * 0.04, -dy * 0.04, rightZ * dx * 0.04];
            if (config.tool === 'cut') {
                overlay.pushBladePoint(e.clientX, e.clientY);
            }
        }
    });
    const endPointer = (e) => {
        if (pointerMode === 'tool') {
            justReleased = true;
        }
        pointerMode = 'none';
        shiftPin = false;
        pointerSpeed = 0;
        worldVel = [0, 0, 0];
        if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
        }
    };
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('pointerleave', () => {
        if (pointerMode === 'none')
            overlay.setPointer(-999, -999, false);
    });
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        camera.zoom(e.deltaY);
    }, { passive: false });
    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
        if (e.target instanceof HTMLInputElement)
            return;
        const toolMap = {
            '1': 'grab',
            '2': 'cut',
            '3': 'wind',
            '4': 'wet',
            '5': 'burn',
        };
        if (toolMap[e.key]) {
            config.tool = toolMap[e.key];
            ui.syncExternalConfig(config);
        }
        else if (e.key === 'r' || e.key === 'R') {
            sim.reset(config.pinMode, config.collider);
        }
        else if (e.key === 'l' || e.key === 'L') {
            config.sideLight = !config.sideLight;
            ui.syncExternalConfig(config);
        }
        else if (e.key === 'v' || e.key === 'V') {
            config.stressView = !config.stressView;
            ui.syncExternalConfig(config);
        }
        else if (e.key === ' ') {
            e.preventDefault();
            config.windPaused = !config.windPaused;
            ui.syncExternalConfig(config);
        }
    });
    // Main Animation Loop
    let lastTime = performance.now();
    let smoothFps = 60;
    const frame = (now) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
        lastTime = now;
        const instantFps = 1 / dt;
        smoothFps = smoothFps * 0.9 + instantFps * 0.1;
        camera.update(dt, canvas.width / Math.max(1, canvas.height));
        const ray = unprojectRay(currNDC[0], currNDC[1], camera.invViewProj, camera.eye);
        const input = {
            active: pointerMode === 'tool',
            justPressed,
            justReleased,
            shiftPin,
            rayOrigin: ray.origin,
            rayDir: ray.dir,
            camForward: camera.forward,
            prevNDC,
            currNDC,
            worldVel,
            viewProj: camera.viewProj,
        };
        const encoder = device.createCommandEncoder();
        sim.step(encoder, dt, config, input);
        const swapTexture = context.getCurrentTexture();
        renderer.render(encoder, swapTexture, canvas.width, canvas.height, camera.viewProj, camera.invViewProj, camera.eye, config, sim, currNDC);
        device.queue.submit([encoder.finish()]);
        // Reset one-shot pointer flags after GPU submission
        justPressed = false;
        justReleased = false;
        prevNDC = [...currNDC];
        pointerSpeed *= 0.8;
        const telemetry = sim.pollTelemetry(smoothFps);
        ui.updateTelemetry(telemetry);
        audio.update(telemetry, config.tool, pointerMode === 'tool', pointerSpeed);
        overlay.render(dt, config.tool, config.brushRadius, pointerMode === 'tool');
        requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
}
bootstrap().catch((err) => {
    const uiRoot = document.getElementById('ui-root');
    if (uiRoot) {
        showFatalError(uiRoot, '初始化失败', String(err?.message || err));
    }
    console.error(err);
});
//# sourceMappingURL=main.js.map