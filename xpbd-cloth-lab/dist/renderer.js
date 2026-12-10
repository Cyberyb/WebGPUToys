import { CLOTH_RENDER_WGSL, MICRO_THREADS_WGSL, STUDIO_BG_WGSL, } from './shaders/render.js';
import { CLOTH_WIDTH, GRID_H, GRID_W, STRUCTURAL_EDGE_COUNT, } from './simulation.js';
import { getPreset } from './presets.js';
export class ClothRenderer {
    device;
    format;
    sampleCount = 4;
    msaaColorTexture = null;
    depthTexture = null;
    texW = 0;
    texH = 0;
    renderUniformBuffer;
    uniformData = new ArrayBuffer(320);
    uniformF32 = new Float32Array(this.uniformData);
    uniformU32 = new Uint32Array(this.uniformData);
    bgPipeline;
    clothPipeline;
    threadsPipeline;
    bgBindGroup;
    clothBindGroup;
    threadsBindGroup;
    startTime = performance.now();
    constructor(device, format, sim) {
        this.device = device;
        this.format = format;
        this.renderUniformBuffer = device.createBuffer({
            size: 320,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const bgModule = device.createShaderModule({ code: STUDIO_BG_WGSL });
        const clothModule = device.createShaderModule({ code: CLOTH_RENDER_WGSL });
        const threadsModule = device.createShaderModule({ code: MICRO_THREADS_WGSL });
        this.bgPipeline = device.createRenderPipeline({
            layout: 'auto',
            vertex: { module: bgModule, entryPoint: 'vs_bg' },
            fragment: {
                module: bgModule,
                entryPoint: 'fs_bg',
                targets: [{ format }],
            },
            primitive: { topology: 'triangle-list' },
            depthStencil: {
                format: 'depth24plus',
                depthWriteEnabled: true,
                depthCompare: 'always',
            },
            multisample: { count: this.sampleCount },
        });
        this.clothPipeline = device.createRenderPipeline({
            layout: 'auto',
            vertex: { module: clothModule, entryPoint: 'vs_cloth' },
            fragment: {
                module: clothModule,
                entryPoint: 'fs_cloth',
                targets: [
                    {
                        format,
                        blend: {
                            color: {
                                srcFactor: 'src-alpha',
                                dstFactor: 'one-minus-src-alpha',
                                operation: 'add',
                            },
                            alpha: {
                                srcFactor: 'one',
                                dstFactor: 'one-minus-src-alpha',
                                operation: 'add',
                            },
                        },
                    },
                ],
            },
            primitive: {
                topology: 'triangle-list',
                cullMode: 'none',
            },
            depthStencil: {
                format: 'depth24plus',
                depthWriteEnabled: true,
                depthCompare: 'less-equal',
            },
            multisample: { count: this.sampleCount },
        });
        this.threadsPipeline = device.createRenderPipeline({
            layout: 'auto',
            vertex: { module: threadsModule, entryPoint: 'vs_threads' },
            fragment: {
                module: threadsModule,
                entryPoint: 'fs_threads',
                targets: [
                    {
                        format,
                        blend: {
                            color: {
                                srcFactor: 'src-alpha',
                                dstFactor: 'one-minus-src-alpha',
                                operation: 'add',
                            },
                            alpha: {
                                srcFactor: 'one',
                                dstFactor: 'one-minus-src-alpha',
                                operation: 'add',
                            },
                        },
                    },
                ],
            },
            primitive: { topology: 'line-list' },
            depthStencil: {
                format: 'depth24plus',
                depthWriteEnabled: false,
                depthCompare: 'less-equal',
            },
            multisample: { count: this.sampleCount },
        });
        this.bgBindGroup = device.createBindGroup({
            layout: this.bgPipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: this.renderUniformBuffer } }],
        });
        this.clothBindGroup = device.createBindGroup({
            layout: this.clothPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.renderUniformBuffer } },
                { binding: 1, resource: { buffer: sim.positionsBuffer } },
                { binding: 2, resource: { buffer: sim.normalsBuffer } },
                { binding: 3, resource: { buffer: sim.clothStateBuffer } },
                { binding: 4, resource: { buffer: sim.edgeIntactBuffer } },
            ],
        });
        this.threadsBindGroup = device.createBindGroup({
            layout: this.threadsPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.renderUniformBuffer } },
                { binding: 1, resource: { buffer: sim.positionsBuffer } },
                { binding: 2, resource: { buffer: sim.edgeIntactBuffer } },
                { binding: 3, resource: { buffer: sim.clothStateBuffer } },
            ],
        });
    }
    ensureTargets(width, height) {
        if (this.texW === width && this.texH === height && this.msaaColorTexture && this.depthTexture) {
            return;
        }
        this.msaaColorTexture?.destroy();
        this.depthTexture?.destroy();
        this.texW = width;
        this.texH = height;
        this.msaaColorTexture = this.device.createTexture({
            size: [width, height],
            sampleCount: this.sampleCount,
            format: this.format,
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
        this.depthTexture = this.device.createTexture({
            size: [width, height],
            sampleCount: this.sampleCount,
            format: 'depth24plus',
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
    }
    render(encoder, targetTexture, width, height, viewProj, invViewProj, cameraPos, config, sim, pointerNDC) {
        this.ensureTargets(width, height);
        const preset = getPreset(config.presetId);
        const colInfo = sim.getColliderInfo(config.collider, config.pinMode);
        const colCode = config.collider === 'sphere' ? 1 : config.collider === 'torus' ? 2 : config.collider === 'pedestal' ? 3 : 0;
        const elapsed = (performance.now() - this.startTime) * 0.001;
        // Pack RenderUniforms (320 bytes)
        // mat4 viewProj (0..15)
        this.uniformF32.set(viewProj, 0);
        // mat4 invViewProj (16..31)
        this.uniformF32.set(invViewProj, 16);
        // cameraPos (32..35)
        this.uniformF32[32] = cameraPos[0];
        this.uniformF32[33] = cameraPos[1];
        this.uniformF32[34] = cameraPos[2];
        this.uniformF32[35] = elapsed;
        // baseColor (36..39)
        this.uniformF32[36] = preset.baseColor[0];
        this.uniformF32[37] = preset.baseColor[1];
        this.uniformF32[38] = preset.baseColor[2];
        this.uniformF32[39] = preset.baseOpacity;
        // sheenColor (40..43)
        this.uniformF32[40] = preset.sheenColor[0];
        this.uniformF32[41] = preset.sheenColor[1];
        this.uniformF32[42] = preset.sheenColor[2];
        this.uniformF32[43] = preset.sheenRoughness;
        // transmissionColor (44..47)
        this.uniformF32[44] = preset.transmissionColor[0];
        this.uniformF32[45] = preset.transmissionColor[1];
        this.uniformF32[46] = preset.transmissionColor[2];
        this.uniformF32[47] = preset.anisotropy;
        // materialParams (48..51)
        this.uniformF32[48] = preset.weaveType;
        this.uniformF32[49] = preset.weaveScale;
        this.uniformF32[50] = preset.metallic;
        this.uniformF32[51] = CLOTH_WIDTH / (GRID_W - 1);
        // flags u32 (52..55)
        this.uniformU32[52] = GRID_W;
        this.uniformU32[53] = GRID_H;
        this.uniformU32[54] = (config.sideLight ? 1 : 0) | (config.stressView ? 2 : 0);
        this.uniformU32[55] = colCode;
        // colliderPos (56..59)
        this.uniformF32[56] = colInfo.center[0];
        this.uniformF32[57] = colInfo.center[1];
        this.uniformF32[58] = colInfo.center[2];
        this.uniformF32[59] = colInfo.radius;
        // keyLightDir (60..63)
        this.uniformF32[60] = 0.42;
        this.uniformF32[61] = 0.72;
        this.uniformF32[62] = 0.56;
        this.uniformF32[63] = 1.25;
        // rimLightDir (64..67)
        this.uniformF32[64] = 0.88;
        this.uniformF32[65] = 0.24;
        this.uniformF32[66] = -0.40;
        this.uniformF32[67] = 1.35;
        // viewport (68..71)
        this.uniformF32[68] = width;
        this.uniformF32[69] = height;
        this.uniformF32[70] = pointerNDC[0];
        this.uniformF32[71] = pointerNDC[1];
        this.device.queue.writeBuffer(this.renderUniformBuffer, 0, this.uniformData);
        const pass = encoder.beginRenderPass({
            colorAttachments: [
                {
                    view: this.msaaColorTexture.createView(),
                    resolveTarget: targetTexture.createView(),
                    clearValue: { r: 0.04, g: 0.07, b: 0.09, a: 1.0 },
                    loadOp: 'clear',
                    storeOp: 'discard',
                },
            ],
            depthStencilAttachment: {
                view: this.depthTexture.createView(),
                depthClearValue: 1.0,
                depthLoadOp: 'clear',
                depthStoreOp: 'store',
            },
        });
        // 1. Studio cyclorama + reflective floor + analytical SDF collider
        pass.setPipeline(this.bgPipeline);
        pass.setBindGroup(0, this.bgBindGroup);
        pass.draw(3);
        // 2. High-density microfiber optical cloth
        pass.setPipeline(this.clothPipeline);
        pass.setBindGroup(0, this.clothBindGroup);
        pass.draw((GRID_W - 1) * (GRID_H - 1) * 6);
        // 3. Elastic snapping micro-threads across opening tears
        if (config.showMicroThreads) {
            pass.setPipeline(this.threadsPipeline);
            pass.setBindGroup(0, this.threadsBindGroup);
            pass.draw(STRUCTURAL_EDGE_COUNT * 2);
        }
        pass.end();
    }
}
//# sourceMappingURL=renderer.js.map