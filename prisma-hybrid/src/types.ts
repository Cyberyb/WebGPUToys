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
  tint: [number, number, number];
}

export interface OpticalObject {
  id: number;
  type: ObjType;
  x: number;
  z: number;
  radius: number;
  height: number;
  yaw: number;
  materialId: OpticalMaterialId;
  extra: number;
}

export type SpectrumMode = 0 | 1 | 2 | 3; // 0: D65 White, 1: Warm, 2: Tri-Laser, 3: Monochromatic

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

export interface HybridSettings {
  presetId: string;
  spectralBands: 3 | 6 | 8;   // Stratified camera wavelengths per refractive pixel
  dispersionBoost: number;
  hazeDensity: number;
  exposure: number;
  bloomStrength: number;
  overheadSpot: boolean;
  showGridHoles: boolean;
  causticFilter: boolean;     // 5-tap separable Gaussian filter on QMC caustic map
  autoSpinPrism: boolean;     // Live animated prism rotation to showcase zero-lag real-time rendering!
  autoOrbit: boolean;         // Smooth continuous camera orbit to showcase zero-noise motion!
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
