import { DIFFUSE_DECAY_WGSL, INIT_AGENTS_WGSL, STEP_AGENTS_WGSL } from './shaders/physarum.js';
import { VOLUMETRIC_RENDER_WGSL } from './shaders/volume.js';
import { getPalette } from './presets.js';
import type { HabitatMode, InteractTool, MyceliumSettings } from './types.js';

export const VOXEL_RES = 128;
export const MAX_AGENTS = 1048576; // 1,048,576 3D agents!

export interface Camera3DState {
  eye: [number, number, number];
  forward: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  tanHalfFov: number;
  aspect: number;
}

export interface ToolInteraction {
  active: boolean;
  pos: [number, number, number]; // in [-1, 1]^3
}

const HABITAT_CODE: Record<HabitatMode, number> = {
  sphere: 0,
  torus: 1,
  cortex: 2,
  cube: 3,
};

const TOOL_CODE: Record<InteractTool, number> = {
  orbit: 0,
  nutrient: 1,
  repel: 2,
  burst: 3,
};

export class MyceliumEngine {
  readonly device: GPUDevice;

  private agentsBuffer: GPUBuffer;
  private depositBuffer: GPUBuffer;
  private simUniformBuffer: GPUBuffer;
  private renderUniformBuffer: GPUBuffer;

  private trailTexA: GPUTexture;
  private trailTexB: GPUTexture;
  private linearSampler: GPUSampler;
  private ping = 0;
  private renderPing = 0;

  private initPipeline: GPUComputePipeline;
  private stepPipeline: GPUComputePipeline;
  private diffusePipeline: GPUComputePipeline;
  private renderPipeline: GPURenderPipeline;

  private initBG: GPUBindGroup;
  private stepBGs: [GPUBindGroup, GPUBindGroup];
  private diffuseBGs: [GPUBindGroup, GPUBindGroup];
  private renderBGs: [GPUBindGroup, GPUBindGroup];

  private frameIdx = 0;
  private startTime = performance.now();

  beacons: Array<{ pos: [number, number, number]; strength: number }> = [
    { pos: [0.35, 0.2, 0.15], strength: 0 },
    { pos: [-0.35, -0.2, -0.15], strength: 0 },
  ];
  private nextBeaconSlot = 0;

  constructor(device: GPUDevice, format: GPUTextureFormat) {
    this.device = device;

    this.agentsBuffer = device.createBuffer({
      size: MAX_AGENTS * 32,
      usage: GPUBufferUsage.STORAGE,
    });

    this.depositBuffer = device.createBuffer({
      size: VOXEL_RES * VOXEL_RES * VOXEL_RES * 3 * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.simUniformBuffer = device.createBuffer({
      size: 96,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.renderUniformBuffer = device.createBuffer({
      size: 192,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const mk3D = () =>
      device.createTexture({
        size: [VOXEL_RES, VOXEL_RES, VOXEL_RES],
        dimension: '3d',
        format: 'rgba16float',
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.STORAGE_BINDING |
          GPUTextureUsage.COPY_DST,
      });

    this.trailTexA = mk3D();
    this.trailTexB = mk3D();

    this.linearSampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      addressModeW: 'clamp-to-edge',
    });

    const initMod = device.createShaderModule({ code: INIT_AGENTS_WGSL });
    const stepMod = device.createShaderModule({ code: STEP_AGENTS_WGSL });
    const diffMod = device.createShaderModule({ code: DIFFUSE_DECAY_WGSL });
    const volMod = device.createShaderModule({ code: VOLUMETRIC_RENDER_WGSL });

    this.initPipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module: initMod, entryPoint: 'init_agents' },
    });

    this.stepPipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module: stepMod, entryPoint: 'step_agents' },
    });

    this.diffusePipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module: diffMod, entryPoint: 'diffuse_decay' },
    });

    this.renderPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: volMod, entryPoint: 'vs_vol' },
      fragment: { module: volMod, entryPoint: 'fs_vol', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });

    this.initBG = device.createBindGroup({
      layout: this.initPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.simUniformBuffer } },
        { binding: 1, resource: { buffer: this.agentsBuffer } },
      ],
    });

    const viewA = this.trailTexA.createView();
    const viewB = this.trailTexB.createView();

    const mkStepBG = (readView: GPUTextureView) =>
      device.createBindGroup({
        layout: this.stepPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.simUniformBuffer } },
          { binding: 1, resource: { buffer: this.agentsBuffer } },
          { binding: 2, resource: readView },
          { binding: 3, resource: this.linearSampler },
          { binding: 4, resource: { buffer: this.depositBuffer } },
        ],
      });

    const mkDiffBG = (readView: GPUTextureView, writeView: GPUTextureView) =>
      device.createBindGroup({
        layout: this.diffusePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.simUniformBuffer } },
          { binding: 1, resource: readView },
          { binding: 2, resource: writeView },
          { binding: 3, resource: { buffer: this.depositBuffer } },
        ],
      });

    const mkRenderBG = (readView: GPUTextureView) =>
      device.createBindGroup({
        layout: this.renderPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.renderUniformBuffer } },
          { binding: 1, resource: readView },
          { binding: 2, resource: this.linearSampler },
        ],
      });

    this.stepBGs = [mkStepBG(viewA), mkStepBG(viewB)];
    this.diffuseBGs = [mkDiffBG(viewA, viewB), mkDiffBG(viewB, viewA)];
    this.renderBGs = [mkRenderBG(viewB), mkRenderBG(viewA)];
  }

  dropBeacon(pos: [number, number, number]): void {
    this.beacons[this.nextBeaconSlot] = { pos: [...pos], strength: 1.0 };
    this.nextBeaconSlot = (this.nextBeaconSlot + 1) % 2;
  }

  clearBeacons(): void {
    this.beacons[0].strength = 0;
    this.beacons[1].strength = 0;
  }

  private writeSimUniforms(settings: MyceliumSettings, dt: number, tool: ToolInteraction): void {
    const buf = new ArrayBuffer(96);
    const u32 = new Uint32Array(buf);
    const f32 = new Float32Array(buf);

    u32[0] = settings.agentCount;
    u32[1] = HABITAT_CODE[settings.habitat];
    u32[2] = this.frameIdx;
    u32[3] = TOOL_CODE[settings.tool];

    f32[4] = (settings.sensorAngleDeg * Math.PI) / 180;
    f32[5] = settings.sensorDist;
    f32[6] = settings.turnSpeed;
    f32[7] = settings.moveSpeed;

    f32[8] = settings.decayRate;
    f32[9] = settings.diffuseRate;
    f32[10] = settings.speciesInteraction;
    f32[11] = dt;

    f32[12] = tool.pos[0];
    f32[13] = tool.pos[1];
    f32[14] = tool.pos[2];
    f32[15] = tool.active ? 1.0 : 0.0;

    f32[16] = this.beacons[0].pos[0];
    f32[17] = this.beacons[0].pos[1];
    f32[18] = this.beacons[0].pos[2];
    f32[19] = this.beacons[0].strength;

    f32[20] = this.beacons[1].pos[0];
    f32[21] = this.beacons[1].pos[1];
    f32[22] = this.beacons[1].pos[2];
    f32[23] = this.beacons[1].strength;

    this.device.queue.writeBuffer(this.simUniformBuffer, 0, buf);
  }

  reset(settings: MyceliumSettings): void {
    this.frameIdx++;
    this.clearBeacons();
    this.writeSimUniforms(settings, 1 / 60, { active: false, pos: [0, 0, 0] });

    // Clear 3D pheromone textures & deposit buffer
    const zeros = new Uint8Array(VOXEL_RES * VOXEL_RES * VOXEL_RES * 8);
    this.device.queue.writeTexture(
      { texture: this.trailTexA },
      zeros,
      { bytesPerRow: VOXEL_RES * 8, rowsPerImage: VOXEL_RES },
      [VOXEL_RES, VOXEL_RES, VOXEL_RES]
    );
    this.device.queue.writeTexture(
      { texture: this.trailTexB },
      zeros,
      { bytesPerRow: VOXEL_RES * 8, rowsPerImage: VOXEL_RES },
      [VOXEL_RES, VOXEL_RES, VOXEL_RES]
    );

    const enc = this.device.createCommandEncoder();
    enc.clearBuffer(this.depositBuffer);
    const pass = enc.beginComputePass();
    pass.setPipeline(this.initPipeline);
    pass.setBindGroup(0, this.initBG);
    pass.dispatchWorkgroups(Math.ceil(MAX_AGENTS / 128));
    pass.end();
    this.device.queue.submit([enc.finish()]);
  }

  stepAndRender(
    targetTexture: GPUTexture,
    dt: number,
    settings: MyceliumSettings,
    cam: Camera3DState,
    tool: ToolInteraction
  ): void {
    const enc = this.device.createCommandEncoder();

    if (!settings.paused) {
      this.frameIdx++;
      this.writeSimUniforms(settings, Math.min(dt, 1 / 30), tool);

      const cPass = enc.beginComputePass();
      // 1. Step 1,048,576 3D Physarum Agents + atomic pheromone deposit
      cPass.setPipeline(this.stepPipeline);
      cPass.setBindGroup(0, this.stepBGs[this.ping]);
      cPass.dispatchWorkgroups(Math.ceil(settings.agentCount / 128));

      // 2. 128^3 3D Pheromone Diffusion + Decay + Deposit Clear
      cPass.setPipeline(this.diffusePipeline);
      cPass.setBindGroup(0, this.diffuseBGs[this.ping]);
      cPass.dispatchWorkgroups(VOXEL_RES / 4, VOXEL_RES / 4, VOXEL_RES / 4);
      cPass.end();
      this.renderPing = this.ping;
      this.ping = 1 - this.ping;
    }

    // 3. Upload Volumetric Render Uniforms
    const pal = getPalette(settings.paletteId);
    const rBuf = new Float32Array(48);
    const elapsed = (performance.now() - this.startTime) * 0.001;

    rBuf[0] = cam.eye[0];
    rBuf[1] = cam.eye[1];
    rBuf[2] = cam.eye[2];
    rBuf[3] = elapsed;

    rBuf[4] = cam.forward[0];
    rBuf[5] = cam.forward[1];
    rBuf[6] = cam.forward[2];
    rBuf[7] = cam.tanHalfFov;

    rBuf[8] = cam.right[0];
    rBuf[9] = cam.right[1];
    rBuf[10] = cam.right[2];
    rBuf[11] = cam.aspect;

    rBuf[12] = cam.up[0];
    rBuf[13] = cam.up[1];
    rBuf[14] = cam.up[2];
    rBuf[15] = HABITAT_CODE[settings.habitat];

    rBuf[16] = pal.col0[0];
    rBuf[17] = pal.col0[1];
    rBuf[18] = pal.col0[2];
    rBuf[19] = settings.densityGain;

    rBuf[20] = pal.col1[0];
    rBuf[21] = pal.col1[1];
    rBuf[22] = pal.col1[2];
    rBuf[23] = settings.exposure;

    rBuf[24] = pal.col2[0];
    rBuf[25] = pal.col2[1];
    rBuf[26] = pal.col2[2];
    rBuf[27] = settings.showVessel ? 1.0 : 0.0;

    rBuf[28] = pal.bgDeep[0];
    rBuf[29] = pal.bgDeep[1];
    rBuf[30] = pal.bgDeep[2];
    rBuf[31] = tool.active ? 1.0 : 0.0;

    rBuf[32] = pal.bgMid[0];
    rBuf[33] = pal.bgMid[1];
    rBuf[34] = pal.bgMid[2];
    rBuf[35] = TOOL_CODE[settings.tool];

    rBuf[36] = tool.pos[0];
    rBuf[37] = tool.pos[1];
    rBuf[38] = tool.pos[2];
    rBuf[39] = 0;

    rBuf[40] = this.beacons[0].pos[0];
    rBuf[41] = this.beacons[0].pos[1];
    rBuf[42] = this.beacons[0].pos[2];
    rBuf[43] = this.beacons[0].strength;

    rBuf[44] = this.beacons[1].pos[0];
    rBuf[45] = this.beacons[1].pos[1];
    rBuf[46] = this.beacons[1].pos[2];
    rBuf[47] = this.beacons[1].strength;

    this.device.queue.writeBuffer(this.renderUniformBuffer, 0, rBuf);

    const rPass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: targetTexture.createView(),
          clearValue: { r: 0.008, g: 0.015, b: 0.025, a: 1.0 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    rPass.setPipeline(this.renderPipeline);
    rPass.setBindGroup(0, this.renderBGs[this.renderPing]);
    rPass.draw(3);
    rPass.end();

    this.device.queue.submit([enc.finish()]);
  }
}
