import { getPipeline } from './pipelines.js';
// Desktop RTX-Class IMR Hardware Constants (24-SM Representative Die Slice)
export const GPU_HW = {
    name: 'Desktop IMR-24 (Ada / RDNA 抽象桌面 GPU)',
    smCount: 24,
    aluPerSm: 128,
    maxWarpsPerSm: 48,
    regsPerSm: 65536, // 64K x 32-bit registers per SM
    sharedMemPerSmKB: 128,
    clockGHz: 2.4,
    peakTflops: 14.75, // 24 * 128 * 2 * 2.4 / 1000
    peakGTrisPerSec: 4.8, // Rasterizer triangle setup throughput
    peakTexGTexelsPerSec: 230.4, // 24 * 4 TMUs * 2.4 GHz
    peakRopGPixPerSec: 230.4, // 96 ROPs * 2.4 GHz
    l2SizeMB: 48,
    peakL2GBs: 2400,
    peakVramGBs: 768,
};
const RES_PIXELS = {
    '1080p': 1920 * 1080,
    '1440p': 2560 * 1440,
    '4k': 3840 * 2160,
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function evaluatePass(spec, cfg) {
    const basePixels = RES_PIXELS[cfg.resolution] * spec.resScale * spec.resScale;
    const tris = cfg.trianglesM * 1e6 * spec.triScale;
    const drawCalls = cfg.drawCalls * spec.drawCallScale;
    // 1. Early-Z / Hi-Z & Overdraw
    let effOverdraw = 1.0;
    let earlyZKillRate = 0.0;
    if (spec.usesRasterPS) {
        if (cfg.earlyZ && spec.supportsEarlyZ) {
            const killed = (cfg.overdraw - 1.0) * 0.82;
            effOverdraw = Math.max(1.0, cfg.overdraw - killed);
            earlyZKillRate = clamp(killed / Math.max(cfg.overdraw, 1.0), 0, 0.88);
        }
        else {
            effOverdraw = cfg.overdraw;
            earlyZKillRate = 0.0;
        }
    }
    else if (spec.usesVertex && !spec.usesRasterPS) {
        effOverdraw = 1.0 + (cfg.overdraw - 1.0) * 0.55;
    }
    // 2. 2x2 Pixel Quad Overshading (Helper Lane waste on micro-triangles!)
    let quadEfficiency = 1.0;
    if (spec.usesRasterPS) {
        quadEfficiency = clamp(cfg.avgTriAreaPx / (cfg.avgTriAreaPx + 3.4), 0.25, 0.98);
    }
    else if (spec.usesMeshShader) {
        quadEfficiency = clamp(0.84 + cfg.avgTriAreaPx * 0.008, 0.84, 0.98);
    }
    const shadedPixels = basePixels * effOverdraw;
    const launchedPixelThreads = shadedPixels / quadEfficiency;
    // 3. SM Occupancy (exact Register File & SharedMem ceiling!)
    const regScale = cfg.shaderRegs / 64;
    const effectiveRegs = Math.round(clamp(spec.baseRegs * regScale, 24, 240));
    const warpsByReg = Math.max(4, Math.floor(GPU_HW.regsPerSm / (effectiveRegs * 32)));
    const warpsBySmem = spec.sharedMemKB > 0
        ? Math.max(8, Math.floor(GPU_HW.sharedMemPerSmKB / spec.sharedMemKB) * 8)
        : GPU_HW.maxWarpsPerSm;
    const activeWarpsPerSm = Math.min(GPU_HW.maxWarpsPerSm, warpsByReg, warpsBySmem);
    const occupancy = activeWarpsPerSm / GPU_HW.maxWarpsPerSm;
    // Latency hiding penalty when occupancy drops below ~45% on memory-sensitive passes
    const memSensitivity = clamp((spec.texTapScale * 0.55 + (spec.usesRT ? 0.65 : 0.15)), 0.1, 1.0);
    const latencyHiding = clamp(0.32 + Math.pow(occupancy / 0.58, 0.62) * 0.68, 0.34, 1.0);
    const effectiveAluRate = GPU_HW.peakTflops * 1e12 * (1.0 - memSensitivity * (1.0 - latencyHiding));
    // 4. Cache Hierarchy (L1/TEX & L2 Hit Rates)
    const tapLoadFactor = clamp((cfg.texTaps - 8) * 0.008, -0.04, 0.14);
    const l1HitRate = clamp(spec.baseL1Hit - tapLoadFactor - (spec.usesRT ? 0.04 : 0), 0.28, 0.96);
    const resScaleArea = RES_PIXELS[cfg.resolution] / RES_PIXELS['1440p'];
    const workingSetMB = spec.workingSetMB * Math.pow(resScaleArea, 0.85) * (spec.usesRasterPS ? 0.75 + effOverdraw * 0.14 : 1.0);
    const l2Pressure = workingSetMB / GPU_HW.l2SizeMB;
    const l2HitRate = clamp((spec.usesRT ? 0.64 : 0.90) / (1.0 + Math.pow(Math.max(0, l2Pressure - 0.55), 1.35) * 0.65), 0.24, 0.95);
    // 5. Compute Resource Times (in milliseconds!)
    // A) Command Processor + Frontend Geometry / Rasterizer
    const cmdTimeMs = (drawCalls * 0.00055); // ~0.55 us per CPU DrawCall
    const geomSetupMs = (tris / (GPU_HW.peakGTrisPerSec * 1e9)) * 1000 * (spec.usesMeshShader ? 0.55 : 1.0);
    const tFrontendMs = Math.max(cmdTimeMs, geomSetupMs);
    // B) SM Compute / Shader ALU
    const vertOps = tris * (spec.usesMeshShader ? 38 : 64);
    const shadeOps = launchedPixelThreads * spec.aluOpsPerPx * (spec.usesRT ? 1.55 : 1.0);
    const tSmMs = ((vertOps + shadeOps) / effectiveAluRate) * 1000;
    // C) TMU / L1 Texture Sampling
    const totalTexOps = launchedPixelThreads * cfg.texTaps * spec.texTapScale;
    const tTexMs = (totalTexOps / (GPU_HW.peakTexGTexelsPerSec * 1e9 * (0.45 + 0.55 * l1HitRate))) * 1000;
    // D) ROP Fillrate (Render Target write/blend/depth)
    const ropPixels = spec.rtCount > 0 ? basePixels * (spec.usesRasterPS ? cfg.overdraw * (cfg.earlyZ && spec.supportsEarlyZ ? 0.45 : 1.0) : 1.0) * Math.max(1, spec.rtCount * 0.65) : 0;
    const tRopMs = (ropPixels / (GPU_HW.peakRopGPixPerSec * 1e9)) * 1000;
    // E) L2 & VRAM Bandwidth
    const dccFactor = cfg.dccCompression ? 0.58 : 1.0;
    const vertexBytes = tris * (spec.usesMeshShader ? 18 : 36);
    const ropBytes = basePixels * spec.bytesPerPixelRW * (spec.usesRasterPS ? (1.0 + (effOverdraw - 1.0) * 0.65) : 1.0) * (spec.rtCount > 0 ? dccFactor : 1.0);
    const texL1MissBytes = totalTexOps * 16 * (1.0 - l1HitRate);
    const l2TotalBytes = vertexBytes + ropBytes + texL1MissBytes;
    const vramBytes = vertexBytes * (1.0 - l2HitRate * 0.55) + ropBytes * (0.55 + 0.45 * (1.0 - l2HitRate)) + texL1MissBytes * (1.0 - l2HitRate);
    const tL2Ms = (l2TotalBytes / (GPU_HW.peakL2GBs * 1e9)) * 1000;
    const tVramMs = (vramBytes / (GPU_HW.peakVramGBs * 1e9)) * 1000;
    // Dominant physical limiter determines pass time (with slight realistic pipeline overlap)
    const coreMs = Math.max(tFrontendMs, tSmMs, tTexMs, tRopMs, tL2Ms, tVramMs, 0.14);
    const bubbleMs = (cfg.strictBarriers && spec.barrierAfter) ? 0.22 : (spec.barrierAfter ? 0.05 : 0.0);
    const durationMs = coreMs;
    // Determine exact bottleneck classification
    let bottleneck = 'SM 算力 / ALU 瓶颈';
    if (bubbleMs >= coreMs * 0.42) {
        bottleneck = '同步屏障空泡 (Sync Bubble)';
    }
    else if (tVramMs >= coreMs * 0.96 || tL2Ms >= coreMs * 0.96) {
        bottleneck = 'VRAM 显存带宽瓶颈';
    }
    else if (tFrontendMs >= coreMs * 0.96) {
        bottleneck = '前端几何 / 光栅化瓶颈';
    }
    else if (tTexMs >= coreMs * 0.96) {
        bottleneck = 'TEX / L1 纹理采样瓶颈';
    }
    else if (tRopMs >= coreMs * 0.96) {
        bottleneck = 'ROP 像素填充率瓶颈';
    }
    else if (occupancy < 0.36 && memSensitivity > 0.35) {
        bottleneck = '寄存器 / Occupancy 受限';
    }
    else {
        bottleneck = 'SM 算力 / ALU 瓶颈';
    }
    // Compute normalized hardware unit loads [0..1]
    const loadCmd = clamp(cmdTimeMs / coreMs + 0.14, 0.08, 1.0);
    const loadGeom = spec.usesVertex || spec.usesMeshShader ? clamp(geomSetupMs / coreMs + (spec.triScale > 0 ? 0.22 : 0), 0.05, 1.0) : 0.05;
    const loadRaster = spec.usesVertex || spec.usesRasterPS || spec.usesMeshShader ? clamp((geomSetupMs * 0.85 + tRopMs * 0.35) / coreMs + 0.18, 0.06, 1.0) : 0.04;
    const loadSmAlu = clamp(tSmMs / coreMs, 0.12, 1.0);
    const loadTex = clamp(tTexMs / coreMs, 0.05, 1.0);
    const loadL2 = clamp((tL2Ms + tVramMs * 0.65) / coreMs, 0.10, 1.0);
    const loadRop = spec.rtCount > 0 ? clamp(tRopMs / coreMs + 0.12, 0.06, 1.0) : 0.04;
    const loadVram = clamp(tVramMs / coreMs, 0.08, 1.0);
    // Warp stall breakdown inside SMs (normalized sum = 1.0)
    const rawAlu = loadSmAlu * latencyHiding * (0.55 + 0.45 * quadEfficiency);
    const rawTex = loadTex * (1.15 - l1HitRate * 0.55) * 0.85;
    const rawVram = loadVram * (1.25 - occupancy * 0.65) * 0.95;
    const rawSync = bubbleMs / Math.max(coreMs + bubbleMs, 0.1);
    const rawFront = tFrontendMs > coreMs * 0.65 ? (tFrontendMs / coreMs) * 0.55 : 0.04;
    const sSum = rawAlu + rawTex + rawVram + rawSync + rawFront + 1e-5;
    const vramBandwidthGBs = (vramBytes / 1e9) / (coreMs / 1000);
    const l2BandwidthGBs = (l2TotalBytes / 1e9) / (coreMs / 1000);
    return {
        spec,
        startMs: 0,
        endMs: durationMs,
        durationMs,
        bubbleMs,
        runningAsync: false,
        bottleneck,
        loadCmd,
        loadGeom,
        loadRaster,
        loadSmAlu,
        loadTex,
        loadL2,
        loadRop,
        loadVram,
        occupancy,
        activeWarpsPerSm,
        effectiveRegs,
        quadEfficiency,
        earlyZKillRate,
        l1HitRate,
        l2HitRate,
        vramBandwidthGBs: Math.min(vramBandwidthGBs, GPU_HW.peakVramGBs),
        l2BandwidthGBs: Math.min(l2BandwidthGBs, GPU_HW.peakL2GBs),
        vramTrafficMB: vramBytes / (1024 * 1024),
        stallAlu: rawAlu / sSum,
        stallTex: rawTex / sSum,
        stallVram: rawVram / sSum,
        stallSync: rawSync / sSum,
        stallFrontend: rawFront / sSum,
        flowHostToCmd: clamp(loadCmd * 0.9, 0.12, 1.0),
        flowCmdToGeom: spec.usesVertex ? clamp(loadGeom * 0.95 + 0.15, 0.1, 1.0) : 0.04,
        flowCmdToSm: spec.usesCompute || spec.usesRT || spec.usesMeshShader ? clamp(loadSmAlu * 0.95 + 0.2, 0.15, 1.0) : 0.18,
        flowL2ToGeom: spec.usesVertex ? clamp(loadGeom * 0.85 + 0.12, 0.08, 1.0) : 0.03,
        flowSmToGeom: spec.usesVertex || spec.usesMeshShader ? clamp(loadGeom * 0.9 + 0.12, 0.08, 1.0) : 0.03,
        flowGeomToRaster: spec.usesVertex || spec.usesMeshShader ? clamp(loadRaster * 0.95 + 0.15, 0.1, 1.0) : 0.03,
        flowRasterToSm: spec.usesRasterPS || spec.usesMeshShader ? clamp(loadSmAlu * 0.85 + 0.18, 0.1, 1.0) : 0.04,
        flowSmToL1: clamp(Math.max(loadTex, loadSmAlu * 0.55), 0.1, 1.0),
        flowL1ToL2: clamp(loadTex * (1.2 - l1HitRate * 0.7) + loadL2 * 0.4, 0.1, 1.0),
        flowSmToRop: spec.rtCount > 0 ? clamp(loadRop * 0.95 + 0.18, 0.1, 1.0) : 0.04,
        flowRopToL2: spec.rtCount > 0 ? clamp(loadRop * 0.85 + loadVram * 0.35, 0.1, 1.0) : 0.04,
        flowL2ToVram: clamp(loadVram, 0.08, 1.0),
    };
}
export function simulateFrame(cfg) {
    const pipeline = getPipeline(cfg.pipelineId);
    const results = [];
    let gfxCursor = 0;
    let asyncCursor = 0;
    for (const spec of pipeline.passes) {
        const r = evaluatePass(spec, cfg);
        if (cfg.asyncCompute && spec.asyncEligible && results.length > 0) {
            // Overlap onto Async Compute Queue starting mid-way through previous Graphics pass!
            const prev = results[results.length - 1];
            const overlapStart = Math.max(asyncCursor, prev.startMs + prev.durationMs * 0.32);
            r.startMs = overlapStart;
            r.endMs = overlapStart + r.durationMs * 1.12; // Slight SM sharing overhead (~12%)
            r.runningAsync = true;
            asyncCursor = r.endMs + r.bubbleMs;
            // Next dependent pass waits for both queues if barrierAfter
            if (spec.barrierAfter) {
                gfxCursor = Math.max(gfxCursor, asyncCursor);
            }
        }
        else {
            r.startMs = gfxCursor;
            r.endMs = gfxCursor + r.durationMs;
            r.runningAsync = false;
            gfxCursor = r.endMs + r.bubbleMs;
        }
        results.push(r);
    }
    const totalFrameMs = Math.max(gfxCursor, asyncCursor, 0.5);
    const estimatedFps = 1000 / totalFrameMs;
    // Aggregate weighted frame statistics
    let wOcc = 0;
    let wL2 = 0;
    let totalVramMB = 0;
    let peakVramGBs = 0;
    let sumDur = 0;
    const bottleneckTime = new Map();
    for (const p of results) {
        sumDur += p.durationMs;
        wOcc += p.occupancy * p.durationMs;
        wL2 += p.l2HitRate * p.durationMs;
        totalVramMB += p.vramTrafficMB;
        peakVramGBs = Math.max(peakVramGBs, p.vramBandwidthGBs);
        bottleneckTime.set(p.bottleneck, (bottleneckTime.get(p.bottleneck) ?? 0) + p.durationMs);
    }
    let dominantBottleneck = 'SM 算力 / ALU 瓶颈';
    let maxBt = -1;
    for (const [k, v] of bottleneckTime) {
        if (v > maxBt) {
            maxBt = v;
            dominantBottleneck = k;
        }
    }
    const avgOccupancy = wOcc / Math.max(sumDur, 0.01);
    const avgL2HitRate = wL2 / Math.max(sumDur, 0.01);
    const avgVramGBs = (totalVramMB / 1024) / (totalFrameMs / 1000);
    // Intelligent Engineering Diagnosis & Optimization Recommendation
    let diagnosticTitle = '管线负载均衡';
    let diagnosticDetail = '当前渲染管线在 SM 算力、纹理缓存与显存带宽间保持较为健康的配比。';
    let optimizationTip = '可尝试拉高分辨率、增加寄存器占用或缩小平均三角形面积，观察各类硬件瓶颈如何真实涌现。';
    if (dominantBottleneck === 'VRAM 显存带宽瓶颈') {
        diagnosticTitle = '显存墙受限（Memory Bandwidth Bound）';
        diagnosticDetail = `帧均显存吞吐达 ${avgVramGBs.toFixed(0)} GB/s（峰值 ${peakVramGBs.toFixed(0)} / 768 GB/s），L2 命中率 ${(avgL2HitRate * 100).toFixed(0)}%，SM 大量 Warp 停在 Long Scoreboard 等显存返回。`;
        optimizationTip = !cfg.dccCompression
            ? '建议立刻开启「DCC 带宽压缩」，或切换至 GPU-Driven Visibility Buffer 管线削减 G-Buffer 读写带宽。'
            : '建议降低 G-Buffer 通道位宽、切换 Visibility Buffer 管线、开启时域超分或降低分辨率。';
    }
    else if (dominantBottleneck === '寄存器 / Occupancy 受限') {
        diagnosticTitle = '寄存器堆耗尽导致 Occupancy 塌陷';
        diagnosticDetail = `平均活跃 Warp 驻留率跌至 ${(avgOccupancy * 100).toFixed(0)}%，SM 调度器没有足够备选 Warp 掩盖纹理与显存延迟。`;
        optimizationTip = '建议调低 Shader 寄存器占用（拆分 Uber-Shader、改用 FP16/Half 精度变量）以释放每 SM 的 Warp 槽位。';
    }
    else if (dominantBottleneck === '前端几何 / 光栅化瓶颈') {
        diagnosticTitle = '几何前端 / 光栅吞吐饱和';
        diagnosticDetail = `海量三角形或过多 CPU DrawCall（${cfg.drawCalls} 次）阻塞了 Command Processor 与三角形建立单元，后端 SM 出现饥饿。`;
        optimizationTip = '建议切换至「GPU-Driven + VisBuffer」管线启用 Compute 剔除与 Indirect Draw，并加强 LOD 简化。';
    }
    else if (dominantBottleneck === 'TEX / L1 纹理采样瓶颈') {
        diagnosticTitle = '纹理单元（TMU）与 L1 缓存拥堵';
        diagnosticDetail = `像素着色器高频纹理采样（${cfg.texTaps} taps/px）或发散光追射线打满 TMU，L1 缓存未命中率显著抬高。`;
        optimizationTip = '建议开启 Early-Z 削减无效 Overdraw、合并贴图通道（ORM Packing）或降低各向异性/采样次数。';
    }
    else if (dominantBottleneck === 'ROP 像素填充率瓶颈') {
        diagnosticTitle = 'ROP 渲染输出后端打满';
        diagnosticDetail = '多目标渲染（MRT）+ 高 Overdraw + 高分辨率导致 ROP 写入与混合队列产生背压。';
        optimizationTip = '建议开启 Early-Z / Depth Pre-Pass 剔除遮挡像素，或使用 Visibility Buffer 减少渲染目标数量。';
    }
    else if (cfg.avgTriAreaPx < 4.5 && cfg.pipelineId !== 'gpu-driven') {
        diagnosticTitle = '微三角形 2×2 Quad Overshading 浪费严重';
        diagnosticDetail = `平均三角形仅 ${cfg.avgTriAreaPx.toFixed(1)} 像素，光栅器强制以 2×2 Quad 派发导致大量 Helper Lane 空转做无用着色。`;
        optimizationTip = '可对比切换到「GPU-Driven + VisBuffer」管线：Compute 材质着色彻底消除 Quad 浪费！';
    }
    else if (dominantBottleneck === 'SM 算力 / ALU 瓶颈') {
        diagnosticTitle = '计算受限（Compute / ALU Bound）';
        diagnosticDetail = `SM 阵列保持 ${(avgOccupancy * 100).toFixed(0)}% 高驻留率并充分压榨 FMA 算力，这是最理想的硬件利用状态。`;
        optimizationTip = !cfg.asyncCompute
            ? '可尝试开启「Async Compute 异步重叠」，将 SSAO / 剔除计算塞入图形 Pass 的空隙进一步压低帧耗时。'
            : '可进一步通过简化 BRDF、FP16 向量化指令或半分辨率计算来缩短帧时间。';
    }
    return {
        pipeline,
        passes: results,
        totalFrameMs,
        estimatedFps,
        dominantBottleneck,
        avgOccupancy,
        avgVramGBs,
        peakVramGBs,
        avgL2HitRate,
        totalVramMB,
        diagnosticTitle,
        diagnosticDetail,
        optimizationTip,
    };
}
export function sampleInstantState(frame, timeMs) {
    const active = frame.passes.filter((p) => timeMs >= p.startMs && timeMs <= p.endMs);
    // Check if playhead is inside a sync barrier drain bubble!
    if (active.length === 0) {
        const smStages = Array(GPU_HW.smCount).fill('IDLE');
        const smStalls = Array(GPU_HW.smCount).fill('sync');
        return {
            timeMs,
            activePasses: [],
            inBarrierBubble: true,
            loadHost: 0.08,
            loadCmd: 0.25,
            loadGeom: 0.04,
            loadRaster: 0.04,
            loadSmAlu: 0.06,
            loadTex: 0.04,
            loadL2: 0.28,
            loadRop: 0.16,
            loadVram: 0.22,
            occupancy: 0.08,
            activeWarpsPerSm: 4,
            quadEfficiency: 1.0,
            earlyZKillRate: 0,
            l1HitRate: 0.9,
            l2HitRate: 0.85,
            vramBandwidthGBs: 95,
            l2BandwidthGBs: 320,
            stallAlu: 0.06,
            stallTex: 0.04,
            stallVram: 0.10,
            stallSync: 0.78,
            stallFrontend: 0.02,
            bottleneck: '同步屏障空泡 (Sync Bubble)',
            smStages,
            smStalls,
            flows: {
                hostToCmd: 0.12,
                cmdToGeom: 0.04,
                cmdToSm: 0.08,
                l2ToGeom: 0.03,
                smToGeom: 0.03,
                geomToRaster: 0.03,
                rasterToSm: 0.03,
                smToL1: 0.05,
                l1ToL2: 0.18,
                smToRop: 0.12,
                ropToL2: 0.22,
                l2ToVram: 0.24,
            },
        };
    }
    // Blend concurrent passes (e.g. Graphics + Async Compute running together on the 24 SMs!)
    const p0 = active[0];
    const p1 = active[1] ?? null;
    const maxOf = (fn) => p1 ? clamp(Math.max(fn(p0), fn(p1)) + Math.min(fn(p0), fn(p1)) * 0.28, 0, 1) : fn(p0);
    const avgOf = (fn) => (p1 ? (fn(p0) * 0.65 + fn(p1) * 0.35) : fn(p0));
    const occupancy = clamp(p1 ? Math.min(1.0, p0.occupancy * 0.65 + p1.occupancy * 0.55) : p0.occupancy, 0.1, 1.0);
    const stallAlu = avgOf((p) => p.stallAlu);
    const stallTex = avgOf((p) => p.stallTex);
    const stallVram = avgOf((p) => p.stallVram);
    const stallSync = avgOf((p) => p.stallSync);
    const stallFrontend = avgOf((p) => p.stallFrontend);
    // Assign each of the 24 SMs its live shader stage & micro-stall state
    const smStages = [];
    const smStalls = [];
    const asyncSmQuota = p1 ? 8 : 0; // 8 SMs run Async Compute while 16 SMs run Graphics!
    for (let i = 0; i < GPU_HW.smCount; i++) {
        const p = p1 && i >= GPU_HW.smCount - asyncSmQuota ? p1 : p0;
        // Slight deterministic phase per SM for authentic hardware scheduler visualization
        const activeRatio = clamp(p.occupancy * 1.15, 0.25, 1.0);
        if ((i * 7 + Math.floor(timeMs * 12)) % 100 > activeRatio * 100 && p.loadSmAlu < 0.35) {
            smStages.push('IDLE');
            smStalls.push('idle');
            continue;
        }
        if (p.spec.usesVertex && p.spec.usesRasterPS && i % 4 === 0) {
            smStages.push('VS');
        }
        else {
            smStages.push(p.spec.primaryStage);
        }
        // Visual stall state distribution across SMs matches exact stall percentages!
        const r = ((i * 37 + Math.floor(timeMs * 16)) % 100) / 100;
        if (r < p.stallAlu)
            smStalls.push('alu');
        else if (r < p.stallAlu + p.stallTex)
            smStalls.push('tex');
        else if (r < p.stallAlu + p.stallTex + p.stallVram)
            smStalls.push('vram');
        else if (r < p.stallAlu + p.stallTex + p.stallVram + p.stallSync)
            smStalls.push('sync');
        else
            smStalls.push('idle');
    }
    return {
        timeMs,
        activePasses: active,
        inBarrierBubble: false,
        loadHost: clamp(maxOf((p) => p.flowHostToCmd) * 0.85, 0.1, 1.0),
        loadCmd: maxOf((p) => p.loadCmd),
        loadGeom: maxOf((p) => p.loadGeom),
        loadRaster: maxOf((p) => p.loadRaster),
        loadSmAlu: maxOf((p) => p.loadSmAlu),
        loadTex: maxOf((p) => p.loadTex),
        loadL2: maxOf((p) => p.loadL2),
        loadRop: maxOf((p) => p.loadRop),
        loadVram: maxOf((p) => p.loadVram),
        occupancy,
        activeWarpsPerSm: Math.round(occupancy * GPU_HW.maxWarpsPerSm),
        quadEfficiency: p0.quadEfficiency,
        earlyZKillRate: p0.earlyZKillRate,
        l1HitRate: avgOf((p) => p.l1HitRate),
        l2HitRate: avgOf((p) => p.l2HitRate),
        vramBandwidthGBs: Math.min(GPU_HW.peakVramGBs, p0.vramBandwidthGBs + (p1 ? p1.vramBandwidthGBs * 0.85 : 0)),
        l2BandwidthGBs: Math.min(GPU_HW.peakL2GBs, p0.l2BandwidthGBs + (p1 ? p1.l2BandwidthGBs * 0.85 : 0)),
        stallAlu,
        stallTex,
        stallVram,
        stallSync,
        stallFrontend,
        bottleneck: p0.bottleneck,
        smStages,
        smStalls,
        flows: {
            hostToCmd: maxOf((p) => p.flowHostToCmd),
            cmdToGeom: maxOf((p) => p.flowCmdToGeom),
            cmdToSm: maxOf((p) => p.flowCmdToSm),
            l2ToGeom: maxOf((p) => p.flowL2ToGeom),
            smToGeom: maxOf((p) => p.flowSmToGeom),
            geomToRaster: maxOf((p) => p.flowGeomToRaster),
            rasterToSm: maxOf((p) => p.flowRasterToSm),
            smToL1: maxOf((p) => p.flowSmToL1),
            l1ToL2: maxOf((p) => p.flowL1ToL2),
            smToRop: maxOf((p) => p.flowSmToRop),
            ropToL2: maxOf((p) => p.flowRopToL2),
            l2ToVram: maxOf((p) => p.flowL2ToVram),
        },
    };
}
//# sourceMappingURL=simulator.js.map