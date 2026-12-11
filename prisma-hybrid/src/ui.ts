import { BENCH_PRESETS, OPTICAL_MATERIALS } from './presets.js';
import type {
  HybridSettings,
  LightSource,
  ObjType,
  OpticalMaterialId,
  OpticalObject,
  SpectrumMode,
} from './types.js';

export interface HybridUICallbacks {
  onSelectPreset: (presetId: string) => void;
  onAddObject: (type: ObjType) => void;
  onUpdateSelected: (partial: Partial<OpticalObject>) => void;
  onDeleteSelected: () => void;
  onUpdateLight: (partial: Partial<LightSource>) => void;
  onUpdateSettings: (partial: Partial<HybridSettings>) => void;
  onCameraView: (view: 'persp' | 'top') => void;
  onToggleFullscreen: () => void;
}

const OBJ_LABELS: Record<ObjType, string> = {
  prism: '三棱镜',
  lens: '双凸透镜',
  sphere: '水晶球',
  diamond: '钻石切面',
  mirror: '平面镜',
  cylinder: '玻璃圆柱',
};

const SPEC_LABELS: Array<{ mode: SpectrumMode; label: string }> = [
  { mode: 0, label: '白光 D65' },
  { mode: 1, label: '暖钨丝' },
  { mode: 2, label: 'RGB 三激光' },
  { mode: 3, label: '单色激光 λ' },
];

export class PrismaHybridUI {
  private root: HTMLElement;
  private cb: HybridUICallbacks;
  private drawerOpen = false;
  private isTopView = false;

  private fpsEl!: HTMLElement;
  private bandsEl!: HTMLElement;
  private selSectionEl!: HTMLElement;
  private monoRowEl!: HTMLElement;

  constructor(
    root: HTMLElement,
    settings: HybridSettings,
    light: LightSource,
    selected: OpticalObject | null,
    cb: HybridUICallbacks
  ) {
    this.root = root;
    this.cb = cb;
    this.buildDOM(settings, light, selected);
  }

  private buildDOM(settings: HybridSettings, light: LightSource, selected: OpticalObject | null): void {
    const presetButtons = BENCH_PRESETS.map(
      (p) =>
        `<button class="chip-btn ${p.id === settings.presetId ? 'active' : ''}" data-preset="${p.id}" title="${p.subtitle}">${p.name}</button>`
    ).join('');

    const addButtons = (Object.keys(OBJ_LABELS) as ObjType[])
      .map((t) => `<button class="chip-btn" data-add="${t}">+ ${OBJ_LABELS[t]}</button>`)
      .join('');

    const specButtons = SPEC_LABELS.map(
      (s) => `<button class="seg-btn ${s.mode === light.spectrumMode ? 'active' : ''}" data-spec="${s.mode}">${s.label}</button>`
    ).join('');

    this.root.innerHTML = `
      <div class="topbar">
        <div class="brand-col">
          <div class="brand-row">
            <span class="brand-mark">PRISMA HYBRID</span>
            <span class="brand-sub">零噪点实时确定性光谱渲染</span>
          </div>
          <div class="telemetry-pill">
            <span class="spec-bar"></span>
            <span><strong id="tel-fps">60</strong> FPS</span>
            <span>·</span>
            <span>单帧 0 噪点</span>
            <span>·</span>
            <span><strong id="tel-bands">${settings.spectralBands}</strong> 光谱波段</span>
            <span>·</span>
            <span>131K QMC 光子/帧</span>
          </div>
        </div>

        <div class="top-actions">
          <div class="dock-card strip" style="padding:4px 6px;border-radius:999px;">${presetButtons}</div>
          <button class="pill-btn ${settings.autoSpinPrism ? 'active' : ''}" id="btn-spin">动态旋镜</button>
          <button class="pill-btn ${settings.autoOrbit ? 'active' : ''}" id="btn-orbit">镜头缓旋</button>
          <button class="pill-btn" id="btn-camview">俯视光路</button>
          <button class="pill-btn" id="btn-inspector">光学面板</button>
          <button class="pill-btn" id="btn-tech">技术原理</button>
          <button class="pill-btn" id="btn-immersive">沉浸</button>
          <button class="pill-btn" id="btn-fullscreen">全屏</button>
        </div>
      </div>

      <div class="tech-backdrop" id="tech-backdrop" role="dialog" aria-modal="true" aria-label="技术背景介绍">
        <div class="tech-modal">
          <div class="tech-head">
            <div>
              <h2>PRISMA HYBRID · 零噪点实时确定性光谱渲染架构</h2>
              <span>确定性分层多波段折射 · R2 低差异 QMC 单帧光子焦散 · 零时间累积/零拖影</span>
            </div>
            <button class="tech-close" id="btn-tech-close" aria-label="关闭">&times;</button>
          </div>
          <div class="tech-body">
            <div class="tech-block">
              <h3>一、与渐进路径追踪（PRISMA）的本质区别</h3>
              <ul>
                <li><strong>彻底告别“停镜头等 SPP 收敛”与拖影</strong>：经典路径追踪（如原版 PRISMA）靠随机蒙特卡洛赌博采样，镜头或棱镜一动就会清零并出现高频彩噪；而如果加时间重投影降噪（SVGF/TAA），高速旋转折射体又会产生残影。PRISMA HYBRID 采用<strong>全确定性混合架构</strong>——每一帧独立完整渲染，无 <code>accumBuffer</code>、无历史帧拖影、旋转棱镜与狂甩镜头全程保持 0 噪点满帧清晰。</li>
                <li><strong>确定性 Fresnel 分支 + 分层多波段光谱折射</strong>：相机射线命中玻璃/棱镜/钻石时，不再随机赌反射还是折射，而是直接按精确 Fresnel 权重拆分 <code>F·反射 + (1-F)·折射</code>；折射分支同步确定性追踪 <code>3 / 6 / 8</code> 个等距分层波长（<code>[415..680] nm</code>），分别计算 Cauchy 折射率 <code>n(λ) = A + B/λ²</code>、完整 6 步全内反射（TIR）与 CIE 1931 积分，彻底消灭单波长色噪。</li>
              </ul>
            </div>

            <div class="tech-block">
              <h3>二、WebGPU 单帧 QMC 光子与可分离滤波管线</h3>
              <ul>
                <li><strong>R2 低差异准蒙特卡洛（QMC）单帧光子</strong>：每帧清空并重新发射 <code>131,072</code> 条光谱光子，结合 64 级分层波长、塑料常数 <strong>R2 准随机序列</strong>（Roberts 2018）与 Van der Corput 序列均匀铺满狭缝与光学体，并采用确定性 Fresnel 比例分配消除帧间闪烁。</li>
                <li><strong>9-Tap 可分离高斯滤波 + 色度保真软压缩</strong>：Compute Pass 对 <code>256×256</code> 原子焦散图先做色度保真萤火虫抑制，再执行横向/纵向 9-Tap 可分离高斯滤波并写入 <code>rgba16float</code> 纹理，<code>768×768</code> 体积光束执行双线性投射与 3×3 帐篷滤波，使相机着色器能以单条硬件 <code>textureSampleLevel</code> 指令采样出丝滑无噪、色彩饱满的单帧焦散与体积光束。</li>
                <li><strong>确定性光学桌面与软阴影</strong>：阳极氧化 M6 光学台采用 5 点确定性软阴影 + 预过滤影棚柔光箱 GGX 镜面反射，单帧零漫反射噪点。</li>
              </ul>
              <div class="tech-pipeline">
                <span class="tech-stage">131K R2-QMC 单帧光子</span><span class="tech-arrow">→</span>
                <span class="tech-stage">9-Tap 可分离滤波 → fp16 纹理</span><span class="tech-arrow">→</span>
                <span class="tech-stage">确定性 6 波段分层光追</span><span class="tech-arrow">→</span>
                <span class="tech-stage">HDR 光学泛光 + ACES</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <aside class="inspector hidden" id="inspector">
        <div class="sec" id="sel-section"></div>

        <div class="sec">
          <div class="sec-title"><span>实时确定性光谱引擎</span></div>
          <div class="grid-3">
            <button class="seg-btn ${settings.spectralBands === 3 ? 'active' : ''}" data-bands="3">3 波段</button>
            <button class="seg-btn ${settings.spectralBands === 6 ? 'active' : ''}" data-bands="6">6 波段</button>
            <button class="seg-btn ${settings.spectralBands === 8 ? 'active' : ''}" data-bands="8">8 波段</button>
          </div>
          <div class="grid-2">
            <button class="seg-btn ${settings.causticFilter ? 'active' : ''}" id="btn-filter">焦散 9-Tap 滤波</button>
            <button class="seg-btn ${settings.overheadSpot ? 'active' : ''}" id="btn-overhead">顶置焦散聚光</button>
          </div>
        </div>

        <div class="sec">
          <div class="sec-title"><span>光源光谱与光束</span></div>
          <div class="grid-2">${specButtons}</div>

          <div class="slider-row" id="mono-row" style="display:${light.spectrumMode === 3 ? 'flex' : 'none'}">
            <div class="slider-head"><span>激光波长 λ</span><span id="val-mono">${Math.round(light.monoWavelengthNm)} nm</span></div>
            <input type="range" class="rainbow-range" id="sl-mono" min="400" max="680" step="1" value="${light.monoWavelengthNm}" />
          </div>

          <div class="slider-row">
            <div class="slider-head"><span>狭缝光束宽度</span><span id="val-lwidth">${light.width.toFixed(2)}</span></div>
            <input type="range" id="sl-lwidth" min="0.03" max="0.65" step="0.01" value="${light.width}" />
          </div>

          <div class="slider-row">
            <div class="slider-head"><span>光源瞄准角</span><span id="val-lyaw">${Math.round((light.yaw * 180) / Math.PI)}°</span></div>
            <input type="range" id="sl-lyaw" min="-180" max="180" step="1" value="${Math.round((light.yaw * 180) / Math.PI)}" />
          </div>

          <div class="slider-row">
            <div class="slider-head"><span>光束强度</span><span id="val-lint">${light.intensity.toFixed(2)}</span></div>
            <input type="range" id="sl-lint" min="0.3" max="2.6" step="0.05" value="${light.intensity}" />
          </div>
        </div>

        <div class="sec">
          <div class="sec-title"><span>暗室光学参数</span></div>
          <div class="slider-row">
            <div class="slider-head"><span>色散倍率 (Cauchy B)</span><span id="val-disp">${settings.dispersionBoost.toFixed(2)}×</span></div>
            <input type="range" id="sl-disp" min="0.4" max="2.8" step="0.05" value="${settings.dispersionBoost}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>暗室烟雾</span><span id="val-haze">${Math.round(settings.hazeDensity * 100)}%</span></div>
            <input type="range" id="sl-haze" min="0" max="2.0" step="0.05" value="${settings.hazeDensity}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>曝光 (Exposure)</span><span id="val-exp">${settings.exposure.toFixed(2)}</span></div>
            <input type="range" id="sl-exp" min="0.5" max="2.0" step="0.05" value="${settings.exposure}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>光学泛光 (Bloom)</span><span id="val-bloom">${Math.round(settings.bloomStrength * 100)}%</span></div>
            <input type="range" id="sl-bloom" min="0" max="1.0" step="0.02" value="${settings.bloomStrength}" />
          </div>
          <button class="seg-btn ${settings.showGridHoles ? 'active' : ''}" id="btn-holes">M6 光学台孔阵</button>
        </div>
      </aside>

      <div class="hint-pill">
        单帧实时 0 噪点：直接拖拽棱镜/灯头或狂甩镜头体验零延迟光谱折射与焦散 · Shift+左键或 Q/E 旋转元件
      </div>

      <div class="bottom-dock">
        <div class="dock-card strip">${addButtons}</div>
      </div>

      <button class="pill-btn exit-immersive" id="btn-exit-immersive">退出沉浸</button>
    `;

    this.fpsEl = this.root.querySelector('#tel-fps')!;
    this.bandsEl = this.root.querySelector('#tel-bands')!;
    this.selSectionEl = this.root.querySelector('#sel-section')!;
    this.monoRowEl = this.root.querySelector('#mono-row')!;

    this.renderSelectedSection(selected);
    this.bindGlobalEvents(settings);
  }

  private bindGlobalEvents(settings: HybridSettings): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onSelectPreset(b.dataset.preset!));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-add]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onAddObject(b.dataset.add as ObjType));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-spec]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdateLight({ spectrumMode: Number(b.dataset.spec) as SpectrumMode }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-bands]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdateSettings({ spectralBands: Number(b.dataset.bands) as 3 | 6 | 8 }));
    });

    this.root.querySelector('#btn-spin')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ autoSpinPrism: !settings.autoSpinPrism });
    });
    this.root.querySelector('#btn-orbit')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ autoOrbit: !settings.autoOrbit });
    });

    const camBtn = this.root.querySelector<HTMLButtonElement>('#btn-camview')!;
    camBtn.addEventListener('click', () => {
      this.isTopView = !this.isTopView;
      camBtn.classList.toggle('active', this.isTopView);
      camBtn.textContent = this.isTopView ? '透视视角' : '俯视光路';
      this.cb.onCameraView(this.isTopView ? 'top' : 'persp');
    });

    const inspBtn = this.root.querySelector<HTMLButtonElement>('#btn-inspector')!;
    const inspEl = this.root.querySelector<HTMLElement>('#inspector')!;
    inspBtn.addEventListener('click', () => {
      this.drawerOpen = !this.drawerOpen;
      inspEl.classList.toggle('hidden', !this.drawerOpen);
      inspBtn.classList.toggle('active', this.drawerOpen);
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
      settings.immersive = !settings.immersive;
      this.root.classList.toggle('immersive', settings.immersive);
      this.cb.onUpdateSettings({ immersive: settings.immersive });
    };
    this.root.querySelector('#btn-immersive')!.addEventListener('click', toggleImm);
    this.root.querySelector('#btn-exit-immersive')!.addEventListener('click', toggleImm);
    this.root.querySelector('#btn-fullscreen')!.addEventListener('click', () => this.cb.onToggleFullscreen());

    this.root.querySelector('#btn-filter')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ causticFilter: !settings.causticFilter });
    });
    this.root.querySelector('#btn-overhead')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ overheadSpot: !settings.overheadSpot });
    });
    this.root.querySelector('#btn-holes')!.addEventListener('click', () => {
      this.cb.onUpdateSettings({ showGridHoles: !settings.showGridHoles });
    });

    this.bindSlider('#sl-mono', '#val-mono', (v) => {
      this.cb.onUpdateLight({ monoWavelengthNm: v });
      return `${Math.round(v)} nm`;
    });
    this.bindSlider('#sl-lwidth', '#val-lwidth', (v) => {
      this.cb.onUpdateLight({ width: v });
      return v.toFixed(2);
    });
    this.bindSlider('#sl-lyaw', '#val-lyaw', (v) => {
      this.cb.onUpdateLight({ yaw: (v * Math.PI) / 180 });
      return `${Math.round(v)}°`;
    });
    this.bindSlider('#sl-lint', '#val-lint', (v) => {
      this.cb.onUpdateLight({ intensity: v });
      return v.toFixed(2);
    });
    this.bindSlider('#sl-disp', '#val-disp', (v) => {
      this.cb.onUpdateSettings({ dispersionBoost: v });
      return `${v.toFixed(2)}×`;
    });
    this.bindSlider('#sl-haze', '#val-haze', (v) => {
      this.cb.onUpdateSettings({ hazeDensity: v });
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
    const el = this.root.querySelector<HTMLInputElement>(sel);
    const valEl = this.root.querySelector<HTMLElement>(valSel);
    if (!el || !valEl) return;
    el.addEventListener('input', () => {
      valEl.textContent = onChange(parseFloat(el.value));
    });
  }

  renderSelectedSection(selected: OpticalObject | null): void {
    if (!selected) {
      this.selSectionEl.innerHTML = `
        <div class="sec-title"><span>当前选中元件</span></div>
        <div style="font-size:12px;color:var(--muted);line-height:1.5;">
          点击光学台上的任意棱镜、透镜、钻石或反射镜即可拖拽、旋转或切换光学材质。
        </div>
      `;
      return;
    }

    const deg = Math.round(((selected.yaw * 180) / Math.PI) % 360);
    const matBtns = (Object.keys(OPTICAL_MATERIALS) as OpticalMaterialId[])
      .map(
        (id) =>
          `<button class="seg-btn ${selected.materialId === id ? 'active' : ''}" data-mat="${id}">${OPTICAL_MATERIALS[id].name.split(' ')[0]}</button>`
      )
      .join('');

    this.selSectionEl.innerHTML = `
      <div class="sec-title">
        <span>选中: ${OBJ_LABELS[selected.type]}</span>
        <button class="seg-btn danger" id="btn-del-obj" style="padding:3px 9px;font-size:11px;">删除</button>
      </div>
      <div class="grid-2">${matBtns}</div>
      <div class="slider-row">
        <div class="slider-head"><span>旋转角度 (Q/E)</span><span id="val-oyaw">${deg}°</span></div>
        <input type="range" id="sl-oyaw" min="-180" max="180" step="1" value="${deg > 180 ? deg - 360 : deg < -180 ? deg + 360 : deg}" />
      </div>
      <div class="slider-row">
        <div class="slider-head"><span>元件尺寸</span><span id="val-orad">${selected.radius.toFixed(2)}</span></div>
        <input type="range" id="sl-orad" min="0.22" max="1.15" step="0.02" value="${selected.radius}" />
      </div>
    `;

    this.selSectionEl.querySelector('#btn-del-obj')!.addEventListener('click', () => this.cb.onDeleteSelected());
    this.selSectionEl.querySelectorAll<HTMLButtonElement>('[data-mat]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdateSelected({ materialId: b.dataset.mat as OpticalMaterialId }));
    });
    this.bindSlider('#sl-oyaw', '#val-oyaw', (v) => {
      this.cb.onUpdateSelected({ yaw: (v * Math.PI) / 180 });
      return `${Math.round(v)}°`;
    });
    this.bindSlider('#sl-orad', '#val-orad', (v) => {
      this.cb.onUpdateSelected({ radius: v });
      return v.toFixed(2);
    });
  }

  syncState(settings: HybridSettings, light: LightSource, selected: OpticalObject | null): void {
    this.bandsEl.textContent = `${settings.spectralBands}`;
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === settings.presetId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-spec]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.spec) === light.spectrumMode);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-bands]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.bands) === settings.spectralBands);
    });
    this.monoRowEl.style.display = light.spectrumMode === 3 ? 'flex' : 'none';

    this.root.querySelector('#btn-spin')?.classList.toggle('active', settings.autoSpinPrism);
    this.root.querySelector('#btn-orbit')?.classList.toggle('active', settings.autoOrbit);
    this.root.querySelector('#btn-filter')?.classList.toggle('active', settings.causticFilter);
    this.root.querySelector('#btn-overhead')?.classList.toggle('active', settings.overheadSpot);
    this.root.querySelector('#btn-holes')?.classList.toggle('active', settings.showGridHoles);

    const setVal = (id: string, valId: string, val: number, text: string) => {
      const inp = this.root.querySelector<HTMLInputElement>(id);
      const lbl = this.root.querySelector<HTMLElement>(valId);
      if (inp) inp.value = String(val);
      if (lbl) lbl.textContent = text;
    };
    setVal('#sl-lwidth', '#val-lwidth', light.width, light.width.toFixed(2));
    const lyawDeg = Math.round((light.yaw * 180) / Math.PI);
    setVal('#sl-lyaw', '#val-lyaw', lyawDeg, `${lyawDeg}°`);
    setVal('#sl-lint', '#val-lint', light.intensity, light.intensity.toFixed(2));
    setVal('#sl-disp', '#val-disp', settings.dispersionBoost, `${settings.dispersionBoost.toFixed(2)}×`);
    setVal('#sl-haze', '#val-haze', settings.hazeDensity, `${Math.round(settings.hazeDensity * 100)}%`);
    setVal('#sl-exp', '#val-exp', settings.exposure, settings.exposure.toFixed(2));
    setVal('#sl-bloom', '#val-bloom', settings.bloomStrength, `${Math.round(settings.bloomStrength * 100)}%`);

    this.renderSelectedSection(selected);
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
