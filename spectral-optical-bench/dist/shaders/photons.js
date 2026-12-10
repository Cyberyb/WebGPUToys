import { OPTICS_COMMON_WGSL } from './common.js';
export const PHOTON_TRACER_WGSL = OPTICS_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> scene: SceneUniforms;
@group(0) @binding(1) var<storage, read> objects: array<OpticalObj>;
@group(0) @binding(2) var<storage, read_write> causticMap: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> beamMap: array<atomic<u32>>;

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
      if (rInt > 0u) { atomicAdd(&causticMap[base + 0u], rInt); }
      if (gInt > 0u) { atomicAdd(&causticMap[base + 1u], gInt); }
      if (bInt > 0u) { atomicAdd(&causticMap[base + 2u], bInt); }
    }
  }
}

// Smooth stochastic-jittered volumetric laser/rainbow beam splatting (zero stepping bands!)
fn splatBeamSegment(p0: vec3<f32>, p1: vec3<f32>, rgb: vec3<f32>, weight: f32, seed: ptr<function, u32>) {
  let d = p1 - p0;
  let segLen = length(d);
  if (segLen < 1e-4) { return; }

  if (min(p0.y, p1.y) > 1.05 || max(p0.y, p1.y) < 0.0) { return; }

  let maxSteps = 260;
  let stepLen = max(0.0085, segLen / f32(maxSteps));
  let steps = min(maxSteps, i32(ceil(segLen / stepLen)));
  let invSteps = 1.0 / f32(max(steps, 1));
  let actualStep = segLen * invSteps;

  let cStep = max(rgb, vec3<f32>(0.0)) * (weight * actualStep * 520.0);
  // Random phase per photon segment eliminates all discrete marching stripes!
  let jitter = rand01(seed);

  for (var i = 0; i < steps; i++) {
    let t = (f32(i) + jitter) * invSteps;
    let p = mix(p0, p1, t);
    if (abs(p.x) >= BENCH_HALF || abs(p.z) >= BENCH_HALF) { continue; }
    let hDist = abs(p.y - BEAM_PLANE_Y);
    if (hDist > 0.42) { continue; }
    let hWeight = exp(-hDist * hDist * 13.0);

    let u = (p.x + BENCH_HALF) / (2.0 * BENCH_HALF);
    let v = (p.z + BENCH_HALF) / (2.0 * BENCH_HALF);
    let px = u32(clamp(u * f32(BEAM_RES), 0.0, f32(BEAM_RES - 1u)));
    let pz = u32(clamp(v * f32(BEAM_RES), 0.0, f32(BEAM_RES - 1u)));
    let base = (pz * BEAM_RES + px) * 3u;

    let rInt = u32(cStep.r * hWeight);
    let gInt = u32(cStep.g * hWeight);
    let bInt = u32(cStep.b * hWeight);
    if (rInt > 0u) { atomicAdd(&beamMap[base + 0u], rInt); }
    if (gInt > 0u) { atomicAdd(&beamMap[base + 1u], gInt); }
    if (bInt > 0u) { atomicAdd(&beamMap[base + 2u], bInt); }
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
fn clear_maps(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx < CAUSTIC_RES * CAUSTIC_RES * 3u) {
    atomicStore(&causticMap[idx], 0u);
  }
  if (idx < BEAM_RES * BEAM_RES * 3u) {
    atomicStore(&beamMap[idx], 0u);
  }
}

@compute @workgroup_size(128)
fn trace_photons(@builtin(global_invocation_id) gid: vec3<u32>) {
  let id = gid.x;
  let frameIdx = u32(scene.camPos.w);
  var seed = pcgHash(id ^ (frameIdx * 1664525u + 1013904223u));

  let mainOn = scene.lightSpec.z > 0.5;
  let overheadOn = scene.lightSpec.w > 0.5 && scene.counts.x > 0u;
  if (!mainOn && !overheadOn) { return; }

  var fromOverhead = false;
  if (mainOn && overheadOn) {
    fromOverhead = (id % 10u) >= 6u; // 60% main slit beam, 40% importance-sampled overhead caustics
  } else if (overheadOn) {
    fromOverhead = true;
  }

  let specSample = sampleWavelength(&seed, scene.lightSpec.x, scene.lightSpec.y);
  let waveNm = specSample.x;
  var throughput = wavelengthToRGB(waveNm) * specSample.y * scene.lightParams.w;

  var ro = vec3<f32>(0.0);
  var rd = vec3<f32>(1.0, 0.0, 0.0);

  if (!fromOverhead) {
    // Primary Collimated Slit / Laser Emitter
    let yaw = scene.lightPos.w;
    let pitch = scene.lightParams.x;
    let slitW = scene.lightParams.y;
    let spread = scene.lightParams.z;

    let fwd = normalize(vec3<f32>(cos(yaw) * cos(pitch), sin(pitch), sin(yaw) * cos(pitch)));
    let right = normalize(cross(fwd, vec3<f32>(0.0, 1.0, 0.0)));
    let up = cross(right, fwd);

    let uSlit = (rand01(&seed) - 0.5) * slitW;
    let vSlit = (rand01(&seed) - 0.5) * 0.38;
    ro = scene.lightPos.xyz + right * uSlit + up * vSlit;

    let angX = (rand01(&seed) - 0.5) * spread;
    let angY = (rand01(&seed) - 0.5) * (spread + 0.05);
    rd = normalize(fwd + right * angX + up * angY);
  } else {
    // Importance-sampled Overhead Caustic Spotlight: aim directly at the optical objects on the bench!
    let spotOrigin = vec3<f32>(-1.55, 3.65, -1.65);
    let objCount = scene.counts.x;
    let targetObj = objects[(id / 10u + frameIdx) % objCount];
    let rTarget = max(targetObj.posRadius.z * 1.15, 0.45);
    let a = rand01(&seed) * TWO_PI;
    let rr = sqrt(rand01(&seed)) * rTarget;
    let aimTarget = vec3<f32>(
      targetObj.posRadius.x + cos(a) * rr,
      targetObj.posRadius.w * (0.25 + rand01(&seed) * 0.65),
      targetObj.posRadius.y + sin(a) * rr
    );
    ro = spotOrigin + vec3<f32>((rand01(&seed) - 0.5) * 0.08, 0.0, (rand01(&seed) - 0.5) * 0.08);
    rd = normalize(aimTarget - ro);
    // Normalize energy by solid angle ratio so multiple objects have balanced caustic intensity
    throughput *= (0.42 * rTarget * rTarget * f32(objCount));
  }

  let dispBoost = scene.renderOpts.x;
  var hasInteracted = false;
  var insideGlass = false;

  for (var bounce = 0; bounce < 10; bounce++) {
    var floorT = 1e9;
    if (rd.y < -1e-5 && ro.y > 1e-4) {
      floorT = -ro.y / rd.y;
    }

    let hit = traceObjectsOnly(ro, rd, min(floorT, 12.0));
    let segEndT = min(hit.t, min(floorT, 9.5));
    let segEnd = ro + rd * segEndT;

    if (!fromOverhead) {
      // Keep refracted spectral fan vivid & readable relative to incident white beam
      let beamBoost = select(0.55, 1.35, hasInteracted);
      splatBeamSegment(ro, segEnd, throughput, beamBoost, &seed);
    }

    if (hit.objIdx < 0) {
      if (floorT < 12.0 && hasInteracted) {
        let fp = ro + rd * floorT;
        let causticGain = select(1100.0, 950.0, fromOverhead);
        splatCaustic(fp.x, fp.z, throughput, causticGain);
      }
      break;
    }

    let obj = objects[u32(hit.objIdx)];
    let matKind = u32(obj.rotTypeMat.z + 0.5);
    let roughness = obj.rotTypeMat.w;

    if (insideGlass && !hit.frontFace) {
      let absorb = exp(-obj.cauchy.z * hit.t * 2.0);
      throughput *= obj.tint.rgb * absorb;
    }

    var n = hit.normal;
    if (roughness > 0.005) {
      let randDir = cosineSampleHemisphere(n, &seed);
      n = normalize(mix(n, randDir, roughness * 0.65));
    }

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

      if (rand01(&seed) < fresnel) {
        rd = reflect(rd, n);
        ro = hit.pos + n * 0.0012;
      } else {
        let refr = refract(rd, n, eta);
        if (length(refr) < 1e-5) {
          rd = reflect(rd, n);
          ro = hit.pos + n * 0.0012;
        } else {
          rd = normalize(refr);
          ro = hit.pos - n * 0.0012;
          insideGlass = hit.frontFace;
        }
      }
      hasInteracted = true;
    }

    let maxC = max(throughput.r, max(throughput.g, throughput.b));
    if (maxC < 0.03) { break; }
  }
}
`;
//# sourceMappingURL=photons.js.map