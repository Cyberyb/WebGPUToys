import { OPTICS_COMMON_WGSL } from './common.js';
export const PATHTRACE_WGSL = OPTICS_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> scene: SceneUniforms;
@group(0) @binding(1) var<storage, read> objects: array<OpticalObj>;
@group(0) @binding(2) var<storage, read> causticMap: array<u32>;
@group(0) @binding(3) var<storage, read> beamMap: array<u32>;
@group(0) @binding(4) var<storage, read_write> accumBuffer: array<vec4<f32>>;

fn sampleBeamMap(x: f32, z: f32) -> vec3<f32> {
  let u = (x + BENCH_HALF) / (2.0 * BENCH_HALF);
  let v = (z + BENCH_HALF) / (2.0 * BENCH_HALF);
  if (u <= 0.001 || u >= 0.999 || v <= 0.001 || v >= 0.999) { return vec3<f32>(0.0); }

  let fx = u * f32(BEAM_RES) - 0.5;
  let fz = v * f32(BEAM_RES) - 0.5;
  let ix = clamp(i32(floor(fx)), 0, i32(BEAM_RES) - 2);
  let iz = clamp(i32(floor(fz)), 0, i32(BEAM_RES) - 2);
  let tx = clamp(fx - f32(ix), 0.0, 1.0);
  let tz = clamp(fz - f32(iz), 0.0, 1.0);

  let b00 = (u32(iz) * BEAM_RES + u32(ix)) * 3u;
  let b10 = (u32(iz) * BEAM_RES + u32(ix + 1)) * 3u;
  let b01 = (u32(iz + 1) * BEAM_RES + u32(ix)) * 3u;
  let b11 = (u32(iz + 1) * BEAM_RES + u32(ix + 1)) * 3u;

  let c00 = vec3<f32>(f32(beamMap[b00]), f32(beamMap[b00 + 1u]), f32(beamMap[b00 + 2u]));
  let c10 = vec3<f32>(f32(beamMap[b10]), f32(beamMap[b10 + 1u]), f32(beamMap[b10 + 2u]));
  let c01 = vec3<f32>(f32(beamMap[b01]), f32(beamMap[b01 + 1u]), f32(beamMap[b01 + 2u]));
  let c11 = vec3<f32>(f32(beamMap[b11]), f32(beamMap[b11 + 1u]), f32(beamMap[b11 + 2u]));
  return mix(mix(c00, c10, tx), mix(c01, c11, tx), tz);
}

// Smooth 3x3 Gaussian-filtered caustic lookup eliminates RGB photon confetti while preserving crisp focus lines!
fn sampleCausticMapFiltered(x: f32, z: f32) -> vec3<f32> {
  let u = (x + BENCH_HALF) / (2.0 * BENCH_HALF);
  let v = (z + BENCH_HALF) / (2.0 * BENCH_HALF);
  if (u <= 0.004 || u >= 0.996 || v <= 0.004 || v >= 0.996) { return vec3<f32>(0.0); }

  let cx = clamp(i32(u * f32(CAUSTIC_RES)), 1, i32(CAUSTIC_RES) - 2);
  let cz = clamp(i32(v * f32(CAUSTIC_RES)), 1, i32(CAUSTIC_RES) - 2);
  var sum = vec3<f32>(0.0);
  for (var dz = -1; dz <= 1; dz++) {
    let wz = select(1.0, 2.0, dz == 0);
    for (var dx = -1; dx <= 1; dx++) {
      let wx = select(1.0, 2.0, dx == 0);
      let base = (u32(cz + dz) * CAUSTIC_RES + u32(cx + dx)) * 3u;
      let c = vec3<f32>(f32(causticMap[base]), f32(causticMap[base + 1u]), f32(causticMap[base + 2u]));
      sum += c * (wx * wz);
    }
  }
  return sum * (1.0 / 16.0);
}

// Intersect the physical anodized slit-lamp emitter box on the bench
fn intersectEmitterHousing(ro: vec3<f32>, rd: vec3<f32>, bestT: f32) -> LocalHit {
  let yaw = scene.lightPos.w;
  let c = cos(yaw);
  let s = sin(yaw);
  let localRo = invRotateY(ro - vec3<f32>(scene.lightPos.x, 0.0, scene.lightPos.z), c, s);
  let localRd = invRotateY(rd, c, s);

  var tMin = -1e9;
  var tMax = 1e9;
  var nMin = vec3<f32>(1.0, 0.0, 0.0);
  var nMax = vec3<f32>(1.0, 0.0, 0.0);

  // Sleek cylindrical/box optical rail lamp housing placed slightly behind lightPos
  let bMin = vec3<f32>(-0.46, 0.001, -0.22);
  let bMax = vec3<f32>( 0.02, 0.78,   0.22);
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 1.0, 0.0, 0.0),  bMax.x, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>(-1.0, 0.0, 0.0), -bMin.x, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 0.0, 1.0, 0.0),  bMax.y, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 0.0,-1.0, 0.0), -bMin.y, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 0.0, 0.0, 1.0),  bMax.z, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 0.0, 0.0,-1.0), -bMin.z, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }

  var lh = finishInterval(tMin, tMax, nMin, nMax, bestT);
  if (lh.valid) {
    lh.normal = normalize(rotateY(lh.normal, c, s));
  }
  return lh;
}

fn traceScene(ro: vec3<f32>, rd: vec3<f32>) -> HitInfo {
  var hit: HitInfo;
  hit.t = 1e9;
  hit.objIdx = -99;
  hit.frontFace = true;
  hit.normal = vec3<f32>(0.0, 1.0, 0.0);

  // Optical bench breadboard table at y = 0
  if (rd.y < -1e-5 && ro.y > 0.0) {
    let tf = -ro.y / rd.y;
    if (tf > 1e-4 && tf < hit.t) {
      let fp = ro + rd * tf;
      if (abs(fp.x) <= BENCH_HALF && abs(fp.z) <= BENCH_HALF) {
        hit.t = tf;
        hit.objIdx = -1;
        hit.frontFace = true;
        hit.normal = vec3<f32>(0.0, 1.0, 0.0);
      }
    }
  }

  // Emitter lamp housing
  if (scene.lightSpec.z > 0.5) {
    let eh = intersectEmitterHousing(ro, rd, hit.t);
    if (eh.valid && eh.t < hit.t) {
      hit.t = eh.t;
      hit.objIdx = -2;
      hit.frontFace = eh.frontFace;
      hit.normal = eh.normal;
    }
  }

  // Optical elements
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

fn darkroomEnvironment(rd: vec3<f32>) -> vec3<f32> {
  let amb = scene.benchOpts.x;
  let y = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
  // Deep optical darkroom studio dome with subtle cool-slate top softbox reflection for glass edges!
  var col = mix(vec3<f32>(0.008, 0.012, 0.018), vec3<f32>(0.035, 0.055, 0.072), smoothstep(0.35, 0.95, y)) * (0.45 + amb * 4.5);

  // Subtle architectural studio strip softboxes so glass edges & diamonds catch crisp white rim highlights!
  let softbox1 = pow(max(dot(rd, normalize(vec3<f32>(-0.45, 0.85, -0.25))), 0.0), 42.0);
  let softbox2 = pow(max(dot(rd, normalize(vec3<f32>(0.72, 0.52, 0.45))), 0.0), 64.0);
  col += vec3<f32>(0.72, 0.86, 1.0) * softbox1 * 1.45;
  col += vec3<f32>(1.0, 0.88, 0.72) * softbox2 * 0.95;
  return col;
}

fn evaluateVolumetricBeam(ro: vec3<f32>, rd: vec3<f32>, maxT: f32) -> vec3<f32> {
  let haze = scene.renderOpts.y;
  if (haze <= 0.001) { return vec3<f32>(0.0); }

  let normFactor = 1.0 / max(scene.benchOpts.z * 26000.0, 2600.0);
  var accum = vec3<f32>(0.0);

  let heights = array<f32, 3>(BEAM_PLANE_Y - 0.08, BEAM_PLANE_Y, BEAM_PLANE_Y + 0.08);
  let weights = array<f32, 3>(0.26, 0.52, 0.26);

  if (abs(rd.y) > 0.025) {
    for (var s = 0; s < 3; s++) {
      let t = (heights[s] - ro.y) / rd.y;
      if (t > 0.05 && t < maxT) {
        let p = ro + rd * t;
        let raw = sampleBeamMap(p.x, p.z);
        let angleBoost = clamp(0.65 / max(abs(rd.y), 0.32), 0.65, 1.85);
        accum += raw * (weights[s] * normFactor * angleBoost);
      }
    }
  }
  return accum * haze * 1.15;
}

@compute @workgroup_size(8, 8)
fn pathtrace(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = scene.counts.y;
  let H = scene.counts.z;
  if (gid.x >= W || gid.y >= H) { return; }

  let pixIdx = gid.y * W + gid.x;
  let frameIdx = u32(scene.camPos.w);
  let sampleCount = scene.camForward.w;

  var seed = pcgHash(pixIdx * 1973u + frameIdx * 9277u + 26699u);

  // Sub-pixel jitter for progressive anti-aliasing
  let jx = rand01(&seed) - 0.5;
  let jy = rand01(&seed) - 0.5;
  let ndcX = ((f32(gid.x) + 0.5 + jx) / f32(W)) * 2.0 - 1.0;
  let ndcY = 1.0 - ((f32(gid.y) + 0.5 + jy) / f32(H)) * 2.0;

  let tanHalfFov = scene.camRight.w;
  let aspect = scene.camUp.w;

  var ro = scene.camPos.xyz;
  var rd = normalize(
    scene.camForward.xyz
    + scene.camRight.xyz * (ndcX * aspect * tanHalfFov)
    + scene.camUp.xyz * (ndcY * tanHalfFov)
  );

  // Hero wavelength for true camera-ray spectral dispersion through glass & diamonds!
  let waveNm = 390.0 + rand01(&seed) * 310.0;
  let heroRGB = wavelengthToRGB(waveNm);
  let dispBoost = scene.renderOpts.x;

  var radiance = vec3<f32>(0.0);
  var throughput = vec3<f32>(1.0);
  var isSpectralLocked = false;
  var insideGlass = false;

  let maxBounces = i32(scene.counts.w);

  for (var bounce = 0; bounce < 10; bounce++) {
    if (bounce >= maxBounces) { break; }

    let hit = traceScene(ro, rd);

    // Add volumetric darkroom laser/rainbow haze along primary & mirror rays!
    if (!insideGlass && bounce <= 2) {
      radiance += throughput * evaluateVolumetricBeam(ro, rd, hit.t);
    }

    if (hit.objIdx == -99) {
      // Missed bench -> studio darkroom environment dome
      radiance += throughput * darkroomEnvironment(rd);
      break;
    }

    if (hit.objIdx == -2) {
      // Hit the physical slit-lamp housing!
      let yaw = scene.lightPos.w;
      let fwd = vec3<f32>(cos(yaw), 0.0, sin(yaw));
      let facingAperture = dot(hit.normal, fwd) > 0.85;
      if (facingAperture) {
        // Glowing optical slit aperture!
        let localY = abs(hit.pos.y - BEAM_PLANE_Y);
        let right = vec3<f32>(-sin(yaw), 0.0, cos(yaw));
        let localZ = abs(dot(hit.pos - scene.lightPos.xyz, right));
        if (localY < 0.24 && localZ < max(scene.lightParams.y * 0.55, 0.04)) {
          let emitSpec = sampleWavelength(&seed, scene.lightSpec.x, scene.lightSpec.y);
          radiance += throughput * wavelengthToRGB(emitSpec.x) * scene.lightParams.w * 7.5;
          break;
        }
      }
      // Matte brushed gunmetal emitter housing
      let metalCol = vec3<f32>(0.055, 0.068, 0.082);
      radiance += throughput * metalCol * (0.25 + max(hit.normal.y, 0.0) * 0.45);
      break;
    }

    if (hit.objIdx == -1) {
      // Hit the precision anodized aluminum optical breadboard table (y = 0)!
      let p = hit.pos;

      // Precision M6 optical breadboard threaded mounting holes + subtle grid etch
      var tableAlbedo = vec3<f32>(0.052, 0.062, 0.074);
      var tableRough = 0.28;
      if (scene.benchOpts.y > 0.5) {
        let cell = fract(p.xz * 4.0 + 0.5) - 0.5; // 0.25-unit spacing
        let holeR = length(cell);
        // Dark countersunk M6 threaded hole
        let holeMask = smoothstep(0.095, 0.075, holeR);
        let chamferMask = smoothstep(0.14, 0.11, holeR) * (1.0 - holeMask);
        tableAlbedo = mix(tableAlbedo, vec3<f32>(0.012, 0.015, 0.019), holeMask);
        tableAlbedo += vec3<f32>(0.032, 0.04, 0.048) * chamferMask;
        tableRough = mix(tableRough, 0.16, chamferMask);

        // Subtle brushed anodized aluminum edge trim around bench perimeter
        let edgeDist = min(BENCH_HALF - abs(p.x), BENCH_HALF - abs(p.z));
        if (edgeDist < 0.08) {
          tableAlbedo = vec3<f32>(0.11, 0.13, 0.16);
          tableRough = 0.18;
        }
      }

      // Highlight ring around selected optical object on the table!
      let count = scene.counts.x;
      for (var i = 0u; i < count; i++) {
        if (objects[i].cauchy.w > 0.5) {
          let dObj = length(p.xz - objects[i].posRadius.xy);
          let selR = objects[i].posRadius.z + 0.12;
          let ring = smoothstep(0.028, 0.008, abs(dObj - selR));
          radiance += throughput * vec3<f32>(0.42, 0.85, 1.0) * ring * 1.1;
        }
      }

      // 1. Sample filtered GPU-traced Spectral Caustic Map (silky-smooth focused rainbows & diamond fire!)
      let causticNorm = 1.0 / max(scene.benchOpts.z * 11500.0, 1400.0);
      let causticRGB = sampleCausticMapFiltered(p.x, p.z) * causticNorm;
      let beamScatter = sampleBeamMap(p.x, p.z) * (1.0 / max(scene.benchOpts.z * 70000.0, 7000.0)) * scene.renderOpts.y;

      radiance += throughput * (causticRGB * 1.2 + beamScatter * 0.45);

      // 2. Soft direct studio key light (with quick shadow ray check for crisp grounding shadows!)
      let keyDir = normalize(vec3<f32>(-0.35, 0.92, -0.32));
      let shadowHit = traceScene(p + vec3<f32>(0.0, 0.002, 0.0), keyDir);
      let vis = select(0.28, 1.0, shadowHit.objIdx == -99);
      radiance += throughput * tableAlbedo * vec3<f32>(0.55, 0.68, 0.80) * vis * (0.28 + scene.benchOpts.x * 2.5);

      // 3. Glossy / diffuse continuation bounce off anodized breadboard
      let cosV = clamp(dot(-rd, hit.normal), 0.0, 1.0);
      let fresnelTable = 0.04 + 0.35 * pow(1.0 - cosV, 4.0);
      if (rand01(&seed) < fresnelTable) {
        let refl = reflect(rd, hit.normal);
        let jitter = cosineSampleHemisphere(hit.normal, &seed);
        rd = normalize(mix(refl, jitter, tableRough * tableRough));
        throughput *= vec3<f32>(0.85, 0.90, 0.96);
      } else {
        rd = cosineSampleHemisphere(hit.normal, &seed);
        throughput *= tableAlbedo * 1.4;
      }
      ro = p + vec3<f32>(0.0, 0.0015, 0.0);
      continue;
    }

    // Hit a 3D Optical Element!
    let obj = objects[u32(hit.objIdx)];
    let matKind = u32(obj.rotTypeMat.z + 0.5);
    let roughness = obj.rotTypeMat.w;

    if (insideGlass && !hit.frontFace) {
      let absorb = exp(-obj.cauchy.z * hit.t * 1.8);
      throughput *= obj.tint.rgb * absorb;
    }

    var n = hit.normal;
    if (roughness > 0.004) {
      let jitter = cosineSampleHemisphere(n, &seed);
      n = normalize(mix(n, jitter, roughness * 0.72));
    }

    if (matKind == 1u) {
      // Front-surface silver optical mirror
      rd = reflect(rd, n);
      ro = hit.pos + n * 0.0012;
      throughput *= obj.tint.rgb * 0.96;
    } else {
      // Spectral Cauchy Dielectric Glass / Diamond!
      // Lock camera ray into hero wavelength on first refractive bounce so prismatic chromatic fringes render authentically!
      if (!isSpectralLocked && obj.cauchy.y > 0.001) {
        isSpectralLocked = true;
        throughput *= heroRGB;
      }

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
    }

    // Clamp fireflies safely for clean rapid convergence
    let maxL = max(radiance.r, max(radiance.g, radiance.b));
    if (maxL > 28.0) {
      radiance *= 28.0 / maxL;
    }
  }

  // Progressive accumulation
  let clampedRad = clamp(radiance, vec3<f32>(0.0), vec3<f32>(32.0));
  if (sampleCount <= 1.5) {
    accumBuffer[pixIdx] = vec4<f32>(clampedRad, 1.0);
  } else {
    let prev = accumBuffer[pixIdx].rgb;
    accumBuffer[pixIdx] = vec4<f32>(prev + clampedRad, sampleCount);
  }
}
`;
//# sourceMappingURL=pathtrace.js.map