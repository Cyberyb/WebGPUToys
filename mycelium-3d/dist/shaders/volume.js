import { MYCELIUM_COMMON_WGSL } from './physarum.js';
export const VOLUMETRIC_RENDER_WGSL = MYCELIUM_COMMON_WGSL + /* wgsl */ `
struct RenderUniforms {
  camPos: vec4<f32>,      // xyz: eye, w: time
  camForward: vec4<f32>,  // xyz: fwd, w: tanHalfFov
  camRight: vec4<f32>,    // xyz: right, w: aspect
  camUp: vec4<f32>,       // xyz: up, w: habitatMode (as f32)
  col0: vec4<f32>,        // rgb: species 0, w: densityGain
  col1: vec4<f32>,        // rgb: species 1, w: exposure
  col2: vec4<f32>,        // rgb: species 2, w: showVessel
  bgDeep: vec4<f32>,      // rgb: abyssal deep, w: toolActive
  bgMid: vec4<f32>,       // rgb: abyssal halo, w: toolMode
  interactPos: vec4<f32>, // xyz in [-1, 1], w: pad
  beacon0: vec4<f32>,     // xyz in [-1, 1], w: active
  beacon1: vec4<f32>,     // xyz in [-1, 1], w: active
};

@group(0) @binding(0) var<uniform> ren: RenderUniforms;
@group(0) @binding(1) var trailTex: texture_3d<f32>;
@group(0) @binding(2) var linSampler: sampler;

struct VOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_vol(@builtin(vertex_index) vid: u32) -> VOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = pts[vid];
  var out: VOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.ndc = p;
  return out;
}

fn intersectBox(ro: vec3<f32>, rd: vec3<f32>) -> vec2<f32> {
  let invRd = 1.0 / (rd + vec3<f32>(1e-7));
  let t0 = (-vec3<f32>(1.0) - ro) * invRd;
  let t1 = ( vec3<f32>(1.0) - ro) * invRd;
  let tMin = min(t0, t1);
  let tMax = max(t0, t1);
  let tNear = max(max(tMin.x, tMin.y), tMin.z);
  let tFar = min(min(tMax.x, tMax.y), tMax.z);
  return vec2<f32>(max(tNear, 0.0), tFar);
}

// Interleaved Gradient Noise to eliminate volumetric slicing bands completely
fn ign(p: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn acesToneMap(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_vol(in: VOut) -> @location(0) vec4<f32> {
  let ro = ren.camPos.xyz;
  let rd = normalize(
    ren.camForward.xyz
    + ren.camRight.xyz * (in.ndc.x * ren.camRight.w * ren.camForward.w)
    + ren.camUp.xyz * (in.ndc.y * ren.camForward.w)
  );

  // Abyssal museum darkroom backdrop with soft radial depth glow
  let r2 = dot(in.ndc * vec2<f32>(1.0, 0.85), in.ndc * vec2<f32>(1.0, 0.85));
  var bg = mix(ren.bgMid.rgb, ren.bgDeep.rgb, clamp(r2 * 0.85, 0.0, 1.0));
  // Subtle micro-plankton ambient stardust shimmer in the deep background
  let starHash = fract(sin(dot(floor(in.pos.xy * 0.5), vec2<f32>(127.1, 311.7))) * 43758.5453);
  if (starHash > 0.9985) {
    bg += vec3<f32>(0.18, 0.28, 0.36) * (0.5 + 0.5 * sin(ren.camPos.w * 2.0 + starHash * 40.0));
  }

  let boxHit = intersectBox(ro, rd);
  if (boxHit.x >= boxHit.y) {
    let mapped = acesToneMap(bg * ren.col1.w);
    return vec4<f32>(pow(mapped, vec3<f32>(1.0 / 2.2)), 1.0);
  }

  let habitatMode = u32(ren.camUp.w + 0.5);
  let densityGain = ren.col0.w;
  let showVessel = ren.col2.w > 0.5;

  // Optional subtle outer glass specimen vessel Fresnel shell
  var vesselGlow = vec3<f32>(0.0);
  if (showVessel) {
    var tv = boxHit.x;
    for (var vi = 0; vi < 44; vi++) {
      if (tv > boxHit.y) { break; }
      let vp = ro + rd * tv;
      let d = habitatSDF(vp, habitatMode);
      if (d < 0.004) {
        let vn = habitatNormal(vp, habitatMode);
        let fres = pow(1.0 - abs(dot(-rd, vn)), 5.2);
        let rimLight = pow(max(dot(vn, normalize(vec3<f32>(0.6, 0.8, 0.4))), 0.0), 28.0);
        vesselGlow = mix(ren.col0.rgb, vec3<f32>(0.72, 0.90, 1.0), 0.55) * fres * 0.28 + vec3<f32>(0.75, 0.88, 1.0) * rimLight * 0.16;
        break;
      }
      tv += max(d, 0.015);
    }
  }

  // Front-to-back Volumetric Raymarching through 128^3 rgba16float 3D Pheromone Volume!
  let numSteps = 128;
  let marchLen = boxHit.y - boxHit.x;
  let stepLen = marchLen / f32(numSteps);
  let jitter = ign(in.pos.xy);
  var t = boxHit.x + stepLen * jitter;

  var accumCol = vec3<f32>(0.0);
  var transmittance = 1.0;

  let lightDir = normalize(vec3<f32>(0.55, 0.78, 0.42));
  let texStep = 1.0 / VOXEL_RES_F;

  for (var i = 0; i < numSteps; i++) {
    if (transmittance < 0.018 || t > boxHit.y) { break; }
    let p = ro + rd * t;
    let uvw = p * 0.5 + 0.5;

    let raw = textureSampleLevel(trailTex, linSampler, uvw, 0.0).rgb;
    let totalD = raw.x + raw.y + raw.z;

    if (totalD > 0.025) {
      // High-contrast nonlinear density shaping reveals razor-fine 3D capillary dendrites & rich saturation!
      let shaped = pow(totalD * 0.42, 1.48) * densityGain;

      // Vivid species-separated bioluminescence color (preserve jewel-like hue saturation!)
      let invSum = 1.0 / max(totalD, 1e-4);
      let w0 = pow(raw.x * invSum, 1.35);
      let w1 = pow(raw.y * invSum, 1.35);
      let w2 = pow(raw.z * invSum, 1.35);
      let wNorm = 1.0 / max(w0 + w1 + w2, 1e-4);
      var bioCol = (ren.col0.rgb * w0 + ren.col1.rgb * w1 + ren.col2.rgb * w2) * wNorm;

      // Subtle hot incandescent gleam only at the very densest arterial synaptic junctions
      let hotCore = smoothstep(2.2, 6.8, totalD);
      bioCol = mix(bioCol, vec3<f32>(1.0, 0.96, 0.88), hotCore * 0.34);

      // Sculptural 3D density-gradient directional & rim shading for crisp depth separation!
      var shade = 0.65;
      if (totalD > 0.14) {
        let gx = dot(textureSampleLevel(trailTex, linSampler, uvw + vec3<f32>(texStep, 0.0, 0.0), 0.0).rgb, vec3<f32>(1.0)) - totalD;
        let gy = dot(textureSampleLevel(trailTex, linSampler, uvw + vec3<f32>(0.0, texStep, 0.0), 0.0).rgb, vec3<f32>(1.0)) - totalD;
        let gz = dot(textureSampleLevel(trailTex, linSampler, uvw + vec3<f32>(0.0, 0.0, texStep), 0.0).rgb, vec3<f32>(1.0)) - totalD;
        let grad = vec3<f32>(gx, gy, gz);
        let gLen = length(grad);
        if (gLen > 0.004) {
          let n = -grad / gLen;
          let ndl = max(dot(n, lightDir), 0.0);
          let fresBio = pow(1.0 - max(dot(n, -rd), 0.0), 2.8);
          shade = 0.32 + 1.15 * ndl + 0.58 * fresBio;
        }
      }

      // Rich Beer-Lambert optical absorption & emission
      let sigmaA = shaped * 2.35;
      let stepAlpha = 1.0 - exp(-sigmaA * stepLen * 2.4);
      let emit = bioCol * (shaped * shade * 1.15) * stepLen;

      accumCol += transmittance * emit;
      transmittance *= (1.0 - stepAlpha * 0.92);
    }

    // Render subtle glowing 3D nutrient beacons & active cursor indicator inside the volume!
    if (ren.beacon0.w > 0.05) {
      let db = length(p - ren.beacon0.xyz);
      if (db < 0.09) {
        accumCol += transmittance * vec3<f32>(1.0, 0.92, 0.65) * exp(-db * 32.0) * 1.6 * stepLen * 12.0;
      }
    }
    if (ren.beacon1.w > 0.05) {
      let db = length(p - ren.beacon1.xyz);
      if (db < 0.09) {
        accumCol += transmittance * vec3<f32>(0.55, 1.0, 0.85) * exp(-db * 32.0) * 1.6 * stepLen * 12.0;
      }
    }
    if (ren.bgDeep.w > 0.5) {
      let dtc = length(p - ren.interactPos.xyz);
      if (dtc < 0.14) {
        let toolCol = select(vec3<f32>(1.0, 0.35, 0.45), vec3<f32>(0.85, 1.0, 0.65), ren.bgMid.w < 1.5);
        accumCol += transmittance * toolCol * exp(-dtc * 24.0) * 1.5 * stepLen * 10.0;
      }
    }

    t += stepLen;
  }

  var finalCol = accumCol + bg * transmittance + vesselGlow;
  finalCol *= ren.col1.w;

  let mapped = acesToneMap(finalCol);
  let srgb = pow(max(mapped, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
`;
//# sourceMappingURL=volume.js.map