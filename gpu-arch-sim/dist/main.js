import { DieShotCanvas } from './dieCanvas.js';
import { evaluateMicroPipeline, sampleMicroInstantState } from './sim/microPipeline.js';
import { DEFAULT_WORKLOAD } from './sim/pipelines.js';
import { sampleInstantState, simulateFrame } from './sim/simulator.js';
import { SiliconUI } from './ui.js';
function bootstrap() {
    const root = document.getElementById('app');
    const config = { ...DEFAULT_WORKLOAD };
    // Default to Fine-Grained Graphics Pipeline Micro-Trace mode!
    let viewMode = 'micro';
    let microArch = 'classic-vs';
    let microStyle = 'trace';
    let frameResult = simulateFrame(config);
    let microResult = evaluateMicroPipeline(config, microArch);
    let macroTimeMs = 0;
    let microCyclePos = 0;
    let paused = false;
    let speedScale = 1.0;
    let lockItem = false;
    let lockedIdx = 0;
    const rebuildActiveTimeline = () => {
        if (viewMode === 'micro') {
            ui.rebuildMicroTimeline(microResult);
        }
        else {
            ui.rebuildMacroTimeline(frameResult);
        }
    };
    const ui = new SiliconUI(root, config, {
        onConfigChange(partial) {
            Object.assign(config, partial);
            frameResult = simulateFrame(config);
            microResult = evaluateMicroPipeline(config, microArch);
            macroTimeMs = macroTimeMs % frameResult.totalFrameMs;
            microCyclePos = microCyclePos % microResult.totalCycleUnits;
            ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
            rebuildActiveTimeline();
        },
        onViewModeChange(mode) {
            if (viewMode === mode)
                return;
            viewMode = mode;
            lockItem = false;
            lockedIdx = 0;
            ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
            rebuildActiveTimeline();
        },
        onMicroArchChange(arch) {
            microArch = arch;
            microResult = evaluateMicroPipeline(config, microArch);
            microCyclePos = microCyclePos % microResult.totalCycleUnits;
            ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
            if (viewMode === 'micro')
                ui.rebuildMicroTimeline(microResult);
        },
        onMicroStyleChange(style) {
            microStyle = style;
            ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
        },
        onTogglePause() {
            paused = !paused;
            ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
        },
        onSpeedChange(speed) {
            speedScale = speed;
        },
        onStep() {
            if (viewMode === 'micro') {
                const cur = microResult.stages.findIndex((_, i) => microCyclePos >= microResult.stageStarts[i] && microCyclePos <= microResult.stageEnds[i]);
                const next = (cur + 1) % microResult.stages.length;
                lockedIdx = next;
                microCyclePos = microResult.stageStarts[next] + (microResult.stageEnds[next] - microResult.stageStarts[next]) * 0.28;
            }
            else {
                const cur = frameResult.passes.findIndex((p) => macroTimeMs >= p.startMs && macroTimeMs <= p.endMs);
                const next = (cur + 1) % frameResult.passes.length;
                lockedIdx = next;
                const p = frameResult.passes[next];
                macroTimeMs = p.startMs + p.durationMs * 0.35;
            }
            paused = true;
            ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
        },
        onSeekTime(t) {
            if (viewMode === 'micro') {
                microCyclePos = Math.max(0, Math.min(microResult.totalCycleUnits - 0.001, t));
                const idx = microResult.stages.findIndex((_, i) => microCyclePos >= microResult.stageStarts[i] && microCyclePos <= microResult.stageEnds[i]);
                if (idx >= 0)
                    lockedIdx = idx;
            }
            else {
                macroTimeMs = Math.max(0, Math.min(frameResult.totalFrameMs, t));
                const idx = frameResult.passes.findIndex((p) => macroTimeMs >= p.startMs && macroTimeMs <= p.endMs);
                if (idx >= 0)
                    lockedIdx = idx;
            }
        },
        onToggleLock() {
            lockItem = !lockItem;
            if (viewMode === 'micro') {
                const idx = microResult.stages.findIndex((_, i) => microCyclePos >= microResult.stageStarts[i] && microCyclePos <= microResult.stageEnds[i]);
                if (idx >= 0)
                    lockedIdx = idx;
            }
            else {
                const idx = frameResult.passes.findIndex((p) => macroTimeMs >= p.startMs && macroTimeMs <= p.endMs);
                if (idx >= 0)
                    lockedIdx = idx;
            }
            ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
        },
    });
    const die = new DieShotCanvas(ui.dieCanvas, (modId) => {
        ui.setSelectedModule(modId);
    });
    const handleResize = () => die.resize();
    handleResize();
    window.addEventListener('resize', handleResize);
    ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
    rebuildActiveTimeline();
    window.addEventListener('keydown', (e) => {
        if (e.target instanceof HTMLInputElement)
            return;
        if (e.key === ' ') {
            e.preventDefault();
            paused = !paused;
            ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
        }
        else if (e.key === 'ArrowRight') {
            e.preventDefault();
            // Step forward one stage/pass cleanly!
            if (viewMode === 'micro') {
                const cur = microResult.stages.findIndex((_, i) => microCyclePos >= microResult.stageStarts[i] && microCyclePos <= microResult.stageEnds[i]);
                const next = (cur + 1) % microResult.stages.length;
                lockedIdx = next;
                microCyclePos = microResult.stageStarts[next] + (microResult.stageEnds[next] - microResult.stageStarts[next]) * 0.28;
                paused = true;
                ui.syncControls(config, viewMode, microArch, microStyle, paused, lockItem);
            }
        }
    });
    let lastTime = performance.now();
    let uiCounter = 0;
    const tick = (now) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
        lastTime = now;
        if (!paused) {
            if (viewMode === 'micro') {
                // Complete 8-stage graphics pipeline traversal in ~14 seconds at 1.0x (~1.75s per stage)
                const unitsPerSec = (microResult.totalCycleUnits / 14.0) * speedScale;
                microCyclePos += dt * unitsPerSec;
                if (lockItem && lockedIdx < microResult.stages.length) {
                    const s0 = microResult.stageStarts[lockedIdx];
                    const s1 = microResult.stageEnds[lockedIdx];
                    if (microCyclePos < s0 || microCyclePos >= s1) {
                        microCyclePos = s0 + 0.001;
                    }
                }
                else if (microCyclePos >= microResult.totalCycleUnits) {
                    microCyclePos = microCyclePos % microResult.totalCycleUnits;
                }
            }
            else {
                const msPerRealSec = (frameResult.totalFrameMs / 9.0) * speedScale;
                macroTimeMs += dt * msPerRealSec;
                if (lockItem && frameResult.passes[lockedIdx]) {
                    const lp = frameResult.passes[lockedIdx];
                    if (macroTimeMs < lp.startMs || macroTimeMs > lp.endMs) {
                        macroTimeMs = lp.startMs + 0.001;
                    }
                }
                else if (macroTimeMs >= frameResult.totalFrameMs) {
                    macroTimeMs = macroTimeMs % frameResult.totalFrameMs;
                }
            }
        }
        const instant = viewMode === 'micro'
            ? sampleMicroInstantState(microResult, config, microStyle, microCyclePos)
            : sampleInstantState(frameResult, macroTimeMs);
        die.render(dt, instant, speedScale, paused);
        uiCounter++;
        if (uiCounter % 3 === 0) {
            if (viewMode === 'micro') {
                ui.updateMicroMetrics(microResult, instant);
            }
            else {
                ui.updateMacroMetrics(frameResult, instant);
            }
        }
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}
bootstrap();
//# sourceMappingURL=main.js.map