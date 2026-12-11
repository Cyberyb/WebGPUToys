import { FILTER_H_AND_BEAM_WGSL, FILTER_V_WGSL, QMC_PHOTONS_WGSL } from './shaders/photons_qmc.js';
import { DETERMINISTIC_RENDER_WGSL, HYBRID_PRESENT_WGSL } from './shaders/hybrid_render.js';
import { OPTICAL_MATERIALS } from './presets.js';
export const CAUSTIC_RES = 256;
export const BEAM_RES = 768;
export const MAX_OBJECTS = 24;
const OBJ_TYPE_CODE = {
    prism: 0,
    sphere: 1,
    lens: 2,
    diamond: 3,
    mirror: 4,
    cylinder: 5,
};
export class PrismaHybridEngine {
    device;
    sceneUniformBuffer;
    objectsBuffer;
    causticRawBuffer;
    beamRawBuffer;
    hdrBuffer = null;
    renderW = 0;
    renderH = 0;
    causticTmpTex;
    causticTex;
    beamTex;
    linSampler;
    clearMapsPipe;
    qmcPhotonsPipe;
    filterCausticHPipe;
    filterCausticVPipe;
    resolveBeamPipe;
    traceHybridPipe;
    presentPipe;
    photonBG;
    filterHBG;
    filterVBG;
    traceBG = null;
    presentBG = null;
    uniformData = new ArrayBuffer(160);
    uniformF32 = new Float32Array(this.uniformData);
    uniformU32 = new Uint32Array(this.uniformData);
    startTime = performance.now();
    constructor(device, format) {
        this.device = device;
        this.sceneUniformBuffer = device.createBuffer({
            size: 160,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        this.objectsBuffer = device.createBuffer({
            size: MAX_OBJECTS * 64,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.causticRawBuffer = device.createBuffer({
            size: CAUSTIC_RES * CAUSTIC_RES * 3 * 4,
            usage: GPUBufferUsage.STORAGE,
        });
        this.beamRawBuffer = device.createBuffer({
            size: BEAM_RES * BEAM_RES * 3 * 4,
            usage: GPUBufferUsage.STORAGE,
        });
        const mk2D = (w, h) => device.createTexture({
            size: [w, h],
            format: 'rgba16float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
        });
        this.causticTmpTex = mk2D(CAUSTIC_RES, CAUSTIC_RES);
        this.causticTex = mk2D(CAUSTIC_RES, CAUSTIC_RES);
        this.beamTex = mk2D(BEAM_RES, BEAM_RES);
        this.linSampler = device.createSampler({
            magFilter: 'linear',
            minFilter: 'linear',
            addressModeU: 'clamp-to-edge',
            addressModeV: 'clamp-to-edge',
        });
        const photonMod = device.createShaderModule({ code: QMC_PHOTONS_WGSL });
        const filterHMod = device.createShaderModule({ code: FILTER_H_AND_BEAM_WGSL });
        const filterVMod = device.createShaderModule({ code: FILTER_V_WGSL });
        const traceMod = device.createShaderModule({ code: DETERMINISTIC_RENDER_WGSL });
        const presMod = device.createShaderModule({ code: HYBRID_PRESENT_WGSL });
        const photonLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const photonPL = device.createPipelineLayout({ bindGroupLayouts: [photonLayout] });
        this.clearMapsPipe = device.createComputePipeline({
            layout: photonPL,
            compute: { module: photonMod, entryPoint: 'clear_raw_maps' },
        });
        this.qmcPhotonsPipe = device.createComputePipeline({
            layout: photonPL,
            compute: { module: photonMod, entryPoint: 'trace_photons_qmc' },
        });
        const filterHLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } },
            ],
        });
        const filterHPL = device.createPipelineLayout({ bindGroupLayouts: [filterHLayout] });
        this.filterCausticHPipe = device.createComputePipeline({
            layout: filterHPL,
            compute: { module: filterHMod, entryPoint: 'filter_caustic_h' },
        });
        this.resolveBeamPipe = device.createComputePipeline({
            layout: filterHPL,
            compute: { module: filterHMod, entryPoint: 'resolve_beam_tex' },
        });
        this.filterCausticVPipe = device.createComputePipeline({
            layout: 'auto',
            compute: { module: filterVMod, entryPoint: 'filter_caustic_v' },
        });
        this.traceHybridPipe = device.createComputePipeline({
            layout: 'auto',
            compute: { module: traceMod, entryPoint: 'trace_hybrid' },
        });
        this.presentPipe = device.createRenderPipeline({
            layout: 'auto',
            vertex: { module: presMod, entryPoint: 'vs_present' },
            fragment: { module: presMod, entryPoint: 'fs_present', targets: [{ format }] },
            primitive: { topology: 'triangle-list' },
        });
        this.photonBG = device.createBindGroup({
            layout: photonLayout,
            entries: [
                { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
                { binding: 1, resource: { buffer: this.objectsBuffer } },
                { binding: 2, resource: { buffer: this.causticRawBuffer } },
                { binding: 3, resource: { buffer: this.beamRawBuffer } },
            ],
        });
        this.filterHBG = device.createBindGroup({
            layout: filterHLayout,
            entries: [
                { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
                { binding: 1, resource: { buffer: this.causticRawBuffer } },
                { binding: 2, resource: { buffer: this.beamRawBuffer } },
                { binding: 3, resource: this.causticTmpTex.createView() },
                { binding: 4, resource: this.beamTex.createView() },
            ],
        });
        this.filterVBG = device.createBindGroup({
            layout: this.filterCausticVPipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
                { binding: 1, resource: this.causticTmpTex.createView() },
                { binding: 2, resource: this.causticTex.createView() },
            ],
        });
    }
    ensureHdrBuffer(width, height) {
        if (this.renderW === width && this.renderH === height && this.hdrBuffer)
            return;
        this.hdrBuffer?.destroy();
        this.renderW = width;
        this.renderH = height;
        this.hdrBuffer = this.device.createBuffer({
            size: width * height * 16,
            usage: GPUBufferUsage.STORAGE,
        });
        this.traceBG = this.device.createBindGroup({
            layout: this.traceHybridPipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
                { binding: 1, resource: { buffer: this.objectsBuffer } },
                { binding: 2, resource: this.causticTex.createView() },
                { binding: 3, resource: this.beamTex.createView() },
                { binding: 4, resource: this.linSampler },
                { binding: 5, resource: { buffer: this.hdrBuffer } },
            ],
        });
        this.presentBG = this.device.createBindGroup({
            layout: this.presentPipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
                { binding: 1, resource: { buffer: this.hdrBuffer } },
            ],
        });
    }
    uploadObjects(objects, selectedId) {
        const count = Math.min(objects.length, MAX_OBJECTS);
        const data = new Float32Array(MAX_OBJECTS * 16);
        for (let i = 0; i < count; i++) {
            const o = objects[i];
            const mat = OPTICAL_MATERIALS[o.materialId];
            const b = i * 16;
            data[b + 0] = o.x;
            data[b + 1] = o.z;
            data[b + 2] = o.radius;
            data[b + 3] = o.height;
            data[b + 4] = o.yaw;
            data[b + 5] = OBJ_TYPE_CODE[o.type];
            data[b + 6] = mat.matKind;
            data[b + 7] = 0;
            data[b + 8] = mat.iorA;
            data[b + 9] = mat.dispersionB;
            data[b + 10] = mat.absorption;
            data[b + 11] = o.id === selectedId ? 1.0 : 0.0;
            data[b + 12] = mat.tint[0];
            data[b + 13] = mat.tint[1];
            data[b + 14] = mat.tint[2];
            data[b + 15] = o.extra;
        }
        this.device.queue.writeBuffer(this.objectsBuffer, 0, data);
    }
    renderFrame(targetTexture, width, height, cam, light, objects, selectedId, settings) {
        this.ensureHdrBuffer(width, height);
        this.uploadObjects(objects, selectedId);
        const elapsed = (performance.now() - this.startTime) * 0.001;
        const photonsNorm = settings.photonsPerFrame / 131072.0;
        this.uniformF32[0] = cam.eye[0];
        this.uniformF32[1] = cam.eye[1];
        this.uniformF32[2] = cam.eye[2];
        this.uniformF32[3] = elapsed;
        this.uniformF32[4] = cam.forward[0];
        this.uniformF32[5] = cam.forward[1];
        this.uniformF32[6] = cam.forward[2];
        this.uniformF32[7] = settings.spectralBands;
        this.uniformF32[8] = cam.right[0];
        this.uniformF32[9] = cam.right[1];
        this.uniformF32[10] = cam.right[2];
        this.uniformF32[11] = cam.tanHalfFov;
        this.uniformF32[12] = cam.up[0];
        this.uniformF32[13] = cam.up[1];
        this.uniformF32[14] = cam.up[2];
        this.uniformF32[15] = cam.aspect;
        this.uniformF32[16] = light.x;
        this.uniformF32[17] = light.y;
        this.uniformF32[18] = light.z;
        this.uniformF32[19] = light.yaw;
        this.uniformF32[20] = light.pitch;
        this.uniformF32[21] = light.width;
        this.uniformF32[22] = light.spread;
        this.uniformF32[23] = light.intensity;
        this.uniformF32[24] = light.spectrumMode;
        this.uniformF32[25] = light.monoWavelengthNm;
        this.uniformF32[26] = light.enabled ? 1.0 : 0.0;
        this.uniformF32[27] = settings.overheadSpot ? 1.0 : 0.0;
        this.uniformF32[28] = settings.dispersionBoost;
        this.uniformF32[29] = settings.hazeDensity;
        this.uniformF32[30] = settings.exposure;
        this.uniformF32[31] = settings.bloomStrength;
        this.uniformF32[32] = settings.showGridHoles ? 1.0 : 0.0;
        this.uniformF32[33] = settings.causticFilter ? 1.0 : 0.0;
        this.uniformF32[34] = photonsNorm;
        this.uniformF32[35] = 0;
        this.uniformU32[36] = Math.min(objects.length, MAX_OBJECTS);
        this.uniformU32[37] = width;
        this.uniformU32[38] = height;
        this.uniformU32[39] = settings.photonsPerFrame;
        this.device.queue.writeBuffer(this.sceneUniformBuffer, 0, this.uniformData);
        const enc = this.device.createCommandEncoder();
        // Note: filter_caustic_h writes causticTmpTex while filter_caustic_v reads causticTmpTex.
        // Splitting compute passes guarantees strict WebGPU texture usage barriers!
        const p1 = enc.beginComputePass();
        // 1. Clear & trace 131K deterministic QMC single-frame spectral photons
        p1.setPipeline(this.clearMapsPipe);
        p1.setBindGroup(0, this.photonBG);
        p1.dispatchWorkgroups(Math.ceil((BEAM_RES * BEAM_RES * 3) / 128));
        p1.setPipeline(this.qmcPhotonsPipe);
        p1.setBindGroup(0, this.photonBG);
        p1.dispatchWorkgroups(Math.ceil(settings.photonsPerFrame / 128));
        p1.end();
        // 2. Separable filter Pass H + Beam Resolve (writes causticTmpTex & beamTex)
        const p2 = enc.beginComputePass();
        p2.setPipeline(this.filterCausticHPipe);
        p2.setBindGroup(0, this.filterHBG);
        p2.dispatchWorkgroups(CAUSTIC_RES / 8, CAUSTIC_RES / 8);
        p2.setPipeline(this.resolveBeamPipe);
        p2.setBindGroup(0, this.filterHBG);
        p2.dispatchWorkgroups(BEAM_RES / 8, BEAM_RES / 8);
        p2.end();
        // 3. Separable filter Pass V (reads causticTmpTex -> writes causticTex)
        const p3 = enc.beginComputePass();
        p3.setPipeline(this.filterCausticVPipe);
        p3.setBindGroup(0, this.filterVBG);
        p3.dispatchWorkgroups(CAUSTIC_RES / 8, CAUSTIC_RES / 8);
        p3.end();
        // 3. Deterministic Stratified N-Band Spectral Raytracing (0 noise, 0 accumulation!)
        const p4 = enc.beginComputePass();
        p4.setPipeline(this.traceHybridPipe);
        p4.setBindGroup(0, this.traceBG);
        p4.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
        p4.end();
        // 4. HDR Optical Bloom + ACES Filmic Presentation
        const rPass = enc.beginRenderPass({
            colorAttachments: [
                {
                    view: targetTexture.createView(),
                    clearValue: { r: 0.008, g: 0.012, b: 0.018, a: 1.0 },
                    loadOp: 'clear',
                    storeOp: 'store',
                },
            ],
        });
        rPass.setPipeline(this.presentPipe);
        rPass.setBindGroup(0, this.presentBG);
        rPass.draw(3);
        rPass.end();
        this.device.queue.submit([enc.finish()]);
    }
}
//# sourceMappingURL=engine.js.map