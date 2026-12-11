import { GPU_HW } from './simulator.js';
const RES_PIXELS = {
    '1080p': 1920 * 1080,
    '1440p': 2560 * 1440,
    '4k': 3840 * 2160,
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function buildClassicStages(f) {
    return [
        {
            id: 'cmd',
            index: 0,
            shortName: 'S1 指令提交',
            name: 'Command Submit & Draw Dispatch',
            hardwareUnit: 'Host / PCIe → Command Processor (GigaThread)',
            primaryModules: ['host', 'cmd'],
            color: '#94a3b8',
            inputData: `CPU CommandBuffer (${f.drawCalls} DrawIndexed + PSO 状态 + RootConstants)`,
            operation: 'PCIe DMA 拉取命令队列，GigaThread 前端引擎解析管线状态对象（PSO）、绑定描述符表，并将几何批次派发至前端 IA。',
            outputData: '硬件 Draw Packet + 几何工作组任务（Workgroup / Batch Descriptors）',
            engineeringNote: 'CPU DrawCall 过多时 Command Processor 会陷入串行解析与状态切换开销，导致后端 24 个 SM 饥饿。',
            weight: 0.72,
        },
        {
            id: 'ia',
            index: 1,
            shortName: 'S2 顶点拉取(IA)',
            name: 'Input Assembler & Vertex Fetch',
            hardwareUnit: 'VRAM → 48MB L2 → IA / Primitive Engine',
            primaryModules: ['vram', 'l2', 'geom'],
            color: '#38bdf8',
            inputData: `Index Buffer (${(f.inputIndices / 1e6).toFixed(2)}M 索引) + Vertex Buffer (32B/顶点)`,
            operation: `按索引流查 Post-Transform Vertex Cache（PTVC 命中率 ${Math.round(f.ptvcHitRate * 100)}%）；仅对未命中的 ${(f.uniqueVertices / 1e6).toFixed(2)}M 唯一顶点经 L2/VRAM 拉取 Pos/Normal/UV 属性。`,
            outputData: `${(f.vsWarps / 1e3).toFixed(1)}K 个未变换顶点数据包（每 32 顶点打包为 1 个 VS Warp）`,
            engineeringNote: '良好的网格顶点索引局部性（Mesh Optimizer）可让 PTVC 命中率达 65–75%，直接省去三分之二的顶点着色开销。',
            weight: 0.9,
        },
        {
            id: 'vs',
            index: 2,
            shortName: 'S3 顶点着色(VS)',
            name: 'Vertex Shader Execution (SM 首次入场)',
            hardwareUnit: 'Command / IA → Unified SM Array (VS Warps) → Param Ring',
            primaryModules: ['cmd', 'geom', 'sm'],
            color: '#38bdf8',
            inputData: `${(f.vsWarps / 1e3).toFixed(1)}K 个 VS Warp（每 Warp = 32 个顶点并行 SIMT 执行）`,
            operation: '在统一 SM 阵列上并行计算 clipPos = MVP × pos、法线矩阵变换与蒙皮动画，并将变换后顶点写入片上 Parameter Cache / VPC 环形缓冲。',
            outputData: 'Clip-Space 齐次坐标 (x, y, z, w) + 待插值顶点属性（Normal / UV / WorldPos）',
            engineeringNote: '现代桌面 GPU 没有独立的“VS 核心”——VS 与后续 PS 共享同一批 24 个 SM！VS 算完后结果需回传给前端几何/VPC 单元装配三角形。',
            weight: 1.05,
        },
        {
            id: 'prim',
            index: 3,
            shortName: 'S4 图元装配/裁剪',
            name: 'Primitive Assembly, Clip & Backface Cull',
            hardwareUnit: 'SM (VS Out) → IA / Primitive Engine (VPC & Viewport)',
            primaryModules: ['sm', 'geom', 'raster'],
            color: '#60a5fa',
            inputData: `来自 SM Parameter Ring 的 Clip-Space 顶点流（装配为 ${(f.assembledTris / 1e6).toFixed(2)}M 三角形）`,
            operation: `每 3 顶点装配成三角形 → 视锥裁剪（Frustum Clip）→ 透视除法 (xyz/w) → 背面剔除（淘汰 ${Math.round(f.backfaceCullRate * 100)}% 背面/退化三角形）→ 视口映射至屏幕像素坐标。`,
            outputData: `${(f.survivingTris / 1e6).toFixed(2)}M 个屏幕空间有效三角形（进入光栅化队列）`,
            engineeringNote: '背面剔除与视锥裁剪发生在光栅化之前，能在固定硬件里以极低代价砍掉约一半以上的无效几何。',
            weight: 0.88,
        },
        {
            id: 'raster',
            index: 4,
            shortName: 'S5 光栅/Early-Z',
            name: 'Triangle Setup, Rasterizer & Hi-Z / Early-Z',
            hardwareUnit: 'Primitive → Rasterizer + Hi-Z Pyramid',
            primaryModules: ['geom', 'raster'],
            color: '#2dd4bf',
            inputData: `${(f.survivingTris / 1e6).toFixed(2)}M 屏幕空间三角形（含屏幕坐标与深度梯度 dz/dx, dz/dy）`,
            operation: `计算三角形三条边方程 → 8×8 Tile 粗光栅查 Hi-Z 深度金字塔 → 细光栅按 2×2 Pixel Quad 切分片元（有效率 ${Math.round(f.quadEfficiency * 100)}%）→ Early-Z 提前剔除 ${Math.round(f.earlyZKillRate * 100)}% 被遮挡片元。`,
            outputData: `${(f.generatedQuads / 1e6).toFixed(2)}M 存活 2×2 Quads（打包为 ${(f.psWarps / 1e3).toFixed(1)}K 个 PS Warp）`,
            engineeringNote: '光栅器必须按 2×2 Quad 派发像素以支持 ddx/ddy 纹理 Mipmap 偏导；微三角形会导致大量 Helper Lane 空转（Quad Overshading）。',
            weight: 1.15,
        },
        {
            id: 'ps',
            index: 5,
            shortName: 'S6 像素着色(PS)',
            name: 'Pixel Shader Execution (SM 二次重返)',
            hardwareUnit: 'Rasterizer → Unified SM Array (PS Warps)',
            primaryModules: ['raster', 'sm'],
            color: '#34d399',
            inputData: `${(f.psWarps / 1e3).toFixed(1)}K 个 PS Warp（每 Warp = 8 个 2×2 Quad = 32 像素线程）`,
            operation: '重返 24 个统一 SM！按重心坐标透视矫正插值 Normal/UV，计算屏幕导数 ddx/ddy，执行多光源 PBR BRDF 与金属粗糙度 FMA 浮点运算。',
            outputData: '纹理采样请求（发往 TMU/L1） + 最终着色像素颜色 RGBA16F / G-Buffer 属性',
            engineeringNote: 'PS 往往占据整帧 70% 以上 SM 算力；当单线程寄存器超过 96–128 regs 时，SM 活跃 Warp 数骤降（Occupancy 悬崖），无法掩盖访存延迟。',
            weight: 1.35,
        },
        {
            id: 'tex',
            index: 6,
            shortName: 'S7 纹理/缓存穿透',
            name: 'TMU Texture Sampling & L1/L2/VRAM Hierarchy',
            hardwareUnit: 'SM ↔ L1/TEX (96 TMUs) ↔ 48MB L2 ↔ GDDR6X VRAM',
            primaryModules: ['sm', 'l1tex', 'l2', 'vram'],
            color: '#fbbf24',
            inputData: `${(f.texRequests / 1e6).toFixed(1)}M 次纹理采样指令（带 UV 坐标与 ddx/ddy Mipmap LOD）`,
            operation: `96 个 TMU 执行双线性/各向异性滤波：L1 命中率 ${Math.round(f.l1HitRate * 100)}%；未命中经 NoC 查 48MB L2（命中率 ${Math.round(f.l2HitRate * 100)}%）；L2 Miss 穿透至 GDDR6X（~350 周期延迟），期间 SM 切换其他 Warp 掩盖等待。`,
            outputData: '滤波后的 Albedo / Normal / Roughness / Shadow 纹素返回 SM 寄存器堆',
            engineeringNote: 'Warp Stall 中最常见的「Long Scoreboard」正是像素着色器在苦等 L2/VRAM 返回纹素数据。',
            weight: 1.25,
        },
        {
            id: 'rop',
            index: 7,
            shortName: 'S8 ROP/显存落盘',
            name: 'Output Merger / ROPs, Blending, DCC & VRAM',
            hardwareUnit: 'SM → 96 ROPs + DCC → 48MB L2 → GDDR6X Framebuffer',
            primaryModules: ['sm', 'rop', 'l2', 'vram'],
            color: '#fb7185',
            inputData: `${(f.ropWrites / 1e6).toFixed(2)}M 像素着色输出（RGBA + Depth/Stencil）`,
            operation: `96 个 ROP 执行最终深度/模板测试、Alpha Blending 混合，并启用硬件 DCC 无损块压缩（节省 ${f.dccSavedPct}% 带宽），经 L2 写回显存 Framebuffer（${f.vramWriteMB.toFixed(1)} MB）。`,
            outputData: '最终帧缓冲像素落盘至 GDDR6X VRAM，供下一 Pass 读取或 Display Engine 扫描输出',
            engineeringNote: '高分辨率 + 多渲染目标（MRT）+ 高 Overdraw 会直接打满 ROP 填充率与 GDDR6X 写带宽，DCC 压缩与 Early-Z 是关键护城河。',
            weight: 1.05,
        },
    ];
}
function buildMeshShaderStages(f) {
    const base = buildClassicStages(f);
    base[0] = {
        ...base[0],
        operation: 'PCIe 提交极少量 ExecuteIndirect 指令，GigaThread 直接派发 Task/Mesh Shader Threadgroup 至 SM 阵列（彻底绕过传统固定 IA 顶点拉取！）。',
    };
    base[1] = {
        ...base[1],
        shortName: 'S2 Task剔除(SM)',
        name: 'Task / Amplification Shader (GPU Meshlet Cull)',
        hardwareUnit: 'Command Processor → SM Array (Task Warps) ↔ L2',
        primaryModules: ['cmd', 'sm', 'l2'],
        color: '#818cf8',
        inputData: '场景 Meshlet 包围球 + 锥体法线 + 上帧 Hi-Z 深度金字塔',
        operation: '在 SM 内用可编程 Task Shader 直接按 64-三角形簇（Meshlet）做视锥、背面锥与遮挡剔除，大幅削减进入后续阶段的几何量。',
        outputData: '存活 Meshlet ID 列表（片上共享内存直接触发 Mesh Shader）',
        engineeringNote: '传统固定功能 IA 被完全绕过！GPU 自己决定画哪些 Meshlet，彻底解除 CPU DrawCall 瓶颈。',
    };
    base[2] = {
        ...base[2],
        shortName: 'S3 Mesh着色(SM)',
        name: 'Mesh Shader Execution (顶点+图元合体)',
        hardwareUnit: 'SM Array (MESH Warps) ↔ L2/VRAM → Param Ring',
        primaryModules: ['sm', 'l2', 'geom'],
        color: '#a78bfa',
        inputData: '存活 Meshlet 紧凑顶点/局部索引缓冲（每簇 ≤ 64 顶点 / 126 三角形）',
        operation: '一个 Threadgroup 在 SM 共享内存（SharedMem）内协作拉取、变换顶点并直接输出紧凑三角形索引，不再依赖固定 PTVC 缓存。',
        outputData: '片上打包的 Clip-Space 顶点与 Meshlet 三角形列表直通 Viewport/Cull',
        engineeringNote: 'Mesh Shader 将传统 IA + VS + GS 合并进统一的 SM 共享内存协同计算，顶点复用与片上带宽效率大幅跃升。',
    };
    return base;
}
export function evaluateMicroPipeline(cfg, arch) {
    const basePixels = RES_PIXELS[cfg.resolution];
    const assembledTris = cfg.trianglesM * 1e6;
    const inputIndices = assembledTris * 3;
    const ptvcHitRate = arch === 'mesh-shader' ? 0.78 : 0.68;
    const uniqueVertices = inputIndices * (1 - ptvcHitRate * 0.72);
    const vsWarps = Math.ceil(uniqueVertices / 32);
    // Backface + Frustum culling removes ~48% of triangles (Mesh shader culls even earlier ~62%)
    const backfaceCullRate = arch === 'mesh-shader' ? 0.62 : 0.48;
    const survivingTris = assembledTris * (1 - backfaceCullRate);
    // 2x2 Quad efficiency & Early-Z
    const quadEfficiency = arch === 'mesh-shader'
        ? clamp(0.82 + cfg.avgTriAreaPx * 0.008, 0.82, 0.98)
        : clamp(cfg.avgTriAreaPx / (cfg.avgTriAreaPx + 3.4), 0.25, 0.98);
    let effOverdraw = cfg.overdraw;
    let earlyZKillRate = 0;
    if (cfg.earlyZ) {
        const killed = (cfg.overdraw - 1.0) * 0.82;
        effOverdraw = Math.max(1.0, cfg.overdraw - killed);
        earlyZKillRate = clamp(killed / Math.max(cfg.overdraw, 1.0), 0, 0.88);
    }
    const shadedPixels = basePixels * effOverdraw;
    const launchedThreads = shadedPixels / quadEfficiency;
    const generatedQuads = Math.ceil(launchedThreads / 4);
    const psWarps = Math.ceil(launchedThreads / 32);
    const texRequests = launchedThreads * cfg.texTaps;
    const l1HitRate = clamp(0.84 - (cfg.texTaps - 8) * 0.008, 0.35, 0.95);
    const resRatio = basePixels / RES_PIXELS['1440p'];
    const l2Pressure = (28 * Math.pow(resRatio, 0.85) * (0.75 + effOverdraw * 0.14)) / GPU_HW.l2SizeMB;
    const l2HitRate = clamp(0.88 / (1 + Math.pow(Math.max(0, l2Pressure - 0.5), 1.3) * 0.65), 0.28, 0.94);
    const dccSavedPct = cfg.dccCompression ? 42 : 0;
    const ropWrites = basePixels * (cfg.earlyZ ? 1 + (cfg.overdraw - 1) * 0.25 : cfg.overdraw);
    const vramWriteMB = (ropWrites * 24 * (1 - dccSavedPct / 100)) / (1024 * 1024);
    const funnel = {
        drawCalls: arch === 'mesh-shader' ? Math.max(12, Math.round(cfg.drawCalls * 0.03)) : cfg.drawCalls,
        inputIndices,
        uniqueVertices,
        ptvcHitRate,
        vsWarps,
        assembledTris,
        survivingTris,
        backfaceCullRate,
        generatedQuads,
        quadEfficiency,
        earlyZKillRate,
        shadedPixels,
        psWarps,
        texRequests,
        l1HitRate,
        l2HitRate,
        ropWrites,
        vramWriteMB,
        dccSavedPct,
    };
    const stages = arch === 'mesh-shader' ? buildMeshShaderStages(funnel) : buildClassicStages(funnel);
    // Determine dynamic bottleneck stage inside the graphics pipeline
    let bottleneckStage = 'ps';
    let bottleneckReason = '像素着色器（PS Warps）消耗主要 SM FMA 算力，流水线均衡推进。';
    if (cfg.avgTriAreaPx < 4.5 && arch === 'classic-vs') {
        bottleneckStage = 'raster';
        bottleneckReason = `微三角形（${cfg.avgTriAreaPx.toFixed(1)} px²）导致 S5 光栅器 2×2 Quad 有效率跌至 ${Math.round(quadEfficiency * 100)}%，大量 Helper Lane 白白挤占 SM！`;
    }
    else if (cfg.drawCalls > 3200 && arch === 'classic-vs') {
        bottleneckStage = 'cmd';
        bottleneckReason = `${cfg.drawCalls} 次 CPU DrawCall 令 S1 Command Processor 派发饱和，后端 SM 陷入前端饥饿（可切换 Mesh Shader 管线对比）。`;
    }
    else if (cfg.trianglesM > 14) {
        bottleneckStage = 'ia';
        bottleneckReason = `${cfg.trianglesM.toFixed(1)}M 海量三角形令 S2/S3 顶点拉取与 VS 变换带宽暴涨，建议提升 LOD 简化或开启 Task Shader 剔除。`;
    }
    else if (cfg.texTaps >= 14 || l2HitRate < 0.55) {
        bottleneckStage = 'tex';
        bottleneckReason = `单像素 ${cfg.texTaps} 次纹理采样 + L2 命中率 ${Math.round(l2HitRate * 100)}% 令 S7 TMU/显存链路产生严重 Long Scoreboard 停顿。`;
    }
    else if (!cfg.earlyZ && cfg.overdraw > 2.8) {
        bottleneckStage = 'rop';
        bottleneckReason = `关闭 Early-Z 且 Overdraw 达 ${cfg.overdraw.toFixed(1)}×，海量被遮挡像素穿透至 S6 PS 与 S8 ROP，导致填充满载。`;
    }
    else if (cfg.shaderRegs >= 128) {
        bottleneckStage = 'ps';
        bottleneckReason = `S6 像素着色器占用 ${cfg.shaderRegs} regs/thread，触发 SM 寄存器 Occupancy 悬崖，Warp 掩盖延迟能力骤降。`;
    }
    // Compute timeline spans for the 8 stages
    let cursor = 0;
    const stageStarts = [];
    const stageEnds = [];
    for (const st of stages) {
        const boost = st.id === bottleneckStage ? 1.28 : 1.0;
        const len = st.weight * boost;
        stageStarts.push(cursor);
        cursor += len;
        stageEnds.push(cursor);
    }
    return {
        arch,
        stages,
        totalCycleUnits: cursor,
        stageStarts,
        stageEnds,
        funnel,
        bottleneckStage,
        bottleneckReason,
    };
}
export function sampleMicroInstantState(micro, cfg, style, cyclePos) {
    const f = micro.funnel;
    const pos = ((cyclePos % micro.totalCycleUnits) + micro.totalCycleUnits) % micro.totalCycleUnits;
    let activeIdx = 0;
    for (let i = 0; i < micro.stages.length; i++) {
        if (pos >= micro.stageStarts[i] && pos <= micro.stageEnds[i]) {
            activeIdx = i;
            break;
        }
    }
    const st = micro.stages[activeIdx];
    const span = Math.max(0.01, micro.stageEnds[activeIdx] - micro.stageStarts[activeIdx]);
    const stageProgress = clamp((pos - micro.stageStarts[activeIdx]) / span, 0, 1);
    // Exact register occupancy from user slider
    const warpsByReg = Math.max(4, Math.floor(GPU_HW.regsPerSm / (cfg.shaderRegs * 32)));
    const activeWarpsPerSm = Math.min(GPU_HW.maxWarpsPerSm, warpsByReg);
    const occupancy = activeWarpsPerSm / GPU_HW.maxWarpsPerSm;
    const isMesh = micro.arch === 'mesh-shader';
    // Build baseline loads & flows depending on Trace (single-batch spotlight) vs Pipelined (all stages live concurrently!)
    let loadHost = 0.08;
    let loadCmd = 0.1;
    let loadGeom = 0.06;
    let loadRaster = 0.06;
    let loadSmAlu = 0.08;
    let loadTex = 0.06;
    let loadL2 = 0.1;
    let loadRop = 0.06;
    let loadVram = 0.08;
    const flows = {
        hostToCmd: 0.04,
        cmdToGeom: 0.02,
        cmdToSm: 0.02,
        l2ToGeom: 0.02,
        smToGeom: 0.02,
        geomToRaster: 0.02,
        rasterToSm: 0.02,
        smToL1: 0.02,
        l1ToL2: 0.02,
        smToRop: 0.02,
        ropToL2: 0.02,
        l2ToVram: 0.02,
    };
    const activeBusLabels = {};
    const smStages = Array(GPU_HW.smCount).fill('IDLE');
    const smStalls = Array(GPU_HW.smCount).fill('idle');
    let stallAlu = 0.45;
    let stallTex = 0.2;
    let stallVram = 0.2;
    let stallSync = 0.05;
    let stallFrontend = 0.1;
    let bottleneck = 'SM 算力 / ALU 瓶颈';
    if (style === 'pipelined') {
        // Steady-State Pipelined Concurrency: ALL hardware stages stream simultaneously across batches!
        loadHost = clamp(cfg.drawCalls / 5000 + 0.16, 0.15, 0.92);
        loadCmd = isMesh ? 0.32 : clamp(cfg.drawCalls / 4200 + 0.24, 0.22, 0.98);
        loadGeom = isMesh ? 0.42 : clamp(cfg.trianglesM / 18 + 0.25, 0.25, 0.98);
        loadRaster = clamp((1 - f.quadEfficiency) * 0.9 + cfg.trianglesM / 22 + 0.28, 0.3, 0.98);
        loadSmAlu = clamp(0.45 + (1 - occupancy) * 0.2 + (cfg.overdraw / 6) * 0.35, 0.35, 0.98);
        loadTex = clamp(cfg.texTaps / 18 + (1 - f.l1HitRate) * 0.4, 0.2, 0.98);
        loadL2 = clamp((1 - f.l2HitRate) * 0.85 + 0.32, 0.28, 0.96);
        loadRop = clamp((cfg.earlyZ ? 0.35 : 0.78) * (cfg.overdraw / 2.5) * (cfg.resolution === '4k' ? 1.25 : 0.9), 0.22, 0.98);
        loadVram = clamp((f.vramWriteMB / 140) + (1 - f.l2HitRate) * 0.55, 0.22, 0.99);
        flows.hostToCmd = Math.max(0.35, loadHost);
        flows.cmdToGeom = isMesh ? 0.05 : Math.max(0.45, loadGeom);
        flows.cmdToSm = isMesh ? 0.85 : 0.55;
        flows.l2ToGeom = isMesh ? 0.05 : Math.max(0.45, loadGeom * 0.9);
        flows.smToGeom = Math.max(0.55, loadGeom * 0.92);
        flows.geomToRaster = Math.max(0.55, loadRaster);
        flows.rasterToSm = Math.max(0.65, loadSmAlu);
        flows.smToL1 = Math.max(0.55, loadTex);
        flows.l1ToL2 = Math.max(0.35, loadL2 * 0.85);
        flows.smToRop = Math.max(0.5, loadRop);
        flows.ropToL2 = Math.max(0.45, loadRop * 0.9);
        flows.l2ToVram = Math.max(0.4, loadVram);
        activeBusLabels.hostToCmd = isMesh ? 'IndirectDraw' : 'DrawIndexed';
        if (!isMesh) {
            activeBusLabels.l2ToGeom = 'IB/VB Fetch';
            activeBusLabels.cmdToGeom = 'Vertex Batch';
        }
        else {
            activeBusLabels.cmdToSm = 'Task/Meshlet';
        }
        activeBusLabels.smToGeom = 'VS Out → VPC';
        activeBusLabels.geomToRaster = 'Clipped Tris';
        activeBusLabels.rasterToSm = '2×2 Quads';
        activeBusLabels.smToL1 = 'TMU Sample';
        activeBusLabels.smToRop = 'Shaded RGBA';
        activeBusLabels.l2ToVram = cfg.dccCompression ? 'DCC Framebuf' : 'Raw Framebuf';
        // Partition the 24 SMs authentically: SM00..SM05 execute VS/MESH for Batch N+1, SM06..SM23 execute PS for Batch N!
        for (let i = 0; i < GPU_HW.smCount; i++) {
            if (i < 6) {
                smStages[i] = isMesh ? 'MESH' : 'VS';
                smStalls[i] = i === 5 && loadGeom > 0.8 ? 'vram' : 'alu';
            }
            else {
                smStages[i] = 'PS';
                const r = ((i * 29 + Math.floor(pos * 18)) % 100) / 100;
                if (r < 0.45)
                    smStalls[i] = 'alu';
                else if (r < 0.7)
                    smStalls[i] = 'tex';
                else
                    smStalls[i] = 'vram';
            }
        }
        stallAlu = 0.44 * occupancy + 0.14;
        stallTex = loadTex * 0.34;
        stallVram = loadVram * 0.38;
        stallFrontend = loadCmd > 0.8 ? 0.18 : 0.06;
        stallSync = 0.04;
    }
    else {
        // Single-Batch Spotlight Trace: illuminate the exact physical hop of THIS stage!
        const pulse = 0.78 + 0.22 * Math.sin(stageProgress * Math.PI);
        if (st.id === 'cmd') {
            loadHost = 0.82 * pulse;
            loadCmd = clamp(cfg.drawCalls / 4000 + 0.48, 0.55, 0.98);
            flows.hostToCmd = 0.92;
            if (isMesh) {
                flows.cmdToSm = 0.55;
                activeBusLabels.cmdToSm = 'Task Dispatch';
            }
            else {
                flows.cmdToGeom = 0.65;
                activeBusLabels.cmdToGeom = 'Draw Packet';
            }
            activeBusLabels.hostToCmd = isMesh ? 'ExecuteIndirect' : `Draw×${f.drawCalls}`;
            stallAlu = 0.08;
            stallTex = 0.04;
            stallVram = 0.06;
            stallSync = 0.12;
            stallFrontend = 0.70;
            bottleneck = '前端几何 / 光栅化瓶颈';
        }
        else if (st.id === 'ia') {
            if (isMesh) {
                loadCmd = 0.42;
                loadSmAlu = 0.76 * pulse;
                loadL2 = 0.72;
                loadVram = 0.48;
                flows.cmdToSm = 0.85;
                flows.l1ToL2 = 0.72;
                flows.l2ToVram = 0.55;
                activeBusLabels.cmdToSm = 'Task Warps';
                activeBusLabels.l1ToL2 = 'Meshlet Bounds';
                for (let i = 0; i < 12; i++) {
                    smStages[i] = 'CS';
                    smStalls[i] = 'alu';
                }
            }
            else {
                loadVram = 0.72 * pulse;
                loadL2 = 0.84 * pulse;
                loadGeom = clamp(cfg.trianglesM / 15 + 0.45, 0.55, 0.98);
                flows.l2ToVram = 0.78;
                flows.l2ToGeom = 0.96;
                flows.cmdToGeom = 0.52;
                activeBusLabels.l2ToVram = 'VB/IB Miss';
                activeBusLabels.l2ToGeom = `IB/VB (PTVC ${Math.round(f.ptvcHitRate * 100)}%)`;
            }
            stallAlu = 0.12;
            stallTex = 0.08;
            stallVram = 0.35;
            stallSync = 0.05;
            stallFrontend = 0.40;
            bottleneck = '前端几何 / 光栅化瓶颈';
        }
        else if (st.id === 'vs') {
            loadCmd = 0.58;
            loadGeom = 0.65;
            loadSmAlu = 0.88 * pulse;
            loadL2 = isMesh ? 0.68 : 0.38;
            flows.cmdToSm = 0.92;
            flows.smToGeom = 0.88;
            if (isMesh) {
                flows.l1ToL2 = 0.65;
                activeBusLabels.cmdToSm = 'Meshlet Warps';
                activeBusLabels.smToGeom = 'Meshlet Tris → VPC';
            }
            else {
                activeBusLabels.cmdToSm = 'VS Warps (32v)';
                activeBusLabels.smToGeom = 'ClipPos → Param Ring';
            }
            for (let i = 0; i < GPU_HW.smCount; i++) {
                smStages[i] = isMesh ? 'MESH' : 'VS';
                smStalls[i] = i % 5 === 0 ? 'vram' : 'alu';
            }
            stallAlu = 0.68;
            stallTex = 0.05;
            stallVram = 0.17;
            stallSync = 0.04;
            stallFrontend = 0.06;
            bottleneck = 'SM 算力 / ALU 瓶颈';
        }
        else if (st.id === 'prim') {
            loadGeom = 0.92 * pulse;
            loadRaster = 0.62 * pulse;
            flows.smToGeom = 0.86;
            flows.geomToRaster = 0.95;
            activeBusLabels.smToGeom = 'VPC Vertices';
            activeBusLabels.geomToRaster = `Cull -${Math.round(f.backfaceCullRate * 100)}% → Tris`;
            for (let i = 0; i < 6; i++) {
                smStages[i] = isMesh ? 'MESH' : 'VS';
                smStalls[i] = 'alu';
            }
            stallAlu = 0.18;
            stallTex = 0.04;
            stallVram = 0.08;
            stallSync = 0.10;
            stallFrontend = 0.60;
            bottleneck = '前端几何 / 光栅化瓶颈';
        }
        else if (st.id === 'raster') {
            loadGeom = 0.45;
            loadRaster = clamp((1 - f.quadEfficiency) * 0.95 + 0.55, 0.58, 0.99);
            flows.geomToRaster = 0.72;
            flows.rasterToSm = 0.96;
            activeBusLabels.geomToRaster = 'Edge Equations';
            activeBusLabels.rasterToSm = `2×2 Quads (Eff ${Math.round(f.quadEfficiency * 100)}%)`;
            for (let i = 0; i < 8; i++) {
                smStages[i] = 'PS';
                smStalls[i] = 'sync';
            }
            stallAlu = 0.22;
            stallTex = 0.05;
            stallVram = 0.08;
            stallSync = 0.10;
            stallFrontend = 0.55;
            bottleneck = '前端几何 / 光栅化瓶颈';
        }
        else if (st.id === 'ps') {
            loadRaster = 0.48;
            loadSmAlu = clamp(0.75 + (cfg.overdraw / 6) * 0.24, 0.65, 0.99);
            loadTex = 0.52;
            flows.rasterToSm = 0.88;
            flows.smToL1 = 0.62;
            activeBusLabels.rasterToSm = 'PS Warps (8 Quads)';
            activeBusLabels.smToL1 = 'ddx/ddy → Sample';
            for (let i = 0; i < GPU_HW.smCount; i++) {
                smStages[i] = 'PS';
                smStalls[i] = occupancy < 0.4 && i % 2 === 0 ? 'vram' : i % 4 === 0 ? 'tex' : 'alu';
            }
            stallAlu = clamp(0.62 * occupancy + 0.12, 0.2, 0.76);
            stallTex = 0.22;
            stallVram = clamp(0.35 * (1 - occupancy) + 0.1, 0.08, 0.45);
            stallSync = 0.04;
            stallFrontend = 0.04;
            bottleneck = occupancy < 0.38 ? '寄存器 / Occupancy 受限' : 'SM 算力 / ALU 瓶颈';
        }
        else if (st.id === 'tex') {
            loadSmAlu = 0.42;
            loadTex = clamp(cfg.texTaps / 14 + 0.45, 0.6, 0.99);
            loadL2 = clamp((1 - f.l1HitRate) * 1.1 + 0.42, 0.5, 0.98);
            loadVram = clamp((1 - f.l2HitRate) * 1.15 + 0.35, 0.35, 0.99);
            flows.smToL1 = 0.96;
            flows.l1ToL2 = Math.max(0.55, 1.15 - f.l1HitRate);
            flows.l2ToVram = Math.max(0.45, 1.1 - f.l2HitRate);
            activeBusLabels.smToL1 = `TMU (${cfg.texTaps} taps)`;
            activeBusLabels.l1ToL2 = `L1 Miss (${Math.round((1 - f.l1HitRate) * 100)}%)`;
            activeBusLabels.l2ToVram = `DRAM 350cy (${Math.round((1 - f.l2HitRate) * 100)}%)`;
            for (let i = 0; i < GPU_HW.smCount; i++) {
                smStages[i] = 'PS';
                smStalls[i] = i % 3 === 0 ? 'vram' : i % 3 === 1 ? 'tex' : 'alu';
            }
            stallAlu = 0.18;
            stallTex = 0.42;
            stallVram = 0.34;
            stallSync = 0.04;
            stallFrontend = 0.02;
            bottleneck = loadVram > 0.85 ? 'VRAM 显存带宽瓶颈' : 'TEX / L1 纹理采样瓶颈';
        }
        else {
            // S8 ROP + DCC + Framebuffer Write
            loadSmAlu = 0.35;
            loadRop = clamp((cfg.earlyZ ? 0.55 : 0.95) * (cfg.resolution === '4k' ? 1.15 : 0.92), 0.5, 0.99);
            loadL2 = 0.78;
            loadVram = clamp((f.vramWriteMB / 95) + 0.38, 0.42, 0.99);
            flows.smToRop = 0.95;
            flows.ropToL2 = 0.92;
            flows.l2ToVram = Math.max(0.62, loadVram);
            activeBusLabels.smToRop = 'RGBA + Z Out';
            activeBusLabels.ropToL2 = cfg.dccCompression ? 'Blend + DCC -42%' : 'Raw Blend Out';
            activeBusLabels.l2ToVram = `FB Write ${f.vramWriteMB.toFixed(1)}MB`;
            for (let i = 0; i < 10; i++) {
                smStages[i] = 'PS';
                smStalls[i] = 'alu';
            }
            stallAlu = 0.25;
            stallTex = 0.08;
            stallVram = 0.45;
            stallSync = 0.18;
            stallFrontend = 0.04;
            bottleneck = loadVram > 0.85 ? 'VRAM 显存带宽瓶颈' : 'ROP 像素填充率瓶颈';
        }
    }
    const sSum = stallAlu + stallTex + stallVram + stallSync + stallFrontend + 1e-5;
    return {
        timeMs: pos,
        activePasses: [],
        inBarrierBubble: false,
        loadHost,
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
        quadEfficiency: f.quadEfficiency,
        earlyZKillRate: f.earlyZKillRate,
        l1HitRate: f.l1HitRate,
        l2HitRate: f.l2HitRate,
        vramBandwidthGBs: Math.round(loadVram * GPU_HW.peakVramGBs),
        l2BandwidthGBs: Math.round(loadL2 * GPU_HW.peakL2GBs),
        stallAlu: stallAlu / sSum,
        stallTex: stallTex / sSum,
        stallVram: stallVram / sSum,
        stallSync: stallSync / sSum,
        stallFrontend: stallFrontend / sSum,
        bottleneck,
        smStages,
        smStalls,
        flows,
        micro: {
            arch: micro.arch,
            style,
            activeStageId: st.id,
            activeStageIndex: activeIdx,
            stageProgress,
            highlightedModules: style === 'pipelined' ? ['host', 'cmd', 'geom', 'raster', 'sm', 'l1tex', 'rop', 'l2', 'vram'] : st.primaryModules,
            activeBusLabels,
            funnel: f,
        },
    };
}
//# sourceMappingURL=microPipeline.js.map