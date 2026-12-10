import { PHOTON_TRACER_WGSL } from './shaders/photons.js';
import { PATHTRACE_WGSL } from './shaders/pathtrace.js';
import { PRESENT_WGSL } from './shaders/present.js';
import { OPTICAL_MATERIALS } from './presets.js';
export const CAUSTIC_RES = 512;
export const BEAM_RES = 1024;
export const MAX_OBJECTS = 24;
const OBJ_TYPE_CODE = {
    prism: 0,
    sphere: 1,
    lens: 2,
    diamond: 3,
    mirror: 4,
    cylinder: 5,
};
export class SpectralOpticalEngine {
    device;
    format;
    sceneUniformBuffer;
    objectsBuffer;
    causticMapBuffer;
    beamMapBuffer;
    accumBuffer = null;
    renderW = 0;
    renderH = 0;
    clearMapsPipeline;
    photonPipeline;
    pathtracePipeline;
    presentPipeline;
    photonBindGroup;
    pathtraceBindGroup = null;
    presentBindGroup = null;
    uniformData = new ArrayBuffer(160);
    uniformF32 = new Float32Array(this.uniformData);
    uniformU32 = new Uint32Array(this.uniformData);
    frameIndex = 0;
    sampleCount = 0;
    photonFrames = 0;
    mapsDirty = true;
    accumDirty = true;
    startTime = performance.now();
    constructor(device, format) {
        this.device = device;
        this.format = format;
        this.sceneUniformBuffer = device.createBuffer({
            size: 160,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        this.objectsBuffer = device.createBuffer({
            size: MAX_OBJECTS * 64,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.causticMapBuffer = device.createBuffer({
            size: CAUSTIC_RES * CAUSTIC_RES * 3 * 4,
            usage: GPUBufferUsage.STORAGE,
        });
        this.beamMapBuffer = device.createBuffer({
            size: BEAM_RES * BEAM_RES * 3 * 4,
            usage: GPUBufferUsage.STORAGE,
        });
        const photonModule = device.createShaderModule({ code: PHOTON_TRACER_WGSL });
        const ptModule = device.createShaderModule({ code: PATHTRACE_WGSL });
        const presentModule = device.createShaderModule({ code: PRESENT_WGSL });
        const photonLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const photonPipeLayout = device.createPipelineLayout({ bindGroupLayouts: [photonLayout] });
        this.clearMapsPipeline = device.createComputePipeline({
            layout: photonPipeLayout,
            compute: { module: photonModule, entryPoint: 'clear_maps' },
        });
        this.photonPipeline = device.createComputePipeline({
            layout: photonPipeLayout,
            compute: { module: photonModule, entryPoint: 'trace_photons' },
        });
        this.pathtracePipeline = device.createComputePipeline({
            layout: 'auto',
            compute: { module: ptModule, entryPoint: 'pathtrace' },
        });
        this.presentPipeline = device.createRenderPipeline({
            layout: 'auto',
            vertex: { module: presentModule, entryPoint: 'vs_present' },
            fragment: {
                module: presentModule,
                entryPoint: 'fs_present',
                targets: [{ format }],
            },
            primitive: { topology: 'triangle-list' },
        });
        this.photonBindGroup = device.createBindGroup({
            layout: photonLayout,
            entries: [
                { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
                { binding: 1, resource: { buffer: this.objectsBuffer } },
                { binding: 2, resource: { buffer: this.causticMapBuffer } },
                { binding: 3, resource: { buffer: this.beamMapBuffer } },
            ],
        });
    }
    invalidatePhotons() {
        this.mapsDirty = true;
        this.accumDirty = true;
    }
    invalidateCamera() {
        this.accumDirty = true;
    }
    getSamples() {
        return this.sampleCount;
    }
    getTotalPhotonsMillions(photonsPerFrame) {
        return (this.photonFrames * photonsPerFrame) / 1_000_000;
    }
    ensureAccumBuffer(width, height) {
        if (this.renderW === width && this.renderH === height && this.accumBuffer)
            return;
        this.accumBuffer?.destroy();
        this.renderW = width;
        this.renderH = height;
        this.accumBuffer = this.device.createBuffer({
            size: width * height * 16,
            usage: GPUBufferUsage.STORAGE,
        });
        this.pathtraceBindGroup = this.device.createBindGroup({
            layout: this.pathtracePipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
                { binding: 1, resource: { buffer: this.objectsBuffer } },
                { binding: 2, resource: { buffer: this.causticMapBuffer } },
                { binding: 3, resource: { buffer: this.beamMapBuffer } },
                { binding: 4, resource: { buffer: this.accumBuffer } },
            ],
        });
        this.presentBindGroup = this.device.createBindGroup({
            layout: this.presentPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.sceneUniformBuffer } },
                { binding: 1, resource: { buffer: this.accumBuffer } },
            ],
        });
        this.accumDirty = true;
    }
    uploadObjects(objects, selectedId) {
        const count = Math.min(objects.length, MAX_OBJECTS);
        const data = new Float32Array(MAX_OBJECTS * 16);
        for (let i = 0; i < count; i++) {
            const o = objects[i];
            const mat = OPTICAL_MATERIALS[o.materialId];
            const base = i * 16;
            // posRadius: x, z, radius, height
            data[base + 0] = o.x;
            data[base + 1] = o.z;
            data[base + 2] = o.radius;
            data[base + 3] = o.height;
            // rotTypeMat: yaw, objType, matKind, roughness
            data[base + 4] = o.yaw;
            data[base + 5] = OBJ_TYPE_CODE[o.type];
            data[base + 6] = mat.matKind;
            data[base + 7] = o.roughness;
            // cauchy: iorA, dispB, absorption, selected
            data[base + 8] = mat.iorA;
            data[base + 9] = mat.dispersionB;
            data[base + 10] = mat.absorption;
            data[base + 11] = o.id === selectedId ? 1.0 : 0.0;
            // tint + extra
            data[base + 12] = mat.tint[0];
            data[base + 13] = mat.tint[1];
            data[base + 14] = mat.tint[2];
            data[base + 15] = o.extra;
        }
        this.device.queue.writeBuffer(this.objectsBuffer, 0, data);
    }
    renderFrame(targetTexture, width, height, cam, light, objects, selectedId, settings) {
        this.ensureAccumBuffer(width, height);
        this.uploadObjects(objects, selectedId);
        if (this.mapsDirty) {
            this.photonFrames = 0;
        }
        if (this.accumDirty) {
            this.sampleCount = 0;
        }
        // Cap photon map accumulation at 160 frames (~21 million photons!) to prevent u32 fixed-point overflow while staying ultra-crisp
        const shouldTracePhotons = this.mapsDirty || this.photonFrames < 160;
        if (shouldTracePhotons) {
            this.photonFrames++;
        }
        this.frameIndex++;
        this.sampleCount++;
        const totalPhotonsM = Math.max(0.05, (this.photonFrames * settings.photonsPerFrame) / 1_000_000);
        const elapsed = (performance.now() - this.startTime) * 0.001;
        // Pack SceneUniforms (160 bytes = 40 floats/u32s)
        this.uniformF32[0] = cam.eye[0];
        this.uniformF32[1] = cam.eye[1];
        this.uniformF32[2] = cam.eye[2];
        this.uniformF32[3] = this.frameIndex;
        this.uniformF32[4] = cam.forward[0];
        this.uniformF32[5] = cam.forward[1];
        this.uniformF32[6] = cam.forward[2];
        this.uniformF32[7] = this.sampleCount;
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
        this.uniformF32[32] = settings.ambientLevel;
        this.uniformF32[33] = settings.showGridHoles ? 1.0 : 0.0;
        this.uniformF32[34] = totalPhotonsM;
        this.uniformF32[35] = elapsed;
        this.uniformU32[36] = Math.min(objects.length, MAX_OBJECTS);
        this.uniformU32[37] = width;
        this.uniformU32[38] = height;
        this.uniformU32[39] = settings.maxBounces;
        this.device.queue.writeBuffer(this.sceneUniformBuffer, 0, this.uniformData);
        const encoder = this.device.createCommandEncoder();
        // 1. Photon & Volumetric Beam Compute Pass
        const cPass = encoder.beginComputePass();
        if (this.mapsDirty) {
            cPass.setPipeline(this.clearMapsPipeline);
            cPass.setBindGroup(0, this.photonBindGroup);
            cPass.dispatchWorkgroups(Math.ceil((BEAM_RES * BEAM_RES * 3) / 128));
            this.mapsDirty = false;
        }
        if (shouldTracePhotons) {
            cPass.setPipeline(this.photonPipeline);
            cPass.setBindGroup(0, this.photonBindGroup);
            cPass.dispatchWorkgroups(Math.ceil(settings.photonsPerFrame / 128));
        }
        // 2. Progressive 3D Spectral Path Tracing Compute Pass
        cPass.setPipeline(this.pathtracePipeline);
        cPass.setBindGroup(0, this.pathtraceBindGroup);
        cPass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
        cPass.end();
        this.accumDirty = false;
        // 3. HDR Optical Bloom + ACES Filmic Tone Mapping Render Pass
        const rPass = encoder.beginRenderPass({
            colorAttachments: [
                {
                    view: targetTexture.createView(),
                    clearValue: { r: 0.01, g: 0.015, b: 0.02, a: 1.0 },
                    loadOp: 'clear',
                    storeOp: 'store',
                },
            ],
        });
        rPass.setPipeline(this.presentPipeline);
        rPass.setBindGroup(0, this.presentBindGroup);
        rPass.draw(3);
        rPass.end();
        this.device.queue.submit([encoder.finish()]);
    }
}
//# sourceMappingURL=engine.js.map