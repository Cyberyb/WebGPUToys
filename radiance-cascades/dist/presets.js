export const COLOR_SWATCHES = [
    { id: 'cyan', name: '赛博青', hex: '#22d3ee', rgb: [0.12, 0.85, 1.0] },
    { id: 'magenta', name: '霓虹玫红', hex: '#f43f8e', rgb: [1.0, 0.16, 0.54] },
    { id: 'amber', name: '暖琥珀', hex: '#fb923c', rgb: [1.0, 0.56, 0.14] },
    { id: 'emerald', name: '翡翠绿', hex: '#34d399', rgb: [0.14, 0.95, 0.58] },
    { id: 'violet', name: '电光紫', hex: '#a78bfa', rgb: [0.58, 0.34, 1.0] },
    { id: 'sun', name: '纯净白光', hex: '#fff5e4', rgb: [1.0, 0.95, 0.86] },
    { id: 'coral', name: '珊瑚红', hex: '#ff5252', rgb: [1.0, 0.24, 0.22] },
    { id: 'cobalt', name: '钴蓝', hex: '#3b82f6', rgb: [0.18, 0.46, 1.0] },
];
export function getSwatch(id) {
    return COLOR_SWATCHES.find((s) => s.id === id) ?? COLOR_SWATCHES[0];
}
export function hslToRgb(h, s, l) {
    const hue = ((h % 1) + 1) % 1;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
        let tt = t;
        if (tt < 0)
            tt += 1;
        if (tt > 1)
            tt -= 1;
        if (tt < 1 / 6)
            return p + (q - p) * 6 * tt;
        if (tt < 1 / 2)
            return q;
        if (tt < 2 / 3)
            return p + (q - p) * (2 / 3 - tt) * 6;
        return p;
    };
    return [f(hue + 1 / 3), f(hue), f(hue - 1 / 3)];
}
export const SCENE_PRESETS = [
    {
        id: 'cyber-gallery',
        name: '赛博光影回廊',
        subtitle: '黑曜石回廊、彩绘玻璃隔断、高亮度霓虹灯管与漫反射彩墙多弹射 GI',
        ambientSky: false,
        gravity: false,
        strokes: [
            // Architectural obsidian corridor walls with dramatic light slits
            { x0: 0.26, y0: 0.16, x1: 0.26, y1: 0.43, radius: 0.015, tool: 'wall', rgb: [0.15, 0.18, 0.22], intensity: 1 },
            { x0: 0.26, y0: 0.57, x1: 0.26, y1: 0.84, radius: 0.015, tool: 'wall', rgb: [0.15, 0.18, 0.22], intensity: 1 },
            { x0: 0.52, y0: 0.24, x1: 0.52, y1: 0.60, radius: 0.015, tool: 'wall', rgb: [0.15, 0.18, 0.22], intensity: 1 },
            { x0: 0.52, y0: 0.72, x1: 0.76, y1: 0.72, radius: 0.015, tool: 'bounce', rgb: [0.95, 0.86, 0.76], intensity: 1 },
            { x0: 0.74, y0: 0.18, x1: 0.74, y1: 0.52, radius: 0.015, tool: 'wall', rgb: [0.15, 0.18, 0.22], intensity: 1 },
            // Central translucent stained-glass filters!
            { x0: 0.39, y0: 0.28, x1: 0.39, y1: 0.48, radius: 0.016, tool: 'glass', rgb: [0.12, 0.92, 0.98], intensity: 1 },
            { x0: 0.39, y0: 0.52, x1: 0.39, y1: 0.72, radius: 0.016, tool: 'glass', rgb: [1.0, 0.20, 0.56], intensity: 1 },
            // Diffuse matte coral & ivory bounce pillars to showcase Multi-Bounce GI color bleed!
            { x0: 0.62, y0: 0.24, x1: 0.68, y1: 0.24, radius: 0.018, tool: 'bounce', rgb: [1.0, 0.42, 0.34], intensity: 1 },
            { x0: 0.62, y0: 0.44, x1: 0.62, y1: 0.56, radius: 0.016, tool: 'bounce', rgb: [0.92, 0.95, 1.0], intensity: 1 },
            // Blazing neon light bars
            { x0: 0.12, y0: 0.24, x1: 0.12, y1: 0.76, radius: 0.015, tool: 'neon', rgb: [1.0, 0.94, 0.84], intensity: 4.8 },
            { x0: 0.85, y0: 0.25, x1: 0.85, y1: 0.50, radius: 0.015, tool: 'neon', rgb: [0.12, 0.85, 1.0], intensity: 4.6 },
            { x0: 0.82, y0: 0.64, x1: 0.90, y1: 0.78, radius: 0.015, tool: 'neon', rgb: [1.0, 0.18, 0.54], intensity: 4.8 },
            { x0: 0.33, y0: 0.85, x1: 0.47, y1: 0.85, radius: 0.014, tool: 'neon', rgb: [1.0, 0.56, 0.14], intensity: 4.2 },
        ],
        orbs: [
            { x: 0.45, y: 0.34, vx: 0.08, vy: 0.06, radius: 8, rgb: [0.14, 0.95, 0.58], intensity: 5.5 },
            { x: 0.63, y: 0.62, vx: -0.07, vy: 0.09, radius: 8, rgb: [1.0, 0.62, 0.18], intensity: 5.5 },
            { x: 0.32, y: 0.50, vx: 0.05, vy: -0.08, radius: 7, rgb: [0.62, 0.38, 1.0], intensity: 5.5 },
        ],
    },
    {
        id: 'stained-cathedral',
        name: '彩绘玻璃教堂',
        subtitle: '炽热金色日光穿透红、绿、青、紫彩绘玻璃拱窗，投射丝滑彩色软阴影',
        ambientSky: false,
        gravity: false,
        strokes: [
            // Bright sun beam emitter along top-left arc
            { x0: 0.10, y0: 0.14, x1: 0.10, y1: 0.86, radius: 0.022, tool: 'neon', rgb: [1.0, 0.96, 0.88], intensity: 6.2 },
            // Cathedral stone window mullions (dark walls with stained glass panes between them!)
            { x0: 0.30, y0: 0.05, x1: 0.30, y1: 0.15, radius: 0.016, tool: 'wall', rgb: [0.12, 0.14, 0.18], intensity: 1 },
            { x0: 0.30, y0: 0.17, x1: 0.30, y1: 0.31, radius: 0.018, tool: 'glass', rgb: [1.0, 0.16, 0.24], intensity: 1 },
            { x0: 0.30, y0: 0.33, x1: 0.30, y1: 0.38, radius: 0.016, tool: 'wall', rgb: [0.12, 0.14, 0.18], intensity: 1 },
            { x0: 0.30, y0: 0.40, x1: 0.30, y1: 0.54, radius: 0.018, tool: 'glass', rgb: [1.0, 0.68, 0.10], intensity: 1 },
            { x0: 0.30, y0: 0.56, x1: 0.30, y1: 0.61, radius: 0.016, tool: 'wall', rgb: [0.12, 0.14, 0.18], intensity: 1 },
            { x0: 0.30, y0: 0.63, x1: 0.30, y1: 0.77, radius: 0.018, tool: 'glass', rgb: [0.12, 0.90, 0.98], intensity: 1 },
            { x0: 0.30, y0: 0.79, x1: 0.30, y1: 0.95, radius: 0.016, tool: 'wall', rgb: [0.12, 0.14, 0.18], intensity: 1 },
            // Secondary violet glass & stone colonnade pillars
            { x0: 0.54, y0: 0.24, x1: 0.54, y1: 0.30, radius: 0.022, tool: 'bounce', rgb: [0.95, 0.94, 0.92], intensity: 1 },
            { x0: 0.54, y0: 0.47, x1: 0.54, y1: 0.53, radius: 0.022, tool: 'bounce', rgb: [0.95, 0.94, 0.92], intensity: 1 },
            { x0: 0.54, y0: 0.70, x1: 0.54, y1: 0.76, radius: 0.022, tool: 'bounce', rgb: [0.95, 0.94, 0.92], intensity: 1 },
            { x0: 0.76, y0: 0.32, x1: 0.76, y1: 0.68, radius: 0.020, tool: 'bounce', rgb: [0.92, 0.94, 0.98], intensity: 1 },
        ],
        orbs: [
            { x: 0.65, y: 0.50, vx: 0.04, vy: -0.09, radius: 7, rgb: [0.72, 0.42, 1.0], intensity: 4.5 },
        ],
    },
    {
        id: 'shadow-slits',
        name: '双缝暗室与柔影迷宫',
        subtitle: '精密窄缝与多层障碍墙，验证 Radiance Cascades 零振铃软半影',
        ambientSky: false,
        gravity: false,
        strokes: [
            // Dual slit barrier
            { x0: 0.36, y0: 0.08, x1: 0.36, y1: 0.38, radius: 0.013, tool: 'wall', rgb: [0.1, 0.12, 0.16], intensity: 1 },
            { x0: 0.36, y0: 0.44, x1: 0.36, y1: 0.56, radius: 0.013, tool: 'wall', rgb: [0.1, 0.12, 0.16], intensity: 1 },
            { x0: 0.36, y0: 0.62, x1: 0.36, y1: 0.92, radius: 0.013, tool: 'wall', rgb: [0.1, 0.12, 0.16], intensity: 1 },
            // Angled bounce reflectors on the right
            { x0: 0.68, y0: 0.18, x1: 0.80, y1: 0.38, radius: 0.016, tool: 'bounce', rgb: [0.98, 0.92, 0.85], intensity: 1 },
            { x0: 0.68, y0: 0.82, x1: 0.80, y1: 0.62, radius: 0.016, tool: 'bounce', rgb: [0.85, 0.95, 1.0], intensity: 1 },
            // Central tiny diamond blocker casting sharp overlapping umbra & penumbra
            { x0: 0.54, y0: 0.46, x1: 0.54, y1: 0.54, radius: 0.018, tool: 'wall', rgb: [0.1, 0.12, 0.16], intensity: 1 },
            // Dual complementary neon emitters on the left
            { x0: 0.18, y0: 0.28, x1: 0.18, y1: 0.40, radius: 0.016, tool: 'neon', rgb: [0.12, 0.85, 1.0], intensity: 5.5 },
            { x0: 0.18, y0: 0.60, x1: 0.18, y1: 0.72, radius: 0.016, tool: 'neon', rgb: [1.0, 0.42, 0.16], intensity: 5.5 },
        ],
        orbs: [],
    },
    {
        id: 'orb-pinball',
        name: '霓虹弹珠光场',
        subtitle: '重力弹跳发光物理球群在黑曜石与彩玻障碍间飞驰，生成动态交响光影',
        ambientSky: true,
        gravity: true,
        strokes: [
            // Pinball platforms & bumpers
            { x0: 0.18, y0: 0.36, x1: 0.38, y1: 0.44, radius: 0.015, tool: 'wall', rgb: [0.15, 0.18, 0.22], intensity: 1 },
            { x0: 0.62, y0: 0.44, x1: 0.82, y1: 0.36, radius: 0.015, tool: 'wall', rgb: [0.15, 0.18, 0.22], intensity: 1 },
            { x0: 0.35, y0: 0.68, x1: 0.65, y1: 0.68, radius: 0.016, tool: 'bounce', rgb: [0.95, 0.92, 0.88], intensity: 1 },
            { x0: 0.50, y0: 0.26, x1: 0.50, y1: 0.26, radius: 0.032, tool: 'glass', rgb: [0.18, 0.92, 0.98], intensity: 1 },
            { x0: 0.24, y0: 0.66, x1: 0.24, y1: 0.66, radius: 0.028, tool: 'wall', rgb: [0.15, 0.18, 0.22], intensity: 1 },
            { x0: 0.76, y0: 0.66, x1: 0.76, y1: 0.66, radius: 0.028, tool: 'wall', rgb: [0.15, 0.18, 0.22], intensity: 1 },
        ],
        orbs: [
            { x: 0.28, y: 0.18, vx: 0.18, vy: 0.05, radius: 9, rgb: [0.12, 0.85, 1.0], intensity: 5.5 },
            { x: 0.42, y: 0.14, vx: -0.14, vy: 0.08, radius: 9, rgb: [1.0, 0.18, 0.54], intensity: 5.5 },
            { x: 0.58, y: 0.16, vx: 0.16, vy: 0.03, radius: 9, rgb: [1.0, 0.58, 0.14], intensity: 5.5 },
            { x: 0.72, y: 0.20, vx: -0.19, vy: 0.06, radius: 9, rgb: [0.16, 0.95, 0.58], intensity: 5.5 },
            { x: 0.50, y: 0.52, vx: 0.22, vy: -0.15, radius: 8, rgb: [0.64, 0.36, 1.0], intensity: 5.8 },
            { x: 0.30, y: 0.55, vx: 0.15, vy: -0.22, radius: 8, rgb: [1.0, 0.94, 0.82], intensity: 5.0 },
        ],
    },
    {
        id: 'blank',
        name: '空白暗室画板',
        subtitle: '纯净暗室，自由绘制霓虹灯管、黑曜石遮挡墙与彩绘玻璃',
        ambientSky: false,
        gravity: false,
        strokes: [],
        orbs: [],
    },
];
export const DEFAULT_SETTINGS = {
    presetId: 'cyber-gallery',
    tool: 'neon',
    colorId: 'cyan',
    rainbowBrush: false,
    brushRadius: 9,
    lightIntensity: 3.8,
    multiBounce: true,
    bounceStrength: 0.78,
    ambientSky: false,
    gravity: false,
    orbsPaused: false,
    exposure: 0.85,
    bloomStrength: 0.42,
    showSdfDebug: false,
    immersive: false,
};
//# sourceMappingURL=presets.js.map