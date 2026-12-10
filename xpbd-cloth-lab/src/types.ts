export type ToolMode = 'grab' | 'cut' | 'wind' | 'wet' | 'burn';

export type ColliderMode = 'none' | 'sphere' | 'torus' | 'pedestal';

export type PinMode = 'top-edge' | 'four-corners' | 'two-corners' | 'drape-center';

export type WeaveType = 0 | 1 | 2 | 3 | 4; // 0: sheer, 1: satin, 2: velvet, 3: twill denim, 4: hex mesh

export interface FabricPreset {
  id: string;
  name: string;
  subtitle: string;
  swatch: string;
  // Optical parameters
  baseColor: [number, number, number];
  sheenColor: [number, number, number];
  transmissionColor: [number, number, number];
  weaveType: WeaveType;
  weaveScale: number;
  baseOpacity: number;
  sheenRoughness: number;
  anisotropy: number;
  metallic: number;
  // Physical XPBD parameters
  complianceX: number;      // Weft compliance (lower = stiffer)
  complianceY: number;      // Warp compliance
  complianceShear: number;
  complianceBend: number;
  tearStrainX: number;      // Stretch ratio above 1.0 to tear horizontally (e.g. 0.55 = 155% rest length)
  tearStrainY: number;      // Stretch ratio above 1.0 to tear vertically
  damping: number;
  massScale: number;
  aerodynamicDrag: number;
}

export interface SimulationConfig {
  presetId: string;
  tool: ToolMode;
  brushRadius: number;
  collider: ColliderMode;
  pinMode: PinMode;
  gravity: number;
  windStrength: number;
  windAngle: number;
  windPaused: boolean;
  substeps: number;
  tearMultiplier: number;     // User multiplier for tear threshold (0.4 = fragile, 2.0 = tough)
  stiffnessMultiplier: number; // User multiplier for stiffness
  sideLight: boolean;
  stressView: boolean;
  showMicroThreads: boolean;
  audioEnabled: boolean;
  immersive: boolean;
}

export interface TelemetryData {
  fps: number;
  tornEdges: number;
  totalEdges: number;
  frameTears: number;
  peakStrain: number;
  activeBurns: number;
}
