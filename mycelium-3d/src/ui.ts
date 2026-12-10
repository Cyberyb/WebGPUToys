import { BIO_PALETTES, MYCELIUM_PRESETS } from './presets.js';
import type { HabitatMode, InteractTool, MyceliumSettings } from './types.js';

export interface MyceliumUICallbacks {
  onSelectPreset: (id: string) => void;
  onUpdateSettings: (partial: Partial<MyceliumSettings>) => void;
  onResetSimulation: () => void;
  onClearBeacons: () => void;
  onToggleFullscreen: () => void;
}

const TOOL_DEFS: Array<{ id: InteractTool; label: string; key: string; icon: string }> = [
  {
    id: 'orbit',
    label: '3D 环绕',
    key: '1',
    icon: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="9" ry="4"/><line x1="12" y1="3" x2="12" y2="21"/>',
  },
  {
    id: 'nutrient',
    label: '投放营养源',
    key: '2',
    icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3"/><path d="M12 19v3"/><path d="M2 12h3"/><path d="M19 12h3"/>',
  },
  {
    id: 'repel',
    label: '驱避切开',
    key: '3',
    icon: '<circle cx="12" cy="12" r="9"/><line x1="8" y1="8" x2="16" y2="16"/><line x1="16" y1="8" x2="8" y2="16"/>',
  },
  {
    id: 'burst',
    label: '孢子爆发',
    key: '4',
    icon: '<path d="M12 3v18"/><path d="m5.6 5.6 12.8 12.8"/><path d="M3 12h18"/><path d="m18.4 5.6-12.8 12.8"/>',
  },
];

export class MyceliumUI {
  private root: HTMLElement;
  private cb: MyceliumUICallbacks;
  private settings: MyceliumSettings;
  private drawerOpen = false;

  private fpsEl!: HTMLElement;
  private agentsEl!: HTMLElement;
  private hintEl!: HTMLElement;

  constructor(root: HTMLElement, settings: MyceliumSettings, cb: MyceliumUICallbacks) {
    this.root = root;
    this.settings = { ...settings };
    this.cb = cb;
    this.buildDOM();
  }

  private formatAgents(n: number): string {
    if (n >= 1000000) return `${(n / 1048576).toFixed(1)}M`;
    return `${Math.round(n / 1024)}K`;
  }

  private buildDOM(): void {
    const presetBtns = MYCELIUM_PRESETS.map(
      (p) =>
        `<button class="chip-btn ${p.id === this.settings.presetId ? 'active' : ''}" data-preset="${p.id}" title="${p.subtitle}">${p.name}</button>`
    ).join('');

    const palBtns = BIO_PALETTES.map(
      (p) => `
      <button class="pal-btn ${p.id === this.settings.paletteId ? 'active' : ''}" data-palette="${p.id}">
        <span class="swatch" style="background:${p.swatch}"></span>
        <span>${p.name}</span>
      </button>`
    ).join('');

    const toolBtns = TOOL_DEFS.map(
      (t) => `
      <button class="tool-btn ${t.id === this.settings.tool ? 'active' : ''}" data-tool="${t.id}" title="${t.label} (${t.key})">
        <svg viewBox="0 0 24 24">${t.icon}</svg>
        <span>${t.label}</span>
      </button>`
    ).join('');

    this.root.innerHTML = `
      <div class="topbar">
        <div class="brand-col">
          <div class="brand-row">
            <span class="brand-mark">MYCELIUM</span>
            <span class="brand-sub">百万粒子 3D 生物荧光黏菌神经网络</span>
          </div>
          <div class="telemetry-pill">
            <span class="bio-dot"></span>
            <span><strong id="tel-agents">${this.formatAgents(this.settings.agentCount)}</strong> 孢子</span>
            <span>·</span>
            <span>128³ 3D 体素</span>
            <span>·</span>
            <span><strong id="tel-fps">60</strong> FPS</span>
          </div>
        </div>

        <div class="top-actions">
          <div class="dock-card strip" style="padding:4px 6px;border-radius:999px;">${presetBtns}</div>
          <button class="pill-btn" id="btn-reset">重新孵化 (R)</button>
          <button class="pill-btn" id="btn-drawer">演化参数</button>
          <button class="pill-btn" id="btn-tech">技术原理</button>
          <button class="pill-btn" id="btn-immersive">沉浸</button>
          <button class="pill-btn" id="btn-fullscreen">全屏</button>
        </div>
      </div>

      <div class="tech-backdrop" id="tech-backdrop" role="dialog" aria-modal="true" aria-label="技术背景介绍">
        <div class="tech-modal">
          <div class="tech-head">
            <div>
              <h2>MYCELIUM · 图形学理论与 WebGPU 工程背景</h2>
              <span>百万级 3D Physarum 形态发生 · 128³ 3D 体素扩散 · 体积光线步进渲染</span>
            </div>
            <button class="tech-close" id="btn-tech-close" aria-label="关闭">&times;</button>
          </div>
          <div class="tech-body">
            <div class="tech-block">
              <h3>一、生物自组织与体渲染理论</h3>
              <ul>
                <li><strong>3D 多头绒泡菌（Physarum polycephalum）涌现模型</strong>：扩展自 Jeff Jones (2010) 的经典形态发生学仿真，本实验室将单物种 2D 演化升维至 <strong>三维空间 + 三物种协同/竞争矩阵</strong>。每个孢子在随机滚转的正交局部坐标系下发射 <code>5</code> 根三维圆锥触须，根据自身通道吸引与异种通道排斥/共生权重自主转向，无需任何中心控制即可涌现出酷似大脑神经突触、血管树与深海珊瑚的立体拓扑网络，被剪断后还会自动绕路重连自愈。</li>
                <li><strong>Beer-Lambert 体积光线步进与 3D 密度梯度打光</strong>：渲染端不把粒子画成扁平光点，而是直接对 <code>128³</code> 信息素体素场执行 128 步前向体积积分，结合 Interleaved Gradient Noise 步长抖动彻底消除切片条纹；在高密度主干上实时估算三维密度梯度 <code>∇ρ</code> 作为微表面法线，叠加方向光与菲涅尔边缘高光，并由外层解析 SDF 玻璃器皿形成博物馆标本质感。</li>
              </ul>
            </div>

            <div class="tech-block">
              <h3>二、WebGPU Compute 工程架构</h3>
              <ul>
                <li><strong>1,048,576 并发线程粒子步进与无竞争原子沉积</strong>：每帧在 GPU 上调度 <code>8,192</code> 个 Workgroup 并行推进 104 万个 3D 孢子；传感器直接调用 <code>rgba16float</code> 三维纹理的硬件三线性采样（<code>textureSampleLevel</code>），沉积阶段通过 <code>128³ × 3</code> 定点 <code>atomicAdd</code> 缓冲实现零写冲突聚合。</li>
                <li><strong>3D 7-Tap 拉普拉斯扩散与双缓冲 Ping-Pong</strong>：<code>32×32×32</code> 三维 Workgroup 对信息素体素执行 7 点三维扩散、指数衰减与沉积清零合一（单 Pass 零额外清空开销），在两张 <code>rgba16float</code> 3D Storage Texture 间交替翻转。</li>
                <li><strong>全解析 3D 腔体约束</strong>：玻璃球、神经环面、双脑半球（平滑并集 <code>smin</code>）与圆角立方体全部由解析 SDF 约束孢子在容器内壁滑行反射，并支持实时 3D 营养信标与驱避手术刀交互。</li>
              </ul>
              <div class="tech-pipeline">
                <span class="tech-stage">1M 3D 孢子 5-Cone 感知</span><span class="tech-arrow">→</span>
                <span class="tech-stage">128³ 原子沉积</span><span class="tech-arrow">→</span>
                <span class="tech-stage">3D 拉普拉斯扩散衰减</span><span class="tech-arrow">→</span>
                <span class="tech-stage">128-Step 体积光步进 + 梯度光</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <aside class="drawer hidden" id="mycelium-drawer">
        <div class="sec">
          <div class="sec-title">粒子集群规模</div>
          <div class="grid-3">
            <button class="seg-btn ${this.settings.agentCount === 262144 ? 'active' : ''}" data-count="262144">256K</button>
            <button class="seg-btn ${this.settings.agentCount === 524288 ? 'active' : ''}" data-count="524288">512K</button>
            <button class="seg-btn ${this.settings.agentCount === 1048576 ? 'active' : ''}" data-count="1048576">1.0M</button>
          </div>
        </div>

        <div class="sec">
          <div class="sec-title">3D 生长器皿容器 (SDF)</div>
          <div class="grid-2">
            <button class="seg-btn ${this.settings.habitat === 'sphere' ? 'active' : ''}" data-hab="sphere">悬浮玻璃球</button>
            <button class="seg-btn ${this.settings.habitat === 'torus' ? 'active' : ''}" data-hab="torus">神经环面</button>
            <button class="seg-btn ${this.settings.habitat === 'cortex' ? 'active' : ''}" data-hab="cortex">双脑半球</button>
            <button class="seg-btn ${this.settings.habitat === 'cube' ? 'active' : ''}" data-hab="cube">标本立方缸</button>
          </div>
        </div>

        <div class="sec">
          <div class="sec-title">Physarum 生物动力学</div>
          <div class="slider-row">
            <div class="slider-head"><span>触须感知角</span><span id="val-sa">${this.settings.sensorAngleDeg}°</span></div>
            <input type="range" id="sl-sa" min="15" max="68" step="1" value="${this.settings.sensorAngleDeg}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>触须探测距离</span><span id="val-sd">${this.settings.sensorDist.toFixed(1)}</span></div>
            <input type="range" id="sl-sd" min="2.0" max="14.0" step="0.2" value="${this.settings.sensorDist}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>三物种竞争 ↔ 共生</span><span id="val-inter">${this.settings.speciesInteraction.toFixed(2)}</span></div>
            <input type="range" id="sl-inter" min="-1.0" max="0.6" step="0.05" value="${this.settings.speciesInteraction}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>移动速度</span><span id="val-spd">${Math.round(this.settings.moveSpeed)}</span></div>
            <input type="range" id="sl-spd" min="8" max="38" step="1" value="${this.settings.moveSpeed}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>信息素留存率</span><span id="val-dec">${this.settings.decayRate.toFixed(3)}</span></div>
            <input type="range" id="sl-dec" min="0.88" max="0.99" step="0.002" value="${this.settings.decayRate}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>体渲染荧光密度</span><span id="val-den">${this.settings.densityGain.toFixed(2)}</span></div>
            <input type="range" id="sl-den" min="0.5" max="3.2" step="0.05" value="${this.settings.densityGain}" />
          </div>
        </div>

        <div class="sec">
          <div class="sec-title">观察控制</div>
          <div class="grid-2">
            <button class="seg-btn ${this.settings.autoRotate ? 'active' : ''}" id="btn-autorot">自动缓旋</button>
            <button class="seg-btn ${this.settings.showVessel ? 'active' : ''}" id="btn-vessel">玻璃器皿</button>
            <button class="seg-btn ${this.settings.paused ? 'active' : ''}" id="btn-pause">暂停演化</button>
            <button class="seg-btn" id="btn-clr-beacon">清除营养源</button>
          </div>
        </div>
      </aside>

      <div class="hint-pill" id="hint-pill">
        左键拖拽旋转 3D 标本 · 滚轮缩放 · 切换右下角工具可投放 3D 营养源、驱避切开菌丝或激发孢子爆发
      </div>

      <div class="bottom-dock">
        <div class="dock-card strip">${palBtns}</div>
        <div class="dock-card strip">${toolBtns}</div>
      </div>

      <button class="pill-btn exit-immersive" id="btn-exit-imm">退出沉浸</button>
    `;

    this.fpsEl = this.root.querySelector('#tel-fps')!;
    this.agentsEl = this.root.querySelector('#tel-agents')!;
    this.hintEl = this.root.querySelector('#hint-pill')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onSelectPreset(b.dataset.preset!));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-palette]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdateSettings({ paletteId: b.dataset.palette! }));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdateSettings({ tool: b.dataset.tool as InteractTool }));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-count]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdateSettings({ agentCount: Number(b.dataset.count) }));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-hab]').forEach((b) => {
      b.addEventListener('click', () => {
        this.cb.onUpdateSettings({ habitat: b.dataset.hab as HabitatMode });
        this.cb.onResetSimulation();
      });
    });

    this.root.querySelector('#btn-reset')!.addEventListener('click', () => this.cb.onResetSimulation());

    const drawerEl = this.root.querySelector('#mycelium-drawer')!;
    const drawerBtn = this.root.querySelector('#btn-drawer')!;
    drawerBtn.addEventListener('click', () => {
      this.drawerOpen = !this.drawerOpen;
      drawerEl.classList.toggle('hidden', !this.drawerOpen);
      drawerBtn.classList.toggle('active', this.drawerOpen);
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

    const toggleImm = () => {
      this.settings.immersive = !this.settings.immersive;
      this.root.classList.toggle('immersive', this.settings.immersive);
      this.cb.onUpdateSettings({ immersive: this.settings.immersive });
    };
    this.root.querySelector('#btn-immersive')!.addEventListener('click', toggleImm);
    this.root.querySelector('#btn-exit-imm')!.addEventListener('click', toggleImm);
    this.root.querySelector('#btn-fullscreen')!.addEventListener('click', () => this.cb.onToggleFullscreen());

    this.root.querySelector('#btn-autorot')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ autoRotate: !this.settings.autoRotate });
    });
    this.root.querySelector('#btn-vessel')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ showVessel: !this.settings.showVessel });
    });
    this.root.querySelector('#btn-pause')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ paused: !this.settings.paused });
    });
    this.root.querySelector('#btn-clr-beacon')!.addEventListener('click', () => this.cb.onClearBeacons());

    this.bindSlider('#sl-sa', '#val-sa', (v) => {
      this.cb.onUpdateSettings({ sensorAngleDeg: v });
      return `${Math.round(v)}°`;
    });
    this.bindSlider('#sl-sd', '#val-sd', (v) => {
      this.cb.onUpdateSettings({ sensorDist: v });
      return v.toFixed(1);
    });
    this.bindSlider('#sl-inter', '#val-inter', (v) => {
      this.cb.onUpdateSettings({ speciesInteraction: v });
      return v.toFixed(2);
    });
    this.bindSlider('#sl-spd', '#val-spd', (v) => {
      this.cb.onUpdateSettings({ moveSpeed: v });
      return `${Math.round(v)}`;
    });
    this.bindSlider('#sl-dec', '#val-dec', (v) => {
      this.cb.onUpdateSettings({ decayRate: v });
      return v.toFixed(3);
    });
    this.bindSlider('#sl-den', '#val-den', (v) => {
      this.cb.onUpdateSettings({ densityGain: v });
      return v.toFixed(2);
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

  sync(settings: MyceliumSettings): void {
    this.settings = { ...settings };
    this.agentsEl.textContent = this.formatAgents(settings.agentCount);

    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === settings.presetId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-palette]').forEach((b) => {
      b.classList.toggle('active', b.dataset.palette === settings.paletteId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === settings.tool);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-count]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.count) === settings.agentCount);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-hab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.hab === settings.habitat);
    });

    this.root.querySelector('#btn-autorot')?.classList.toggle('active', settings.autoRotate);
    this.root.querySelector('#btn-vessel')?.classList.toggle('active', settings.showVessel);
    this.root.querySelector('#btn-pause')?.classList.toggle('active', settings.paused);

    const setS = (id: string, vId: string, val: number, text: string) => {
      const inp = this.root.querySelector<HTMLInputElement>(id);
      const lbl = this.root.querySelector<HTMLElement>(vId);
      if (inp) inp.value = String(val);
      if (lbl) lbl.textContent = text;
    };
    setS('#sl-sa', '#val-sa', settings.sensorAngleDeg, `${Math.round(settings.sensorAngleDeg)}°`);
    setS('#sl-sd', '#val-sd', settings.sensorDist, settings.sensorDist.toFixed(1));
    setS('#sl-inter', '#val-inter', settings.speciesInteraction, settings.speciesInteraction.toFixed(2));
    setS('#sl-spd', '#val-spd', settings.moveSpeed, `${Math.round(settings.moveSpeed)}`);
    setS('#sl-dec', '#val-dec', settings.decayRate, settings.decayRate.toFixed(3));
    setS('#sl-den', '#val-den', settings.densityGain, settings.densityGain.toFixed(2));

    const hints: Record<InteractTool, string> = {
      orbit: '3D 环绕：左键拖拽 360° 观察立体荧光神经网络 · 滚轮缩放 · 快捷键 1~4 切换交互工具',
      nutrient: '投放营养源：左键点击放置持久发光营养信标，拖拽引导百万菌丝构建高密度主干道 · 右键旋转镜头',
      repel: '驱避切开：按住左键如手术刀切开菌丝网络，松手观察生物网络自主绕路自愈 · 右键旋转镜头',
      burst: '孢子爆发：按住左键在三维空间内定向释放高密度荧光孢子喷泉 · 右键旋转镜头',
    };
    this.hintEl.textContent = hints[settings.tool];
  }

  updateFps(fps: number): void {
    this.fpsEl.textContent = `${Math.round(fps)}`;
  }
}

export function showFatalError(root: HTMLElement, title: string, detail: string): void {
  root.innerHTML = `
    <div class="fatal-card">
      <div class="fatal-box">
        <h2>${title}</h2>
        <p>${detail}</p>
        <p>请使用支持 WebGPU 的现代浏览器（Chrome / Edge / Safari 26+ / Firefox 141+）打开。</p>
      </div>
    </div>
  `;
}
