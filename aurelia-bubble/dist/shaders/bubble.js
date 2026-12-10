export const BUBBLE_RENDER_WGSL = /* wgsl */ `
const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;
const FW: u32 = 512u;
const FH: u32 = 256u;

struct BubbleUniforms {
  camPos: vec4<f32>,      // xyz: eye, w: time
  camForward: vec4<f32>,  // xyz: fwd, w: tanHalfFov
  camRight: vec4<f32>,    // xyz: right, w: aspect
  camUp: vec4<f32>,       // xyz: up, w: studioLightMode (0=gallery,1=noir,2=golden)
  filmOpts: vec4<f32>,    // x: nFilm, y: nCore, z: minNm, w: rangeNm
  matOpts: vec4<f32>,     // x: transparency, y: metallic, z: iridescenceBoost, w: elasticity
  subCol: vec4<f32>,      // rgb: substrateColor, w: exposure
  bgDeep: vec4<f32>,      // rgb: bgDeep, w: pad
  bgMid: vec4<f32>,       // rgb: bgMid, w: pad
  ripples: array<vec4<f32>, 6>,     // xyz: unit dir, w: age
  rippleParams: array<vec4<f32>, 6>, // x: strength, y: freq, zw: pad
};

@group(0) @binding(0) var<uniform> u: BubbleUniforms;
@group(0) @binding(1) var<storage, read> fluidState: array<vec4<f32>>;

struct VOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_bubble(@builtin(vertex_index) vid: u32) -> VOut {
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

// Bilinear periodic spherical lookup into the 512x256 Navier-Stokes nanometer thickness field!
fn sampleFluidThickness(dir: vec3<f32>) -> vec2<f32> {
  let phi = atan2(dir.z, dir.x); // [-pi, pi]
  let uvU = fract(phi / TWO_PI + 1.0);
  let uvV = acos(clamp(dir.y, -1.0, 1.0)) / PI;

  let fx = uvU * f32(FW) - 0.5;
  let fy = clamp(uvV * f32(FH) - 0.5, 0.0, f32(FH) - 1.001);
  let ix = i32(floor(fx));
  let iy = i32(floor(fy));
  let tx = fx - f32(ix);
  let ty = fy - f32(iy);

  let x0 = u32(((ix % i32(FW)) + i32(FW)) % i32(FW));
  let x1 = u32((((ix + 1) % i32(FW)) + i32(FW)) % i32(FW));
  let y0 = u32(clamp(iy, 0, i32(FH) - 1));
  let y1 = u32(clamp(iy + 1, 0, i32(FH) - 1));

  let s00 = fluidState[y0 * FW + x0];
  let s10 = fluidState[y0 * FW + x1];
  let s01 = fluidState[y1 * FW + x0];
  let s11 = fluidState[y1 * FW + x1];

  let st = mix(mix(s00, s10, tx), mix(s01, s11, tx), ty);
  return vec2<f32>(st.z, length(st.xy));
}

// Analytical 3D Elastic Membrane Displacement (Ambient Surface-Tension Wobble + Interactive Capillary Ripples!)
fn evalMembraneRadius(dir: vec3<f32>) -> f32 {
  let t = u.camPos.w;
  let el = u.matOpts.w;

  // Gentle organic breathing oscillation (l=2 & l=3 spherical harmonic modes)
  var dr = 0.0;
  if (el > 0.001) {
    let sh2 = (3.0 * dir.y * dir.y - 1.0) * sin(t * 1.45) * 0.018
            + (dir.x * dir.x - dir.z * dir.z) * cos(t * 1.15 + 0.7) * 0.014
            + (dir.x * dir.y) * sin(t * 1.85 - 0.5) * 0.016;
    let sh3 = dir.x * dir.y * dir.z * sin(t * 2.4 + 1.2) * 0.032;
    dr += (sh2 + sh3) * el;
  }

  // Up to 6 interactive damped capillary wave rings excited by user pokes & blows!
  for (var i = 0; i < 6; i++) {
    let rp = u.rippleParams[i];
    if (rp.x > 0.002) {
      let rDir = u.ripples[i].xyz;
      let age = u.ripples[i].w;
      let ang = acos(clamp(dot(dir, rDir), -1.0, 1.0));
      let waveFront = age * 2.8;
      let env = exp(-abs(ang - waveFront) * 3.2) * exp(-age * 1.35);
      // Local dimple right at poke center + propagating elastic wave ring!
      let dimple = exp(-ang * ang * 9.0) * exp(-age * 2.6) * cos(age * 12.0) * -0.14;
      let ring = cos((ang - waveFront) * rp.y) * env * 0.065;
      dr += (dimple + ring) * rp.x * max(el, 0.35);
    }
  }
  return 1.0 + clamp(dr, -0.22, 0.22);
}

fn bubbleSDF(p: vec3<f32>) -> f32 {
  let r = length(p);
  if (r < 1e-4) { return -1.0; }
  let targetR = evalMembraneRadius(p / r);
  return (r - targetR) * 0.85;
}

fn bubbleNormal(p: vec3<f32>) -> vec3<f32> {
  let e = 0.0028;
  let dx = bubbleSDF(p + vec3<f32>(e, 0.0, 0.0)) - bubbleSDF(p - vec3<f32>(e, 0.0, 0.0));
  let dy = bubbleSDF(p + vec3<f32>(0.0, e, 0.0)) - bubbleSDF(p - vec3<f32>(0.0, e, 0.0));
  let dz = bubbleSDF(p + vec3<f32>(0.0, 0.0, e)) - bubbleSDF(p - vec3<f32>(0.0, 0.0, e));
  return normalize(vec3<f32>(dx, dy, dz) + vec3<f32>(1e-6));
}

// Analytic CIE 1931 color matching for authentic spectral thin-film interference!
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
  return max(vec3<f32>(r, g, b), vec3<f32>(0.0));
}

// Exact Physical Airy Summation Thin-Film Interference Reflectance (integrated over 9 spectral samples)!
fn evalAiryThinFilm(cosThetaI: f32, thicknessNm: f32, n0: f32, n1: f32, n2: f32, metallic: f32) -> vec3<f32> {
  let cI = clamp(cosThetaI, 0.001, 1.0);
  let sinT2 = (n0 / n1) * (n0 / n1) * max(0.0, 1.0 - cI * cI);
  let cT = sqrt(max(0.0001, 1.0 - sinT2));

  // Fresnel amplitude reflection at front boundary (n0 -> n1)
  let r01s = (n0 * cI - n1 * cT) / (n0 * cI + n1 * cT);
  let r01p = (n1 * cI - n0 * cT) / (n1 * cI + n0 * cT);
  let r01 = 0.5 * (abs(r01s) + abs(r01p));

  // Fresnel amplitude reflection at back boundary (n1 -> n2 or metallic substrate)
  var r12 = r01;
  var phaseShift = PI; // Soap film (n0 < n1 > n2): pi shift at front interface -> Newton black at d->0!
  if (metallic > 0.05) {
    r12 = mix(r01, 0.88, metallic);
    phaseShift = mix(PI, 0.25, metallic);
  } else if (n2 > n1) {
    let sin2 = (n1 / n2) * (n1 / n2) * max(0.0, 1.0 - cT * cT);
    let c2 = sqrt(max(0.0001, 1.0 - sin2));
    let r12s = (n1 * cT - n2 * c2) / (n1 * cT + n2 * c2);
    let r12p = (n2 * cT - n1 * c2) / (n2 * cT + n1 * c2);
    r12 = 0.5 * (abs(r12s) + abs(r12p));
    phaseShift = 0.0;
  }

  let opd = 2.0 * n1 * thicknessNm * cT;
  var rgbSum = vec3<f32>(0.0);
  var normSum = vec3<f32>(0.0);

  // 9 stratified visible wavelengths across [410..680 nm]
  for (var k = 0; k < 9; k++) {
    let lam = 410.0 + f32(k) * 33.75;
    let delta = TWO_PI * opd / lam + phaseShift;
    let cD = cos(delta);
    // Exact Airy infinite-bounce formula
    let num = r01 * r01 + r12 * r12 + 2.0 * r01 * r12 * cD;
    let den = 1.0 + (r01 * r12) * (r01 * r12) + 2.0 * r01 * r12 * cD;
    let R = clamp(num / max(den, 1e-4), 0.0, 1.0);

    let wRGB = wavelengthToRGB(lam);
    rgbSum += wRGB * R;
    normSum += wRGB;
  }

  return rgbSum / max(normSum, vec3<f32>(1e-4));
}

// Editorial Architectural Studio Environment with crisp curved softbox light panels!
fn studioEnv(rd: vec3<f32>, mode: f32) -> vec3<f32> {
  let y = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
  var base = mix(u.bgDeep.rgb, u.bgMid.rgb, smoothstep(0.15, 0.85, y)) * 1.4;

  // Architectural softbox panels — these create iconic crisp soap-bubble window reflections!
  let sb1Dir = normalize(vec3<f32>( 0.62, 0.64,  0.46));
  let sb2Dir = normalize(vec3<f32>(-0.78, 0.35, -0.52));
  let sb3Dir = normalize(vec3<f32>( 0.15, -0.68, 0.72));

  // Crisp rectangular-feeling curved studio softbox window
  let box1 = smoothstep(0.86, 0.94, dot(rd, sb1Dir)) * smoothstep(0.0, 0.15, abs(rd.y - 0.52) + 0.12);
  let box2 = smoothstep(0.82, 0.93, dot(rd, sb2Dir));
  let rimStrip = pow(max(dot(rd, normalize(vec3<f32>(-0.35, 0.88, 0.32))), 0.0), 36.0);
  let floorBounce = smoothstep(0.75, 0.94, dot(rd, sb3Dir)) * 0.45;

  if (mode < 0.5) {
    // Editorial Gallery: crisp cool-white main softbox + warm champagne rim + cyan fill
    base += vec3<f32>(2.8, 2.95, 3.15) * box1;
    base += vec3<f32>(1.9, 1.45, 1.15) * box2;
    base += vec3<f32>(1.1, 1.65, 2.15) * rimStrip;
    base += vec3<f32>(0.55, 0.82, 1.05) * floorBounce;
  } else if (mode < 1.5) {
    // High-contrast Noir Studio: razor sharp specular strips on pitch obsidian
    base *= 0.45;
    base += vec3<f32>(3.8, 3.9, 4.1) * smoothstep(0.90, 0.96, dot(rd, sb1Dir));
    base += vec3<f32>(0.9, 2.2, 3.4) * smoothstep(0.88, 0.95, dot(rd, sb2Dir));
    base += vec3<f32>(2.4, 0.9, 1.9) * rimStrip;
  } else {
    // Golden Hour Atelier: warm amber sunlight window + twilight violet bounce
    base += vec3<f32>(3.4, 2.3, 1.35) * box1;
    base += vec3<f32>(1.6, 1.0, 2.4) * box2;
    base += vec3<f32>(2.6, 1.85, 1.0) * rimStrip;
  }
  return base;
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
fn fs_bubble(in: VOut) -> @location(0) vec4<f32> {
  let ro = u.camPos.xyz;
  let rd = normalize(
    u.camForward.xyz
    + u.camRight.xyz * (in.ndc.x * u.camRight.w * u.camForward.w)
    + u.camUp.xyz * (in.ndc.y * u.camForward.w)
  );

  let lightMode = u.camUp.w;

  // Deep smooth studio backdrop with subtle radial halo & floor reflection shadow
  let r2 = dot(in.ndc * vec2<f32>(1.0, 0.85), in.ndc * vec2<f32>(1.0, 0.85));
  var bg = mix(u.bgMid.rgb * 1.15, u.bgDeep.rgb * 0.85, clamp(r2 * 0.82, 0.0, 1.0));
  if (lightMode > 0.5 && lightMode < 1.5) {
    bg *= 0.42;
  } else if (lightMode > 1.5) {
    bg = mix(vec3<f32>(0.06, 0.035, 0.045), vec3<f32>(0.015, 0.010, 0.018), clamp(r2 * 0.85, 0.0, 1.0));
  }

  // Soft studio floor reflection shadow beneath the floating bubble
  if (rd.y < -0.02) {
    let tf = (-1.38 - ro.y) / rd.y;
    if (tf > 0.1 && tf < 20.0) {
      let fp = ro + rd * tf;
      let d2 = dot(fp.xz, fp.xz);
      let shadow = exp(-d2 * 1.15);
      // Iridescent faint caustic tint projected onto the dark studio floor!
      let causticGlow = exp(-abs(sqrt(d2) - 0.55) * 4.5) * u.matOpts.x * 0.08;
      bg = bg * (1.0 - shadow * 0.42) + vec3<f32>(0.45, 0.72, 0.92) * causticGlow;
    }
  }

  // Quick bounding sphere test (r = 1.32)
  let oc = ro;
  let bB = dot(oc, rd);
  let cB = dot(oc, oc) - 1.32 * 1.32;
  let disc = bB * bB - cB;
  if (disc < 0.0) {
    let m = acesToneMap(bg * u.subCol.w);
    return vec4<f32>(pow(m, vec3<f32>(1.0 / 2.2)), 1.0);
  }

  // 1. Raymarch Front Shell of the Elastic Bubble!
  let sq = sqrt(disc);
  var t = max(0.01, -bB - sq);
  let tFar = -bB + sq;
  var hitFront = false;
  var pFront = vec3<f32>(0.0);

  for (var i = 0; i < 64; i++) {
    if (t > tFar) { break; }
    let p = ro + rd * t;
    let d = bubbleSDF(p);
    if (d < 0.0012) {
      hitFront = true;
      pFront = p;
      break;
    }
    t += d;
  }

  if (!hitFront) {
    let m = acesToneMap(bg * u.subCol.w);
    return vec4<f32>(pow(m, vec3<f32>(1.0 / 2.2)), 1.0);
  }

  let nFront = bubbleNormal(pFront);
  let vDir = -rd;
  let cosI = clamp(dot(nFront, vDir), 0.001, 1.0);

  // Sample dynamic spherical Navier-Stokes nanometer film thickness at front hit!
  let fluidF = sampleFluidThickness(normalize(pFront));
  let thicknessFront = clamp(u.filmOpts.z + fluidF.x * u.filmOpts.w, 40.0, 1600.0);

  let nFilm = u.filmOpts.x;
  let nCore = u.filmOpts.y;
  let transp = u.matOpts.x;
  let metallic = u.matOpts.y;
  let iridBoost = u.matOpts.z;

  // Evaluate exact spectral Airy Thin-Film Interference at front shell!
  let reflFront = evalAiryThinFilm(cosI, thicknessFront, 1.0, nFilm, nCore, metallic);
  let rDirFront = reflect(rd, nFront);
  let envFront = studioEnv(rDirFront, lightMode);

  // Enhanced vivid grazing Fresnel rainbow halo!
  let fresFront = pow(1.0 - cosI, 3.2);
  let frontSpec = envFront * (reflFront * iridBoost * (1.25 + fresFront * 1.45) + vec3<f32>(0.04) * fresFront);

  var finalCol = vec3<f32>(0.0);

  if (transp > 0.05) {
    // 2. Translucent Double-Shell Mode (Soap Bubble or Iridescent Crystal): march to FAR BACK SHELL!
    var innerRd = rd;
    if (nCore > 1.05) {
      let refr = refract(rd, nFront, 1.0 / nCore);
      if (length(refr) > 0.01) { innerRd = normalize(refr); }
    }

    // Step inside and find exit surface (where bubbleSDF crosses from < 0 to > 0)
    var tBack = t + 0.04;
    var hitBack = false;
    var pBack = pFront + innerRd * 1.5;
    for (var j = 0; j < 64; j++) {
      if (tBack > tFar + 0.2) { break; }
      let p = ro + innerRd * (tBack - t) + (pFront - ro); // start from pFront along innerRd!
      let d = bubbleSDF(p);
      if (d > -0.0015) {
        hitBack = true;
        pBack = p;
        break;
      }
      tBack += max(-d, 0.012);
    }

    var backContrib = bg;
    if (hitBack) {
      let nBackOut = bubbleNormal(pBack);
      let nBackIn = -nBackOut;
      let cosBack = clamp(dot(nBackIn, -innerRd), 0.001, 1.0);

      let fluidB = sampleFluidThickness(normalize(pBack));
      let thicknessBack = clamp(u.filmOpts.z + fluidB.x * u.filmOpts.w, 40.0, 1600.0);
      let reflBack = evalAiryThinFilm(cosBack, thicknessBack, nCore, nFilm, 1.0, 0.0);

      // Exit ray refracted back into studio air (for crystal, bends background dramatically!)
      var exitRd = innerRd;
      if (nCore > 1.05) {
        let refrOut = refract(innerRd, nBackIn, nCore);
        if (length(refrOut) > 0.01) {
          exitRd = normalize(refrOut);
        } else {
          exitRd = reflect(innerRd, nBackIn);
        }
      }

      // Studio environment transmitted through the bubble + inner back-wall reflection!
      let bgThrough = select(bg, studioEnv(exitRd, lightMode) * 0.55 + bg * 0.55, nCore > 1.05);
      let rDirBack = reflect(innerRd, nBackIn);
      let envBack = studioEnv(rDirBack, lightMode);
      let fresBack = pow(1.0 - cosBack, 3.0);

      let backSpec = envBack * (reflBack * iridBoost * (1.1 + fresBack * 1.35));
      let T_back = clamp(vec3<f32>(1.0) - reflBack * 0.72, vec3<f32>(0.2), vec3<f32>(1.0));
      // Subtle warm-cool ambient thin-film sheen visible even against dark backdrop!
      let ambientIridBack = reflBack * (0.16 + 0.42 * fresBack) * iridBoost;
      backContrib = bgThrough * T_back + backSpec * 0.78 + ambientIridBack;
    }

    let T_front = clamp(vec3<f32>(1.0) - reflFront * 0.65, vec3<f32>(0.22), vec3<f32>(1.0));
    let ambientIridFront = reflFront * (0.20 + 0.58 * fresFront) * iridBoost;
    finalCol = backContrib * T_front + frontSpec + ambientIridFront;
  } else {
    // 3. Opaque Thin-Film Coated Metal / Black Pearl Mode!
    let lKey = normalize(vec3<f32>(0.55, 0.75, 0.45));
    let ndl = max(dot(nFront, lKey), 0.0);
    let diffBase = u.subCol.rgb * (0.16 + 0.75 * ndl) * (1.0 - metallic * 0.85);
    let metalTint = mix(vec3<f32>(1.0), u.subCol.rgb, metallic);
    let ambientIrid = reflFront * (0.28 + 0.65 * fresFront) * iridBoost * metalTint;
    finalCol = diffBase + frontSpec * metalTint * 1.15 + ambientIrid;
  }

  finalCol *= u.subCol.w;
  let mapped = acesToneMap(finalCol);
  let srgb = pow(max(mapped, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
`;
//# sourceMappingURL=bubble.js.map