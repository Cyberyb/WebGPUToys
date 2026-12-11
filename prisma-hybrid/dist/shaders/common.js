export const HYBRID_COMMON_WGSL = /* wgsl */ `
const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;
const BENCH_HALF: f32 = 4.0;
const CAUSTIC_RES: u32 = 256u;
const BEAM_RES: u32 = 768u;
const BEAM_PLANE_Y: f32 = 0.42;

struct OpticalObj {
  posRadius: vec4<f32>,  // x, z, radius, height
  rotTypeMat: vec4<f32>, // x: yaw, y: objType (0=prism,1=sphere,2=lens,3=diamond,4=mirror,5=cylinder), z: matKind (0=diel,1=mirror), w: pad
  cauchy: vec4<f32>,     // x: iorA, y: dispB, z: absorption, w: selected
  tint: vec4<f32>,       // rgb: tint, w: extra (thickness)
};

struct HybridUniforms {
  camPos: vec4<f32>,       // xyz: eye, w: time
  camForward: vec4<f32>,   // xyz: forward, w: spectralBands (3, 6, or 8)
  camRight: vec4<f32>,     // xyz: right, w: tanHalfFov
  camUp: vec4<f32>,        // xyz: up, w: aspect
  lightPos: vec4<f32>,     // xyz: emitter pos, w: yaw
  lightParams: vec4<f32>,  // x: pitch, y: width, z: spread, w: intensity
  lightSpec: vec4<f32>,    // x: spectrumMode, y: monoNm, z: enabled, w: overheadSpot
  renderOpts: vec4<f32>,   // x: dispersionBoost, y: hazeDensity, z: exposure, w: bloomStrength
  benchOpts: vec4<f32>,    // x: showGridHoles, y: causticFilter, z: photonsNorm, w: pad
  counts: vec4<u32>,       // x: objCount, y: canvasW, z: canvasH, w: photonsPerFrame
};

struct HitInfo {
  t: f32,
  objIdx: i32,     // -99 = miss, -1 = table, -2 = emitter housing, >=0 = optical object
  frontFace: bool,
  normal: vec3<f32>,
  pos: vec3<f32>,
};

struct LocalHit {
  valid: bool,
  t: f32,
  normal: vec3<f32>,
  frontFace: bool,
};

// Plastic-constant R2 Quasirandom Low-Discrepancy 2D Sequence (Roberts 2018) — zero clumping!
fn qmcR2(n: u32) -> vec2<f32> {
  let nf = f32(n);
  return fract(vec2<f32>(0.5) + nf * vec2<f32>(0.7548776662466927, 0.5698402909980532));
}

// Base-2 Van der Corput radical inverse (bit-reversed QMC)
fn radicalInverse2(bitsIn: u32) -> f32 {
  var bits = (bitsIn << 16u) | (bitsIn >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return f32(bits) * 2.3283064365386963e-10;
}

// Wyman, Sloan & Shirley (2013) analytic CIE 1931 XYZ color matching functions
fn wavelengthToRGB(wave: f32) -> vec3<f32> {
  let t1 = (wave - 442.0) * select(0.0374, 0.0624, wave < 442.0);
  let t2 = (wave - 599.8) * select(0.0323, 0.0264, wave < 599.8);
  let t3 = (wave - 501.1) * select(0.0382, 0.0490, wave < 501.1);
  let x = 0.362 * exp(-0.5 * t1 * t1) + 1.056 * exp(-0.5 * t2 * t2) - 0.065 * exp(-0.5 * t3 * t3);

  let u1 = (wave - 568.8) * select(0.0247, 0.0213, wave < 568.8);
  let u2 = (wave - 530.9) * select(0.0322, 0.0613, wave < 530.9);
  let y = 0.821 * exp(-0.5 * u1 * u1) + 0.286 * exp(-0.5 * u2 * u2);

  let v1 = (wave - 437.0) * select(0.0278, 0.0845, wave < 437.0);
  let v2 = (wave - 459.0) * select(0.0725, 0.0385, wave < 459.0);
  let z = 1.217 * exp(-0.5 * v1 * v1) + 0.681 * exp(-0.5 * v2 * v2);

  let xyz = max(vec3<f32>(x, y, z), vec3<f32>(0.0));
  let r =  3.2406 * xyz.x - 1.5372 * xyz.y - 0.4986 * xyz.z;
  let g = -0.9689 * xyz.x + 1.8758 * xyz.y + 0.0415 * xyz.z;
  let b =  0.0557 * xyz.x - 0.2040 * xyz.y + 1.0570 * xyz.z;
  return max(vec3<f32>(r, g, b), vec3<f32>(0.0)) * 2.55;
}

fn evalCauchyIOR(iorA: f32, dispB: f32, dispBoost: f32, waveNm: f32) -> f32 {
  let lamUm = waveNm * 0.001;
  return iorA + (dispB * dispBoost) / (lamUm * lamUm);
}

fn exactDielectricFresnel(cosI: f32, etaI: f32, etaT: f32) -> f32 {
  let sinT2 = (etaI / etaT) * (etaI / etaT) * max(0.0, 1.0 - cosI * cosI);
  if (sinT2 >= 1.0) { return 1.0; }
  let cosT = sqrt(max(0.0, 1.0 - sinT2));
  let rs = (etaI * cosI - etaT * cosT) / (etaI * cosI + etaT * cosT);
  let rp = (etaT * cosI - etaI * cosT) / (etaT * cosI + etaI * cosT);
  return 0.5 * (rs * rs + rp * rp);
}

fn rotateY(v: vec3<f32>, c: f32, s: f32) -> vec3<f32> {
  return vec3<f32>(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

fn invRotateY(v: vec3<f32>, c: f32, s: f32) -> vec3<f32> {
  return vec3<f32>(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
}

fn intersectConvexPlane(ro: vec3<f32>, rd: vec3<f32>, n: vec3<f32>, d: f32,
                        tMin: ptr<function, f32>, tMax: ptr<function, f32>,
                        nMin: ptr<function, vec3<f32>>, nMax: ptr<function, vec3<f32>>) -> bool {
  let denom = dot(rd, n);
  let numer = d - dot(ro, n);
  if (abs(denom) < 1e-7) { return numer >= 0.0; }
  let t = numer / denom;
  if (denom < 0.0) {
    if (t > *tMin) { *tMin = t; *nMin = n; }
  } else {
    if (t < *tMax) { *tMax = t; *nMax = n; }
  }
  return *tMin <= *tMax;
}

fn finishInterval(tMin: f32, tMax: f32, nMin: vec3<f32>, nMax: vec3<f32>, bestT: f32) -> LocalHit {
  var h: LocalHit;
  h.valid = false;
  if (tMin > tMax || tMax < 1e-4) { return h; }
  if (tMin > 1e-4 && tMin < bestT) {
    return LocalHit(true, tMin, normalize(nMin), true);
  }
  if (tMax > 1e-4 && tMax < bestT) {
    return LocalHit(true, tMax, -normalize(nMax), false);
  }
  return h;
}

fn intersectPrism(ro: vec3<f32>, rd: vec3<f32>, radius: f32, height: f32, bestT: f32) -> LocalHit {
  var tMin = -1e9;
  var tMax = 1e9;
  var nMin = vec3<f32>(0.0, 1.0, 0.0);
  var nMax = vec3<f32>(0.0, 1.0, 0.0);
  let apothem = radius * 0.5;
  if (!intersectConvexPlane(ro, rd, vec3<f32>(0.0, 0.0, 1.0), apothem, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>(0.8660254, 0.0, -0.5), apothem, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>(-0.8660254, 0.0, -0.5), apothem, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>(0.0, -1.0, 0.0), -0.001, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>(0.0, 1.0, 0.0), height, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  return finishInterval(tMin, tMax, nMin, nMax, bestT);
}

fn intersectSphere(ro: vec3<f32>, rd: vec3<f32>, radius: f32, bestT: f32) -> LocalHit {
  let oc = ro - vec3<f32>(0.0, radius, 0.0);
  let b = dot(oc, rd);
  let c = dot(oc, oc) - radius * radius;
  let disc = b * b - c;
  if (disc < 0.0) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  let sq = sqrt(disc);
  let t0 = -b - sq;
  let t1 = -b + sq;
  if (t0 > 1e-4 && t0 < bestT) {
    return LocalHit(true, t0, normalize((ro + rd * t0) - vec3<f32>(0.0, radius, 0.0)), true);
  }
  if (t1 > 1e-4 && t1 < bestT) {
    return LocalHit(true, t1, -normalize((ro + rd * t1) - vec3<f32>(0.0, radius, 0.0)), false);
  }
  return LocalHit(false, 0.0, vec3<f32>(0.0), true);
}

fn intersectLens(ro: vec3<f32>, rd: vec3<f32>, radius: f32, height: f32, thicknessFactor: f32, bestT: f32) -> LocalHit {
  let cy = min(radius, height * 0.5);
  let halfThick = max(0.08, radius * clamp(thicknessFactor, 0.22, 0.65) * 0.5);
  let R = (radius * radius + halfThick * halfThick) / (2.0 * halfThick);
  let offset = R - halfThick;

  let cA = vec3<f32>(-offset, cy, 0.0);
  let ocA = ro - cA;
  let bA = dot(ocA, rd);
  let dA = bA * bA - (dot(ocA, ocA) - R * R);
  if (dA < 0.0) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  let sA = sqrt(dA);

  let cB = vec3<f32>(offset, cy, 0.0);
  let ocB = ro - cB;
  let bB = dot(ocB, rd);
  let dB = bB * bB - (dot(ocB, ocB) - R * R);
  if (dB < 0.0) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  let sB = sqrt(dB);

  let tMin = max(-bA - sA, -bB - sB);
  let tMax = min(-bA + sA, -bB + sB);
  if (tMin > tMax || tMax < 1e-4) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }

  if (tMin > 1e-4 && tMin < bestT) {
    let p = ro + rd * tMin;
    if (p.y < 0.0) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
    let n = select(normalize(p - cB), normalize(p - cA), (-bA - sA) >= (-bB - sB));
    return LocalHit(true, tMin, n, true);
  }
  if (tMax > 1e-4 && tMax < bestT) {
    let p = ro + rd * tMax;
    let n = select(-normalize(p - cB), -normalize(p - cA), (-bA + sA) <= (-bB + sB));
    return LocalHit(true, tMax, n, false);
  }
  return LocalHit(false, 0.0, vec3<f32>(0.0), true);
}

fn intersectDiamond(ro: vec3<f32>, rd: vec3<f32>, radius: f32, height: f32, bestT: f32) -> LocalHit {
  var tMin = -1e9;
  var tMax = 1e9;
  var nMin = vec3<f32>(0.0, 1.0, 0.0);
  var nMax = vec3<f32>(0.0, 1.0, 0.0);
  let cy = height * 0.46;
  let p = ro - vec3<f32>(0.0, cy, 0.0);

  if (!intersectConvexPlane(p, rd, vec3<f32>(0.0, 1.0, 0.0), height * 0.44, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(p, rd, vec3<f32>(0.0, -1.0, 0.0), cy - 0.002, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }

  for (var k = 0; k < 8; k++) {
    let ang = f32(k) * (PI * 0.25);
    let ca = cos(ang);
    let sa = sin(ang);
    if (!intersectConvexPlane(p, rd, normalize(vec3<f32>(ca * 0.82, 0.57, sa * 0.82)), radius * 0.86, &tMin, &tMax, &nMin, &nMax)) {
      return LocalHit(false, 0.0, vec3<f32>(0.0), true);
    }
    if (!intersectConvexPlane(p, rd, normalize(vec3<f32>(ca * 0.84, -0.54, sa * 0.84)), radius * 0.84, &tMin, &tMax, &nMin, &nMax)) {
      return LocalHit(false, 0.0, vec3<f32>(0.0), true);
    }
  }
  return finishInterval(tMin, tMax, nMin, nMax, bestT);
}

fn intersectMirror(ro: vec3<f32>, rd: vec3<f32>, halfWidth: f32, height: f32, halfThick: f32, bestT: f32) -> LocalHit {
  let bMin = vec3<f32>(-halfThick, 0.001, -halfWidth);
  let bMax = vec3<f32>( halfThick, height,  halfWidth);
  var tMin = -1e9;
  var tMax = 1e9;
  var nMin = vec3<f32>(1.0, 0.0, 0.0);
  var nMax = vec3<f32>(1.0, 0.0, 0.0);
  if (!intersectConvexPlane(ro, rd, vec3<f32>( 1.0, 0.0, 0.0),  bMax.x, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>(-1.0, 0.0, 0.0), -bMin.x, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>( 0.0, 1.0, 0.0),  bMax.y, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>( 0.0,-1.0, 0.0), -bMin.y, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>( 0.0, 0.0, 1.0),  bMax.z, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>( 0.0, 0.0,-1.0), -bMin.z, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  return finishInterval(tMin, tMax, nMin, nMax, bestT);
}

fn intersectCylinder(ro: vec3<f32>, rd: vec3<f32>, radius: f32, height: f32, bestT: f32) -> LocalHit {
  let a = rd.x * rd.x + rd.z * rd.z;
  let b = ro.x * rd.x + ro.z * rd.z;
  let c = ro.x * ro.x + ro.z * ro.z - radius * radius;
  var tMin = -1e9;
  var tMax = 1e9;
  var nMin = vec3<f32>(0.0, 1.0, 0.0);
  var nMax = vec3<f32>(0.0, 1.0, 0.0);

  if (a > 1e-8) {
    let disc = b * b - a * c;
    if (disc < 0.0) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
    let sq = sqrt(disc);
    tMin = (-b - sq) / a;
    tMax = (-b + sq) / a;
    let p0 = ro + rd * tMin;
    let p1 = ro + rd * tMax;
    nMin = normalize(vec3<f32>(p0.x, 0.0, p0.z));
    nMax = normalize(vec3<f32>(p1.x, 0.0, p1.z));
  } else if (c > 0.0) {
    return LocalHit(false, 0.0, vec3<f32>(0.0), true);
  }
  if (!intersectConvexPlane(ro, rd, vec3<f32>(0.0, -1.0, 0.0), -0.001, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(ro, rd, vec3<f32>(0.0,  1.0, 0.0), height, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  return finishInterval(tMin, tMax, nMin, nMax, bestT);
}

fn intersectOpticalObj(ro: vec3<f32>, rd: vec3<f32>, obj: OpticalObj, bestT: f32) -> LocalHit {
  let yaw = obj.rotTypeMat.x;
  let c = cos(yaw);
  let s = sin(yaw);
  let localRo = invRotateY(ro - vec3<f32>(obj.posRadius.x, 0.0, obj.posRadius.y), c, s);
  let localRd = invRotateY(rd, c, s);
  let radius = obj.posRadius.z;
  let height = obj.posRadius.w;
  let objType = u32(obj.rotTypeMat.y + 0.5);

  var lh: LocalHit;
  if (objType == 0u) { lh = intersectPrism(localRo, localRd, radius, height, bestT); }
  else if (objType == 1u) { lh = intersectSphere(localRo, localRd, radius, bestT); }
  else if (objType == 2u) { lh = intersectLens(localRo, localRd, radius, height, obj.tint.w, bestT); }
  else if (objType == 3u) { lh = intersectDiamond(localRo, localRd, radius, height, bestT); }
  else if (objType == 4u) { lh = intersectMirror(localRo, localRd, radius, height, max(0.035, obj.tint.w), bestT); }
  else { lh = intersectCylinder(localRo, localRd, radius, height, bestT); }

  if (lh.valid) {
    lh.normal = normalize(rotateY(lh.normal, c, s));
  }
  return lh;
}

fn intersectEmitterHousing(ro: vec3<f32>, rd: vec3<f32>, lightPos: vec4<f32>, bestT: f32) -> LocalHit {
  let yaw = lightPos.w;
  let c = cos(yaw);
  let s = sin(yaw);
  let localRo = invRotateY(ro - vec3<f32>(lightPos.x, 0.0, lightPos.z), c, s);
  let localRd = invRotateY(rd, c, s);

  var tMin = -1e9;
  var tMax = 1e9;
  var nMin = vec3<f32>(1.0, 0.0, 0.0);
  var nMax = vec3<f32>(1.0, 0.0, 0.0);
  let bMin = vec3<f32>(-0.46, 0.001, -0.22);
  let bMax = vec3<f32>( 0.02, 0.78,   0.22);
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 1.0, 0.0, 0.0),  bMax.x, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>(-1.0, 0.0, 0.0), -bMin.x, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 0.0, 1.0, 0.0),  bMax.y, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 0.0,-1.0, 0.0), -bMin.y, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 0.0, 0.0, 1.0),  bMax.z, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }
  if (!intersectConvexPlane(localRo, localRd, vec3<f32>( 0.0, 0.0,-1.0), -bMin.z, &tMin, &tMax, &nMin, &nMax)) { return LocalHit(false, 0.0, vec3<f32>(0.0), true); }

  var lh = finishInterval(tMin, tMax, nMin, nMax, bestT);
  if (lh.valid) { lh.normal = normalize(rotateY(lh.normal, c, s)); }
  return lh;
}
`;
//# sourceMappingURL=common.js.map