import { HYBRID_COMMON_WGSL } from './common.js';
export const DETERMINISTIC_RENDER_WGSL = HYBRID_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> scene: HybridUniforms;
@group(0) @binding(1) var<storage, read> objects: array<OpticalObj>;
@group(0) @binding(2) var causticTex: texture_2d<f32>;
@group(0) @binding(3) var beamTex: texture_2d<f32>;
@group(0) @binding(4) var linSampler: sampler;
@group(0) @binding(5) var<storage, read_write> hdrOut: array<vec4<f32>>;

fn sampleCaustic(x: f32, z: f32) -> vec3<f32> {
  let u = (x + BENCH_HALF) / (2.0 * BENCH_HALF);
  let v = (z + BENCH_HALF) / (2.0 * BENCH_HALF);
  if (u <= 0.002 || u >= 0.998 || v <= 0.002 || v >= 0.998) { return vec3<f32>(0.0); }
  return textureSampleLevel(causticTex, linSampler, vec2<f32>(u, v), 0.0).rgb;
}

fn sampleBeam(x: f32, z: f32) -> vec3<f32> {
  let u = (x + BENCH_HALF) / (2.0 * BENCH_HALF);
  let v = (z + BENCH_HALF) / (2.0 * BENCH_HALF);
  if (u <= 0.002 || u >= 0.998 || v <= 0.002 || v >= 0.998) { return vec3<f32>(0.0); }
  return textureSampleLevel(beamTex, linSampler, vec2<f32>(u, v), 0.0).rgb;
}

fn traceScene(ro: vec3<f32>, rd: vec3<f32>) -> HitInfo {
  var hit: HitInfo;
  hit.t = 1e9;
  hit.objIdx = -99;
  hit.frontFace = true;
  hit.normal = vec3<f32>(0.0, 1.0, 0.0);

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

  if (scene.lightSpec.z > 0.5) {
    let eh = intersectEmitterHousing(ro, rd, scene.lightPos, hit.t);
    if (eh.valid && eh.t < hit.t) {
      hit.t = eh.t;
      hit.objIdx = -2;
      hit.frontFace = eh.frontFace;
      hit.normal = eh.normal;
    }
  }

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

fn darkroomEnv(rd: vec3<f32>) -> vec3<f32> {
  let y = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
  var col = mix(vec3<f32>(0.008, 0.013, 0.020), vec3<f32>(0.032, 0.052, 0.070), smoothstep(0.35, 0.95, y));
  // Architectural studio softbox light panels so glass & diamonds gleam crisply with ZERO noise!
  let sb1 = pow(max(dot(rd, normalize(vec3<f32>(-0.45, 0.85, -0.25))), 0.0), 42.0);
  let sb2 = pow(max(dot(rd, normalize(vec3<f32>(0.72, 0.52, 0.45))), 0.0), 64.0);
  let sb3 = pow(max(dot(rd, normalize(vec3<f32>(-0.20, 0.35, 0.92))), 0.0), 36.0);
  col += vec3<f32>(0.82, 0.92, 1.0) * sb1 * 1.65;
  col += vec3<f32>(1.0, 0.88, 0.72) * sb2 * 1.15;
  col += vec3<f32>(0.38, 0.62, 0.85) * sb3 * 0.55;
  return col;
}

fn evaluateVolumetricBeam(ro: vec3<f32>, rd: vec3<f32>, maxT: f32) -> vec3<f32> {
  let haze = scene.renderOpts.y;
  if (haze <= 0.001) { return vec3<f32>(0.0); }
  var accum = vec3<f32>(0.0);
  let heights = array<f32, 3>(BEAM_PLANE_Y - 0.08, BEAM_PLANE_Y, BEAM_PLANE_Y + 0.08);
  let weights = array<f32, 3>(0.26, 0.52, 0.26);
  if (abs(rd.y) > 0.025) {
    for (var s = 0; s < 3; s++) {
      let t = (heights[s] - ro.y) / rd.y;
      if (t > 0.05 && t < maxT) {
        let p = ro + rd * t;
        let angleBoost = clamp(0.65 / max(abs(rd.y), 0.32), 0.65, 1.85);
        accum += sampleBeam(p.x, p.z) * (weights[s] * angleBoost);
      }
    }
  }
  return accum * haze * 1.15;
}

fn evaluateVolumetricBeamFast(ro: vec3<f32>, rd: vec3<f32>, maxT: f32) -> vec3<f32> {
  let haze = scene.renderOpts.y;
  if (haze <= 0.001 || abs(rd.y) <= 0.025) { return vec3<f32>(0.0); }
  let t = (BEAM_PLANE_Y - ro.y) / rd.y;
  if (t <= 0.05 || t >= maxT) { return vec3<f32>(0.0); }
  let p = ro + rd * t;
  let angleBoost = clamp(0.65 / max(abs(rd.y), 0.32), 0.65, 1.85);
  return sampleBeam(p.x, p.z) * (angleBoost * haze * 1.05);
}

fn shadeEmitter(hit: HitInfo) -> vec3<f32> {
  let yaw = scene.lightPos.w;
  let fwd = vec3<f32>(cos(yaw), 0.0, sin(yaw));
  if (dot(hit.normal, fwd) > 0.85) {
    let localY = abs(hit.pos.y - BEAM_PLANE_Y);
    let right = vec3<f32>(-sin(yaw), 0.0, cos(yaw));
    let localZ = abs(dot(hit.pos - scene.lightPos.xyz, right));
    if (localY < 0.24 && localZ < max(scene.lightParams.y * 0.55, 0.04)) {
      var emitCol = vec3<f32>(1.0, 0.97, 0.94);
      if (scene.lightSpec.x >= 2.5) {
        emitCol = wavelengthToRGB(scene.lightSpec.y);
      } else if (scene.lightSpec.x >= 0.5 && scene.lightSpec.x < 1.5) {
        emitCol = vec3<f32>(1.0, 0.78, 0.52);
      }
      return emitCol * scene.lightParams.w * 6.5;
    }
  }
  return vec3<f32>(0.048, 0.060, 0.075) * (0.35 + max(hit.normal.y, 0.0) * 0.65);
}

// 100% Deterministic Optical Breadboard Shading (ZERO diffuse/shadow noise!)
fn shadeTable(p: vec3<f32>, rd: vec3<f32>, includeSelection: bool, fastShadow: bool) -> vec3<f32> {
  var albedo = vec3<f32>(0.055, 0.066, 0.080);
  var specPower = 38.0;

  if (scene.benchOpts.x > 0.5) {
    let cell = fract(p.xz * 4.0 + 0.5) - 0.5;
    let holeR = length(cell);
    let holeMask = smoothstep(0.098, 0.074, holeR);
    let chamfer = smoothstep(0.145, 0.108, holeR) * (1.0 - holeMask);
    albedo = mix(albedo, vec3<f32>(0.011, 0.014, 0.018), holeMask);
    albedo += vec3<f32>(0.036, 0.044, 0.054) * chamfer;
    specPower = mix(specPower, 85.0, chamfer);

    let edgeDist = min(BENCH_HALF - abs(p.x), BENCH_HALF - abs(p.z));
    if (edgeDist < 0.08) {
      albedo = vec3<f32>(0.11, 0.135, 0.165);
    }
  }

  // Deterministic 5-tap soft studio shadow (1-tap inside secondary/glass paths for 2x FPS!)
  let keyDir = normalize(vec3<f32>(-0.35, 0.92, -0.32));
  var vis = 1.0;
  if (fastShadow) {
    let sh = traceScene(p + vec3<f32>(0.0, 0.002, 0.0), keyDir);
    vis = select(0.32, 1.0, sh.objIdx == -99);
  } else {
    let shadowOffsets = array<vec3<f32>, 5>(
      vec3<f32>(0.0, 0.0, 0.0),
      vec3<f32>( 0.055, 0.0,  0.035),
      vec3<f32>(-0.055, 0.0, -0.035),
      vec3<f32>(-0.035, 0.0,  0.055),
      vec3<f32>( 0.035, 0.0, -0.055)
    );
    var vSum = 0.0;
    for (var s = 0; s < 5; s++) {
      let sh = traceScene(p + vec3<f32>(0.0, 0.002, 0.0), normalize(keyDir + shadowOffsets[s]));
      vSum += select(0.24, 1.0, sh.objIdx == -99);
    }
    vis = vSum * 0.2;
  }

  // Deterministic studio diffuse + GGX-like specular reflection of architectural softboxes
  let reflDir = reflect(rd, vec3<f32>(0.0, 1.0, 0.0));
  let cosV = clamp(-rd.y, 0.0, 1.0);
  let fres = 0.04 + 0.38 * pow(1.0 - cosV, 4.0);
  let envRefl = darkroomEnv(reflDir) * fres * 0.72;
  let keySpec = pow(max(dot(reflDir, keyDir), 0.0), specPower) * vis * 0.28;

  // Single-frame QMC filtered spectral caustics + subtle beam table scatter!
  let caustic = sampleCaustic(p.x, p.z) * 1.35;
  let beamScatter = sampleBeam(p.x, p.z) * scene.renderOpts.y * 0.18;

  var col = albedo * vec3<f32>(0.48, 0.62, 0.76) * (0.28 + 0.72 * vis)
          + envRefl
          + vec3<f32>(0.78, 0.88, 0.96) * keySpec
          + caustic
          + beamScatter;

  if (includeSelection) {
    let count = scene.counts.x;
    for (var i = 0u; i < count; i++) {
      if (objects[i].cauchy.w > 0.5) {
        let dObj = length(p.xz - objects[i].posRadius.xy);
        let selR = objects[i].posRadius.z + 0.12;
        let ring = smoothstep(0.026, 0.008, abs(dObj - selR));
        col += vec3<f32>(0.38, 0.88, 1.0) * ring * 1.15;
      }
    }
  }
  return col;
}

// Evaluate a deterministic secondary ray (after exiting glass or bouncing off a mirror)
fn traceSecondary(roIn: vec3<f32>, rdIn: vec3<f32>) -> vec3<f32> {
  var ro = roIn;
  var rd = rdIn;
  var atten = vec3<f32>(1.0);
  var col = vec3<f32>(0.0);

  for (var b = 0; b < 3; b++) {
    let hit = traceScene(ro, rd);
    col += atten * evaluateVolumetricBeamFast(ro, rd, hit.t);
    if (hit.objIdx == -99) {
      col += atten * darkroomEnv(rd);
      break;
    }
    if (hit.objIdx == -2) {
      col += atten * shadeEmitter(hit);
      break;
    }
    if (hit.objIdx == -1) {
      col += atten * shadeTable(hit.pos, rd, false, true);
      break;
    }
    let obj = objects[u32(hit.objIdx)];
    let matKind = u32(obj.rotTypeMat.z + 0.5);
    if (matKind == 1u) {
      rd = reflect(rd, hit.normal);
      ro = hit.pos + hit.normal * 0.0012;
      atten *= obj.tint.rgb * 0.95;
    } else {
      // Secondary glass silhouette reflection + subtle pass-through so neighboring prisms look rich
      let refl = reflect(rd, hit.normal);
      let cosI = clamp(dot(-rd, hit.normal), 0.0, 1.0);
      let F = exactDielectricFresnel(cosI, 1.0, obj.cauchy.x);
      col += atten * darkroomEnv(refl) * F;
      ro = hit.pos + rd * 0.02;
      atten *= (1.0 - F) * obj.tint.rgb * 0.92;
    }
  }
  return col;
}

// Deterministic single-wavelength trace THROUGH refractive glass/prism/diamond (handles exact TIR!)
fn traceMonochromaticThroughGlass(
  entryPos: vec3<f32>,
  inRd: vec3<f32>,
  entryNormal: vec3<f32>,
  firstObjIdx: u32,
  waveNm: f32,
  dispBoost: f32
) -> vec3<f32> {
  let obj0 = objects[firstObjIdx];
  let ior0 = evalCauchyIOR(obj0.cauchy.x, obj0.cauchy.y, dispBoost, waveNm);
  let refr0 = refract(inRd, entryNormal, 1.0 / ior0);
  if (length(refr0) < 1e-5) {
    return traceSecondary(entryPos + entryNormal * 0.0012, reflect(inRd, entryNormal));
  }

  var ro = entryPos - entryNormal * 0.0012;
  var rd = normalize(refr0);
  var inside = true;
  var curObjIdx = firstObjIdx;
  var trans = vec3<f32>(1.0);

  for (var step = 0; step < 6; step++) {
    let hit = traceScene(ro, rd);
    if (!inside) {
      // Exited glass into open air! Evaluate exact outside scene!
      var outCol = evaluateVolumetricBeamFast(ro, rd, hit.t);
      if (hit.objIdx == -99) {
        outCol += darkroomEnv(rd);
        return trans * outCol;
      }
      if (hit.objIdx == -2) {
        return trans * (outCol + shadeEmitter(hit));
      }
      if (hit.objIdx == -1) {
        return trans * (outCol + shadeTable(hit.pos, rd, false, true));
      }
      let nextObj = objects[u32(hit.objIdx)];
      if (u32(nextObj.rotTypeMat.z + 0.5) == 1u) {
        rd = reflect(rd, hit.normal);
        ro = hit.pos + hit.normal * 0.0012;
        trans *= nextObj.tint.rgb * 0.95;
        continue;
      } else {
        // Entered a second refractive optical piece!
        let nextIor = evalCauchyIOR(nextObj.cauchy.x, nextObj.cauchy.y, dispBoost, waveNm);
        let rNext = refract(rd, hit.normal, 1.0 / nextIor);
        if (length(rNext) < 1e-5) {
          return trans * (outCol + darkroomEnv(reflect(rd, hit.normal)));
        }
        ro = hit.pos - hit.normal * 0.0012;
        rd = normalize(rNext);
        inside = true;
        curObjIdx = u32(hit.objIdx);
        continue;
      }
    } else {
      // Traveling inside glass -> intersect exit face!
      let obj = objects[curObjIdx];
      let lh = intersectOpticalObj(ro, rd, obj, 10.0);
      if (!lh.valid) {
        return trans * darkroomEnv(rd);
      }
      let exitPos = ro + rd * lh.t;
      let absorb = exp(-obj.cauchy.z * lh.t * 1.8);
      trans *= obj.tint.rgb * absorb;

      let ior = evalCauchyIOR(obj.cauchy.x, obj.cauchy.y, dispBoost, waveNm);
      let cosI = clamp(dot(-rd, lh.normal), 0.0, 1.0);
      let F = exactDielectricFresnel(cosI, ior, 1.0);

      if (F >= 0.999) {
        // Exact Total Internal Reflection (creates authentic diamond fire & prism internal bounce!)
        rd = reflect(rd, lh.normal);
        ro = exitPos + lh.normal * 0.0012;
      } else {
        let refrOut = refract(rd, lh.normal, ior);
        if (length(refrOut) < 1e-5) {
          rd = reflect(rd, lh.normal);
          ro = exitPos + lh.normal * 0.0012;
        } else {
          // Include subtle internal reflection glow + transmitted exit ray!
          rd = normalize(refrOut);
          ro = exitPos - lh.normal * 0.0012;
          trans *= (1.0 - F * 0.65);
          inside = false;
        }
      }
    }
  }
  return trans * darkroomEnv(rd);
}

@compute @workgroup_size(8, 8)
fn trace_hybrid(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = scene.counts.y;
  let H = scene.counts.z;
  if (gid.x >= W || gid.y >= H) { return; }

  let ndcX = ((f32(gid.x) + 0.5) / f32(W)) * 2.0 - 1.0;
  let ndcY = 1.0 - ((f32(gid.y) + 0.5) / f32(H)) * 2.0;

  let tanHalfFov = scene.camRight.w;
  let aspect = scene.camUp.w;
  let dispBoost = scene.renderOpts.x;
  let numBands = clamp(i32(scene.camForward.w + 0.5), 3, 8);

  var ro = scene.camPos.xyz;
  var rd = normalize(
    scene.camForward.xyz
    + scene.camRight.xyz * (ndcX * aspect * tanHalfFov)
    + scene.camUp.xyz * (ndcY * tanHalfFov)
  );

  var radiance = vec3<f32>(0.0);
  var throughput = vec3<f32>(1.0);

  // Up to 3 deterministic front-surface mirror bounces before hitting glass / table / sky
  for (var m = 0; m < 4; m++) {
    let hit = traceScene(ro, rd);
    radiance += throughput * evaluateVolumetricBeam(ro, rd, hit.t);

    if (hit.objIdx == -99) {
      radiance += throughput * darkroomEnv(rd);
      break;
    }
    if (hit.objIdx == -2) {
      radiance += throughput * shadeEmitter(hit);
      break;
    }
    if (hit.objIdx == -1) {
      radiance += throughput * shadeTable(hit.pos, rd, m == 0, m > 0);
      break;
    }

    let obj = objects[u32(hit.objIdx)];
    let matKind = u32(obj.rotTypeMat.z + 0.5);

    if (matKind == 1u) {
      // Precision silver mirror: exact reflection continuation!
      rd = reflect(rd, hit.normal);
      ro = hit.pos + hit.normal * 0.0012;
      throughput *= obj.tint.rgb * 0.96;
      continue;
    }

    // Dielectric Glass / Prism / Lens / Diamond:
    // Deterministic Fresnel split (F reflection + (1-F) N-band stratified spectral refraction)!
    let midIor = evalCauchyIOR(obj.cauchy.x, obj.cauchy.y, dispBoost, 540.0);
    let cosI = clamp(dot(-rd, hit.normal), 0.0, 1.0);
    let F = exactDielectricFresnel(cosI, 1.0, midIor);

    // 1. Crisp deterministic specular reflection branch (weighted by F)
    let reflCol = traceSecondary(hit.pos + hit.normal * 0.0012, reflect(rd, hit.normal));

    // 2. Stratified N-band spectral refraction branch (ZERO color noise!)
    var specAccum = vec3<f32>(0.0);
    var normAccum = vec3<f32>(0.0);
    for (var k = 0; k < 8; k++) {
      if (k >= numBands) { break; }
      let frac = (f32(k) + 0.5) / f32(numBands);
      let lam = 415.0 + frac * 265.0; // stratified across [415..680 nm]
      let wRGB = wavelengthToRGB(lam);
      let bandRad = traceMonochromaticThroughGlass(hit.pos, rd, hit.normal, u32(hit.objIdx), lam, dispBoost);
      specAccum += bandRad * wRGB;
      normAccum += wRGB;
    }
    let refrCol = specAccum / max(normAccum, vec3<f32>(1e-4));

    radiance += throughput * (reflCol * F + refrCol * (1.0 - F));
    break;
  }

  hdrOut[gid.y * W + gid.x] = vec4<f32>(clamp(radiance, vec3<f32>(0.0), vec3<f32>(32.0)), 1.0);
}
`;
export const HYBRID_PRESENT_WGSL = HYBRID_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> scene: HybridUniforms;
@group(0) @binding(1) var<storage, read> hdrIn: array<vec4<f32>>;

struct VOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_present(@builtin(vertex_index) vid: u32) -> VOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = pts[vid];
  var out: VOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn fetchHDR(ix: i32, iy: i32, W: i32, H: i32) -> vec3<f32> {
  return hdrIn[u32(clamp(iy, 0, H - 1) * W + clamp(ix, 0, W - 1))].rgb;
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
fn fs_present(in: VOut) -> @location(0) vec4<f32> {
  let W = i32(scene.counts.y);
  let H = i32(scene.counts.z);
  let ix = clamp(i32(in.uv.x * f32(W)), 0, W - 1);
  let iy = clamp(i32(in.uv.y * f32(H)), 0, H - 1);

  var col = fetchHDR(ix, iy, W, H);

  // Silky multi-ring optical HDR glare/bloom
  let bloomAmt = scene.renderOpts.w;
  if (bloomAmt > 0.01) {
    var bloom = vec3<f32>(0.0);
    let radii = array<f32, 3>(3.0, 8.0, 17.0);
    let rW = array<f32, 3>(0.50, 0.34, 0.18);
    let dirs = array<vec2<f32>, 8>(
      vec2<f32>( 1.0,  0.0), vec2<f32>(-1.0,  0.0),
      vec2<f32>( 0.0,  1.0), vec2<f32>( 0.0, -1.0),
      vec2<f32>( 0.707,  0.707), vec2<f32>(-0.707,  0.707),
      vec2<f32>( 0.707, -0.707), vec2<f32>(-0.707, -0.707)
    );
    for (var r = 0; r < 3; r++) {
      var ring = vec3<f32>(0.0);
      for (var d = 0; d < 8; d++) {
        let sCol = fetchHDR(ix + i32(dirs[d].x * radii[r]), iy + i32(dirs[d].y * radii[r]), W, H);
        let luma = dot(sCol, vec3<f32>(0.2126, 0.7152, 0.0722));
        let excess = max(luma - 0.72, 0.0) / max(luma, 1e-4);
        ring += sCol * excess;
      }
      bloom += ring * (rW[r] * 0.125);
    }
    col += bloom * bloomAmt * 1.4;
  }

  col *= scene.renderOpts.z;
  let ndc = in.uv * 2.0 - 1.0;
  col *= clamp(1.04 - dot(ndc, ndc) * 0.18, 0.68, 1.02);

  let mapped = acesToneMap(col);
  return vec4<f32>(pow(max(mapped, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2)), 1.0);
}
`;
//# sourceMappingURL=hybrid_render.js.map