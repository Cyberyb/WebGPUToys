export type PipelineId = 'deferred' | 'forward-plus' | 'gpu-driven' | 'hybrid-rt';

export type SimViewMode = 'micro' | 'macro';

export type MicroFlowStyle = 'trace' | 'pipelined';

export type MicroPipelineArch = 'classic-vs' | 'mesh-shader';

export type MicroStageId =
  | 'cmd'
  | 'ia'
  | 'vs'
  | 'prim'
  | 'raster'
  | 'ps'
  | 'tex'
  | 'rop';

export type ResolutionId = '1080p' | '1440p' | '4k';

export type HardwareModuleId =
  | 'host'
  | 'cmd'
  | 'geom'
  | 'raster'
  | 'sm'
  | 'l1tex'
  | 'l2'
  | 'rop'
  | 'vram';

export type ShaderStage = 'VS' | 'MESH' | 'PS' | 'CS' | 'RT' | 'IDLE';

export type BottleneckKind =
  | 'VRAM 显存带宽瓶颈'
  | 'SM 算力 / ALU 瓶颈'
  | '寄存器 / Occupancy 受限'
  | 'TEX / L1 纹理采样瓶颈'
  | '前端几何 / 光栅化瓶颈'
  | 'ROP 像素填充率瓶颈'
  | '同步屏障空泡 (Sync Bubble)';

export interface WorkloadConfig {
  pipelineId: PipelineId;
  resolution: ResolutionId;
  trianglesM: number;       // Millions of scene triangles (0.5 .. 30)
  avgTriAreaPx: number;     // Average triangle screen area in px (1.0 .. 40.0)
  overdraw: number;         // Average depth complexity / overdraw (1.0 .. 6.0)
  shaderRegs: number;       // Shader register pressure scale (32 .. 192 regs/thread)
  texTaps: number;          // Texture samples per shaded pixel (2 .. 24)
  drawCalls: number;        // CPU draw calls (100 .. 8000)
  earlyZ: boolean;          // Hi-Z / Early-Z rejection
  asyncCompute: boolean;    // Async Compute queue overlap
  dccCompression: boolean;  // Delta Color Compression on ROP <-> VRAM
  strictBarriers: boolean;  // Insert explicit UAV/RT sync barriers between passes
}

export interface PassSpec {
  id: string;
  name: string;
  shortName: string;
  description: string;
  queue: 'graphics' | 'async-compute';
  asyncEligible: boolean;
  primaryStage: ShaderStage;
  usesVertex: boolean;
  usesMeshShader: boolean;
  usesRasterPS: boolean;
  usesCompute: boolean;
  usesRT: boolean;
  triScale: number;          // Fraction of scene triangles processed
  drawCallScale: number;     // Fraction of scene drawcalls
  supportsEarlyZ: boolean;
  resScale: number;          // Resolution multiplier (e.g. 0.5 for half-res SSAO)
  rtCount: number;           // Active render target attachments (e.g. 4 for G-Buffer)
  bytesPerPixelRW: number;   // Base framebuffer/UAV bytes per pixel
  aluOpsPerPx: number;       // Base FMA ops per pixel/thread
  texTapScale: number;       // Multiplier on user texTaps
  baseRegs: number;          // Base register demand per thread
  sharedMemKB: number;       // Shared memory per threadgroup (KB)
  baseL1Hit: number;         // Base L1/TEX cache hit rate (0..1)
  workingSetMB: number;      // Base L2 working set at 1440p (MB)
  barrierAfter: boolean;
}

export interface PipelinePreset {
  id: PipelineId;
  name: string;
  subtitle: string;
  tag: string;
  passes: PassSpec[];
}

export interface PassSimResult {
  spec: PassSpec;
  startMs: number;
  endMs: number;
  durationMs: number;
  bubbleMs: number;
  runningAsync: boolean;
  bottleneck: BottleneckKind;
  // Hardware unit loads [0..1]
  loadCmd: number;
  loadGeom: number;
  loadRaster: number;
  loadSmAlu: number;
  loadTex: number;
  loadL2: number;
  loadRop: number;
  loadVram: number;
  // Detailed microarchitecture counters
  occupancy: number;          // [0..1]
  activeWarpsPerSm: number;   // 0..48
  effectiveRegs: number;
  quadEfficiency: number;     // [0.25..1.0]
  earlyZKillRate: number;     // [0..0.9]
  l1HitRate: number;          // [0..1]
  l2HitRate: number;          // [0..1]
  vramBandwidthGBs: number;
  l2BandwidthGBs: number;
  vramTrafficMB: number;
  // Warp stall breakdown (sum ~ 1.0)
  stallAlu: number;
  stallTex: number;
  stallVram: number;
  stallSync: number;
  stallFrontend: number;
  // Bus packet rates [0..1] for animated Die-Shot flows
  flowHostToCmd: number;
  flowCmdToGeom: number;
  flowCmdToSm: number;
  flowL2ToGeom: number;
  flowSmToGeom: number;
  flowGeomToRaster: number;
  flowRasterToSm: number;
  flowSmToL1: number;
  flowL1ToL2: number;
  flowSmToRop: number;
  flowRopToL2: number;
  flowL2ToVram: number;
}

export interface FrameSimResult {
  pipeline: PipelinePreset;
  passes: PassSimResult[];
  totalFrameMs: number;
  estimatedFps: number;
  dominantBottleneck: BottleneckKind;
  avgOccupancy: number;
  avgVramGBs: number;
  peakVramGBs: number;
  avgL2HitRate: number;
  totalVramMB: number;
  diagnosticTitle: string;
  diagnosticDetail: string;
  optimizationTip: string;
}

export interface InstantGpuState {
  timeMs: number;
  activePasses: PassSimResult[];
  inBarrierBubble: boolean;
  // Blended instant loads [0..1]
  loadHost: number;
  loadCmd: number;
  loadGeom: number;
  loadRaster: number;
  loadSmAlu: number;
  loadTex: number;
  loadL2: number;
  loadRop: number;
  loadVram: number;
  occupancy: number;
  activeWarpsPerSm: number;
  quadEfficiency: number;
  earlyZKillRate: number;
  l1HitRate: number;
  l2HitRate: number;
  vramBandwidthGBs: number;
  l2BandwidthGBs: number;
  stallAlu: number;
  stallTex: number;
  stallVram: number;
  stallSync: number;
  stallFrontend: number;
  bottleneck: BottleneckKind;
  // Per-SM stage assignment for the 24-SM Die Grid
  smStages: ShaderStage[];
  smStalls: Array<'alu' | 'tex' | 'vram' | 'sync' | 'idle'>;
  // Bus flow intensities
  flows: {
    hostToCmd: number;
    cmdToGeom: number;
    cmdToSm: number;
    l2ToGeom: number;
    smToGeom: number;
    geomToRaster: number;
    rasterToSm: number;
    smToL1: number;
    l1ToL2: number;
    smToRop: number;
    ropToL2: number;
    l2ToVram: number;
  };
  // Optional micro-pipeline overlay metadata (present in micro mode)
  micro?: {
    arch: MicroPipelineArch;
    style: MicroFlowStyle;
    activeStageId: MicroStageId;
    activeStageIndex: number;
    stageProgress: number; // [0..1] within current stage
    highlightedModules: HardwareModuleId[];
    activeBusLabels: Partial<Record<keyof InstantGpuState['flows'], string>>;
    funnel: MicroFunnelMetrics;
  };
}

export interface MicroFunnelMetrics {
  drawCalls: number;
  inputIndices: number;
  uniqueVertices: number;
  ptvcHitRate: number;
  vsWarps: number;
  assembledTris: number;
  survivingTris: number;
  backfaceCullRate: number;
  generatedQuads: number;
  quadEfficiency: number;
  earlyZKillRate: number;
  shadedPixels: number;
  psWarps: number;
  texRequests: number;
  l1HitRate: number;
  l2HitRate: number;
  ropWrites: number;
  vramWriteMB: number;
  dccSavedPct: number;
}

export interface MicroStageSpec {
  id: MicroStageId;
  index: number;
  shortName: string;
  name: string;
  hardwareUnit: string;
  primaryModules: HardwareModuleId[];
  color: string;
  inputData: string;
  operation: string;
  outputData: string;
  engineeringNote: string;
  weight: number; // relative timeline share
}

export interface MicroPipelineResult {
  arch: MicroPipelineArch;
  stages: MicroStageSpec[];
  totalCycleUnits: number;
  stageStarts: number[];
  stageEnds: number[];
  funnel: MicroFunnelMetrics;
  bottleneckStage: MicroStageId;
  bottleneckReason: string;
}
