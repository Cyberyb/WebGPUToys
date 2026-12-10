export type BubbleMaterialId = 'soap-bubble' | 'liquid-bismuth' | 'black-pearl' | 'iridescent-crystal';

export type BubbleTool = 'blow' | 'poke' | 'inject' | 'orbit';

export interface BubblePreset {
  id: BubbleMaterialId;
  name: string;
  subtitle: string;
  swatch: string;
  nFilm: number;          // Thin film refractive index (e.g. 1.33 soap, 2.15 bismuth oxide)
  nCore: number;          // Interior substrate index (1.0 air for soap bubble, 1.52 crystal, >2 metal)
  minThicknessNm: number; // Mapped from fluid h = 0
  maxThicknessNm: number; // Mapped from fluid h = 1
  transparency: number;   // 1.0 = hollow translucent bubble, 0.0 = opaque metallic/pearl
  metallic: number;       // 0.0 = dielectric, 1.0 = oxidized liquid metal
  substrateColor: [number, number, number];
  bgDeep: [number, number, number];
  bgMid: [number, number, number];
  iridescenceBoost: number;
}

export interface ElasticRipple {
  dir: [number, number, number];
  age: number;
  strength: number;
  freq: number;
}

export interface AureliaSettings {
  presetId: BubbleMaterialId;
  tool: BubbleTool;
  thicknessOffsetNm: number; // Shifts entire nanometer thickness spectrum (-250..+450 nm)
  thicknessRangeNm: number;  // Controls contrast/band count (200..1100 nm)
  vorticity: number;         // Vorticity confinement strength (0..18)
  gravityDrain: number;      // Gravity film drainage speed (0..2.0)
  elasticity: number;        // Membrane wobble amplitude (0..2.0)
  swirlForce: number;        // Ambient Marangoni convection (0..2.0)
  exposure: number;
  autoRotate: boolean;
  studioLight: 'gallery' | 'noir' | 'golden';
  paused: boolean;
  immersive: boolean;
}
