import { HYBRID_COMMON_WGSL } from './common.js';
export const QMC_PHOTONS_WGSL = HYBRID_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> scene: HybridUniforms;
@group(0) @binding(1) var<storage, read> objects: array<OpticalObj>;
@group(0) @binding(2) var<storage, read_write> causticRaw: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> beamRaw: array<atomic<u32>>;

fn splatCaustic(x: f32, z: f32, rgb: vec3<f32>, scale: f32) {
  let u = (x + BENCH_HALF) / (2.0 * BENCH_HALF);
  let v = (z + BENCH_HALF) / (2.0 * BENCH_HALF);
  if (u <= 0.002 || u >= 0.998 || v <= 0.002 || v >= 0.998) { return; }

  let fx = u * f32(CAUSTIC_RES) - 0.5;
  let fz = v * f32(CAUSTIC_RES) - 0.5;
  let ix = i32(floor(fx));
  let iz = i32(floor(fz));
  let tx = fx - f32(ix);
  let tz = fz - f32(iz);

  let cScaled = max(rgb, vec3<f32>(0.0)) * scale;
  for (var dz = 0; dz <= 1; dz++) {
    let pz = iz + dz;
    if (pz < 0 || pz >= i32(CAUSTIC_RES)) { continue; }
    let wz = select(1.0 - tz, tz, dz == 1);
    for (var dx = 0; dx <= 1; dx++) {
      let px = ix + dx;
      if (px < 0 || px >= i32(CAUSTIC_RES)) { continue; }
      let wx = select(1.0 - tx, tx, dx == 1);
      let w = wx * wz;
      let rInt = u32(cScaled.r * w);
      let gInt = u32(cScaled.g * w);
      let bInt = u32(cScaled.b * w);
      let base = (u32(pz) * CAUSTIC_RES + u32(px)) * 3u;
      if (rInt > 0u) { atomicAdd(&causticRaw[base + 0u], rInt); }
      if (gInt > 0u) { atomicAdd(&causticRaw[base + 1u], gInt); }
      if (bInt > 0u) { atomicAdd(&causticRaw[base + 2u], bInt); }
    }
  }
}

fn splatBeamQMC(p0: vec3<f32>, p1: vec3<f32>, rgb: vec3<f32>, weight: f32, phase: f32) {
  let d = p1 - p0;
  let segLen = length(d);
  if (segLen < 1e-4) { return; }
  if (min(p0.y, p1.y) > 1.05 || max(p0.y, p1.y) < 0.0) { return; }

  let maxSteps = 160;
  let stepLen = max(0.013, segLen / f32(maxSteps));
  let steps = min(maxSteps, i32(ceil(segLen / stepLen)));
  let invSteps = 1.0 / f32(max(steps, 1));
  let actualStep = segLen * invSteps;

  let cStep = max(rgb, vec3<f32>(0.0)) * (weight * actualStep * 1350.0);

  for (var i = 0; i < steps; i++) {
    let t = (f32(i) + phase) * invSteps;
    let p = mix(p0, p1, t);
    if (abs(p.x) >= BENCH_HALF || abs(p.z) >= BENCH_HALF) { continue; }
    let hDist = abs(p.y - BEAM_PLANE_Y);
    if (hDist > 0.42) { continue; }
    let hWeight = exp(-hDist * hDist * 13.0);

    let u = (p.x + BENCH_HALF) / (2.0 * BENCH_HALF);
    let v = (p.z + BENCH_HALF) / (2.0 * BENCH_HALF);
    let fx = u * f32(BEAM_RES) - 0.5;
    let fz = v * f32(BEAM_RES) - 0.5;
    let ix = i32(floor(fx));
    let iz = i32(floor(fz));
    let tx = fx - f32(ix);
    let tz = fz - f32(iz);

    let cH = cStep * hWeight;
    for (var dz = 0; dz <= 1; dz++) {
      let pz = iz + dz;
      if (pz < 0 || pz >= i32(BEAM_RES)) { continue; }
      let wz = select(1.0 - tz, tz, dz == 1);
      for (var dx = 0; dx <= 1; dx++) {
        let px = ix + dx;
        if (px < 0 || px >= i32(BEAM_RES)) { continue; }
        let wx = select(1.0 - tx, tx, dx == 1);
        let w = wx * wz;
        let rInt = u32(cH.r * w);
        let gInt = u32(cH.g * w);
        let bInt = u32(cH.b * w);
        let base = (u32(pz) * BEAM_RES + u32(px)) * 3u;
        if (rInt > 0u) { atomicAdd(&beamRaw[base + 0u], rInt); }
        if (gInt > 0u) { atomicAdd(&beamRaw[base + 1u], gInt); }
        if (bInt > 0u) { atomicAdd(&beamRaw[base + 2u], bInt); }
      }
    }
  }
}

fn traceObjectsOnly(ro: vec3<f32>, rd: vec3<f32>, maxT: f32) -> HitInfo {
  var hit: HitInfo;
  hit.t = maxT;
  hit.objIdx = -99;
  hit.frontFace = true;
  hit.normal = vec3<f32>(0.0, 1.0, 0.0);
  let count = scene.counts.x;
  for (var i = 0u; i < count; i++) {
    let lh = intersectOpticalObj(ro, rd, objects[i], hit.t);
    if (lh.valid && lh.t < hit.t) {
      hit.t = lh.t;
      hit.objIdx = i32(i);
      hit.frontFace = lh.frontFace;
      hit.normal = lh.normal;
    }
  }
  hit.pos = ro + rd * hit.t;
  return hit;
}

@compute @workgroup_size(128)
fn clear_raw_maps(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx < CAUSTIC_RES * CAUSTIC_RES * 3u) {
    atomicStore(&causticRaw[idx], 0u);
  }
  if (idx < BEAM_RES * BEAM_RES * 3u) {
    atomicStore(&beamRaw[idx], 0u);
  }
}

// Single-Frame Deterministic Low-Discrepancy QMC Photon Tracer (ZERO inter-frame shimmer!)
@compute @workgroup_size(128)
fn trace_photons_qmc(@builtin(global_invocation_id) gid: vec3<u32>) {
  let id = gid.x;
  if (id >= scene.counts.w) { return; }

  let mainOn = scene.lightSpec.z > 0.5;
  let overheadOn = scene.lightSpec.w > 0.5 && scene.counts.x > 0u;
  if (!mainOn && !overheadOn) { return; }

  var fromOverhead = false;
  var localId = id;
  if (mainOn && overheadOn) {
    let splitIdx = (scene.counts.w * 65u) / 100u;
    fromOverhead = id >= splitIdx;
    localId = select(id, id - splitIdx, fromOverhead);
  } else if (overheadOn) {
    fromOverhead = true;
  }

  // Decoupled 64-band stratified wavelength + R2 QMC spatial coordinates -> zero stripe correlation!
  let stratum = localId & 63u;
  let subIdx = localId >> 6u;
  let r2 = qmcR2(subIdx + stratum * 257u);
  let vdc = radicalInverse2(subIdx * 64u + stratum);
  let waveFrac = (f32(stratum) + radicalInverse2(subIdx)) * (1.0 / 64.0);

  let specMode = scene.lightSpec.x;
  var waveNm = 395.0 + waveFrac * 300.0;
  var specWeight = 1.0;
  if (specMode >= 0.5 && specMode < 1.5) {
    waveNm = 400.0 + pow(waveFrac, 0.72) * 300.0;
    specWeight = mix(0.45, 1.55, (waveNm - 400.0) / 300.0);
  } else if (specMode >= 1.5 && specMode < 2.5) {
    let pick = localId % 3u;
    waveNm = select(select(640.0, 532.0, pick == 1u), 450.0, pick == 0u);
    specWeight = 1.3;
  } else if (specMode >= 2.5) {
    waveNm = clamp(scene.lightSpec.y, 395.0, 695.0);
    specWeight = 1.45;
  }

  var throughput = wavelengthToRGB(waveNm) * specWeight * scene.lightParams.w;
  var ro = vec3<f32>(0.0);
  var rd = vec3<f32>(1.0, 0.0, 0.0);

  if (!fromOverhead) {
    let yaw = scene.lightPos.w;
    let pitch = scene.lightParams.x;
    let slitW = scene.lightParams.y;
    let spread = scene.lightParams.z;

    let fwd = normalize(vec3<f32>(cos(yaw) * cos(pitch), sin(pitch), sin(yaw) * cos(pitch)));
    let right = normalize(cross(fwd, vec3<f32>(0.0, 1.0, 0.0)));
    let up = cross(right, fwd);

    let uSlit = (r2.x - 0.5) * slitW;
    let vSlit = (r2.y - 0.5) * 0.34;
    ro = scene.lightPos.xyz + right * uSlit + up * vSlit;

    let angX = (vdc - 0.5) * spread;
    let angY = (fract(r2.x * 1.6180339 + r2.y * 2.4142135) - 0.5) * (spread + 0.036);
    rd = normalize(fwd + right * angX + up * angY);
  } else {
    let spotOrigin = vec3<f32>(-1.55, 3.65, -1.65);
    let objCount = scene.counts.x;
    let targetObj = objects[subIdx % objCount];
    let rTarget = max(targetObj.posRadius.z * 1.05, 0.42);
    let a = r2.x * TWO_PI;
    let rr = sqrt(r2.y) * rTarget;
    let aimTarget = vec3<f32>(
      targetObj.posRadius.x + cos(a) * rr,
      targetObj.posRadius.w * (0.24 + vdc * 0.62),
      targetObj.posRadius.y + sin(a) * rr
    );
    ro = spotOrigin;
    rd = normalize(aimTarget - ro);
    throughput *= (0.26 * rTarget * rTarget * f32(objCount));
  }

  let dispBoost = scene.renderOpts.x;
  let segPhase = fract(f32(subIdx) * 0.6180339887 + f32(stratum) * 0.3819660113);
  // Decoupled Fresnel subset: 5/6 follow refraction weighted by (1-F), 1/6 follow reflection weighted by F across ALL 64 strata!
  let preferReflect = (subIdx % 6u) == 0u;
  var hasInteracted = false;
  var insideGlass = false;

  for (var bounce = 0; bounce < 9; bounce++) {
    var floorT = 1e9;
    if (rd.y < -1e-5 && ro.y > 1e-4) { floorT = -ro.y / rd.y; }

    let hit = traceObjectsOnly(ro, rd, min(floorT, 12.0));
    let segEndT = min(hit.t, min(floorT, 9.5));
    let segEnd = ro + rd * segEndT;

    if (!fromOverhead) {
      let beamBoost = select(0.55, 1.38, hasInteracted);
      splatBeamQMC(ro, segEnd, throughput, beamBoost, segPhase);
    }

    if (hit.objIdx < 0) {
      if (floorT < 10.5 && hasInteracted) {
        let fp = ro + rd * floorT;
        // Weight grazing floor hits smoothly so far-away shallow skims never create isolated polka dots
        let steepMask = smoothstep(0.03, 0.24, -rd.y);
        let causticGain = select(360.0, 290.0 * steepMask, fromOverhead);
        if (causticGain > 1.0) {
          splatCaustic(fp.x, fp.z, throughput, causticGain);
        }
      }
      break;
    }

    let obj = objects[u32(hit.objIdx)];
    let matKind = u32(obj.rotTypeMat.z + 0.5);

    if (insideGlass && !hit.frontFace) {
      let absorb = exp(-obj.cauchy.z * hit.t * 2.0);
      throughput *= obj.tint.rgb * absorb;
    }

    let n = hit.normal;
    if (matKind == 1u) {
      rd = reflect(rd, n);
      ro = hit.pos + n * 0.0012;
      throughput *= obj.tint.rgb * 0.96;
      hasInteracted = true;
    } else {
      let ior = evalCauchyIOR(obj.cauchy.x, obj.cauchy.y, dispBoost, waveNm);
      let etaI = select(ior, 1.0, hit.frontFace);
      let etaT = select(1.0, ior, hit.frontFace);
      let eta = etaI / etaT;
      let cosI = clamp(dot(-rd, n), 0.0, 1.0);
      let fresnel = exactDielectricFresnel(cosI, etaI, etaT);

      if (fresnel >= 0.999) {
        // Exact Total Internal Reflection!
        rd = reflect(rd, n);
        ro = hit.pos + n * 0.0012;
      } else if (bounce == 0 && preferReflect) {
        rd = reflect(rd, n);
        ro = hit.pos + n * 0.0012;
        throughput *= fresnel * 6.0;
      } else {
        let refr = refract(rd, n, eta);
        if (length(refr) < 1e-5) {
          rd = reflect(rd, n);
          ro = hit.pos + n * 0.0012;
        } else {
          rd = normalize(refr);
          ro = hit.pos - n * 0.0012;
          let invP = select(1.0, 1.2, bounce == 0);
          throughput *= (1.0 - fresnel) * invP;
          insideGlass = hit.frontFace;
        }
      }
      hasInteracted = true;
    }

    if (max(throughput.r, max(throughput.g, throughput.b)) < 0.025) { break; }
  }
}
`;
export const FILTER_H_AND_BEAM_WGSL = HYBRID_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> scene: HybridUniforms;
@group(0) @binding(1) var<storage, read> causticRaw: array<u32>;
@group(0) @binding(2) var<storage, read> beamRaw: array<u32>;
@group(0) @binding(3) var causticTmpWrite: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var beamFinalWrite: texture_storage_2d<rgba16float, write>;

fn readCausticRaw(x: i32, y: i32, norm: f32) -> vec3<f32> {
  let cx = u32(clamp(x, 0, i32(CAUSTIC_RES) - 1));
  let cy = u32(clamp(y, 0, i32(CAUSTIC_RES) - 1));
  let base = (cy * CAUSTIC_RES + cx) * 3u;
  let raw = vec3<f32>(f32(causticRaw[base]), f32(causticRaw[base + 1u]), f32(causticRaw[base + 2u])) * norm;
  // Hue-preserving soft knee prevents isolated firefly spikes and preserves vivid rainbow saturation!
  let luma = dot(raw, vec3<f32>(0.2126, 0.7152, 0.0722));
  let mapped = luma / (1.0 + luma * 0.24);
  return raw * (mapped / max(luma, 1e-5));
}

fn readBeamRaw(x: i32, y: i32, norm: f32) -> vec3<f32> {
  let cx = u32(clamp(x, 0, i32(BEAM_RES) - 1));
  let cy = u32(clamp(y, 0, i32(BEAM_RES) - 1));
  let base = (cy * BEAM_RES + cx) * 3u;
  return vec3<f32>(f32(beamRaw[base]), f32(beamRaw[base + 1u]), f32(beamRaw[base + 2u])) * norm;
}

@compute @workgroup_size(8, 8)
fn filter_caustic_h(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= CAUSTIC_RES || gid.y >= CAUSTIC_RES) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let norm = 1.0 / max(scene.benchOpts.z * 3400.0, 400.0);

  if (scene.benchOpts.y < 0.5) {
    textureStore(causticTmpWrite, vec2<i32>(x, y), vec4<f32>(readCausticRaw(x, y, norm), 1.0));
    return;
  }

  let w = array<f32, 9>(0.016, 0.048, 0.106, 0.175, 0.210, 0.175, 0.106, 0.048, 0.016);
  var sum = vec3<f32>(0.0);
  for (var dx = -4; dx <= 4; dx++) {
    sum += readCausticRaw(x + dx, y, norm) * w[dx + 4];
  }
  textureStore(causticTmpWrite, vec2<i32>(x, y), vec4<f32>(sum, 1.0));
}

@compute @workgroup_size(8, 8)
fn resolve_beam_tex(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= BEAM_RES || gid.y >= BEAM_RES) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let norm = 1.0 / max(scene.benchOpts.z * 11500.0, 1000.0);

  var sum = vec3<f32>(0.0);
  for (var dy = -1; dy <= 1; dy++) {
    let wy = select(1.0, 2.0, dy == 0);
    for (var dx = -1; dx <= 1; dx++) {
      let wx = select(1.0, 2.0, dx == 0);
      sum += readBeamRaw(x + dx, y + dy, norm) * (wx * wy);
    }
  }
  let raw = sum * (1.0 / 16.0);
  let luma = dot(raw, vec3<f32>(0.2126, 0.7152, 0.0722));
  let mapped = luma / (1.0 + luma * 0.12);
  let val = clamp(raw * (mapped / max(luma, 1e-5)), vec3<f32>(0.0), vec3<f32>(12.0));
  textureStore(beamFinalWrite, vec2<i32>(x, y), vec4<f32>(val, 1.0));
}
`;
export const FILTER_V_WGSL = HYBRID_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> scene: HybridUniforms;
@group(0) @binding(1) var causticTmpRead: texture_2d<f32>;
@group(0) @binding(2) var causticFinalWrite: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn filter_caustic_v(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= CAUSTIC_RES || gid.y >= CAUSTIC_RES) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);

  if (scene.benchOpts.y < 0.5) {
    let c = textureLoad(causticTmpRead, vec2<i32>(x, y), 0).rgb;
    textureStore(causticFinalWrite, vec2<i32>(x, y), vec4<f32>(c, 1.0));
    return;
  }

  let w = array<f32, 9>(0.016, 0.048, 0.106, 0.175, 0.210, 0.175, 0.106, 0.048, 0.016);
  var sum = vec3<f32>(0.0);
  for (var dy = -4; dy <= 4; dy++) {
    let cy = clamp(y + dy, 0, i32(CAUSTIC_RES) - 1);
    sum += textureLoad(causticTmpRead, vec2<i32>(x, cy), 0).rgb * w[dy + 4];
  }
  textureStore(causticFinalWrite, vec2<i32>(x, y), vec4<f32>(clamp(sum, vec3<f32>(0.0), vec3<f32>(8.0)), 1.0));
}
`;
//# sourceMappingURL=photons_qmc.js.map