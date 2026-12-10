import { PICK_GRAB_WGSL, PREDICT_WGSL, SOLVE_CONSTRAINTS_WGSL, UPDATE_VEL_AND_POST_WGSL, } from './shaders/compute.js';
import { getPreset } from './presets.js';
export const GRID_W = 128;
export const GRID_H = 128;
export const NUM_VERTICES = GRID_W * GRID_H;
export const CLOTH_WIDTH = 2.4;
export const CLOTH_HEIGHT = 2.4;
export const H_EDGE_COUNT = (GRID_W - 1) * GRID_H;
export const V_EDGE_COUNT = GRID_W * (GRID_H - 1);
export const D_EDGE_COUNT = (GRID_W - 1) * (GRID_H - 1);
export const TOTAL_EDGE_COUNT = H_EDGE_COUNT + V_EDGE_COUNT + D_EDGE_COUNT * 2;
export const STRUCTURAL_EDGE_COUNT = H_EDGE_COUNT + V_EDGE_COUNT;
export class ClothSimulation {
    device;
    // GPU Buffers
    positionsBuffer;
    prevPositionsBuffer;
    velocitiesBuffer;
    normalsBuffer;
    clothStateBuffer;
    edgeIntactBuffer;
    grabWeightsBuffer;
    grabAnchorBuffer;
    pickDepthBuffer;
    telemetryBuffer;
    telemetryReadBuffer;
    simParamsBuffer;
    passInfoBuffer;
    // Pipelines
    pickDepthPipeline;
    initGrabPipeline;
    predictPipeline;
    solvePipeline;
    updateVelPipeline;
    bladeCutPipeline;
    finalizePipeline;
    // BindGroups
    pickBindGroup;
    predictBindGroup;
    solveBindGroup0;
    solveBindGroup1;
    postBindGroup;
    simParamsData = new ArrayBuffer(256);
    simParamsU32 = new Uint32Array(this.simParamsData);
    simParamsF32 = new Float32Array(this.simParamsData);
    simTime = 0;
    readbackPending = false;
    copyQueued = false;
    frameCounter = 0;
    lastTelemetry = {
        fps: 60,
        tornEdges: 0,
        totalEdges: STRUCTURAL_EDGE_COUNT,
        frameTears: 0,
        peakStrain: 0,
        activeBurns: 0,
    };
    constructor(device) {
        this.device = device;
        const vBytes = NUM_VERTICES * 16;
        const edgeBytes = TOTAL_EDGE_COUNT * 4;
        this.positionsBuffer = device.createBuffer({
            size: vBytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.prevPositionsBuffer = device.createBuffer({
            size: vBytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.velocitiesBuffer = device.createBuffer({
            size: vBytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.normalsBuffer = device.createBuffer({
            size: vBytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.clothStateBuffer = device.createBuffer({
            size: vBytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.edgeIntactBuffer = device.createBuffer({
            size: edgeBytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.grabWeightsBuffer = device.createBuffer({
            size: vBytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.grabAnchorBuffer = device.createBuffer({
            size: 16,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.pickDepthBuffer = device.createBuffer({
            size: 16,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.telemetryBuffer = device.createBuffer({
            size: 16,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        });
        this.telemetryReadBuffer = device.createBuffer({
            size: 16,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });
        this.simParamsBuffer = device.createBuffer({
            size: 256,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        // 12 constraint passes packed at 256-byte alignment for dynamic uniform offsets
        const passCount = 12;
        this.passInfoBuffer = device.createBuffer({
            size: passCount * 256,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const passData = new Uint32Array((passCount * 256) / 4);
        const passes = [
            [0, 0], [0, 1], // H-structural
            [1, 0], [1, 1], // V-structural
            [2, 0], [2, 1], // D1 shear
            [3, 0], [3, 1], // D2 shear
            [4, 0], [4, 1], // H-bend
            [5, 0], [5, 1], // V-bend
        ];
        passes.forEach(([pt, col], i) => {
            const base = (i * 256) / 4;
            passData[base + 0] = pt;
            passData[base + 1] = col;
        });
        device.queue.writeBuffer(this.passInfoBuffer, 0, passData);
        // Compile compute modules
        const pickModule = device.createShaderModule({ code: PICK_GRAB_WGSL });
        const predictModule = device.createShaderModule({ code: PREDICT_WGSL });
        const solveModule = device.createShaderModule({ code: SOLVE_CONSTRAINTS_WGSL });
        const postModule = device.createShaderModule({ code: UPDATE_VEL_AND_POST_WGSL });
        // Explicit layouts so pick_depth & init_grab_weights share bind group 0 cleanly
        const pickLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
            ],
        });
        const pickPipeLayout = device.createPipelineLayout({ bindGroupLayouts: [pickLayout] });
        this.pickDepthPipeline = device.createComputePipeline({
            layout: pickPipeLayout,
            compute: { module: pickModule, entryPoint: 'pick_depth' },
        });
        this.initGrabPipeline = device.createComputePipeline({
            layout: pickPipeLayout,
            compute: { module: pickModule, entryPoint: 'init_grab_weights' },
        });
        this.predictPipeline = device.createComputePipeline({
            layout: 'auto',
            compute: { module: predictModule, entryPoint: 'predict' },
        });
        const solveLayout0 = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const solveLayout1 = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
            ],
        });
        this.solvePipeline = device.createComputePipeline({
            layout: device.createPipelineLayout({ bindGroupLayouts: [solveLayout0, solveLayout1] }),
            compute: { module: solveModule, entryPoint: 'solve_constraints' },
        });
        const postLayout = device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const postPipeLayout = device.createPipelineLayout({ bindGroupLayouts: [postLayout] });
        this.updateVelPipeline = device.createComputePipeline({
            layout: postPipeLayout,
            compute: { module: postModule, entryPoint: 'update_velocity' },
        });
        this.bladeCutPipeline = device.createComputePipeline({
            layout: postPipeLayout,
            compute: { module: postModule, entryPoint: 'apply_blade_cut' },
        });
        this.finalizePipeline = device.createComputePipeline({
            layout: postPipeLayout,
            compute: { module: postModule, entryPoint: 'finalize_frame' },
        });
        // Bind groups
        this.pickBindGroup = device.createBindGroup({
            layout: pickLayout,
            entries: [
                { binding: 0, resource: { buffer: this.simParamsBuffer } },
                { binding: 1, resource: { buffer: this.positionsBuffer } },
                { binding: 2, resource: { buffer: this.grabWeightsBuffer } },
                { binding: 3, resource: { buffer: this.grabAnchorBuffer } },
                { binding: 4, resource: { buffer: this.pickDepthBuffer } },
                { binding: 5, resource: { buffer: this.clothStateBuffer } },
            ],
        });
        this.predictBindGroup = device.createBindGroup({
            layout: this.predictPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.simParamsBuffer } },
                { binding: 1, resource: { buffer: this.positionsBuffer } },
                { binding: 2, resource: { buffer: this.prevPositionsBuffer } },
                { binding: 3, resource: { buffer: this.velocitiesBuffer } },
                { binding: 4, resource: { buffer: this.normalsBuffer } },
                { binding: 5, resource: { buffer: this.clothStateBuffer } },
                { binding: 6, resource: { buffer: this.grabWeightsBuffer } },
                { binding: 7, resource: { buffer: this.grabAnchorBuffer } },
            ],
        });
        this.solveBindGroup0 = device.createBindGroup({
            layout: solveLayout0,
            entries: [
                { binding: 0, resource: { buffer: this.simParamsBuffer } },
                { binding: 1, resource: { buffer: this.positionsBuffer } },
                { binding: 2, resource: { buffer: this.edgeIntactBuffer } },
                { binding: 3, resource: { buffer: this.clothStateBuffer } },
                { binding: 4, resource: { buffer: this.telemetryBuffer } },
            ],
        });
        this.solveBindGroup1 = device.createBindGroup({
            layout: solveLayout1,
            entries: [
                { binding: 0, resource: { buffer: this.passInfoBuffer, offset: 0, size: 16 } },
            ],
        });
        this.postBindGroup = device.createBindGroup({
            layout: postLayout,
            entries: [
                { binding: 0, resource: { buffer: this.simParamsBuffer } },
                { binding: 1, resource: { buffer: this.positionsBuffer } },
                { binding: 2, resource: { buffer: this.prevPositionsBuffer } },
                { binding: 3, resource: { buffer: this.velocitiesBuffer } },
                { binding: 4, resource: { buffer: this.normalsBuffer } },
                { binding: 5, resource: { buffer: this.clothStateBuffer } },
                { binding: 6, resource: { buffer: this.edgeIntactBuffer } },
                { binding: 7, resource: { buffer: this.telemetryBuffer } },
            ],
        });
    }
    reset(pinMode, collider) {
        const pos = new Float32Array(NUM_VERTICES * 4);
        const prev = new Float32Array(NUM_VERTICES * 4);
        const vel = new Float32Array(NUM_VERTICES * 4);
        const norm = new Float32Array(NUM_VERTICES * 4);
        const state = new Float32Array(NUM_VERTICES * 4);
        const grabW = new Float32Array(NUM_VERTICES * 4);
        const edges = new Uint32Array(TOTAL_EDGE_COUNT);
        edges.fill(1);
        const horizontalDrape = pinMode === 'drape-center';
        for (let y = 0; y < GRID_H; y++) {
            const v = y / (GRID_H - 1);
            for (let x = 0; x < GRID_W; x++) {
                const u = x / (GRID_W - 1);
                const i = (y * GRID_W + x) * 4;
                let px, py, pz;
                if (horizontalDrape) {
                    // Spawn horizontally above the collider so it drapes gracefully over it!
                    px = (u - 0.5) * CLOTH_WIDTH;
                    py = 0.88 + Math.sin(u * Math.PI * 3.0) * 0.015;
                    pz = (v - 0.5) * CLOTH_HEIGHT - 0.12;
                }
                else {
                    // Gentle curtain pleat gather on top-edge mode for sculptural folds!
                    const gather = pinMode === 'top-edge' ? 0.91 : 1.0;
                    px = (u - 0.5) * CLOTH_WIDTH * gather;
                    py = 1.18 - v * CLOTH_HEIGHT;
                    const pleat = pinMode === 'top-edge' ? Math.sin(u * Math.PI * 8.0) * 0.065 : Math.sin(u * Math.PI * 4.0) * 0.02;
                    pz = 0.20 + pleat + Math.cos(v * Math.PI * 2.0) * 0.015;
                }
                let pinned = false;
                if (pinMode === 'top-edge') {
                    pinned = y === 0;
                }
                else if (pinMode === 'two-corners') {
                    pinned = y === 0 && (x <= 8 || x >= GRID_W - 9);
                }
                else if (pinMode === 'four-corners') {
                    const nearTop = y <= 4;
                    const nearBot = y >= GRID_H - 5;
                    const nearLeft = x <= 4;
                    const nearRight = x >= GRID_W - 5;
                    pinned = (nearTop || nearBot) && (nearLeft || nearRight);
                }
                else if (pinMode === 'drape-center') {
                    pinned = false;
                }
                // If collider is active and hanging vertically, nudge slightly forward for natural drape
                if (!horizontalDrape && collider === 'none') {
                    pz -= 0.24;
                }
                const baseInvMass = 1.0;
                const invMass = pinned ? 0.0 : baseInvMass;
                pos[i + 0] = px;
                pos[i + 1] = py;
                pos[i + 2] = pz;
                pos[i + 3] = invMass;
                prev[i + 0] = px;
                prev[i + 1] = py;
                prev[i + 2] = pz;
                prev[i + 3] = baseInvMass;
                vel[i + 0] = 0;
                vel[i + 1] = 0;
                vel[i + 2] = 0;
                vel[i + 3] = pinned ? 1.0 : 0.0;
                norm[i + 0] = 0;
                norm[i + 1] = horizontalDrape ? 1 : 0;
                norm[i + 2] = horizontalDrape ? 0 : 1;
                norm[i + 3] = 0;
            }
        }
        this.device.queue.writeBuffer(this.positionsBuffer, 0, pos);
        this.device.queue.writeBuffer(this.prevPositionsBuffer, 0, prev);
        this.device.queue.writeBuffer(this.velocitiesBuffer, 0, vel);
        this.device.queue.writeBuffer(this.normalsBuffer, 0, norm);
        this.device.queue.writeBuffer(this.clothStateBuffer, 0, state);
        this.device.queue.writeBuffer(this.grabWeightsBuffer, 0, grabW);
        this.device.queue.writeBuffer(this.grabAnchorBuffer, 0, new Float32Array(4));
        this.device.queue.writeBuffer(this.edgeIntactBuffer, 0, edges);
        this.device.queue.writeBuffer(this.telemetryBuffer, 0, new Uint32Array(4));
        this.simTime = 0;
        this.lastTelemetry.tornEdges = 0;
        this.lastTelemetry.frameTears = 0;
        this.lastTelemetry.peakStrain = 0;
        this.lastTelemetry.activeBurns = 0;
    }
    getColliderInfo(collider, pinMode) {
        if (pinMode === 'drape-center') {
            if (collider === 'sphere')
                return { center: [0, 0.08, -0.12], radius: 0.56 };
            if (collider === 'torus')
                return { center: [0, 0.16, -0.12], radius: 0.56 };
            if (collider === 'pedestal')
                return { center: [0, -0.02, -0.12], radius: 0.52 };
        }
        if (collider === 'sphere')
            return { center: [0, -0.08, -0.32], radius: 0.52 };
        if (collider === 'torus')
            return { center: [0, -0.05, -0.26], radius: 0.52 };
        if (collider === 'pedestal')
            return { center: [0, -0.18, -0.30], radius: 0.48 };
        return { center: [0, -10, 0], radius: 0.1 };
    }
    step(encoder, frameDt, config, input) {
        const dt = Math.min(frameDt, 1 / 30);
        this.simTime += dt;
        const substeps = Math.max(4, Math.min(20, Math.round(config.substeps)));
        const subDt = dt / substeps;
        const preset = getPreset(config.presetId);
        const restX = CLOTH_WIDTH / (GRID_W - 1);
        const restY = CLOTH_HEIGHT / (GRID_H - 1);
        const restDiag = Math.hypot(restX, restY);
        const colliderCode = config.collider === 'sphere' ? 1 : config.collider === 'torus' ? 2 : config.collider === 'pedestal' ? 3 : 0;
        const toolCode = config.tool === 'grab' ? 0 : config.tool === 'cut' ? 1 : config.tool === 'wind' ? 2 : config.tool === 'wet' ? 3 : 4;
        const stiffDiv = Math.max(0.15, config.stiffnessMultiplier);
        const colInfo = this.getColliderInfo(config.collider, config.pinMode);
        // Pack SimParams (256 bytes)
        this.simParamsU32[0] = GRID_W;
        this.simParamsU32[1] = GRID_H;
        this.simParamsU32[2] = colliderCode;
        this.simParamsU32[3] = toolCode;
        this.simParamsF32[4] = restX;
        this.simParamsF32[5] = restY;
        this.simParamsF32[6] = restDiag;
        this.simParamsF32[7] = subDt;
        this.simParamsF32[8] = config.gravity;
        this.simParamsF32[9] = preset.damping;
        this.simParamsF32[10] = config.windStrength;
        this.simParamsF32[11] = config.windAngle;
        this.simParamsF32[12] = this.simTime;
        this.simParamsF32[13] = preset.aerodynamicDrag;
        this.simParamsF32[14] = preset.massScale;
        this.simParamsF32[15] = dt;
        this.simParamsF32[16] = preset.complianceX / stiffDiv;
        this.simParamsF32[17] = preset.complianceY / stiffDiv;
        this.simParamsF32[18] = preset.complianceShear / stiffDiv;
        this.simParamsF32[19] = preset.complianceBend / stiffDiv;
        this.simParamsF32[20] = preset.tearStrainX * config.tearMultiplier;
        this.simParamsF32[21] = preset.tearStrainY * config.tearMultiplier;
        this.simParamsF32[22] = Math.max(preset.tearStrainX, preset.tearStrainY) * 1.15 * config.tearMultiplier;
        this.simParamsF32[23] = config.brushRadius;
        this.simParamsF32[24] = input.rayOrigin[0];
        this.simParamsF32[25] = input.rayOrigin[1];
        this.simParamsF32[26] = input.rayOrigin[2];
        this.simParamsF32[27] = input.active ? 1.0 : 0.0;
        this.simParamsF32[28] = input.rayDir[0];
        this.simParamsF32[29] = input.rayDir[1];
        this.simParamsF32[30] = input.rayDir[2];
        this.simParamsF32[31] = input.shiftPin ? 1.0 : 0.0;
        this.simParamsF32[32] = input.camForward[0];
        this.simParamsF32[33] = input.camForward[1];
        this.simParamsF32[34] = input.camForward[2];
        this.simParamsF32[35] = config.windPaused ? 1.0 : 0.0;
        this.simParamsF32[36] = input.worldVel[0];
        this.simParamsF32[37] = input.worldVel[1];
        this.simParamsF32[38] = input.worldVel[2];
        this.simParamsF32[39] = Math.hypot(input.worldVel[0], input.worldVel[1], input.worldVel[2]);
        this.simParamsF32[40] = input.prevNDC[0];
        this.simParamsF32[41] = input.prevNDC[1];
        this.simParamsF32[42] = input.currNDC[0];
        this.simParamsF32[43] = input.currNDC[1];
        this.simParamsF32[44] = colInfo.center[0];
        this.simParamsF32[45] = colInfo.center[1];
        this.simParamsF32[46] = colInfo.center[2];
        this.simParamsF32[47] = colInfo.radius;
        this.simParamsF32.set(input.viewProj, 48);
        this.device.queue.writeBuffer(this.simParamsBuffer, 0, this.simParamsData);
        // Reset per-frame telemetry counters
        this.device.queue.writeBuffer(this.telemetryBuffer, 0, new Uint32Array([0, 0, 0, 0]));
        const wg1D = Math.ceil(NUM_VERTICES / 64);
        const wg2DX = Math.ceil(GRID_W / 8);
        const wg2DY = Math.ceil(GRID_H / 8);
        const wgHalfX = Math.ceil(Math.ceil(GRID_W / 2) / 8);
        const wgHalfY = Math.ceil(Math.ceil(GRID_H / 2) / 8);
        // Handle Grab pick on pointer down
        if (config.tool === 'grab' && input.justPressed) {
            this.device.queue.writeBuffer(this.pickDepthBuffer, 0, new Uint32Array([0xffffffff, 0, 0, 0]));
            const pickPass = encoder.beginComputePass();
            pickPass.setBindGroup(0, this.pickBindGroup);
            pickPass.setPipeline(this.pickDepthPipeline);
            pickPass.dispatchWorkgroups(wg1D);
            pickPass.setPipeline(this.initGrabPipeline);
            pickPass.dispatchWorkgroups(wg1D);
            pickPass.end();
        }
        else if (input.justReleased) {
            this.device.queue.writeBuffer(this.grabAnchorBuffer, 0, new Float32Array([0, 0, 0, 0]));
        }
        // Apply razor blade cut once per frame if active
        if (config.tool === 'cut' && input.active) {
            const cutPass = encoder.beginComputePass();
            cutPass.setPipeline(this.bladeCutPipeline);
            cutPass.setBindGroup(0, this.postBindGroup);
            cutPass.dispatchWorkgroups(wg2DX, wg2DY);
            cutPass.end();
        }
        // XPBD Substepping Loop
        const cPass = encoder.beginComputePass();
        for (let s = 0; s < substeps; s++) {
            // 1. Predict + External Forces + SDF Collisions
            cPass.setPipeline(this.predictPipeline);
            cPass.setBindGroup(0, this.predictBindGroup);
            cPass.dispatchWorkgroups(wg1D);
            // 2. Graph-Colored Gauss-Seidel XPBD Constraints (12 passes, zero race conditions!)
            cPass.setPipeline(this.solvePipeline);
            cPass.setBindGroup(0, this.solveBindGroup0);
            // H-structural (0, 1)
            cPass.setBindGroup(1, this.solveBindGroup1, [0 * 256]);
            cPass.dispatchWorkgroups(wgHalfX, wg2DY);
            cPass.setBindGroup(1, this.solveBindGroup1, [1 * 256]);
            cPass.dispatchWorkgroups(wgHalfX, wg2DY);
            // V-structural (2, 3)
            cPass.setBindGroup(1, this.solveBindGroup1, [2 * 256]);
            cPass.dispatchWorkgroups(wg2DX, wgHalfY);
            cPass.setBindGroup(1, this.solveBindGroup1, [3 * 256]);
            cPass.dispatchWorkgroups(wg2DX, wgHalfY);
            // D1 \ shear (4, 5)
            cPass.setBindGroup(1, this.solveBindGroup1, [4 * 256]);
            cPass.dispatchWorkgroups(wg2DX, wgHalfY);
            cPass.setBindGroup(1, this.solveBindGroup1, [5 * 256]);
            cPass.dispatchWorkgroups(wg2DX, wgHalfY);
            // D2 / shear (6, 7)
            cPass.setBindGroup(1, this.solveBindGroup1, [6 * 256]);
            cPass.dispatchWorkgroups(wg2DX, wgHalfY);
            cPass.setBindGroup(1, this.solveBindGroup1, [7 * 256]);
            cPass.dispatchWorkgroups(wg2DX, wgHalfY);
            // H-bend (8, 9)
            cPass.setBindGroup(1, this.solveBindGroup1, [8 * 256]);
            cPass.dispatchWorkgroups(wgHalfX, wg2DY);
            cPass.setBindGroup(1, this.solveBindGroup1, [9 * 256]);
            cPass.dispatchWorkgroups(wgHalfX, wg2DY);
            // V-bend (10, 11)
            cPass.setBindGroup(1, this.solveBindGroup1, [10 * 256]);
            cPass.dispatchWorkgroups(wg2DX, wgHalfY);
            cPass.setBindGroup(1, this.solveBindGroup1, [11 * 256]);
            cPass.dispatchWorkgroups(wg2DX, wgHalfY);
            // 3. Derive velocity from XPBD position deltas
            cPass.setPipeline(this.updateVelPipeline);
            cPass.setBindGroup(0, this.postBindGroup);
            cPass.dispatchWorkgroups(wg1D);
        }
        // 4. Finalize normals (tear-aware), strain, fray, wetness diffusion & burn propagation
        cPass.setPipeline(this.finalizePipeline);
        cPass.setBindGroup(0, this.postBindGroup);
        cPass.dispatchWorkgroups(wg2DX, wg2DY);
        cPass.end();
        // Asynchronous telemetry copy every 3 frames (zero GPU stalls!)
        this.frameCounter++;
        if (!this.readbackPending && !this.copyQueued && this.frameCounter % 3 === 0) {
            encoder.copyBufferToBuffer(this.telemetryBuffer, 0, this.telemetryReadBuffer, 0, 16);
            this.copyQueued = true;
        }
    }
    pollTelemetry(fps) {
        this.lastTelemetry.fps = fps;
        if (!this.readbackPending && this.copyQueued) {
            this.readbackPending = true;
            this.copyQueued = false;
            this.telemetryReadBuffer
                .mapAsync(GPUMapMode.READ)
                .then(() => {
                const data = new Uint32Array(this.telemetryReadBuffer.getMappedRange());
                this.lastTelemetry.tornEdges = data[0];
                this.lastTelemetry.frameTears = data[1];
                this.lastTelemetry.peakStrain = data[2] / 1000.0;
                this.lastTelemetry.activeBurns = data[3];
                this.telemetryReadBuffer.unmap();
                this.readbackPending = false;
            })
                .catch(() => {
                this.readbackPending = false;
            });
        }
        else {
            // Clear transient tear spike between readbacks
            this.lastTelemetry.frameTears = 0;
        }
        return this.lastTelemetry;
    }
}
//# sourceMappingURL=simulation.js.map