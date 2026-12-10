import { BUBBLE_PRESETS } from './presets.js';
import type { AureliaSettings, BubbleMaterialId, BubbleTool } from './types.js';

export interface AureliaUICallbacks {
  onUpdateSettings: (partial: Partial<AureliaSettings>) => void;
  onResetFluid: () => void;
  onPulseBubble: () => void;
  onToggleFullscreen: () => void;
}

const TOOL_DEFS: Array<{ id: BubbleTool; label: string; key: string; icon: string }> = [
  {
    id: 'blow',
    label: '吹气搅动',
    key: '1',
    icon: '<path d="M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2"/><path d="M9.6 4.6A2 2 0 1 1 11 8H2"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2"/>',
  },
  {
    id: 'poke',
    label: '轻戳弹波',
    key: '2',
    icon: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7" stroke-dasharray="3 3"/><circle cx="12" cy="12" r="10" stroke-dasharray="2 4"/>',
  },
  {
    id: 'inject',
    label: '滴注厚膜',
    key: '3',
    icon: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
  },
  {
    id: 'orbit',
    label: '3D 环绕',
    key: '4',
    icon: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="9" ry="4"/><line x1="12" y1="3" x2="12" y2="21"/>',
  },
];

export class AureliaUI {
  private root: HTMLElement;
  private cb: AureliaUICallbacks;
  private settings: AureliaSettings;
  private drawerOpen = false;

  private fpsEl!: HTMLElement;
  private nmEl!: HTMLElement;
  private hintEl!: HTMLElement;

  constructor(root: HTMLElement, settings: AureliaSettings, cb: AureliaUICallbacks) {
    this.root = root;
    this.settings = { ...settings };
    this.cb = cb;
    this.buildDOM();
  }

  private buildDOM(): void {
    const matBtns = BUBBLE_PRESETS.map(
      (p) => `
      <button class="mat-btn ${p.id === this.settings.presetId ? 'active' : ''}" data-preset="${p.id}" title="${p.subtitle}">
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
            <span class="brand-mark">AURELIA</span>
            <span class="brand-sub">薄膜干涉肥皂泡与球面流体雕塑</span>
          </div>
          <div class="telemetry-pill">
            <span class="irid-dot"></span>
            <span>512×256 Navier-Stokes</span>
            <span>·</span>
            <span>液膜 <strong id="tel-nm">140–920 nm</strong></span>
            <span>·</span>
            <span><strong id="tel-fps">60</strong> FPS</span>
          </div>
        </div>

        <div class="top-actions">
          <button class="pill-btn" id="btn-pulse">共振脉冲 (Space)</button>
          <button class="pill-btn" id="btn-reset">重置液膜 (R)</button>
          <button class="pill-btn" id="btn-drawer">膜厚与流体</button>
          <button class="pill-btn" id="btn-tech">技术原理</button>
          <button class="pill-btn" id="btn-immersive">沉浸</button>
          <button class="pill-btn" id="btn-fullscreen">全屏</button>
        </div>
      </div>

      <div class="tech-backdrop" id="tech-backdrop" role="dialog" aria-modal="true" aria-label="技术背景介绍">
        <div class="tech-modal">
          <div class="tech-head">
            <div>
              <h2>AURELIA · 图形学理论与 WebGPU 工程背景</h2>
              <span>Airy 光谱薄膜干涉 · 球面 Navier-Stokes 流体 · 双壳弹性膜光线步进</span>
            </div>
            <button class="tech-close" id="btn-tech-close" aria-label="关闭">&times;</button>
          </div>
          <div class="tech-body">
            <div class="tech-block">
              <h3>一、物理波动光学与流体理论</h3>
              <ul>
                <li><strong>Airy 薄膜干涉光谱 BRDF（Thin-Film Interference）</strong>：肥皂泡的绚丽彩虹并非色素，而是光线在液膜前后两界面发生多次反射并叠加产生的波动干涉。本实验室依据真实光程差 <code>Δ = 2·n_film·d·cosθ_t + λ/2</code>，在可见光波段 <code>[410, 680] nm</code> 上执行 9 波长分层 <strong>Airy 无穷级数反射率积分</strong>，再经 CIE 1931 色匹配函数转换至线性 sRGB——因此在纳米膜厚 <code>d → 0</code> 时自然呈现物理「牛顿黑膜」，随膜厚增加真实扫过银白、暖金、洋红、靛蓝与油彩彩虹带。</li>
                <li><strong>球面不可压缩 Navier-Stokes 流体与马兰戈尼对流</strong>：肥皂膜表面并非静止，受重力排液（底部变厚、顶部变薄）、表面张力梯度（Marangoni 对流）与气流扰动驱动。系统在周期性球面网格上求解半拉格朗日平流、<strong>涡度约束（Vorticity Confinement）</strong> 与 16 步 Jacobi 压力泊松投影，使油彩漩涡永久保持锐利丝滑不糊化。</li>
              </ul>
            </div>

            <div class="tech-block">
              <h3>二、WebGPU Compute 工程架构</h3>
              <ul>
                <li><strong>512×256 球面周期性流体管线</strong>：每帧依次调度 <code>advect_force</code>（含极区度量校正与鼠标切向吹气映射）、<code>compute_curl</code> + <code>apply_vorticity</code>、<code>compute_divergence</code>、16 次 <code>jacobi_pressure</code> 迭代及 <code>project_velocity</code>，全程运行于 WebGPU Compute Shader，耗时不足 1 毫秒。</li>
                <li><strong>双壳弹性膜 3D 光线步进（Front & Back Shell）</strong>：用低阶球谐呼吸模式 + 6 通道交互式阻尼毛细涟漪实时驱动 3D 弹性球壳 SDF。透光模式下光线不仅计算<strong>前膜外表面</strong>的 Airy 干涉与柔光箱倒影，还继续穿透气泡内部（水晶模式执行 Snell 折射）求解<strong>后膜内表面</strong>的独立纳米膜厚干涉与倒置柔光箱反射，复现真实影棚微距肥皂泡的双层视差光影。</li>
              </ul>
              <div class="tech-pipeline">
                <span class="tech-stage">球面平流 + 重力排液</span><span class="tech-arrow">→</span>
                <span class="tech-stage">涡度约束</span><span class="tech-arrow">→</span>
                <span class="tech-stage">16-Iter Jacobi 压力投影</span><span class="tech-arrow">→</span>
                <span class="tech-stage">双壳弹性 SDF + Airy 光谱干涉</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <aside class="drawer hidden" id="aurelia-drawer">
        <div class="sec">
          <div class="sec-title">影棚光场环境</div>
          <div class="grid-3">
            <button class="seg-btn ${this.settings.studioLight === 'gallery' ? 'active' : ''}" data-light="gallery">美术馆柔光</button>
            <button class="seg-btn ${this.settings.studioLight === 'noir' ? 'active' : ''}" data-light="noir">黑曜石暗棚</button>
            <button class="seg-btn ${this.settings.studioLight === 'golden' ? 'active' : ''}" data-light="golden">落日暖金</button>
          </div>
        </div>

        <div class="sec">
          <div class="sec-title">纳米液膜光学参数</div>
          <div class="slider-row">
            <div class="slider-head"><span>膜厚基准偏移</span><span id="val-off">${this.settings.thicknessOffsetNm >= 0 ? '+' : ''}${Math.round(this.settings.thicknessOffsetNm)} nm</span></div>
            <input type="range" id="sl-off" min="-120" max="420" step="5" value="${this.settings.thicknessOffsetNm}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>膜厚跨度 (彩虹级数)</span><span id="val-rng">${Math.round(this.settings.thicknessRangeNm)} nm</span></div>
            <input type="range" id="sl-rng" min="220" max="1150" step="10" value="${this.settings.thicknessRangeNm}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>弹性表面张力晃动</span><span id="val-el">${Math.round(this.settings.elasticity * 100)}%</span></div>
            <input type="range" id="sl-el" min="0" max="2.0" step="0.05" value="${this.settings.elasticity}" />
          </div>
        </div>

        <div class="sec">
          <div class="sec-title">球面流体动力学</div>
          <div class="slider-row">
            <div class="slider-head"><span>涡度约束 (漩涡锐度)</span><span id="val-vort">${this.settings.vorticity.toFixed(1)}</span></div>
            <input type="range" id="sl-vort" min="0" max="18" step="0.5" value="${this.settings.vorticity}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>重力排液速率</span><span id="val-drain">${this.settings.gravityDrain.toFixed(2)}</span></div>
            <input type="range" id="sl-drain" min="0" max="2.0" step="0.05" value="${this.settings.gravityDrain}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>马兰戈尼自然对流</span><span id="val-swirl">${this.settings.swirlForce.toFixed(2)}</span></div>
            <input type="range" id="sl-swirl" min="0" max="2.0" step="0.05" value="${this.settings.swirlForce}" />
          </div>
          <div class="grid-2" style="margin-top:4px;">
            <button class="seg-btn ${this.settings.autoRotate ? 'active' : ''}" id="btn-autorot">自动缓旋</button>
            <button class="seg-btn ${this.settings.paused ? 'active' : ''}" id="btn-pause">暂停流动</button>
          </div>
        </div>
      </aside>

      <div class="hint-pill" id="hint-pill">
        左键在球面滑动吹气搅动纳米液膜 · 右键拖拽 360° 旋转视角 · 滚轮缩放 · Space 激发弹性共振波
      </div>

      <div class="bottom-dock">
        <div class="dock-card strip">${matBtns}</div>
        <div class="dock-card strip">${toolBtns}</div>
      </div>

      <button class="pill-btn exit-immersive" id="btn-exit-imm">退出沉浸</button>
    `;

    this.fpsEl = this.root.querySelector('#tel-fps')!;
    this.nmEl = this.root.querySelector('#tel-nm')!;
    this.hintEl = this.root.querySelector('#hint-pill')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdateSettings({ presetId: b.dataset.preset as BubbleMaterialId }));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdateSettings({ tool: b.dataset.tool as BubbleTool }));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-light]').forEach((b) => {
      b.addEventListener('click', () =>
        this.cb.onUpdateSettings({ studioLight: b.dataset.light as 'gallery' | 'noir' | 'golden' })
      );
    });

    this.root.querySelector('#btn-pulse')!.addEventListener('click', () => this.cb.onPulseBubble());
    this.root.querySelector('#btn-reset')!.addEventListener('click', () => this.cb.onResetFluid());

    const drawerEl = this.root.querySelector('#aurelia-drawer')!;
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
    this.root.querySelector('#btn-pause')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ paused: !this.settings.paused });
    });

    this.bindSlider('#sl-off', '#val-off', (v) => {
      this.cb.onUpdateSettings({ thicknessOffsetNm: v });
      return `${v >= 0 ? '+' : ''}${Math.round(v)} nm`;
    });
    this.bindSlider('#sl-rng', '#val-rng', (v) => {
      this.cb.onUpdateSettings({ thicknessRangeNm: v });
      return `${Math.round(v)} nm`;
    });
    this.bindSlider('#sl-el', '#val-el', (v) => {
      this.cb.onUpdateSettings({ elasticity: v });
      return `${Math.round(v * 100)}%`;
    });
    this.bindSlider('#sl-vort', '#val-vort', (v) => {
      this.cb.onUpdateSettings({ vorticity: v });
      return v.toFixed(1);
    });
    this.bindSlider('#sl-drain', '#val-drain', (v) => {
      this.cb.onUpdateSettings({ gravityDrain: v });
      return v.toFixed(2);
    });
    this.bindSlider('#sl-swirl', '#val-swirl', (v) => {
      this.cb.onUpdateSettings({ swirlForce: v });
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

  sync(settings: AureliaSettings): void {
    this.settings = { ...settings };
    const p = BUBBLE_PRESETS.find((x) => x.id === settings.presetId) ?? BUBBLE_PRESETS[0];
    const minNm = Math.max(40, Math.round(p.minThicknessNm + settings.thicknessOffsetNm));
    const maxNm = Math.round(minNm + settings.thicknessRangeNm);
    this.nmEl.textContent = `${minNm}–${maxNm} nm`;

    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === settings.presetId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === settings.tool);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-light]').forEach((b) => {
      b.classList.toggle('active', b.dataset.light === settings.studioLight);
    });
    this.root.querySelector('#btn-autorot')?.classList.toggle('active', settings.autoRotate);
    this.root.querySelector('#btn-pause')?.classList.toggle('active', settings.paused);

    const hints: Record<BubbleTool, string> = {
      blow: '吹气搅动：左键在球面滑动搅起油彩漩涡与涟漪 · 右键拖拽 360° 旋转视角 · Space 激发共振波',
      poke: '轻戳弹波：点击或拖拽戳击球膜，激发出清晰的毛细弹性涟漪与同心干涉彩环 · 右键旋转视角',
      inject: '滴注厚膜：按住左键向表面滴注高厚度液膜，观察彩虹色带在重力下缓缓流淌排液 · 右键旋转视角',
      orbit: '3D 环绕：左键拖拽 360° 欣赏双层薄膜干涉与影棚倒影 · 滚轮缩放 · 快捷键 1~4 切换工具',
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
