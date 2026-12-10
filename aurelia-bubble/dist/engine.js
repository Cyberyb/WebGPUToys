import { FLUID_ADVECT_WGSL, FLUID_INIT_WGSL, FLUID_PRESSURE_WGSL, FLUID_VORTICITY_WGSL, } from './shaders/fluid.js';
import { BUBBLE_RENDER_WGSL } from './shaders/bubble.js';
import { getBubblePreset } from './presets.js';
export const FLUID_W = 512;
export const FLUID_H = 256;
const TOOL_CODE = {
    blow: 0,
    poke: 1,
    inject: 2,
    orbit: 3,
};
export class AureliaEngine {
    device;
    stateBufA;
    stateBufB;
    curlBuf;
    divBuf;
    pressureBufA;
    pressureBufB;
    fluidUniformBuf;
    renderUniformBuf;
    initPipe;
    advectPipe;
    curlPipe;
    vortPipe;
    divPipe;
    jacobiPipe;
    projectPipe;
    renderPipe;
    initBG;
    advectAtoB;
    vortBtoA;
    divA;
    jacobiAtoB;
    jacobiBtoA;
    projectAtoB;
    renderBG_A;
    renderBG_B;
    startTime = performance.now();
    seedCounter = 1.0;
    currentStateInB = false;
    constructor(device, format) {
        this.device = device;
        const cells = FLUID_W * FLUID_H;
        const mk = (bytes) => device.createBuffer({
            size: bytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        });
        this.stateBufA = mk(cells * 16);
        this.stateBufB = mk(cells * 16);
        this.curlBuf = mk(cells * 4);
        this.divBuf = mk(cells * 4);
        this.pressureBufA = mk(cells * 4);
        this.pressureBufB = mk(cells * 4);
        this.fluidUniformBuf = device.createBuffer({
            size: 64,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        // BubbleUniforms: 9 vec4 + 6 vec4 + 6 vec4 = 21 vec4 = 336 bytes
        this.renderUniformBuf = device.createBuffer({
            size: 352,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const initMod = device.createShaderModule({ code: FLUID_INIT_WGSL });
        const advMod = device.createShaderModule({ code: FLUID_ADVECT_WGSL });
        const vortMod = device.createShaderModule({ code: FLUID_VORTICITY_WGSL });
        const presMod = device.createShaderModule({ code: FLUID_PRESSURE_WGSL });
        const renMod = device.createShaderModule({ code: BUBBLE_RENDER_WGSL });
        this.initPipe = device.createComputePipeline({
            layout: 'auto',
            compute: { module: initMod, entryPoint: 'init_fluid' },
        });
        this.advectPipe = device.createComputePipeline({
            layout: 'auto',
            compute: { module: advMod, entryPoint: 'advect_force' },
        });
        const vortLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const vortPL = device.createPipelineLayout({ bindGroupLayouts: [vortLayout] });
        this.curlPipe = device.createComputePipeline({
            layout: vortPL,
            compute: { module: vortMod, entryPoint: 'compute_curl' },
        });
        this.vortPipe = device.createComputePipeline({
            layout: vortPL,
            compute: { module: vortMod, entryPoint: 'apply_vorticity' },
        });
        const presLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const presPL = device.createPipelineLayout({ bindGroupLayouts: [presLayout] });
        this.divPipe = device.createComputePipeline({
            layout: presPL,
            compute: { module: presMod, entryPoint: 'compute_divergence' },
        });
        this.jacobiPipe = device.createComputePipeline({
            layout: presPL,
            compute: { module: presMod, entryPoint: 'jacobi_pressure' },
        });
        this.projectPipe = device.createComputePipeline({
            layout: presPL,
            compute: { module: presMod, entryPoint: 'project_velocity' },
        });
        this.renderPipe = device.createRenderPipeline({
            layout: 'auto',
            vertex: { module: renMod, entryPoint: 'vs_bubble' },
            fragment: { module: renMod, entryPoint: 'fs_bubble', targets: [{ format }] },
            primitive: { topology: 'triangle-list' },
        });
        this.initBG = device.createBindGroup({
            layout: this.initPipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.fluidUniformBuf } },
                { binding: 1, resource: { buffer: this.stateBufA } },
                { binding: 2, resource: { buffer: this.pressureBufA } },
            ],
        });
        // Clean full-step ping-pong chain:
        // Start in A -> Advect (A -> B) -> Vorticity (B -> A) -> Div(A) -> Jacobi(16 steps, ends in A) -> Project (A -> B), then copy/swap cleanly!
        // Even simpler: copy B -> A at end of compute pass (131K*16 = 2MB GPU copy = 0.01ms!) so state is ALWAYS in A!
        this.advectAtoB = device.createBindGroup({
            layout: this.advectPipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.fluidUniformBuf } },
                { binding: 1, resource: { buffer: this.stateBufA } },
                { binding: 2, resource: { buffer: this.stateBufB } },
            ],
        });
        this.vortBtoA = device.createBindGroup({
            layout: vortLayout,
            entries: [
                { binding: 0, resource: { buffer: this.fluidUniformBuf } },
                { binding: 1, resource: { buffer: this.stateBufB } },
                { binding: 2, resource: { buffer: this.curlBuf } },
                { binding: 3, resource: { buffer: this.stateBufA } },
            ],
        });
        this.divA = device.createBindGroup({
            layout: presLayout,
            entries: [
                { binding: 0, resource: { buffer: this.fluidUniformBuf } },
                { binding: 1, resource: { buffer: this.stateBufA } },
                { binding: 2, resource: { buffer: this.divBuf } },
                { binding: 3, resource: { buffer: this.pressureBufA } },
                { binding: 4, resource: { buffer: this.pressureBufB } },
                { binding: 5, resource: { buffer: this.stateBufB } },
            ],
        });
        this.jacobiAtoB = this.divA;
        this.jacobiBtoA = device.createBindGroup({
            layout: presLayout,
            entries: [
                { binding: 0, resource: { buffer: this.fluidUniformBuf } },
                { binding: 1, resource: { buffer: this.stateBufA } },
                { binding: 2, resource: { buffer: this.divBuf } },
                { binding: 3, resource: { buffer: this.pressureBufB } },
                { binding: 4, resource: { buffer: this.pressureBufA } },
                { binding: 5, resource: { buffer: this.stateBufB } },
            ],
        });
        this.projectAtoB = this.divA;
        this.renderBG_A = device.createBindGroup({
            layout: this.renderPipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.renderUniformBuf } },
                { binding: 1, resource: { buffer: this.stateBufA } },
            ],
        });
        this.renderBG_B = device.createBindGroup({
            layout: this.renderPipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.renderUniformBuf } },
                { binding: 1, resource: { buffer: this.stateBufB } },
            ],
        });
        this.resetFluid();
    }
    resetFluid() {
        this.seedCounter += 1.73;
        const fData = new Float32Array(16);
        fData[6] = this.seedCounter;
        this.device.queue.writeBuffer(this.fluidUniformBuf, 0, fData);
        const enc = this.device.createCommandEncoder();
        enc.clearBuffer(this.pressureBufA);
        enc.clearBuffer(this.pressureBufB);
        const pass = enc.beginComputePass();
        pass.setPipeline(this.initPipe);
        pass.setBindGroup(0, this.initBG);
        pass.dispatchWorkgroups(FLUID_W / 8, FLUID_H / 8);
        pass.end();
        this.device.queue.submit([enc.finish()]);
        this.currentStateInB = false;
    }
    stepAndRender(targetTexture, dt, settings, cam, cursor, ripples) {
        const elapsed = (performance.now() - this.startTime) * 0.001;
        const enc = this.device.createCommandEncoder();
        if (!settings.paused) {
            const fData = new Float32Array(16);
            fData[0] = elapsed;
            fData[1] = Math.min(dt, 1 / 30);
            fData[2] = settings.vorticity;
            fData[3] = settings.gravityDrain;
            fData[4] = settings.swirlForce;
            fData[5] = 0.995;
            fData[6] = this.seedCounter;
            fData[7] = TOOL_CODE[settings.tool];
            fData[8] = cursor.u;
            fData[9] = cursor.v;
            fData[10] = cursor.active ? 1.0 : 0.0;
            fData[11] = 0.14;
            fData[12] = cursor.du;
            fData[13] = cursor.dv;
            fData[14] = 1.0;
            fData[15] = 0.0;
            this.device.queue.writeBuffer(this.fluidUniformBuf, 0, fData);
            const wgX = FLUID_W / 8;
            const wgY = FLUID_H / 8;
            const cPass = enc.beginComputePass();
            // 1. Advect + Marangoni convection + gravity drainage + cursor force (A -> B)
            cPass.setPipeline(this.advectPipe);
            cPass.setBindGroup(0, this.advectAtoB);
            cPass.dispatchWorkgroups(wgX, wgY);
            // 2. Vorticity confinement (B -> A)
            cPass.setPipeline(this.curlPipe);
            cPass.setBindGroup(0, this.vortBtoA);
            cPass.dispatchWorkgroups(wgX, wgY);
            cPass.setPipeline(this.vortPipe);
            cPass.setBindGroup(0, this.vortBtoA);
            cPass.dispatchWorkgroups(wgX, wgY);
            // 3. Divergence + 16 Jacobi pressure solver iterations (even -> ends in pressureBufA!)
            cPass.setPipeline(this.divPipe);
            cPass.setBindGroup(0, this.divA);
            cPass.dispatchWorkgroups(wgX, wgY);
            cPass.setPipeline(this.jacobiPipe);
            for (let i = 0; i < 16; i++) {
                cPass.setBindGroup(0, i % 2 === 0 ? this.jacobiAtoB : this.jacobiBtoA);
                cPass.dispatchWorkgroups(wgX, wgY);
            }
            // 4. Project velocity to divergence-free field (A -> B)
            cPass.setPipeline(this.projectPipe);
            cPass.setBindGroup(0, this.projectAtoB);
            cPass.dispatchWorkgroups(wgX, wgY);
            cPass.end();
            // Copy B -> A for next frame's start
            enc.copyBufferToBuffer(this.stateBufB, 0, this.stateBufA, 0, FLUID_W * FLUID_H * 16);
            this.currentStateInB = true;
        }
        // Upload Bubble Render Uniforms
        const preset = getBubblePreset(settings.presetId);
        const lightCode = settings.studioLight === 'gallery' ? 0 : settings.studioLight === 'noir' ? 1 : 2;
        const rData = new Float32Array(88);
        rData[0] = cam.eye[0];
        rData[1] = cam.eye[1];
        rData[2] = cam.eye[2];
        rData[3] = elapsed;
        rData[4] = cam.forward[0];
        rData[5] = cam.forward[1];
        rData[6] = cam.forward[2];
        rData[7] = cam.tanHalfFov;
        rData[8] = cam.right[0];
        rData[9] = cam.right[1];
        rData[10] = cam.right[2];
        rData[11] = cam.aspect;
        rData[12] = cam.up[0];
        rData[13] = cam.up[1];
        rData[14] = cam.up[2];
        rData[15] = lightCode;
        rData[16] = preset.nFilm;
        rData[17] = preset.nCore;
        rData[18] = Math.max(40, preset.minThicknessNm + settings.thicknessOffsetNm);
        rData[19] = settings.thicknessRangeNm;
        rData[20] = preset.transparency;
        rData[21] = preset.metallic;
        rData[22] = preset.iridescenceBoost;
        rData[23] = settings.elasticity;
        rData[24] = preset.substrateColor[0];
        rData[25] = preset.substrateColor[1];
        rData[26] = preset.substrateColor[2];
        rData[27] = settings.exposure;
        rData[28] = preset.bgDeep[0];
        rData[29] = preset.bgDeep[1];
        rData[30] = preset.bgDeep[2];
        rData[31] = 0;
        rData[32] = preset.bgMid[0];
        rData[33] = preset.bgMid[1];
        rData[34] = preset.bgMid[2];
        rData[35] = 0;
        // 6 elastic capillary ripples (offset 36..59 for ripples, 60..83 for rippleParams)
        for (let i = 0; i < 6; i++) {
            const rp = ripples[i];
            if (rp) {
                rData[36 + i * 4 + 0] = rp.dir[0];
                rData[36 + i * 4 + 1] = rp.dir[1];
                rData[36 + i * 4 + 2] = rp.dir[2];
                rData[36 + i * 4 + 3] = rp.age;
                rData[60 + i * 4 + 0] = rp.strength;
                rData[60 + i * 4 + 1] = rp.freq;
            }
        }
        this.device.queue.writeBuffer(this.renderUniformBuf, 0, rData);
        const rPass = enc.beginRenderPass({
            colorAttachments: [
                {
                    view: targetTexture.createView(),
                    clearValue: { r: 0.015, g: 0.024, b: 0.036, a: 1.0 },
                    loadOp: 'clear',
                    storeOp: 'store',
                },
            ],
        });
        rPass.setPipeline(this.renderPipe);
        rPass.setBindGroup(0, this.currentStateInB ? this.renderBG_B : this.renderBG_A);
        rPass.draw(3);
        rPass.end();
        this.device.queue.submit([enc.finish()]);
    }
}
//# sourceMappingURL=engine.js.map