import { BENCH_PRESETS, OPTICAL_MATERIALS } from './presets.js';
import type {
  BenchSettings,
  LightSource,
  ObjType,
  OpticalMaterialId,
  OpticalObject,
  SpectrumMode,
} from './types.js';

export interface BenchUICallbacks {
  onSelectPreset: (presetId: string) => void;
  onAddObject: (type: ObjType) => void;
  onUpdateSelected: (partial: Partial<OpticalObject>) => void;
  onDeleteSelected: () => void;
  onUpdateLight: (partial: Partial<LightSource>) => void;
  onUpdateSettings: (partial: Partial<BenchSettings>) => void;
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

export class OpticalBenchUI {
  private root: HTMLElement;
  private cb: BenchUICallbacks;
  private drawerOpen = true;
  private isTopView = false;

  private fpsEl!: HTMLElement;
  private sppEl!: HTMLElement;
  private photonsEl!: HTMLElement;
  private selSectionEl!: HTMLElement;
  private monoRowEl!: HTMLElement;

  constructor(
    root: HTMLElement,
    settings: BenchSettings,
    light: LightSource,
    selected: OpticalObject | null,
    cb: BenchUICallbacks
  ) {
    this.root = root;
    this.cb = cb;
    this.buildDOM(settings, light, selected);
  }

  private buildDOM(settings: BenchSettings, light: LightSource, selected: OpticalObject | null): void {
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
            <span class="brand-mark">PRISMA</span>
            <span class="brand-sub">WebGPU 实时光谱路径追踪暗室</span>
          </div>
          <div class="telemetry-pill">
            <span class="spec-bar"></span>
            <span><strong id="tel-fps">60</strong> FPS</span>
            <span>·</span>
            <span><strong id="tel-spp">1</strong> SPP</span>
            <span>·</span>
            <span>光子 <strong id="tel-photons">0.1M</strong></span>
          </div>
        </div>

        <div class="top-actions">
          <div class="dock-card strip" style="padding:4px 6px;border-radius:999px;">${presetButtons}</div>
          <button class="pill-btn" id="btn-camview">俯视光路</button>
          <button class="pill-btn active" id="btn-inspector">光学面板</button>
          <button class="pill-btn" id="btn-tech">技术原理</button>
          <button class="pill-btn" id="btn-immersive">沉浸</button>
          <button class="pill-btn" id="btn-fullscreen">全屏</button>
        </div>
      </div>

      <div class="tech-backdrop" id="tech-backdrop" role="dialog" aria-modal="true" aria-label="技术背景介绍">
        <div class="tech-modal">
          <div class="tech-head">
            <div>
              <h2>PRISMA · 图形学理论与 WebGPU 工程背景</h2>
              <span>双通道混合光谱渲染 · Cauchy 物理色散 · 2100 万光子焦散映射</span>
            </div>
            <button class="tech-close" id="btn-tech-close" aria-label="关闭">&times;</button>
          </div>
          <div class="tech-body">
            <div class="tech-block">
              <h3>一、光谱光学与渲染理论</h3>
              <ul>
                <li><strong>为何需要混合路径追踪（LSDE / SDS 焦散难题）</strong>：在经典单向路径追踪中，从相机出发的光线击中漫反射桌面后，几乎不可能恰好穿过玻璃折射并命中极窄的准直狭缝光源（即 <code>L→S→D→E</code> 焦散路径），导致纯路径追踪渲染棱镜彩虹和钻石焦散时噪点极大、极难收敛。本项目采用 <strong>光源端正向光子追踪 + 相机端渐进路径追踪</strong> 的混合架构，从根本上攻克实时焦散难题。</li>
                <li><strong>真实物理光谱与 Cauchy 色散</strong>：并非简单的 RGB 三通道偏移，而是对每条光子与相机射线按真实波长 <code>λ ∈ [390, 700] nm</code> 采样，依据 <strong>Cauchy 色散方程</strong> <code>n(λ) = A + B / λ²</code> 计算波长依赖折射率，严格求解 Snell 折射、精确 Dielectric Fresnel 与全内反射（TIR），最后通过 Wyman–Sloan–Shirley 解析 <strong>CIE 1931 色匹配函数</strong> 将光谱积分回线性 sRGB。</li>
              </ul>
            </div>

            <div class="tech-block">
              <h3>二、WebGPU Compute 工程架构</h3>
              <ul>
                <li><strong>GPU 原子光子与暗室体积光路 Splatting</strong>：Compute Pass 1 每帧并行发射 <code>131,072</code> 条光谱光子（累计至 <code>2,100 万</code> 光子），顶置焦散聚光灯采用<strong>面向光学元件的重要性采样</strong>避免浪费算力，光路采用随机相位抖动步进消除条纹伪影，并通过 <code>atomicAdd</code> 定点原子累加写入 <code>1024×1024</code> 体积光束图与 <code>512×512</code> 桌面焦散图（读取时配 3×3 高斯平滑消除彩点噪斑）。</li>
                <li><strong>全解析 3D 光学几何求交（零多边形面片）</strong>：三棱镜（5 平面凸多面体）、双凸球面透镜（双球体精确 CSG 交集）、18 面切工钻石、水晶球体、圆柱与前表面平面镜全部使用数学解析求交，保证曲率、焦距与棱边法线绝对锋利无近似误差。</li>
                <li><strong>渐进式 3D 路径追踪与 HDR 泛光</strong>：Compute Pass 2 执行 Hero Wavelength 多弹射路径追踪并累积至 <code>rgba32float</code> 缓冲（拖拽元件或旋转镜头即时重算，松手不到 1 秒收敛至上千 SPP），最终经多环光学 Bloom 与 ACES Filmic 色调映射呈现。</li>
              </ul>
              <div class="tech-pipeline">
                <span class="tech-stage">131K 光谱光子追踪</span><span class="tech-arrow">→</span>
                <span class="tech-stage">原子焦散图 + 暗室光路图</span><span class="tech-arrow">→</span>
                <span class="tech-stage">渐进 3D 光谱路径追踪</span><span class="tech-arrow">→</span>
                <span class="tech-stage">HDR 光学泛光 + ACES</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <aside class="inspector" id="inspector">
        <div class="sec" id="sel-section"></div>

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

          <div class="grid-2">
            <button class="seg-btn ${settings.overheadSpot ? 'active' : ''}" id="btn-overhead">顶置焦散聚光</button>
            <button class="seg-btn ${settings.showGridHoles ? 'active' : ''}" id="btn-holes">M6 光学台孔阵</button>
          </div>
        </div>

        <div class="sec">
          <div class="sec-title"><span>暗室光学渲染</span></div>
          <div class="slider-row">
            <div class="slider-head"><span>色散倍率 (Cauchy B)</span><span id="val-disp">${settings.dispersionBoost.toFixed(2)}×</span></div>
            <input type="range" id="sl-disp" min="0.4" max="2.8" step="0.05" value="${settings.dispersionBoost}" />
          </div>
          <div class="slider-row">
            <div class="slider-head"><span>暗室烟雾 (光路可见度)</span><span id="val-haze">${Math.round(settings.hazeDensity * 100)}%</span></div>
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
        </div>
      </aside>

      <div class="hint-pill">
        左键拖拽光学元件或灯头移动位置 · Shift+左键或 Q/E 旋转元件 · 拖拽空白/右键旋转镜头 · 滚轮缩放
      </div>

      <div class="bottom-dock">
        <div class="dock-card strip">${addButtons}</div>
      </div>

      <button class="pill-btn exit-immersive" id="btn-exit-immersive">退出沉浸</button>
    `;

    this.fpsEl = this.root.querySelector('#tel-fps')!;
    this.sppEl = this.root.querySelector('#tel-spp')!;
    this.photonsEl = this.root.querySelector('#tel-photons')!;
    this.selSectionEl = this.root.querySelector('#sel-section')!;
    this.monoRowEl = this.root.querySelector('#mono-row')!;

    this.renderSelectedSection(selected);
    this.bindGlobalEvents(settings, light);
  }

  private bindGlobalEvents(settings: BenchSettings, light: LightSource): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onSelectPreset(b.dataset.preset!));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-add]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onAddObject(b.dataset.add as ObjType));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-spec]').forEach((b) => {
      b.addEventListener('click', () => {
        const mode = Number(b.dataset.spec) as SpectrumMode;
        this.cb.onUpdateLight({ spectrumMode: mode });
      });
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
          点击光学台上的任意棱镜、透镜、钻石或反射镜即可拖拽、旋转或更换光学材质。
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
      <div class="slider-row">
        <div class="slider-head"><span>表面磨砂粗糙度</span><span id="val-orough">${Math.round(selected.roughness * 100)}%</span></div>
        <input type="range" id="sl-orough" min="0" max="0.22" step="0.005" value="${selected.roughness}" />
      </div>
    `;

    this.selSectionEl.querySelector('#btn-del-obj')!.addEventListener('click', () => this.cb.onDeleteSelected());
    this.selSectionEl.querySelectorAll<HTMLButtonElement>('[data-mat]').forEach((b) => {
      b.addEventListener('click', () => {
        const matId = b.dataset.mat as OpticalMaterialId;
        this.cb.onUpdateSelected({
          materialId: matId,
          roughness: OPTICAL_MATERIALS[matId].roughness,
        });
      });
    });

    this.bindSlider('#sl-oyaw', '#val-oyaw', (v) => {
      this.cb.onUpdateSelected({ yaw: (v * Math.PI) / 180 });
      return `${Math.round(v)}°`;
    });
    this.bindSlider('#sl-orad', '#val-orad', (v) => {
      this.cb.onUpdateSelected({ radius: v });
      return v.toFixed(2);
    });
    this.bindSlider('#sl-orough', '#val-orough', (v) => {
      this.cb.onUpdateSelected({ roughness: v });
      return `${Math.round(v * 100)}%`;
    });
  }

  syncState(settings: BenchSettings, light: LightSource, selected: OpticalObject | null): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === settings.presetId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-spec]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.spec) === light.spectrumMode);
    });
    this.monoRowEl.style.display = light.spectrumMode === 3 ? 'flex' : 'none';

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

  updateTelemetry(fps: number, spp: number, photonsM: number): void {
    this.fpsEl.textContent = `${Math.round(fps)}`;
    this.sppEl.textContent = `${spp}`;
    this.photonsEl.textContent = `${photonsM.toFixed(1)}M`;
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
