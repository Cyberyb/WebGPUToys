export type PaintTool =
  | 'neon'
  | 'wall'
  | 'bounce'
  | 'glass'
  | 'orb'
  | 'torch'
  | 'eraser';

export interface ColorSwatch {
  id: string;
  name: string;
  hex: string;
  rgb: [number, number, number];
}

export interface PhysicsOrb {
  x: number; // normalized [0, 1]
  y: number; // normalized [0, 1]
  vx: number;
  vy: number;
  radius: number; // in sim pixels
  rgb: [number, number, number];
  intensity: number;
}

export interface StrokeOp {
  x0: number; // normalized [0, 1]
  y0: number;
  x1: number;
  y1: number;
  radius: number; // normalized to simH
  tool: PaintTool;
  rgb: [number, number, number];
  intensity: number;
}

export interface LumenSettings {
  presetId: string;
  tool: PaintTool;
  colorId: string;
  rainbowBrush: boolean;
  brushRadius: number;    // in sim pixels
  lightIntensity: number; // HDR multiplier
  multiBounce: boolean;
  bounceStrength: number;
  ambientSky: boolean;
  gravity: boolean;
  orbsPaused: boolean;
  exposure: number;
  bloomStrength: number;
  showSdfDebug: boolean;
  immersive: boolean;
}

export interface ScenePreset {
  id: string;
  name: string;
  subtitle: string;
  ambientSky: boolean;
  gravity: boolean;
  strokes: StrokeOp[];
  orbs: PhysicsOrb[];
}
