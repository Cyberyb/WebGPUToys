export type HabitatMode = 'sphere' | 'torus' | 'cortex' | 'cube';

export type InteractTool = 'orbit' | 'nutrient' | 'repel' | 'burst';

export interface BioPalette {
  id: string;
  name: string;
  swatch: string;
  col0: [number, number, number];
  col1: [number, number, number];
  col2: [number, number, number];
  bgDeep: [number, number, number];
  bgMid: [number, number, number];
}

export interface MyceliumPreset {
  id: string;
  name: string;
  subtitle: string;
  habitat: HabitatMode;
  paletteId: string;
  sensorAngleDeg: number;
  sensorDist: number;
  turnSpeed: number;
  moveSpeed: number;
  decayRate: number;
  diffuseRate: number;
  speciesInteraction: number;
  densityGain: number;
}

export interface MyceliumSettings {
  presetId: string;
  habitat: HabitatMode;
  paletteId: string;
  tool: InteractTool;
  agentCount: number;        // 262144 | 524288 | 1048576
  sensorAngleDeg: number;    // 15..65 deg
  sensorDist: number;        // 2..14 voxels
  turnSpeed: number;         // 1..14
  moveSpeed: number;         // 8..38 voxels/s
  decayRate: number;         // 0.88..0.992
  diffuseRate: number;       // 0.05..0.85
  speciesInteraction: number;// -1.0 (compete) .. +0.6 (symbiotic)
  densityGain: number;       // volumetric optical density
  exposure: number;
  showVessel: boolean;
  autoRotate: boolean;
  paused: boolean;
  immersive: boolean;
}
