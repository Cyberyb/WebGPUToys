import { PIPELINE_PRESETS } from './sim/pipelines.js';
import type {
  FrameSimResult,
  HardwareModuleId,
  InstantGpuState,
  MicroFlowStyle,
  MicroPipelineArch,
  MicroPipelineResult,
  PipelineId,
  ResolutionId,
  SimViewMode,
  WorkloadConfig,
} from './sim/types.js';

export interface SimUICallbacks {
  onConfigChange: (partial: Partial<WorkloadConfig>) => void;
  onViewModeChange: (mode: SimViewMode) => void;
  onMicroArchChange: (arch: MicroPipelineArch) => void;
  onMicroStyleChange: (style: MicroFlowStyle) => void;
  onTogglePause: () => void;
  onSpeedChange: (speed: number) => void;
  onStep: () => void;
  onSeekTime: (timeVal: number) => void;
  onToggleLock: () => void;
}

const PASS_COLORS: Record<string, string> = {
  VS: 'rgba(56, 189, 248, 0.55)',
  MESH: 'rgba(129, 140, 248, 0.58)',
  PS: 'rgba(52, 211, 153, 0.55)',
  CS: 'rgba(192, 132, 252, 0.55)',
  RT: 'rgba(251, 191, 36, 0.58)',
  IDLE: 'rgba(71, 85, 105, 0.4)',
};

const MICRO_HW_SHORT = [
  'Host → CMD',
  'L2 → IA',
  'SM(VS) → VPC',
  'VPC → Raster',
  'Raster → SM',
  'SM(PS Warps)',
  'TMU ↔ L1/L2',
  'ROP → VRAM',
];

const MICRO_MESH_HW_SHORT = [
  'Host → CMD',
  'SM(Task)',
  'SM(Mesh)→VPC',
  'VPC → Raster',
  'Raster → SM',
  'SM(PS Warps)',
  'TMU ↔ L1/L2',
  'ROP → VRAM',
];

const MODULE_INFO: Record<HardwareModuleId, { name: string; role: string }> = {
  host: { name: 'Host / PCIe Gen4×16', role: '接收 CPU 提交的 CommandBuffer、常量缓冲与 IndirectDraw 指令流。' },
  cmd: { name: 'Command Processor (GigaThread)', role: '解析图形/异步计算双队列，向 SM 阵列与几何前端动态派发 Warp 与同步屏障。' },
  geom: { name: 'IA / Primitive Engine (VPC)', role: '从 L2/VRAM 拉取顶点与索引（PTVC 缓存），并接收 SM 返回的 Clip-Space 顶点完成图元装配、视锥裁剪与背面剔除。' },
  raster: { name: 'Rasterizer + Hi-Z / Early-Z', role: '计算三角形边缘方程、执行 8×8 粗光栅 Hi-Z 剔除、生成 2×2 像素 Quad 并做 Early-Z 深度测试。' },
  sm: { name: 'Unified Shader Array (24 SMs)', role: '统一着色核心阵列，动态复用于 VS / Mesh / PS / CS / RT Warp，受寄存器堆与 SharedMem 容量限制。' },
  l1tex: { name: 'L1 / TEX Cache & 96 TMUs', role: '提供片上低延迟双线性/各向异性纹理滤波与数据缓存，未命中则穿透 NoC 互连总线访问 L2。' },
  rop: { name: '96 ROPs + DCC 压缩引擎', role: '负责最终深度/模板校验、Alpha 混合、MRT 渲染目标输出以及无损色彩带宽压缩（DCC）。' },
  l2: { name: '48 MB L2 Unified Cache', role: '全芯片共享末级缓存，缓冲顶点/索引流、纹理块、G-Buffer 与 Compute UAV 读写。' },
  vram: { name: 'GDDR6X / HBM 显存控制器', role: '768 GB/s 外部显存总带宽，高分辨率 MRT、纹理 L2 Miss 与 Framebuffer 写入极易撞上显存墙。' },
};

export class SiliconUI {
  private root: HTMLElement;
  private cb: SimUICallbacks;
  private activeTab: 'profiler' | 'controls' = 'profiler';
  private selectedModule: HardwareModuleId = 'sm';

  dieCanvas!: HTMLCanvasElement;
  private profPanel!: HTMLElement;
  private ctrlPanel!: HTMLElement;
  private macroBar!: HTMLElement;
  private microBar!: HTMLElement;
  private macroProfSection!: HTMLElement;
  private microProfSection!: HTMLElement;

  private tlLaneLabel1!: HTMLElement;
  private tlLaneLabel2!: HTMLElement;
  private tlTrack1!: HTMLElement;
  private tlTrack2!: HTMLElement;
  private tlHeadText!: HTMLElement;
  private tlPlayhead1!: HTMLElement;
  private tlPlayhead2!: HTMLElement;

  // Macro profiler live DOM elements
  private kpiFrameMs!: HTMLElement;
  private kpiFps!: HTMLElement;
  private kpiOcc!: HTMLElement;
  private bottleneckEl!: HTMLElement;
  private diagDetailEl!: HTMLElement;
  private diagTipEl!: HTMLElement;
  private passTitleEl!: HTMLElement;
  private passDescEl!: HTMLElement;

  // Micro profiler live DOM elements
  private microStageBadge!: HTMLElement;
  private microStageName!: HTMLElement;
  private microHwPill!: HTMLElement;
  private microInEl!: HTMLElement;
  private microOpEl!: HTMLElement;
  private microOutEl!: HTMLElement;
  private microNoteEl!: HTMLElement;
  private microFunnelEl!: HTMLElement;
  private microBottleneckEl!: HTMLElement;

  // Shared live DOM elements
  private stallBarEl!: HTMLElement;
  private stallLegEl!: HTMLElement;
  private modTitleEl!: HTMLElement;
  private modBodyEl!: HTMLElement;

  constructor(root: HTMLElement, cfg: WorkloadConfig, cb: SimUICallbacks) {
    this.root = root;
    this.cb = cb;
    this.buildDOM(cfg);
  }

  private buildDOM(cfg: WorkloadConfig): void {
    const pipeBtns = PIPELINE_PRESETS.map(
      (p) => `<button class="pipe-btn ${p.id === cfg.pipelineId ? 'active' : ''}" data-pipe="${p.id}" title="${p.subtitle}">${p.name}</button>`
    ).join('');

    this.root.innerHTML = `
      <div class="shell">
        <header class="header">
          <div class="brand">
            <span class="brand-mark">SILICON</span>
            <div class="mode-switch">
              <button class="mode-btn active" data-mode="micro">微管线 · 图形流水线</button>
              <button class="mode-btn" data-mode="macro">整帧 · 多 Pass 架构</button>
            </div>
          </div>

          <div class="pipe-tabs" id="micro-bar">
            <button class="pipe-btn active" data-arch="classic-vs" title="IA → VS → Clip/Cull → Raster → PS → ROP">传统 VS 光栅管线</button>
            <button class="pipe-btn" data-arch="mesh-shader" title="Task → Mesh Shader → Raster → PS → ROP">Mesh Shader 管线</button>
            <span class="pipe-sep"></span>
            <button class="pipe-btn active" data-style="trace" title="逐级高亮单批三角形穿越芯片的 8 个阶段">单批次追踪</button>
            <button class="pipe-btn" data-style="pipelined" title="模拟真实 GPU 多批次同时重叠并行流送">全流水线并发</button>
          </div>

          <div class="pipe-tabs" id="macro-bar" style="display:none;">${pipeBtns}</div>

          <div class="header-actions">
            <button class="btn active" id="btn-play">暂停</button>
            <button class="btn" id="btn-speed">1.0×</button>
            <button class="btn" id="btn-step">单步步进</button>
            <button class="btn" id="btn-lock">锁定当前</button>
            <button class="btn" id="btn-tech">技术原理</button>
          </div>
        </header>

        <main class="workspace">
          <section class="die-stage">
            <canvas id="die-canvas"></canvas>
            <div class="legend-bar">
              <span class="leg-item"><span class="leg-dot" style="background:#38bdf8"></span>VS / IA</span>
              <span class="leg-item"><span class="leg-dot" style="background:#818cf8"></span>MESH</span>
              <span class="leg-item"><span class="leg-dot" style="background:#34d399"></span>PS / ALU</span>
              <span class="leg-item"><span class="leg-dot" style="background:#c084fc"></span>CS</span>
              <span class="leg-item"><span class="leg-dot" style="background:#fbbf24"></span>TEX / Helper</span>
              <span class="leg-item"><span class="leg-dot" style="background:#fb7185"></span>ROP / VRAM</span>
            </div>
          </section>

          <aside class="sidebar">
            <div class="side-tabs">
              <button class="side-tab active" data-tab="profiler">硬件剖析 · Profiler</button>
              <button class="side-tab" data-tab="controls">What-If 负载压测</button>
            </div>

            <div class="side-body" id="panel-profiler">
              <!-- MICRO PIPELINE INSPECTOR -->
              <div id="micro-prof-section" style="display:flex;flex-direction:column;gap:11px;">
                <div class="card">
                  <div class="card-title"><span id="m-stage-name">S1 指令提交</span><span id="m-stage-badge" style="color:var(--cyan)">1 / 8</span></div>
                  <div class="stage-hw-pill" id="m-hw-pill">Host / PCIe → Command Processor</div>
                  <div class="io-grid">
                    <div class="io-box"><strong>输入数据 (Input)</strong><span id="m-io-in"></span></div>
                    <div class="io-box io-op"><strong>硬件执行运算 (Transform)</strong><span id="m-io-op"></span></div>
                    <div class="io-box io-out"><strong>输出流向 (Output)</strong><span id="m-io-out"></span></div>
                  </div>
                  <div class="diag-tip" id="m-note"></div>
                </div>

                <div class="card">
                  <div class="card-title"><span>流水线数据漏斗 (Data Funnel)</span><span style="font-size:10px;">随压测实时变化</span></div>
                  <div class="funnel-list" id="m-funnel"></div>
                </div>

                <div class="card">
                  <div class="card-title"><span>当前微管线瓶颈定位</span></div>
                  <div class="bottleneck-badge" id="m-bottleneck">分析中...</div>
                </div>
              </div>

              <!-- MACRO FRAME PROFILER -->
              <div id="macro-prof-section" style="display:none;flex-direction:column;gap:11px;">
                <div class="card">
                  <div class="card-title"><span>整帧性能概览</span><span id="p-pass-title" style="color:var(--cyan)">-</span></div>
                  <div class="kpi-grid">
                    <div class="kpi"><div class="kpi-lbl">帧耗时</div><div class="kpi-val" id="kpi-ms">0.0 ms</div></div>
                    <div class="kpi"><div class="kpi-lbl">预估帧率</div><div class="kpi-val" id="kpi-fps">60</div></div>
                    <div class="kpi"><div class="kpi-lbl">SM 驻留率</div><div class="kpi-val" id="kpi-occ">67%</div></div>
                  </div>
                  <div class="bottleneck-badge" id="p-bottleneck">分析中...</div>
                  <div class="diag-text" id="p-pass-desc"></div>
                </div>

                <div class="card">
                  <div class="card-title"><span>整帧主瓶颈归因与调优建议</span></div>
                  <div class="diag-text" id="p-diag-detail"></div>
                  <div class="diag-tip" id="p-diag-tip"></div>
                </div>
              </div>

              <!-- SHARED: WARP STALL & SELECTED HARDWARE MODULE -->
              <div class="card">
                <div class="card-title"><span>Warp 执行与停顿分布 (Stall Breakdown)</span></div>
                <div class="stall-bar" id="p-stall-bar"></div>
                <div class="stall-legend" id="p-stall-leg"></div>
              </div>

              <div class="card">
                <div class="card-title"><span id="p-mod-title">选中模块: SM 阵列</span><span style="font-size:10px;">点击 Die 模块切换</span></div>
                <div id="p-mod-body" style="display:flex;flex-direction:column;gap:6px;"></div>
              </div>
            </div>

            <div class="side-body" id="panel-controls" style="display:none;">
              <div class="card">
                <div class="card-title"><span>渲染分辨率</span></div>
                <div class="seg-row">
                  <button class="seg-btn ${cfg.resolution === '1080p' ? 'active' : ''}" data-res="1080p">1080p</button>
                  <button class="seg-btn ${cfg.resolution === '1440p' ? 'active' : ''}" data-res="1440p">1440p</button>
                  <button class="seg-btn ${cfg.resolution === '4k' ? 'active' : ''}" data-res="4k">4K UHD</button>
                </div>
              </div>

              <div class="card">
                <div class="card-title"><span>场景几何与微三角形压测</span></div>
                <div class="slider-row">
                  <div class="slider-head"><span>场景三角形数</span><span id="v-tris">${cfg.trianglesM.toFixed(1)} M</span></div>
                  <input type="range" id="s-tris" min="0.5" max="28" step="0.5" value="${cfg.trianglesM}" />
                </div>
                <div class="slider-row">
                  <div class="slider-head"><span>平均三角形面积 (Quad 陷阱)</span><span id="v-area">${cfg.avgTriAreaPx.toFixed(1)} px²</span></div>
                  <input type="range" id="s-area" min="1.0" max="36" step="0.5" value="${cfg.avgTriAreaPx}" />
                </div>
                <div class="slider-row">
                  <div class="slider-head"><span>CPU DrawCalls 数量</span><span id="v-dc">${cfg.drawCalls}</span></div>
                  <input type="range" id="s-dc" min="100" max="8000" step="100" value="${cfg.drawCalls}" />
                </div>
                <div class="slider-row">
                  <div class="slider-head"><span>场景深度 Overdraw</span><span id="v-od">${cfg.overdraw.toFixed(1)}×</span></div>
                  <input type="range" id="s-od" min="1.0" max="6.0" step="0.2" value="${cfg.overdraw}" />
                </div>
              </div>

              <div class="card">
                <div class="card-title"><span>着色器复杂度与硬件特性开关</span></div>
                <div class="slider-row">
                  <div class="slider-head"><span>Shader 寄存器占用 (Occupancy 悬崖)</span><span id="v-regs">${cfg.shaderRegs} regs</span></div>
                  <input type="range" id="s-regs" min="32" max="192" step="8" value="${cfg.shaderRegs}" />
                </div>
                <div class="slider-row">
                  <div class="slider-head"><span>单像素纹理采样 (TMU 压力)</span><span id="v-tex">${cfg.texTaps} taps</span></div>
                  <input type="range" id="s-tex" min="2" max="24" step="1" value="${cfg.texTaps}" />
                </div>
                <div class="seg-2" style="margin-top:4px;">
                  <button class="seg-btn ${cfg.earlyZ ? 'active' : ''}" id="t-earlyz">Early-Z / Hi-Z</button>
                  <button class="seg-btn ${cfg.asyncCompute ? 'active' : ''}" id="t-async">Async Compute</button>
                  <button class="seg-btn ${cfg.dccCompression ? 'active' : ''}" id="t-dcc">DCC 显存压缩</button>
                  <button class="seg-btn ${cfg.strictBarriers ? 'active' : ''}" id="t-barrier">严格 Barrier 屏障</button>
                </div>
              </div>
            </div>
          </aside>
        </main>

        <footer class="timeline-bar">
          <div class="tl-head">
            <span id="tl-head-text">GRAPHICS PIPELINE · 点击下方任意阶段定格观察数据穿越芯片路径</span>
            <span>硬件规格: 24 SMs · 14.75 TFLOPS · 48 MB L2 · 768 GB/s GDDR6X</span>
          </div>
          <div class="tl-lanes" id="tl-lanes">
            <div class="tl-lane">
              <div class="tl-lane-label" id="tl-lbl-1">PIPELINE</div>
              <div class="tl-track" id="tl-track-1"></div>
            </div>
            <div class="tl-lane">
              <div class="tl-lane-label" id="tl-lbl-2">HW PATH</div>
              <div class="tl-track" id="tl-track-2"></div>
            </div>
          </div>
        </footer>
      </div>

      <div class="tech-backdrop" id="tech-backdrop" role="dialog" aria-modal="true" aria-label="技术背景介绍">
        <div class="tech-modal">
          <div class="tech-head">
            <div>
              <h2>SILICON · 现代桌面 GPU 微架构与双尺度图形流水线仿真</h2>
              <span>单 DrawCall 8 阶段数据流送 + 整帧多 Pass 异构并发物理模型</span>
            </div>
            <button class="tech-close" id="btn-tech-close">&times;</button>
          </div>
          <div class="tech-body">
            <div class="tech-block">
              <h3>一、微管线追踪：从顶点到像素如何在芯片内「回环」流送？</h3>
              <ul>
                <li><strong>为什么 VS 和 PS 都在同一块 SM 阵列里？</strong> 传统教科书把 <code>IA → VS → Raster → PS → ROP</code> 画成一条直线，但现代桌面 GPU 采用<strong>统一着色架构（Unified Shader Architecture）</strong>：顶点先经 <code>L2 → IA</code>（查 PTVC 缓存）送入 <code>SM 阵列</code> 执行 <code>VS Warp</code>，算出的 Clip-Space 顶点再<strong>回传</strong>给 <code>IA / Primitive (VPC)</code> 装配三角形、裁剪并做背面剔除；通过 <code>Raster + Hi-Z</code> 切成 <code>2×2 Pixel Quad</code> 并经 Early-Z 筛选后，才<strong>第二次重返同一批 SM</strong> 执行 <code>PS Warp</code>。</li>
                <li><strong>单批次追踪 vs 全流水线并发</strong>：在真实 GPU 中，不同批次的数据同时铺满所有硬件单元——例如 SM00..05 正在算第 N+1 批的 VS，SM06..23 正在算第 N 批的 PS，ROP 正在压缩写出第 N-1 批的像素，实现极高吞吐。</li>
                <li><strong>Mesh Shader 的架构革命</strong>：切换至 <code>Mesh Shader 管线</code> 后，传统固定功能 IA 顶点拉取被绕过，Command Processor 直接向 SM 派发 <code>Task/Mesh</code> 线程组，在片上 SharedMem 中完成 Meshlet 剔除与顶点变换。</li>
              </ul>
            </div>

            <div class="tech-block">
              <h3>二、整帧多 Pass 硬件物理模型与瓶颈涌现</h3>
              <ul>
                <li><strong>多资源吞吐竞争求解</strong>：实时计算 Command/Geometry 前端、SM ALU、96 TMUs/L1、96 ROPs、48MB L2 与 768 GB/s GDDR6X 六大子系统耗时，叠加 <strong>Occupancy 寄存器悬崖</strong>、<strong>2×2 Quad Overshading</strong>、<strong>Early-Z</strong>、<strong>DCC 无损压缩</strong> 与 <strong>Async Compute 双队列重叠</strong>。</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    `;

    this.dieCanvas = this.root.querySelector('#die-canvas')!;
    this.profPanel = this.root.querySelector('#panel-profiler')!;
    this.ctrlPanel = this.root.querySelector('#panel-controls')!;
    this.macroBar = this.root.querySelector('#macro-bar')!;
    this.microBar = this.root.querySelector('#micro-bar')!;
    this.macroProfSection = this.root.querySelector('#macro-prof-section')!;
    this.microProfSection = this.root.querySelector('#micro-prof-section')!;

    this.tlLaneLabel1 = this.root.querySelector('#tl-lbl-1')!;
    this.tlLaneLabel2 = this.root.querySelector('#tl-lbl-2')!;
    this.tlTrack1 = this.root.querySelector('#tl-track-1')!;
    this.tlTrack2 = this.root.querySelector('#tl-track-2')!;
    this.tlHeadText = this.root.querySelector('#tl-head-text')!;

    this.kpiFrameMs = this.root.querySelector('#kpi-ms')!;
    this.kpiFps = this.root.querySelector('#kpi-fps')!;
    this.kpiOcc = this.root.querySelector('#kpi-occ')!;
    this.bottleneckEl = this.root.querySelector('#p-bottleneck')!;
    this.diagDetailEl = this.root.querySelector('#p-diag-detail')!;
    this.diagTipEl = this.root.querySelector('#p-diag-tip')!;
    this.passTitleEl = this.root.querySelector('#p-pass-title')!;
    this.passDescEl = this.root.querySelector('#p-pass-desc')!;

    this.microStageBadge = this.root.querySelector('#m-stage-badge')!;
    this.microStageName = this.root.querySelector('#m-stage-name')!;
    this.microHwPill = this.root.querySelector('#m-hw-pill')!;
    this.microInEl = this.root.querySelector('#m-io-in')!;
    this.microOpEl = this.root.querySelector('#m-io-op')!;
    this.microOutEl = this.root.querySelector('#m-io-out')!;
    this.microNoteEl = this.root.querySelector('#m-note')!;
    this.microFunnelEl = this.root.querySelector('#m-funnel')!;
    this.microBottleneckEl = this.root.querySelector('#m-bottleneck')!;

    this.stallBarEl = this.root.querySelector('#p-stall-bar')!;
    this.stallLegEl = this.root.querySelector('#p-stall-leg')!;
    this.modTitleEl = this.root.querySelector('#p-mod-title')!;
    this.modBodyEl = this.root.querySelector('#p-mod-body')!;

    this.bindEvents(cfg);
  }

  private bindEvents(cfg: WorkloadConfig): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onViewModeChange(b.dataset.mode as SimViewMode));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-arch]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onMicroArchChange(b.dataset.arch as MicroPipelineArch));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onMicroStyleChange(b.dataset.style as MicroFlowStyle));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pipe]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onConfigChange({ pipelineId: b.dataset.pipe as PipelineId }));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        this.activeTab = b.dataset.tab as 'profiler' | 'controls';
        this.root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x === b));
        this.profPanel.style.display = this.activeTab === 'profiler' ? 'flex' : 'none';
        this.ctrlPanel.style.display = this.activeTab === 'controls' ? 'flex' : 'none';
      });
    });

    this.root.querySelector('#btn-play')!.addEventListener('click', () => this.cb.onTogglePause());
    const speeds = [1.0, 0.3, 0.08];
    let speedIdx = 0;
    const speedBtn = this.root.querySelector<HTMLButtonElement>('#btn-speed')!;
    speedBtn.addEventListener('click', () => {
      speedIdx = (speedIdx + 1) % speeds.length;
      const s = speeds[speedIdx];
      speedBtn.textContent = s === 1.0 ? '1.0×' : s === 0.3 ? '0.3× 慢放' : '0.08× 显微';
      speedBtn.classList.toggle('active', s < 1.0);
      this.cb.onSpeedChange(s);
    });
    this.root.querySelector('#btn-step')!.addEventListener('click', () => this.cb.onStep());
    this.root.querySelector('#btn-lock')!.addEventListener('click', () => this.cb.onToggleLock());

    // Tech modal
    const techBackdrop = this.root.querySelector('#tech-backdrop')!;
    const setTech = (open: boolean) => {
      techBackdrop.classList.toggle('open', open);
      this.root.querySelector('#btn-tech')!.classList.toggle('active', open);
    };
    this.root.querySelector('#btn-tech')!.addEventListener('click', () => setTech(!techBackdrop.classList.contains('open')));
    this.root.querySelector('#btn-tech-close')!.addEventListener('click', () => setTech(false));
    techBackdrop.addEventListener('click', (e) => {
      if (e.target === techBackdrop) setTech(false);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && techBackdrop.classList.contains('open')) setTech(false);
    });

    // Resolution & Toggles
    this.root.querySelectorAll<HTMLButtonElement>('[data-res]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onConfigChange({ resolution: b.dataset.res as ResolutionId }));
    });
    this.root.querySelector('#t-earlyz')!.addEventListener('click', () => this.cb.onConfigChange({ earlyZ: !cfg.earlyZ }));
    this.root.querySelector('#t-async')!.addEventListener('click', () => this.cb.onConfigChange({ asyncCompute: !cfg.asyncCompute }));
    this.root.querySelector('#t-dcc')!.addEventListener('click', () => this.cb.onConfigChange({ dccCompression: !cfg.dccCompression }));
    this.root.querySelector('#t-barrier')!.addEventListener('click', () => this.cb.onConfigChange({ strictBarriers: !cfg.strictBarriers }));

    // Sliders
    this.bindSlider('#s-tris', '#v-tris', (v) => {
      this.cb.onConfigChange({ trianglesM: v });
      return `${v.toFixed(1)} M`;
    });
    this.bindSlider('#s-area', '#v-area', (v) => {
      this.cb.onConfigChange({ avgTriAreaPx: v });
      return `${v.toFixed(1)} px²`;
    });
    this.bindSlider('#s-dc', '#v-dc', (v) => {
      this.cb.onConfigChange({ drawCalls: Math.round(v) });
      return `${Math.round(v)}`;
    });
    this.bindSlider('#s-od', '#v-od', (v) => {
      this.cb.onConfigChange({ overdraw: v });
      return `${v.toFixed(1)}×`;
    });
    this.bindSlider('#s-regs', '#v-regs', (v) => {
      this.cb.onConfigChange({ shaderRegs: Math.round(v) });
      return `${Math.round(v)} regs`;
    });
    this.bindSlider('#s-tex', '#v-tex', (v) => {
      this.cb.onConfigChange({ texTaps: Math.round(v) });
      return `${Math.round(v)} taps`;
    });
  }

  private bindSlider(sel: string, valSel: string, onChange: (v: number) => string): void {
    const inp = this.root.querySelector<HTMLInputElement>(sel);
    const val = this.root.querySelector<HTMLElement>(valSel);
    if (!inp || !val) return;
    inp.addEventListener('input', () => {
      val.textContent = onChange(parseFloat(inp.value));
    });
  }

  setSelectedModule(id: HardwareModuleId): void {
    this.selectedModule = id;
  }

  syncControls(
    cfg: WorkloadConfig,
    viewMode: SimViewMode,
    microArch: MicroPipelineArch,
    microStyle: MicroFlowStyle,
    paused: boolean,
    lockItem: boolean
  ): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === viewMode);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-arch]').forEach((b) => {
      b.classList.toggle('active', b.dataset.arch === microArch);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((b) => {
      b.classList.toggle('active', b.dataset.style === microStyle);
    });

    this.microBar.style.display = viewMode === 'micro' ? 'flex' : 'none';
    this.macroBar.style.display = viewMode === 'macro' ? 'flex' : 'none';
    this.microProfSection.style.display = viewMode === 'micro' ? 'flex' : 'none';
    this.macroProfSection.style.display = viewMode === 'macro' ? 'flex' : 'none';

    this.root.querySelectorAll<HTMLButtonElement>('[data-pipe]').forEach((b) => {
      b.classList.toggle('active', b.dataset.pipe === cfg.pipelineId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-res]').forEach((b) => {
      b.classList.toggle('active', b.dataset.res === cfg.resolution);
    });
    this.root.querySelector('#t-earlyz')?.classList.toggle('active', cfg.earlyZ);
    this.root.querySelector('#t-async')?.classList.toggle('active', cfg.asyncCompute);
    this.root.querySelector('#t-dcc')?.classList.toggle('active', cfg.dccCompression);
    this.root.querySelector('#t-barrier')?.classList.toggle('active', cfg.strictBarriers);

    const playBtn = this.root.querySelector<HTMLButtonElement>('#btn-play')!;
    playBtn.textContent = paused ? '继续' : '暂停';
    playBtn.classList.toggle('active', !paused);

    this.root.querySelector('#btn-lock')?.classList.toggle('active', lockItem);
  }

  rebuildMicroTimeline(micro: MicroPipelineResult): void {
    this.tlLaneLabel1.textContent = 'PIPELINE';
    this.tlLaneLabel2.textContent = 'HW PATH';
    this.tlTrack1.innerHTML = '';
    this.tlTrack2.innerHTML = '';

    const total = micro.totalCycleUnits;
    const hwChips = micro.arch === 'mesh-shader' ? MICRO_MESH_HW_SHORT : MICRO_HW_SHORT;

    micro.stages.forEach((st, i) => {
      const leftPct = (micro.stageStarts[i] / total) * 100;
      const widthPct = Math.min(100 - leftPct, ((micro.stageEnds[i] - micro.stageStarts[i]) / total) * 100);

      const el = document.createElement('div');
      el.className = 'tl-pass';
      el.dataset.stageId = st.id;
      el.style.left = `${leftPct + 0.15}%`;
      el.style.width = `${Math.max(2, widthPct - 0.3)}%`;
      el.style.background = `${st.color}66`;
      el.style.borderColor = `${st.color}aa`;
      el.title = `${st.shortName} · ${st.name}`;
      el.innerHTML = `<span>${st.shortName}</span>`;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onSeekTime(micro.stageStarts[i] + (micro.stageEnds[i] - micro.stageStarts[i]) * 0.28);
      });
      this.tlTrack1.appendChild(el);

      const hw = document.createElement('div');
      hw.className = 'tl-hw-chip';
      hw.dataset.stageId = st.id;
      hw.style.left = `${leftPct + 0.15}%`;
      hw.style.width = `${Math.max(2, widthPct - 0.3)}%`;
      hw.textContent = hwChips[i];
      hw.title = st.hardwareUnit;
      hw.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onSeekTime(micro.stageStarts[i] + (micro.stageEnds[i] - micro.stageStarts[i]) * 0.28);
      });
      this.tlTrack2.appendChild(hw);
    });

    this.attachPlayheads();
  }

  rebuildMacroTimeline(frame: FrameSimResult): void {
    this.tlLaneLabel1.textContent = 'GRAPHICS Q';
    this.tlLaneLabel2.textContent = 'ASYNC COMP';
    this.tlTrack1.innerHTML = '';
    this.tlTrack2.innerHTML = '';

    const total = frame.totalFrameMs;
    for (const p of frame.passes) {
      const track = p.runningAsync ? this.tlTrack2 : this.tlTrack1;
      const leftPct = (p.startMs / total) * 100;
      const rawWidthPct = (p.durationMs / total) * 100;
      const widthPct = Math.min(100 - leftPct, Math.max(2.5, rawWidthPct));

      const el = document.createElement('div');
      el.className = 'tl-pass';
      el.dataset.passId = p.spec.id;
      el.style.left = `${leftPct}%`;
      el.style.width = `${widthPct}%`;
      el.style.background = PASS_COLORS[p.spec.primaryStage] ?? PASS_COLORS.CS;
      el.title = `${p.spec.name} (${p.durationMs.toFixed(2)} ms · ${p.bottleneck})`;
      el.innerHTML =
        widthPct >= 10
          ? `<span>${p.spec.shortName}</span><span>${p.durationMs.toFixed(2)}ms</span>`
          : `<span>${p.spec.shortName}</span>`;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onSeekTime(p.startMs + p.durationMs * 0.35);
      });
      track.appendChild(el);

      if (p.bubbleMs > 0.02) {
        const bub = document.createElement('div');
        bub.className = 'tl-bubble';
        bub.style.left = `${(p.endMs / total) * 100}%`;
        bub.style.width = `${Math.max(0.6, (p.bubbleMs / total) * 100)}%`;
        bub.title = `Sync Barrier Drain Bubble (${p.bubbleMs.toFixed(2)} ms)`;
        track.appendChild(bub);
      }
    }

    this.attachPlayheads();
  }

  private attachPlayheads(): void {
    this.tlPlayhead1 = document.createElement('div');
    this.tlPlayhead1.className = 'tl-playhead';
    this.tlTrack1.appendChild(this.tlPlayhead1);

    this.tlPlayhead2 = document.createElement('div');
    this.tlPlayhead2.className = 'tl-playhead';
    this.tlTrack2.appendChild(this.tlPlayhead2);
  }

  updateMicroMetrics(micro: MicroPipelineResult, state: InstantGpuState): void {
    const m = state.micro!;
    const st = micro.stages[m.activeStageIndex];
    const f = micro.funnel;

    const pct = `${Math.min(100, (state.timeMs / micro.totalCycleUnits) * 100)}%`;
    if (this.tlPlayhead1) this.tlPlayhead1.style.left = pct;
    if (this.tlPlayhead2) this.tlPlayhead2.style.left = pct;

    this.root.querySelectorAll<HTMLElement>('[data-stage-id]').forEach((el) => {
      const isAct = m.style === 'pipelined' ? true : el.dataset.stageId === st.id;
      el.classList.toggle('active-pass', isAct);
    });

    this.tlHeadText.textContent =
      m.style === 'pipelined'
        ? `全流水线稳态并发 (Pipelined) · 多批三角形同时流经 IA → SM(VS) → VPC → Raster → SM(PS) → TMU → ROP`
        : `[${st.shortName}] ${st.name} · 点击下方任意阶段可随时跳转或按「单步步进」逐级剖析`;

    this.microStageName.textContent = m.style === 'pipelined' ? `全流水线并发 · 焦点: ${st.shortName}` : `${st.shortName} · ${st.name}`;
    this.microStageBadge.textContent = `${m.activeStageIndex + 1} / 8`;
    this.microHwPill.textContent = `硬件路径: ${st.hardwareUnit}`;
    this.microInEl.textContent = st.inputData;
    this.microOpEl.textContent = st.operation;
    this.microOutEl.textContent = st.outputData;
    this.microNoteEl.textContent = st.engineeringNote;

    this.microFunnelEl.innerHTML = `
      <div class="funnel-row"><span>1. 索引 → 唯一顶点 (PTVC 命中)</span><strong>${(f.uniqueVertices / 1e6).toFixed(2)}M (${Math.round(f.ptvcHitRate * 100)}%)</strong></div>
      <div class="funnel-row"><span>2. 装配 → 存活三角形 (背面剔除)</span><strong>${(f.survivingTris / 1e6).toFixed(2)}M (-${Math.round(f.backfaceCullRate * 100)}%)</strong></div>
      <div class="funnel-row"><span>3. 光栅 2×2 Quad 效率 / Early-Z</span><strong>${Math.round(f.quadEfficiency * 100)}% · 剔除 ${Math.round(f.earlyZKillRate * 100)}%</strong></div>
      <div class="funnel-row"><span>4. 存活 PS Warps / TMU 采样</span><strong>${(f.psWarps / 1e3).toFixed(0)}K W · ${(f.texRequests / 1e6).toFixed(1)}M Taps</strong></div>
      <div class="funnel-row"><span>5. ROP 写入 / VRAM (DCC 压缩)</span><strong>${f.vramWriteMB.toFixed(1)} MB (-${f.dccSavedPct}%)</strong></div>
    `;

    const bnStage = micro.stages.find((s) => s.id === micro.bottleneckStage);
    this.microBottleneckEl.textContent = `${bnStage?.shortName ?? ''}: ${micro.bottleneckReason}`;
    this.microBottleneckEl.classList.toggle('healthy', micro.bottleneckStage === 'ps' && state.occupancy >= 0.45);

    this.updateSharedMetrics(state, null, f.vramWriteMB);
  }

  updateMacroMetrics(frame: FrameSimResult, state: InstantGpuState): void {
    const pct = `${Math.min(100, (state.timeMs / frame.totalFrameMs) * 100)}%`;
    if (this.tlPlayhead1) this.tlPlayhead1.style.left = pct;
    if (this.tlPlayhead2) this.tlPlayhead2.style.left = pct;

    const activeIds = new Set(state.activePasses.map((p) => p.spec.id));
    this.root.querySelectorAll<HTMLElement>('.tl-pass').forEach((el) => {
      el.classList.toggle('active-pass', activeIds.has(el.dataset.passId || ''));
    });

    const p0 = state.activePasses[0];
    this.tlHeadText.textContent = state.inBarrierBubble
      ? `T = ${state.timeMs.toFixed(2)} / ${frame.totalFrameMs.toFixed(2)} ms · [SYNC BARRIER DRAIN BUBBLE]`
      : `T = ${state.timeMs.toFixed(2)} / ${frame.totalFrameMs.toFixed(2)} ms · 正在执行: ${state.activePasses.map((p) => p.spec.name).join('  +  ')}`;

    this.kpiFrameMs.textContent = `${frame.totalFrameMs.toFixed(2)} ms`;
    this.kpiFps.textContent = `${Math.round(frame.estimatedFps)}`;
    this.kpiOcc.textContent = `${Math.round(state.occupancy * 100)}%`;

    this.passTitleEl.textContent = p0 ? p0.spec.shortName : 'Sync Bubble';
    this.passDescEl.textContent = p0
      ? p0.spec.description
      : '渲染 Pass 之间触发显式同步屏障（Barrier），SM 阵列等待前序写入彻底刷新至 L2/VRAM，产生管线空泡。';

    this.bottleneckEl.textContent = `当前 Pass 瓶颈: ${state.bottleneck}`;
    this.bottleneckEl.classList.toggle('healthy', state.bottleneck === 'SM 算力 / ALU 瓶颈');

    this.diagDetailEl.textContent = `${frame.diagnosticTitle}：${frame.diagnosticDetail}`;
    this.diagTipEl.textContent = frame.optimizationTip;

    this.updateSharedMetrics(state, frame, frame.totalVramMB);
  }

  private updateSharedMetrics(state: InstantGpuState, frame: FrameSimResult | null, vramMB: number): void {
    // Stall stacked bar
    const a = Math.round(state.stallAlu * 100);
    const t = Math.round(state.stallTex * 100);
    const v = Math.round(state.stallVram * 100);
    const s = Math.round(state.stallSync * 100);
    const f = Math.max(0, 100 - a - t - v - s);
    this.stallBarEl.innerHTML = `
      <div style="width:${a}%;background:#34d399" title="ALU Busy ${a}%"></div>
      <div style="width:${t}%;background:#fbbf24" title="TEX/L1 Stall ${t}%"></div>
      <div style="width:${v}%;background:#fb7185" title="VRAM Stall ${v}%"></div>
      <div style="width:${s}%;background:#64748b" title="Sync Bubble ${s}%"></div>
      <div style="width:${f}%;background:#818cf8" title="Frontend ${f}%"></div>
    `;
    this.stallLegEl.innerHTML = `
      <span><b style="color:#34d399">●</b> ALU 执行: ${a}%</span>
      <span><b style="color:#fbbf24">●</b> TEX/L1: ${t}%</span>
      <span><b style="color:#fb7185">●</b> VRAM 停顿: ${v}%</span>
      <span><b style="color:#818cf8">●</b> Sync/前端: ${s + f}%</span>
    `;

    // Selected Hardware Module Deep-Dive
    const mod = MODULE_INFO[this.selectedModule];
    const p0 = state.activePasses[0];
    this.modTitleEl.textContent = mod.name;
    const rows: Array<[string, string]> = [];
    if (this.selectedModule === 'sm') {
      rows.push(['活跃 Warp / SM', `${state.activeWarpsPerSm} / 48 (${Math.round(state.occupancy * 100)}%)`]);
      rows.push(['ALU 利用率', `${Math.round(state.loadSmAlu * 100)}%`]);
      rows.push(['当前 SM 任务', state.smStages.includes('VS') && state.smStages.includes('PS') ? 'VS + PS 混合并发' : state.smStages.find((x) => x !== 'IDLE') ?? 'IDLE']);
    } else if (this.selectedModule === 'vram') {
      rows.push(['瞬时显存带宽', `${Math.round(state.vramBandwidthGBs)} / 768 GB/s`]);
      rows.push(['帧缓冲 / 显存流量', `${vramMB.toFixed(1)} MB`]);
      rows.push(['显存控制器负载', `${Math.round(state.loadVram * 100)}%`]);
    } else if (this.selectedModule === 'l2') {
      rows.push(['L2 缓存命中率', `${Math.round(state.l2HitRate * 100)}%`]);
      rows.push(['L2 互联带宽', `${Math.round(state.l2BandwidthGBs)} / 2400 GB/s`]);
      rows.push(['L2 负载率', `${Math.round(state.loadL2 * 100)}%`]);
    } else if (this.selectedModule === 'raster') {
      rows.push(['2×2 Quad 效率', `${Math.round(state.quadEfficiency * 100)}%`]);
      rows.push(['Early-Z 剔除率', `${Math.round(state.earlyZKillRate * 100)}%`]);
      rows.push(['光栅单元负载', `${Math.round(state.loadRaster * 100)}%`]);
    } else if (this.selectedModule === 'l1tex') {
      rows.push(['L1 / TEX 命中率', `${Math.round(state.l1HitRate * 100)}%`]);
      rows.push(['TMU 纹理单元负载', `${Math.round(state.loadTex * 100)}%`]);
    } else if (this.selectedModule === 'rop') {
      rows.push(['ROP 填充率负载', `${Math.round(state.loadRop * 100)}%`]);
      rows.push(['渲染目标 / 压缩', p0 ? `${p0.spec.rtCount} RT(s)` : `DCC 节省 ${state.micro?.funnel.dccSavedPct ?? 0}%`]);
    } else if (this.selectedModule === 'geom') {
      rows.push(['几何前端负载', `${Math.round(state.loadGeom * 100)}%`]);
      if (state.micro) {
        rows.push(['PTVC 顶点复用命中', `${Math.round(state.micro.funnel.ptvcHitRate * 100)}%`]);
        rows.push(['背面剔除率', `${Math.round(state.micro.funnel.backfaceCullRate * 100)}%`]);
      }
    } else {
      rows.push(['单元瞬时负载', `${Math.round((this.selectedModule === 'host' ? state.loadHost : state.loadCmd) * 100)}%`]);
      rows.push(['调度模式', frame ? (state.activePasses.length > 1 ? 'Graphics + Async 并行' : '单队列执行') : state.micro?.style === 'pipelined' ? '多批次全流水并发' : '单批次逐级追踪']);
    }

    this.modBodyEl.innerHTML = `
      <div class="diag-text" style="font-size:11.5px;color:var(--muted);">${mod.role}</div>
      ${rows.map(([k, v]) => `<div class="kv-row"><span>${k}</span><strong>${v}</strong></div>`).join('')}
    `;
  }
}
