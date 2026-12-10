export type ObjType = 'prism' | 'sphere' | 'lens' | 'diamond' | 'mirror' | 'cylinder';

export type OpticalMaterialId =
  | 'flint-sf11'
  | 'crown-bk7'
  | 'diamond'
  | 'hyper-crystal'
  | 'quartz'
  | 'silver-mirror';

export interface OpticalMaterial {
  id: OpticalMaterialId;
  name: string;
  subtitle: string;
  matKind: 0 | 1; // 0: dielectric, 1: mirror
  iorA: number;
  dispersionB: number;
  absorption: number;
  roughness: number;
  tint: [number, number, number];
}

export interface OpticalObject {
  id: number;
  type: ObjType;
  x: number;
  z: number;
  radius: number;
  height: number;
  yaw: number; // radians
  materialId: OpticalMaterialId;
  roughness: number;
  extra: number; // thickness / curvature factor
}

export type SpectrumMode = 0 | 1 | 2 | 3; // 0: White D65, 1: Warm Tungsten, 2: RGB Tri-Laser, 3: Monochromatic

export interface LightSource {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  width: number;
  spread: number;
  intensity: number;
  spectrumMode: SpectrumMode;
  monoWavelengthNm: number;
  enabled: boolean;
}

export interface BenchSettings {
  presetId: string;
  dispersionBoost: number;
  hazeDensity: number;
  exposure: number;
  bloomStrength: number;
  overheadSpot: boolean;
  showGridHoles: boolean;
  ambientLevel: number;
  maxBounces: number;
  photonsPerFrame: number;
  immersive: boolean;
}

export interface BenchPreset {
  id: string;
  name: string;
  subtitle: string;
  light: LightSource;
  overheadSpot: boolean;
  hazeDensity: number;
  dispersionBoost: number;
  cameraYaw: number;
  cameraPitch: number;
  cameraDist: number;
  objects: Omit<OpticalObject, 'id'>[];
}
