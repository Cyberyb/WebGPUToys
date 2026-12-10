import { COMPOSE_WGSL, JFA_WGSL, PAINT_WGSL } from './shaders/paint_jfa.js';
import { RADIANCE_CASCADES_WGSL } from './shaders/cascades.js';
import { PRESENT_LUMEN_WGSL } from './shaders/present.js';
const MAX_ORBS = 32;
const NUM_CASCADES = 6;
const TOOL_TO_CODE = {
    neon: 0,
    wall: 1,
    bounce: 2,
    glass: 3,
    eraser: 4,
    orb: 0,
    torch: 0,
};
export class RadianceCascadesEngine {
    device;
    format;
    simW = 512;
    simH = 512;
    // Dynamic size-dependent GPU storage buffers
    paintEmitBuf;
    paintAlbedoBuf;
    frameEmitBuf;
    frameAlbedoBuf;
    jfaBufA;
    jfaBufB;
    sdfBuf;
    rcBufA;
    rcBufB;
    giBufA;
    giBufB;
    giPing = 0;
    // Fixed-size uniform & orb buffers
    strokeUniformBuf;
    composeUniformBuf;
    orbsBuf;
    jfaUniformBuf; // 10 dynamic-offset slots
    cascadeUniformBuf; // 7 dynamic-offset slots (6 cascades + resolve)
    presentUniformBuf;
    // Pipelines
    clearPaintPipe;
    stampStrokePipe;
    composePipe;
    jfaStepPipe;
    jfaToSdfPipe;
    rcTracePipe;
    rcResolvePipe;
    presentPipe;
    // Layouts
    paintLayout;
    composeLayout;
    jfaLayout;
    rcLayout;
    presentLayout;
    // BindGroups (rebuilt on resize)
    paintBG;
    composeBG;
    jfaBGsAtoB = [];
    jfaBGsBtoA = [];
    rcBGs = []; // [giPing][slot]
    resolveBGs = []; // [giPing]
    presentBGs = []; // [giPing]
    startTime = performance.now();
    constructor(device, format) {
        this.device = device;
        this.format = format;
        this.strokeUniformBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.composeUniformBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.orbsBuf = device.createBuffer({ size: MAX_ORBS * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        this.jfaUniformBuf = device.createBuffer({ size: 12 * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.cascadeUniformBuf = device.createBuffer({ size: 8 * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.presentUniformBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const paintMod = device.createShaderModule({ code: PAINT_WGSL });
        const compMod = device.createShaderModule({ code: COMPOSE_WGSL });
        const jfaMod = device.createShaderModule({ code: JFA_WGSL });
        const rcMod = device.createShaderModule({ code: RADIANCE_CASCADES_WGSL });
        const presMod = device.createShaderModule({ code: PRESENT_LUMEN_WGSL });
        this.paintLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const paintPipeLayout = device.createPipelineLayout({ bindGroupLayouts: [this.paintLayout] });
        this.clearPaintPipe = device.createComputePipeline({
            layout: paintPipeLayout,
            compute: { module: paintMod, entryPoint: 'clear_paint' },
        });
        this.stampStrokePipe = device.createComputePipeline({
            layout: paintPipeLayout,
            compute: { module: paintMod, entryPoint: 'stamp_stroke' },
        });
        this.composeLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        this.composePipe = device.createComputePipeline({
            layout: device.createPipelineLayout({ bindGroupLayouts: [this.composeLayout] }),
            compute: { module: compMod, entryPoint: 'compose_scene' },
        });
        this.jfaLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const jfaPipeLayout = device.createPipelineLayout({ bindGroupLayouts: [this.jfaLayout] });
        this.jfaStepPipe = device.createComputePipeline({
            layout: jfaPipeLayout,
            compute: { module: jfaMod, entryPoint: 'jfa_step' },
        });
        this.jfaToSdfPipe = device.createComputePipeline({
            layout: jfaPipeLayout,
            compute: { module: jfaMod, entryPoint: 'jfa_to_sdf' },
        });
        this.rcLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const rcPipeLayout = device.createPipelineLayout({ bindGroupLayouts: [this.rcLayout] });
        this.rcTracePipe = device.createComputePipeline({
            layout: rcPipeLayout,
            compute: { module: rcMod, entryPoint: 'rc_trace_merge' },
        });
        this.rcResolvePipe = device.createComputePipeline({
            layout: rcPipeLayout,
            compute: { module: rcMod, entryPoint: 'rc_resolve_gi' },
        });
        this.presentLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
                { binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
                { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
            ],
        });
        this.presentPipe = device.createRenderPipeline({
            layout: device.createPipelineLayout({ bindGroupLayouts: [this.presentLayout] }),
            vertex: { module: presMod, entryPoint: 'vs_present' },
            fragment: { module: presMod, entryPoint: 'fs_present', targets: [{ format }] },
            primitive: { topology: 'triangle-list' },
        });
        this.allocateGrid(512, 512);
    }
    resizeForAspect(aspect) {
        const targetH = 512;
        const rawW = Math.round((aspect * targetH) / 64) * 64;
        const targetW = Math.max(512, Math.min(896, rawW));
        if (targetW === this.simW && targetH === this.simH)
            return false;
        this.allocateGrid(targetW, targetH);
        return true;
    }
    allocateGrid(W, H) {
        this.paintEmitBuf?.destroy();
        this.paintAlbedoBuf?.destroy();
        this.frameEmitBuf?.destroy();
        this.frameAlbedoBuf?.destroy();
        this.jfaBufA?.destroy();
        this.jfaBufB?.destroy();
        this.sdfBuf?.destroy();
        this.rcBufA?.destroy();
        this.rcBufB?.destroy();
        this.giBufA?.destroy();
        this.giBufB?.destroy();
        this.simW = W;
        this.simH = H;
        const pixels = W * H;
        const vec4Bytes = pixels * 16;
        const mk = (size) => this.device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        this.paintEmitBuf = mk(vec4Bytes);
        this.paintAlbedoBuf = mk(vec4Bytes);
        this.frameEmitBuf = mk(vec4Bytes);
        this.frameAlbedoBuf = mk(vec4Bytes);
        this.jfaBufA = mk(pixels * 8);
        this.jfaBufB = mk(pixels * 8);
        this.sdfBuf = mk(pixels * 4);
        this.rcBufA = mk(vec4Bytes);
        this.rcBufB = mk(vec4Bytes);
        this.giBufA = mk(vec4Bytes);
        this.giBufB = mk(vec4Bytes);
        // Pre-populate static JFA step uniforms (10 steps: 512, 256, 128, 64, 32, 16, 8, 4, 2, 1 + 1 for to_sdf)
        const jfaSteps = [512, 256, 128, 64, 32, 16, 8, 4, 2, 1, 0];
        const jfaData = new Uint32Array((jfaSteps.length * 256) / 4);
        jfaSteps.forEach((step, idx) => {
            const base = (idx * 256) / 4;
            jfaData[base + 0] = W;
            jfaData[base + 1] = H;
            jfaData[base + 2] = step;
            jfaData[base + 3] = 0;
        });
        this.device.queue.writeBuffer(this.jfaUniformBuf, 0, jfaData);
        // Build bind groups
        this.paintBG = this.device.createBindGroup({
            layout: this.paintLayout,
            entries: [
                { binding: 0, resource: { buffer: this.strokeUniformBuf } },
                { binding: 1, resource: { buffer: this.paintEmitBuf } },
                { binding: 2, resource: { buffer: this.paintAlbedoBuf } },
            ],
        });
        this.composeBG = this.device.createBindGroup({
            layout: this.composeLayout,
            entries: [
                { binding: 0, resource: { buffer: this.composeUniformBuf } },
                { binding: 1, resource: { buffer: this.paintEmitBuf } },
                { binding: 2, resource: { buffer: this.paintAlbedoBuf } },
                { binding: 3, resource: { buffer: this.orbsBuf } },
                { binding: 4, resource: { buffer: this.frameEmitBuf } },
                { binding: 5, resource: { buffer: this.frameAlbedoBuf } },
                { binding: 6, resource: { buffer: this.jfaBufA } },
            ],
        });
        this.jfaBGsAtoB = [];
        this.jfaBGsBtoA = [];
        for (let i = 0; i < jfaSteps.length; i++) {
            this.jfaBGsAtoB.push(this.device.createBindGroup({
                layout: this.jfaLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.jfaUniformBuf, offset: i * 256, size: 16 } },
                    { binding: 1, resource: { buffer: this.jfaBufA } },
                    { binding: 2, resource: { buffer: this.jfaBufB } },
                    { binding: 3, resource: { buffer: this.sdfBuf } },
                ],
            }));
            this.jfaBGsBtoA.push(this.device.createBindGroup({
                layout: this.jfaLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.jfaUniformBuf, offset: i * 256, size: 16 } },
                    { binding: 1, resource: { buffer: this.jfaBufB } },
                    { binding: 2, resource: { buffer: this.jfaBufA } },
                    { binding: 3, resource: { buffer: this.sdfBuf } },
                ],
            }));
        }
        // Radiance cascade bind groups: for each giPing (0 or 1) and each cascade c = 5..0
        // c = 5 writes A (reads B), c = 4 writes B (reads A), ..., c = 0 writes B (reads A)!
        this.rcBGs = [[], []];
        this.resolveBGs = [];
        this.presentBGs = [];
        for (let ping = 0; ping < 2; ping++) {
            const prevGI = ping === 0 ? this.giBufA : this.giBufB;
            const currGI = ping === 0 ? this.giBufB : this.giBufA;
            for (let c = 0; c < NUM_CASCADES; c++) {
                const writeToA = c % 2 === 1; // c=5->A, c=4->B, c=3->A, c=2->B, c=1->A, c=0->B
                this.rcBGs[ping].push(this.device.createBindGroup({
                    layout: this.rcLayout,
                    entries: [
                        { binding: 0, resource: { buffer: this.cascadeUniformBuf, offset: c * 256, size: 32 } },
                        { binding: 1, resource: { buffer: this.frameEmitBuf } },
                        { binding: 2, resource: { buffer: this.frameAlbedoBuf } },
                        { binding: 3, resource: { buffer: this.sdfBuf } },
                        { binding: 4, resource: { buffer: prevGI } },
                        { binding: 5, resource: { buffer: writeToA ? this.rcBufB : this.rcBufA } },
                        { binding: 6, resource: { buffer: writeToA ? this.rcBufA : this.rcBufB } },
                    ],
                }));
            }
            // Resolve reads cascade 0 result (in rcBufB!) and writes into currGI
            this.resolveBGs.push(this.device.createBindGroup({
                layout: this.rcLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.cascadeUniformBuf, offset: 0, size: 32 } },
                    { binding: 1, resource: { buffer: this.frameEmitBuf } },
                    { binding: 2, resource: { buffer: this.frameAlbedoBuf } },
                    { binding: 3, resource: { buffer: this.sdfBuf } },
                    { binding: 4, resource: { buffer: prevGI } },
                    { binding: 5, resource: { buffer: this.rcBufB } },
                    { binding: 6, resource: { buffer: currGI } },
                ],
            }));
            this.presentBGs.push(this.device.createBindGroup({
                layout: this.presentLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.presentUniformBuf } },
                    { binding: 1, resource: { buffer: currGI } },
                    { binding: 2, resource: { buffer: this.frameEmitBuf } },
                    { binding: 3, resource: { buffer: this.frameAlbedoBuf } },
                    { binding: 4, resource: { buffer: this.sdfBuf } },
                ],
            }));
        }
    }
    clearPaint() {
        const data = new Float32Array(16);
        data[10] = this.simW;
        data[11] = this.simH;
        this.device.queue.writeBuffer(this.strokeUniformBuf, 0, data);
        const enc = this.device.createCommandEncoder();
        const pass = enc.beginComputePass();
        pass.setPipeline(this.clearPaintPipe);
        pass.setBindGroup(0, this.paintBG);
        pass.dispatchWorkgroups(Math.ceil(this.simW / 8), Math.ceil(this.simH / 8));
        pass.end();
        this.device.queue.submit([enc.finish()]);
    }
    stampStroke(s) {
        const data = new Float32Array(16);
        data[0] = s.x0 * this.simW;
        data[1] = s.y0 * this.simH;
        data[2] = s.x1 * this.simW;
        data[3] = s.y1 * this.simH;
        data[4] = s.rgb[0];
        data[5] = s.rgb[1];
        data[6] = s.rgb[2];
        data[7] = s.intensity;
        data[8] = s.radius * this.simH;
        data[9] = TOOL_TO_CODE[s.tool];
        data[10] = this.simW;
        data[11] = this.simH;
        this.device.queue.writeBuffer(this.strokeUniformBuf, 0, data);
        const enc = this.device.createCommandEncoder();
        const pass = enc.beginComputePass();
        pass.setPipeline(this.stampStrokePipe);
        pass.setBindGroup(0, this.paintBG);
        pass.dispatchWorkgroups(Math.ceil(this.simW / 8), Math.ceil(this.simH / 8));
        pass.end();
        this.device.queue.submit([enc.finish()]);
    }
    rebuildPaintFromStrokes(strokes) {
        this.clearPaint();
        for (const s of strokes) {
            this.stampStroke(s);
        }
    }
    renderFrame(targetTexture, orbs, settings, cursor) {
        const W = this.simW;
        const H = this.simH;
        const wgX = Math.ceil(W / 8);
        const wgY = Math.ceil(H / 8);
        // 1. Upload active orbs
        const orbCount = Math.min(orbs.length, MAX_ORBS);
        const orbData = new Float32Array(MAX_ORBS * 8);
        for (let i = 0; i < orbCount; i++) {
            const o = orbs[i];
            const b = i * 8;
            orbData[b + 0] = o.x * W;
            orbData[b + 1] = o.y * H;
            orbData[b + 2] = o.radius;
            orbData[b + 3] = o.intensity;
            orbData[b + 4] = o.rgb[0];
            orbData[b + 5] = o.rgb[1];
            orbData[b + 6] = o.rgb[2];
            orbData[b + 7] = 0;
        }
        this.device.queue.writeBuffer(this.orbsBuf, 0, orbData);
        // 2. Upload compose uniforms
        const compBuf = new ArrayBuffer(64);
        const compU32 = new Uint32Array(compBuf);
        const compF32 = new Float32Array(compBuf);
        compU32[0] = W;
        compU32[1] = H;
        compU32[2] = orbCount;
        compU32[3] = cursor.torchActive ? 1 : 0;
        compF32[4] = cursor.u * W;
        compF32[5] = cursor.v * H;
        compF32[6] = Math.max(8, settings.brushRadius * 1.1);
        compF32[7] = settings.lightIntensity * 1.15;
        compF32[8] = cursor.rgb[0];
        compF32[9] = cursor.rgb[1];
        compF32[10] = cursor.rgb[2];
        this.device.queue.writeBuffer(this.composeUniformBuf, 0, compBuf);
        // 3. Upload Cascade uniforms (6 cascades packed at 256-byte stride)
        const cascBuf = new ArrayBuffer(NUM_CASCADES * 256);
        const cascU32 = new Uint32Array(cascBuf);
        const cascF32 = new Float32Array(cascBuf);
        for (let c = 0; c < NUM_CASCADES; c++) {
            const base = (c * 256) / 4;
            cascU32[base + 0] = W;
            cascU32[base + 1] = H;
            cascU32[base + 2] = c;
            cascU32[base + 3] = NUM_CASCADES;
            cascF32[base + 4] = 2.0; // base interval length
            cascF32[base + 5] = settings.multiBounce ? 1.0 : 0.0;
            cascF32[base + 6] = settings.bounceStrength;
            cascF32[base + 7] = settings.ambientSky ? 1.0 : 0.0;
        }
        this.device.queue.writeBuffer(this.cascadeUniformBuf, 0, cascBuf);
        // 4. Upload Present uniforms
        const presBuf = new ArrayBuffer(64);
        const presU32 = new Uint32Array(presBuf);
        const presF32 = new Float32Array(presBuf);
        presU32[0] = W;
        presU32[1] = H;
        presU32[2] = settings.showSdfDebug ? 1 : 0;
        presU32[3] = 0;
        presF32[4] = settings.exposure;
        presF32[5] = settings.bloomStrength;
        presF32[6] = (performance.now() - this.startTime) * 0.001;
        presF32[7] = cursor.visible ? 1.0 : 0.0;
        presF32[8] = cursor.u;
        presF32[9] = cursor.v;
        presF32[10] = settings.brushRadius / H;
        presF32[11] = TOOL_TO_CODE[settings.tool];
        presF32[12] = cursor.rgb[0];
        presF32[13] = cursor.rgb[1];
        presF32[14] = cursor.rgb[2];
        this.device.queue.writeBuffer(this.presentUniformBuf, 0, presBuf);
        const enc = this.device.createCommandEncoder();
        const cPass = enc.beginComputePass();
        // Stage A: Compose scene & seed JFA into jfaBufA
        cPass.setPipeline(this.composePipe);
        cPass.setBindGroup(0, this.composeBG);
        cPass.dispatchWorkgroups(wgX, wgY);
        // Stage B: Jump Flooding Algorithm (10 passes: 512 -> 1) -> exact Euclidean SDF!
        // Even number of steps (10) means final seeds land back in jfaBufA!
        cPass.setPipeline(this.jfaStepPipe);
        for (let i = 0; i < 10; i++) {
            cPass.setBindGroup(0, i % 2 === 0 ? this.jfaBGsAtoB[i] : this.jfaBGsBtoA[i]);
            cPass.dispatchWorkgroups(wgX, wgY);
        }
        cPass.setPipeline(this.jfaToSdfPipe);
        cPass.setBindGroup(0, this.jfaBGsAtoB[10]);
        cPass.dispatchWorkgroups(wgX, wgY);
        // Stage C: Radiance Cascades top-down tracing & bilinear merging (c = 5 -> 0)
        const ping = this.giPing;
        cPass.setPipeline(this.rcTracePipe);
        for (let c = NUM_CASCADES - 1; c >= 0; c--) {
            cPass.setBindGroup(0, this.rcBGs[ping][c]);
            cPass.dispatchWorkgroups(wgX, wgY);
        }
        // Stage D: Resolve Cascade 0 probes to full simW x simH GI buffer
        cPass.setPipeline(this.rcResolvePipe);
        cPass.setBindGroup(0, this.resolveBGs[ping]);
        cPass.dispatchWorkgroups(wgX, wgY);
        cPass.end();
        // Stage E: Render final tone-mapped HDR GI + bevelled surfaces + optical bloom
        const rPass = enc.beginRenderPass({
            colorAttachments: [
                {
                    view: targetTexture.createView(),
                    clearValue: { r: 0.01, g: 0.012, b: 0.018, a: 1.0 },
                    loadOp: 'clear',
                    storeOp: 'store',
                },
            ],
        });
        rPass.setPipeline(this.presentPipe);
        rPass.setBindGroup(0, this.presentBGs[ping]);
        rPass.draw(3);
        rPass.end();
        this.device.queue.submit([enc.finish()]);
        this.giPing = 1 - this.giPing;
    }
}
//# sourceMappingURL=engine.js.map