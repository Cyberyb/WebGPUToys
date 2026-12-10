import { COLOR_SWATCHES, SCENE_PRESETS } from './presets.js';
import type { LumenSettings, PaintTool } from './types.js';

export interface LumenUICallbacks {
  onSelectPreset: (id: string) => void;
  onUpdateSettings: (partial: Partial<LumenSettings>) => void;
  onUndo: () => void;
  onClearAll: () => void;
  onClearOrbs: () => void;
  onToggleFullscreen: () => void;
}

const TOOL_DEFS: Array<{ id: PaintTool; label: string; key: string; icon: string }> = [
  {
    id: 'neon',
    label: '霓虹灯管',
    key: '1',
    icon: '<path d="M12 2v4"/><path d="M12 18v4"/><path d="m4.93 4.93 2.83 2.83"/><path d="m16.24 16.24 2.83 2.83"/><path d="M2 12h4"/><path d="M18 12h4"/><circle cx="12" cy="12" r="4"/>',
  },
  {
    id: 'wall',
    label: '黑曜石墙',
    key: '2',
    icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="4" x2="12" y2="10"/><line x1="8" y1="10" x2="8" y2="20"/><line x1="16" y1="10" x2="16" y2="20"/>',
  },
  {
    id: 'bounce',
    label: '漫反射墙',
    key: '3',
    icon: '<path d="M4 20 20 4"/><path d="M15 4h5v5"/><path d="M4 12v8h8"/>',
  },
  {
    id: 'glass',
    label: '彩绘玻璃',
    key: '4',
    icon: '<polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5 12 2"/><line x1="12" y1="22" x2="12" y2="15.5"/><polyline points="22 8.5 12 15.5 2 8.5"/>',
  },
  {
    id: 'orb',
    label: '发射光球',
    key: '5',
    icon: '<circle cx="12" cy="12" r="7"/><circle cx="10" cy="10" r="2"/>',
  },
  {
    id: 'torch',
    label: '手持光源',
    key: '6',
    icon: '<path d="M18 6 6 18"/><path d="m15 3 6 6"/><circle cx="18" cy="6" r="2"/>',
  },
  {
    id: 'eraser',
    label: '橡皮擦',
    key: '7',
    icon: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/>',
  },
];

export class LumenUI {
  private root: HTMLElement;
  private cb: LumenUICallbacks;
  private settings: LumenSettings;
  private drawerOpen = false;

  private fpsEl!: HTMLElement;
  private gridEl!: HTMLElement;
  private orbsEl!: HTMLElement;
  private hintEl!: HTMLElement;

  constructor(root: HTMLElement, settings: LumenSettings, cb: LumenUICallbacks) {
    this.root = root;
    this.settings = { ...settings };
    this.cb = cb;
    this.buildDOM();
  }

  private buildDOM(): void {
    const presetBtns = SCENE_PRESETS.map(
      (p) =>
        `<button class="chip-btn ${p.id === this.settings.presetId ? 'active' : ''}" data-preset="${p.id}" title="${p.subtitle}">${p.name}</button>`
    ).join('');

    const toolBtns = TOOL_DEFS.map(
      (t) => `
      <button class="tool-btn ${t.id === this.settings.tool ? 'active' : ''}" data-tool="${t.id}" title="${t.label} (${t.key})">
        <svg viewBox="0 0 24 24">${t.icon}</svg>
        <span>${t.label}</span>
      </button>`
    ).join('');

    const swatchBtns = COLOR_SWATCHES.map(
      (c) =>
        `<button class="swatch ${!this.settings.rainbowBrush && c.id === this.settings.colorId ? 'active' : ''}" data-color="${c.id}" style="background:${c.hex}" title="${c.name}"></button>`
    ).join('');

    this.root.innerHTML = `
      <div class="topbar">
        <div class="brand-col">
          <div class="brand-row">
            <span class="brand-mark">LUMEN</span>
            <span class="brand-sub">全息辐射级联实时光场画室</span>
          </div>
          <div class="telemetry-pill">
            <span class="pulse-dot"></span>
            <span>6 Cascades · 4096 Rays</span>
            <span>·</span>
            <span id="tel-grid">512×512</span>
            <span>·</span>
            <span><strong id="tel-fps">60</strong> FPS</span>
            <span>·</span>
            <span>光球 <strong id="tel-orbs">0</strong></span>
          </div>
        </div>

        <div class="top-actions">
          <div class="dock-card strip" style="padding:4px 6px;border-radius:999px;">${presetBtns}</div>
          <button class="pill-btn ${this.settings.multiBounce ? 'active' : ''}" id="btn-mb">多次弹射 GI</button>
          <button class="pill-btn" id="btn-undo">撤销</button>
          <button class="pill-btn" id="btn-clear">清空</button>
          <button class="pill-btn" id="btn-drawer">光场参数</button>
          <button class="pill-btn" id="btn-tech">技术原理</button>
          <button class="pill-btn" id="btn-immersive">沉浸</button>
          <button class="pill-btn" id="btn-fullscreen">全屏</button>
        </div>
      </div>

      <div class="tech-backdrop" id="tech-backdrop" role="dialog" aria-modal="true" aria-label="技术背景介绍">
        <div class="tech-modal">
          <div class="tech-head">
            <div>
              <h2>LUMEN · 图形学理论与 WebGPU 工程背景</h2>
              <span>全息辐射级联（Radiance Cascades）· 实时 JFA 距离场 · 零噪点多弹射 GI</span>
            </div>
            <button class="tech-close" id="btn-tech-close" aria-label="关闭">&times;</button>
          </div>
          <div class="tech-body">
            <div class="tech-block">
              <h3>一、Radiance Cascades 全局光照理论</h3>
              <ul>
                <li><strong>空间-角度对偶与半影定理（Alexander Sannikov, 2023–2025）</strong>：在全局光照中，近处光源阴影变化剧烈但所需角度分辨率低，远处阴影空间平缓但需要极高角度采样密度（<code>Δθ ∝ 1/r</code>）。Radiance Cascades 将辐射场拆分为 <code>6</code> 个级联层级：每上升一级，探针空间间距加倍（<code>2→64 px</code>），方向角分辨率翻 <code>4</code> 倍（<code>4 → 16 → 64 → 256 → 1024 → 4096</code> 方向），射线区间按 <code>4ᶜ</code> 几何增长。由于每一级总像素数恒定，它以固定低复杂度实现<strong>完全无蒙特卡洛噪点、无振铃伪影</strong>的实时软阴影与全屏 GI。</li>
                <li><strong>多次弹射溢色与彩绘玻璃透射</strong>：通过 Ping-Pong 缓冲将上一帧收敛的光场喂回漫反射彩墙（<code>L = emit + albedo · prevGI</code>），几乎零开销实现光线绕拐角与无限次色彩溢色；半透明彩绘玻璃则以 RGB 透射率向量同步过滤本地与远端合并辐射度，自然投出彩色软阴影。</li>
              </ul>
            </div>

            <div class="tech-block">
              <h3>二、WebGPU Compute 工程架构</h3>
              <ul>
                <li><strong>Jump Flooding Algorithm（JFA）每帧重建精确 SDF</strong>：每帧将手绘墙体、彩玻与动态光球种子写入网格后，仅需 <code>10</code> 个跳洪步长（<code>512 → 1</code>）即可在亚毫秒内生成全屏欧氏有向距离场（SDF）。6 级级联内的数百万条射线借此使用球体追踪大跨步越过空气，轻松稳跑 100 FPS。</li>
                <li><strong>自顶向下（Top-Down）探针合并与自适应网格</strong>：从最高层 <code>c = 5</code> 向下逐级双线性采样上层 4 个相邻探针及 4 个子角度并回写 Ping-Pong 缓冲，全程仅占两块显存；仿真高度固定 <code>512</code>、宽度自动对齐 64 倍数，确保 6 级整除且在任何屏幕比例下保持 1:1 方形像素。</li>
                <li><strong>解析胶囊体物理光球</strong>：手绘笔触以分组胶囊历史记录维护（支持无限 <code>Ctrl+Z</code> 撤销与实时重绘），发光物理球直接与所有墙体胶囊执行精确解析圆-胶囊碰撞反射。</li>
              </ul>
              <div class="tech-pipeline">
                <span class="tech-stage">手绘笔触 + 物理光球合成</span><span class="tech-arrow">→</span>
                <span class="tech-stage">10-Pass JFA 实时 SDF</span><span class="tech-arrow">→</span>
                <span class="tech-stage">6-Level 辐射级联合并</span><span class="tech-arrow">→</span>
                <span class="tech-stage">倒角补光 + HDR Bloom</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <aside class="drawer hidden" id="lumen-drawer">
        <div class="sec">
          <div class="sec-title">画笔与辐射设置</div>
          <div class="slider-row">
            <div class="slider-head"><span>笔刷粗细</span><span id="val-rad">${this.settings.brushRadius} px</span></div>
            <input type="range" id="sl-rad" min="3" max="28" step="1" value="${this.settings.brushRadius}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>光源 HDR 亮度</span><span id="val-int">${this.settings.lightIntensity.toFixed(1)}</span></div>
            <input type="range" id="sl-int" min="1.2" max="9.0" step="0.2" value="${this.settings.lightIntensity}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>漫反射回弹增益</span><span id="val-bounce">${Math.round(this.settings.bounceStrength * 100)}%</span></div>
            <input type="range" id="sl-bounce" min="0.2" max="1.2" step="0.05" value="${this.settings.bounceStrength}" />
          </div>
        </div>

        <div class="sec">
          <div class="sec-title">暗室环境与物理球</div>
          <div class="grid-2">
            <button class="seg-btn ${this.settings.ambientSky ? 'active' : ''}" id="btn-sky">暗室夜空</button>
            <button class="seg-btn ${this.settings.gravity ? 'active' : ''}" id="btn-grav">光球重力</button>
            <button class="seg-btn ${this.settings.orbsPaused ? 'active' : ''}" id="btn-pause">暂停光球</button>
            <button class="seg-btn" id="btn-clear-orbs">清除光球</button>
          </div>
        </div>

        <div class="sec">
          <div class="sec-title">色调映射与调试</div>
          <div class="slider-row">
            <div class="slider-head"><span>曝光 Exposure</span><span id="val-exp">${this.settings.exposure.toFixed(2)}</span></div>
            <input type="range" id="sl-exp" min="0.5" max="2.2" step="0.05" value="${this.settings.exposure}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>光学泛光 Bloom</span><span id="val-bloom">${Math.round(this.settings.bloomStrength * 100)}%</span></div>
            <input type="range" id="sl-bloom" min="0" max="1.0" step="0.02" value="${this.settings.bloomStrength}" />
          </div>
          <button class="seg-btn ${this.settings.showSdfDebug ? 'active' : ''}" id="btn-sdf">查看 JFA 实时距离场 (SDF)</button>
        </div>
      </aside>

      <div class="hint-pill" id="hint-pill">
        左键直接涂画实时光影 · 按住 Shift 画直线 · 滚轮调笔刷大小 · 快捷键 1~7 切换工具 · Ctrl+Z 撤销
      </div>

      <div class="bottom-dock">
        <div class="dock-card swatch-row">
          ${swatchBtns}
          <button class="swatch rainbow ${this.settings.rainbowBrush ? 'active' : ''}" id="btn-rainbow" title="彩虹流光笔刷"></button>
        </div>
        <div class="dock-card strip">${toolBtns}</div>
      </div>

      <button class="pill-btn exit-immersive" id="btn-exit-imm">退出沉浸</button>
    `;

    this.fpsEl = this.root.querySelector('#tel-fps')!;
    this.gridEl = this.root.querySelector('#tel-grid')!;
    this.orbsEl = this.root.querySelector('#tel-orbs')!;
    this.hintEl = this.root.querySelector('#hint-pill')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onSelectPreset(b.dataset.preset!));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdateSettings({ tool: b.dataset.tool as PaintTool }));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((b) => {
      b.addEventListener('click', () =>
        this.cb.onUpdateSettings({ colorId: b.dataset.color!, rainbowBrush: false })
      );
    });

    this.root.querySelector('#btn-rainbow')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ rainbowBrush: !this.settings.rainbowBrush });
    });

    this.root.querySelector('#btn-mb')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ multiBounce: !this.settings.multiBounce });
    });
    this.root.querySelector('#btn-undo')!.addEventListener('click', () => this.cb.onUndo());
    this.root.querySelector('#btn-clear')!.addEventListener('click', () => this.cb.onClearAll());

    const drawerEl = this.root.querySelector('#lumen-drawer')!;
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

    this.root.querySelector('#btn-sky')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ ambientSky: !this.settings.ambientSky });
    });
    this.root.querySelector('#btn-grav')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ gravity: !this.settings.gravity });
    });
    this.root.querySelector('#btn-pause')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ orbsPaused: !this.settings.orbsPaused });
    });
    this.root.querySelector('#btn-clear-orbs')!.addEventListener('click', () => this.cb.onClearOrbs());
    this.root.querySelector('#btn-sdf')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ showSdfDebug: !this.settings.showSdfDebug });
    });

    this.bindSlider('#sl-rad', '#val-rad', (v) => {
      this.cb.onUpdateSettings({ brushRadius: v });
      return `${Math.round(v)} px`;
    });
    this.bindSlider('#sl-int', '#val-int', (v) => {
      this.cb.onUpdateSettings({ lightIntensity: v });
      return v.toFixed(1);
    });
    this.bindSlider('#sl-bounce', '#val-bounce', (v) => {
      this.cb.onUpdateSettings({ bounceStrength: v });
      return `${Math.round(v * 100)}%`;
    });
    this.bindSlider('#sl-exp', '#val-exp', (v) => {
      this.cb.onUpdateSettings({ exposure: v });
      return v.toFixed(2);
    });
    this.bindSlider('#sl-bloom', '#val-bloom', (v) => {
      this.cb.onUpdateSettings({ bloomStrength: v });
      return `${Math.round(v * 100)}%`;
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

  sync(settings: LumenSettings): void {
    this.settings = { ...settings };
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === settings.presetId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === settings.tool);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((b) => {
      b.classList.toggle('active', !settings.rainbowBrush && b.dataset.color === settings.colorId);
    });
    this.root.querySelector('#btn-rainbow')?.classList.toggle('active', settings.rainbowBrush);
    this.root.querySelector('#btn-mb')?.classList.toggle('active', settings.multiBounce);
    this.root.querySelector('#btn-sky')?.classList.toggle('active', settings.ambientSky);
    this.root.querySelector('#btn-grav')?.classList.toggle('active', settings.gravity);
    this.root.querySelector('#btn-pause')?.classList.toggle('active', settings.orbsPaused);
    this.root.querySelector('#btn-sdf')?.classList.toggle('active', settings.showSdfDebug);

    const radInp = this.root.querySelector<HTMLInputElement>('#sl-rad');
    const radVal = this.root.querySelector<HTMLElement>('#val-rad');
    if (radInp) radInp.value = String(settings.brushRadius);
    if (radVal) radVal.textContent = `${Math.round(settings.brushRadius)} px`;

    const hints: Record<PaintTool, string> = {
      neon: '霓虹灯管：拖拽绘制高亮度发光灯管 · 按住 Shift 画直线 · 滚轮调粗细',
      wall: '黑曜石墙：绘制不透光暗色遮挡墙，实时投射丝滑零噪点软阴影 · Shift 画直线',
      bounce: '漫反射彩墙：绘制可反弹全局光照的彩墙，开启「多次弹射 GI」可见真实色彩溢色',
      glass: '彩绘玻璃：绘制半透明滤色玻璃，光线穿透后会染成绚丽彩色光束与彩色阴影',
      orb: '发射光球：点击或拖拽甩出会与所有墙壁弹性碰撞的发光物理球',
      torch: '手持光源：移动光标即如提着一盏明灯穿梭在暗室画作中，不修改画布内容',
      eraser: '橡皮擦：擦除已绘制的墙体、灯管或玻璃',
    };
    this.hintEl.textContent = hints[settings.tool];
  }

  updateTelemetry(fps: number, simW: number, simH: number, orbCount: number): void {
    this.fpsEl.textContent = `${Math.round(fps)}`;
    this.gridEl.textContent = `${simW}×${simH}`;
    this.orbsEl.textContent = `${orbCount}`;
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
