import { FABRIC_PRESETS } from './presets.js';
import type { ColliderMode, PinMode, SimulationConfig, TelemetryData, ToolMode } from './types.js';

export interface UICallbacks {
  onConfigChange: (partial: Partial<SimulationConfig>) => void;
  onResetCloth: () => void;
  onCameraPreset: (preset: 'front' | 'side' | 'top') => void;
  onToggleFullscreen: () => void;
}

const TOOL_ITEMS: Array<{ id: ToolMode; label: string; key: string; icon: string }> = [
  {
    id: 'grab',
    label: '捏拉撕扯',
    key: '1',
    icon: '<path d="M18 11V6a2 2 0 0 0-4 0v4"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M6 14v-1a2 2 0 0 0-4 0v3a6 6 0 0 0 6 6h4a6 6 0 0 0 6-6v-5a2 2 0 0 0-4 0"/>',
  },
  {
    id: 'cut',
    label: '利刃裁切',
    key: '2',
    icon: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>',
  },
  {
    id: 'wind',
    label: '旋风吹拂',
    key: '3',
    icon: '<path d="M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2"/><path d="M9.6 4.6A2 2 0 1 1 11 8H2"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2"/>',
  },
  {
    id: 'wet',
    label: '喷水沾湿',
    key: '4',
    icon: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
  },
  {
    id: 'burn',
    label: '灼烧碳化',
    key: '5',
    icon: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  },
];

export class StudioUI {
  private root: HTMLElement;
  private config: SimulationConfig;
  private cb: UICallbacks;
  private drawerOpen = false;

  private fpsEl!: HTMLElement;
  private tornEl!: HTMLElement;
  private strainEl!: HTMLElement;
  private hintEl!: HTMLElement;

  constructor(root: HTMLElement, initialConfig: SimulationConfig, cb: UICallbacks) {
    this.root = root;
    this.config = { ...initialConfig };
    this.cb = cb;
    this.renderDOM();
  }

  private renderDOM(): void {
    const presetButtons = FABRIC_PRESETS.map(
      (p) => `
      <button class="preset-btn ${p.id === this.config.presetId ? 'active' : ''}" data-preset="${p.id}" title="${p.subtitle}">
        <span class="swatch" style="background:${p.swatch}"></span>
        <span class="preset-meta">
          <span class="preset-name">${p.name}</span>
        </span>
      </button>`
    ).join('');

    const toolButtons = TOOL_ITEMS.map(
      (t) => `
      <button class="tool-btn ${t.id === this.config.tool ? 'active' : ''}" data-tool="${t.id}" title="${t.label} (${t.key})">
        <svg viewBox="0 0 24 24">${t.icon}</svg>
        <span>${t.label}</span>
      </button>`
    ).join('');

    this.root.innerHTML = `
      <div class="topbar">
        <div class="brand-block">
          <div class="brand-row">
            <span class="brand-title">ATELIER</span>
            <span class="brand-sub">WebGPU 织物物理实验室</span>
          </div>
          <div class="telemetry-pill">
            <span class="telemetry-dot"></span>
            <span>XPBD 128×128</span>
            <span>·</span>
            <span><strong id="tel-fps">60</strong> FPS</span>
            <span>·</span>
            <span>撕裂 <strong id="tel-torn">0</strong></span>
            <span>·</span>
            <span>张力 <strong id="tel-strain">0%</strong></span>
          </div>
        </div>

        <div class="top-actions">
          <button class="pill-btn warm ${this.config.sideLight ? 'active' : ''}" id="btn-sidelight">侧光</button>
          <button class="pill-btn ${this.config.stressView ? 'active' : ''}" id="btn-stress">应力透视</button>
          <button class="pill-btn ${this.config.audioEnabled ? 'active' : ''}" id="btn-audio">织物声效</button>
          <button class="pill-btn" id="btn-reset">复原织物 (R)</button>
          <button class="pill-btn" id="btn-drawer">参数实验室</button>
          <button class="pill-btn" id="btn-tech">技术原理</button>
          <button class="pill-btn" id="btn-immersive">沉浸</button>
          <button class="pill-btn" id="btn-fullscreen">全屏</button>
        </div>
      </div>

      <div class="tech-backdrop" id="tech-backdrop" role="dialog" aria-modal="true" aria-label="技术背景介绍">
        <div class="tech-modal">
          <div class="tech-head">
            <div>
              <h2>ATELIER · 图形学理论与 WebGPU 工程背景</h2>
              <span>GPU 高密度 XPBD 布料解算 · 真拓扑断裂 · 应力驱动微纤维光学</span>
            </div>
            <button class="tech-close" id="btn-tech-close" aria-label="关闭">&times;</button>
          </div>
          <div class="tech-body">
            <div class="tech-block">
              <h3>一、图形学与物理仿真理论</h3>
              <ul>
                <li><strong>XPBD（扩展基于位置的动力学）与高频子步</strong>：传统弹簧-质点显式积分在大刚度下易爆炸，经典 PBD 则存在刚度随迭代次数和时间步漂移的问题。XPBD 引入物理顺应度 <code>α̃ = α / Δt²</code>，并遵循 Macklin 等人 <em>Small Steps in Physics Simulation (2019)</em> 的结论：将每帧拆分为 <code>14</code> 个高频 Substep，每个子步做一次高精度约束投影，使 128×128 高密度织物既能呈现丝绸般细密褶皱，又绝不会像橡皮筋一样下垂发软。</li>
                <li><strong>微纤维织物光学（Charlie Sheen BRDF & 应力耦合）</strong>：采用 Estevez & Kulla (2017) 为影视级织物提出的 <code>Charlie</code> 掠射微绒法线分布与 <code>Ashikhmin</code> 可见项，叠加沿经纬纱线切线拉伸的各向异性高光与 <code>fwidth()</code> 屏幕导数抗锯齿程序化织纹。物理层算出的实时拉伸应变（Strain）直接输入片元着色器，驱动丝纱微孔拉大、透光变薄与背光次表面透射；沾湿区域则模拟纤维内全反射，同时产生物理增重、阻尼增大与光学变暗。</li>
              </ul>
            </div>

            <div class="tech-block">
              <h3>二、WebGPU Compute 工程架构</h3>
              <ul>
                <li><strong>12-Pass 图着色并行 Gauss-Seidel（Graph Coloring）</strong>：GPU 上若用纯 Jacobi 平均更新约束，收敛速度极慢。本引擎将 <code>~97,000</code> 条水平/垂直结构边、双对角剪切边与跨距弯曲边严格拆分为 12 个无共享顶点冲突的颜色批次，借助动态 Uniform 偏移（256B 对齐）在单条 Compute Pipeline 上零原子锁完成真 Gauss-Seidel 并行求解。</li>
                <li><strong>真拓扑撕裂与断丝渲染</strong>：所有边状态存储在 <code>edgeIntact</code> Storage Buffer 中。当拉力超过各向异性屈服阈值、利刃扫描线段相交或余烬碳化满值时，Compute Shader 直接断开结构边并级联切断关联剪切/弯曲约束；顶点着色器按需跳过断裂三角形（零 CPU 索引重建），法线仅由完整邻边重算以消除跨缝黑边，另有独立 <code>line-list</code> Pass 绘制正在拉断的弹性微丝。</li>
                <li><strong>零回读拾取与 SDF 碰撞一致性</strong>：通过 GPU <code>atomicMin</code> 射线深度拾取锁定捏拉中心，背景 Pass 直接光步进与物理完全同源的解析 SDF 并写入精确 <code>@builtin(frag_depth)</code>，确保雕塑包覆零穿模；异步遥测回读实时驱动 Web Audio 合成绷紧与撕裂声效。</li>
              </ul>
              <div class="tech-pipeline">
                <span class="tech-stage">Predict & SDF 碰撞</span><span class="tech-arrow">→</span>
                <span class="tech-stage">12-Pass 图着色 XPBD ×14</span><span class="tech-arrow">→</span>
                <span class="tech-stage">断边法线/应变/蔓延</span><span class="tech-arrow">→</span>
                <span class="tech-stage">4×MSAA 微纤维着色 + 断丝</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="hint-bar" id="hint-bar">
        左键拖拽布料交互 · 右键或拖拽空白处旋转视角 · 滚轮缩放 · Shift+左键可钉住布料
      </div>

      <aside class="drawer hidden" id="physics-drawer">
        <div class="drawer-section">
          <div class="section-label">悬垂固定方式</div>
          <div class="seg-grid">
            <button class="seg-btn ${this.config.pinMode === 'top-edge' ? 'active' : ''}" data-pin="top-edge">上缘垂挂</button>
            <button class="seg-btn ${this.config.pinMode === 'two-corners' ? 'active' : ''}" data-pin="two-corners">双角悬吊</button>
            <button class="seg-btn ${this.config.pinMode === 'four-corners' ? 'active' : ''}" data-pin="four-corners">四角绷紧</button>
            <button class="seg-btn ${this.config.pinMode === 'drape-center' ? 'active' : ''}" data-pin="drape-center">披覆雕塑</button>
          </div>
        </div>

        <div class="drawer-section">
          <div class="section-label">3D SDF 碰撞体</div>
          <div class="seg-grid">
            <button class="seg-btn ${this.config.collider === 'none' ? 'active' : ''}" data-collider="none">无碰撞体</button>
            <button class="seg-btn ${this.config.collider === 'sphere' ? 'active' : ''}" data-collider="sphere">黑曜石球</button>
            <button class="seg-btn ${this.config.collider === 'torus' ? 'active' : ''}" data-collider="torus">悬空圆环</button>
            <button class="seg-btn ${this.config.collider === 'pedestal' ? 'active' : ''}" data-collider="pedestal">极简人台</button>
          </div>
        </div>

        <div class="drawer-section">
          <div class="section-label">镜头预设</div>
          <div class="seg-grid" style="grid-template-columns: repeat(3, 1fr);">
            <button class="seg-btn" data-cam="front">正面</button>
            <button class="seg-btn" data-cam="side">侧光角</button>
            <button class="seg-btn" data-cam="top">俯视</button>
          </div>
        </div>

        <div class="drawer-section">
          <div class="section-label">XPBD 物理与工具参数</div>

          <div class="slider-row">
            <div class="slider-head"><span>笔刷范围</span><span id="val-brush">${this.config.brushRadius.toFixed(2)}</span></div>
            <input type="range" id="sl-brush" min="0.10" max="0.55" step="0.01" value="${this.config.brushRadius}" />
          </div>

          <div class="slider-row">
            <div class="slider-head"><span>纤维韧性 (撕裂阈值)</span><span id="val-tear">${Math.round(this.config.tearMultiplier * 100)}%</span></div>
            <input type="range" id="sl-tear" min="0.35" max="2.4" step="0.05" value="${this.config.tearMultiplier}" />
          </div>

          <div class="slider-row">
            <div class="slider-head"><span>织物刚度</span><span id="val-stiff">${Math.round(this.config.stiffnessMultiplier * 100)}%</span></div>
            <input type="range" id="sl-stiff" min="0.25" max="2.5" step="0.05" value="${this.config.stiffnessMultiplier}" />
          </div>

          <div class="slider-row">
            <div class="slider-head"><span>环境风力</span><span id="val-wind">${this.config.windStrength.toFixed(1)}</span></div>
            <input type="range" id="sl-wind" min="0" max="7.5" step="0.1" value="${this.config.windStrength}" />
          </div>

          <div class="slider-row">
            <div class="slider-head"><span>XPBD 子步数</span><span id="val-substeps">${this.config.substeps}</span></div>
            <input type="range" id="sl-substeps" min="6" max="18" step="1" value="${this.config.substeps}" />
          </div>

          <div class="seg-grid" style="margin-top:4px;">
            <button class="seg-btn ${this.config.windPaused ? 'active' : ''}" id="btn-pausewind">暂停微风</button>
            <button class="seg-btn ${this.config.showMicroThreads ? 'active' : ''}" id="btn-threads">裂口断丝</button>
          </div>
        </div>
      </aside>

      <div class="bottom-dock">
        <div class="dock-card preset-strip">${presetButtons}</div>
        <div class="dock-card tool-strip">${toolButtons}</div>
      </div>

      <button class="pill-btn exit-immersive-btn" id="btn-exit-immersive">退出沉浸</button>
    `;

    this.fpsEl = this.root.querySelector('#tel-fps')!;
    this.tornEl = this.root.querySelector('#tel-torn')!;
    this.strainEl = this.root.querySelector('#tel-strain')!;
    this.hintEl = this.root.querySelector('#hint-bar')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    // Presets
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.preset!;
        this.config.presetId = presetId;
        this.cb.onConfigChange({ presetId });
        this.syncActiveStates();
      });
    });

    // Tools
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tool = btn.dataset.tool as ToolMode;
        this.config.tool = tool;
        this.cb.onConfigChange({ tool });
        this.syncActiveStates();
      });
    });

    // Pin modes
    this.root.querySelectorAll<HTMLButtonElement>('[data-pin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pinMode = btn.dataset.pin as PinMode;
        this.config.pinMode = pinMode;
        // If user picks 'drape-center' and collider was 'none', auto-enable obsidian sphere!
        const extra: Partial<SimulationConfig> = { pinMode };
        if (pinMode === 'drape-center' && this.config.collider === 'none') {
          this.config.collider = 'sphere';
          extra.collider = 'sphere';
        }
        this.cb.onConfigChange(extra);
        this.cb.onResetCloth();
        this.syncActiveStates();
      });
    });

    // Colliders
    this.root.querySelectorAll<HTMLButtonElement>('[data-collider]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const collider = btn.dataset.collider as ColliderMode;
        this.config.collider = collider;
        this.cb.onConfigChange({ collider });
        this.syncActiveStates();
      });
    });

    // Camera presets
    this.root.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onCameraPreset(btn.dataset.cam as 'front' | 'side' | 'top');
      });
    });

    // Top bar toggles
    this.root.querySelector('#btn-sidelight')!.addEventListener('click', () => {
      this.config.sideLight = !this.config.sideLight;
      this.cb.onConfigChange({ sideLight: this.config.sideLight });
      this.syncActiveStates();
    });

    this.root.querySelector('#btn-stress')!.addEventListener('click', () => {
      this.config.stressView = !this.config.stressView;
      this.cb.onConfigChange({ stressView: this.config.stressView });
      this.syncActiveStates();
    });

    this.root.querySelector('#btn-audio')!.addEventListener('click', () => {
      this.config.audioEnabled = !this.config.audioEnabled;
      this.cb.onConfigChange({ audioEnabled: this.config.audioEnabled });
      this.syncActiveStates();
    });

    this.root.querySelector('#btn-reset')!.addEventListener('click', () => this.cb.onResetCloth());

    this.root.querySelector('#btn-drawer')!.addEventListener('click', () => {
      this.drawerOpen = !this.drawerOpen;
      this.root.querySelector('#physics-drawer')!.classList.toggle('hidden', !this.drawerOpen);
      this.root.querySelector('#btn-drawer')!.classList.toggle('active', this.drawerOpen);
    });

    const techBackdrop = this.root.querySelector('#tech-backdrop')!;
    const setTechOpen = (open: boolean) => {
      techBackdrop.classList.toggle('open', open);
      this.root.querySelector('#btn-tech')!.classList.toggle('active', open);
    };
    this.root.querySelector('#btn-tech')!.addEventListener('click', () => {
      setTechOpen(!techBackdrop.classList.contains('open'));
    });
    this.root.querySelector('#btn-tech-close')!.addEventListener('click', () => setTechOpen(false));
    techBackdrop.addEventListener('click', (e) => {
      if (e.target === techBackdrop) setTechOpen(false);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && techBackdrop.classList.contains('open')) setTechOpen(false);
    });

    const toggleImmersive = () => {
      this.config.immersive = !this.config.immersive;
      this.root.classList.toggle('immersive', this.config.immersive);
      this.cb.onConfigChange({ immersive: this.config.immersive });
    };
    this.root.querySelector('#btn-immersive')!.addEventListener('click', toggleImmersive);
    this.root.querySelector('#btn-exit-immersive')!.addEventListener('click', toggleImmersive);
    this.root.querySelector('#btn-fullscreen')!.addEventListener('click', () => this.cb.onToggleFullscreen());

    // Drawer toggles
    this.root.querySelector('#btn-pausewind')!.addEventListener('click', () => {
      this.config.windPaused = !this.config.windPaused;
      this.cb.onConfigChange({ windPaused: this.config.windPaused });
      this.syncActiveStates();
    });

    this.root.querySelector('#btn-threads')!.addEventListener('click', () => {
      this.config.showMicroThreads = !this.config.showMicroThreads;
      this.cb.onConfigChange({ showMicroThreads: this.config.showMicroThreads });
      this.syncActiveStates();
    });

    // Sliders
    this.bindSlider('#sl-brush', '#val-brush', (v) => {
      this.config.brushRadius = v;
      this.cb.onConfigChange({ brushRadius: v });
      return v.toFixed(2);
    });
    this.bindSlider('#sl-tear', '#val-tear', (v) => {
      this.config.tearMultiplier = v;
      this.cb.onConfigChange({ tearMultiplier: v });
      return `${Math.round(v * 100)}%`;
    });
    this.bindSlider('#sl-stiff', '#val-stiff', (v) => {
      this.config.stiffnessMultiplier = v;
      this.cb.onConfigChange({ stiffnessMultiplier: v });
      return `${Math.round(v * 100)}%`;
    });
    this.bindSlider('#sl-wind', '#val-wind', (v) => {
      this.config.windStrength = v;
      this.cb.onConfigChange({ windStrength: v });
      return v.toFixed(1);
    });
    this.bindSlider('#sl-substeps', '#val-substeps', (v) => {
      this.config.substeps = Math.round(v);
      this.cb.onConfigChange({ substeps: Math.round(v) });
      return `${Math.round(v)}`;
    });
  }

  private bindSlider(inputSel: string, valSel: string, onChange: (v: number) => string): void {
    const input = this.root.querySelector<HTMLInputElement>(inputSel)!;
    const valEl = this.root.querySelector<HTMLElement>(valSel)!;
    input.addEventListener('input', () => {
      valEl.textContent = onChange(parseFloat(input.value));
    });
  }

  syncExternalConfig(config: SimulationConfig): void {
    this.config = { ...config };
    this.syncActiveStates();
  }

  private syncActiveStates(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === this.config.presetId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === this.config.tool);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-pin]').forEach((b) => {
      b.classList.toggle('active', b.dataset.pin === this.config.pinMode);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-collider]').forEach((b) => {
      b.classList.toggle('active', b.dataset.collider === this.config.collider);
    });
    this.root.querySelector('#btn-sidelight')?.classList.toggle('active', this.config.sideLight);
    this.root.querySelector('#btn-stress')?.classList.toggle('active', this.config.stressView);
    this.root.querySelector('#btn-audio')?.classList.toggle('active', this.config.audioEnabled);
    this.root.querySelector('#btn-pausewind')?.classList.toggle('active', this.config.windPaused);
    this.root.querySelector('#btn-threads')?.classList.toggle('active', this.config.showMicroThreads);

    const hints: Record<ToolMode, string> = {
      grab: '捏拉撕扯：按住左键拉扯布料，超过韧性自动撕裂 · Shift+左键可钉住布料 · 右键旋转视角',
      cut: '利刃裁切：按住左键划过织物即可自由剖开 · 右键旋转视角 · 滚轮缩放',
      wind: '旋风吹拂：按住左键挥动制造局部湍流风洞 · 右键旋转视角',
      wet: '喷水沾湿：按住左键喷洒水雾，浸湿区自动变暗、增重、透光并贴合表面',
      burn: '灼烧碳化：按住左键点燃织物边缘，余烬会向上蔓延并烧穿孔洞（可切喷水灭火）',
    };
    this.hintEl.textContent = hints[this.config.tool];
  }

  updateTelemetry(t: TelemetryData): void {
    this.fpsEl.textContent = `${Math.round(t.fps)}`;
    this.tornEl.textContent = `${t.tornEdges}`;
    this.strainEl.textContent = `${Math.min(100, Math.round(t.peakStrain * 100))}%`;
  }
}

export function showFatalError(root: HTMLElement, title: string, detail: string): void {
  root.innerHTML = `
    <div class="fatal-card">
      <div class="fatal-box">
        <h2>${title}</h2>
        <p>${detail}</p>
        <p>请使用支持 <code>WebGPU</code> 的现代桌面或移动浏览器（Chrome / Edge / Safari 26+ / Firefox 141+）打开此页面。</p>
      </div>
    </div>
  `;
}
