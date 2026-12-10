export const COMPUTE_COMMON_WGSL = /* wgsl */ `
struct SimParams {
  gridInfo: vec4<u32>,     // x: W, y: H, z: colliderMode, w: toolMode
  restInfo: vec4<f32>,     // x: restX, y: restY, z: restDiag, w: subDt
  physicsA: vec4<f32>,     // x: gravity, y: damping, z: windStrength, w: windAngle
  physicsB: vec4<f32>,     // x: time, y: aeroDrag, z: massScale, w: frameDt
  compliance: vec4<f32>,   // x: compX, y: compY, z: compShear, w: compBend
  tearParams: vec4<f32>,   // x: tearX, y: tearY, z: tearDiag, w: brushRadius
  rayOrigin: vec4<f32>,    // xyz: ray origin, w: toolActive
  rayDir: vec4<f32>,       // xyz: ray dir, w: pinModifier
  camForward: vec4<f32>,   // xyz: camera forward, w: windPaused
  dragDelta: vec4<f32>,    // xyz: pointer world vel, w: pointerSpeed
  cutSegment: vec4<f32>,   // xy: prevNDC, zw: currNDC
  colliderPos: vec4<f32>,  // xyz: collider center, w: colliderRadius
  viewProj: mat4x4<f32>,
};

fn vIdx(x: u32, y: u32, W: u32) -> u32 {
  return y * W + x;
}

fn hEdgeIdx(x: u32, y: u32, W: u32) -> u32 {
  return y * (W - 1u) + x;
}

fn vEdgeIdx(x: u32, y: u32, W: u32, H: u32) -> u32 {
  return (W - 1u) * H + y * W + x;
}

fn d1EdgeIdx(x: u32, y: u32, W: u32, H: u32) -> u32 {
  return (W - 1u) * H + W * (H - 1u) + y * (W - 1u) + x;
}

fn d2EdgeIdx(x: u32, y: u32, W: u32, H: u32) -> u32 {
  return (W - 1u) * H + W * (H - 1u) + (W - 1u) * (H - 1u) + y * (W - 1u) + x;
}

fn hash31(p: vec3<f32>) -> f32 {
  var q = fract(p * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn valueNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash31(i + vec3<f32>(0.0, 0.0, 0.0)), hash31(i + vec3<f32>(1.0, 0.0, 0.0)), u.x),
      mix(hash31(i + vec3<f32>(0.0, 1.0, 0.0)), hash31(i + vec3<f32>(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(hash31(i + vec3<f32>(0.0, 0.0, 1.0)), hash31(i + vec3<f32>(1.0, 0.0, 1.0)), u.x),
      mix(hash31(i + vec3<f32>(0.0, 1.0, 1.0)), hash31(i + vec3<f32>(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

fn sdTorus(p: vec3<f32>, t: vec2<f32>) -> f32 {
  let q = vec2<f32>(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}

fn sdCapsule(p: vec3<f32>, a: vec3<f32>, b: vec3<f32>, r: f32) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

fn evalColliderSDF(p: vec3<f32>, mode: u32, center: vec3<f32>, radius: f32) -> f32 {
  let q = p - center;
  if (mode == 1u) {
    return length(q) - radius;
  } else if (mode == 2u) {
    // Tilted architectural torus
    let c = cos(0.52);
    let s = sin(0.52);
    let r = vec3<f32>(q.x, c * q.y - s * q.z, s * q.y + c * q.z);
    return sdTorus(r, vec2<f32>(radius * 0.95, radius * 0.27));
  } else if (mode == 3u) {
    // Sculpted atelier pedestal / bust form
    let head = length(q - vec3<f32>(0.0, radius * 0.85, 0.0)) - radius * 0.44;
    let shoulders = sdCapsule(q, vec3<f32>(-radius * 0.62, radius * 0.18, 0.0), vec3<f32>(radius * 0.62, radius * 0.18, 0.0), radius * 0.34);
    let torso = sdCapsule(q, vec3<f32>(0.0, radius * 0.3, 0.0), vec3<f32>(0.0, -radius * 1.1, 0.0), radius * 0.48);
    return smin(head, smin(shoulders, torso, 0.16), 0.14);
  }
  return 100.0;
}

fn evalColliderNormal(p: vec3<f32>, mode: u32, center: vec3<f32>, radius: f32) -> vec3<f32> {
  let e = 0.0025;
  let dx = evalColliderSDF(p + vec3<f32>(e, 0.0, 0.0), mode, center, radius) - evalColliderSDF(p - vec3<f32>(e, 0.0, 0.0), mode, center, radius);
  let dy = evalColliderSDF(p + vec3<f32>(0.0, e, 0.0), mode, center, radius) - evalColliderSDF(p - vec3<f32>(0.0, e, 0.0), mode, center, radius);
  let dz = evalColliderSDF(p + vec3<f32>(0.0, 0.0, e), mode, center, radius) - evalColliderSDF(p - vec3<f32>(0.0, 0.0, e), mode, center, radius);
  return normalize(vec3<f32>(dx, dy, dz) + vec3<f32>(1e-6));
}
`;
export const PICK_GRAB_WGSL = COMPUTE_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> sim: SimParams;
@group(0) @binding(1) var<storage, read> positions: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> grabWeights: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> grabAnchor: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> pickDepth: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read> clothState: array<vec4<f32>>;

@compute @workgroup_size(64)
fn pick_depth(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = sim.gridInfo.x;
  let H = sim.gridInfo.y;
  let idx = gid.x;
  if (idx >= W * H) { return; }

  // Ignore burned-away vertices
  if (clothState[idx].w >= 0.98) { return; }

  let p = positions[idx].xyz;
  let ro = sim.rayOrigin.xyz;
  let rd = sim.rayDir.xyz;
  let toP = p - ro;
  let t = dot(toP, rd);
  if (t <= 0.1) { return; }

  let closest = ro + rd * t;
  let dist = length(p - closest);
  let pickRad = max(sim.tearParams.w * 0.75, 0.18);
  if (dist < pickRad) {
    let fixedT = u32(clamp(t, 0.1, 100.0) * 10000.0);
    atomicMin(&pickDepth[0], fixedT);
  }
}

@compute @workgroup_size(64)
fn init_grab_weights(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = sim.gridInfo.x;
  let H = sim.gridInfo.y;
  let idx = gid.x;
  if (idx >= W * H) { return; }

  let rawT = atomicLoad(&pickDepth[0]);
  if (rawT >= 0xFFFFFF00u) {
    grabWeights[idx] = vec4<f32>(0.0);
    if (idx == 0u) {
      grabAnchor[0] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
    }
    return;
  }

  let bestT = f32(rawT) / 10000.0;
  let hitPos = sim.rayOrigin.xyz + sim.rayDir.xyz * bestT;
  if (idx == 0u) {
    grabAnchor[0] = vec4<f32>(hitPos, 1.0);
  }

  if (clothState[idx].w >= 0.98) {
    grabWeights[idx] = vec4<f32>(0.0);
    return;
  }

  let p = positions[idx].xyz;
  let d = length(p - hitPos);
  let radius = sim.tearParams.w;
  if (d < radius) {
    let u = 1.0 - d / radius;
    let w = u * u * (3.0 - 2.0 * u);
    grabWeights[idx] = vec4<f32>(w, p - hitPos);
  } else {
    grabWeights[idx] = vec4<f32>(0.0);
  }
}
`;
export const PREDICT_WGSL = COMPUTE_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> sim: SimParams;
@group(0) @binding(1) var<storage, read_write> positions: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> prevPositions: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> velocities: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> normals: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> clothState: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read> grabWeights: array<vec4<f32>>;
@group(0) @binding(7) var<storage, read> grabAnchor: array<vec4<f32>>;

@compute @workgroup_size(64)
fn predict(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = sim.gridInfo.x;
  let H = sim.gridInfo.y;
  let idx = gid.x;
  if (idx >= W * H) { return; }

  let posData = positions[idx];
  var p = posData.xyz;
  let prevData = prevPositions[idx];
  let baseInvMass = prevData.w;
  var velData = velocities[idx];
  var v = velData.xyz;
  var pinState = velData.w;

  var state = clothState[idx];
  let wetness = state.z;
  let charVal = state.w;

  // Compute effective inverse mass modulated by wetness & material massScale
  var invMass = 0.0;
  if (pinState < 0.5 && charVal < 0.98) {
    let wetMassMul = 1.0 + wetness * 1.45;
    invMass = baseInvMass / (max(sim.physicsB.z, 0.25) * wetMassMul);
  }

  // Save pre-substep position
  prevPositions[idx] = vec4<f32>(p, baseInvMass);

  // Tool interaction: Shift-click pin toggle in Grab mode
  let tool = sim.gridInfo.w;
  let toolActive = sim.rayOrigin.w > 0.5;
  let gw = grabWeights[idx];
  if (tool == 0u && toolActive && sim.rayDir.w > 0.5 && gw.x > 0.55) {
    pinState = 1.0;
    invMass = 0.0;
    v = vec3<f32>(0.0);
  }

  if (invMass <= 0.0) {
    positions[idx] = vec4<f32>(p, 0.0);
    velocities[idx] = vec4<f32>(0.0, 0.0, 0.0, pinState);
    return;
  }

  let dt = sim.restInfo.w;
  let time = sim.physicsB.x;

  // Gravity
  var force = vec3<f32>(0.0, -sim.physicsA.x, 0.0);

  // Ambient studio wind with organic 3D turbulence
  if (sim.camForward.w < 0.5 && sim.physicsA.z > 0.001) {
    let ang = sim.physicsA.w;
    let baseDir = vec3<f32>(sin(ang), 0.08 * sin(time * 1.3 + p.x), cos(ang));
    let n1 = valueNoise3(p * 1.85 + vec3<f32>(time * 1.4, -time * 0.6, time * 1.1));
    let n2 = valueNoise3(p * 3.7 - vec3<f32>(time * 2.1, time * 0.9, -time * 1.6));
    let gust = 0.55 + 0.85 * n1 + 0.35 * (n2 - 0.5);
    let windVel = baseDir * sim.physicsA.z * gust + vec3<f32>(n2 - 0.5, (n1 - 0.5) * 0.6, (n2 - 0.5)) * sim.physicsA.z * 0.65;
    let relWind = windVel - v;
    let n = normals[idx].xyz;
    let facing = abs(dot(n, normalize(relWind + vec3<f32>(1e-5))));
    // Aerodynamic lift & drag
    let aero = relWind * (0.28 + 0.72 * facing) * sim.physicsB.y;
    force += aero * 2.8;
  }

  // Interactive Vortex Wind tool (tool == 2)
  if (tool == 2u && toolActive) {
    let ro = sim.rayOrigin.xyz;
    let rd = sim.rayDir.xyz;
    let toP = p - ro;
    let t = max(dot(toP, rd), 0.1);
    let closest = ro + rd * t;
    let diff = p - closest;
    let d = length(diff);
    let rad = sim.tearParams.w * 2.1;
    if (d < rad) {
      let falloff = (1.0 - d / rad);
      let swirl = cross(rd, diff / max(d, 0.02));
      force += (rd * 26.0 + swirl * 18.0 + sim.dragDelta.xyz * 8.0) * falloff * falloff;
    }
  }

  // Interactive Water Spray tool (tool == 3)
  if (tool == 3u && toolActive) {
    let ro = sim.rayOrigin.xyz;
    let rd = sim.rayDir.xyz;
    let toP = p - ro;
    let t = max(dot(toP, rd), 0.1);
    let closest = ro + rd * t;
    let d = length(p - closest);
    let rad = sim.tearParams.w * 1.3;
    if (d < rad) {
      let falloff = 1.0 - d / rad;
      state.z = min(1.0, state.z + dt * 3.8 * falloff);
      // Slight gentle mist push
      force += rd * 4.5 * falloff;
    }
  }

  // Interactive Thermal Burn tool (tool == 4)
  if (tool == 4u && toolActive) {
    let ro = sim.rayOrigin.xyz;
    let rd = sim.rayDir.xyz;
    let toP = p - ro;
    let t = max(dot(toP, rd), 0.1);
    let closest = ro + rd * t;
    let d = length(p - closest);
    let rad = sim.tearParams.w * 0.95;
    if (d < rad) {
      let falloff = 1.0 - d / rad;
      state.w = min(1.0, state.w + dt * 3.4 * falloff * falloff);
      // Upward thermal updraft
      force += vec3<f32>(0.0, 6.0 * falloff, 0.0);
    }
  }

  // Integrate velocity with wetness-modulated damping
  let damp = pow(sim.physicsA.y - state.z * 0.012, dt * 60.0);
  v = v * damp + force * dt;
  // Clamp extreme velocities for rock-solid numerical stability
  let speed = length(v);
  if (speed > 22.0) {
    v = v * (22.0 / speed);
  }

  p += v * dt;

  // Interactive Grab & Tear tool (tool == 0)
  if (tool == 0u && toolActive && sim.rayDir.w < 0.5 && grabAnchor[0].w > 0.5 && gw.x > 0.001) {
    let anchor = grabAnchor[0].xyz;
    let planeN = sim.camForward.xyz;
    let denom = dot(sim.rayDir.xyz, planeN);
    if (abs(denom) > 1e-4) {
      let tPlane = dot(anchor - sim.rayOrigin.xyz, planeN) / denom;
      let targetCenter = sim.rayOrigin.xyz + sim.rayDir.xyz * clamp(tPlane, 0.4, 20.0);
      let pTarget = targetCenter + gw.yzw;
      // Strong elastic pinch pull so dragging firmly stretches and can tear the fabric
      let pullAlpha = clamp(gw.x * 0.85, 0.0, 0.94);
      p = mix(p, pTarget, pullAlpha);
    }
  }

  // Analytical SDF Collider collision
  let colMode = sim.gridInfo.z;
  if (colMode > 0u) {
    let colMargin = 0.018;
    let sdf = evalColliderSDF(p, colMode, sim.colliderPos.xyz, sim.colliderPos.w) - colMargin;
    if (sdf < 0.0) {
      let nCol = evalColliderNormal(p, colMode, sim.colliderPos.xyz, sim.colliderPos.w);
      p -= nCol * sdf;
      // Friction & wet cling along collider surface
      let prevP = prevPositions[idx].xyz;
      let delta = p - prevP;
      let tangent = delta - nCol * dot(delta, nCol);
      let friction = clamp(0.18 + state.z * 0.55, 0.0, 0.85);
      p -= tangent * friction;
    }
  }

  // Studio floor collision plane
  let floorY = -1.62;
  if (p.y < floorY) {
    p.y = floorY;
    let prevP = prevPositions[idx].xyz;
    p.x = mix(p.x, prevP.x, 0.25);
    p.z = mix(p.z, prevP.z, 0.25);
  }

  positions[idx] = vec4<f32>(p, invMass);
  velocities[idx] = vec4<f32>(v, pinState);
  clothState[idx] = state;
}
`;
export const SOLVE_CONSTRAINTS_WGSL = COMPUTE_COMMON_WGSL + /* wgsl */ `
struct PassInfo {
  passType: u32, // 0: H-struct, 1: V-struct, 2: D1 (\), 3: D2 (/), 4: H-bend, 5: V-bend
  color: u32,    // 0 or 1
  pad0: u32,
  pad1: u32,
};

@group(0) @binding(0) var<uniform> sim: SimParams;
@group(0) @binding(1) var<storage, read_write> positions: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> edgeIntact: array<u32>;
@group(0) @binding(3) var<storage, read> clothState: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> telemetry: array<atomic<u32>>;

@group(1) @binding(0) var<uniform> passInfo: PassInfo;

fn solvePair(idxA: u32, idxB: u32, restLen: f32, compliance: f32, tearStrain: f32, edgeIndex: i32, canTear: bool) {
  let posA = positions[idxA];
  let posB = positions[idxB];
  let wA = posA.w;
  let wB = posB.w;
  let wSum = wA + wB;
  if (wSum <= 0.0) { return; }

  let diff = posA.xyz - posB.xyz;
  let dist = length(diff);
  if (dist < 1e-6) { return; }

  let strain = (dist - restLen) / restLen;

  // Real physical tearing: brief settle grace period + reinforced hem at pinned seam prevents gravity micro-rips
  if (canTear && edgeIndex >= 0 && sim.physicsB.x > 0.35) {
    let charMax = max(clothState[idxA].w, clothState[idxB].w);
    let wetAvg = 0.5 * (clothState[idxA].z + clothState[idxB].z);
    let pinHemBoost = select(1.0, 2.4, wA <= 0.0 || wB <= 0.0);
    let effectiveTear = tearStrain * pinHemBoost * max(0.18, 1.0 - charMax * 0.78) * (1.0 - wetAvg * 0.08);
    if (strain > effectiveTear || charMax >= 0.98) {
      if (edgeIntact[u32(edgeIndex)] == 1u) {
        edgeIntact[u32(edgeIndex)] = 0u;
        atomicAdd(&telemetry[1], 1u);
      }
      return;
    }
  }

  let dt = sim.restInfo.w;
  let alphaTilde = compliance / (dt * dt);
  let C = dist - restLen;
  let dLambda = -C / (wSum + alphaTilde);
  let corr = (diff / dist) * dLambda;

  if (wA > 0.0) {
    positions[idxA] = vec4<f32>(posA.xyz + corr * wA, wA);
  }
  if (wB > 0.0) {
    positions[idxB] = vec4<f32>(posB.xyz - corr * wB, wB);
  }
}

@compute @workgroup_size(8, 8)
fn solve_constraints(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = sim.gridInfo.x;
  let H = sim.gridInfo.y;
  let pt = passInfo.passType;
  let col = passInfo.color;

  if (pt == 0u) {
    // Horizontal structural: (x, y) - (x+1, y)
    let x = gid.x * 2u + col;
    let y = gid.y;
    if (x + 1u >= W || y >= H) { return; }
    let eIdx = hEdgeIdx(x, y, W);
    if (edgeIntact[eIdx] == 0u) { return; }
    solvePair(vIdx(x, y, W), vIdx(x + 1u, y, W), sim.restInfo.x, sim.compliance.x, sim.tearParams.x, i32(eIdx), true);
  } else if (pt == 1u) {
    // Vertical structural: (x, y) - (x, y+1)
    let x = gid.x;
    let y = gid.y * 2u + col;
    if (x >= W || y + 1u >= H) { return; }
    let eIdx = vEdgeIdx(x, y, W, H);
    if (edgeIntact[eIdx] == 0u) { return; }
    solvePair(vIdx(x, y, W), vIdx(x, y + 1u, W), sim.restInfo.y, sim.compliance.y, sim.tearParams.y, i32(eIdx), true);
  } else if (pt == 2u) {
    // Diagonal \ shear: (x, y) - (x+1, y+1)
    let x = gid.x;
    let y = gid.y * 2u + col;
    if (x + 1u >= W || y + 1u >= H) { return; }
    let eIdx = d1EdgeIdx(x, y, W, H);
    if (edgeIntact[eIdx] == 0u) { return; }
    // Topological consistency: if adjacent structural edges tore, sever diagonal too
    let hTop = edgeIntact[hEdgeIdx(x, y, W)];
    let hBot = edgeIntact[hEdgeIdx(x, y + 1u, W)];
    let vLeft = edgeIntact[vEdgeIdx(x, y, W, H)];
    let vRight = edgeIntact[vEdgeIdx(x + 1u, y, W, H)];
    if ((hTop == 0u && vLeft == 0u) || (hBot == 0u && vRight == 0u) || (hTop == 0u && hBot == 0u) || (vLeft == 0u && vRight == 0u)) {
      edgeIntact[eIdx] = 0u;
      return;
    }
    solvePair(vIdx(x, y, W), vIdx(x + 1u, y + 1u, W), sim.restInfo.z, sim.compliance.z, sim.tearParams.z, i32(eIdx), true);
  } else if (pt == 3u) {
    // Diagonal / shear: (x+1, y) - (x, y+1)
    let x = gid.x;
    let y = gid.y * 2u + col;
    if (x + 1u >= W || y + 1u >= H) { return; }
    let eIdx = d2EdgeIdx(x, y, W, H);
    if (edgeIntact[eIdx] == 0u) { return; }
    let hTop = edgeIntact[hEdgeIdx(x, y, W)];
    let hBot = edgeIntact[hEdgeIdx(x, y + 1u, W)];
    let vLeft = edgeIntact[vEdgeIdx(x, y, W, H)];
    let vRight = edgeIntact[vEdgeIdx(x + 1u, y, W, H)];
    if ((hTop == 0u && vRight == 0u) || (hBot == 0u && vLeft == 0u) || (hTop == 0u && hBot == 0u) || (vLeft == 0u && vRight == 0u)) {
      edgeIntact[eIdx] = 0u;
      return;
    }
    solvePair(vIdx(x + 1u, y, W), vIdx(x, y + 1u, W), sim.restInfo.z, sim.compliance.z, sim.tearParams.z, i32(eIdx), true);
  } else if (pt == 4u) {
    // Horizontal bending: (x, y) - (x+2, y)
    let pair = gid.x;
    let y = gid.y;
    let x = (pair / 2u) * 4u + col * 2u + (pair % 2u);
    if (x + 2u >= W || y >= H) { return; }
    if (edgeIntact[hEdgeIdx(x, y, W)] == 0u || edgeIntact[hEdgeIdx(x + 1u, y, W)] == 0u) { return; }
    solvePair(vIdx(x, y, W), vIdx(x + 2u, y, W), sim.restInfo.x * 2.0, sim.compliance.w, 100.0, -1, false);
  } else if (pt == 5u) {
    // Vertical bending: (x, y) - (x, y+2)
    let x = gid.x;
    let pair = gid.y;
    let y = (pair / 2u) * 4u + col * 2u + (pair % 2u);
    if (x >= W || y + 2u >= H) { return; }
    if (edgeIntact[vEdgeIdx(x, y, W, H)] == 0u || edgeIntact[vEdgeIdx(x, y + 1u, W, H)] == 0u) { return; }
    solvePair(vIdx(x, y, W), vIdx(x, y + 2u, W), sim.restInfo.y * 2.0, sim.compliance.w, 100.0, -1, false);
  }
}
`;
export const UPDATE_VEL_AND_POST_WGSL = COMPUTE_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> sim: SimParams;
@group(0) @binding(1) var<storage, read_write> positions: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> prevPositions: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> velocities: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> normals: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> clothState: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read_write> edgeIntact: array<u32>;
@group(0) @binding(7) var<storage, read_write> telemetry: array<atomic<u32>>;

@compute @workgroup_size(64)
fn update_velocity(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = sim.gridInfo.x;
  let H = sim.gridInfo.y;
  let idx = gid.x;
  if (idx >= W * H) { return; }

  let pos = positions[idx];
  if (pos.w <= 0.0) {
    velocities[idx] = vec4<f32>(0.0, 0.0, 0.0, velocities[idx].w);
    return;
  }

  let prev = prevPositions[idx].xyz;
  let dt = sim.restInfo.w;
  var v = (pos.xyz - prev) / dt;
  let speed = length(v);
  if (speed > 24.0) {
    v = v * (24.0 / speed);
  }
  velocities[idx] = vec4<f32>(v, velocities[idx].w);
}

fn segIntersect2D(a1: vec2<f32>, a2: vec2<f32>, b1: vec2<f32>, b2: vec2<f32>) -> bool {
  let r = a2 - a1;
  let s = b2 - b1;
  let denom = r.x * s.y - r.y * s.x;
  if (abs(denom) < 1e-6) { return false; }
  let qp = b1 - a1;
  let t = (qp.x * s.y - qp.y * s.x) / denom;
  let u = (qp.x * r.y - qp.y * r.x) / denom;
  return (t >= -0.05 && t <= 1.05 && u >= -0.05 && u <= 1.05);
}

fn distPointToSeg2D(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 {
  let ab = b - a;
  let len2 = dot(ab, ab);
  if (len2 < 1e-8) { return length(p - a); }
  let t = clamp(dot(p - a, ab) / len2, 0.0, 1.0);
  return length(p - (a + ab * t));
}

fn bladeHitsEdge(a1: vec2<f32>, a2: vec2<f32>, b1: vec2<f32>, b2: vec2<f32>) -> bool {
  if (segIntersect2D(a1, a2, b1, b2)) { return true; }
  let mid = 0.5 * (a1 + a2);
  return distPointToSeg2D(mid, b1, b2) < 0.016;
}

fn projectNDC(p: vec3<f32>) -> vec3<f32> {
  let clip = sim.viewProj * vec4<f32>(p, 1.0);
  if (clip.w <= 0.05) { return vec3<f32>(99.0, 99.0, -1.0); }
  return vec3<f32>(clip.xy / clip.w, 1.0);
}

@compute @workgroup_size(8, 8)
fn apply_blade_cut(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (sim.gridInfo.w != 1u || sim.rayOrigin.w < 0.5) { return; }
  let b1 = sim.cutSegment.xy;
  let b2 = sim.cutSegment.zw;
  if (length(b2 - b1) < 0.0002) { return; }

  let W = sim.gridInfo.x;
  let H = sim.gridInfo.y;
  let x = gid.x;
  let y = gid.y;
  if (x >= W || y >= H) { return; }

  let p0 = positions[vIdx(x, y, W)].xyz;
  let ndc0 = projectNDC(p0);
  if (ndc0.z < 0.0) { return; }

  // Horizontal edge (x, y) - (x+1, y)
  if (x + 1u < W) {
    let eH = hEdgeIdx(x, y, W);
    if (edgeIntact[eH] == 1u) {
      let ndc1 = projectNDC(positions[vIdx(x + 1u, y, W)].xyz);
      if (ndc1.z > 0.0 && bladeHitsEdge(ndc0.xy, ndc1.xy, b1, b2)) {
        edgeIntact[eH] = 0u;
        atomicAdd(&telemetry[1], 1u);
      }
    }
  }

  // Vertical edge (x, y) - (x, y+1)
  if (y + 1u < H) {
    let eV = vEdgeIdx(x, y, W, H);
    if (edgeIntact[eV] == 1u) {
      let ndc2 = projectNDC(positions[vIdx(x, y + 1u, W)].xyz);
      if (ndc2.z > 0.0 && bladeHitsEdge(ndc0.xy, ndc2.xy, b1, b2)) {
        edgeIntact[eV] = 0u;
        atomicAdd(&telemetry[1], 1u);
      }
    }
  }

  // Shear diagonals inside quad (x, y)
  if (x + 1u < W && y + 1u < H) {
    let eD1 = d1EdgeIdx(x, y, W, H);
    if (edgeIntact[eD1] == 1u) {
      let ndc3 = projectNDC(positions[vIdx(x + 1u, y + 1u, W)].xyz);
      if (ndc3.z > 0.0 && bladeHitsEdge(ndc0.xy, ndc3.xy, b1, b2)) {
        edgeIntact[eD1] = 0u;
      }
    }
    let eD2 = d2EdgeIdx(x, y, W, H);
    if (edgeIntact[eD2] == 1u) {
      let ndcR = projectNDC(positions[vIdx(x + 1u, y, W)].xyz);
      let ndcB = projectNDC(positions[vIdx(x, y + 1u, W)].xyz);
      if (ndcR.z > 0.0 && ndcB.z > 0.0 && bladeHitsEdge(ndcR.xy, ndcB.xy, b1, b2)) {
        edgeIntact[eD2] = 0u;
      }
    }
  }
}

@compute @workgroup_size(8, 8)
fn finalize_frame(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = sim.gridInfo.x;
  let H = sim.gridInfo.y;
  let x = gid.x;
  let y = gid.y;
  if (x >= W || y >= H) { return; }

  let idx = vIdx(x, y, W);
  let p = positions[idx].xyz;
  var state = clothState[idx];

  // Check intact structural neighbors for crisp tear-aware normals, strain, fray, wetness & burn spread!
  let hasL = (x > 0u) && (edgeIntact[hEdgeIdx(x - 1u, y, W)] == 1u);
  let hasR = (x + 1u < W) && (edgeIntact[hEdgeIdx(x, y, W)] == 1u);
  let hasU = (y > 0u) && (edgeIntact[vEdgeIdx(x, y - 1u, W, H)] == 1u);
  let hasD = (y + 1u < H) && (edgeIntact[vEdgeIdx(x, y, W, H)] == 1u);

  var tangentX = vec3<f32>(1.0, 0.0, 0.0);
  var tangentY = vec3<f32>(0.0, -1.0, 0.0);
  var strainX = 0.0;
  var strainY = 0.0;
  var brokenCount = 0u;

  var pL = p;
  var pR = p;
  var pU = p;
  var pD = p;

  if (hasL) {
    pL = positions[vIdx(x - 1u, y, W)].xyz;
    strainX = max(strainX, (length(p - pL) - sim.restInfo.x) / sim.restInfo.x);
  } else if (x > 0u) {
    brokenCount += 1u;
  }

  if (hasR) {
    pR = positions[vIdx(x + 1u, y, W)].xyz;
    strainX = max(strainX, (length(pR - p) - sim.restInfo.x) / sim.restInfo.x);
  } else if (x + 1u < W) {
    brokenCount += 1u;
  }

  if (hasU) {
    pU = positions[vIdx(x, y - 1u, W)].xyz;
    strainY = max(strainY, (length(p - pU) - sim.restInfo.y) / sim.restInfo.y);
  } else if (y > 0u) {
    brokenCount += 1u;
  }

  if (hasD) {
    pD = positions[vIdx(x, y + 1u, W)].xyz;
    strainY = max(strainY, (length(pD - p) - sim.restInfo.y) / sim.restInfo.y);
  } else if (y + 1u < H) {
    brokenCount += 1u;
  }

  if (hasL && hasR) {
    tangentX = pR - pL;
  } else if (hasR) {
    tangentX = pR - p;
  } else if (hasL) {
    tangentX = p - pL;
  }

  if (hasU && hasD) {
    tangentY = pD - pU;
  } else if (hasD) {
    tangentY = pD - p;
  } else if (hasU) {
    tangentY = p - pU;
  }

  var n = cross(tangentY, tangentX);
  let nLen = length(n);
  if (nLen > 1e-6) {
    n = n / nLen;
  } else {
    n = vec3<f32>(0.0, 0.0, 1.0);
  }

  // Smooth fray factor (1.0 right on a torn edge!)
  let fray = clamp(f32(brokenCount) * 0.55, 0.0, 1.0);
  normals[idx] = vec4<f32>(n, fray);

  // Subtle wetness wicking & drying + thermal ember spread
  let dt = sim.physicsB.w;
  var wetSum = state.z;
  var wetW = 1.0;
  var neighborHeat = 0.0;

  if (hasL) {
    let sL = clothState[vIdx(x - 1u, y, W)];
    wetSum += sL.z * 0.14; wetW += 0.14;
    if (sL.w > 0.12 && sL.w < 0.96) { neighborHeat += sL.w * 0.45; }
  }
  if (hasR) {
    let sR = clothState[vIdx(x + 1u, y, W)];
    wetSum += sR.z * 0.14; wetW += 0.14;
    if (sR.w > 0.12 && sR.w < 0.96) { neighborHeat += sR.w * 0.45; }
  }
  if (hasU) {
    let sU = clothState[vIdx(x, y - 1u, W)];
    wetSum += sU.z * 0.14; wetW += 0.14;
    if (sU.w > 0.12 && sU.w < 0.96) { neighborHeat += sU.w * 0.28; }
  }
  if (hasD) {
    let sD = clothState[vIdx(x, y + 1u, W)];
    wetSum += sD.z * 0.14; wetW += 0.14;
    // Heat rises! Stronger upward propagation from burning vertex below
    if (sD.w > 0.12 && sD.w < 0.96) { neighborHeat += sD.w * 0.72; }
  }

  var nextWet = clamp(wetSum / wetW - dt * 0.008, 0.0, 1.0);
  var nextChar = state.w;

  // Wetness extinguishes embers; otherwise fire propagates organically
  let jitter = 0.7 + 0.6 * hash31(vec3<f32>(f32(x), f32(y), floor(sim.physicsB.x * 4.0)));
  if (nextChar > 0.04 && nextChar < 0.99) {
    let burnRate = max(0.0, 0.42 - nextWet * 0.55) * jitter;
    nextChar = min(1.0, nextChar + dt * burnRate);
    nextWet = max(0.0, nextWet - dt * 0.35);
    atomicAdd(&telemetry[3], 1u);
  } else if (nextChar <= 0.04 && neighborHeat > 0.22 && nextWet < 0.35) {
    nextChar = min(1.0, nextChar + dt * neighborHeat * 0.55 * jitter);
  }

  // Once completely charred, sever incident structural edges so burned hole opens!
  if (nextChar >= 0.98) {
    if (hasL) { edgeIntact[hEdgeIdx(x - 1u, y, W)] = 0u; }
    if (hasR) { edgeIntact[hEdgeIdx(x, y, W)] = 0u; }
    if (hasU) { edgeIntact[vEdgeIdx(x, y - 1u, W, H)] = 0u; }
    if (hasD) { edgeIntact[vEdgeIdx(x, y, W, H)] = 0u; }
  }

  // Smooth strain telemetry
  let normStrainX = clamp(strainX / max(sim.tearParams.x, 0.05), 0.0, 1.5);
  let normStrainY = clamp(strainY / max(sim.tearParams.y, 0.05), 0.0, 1.5);
  let smoothSX = mix(state.x, normStrainX, 0.45);
  let smoothSY = mix(state.y, normStrainY, 0.45);
  clothState[idx] = vec4<f32>(smoothSX, smoothSY, nextWet, nextChar);

  // Telemetry: total torn structural edges (count outgoing R & D to avoid double counting)
  var localTorn = 0u;
  if (x + 1u < W && edgeIntact[hEdgeIdx(x, y, W)] == 0u) { localTorn += 1u; }
  if (y + 1u < H && edgeIntact[vEdgeIdx(x, y, W, H)] == 0u) { localTorn += 1u; }
  if (localTorn > 0u) {
    atomicAdd(&telemetry[0], localTorn);
  }

  let peakS = max(smoothSX, smoothSY);
  if (peakS > 0.02) {
    atomicMax(&telemetry[2], u32(clamp(peakS, 0.0, 2.0) * 1000.0));
  }
}
`;
//# sourceMappingURL=compute.js.map