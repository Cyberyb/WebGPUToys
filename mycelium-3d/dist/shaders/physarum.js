export const MYCELIUM_COMMON_WGSL = /* wgsl */ `
const VOXEL_RES: u32 = 128u;
const VOXEL_RES_F: f32 = 128.0;
const TWO_PI: f32 = 6.28318530718;

struct Agent {
  posSpecies: vec4<f32>, // xyz in [0, 128], w: species (0, 1, 2)
  dirState: vec4<f32>,   // xyz unit heading, w: phase
};

struct SimParams {
  counts: vec4<u32>,      // x: agentCount, y: habitatMode (0=sphere,1=torus,2=cortex,3=cube), z: frameIdx, w: toolMode (0=orbit,1=nutrient,2=repel,3=burst)
  physA: vec4<f32>,       // x: sensorAngleRad, y: sensorDist, z: turnSpeed, w: moveSpeed
  physB: vec4<f32>,       // x: decayRate, y: diffuseRate, z: speciesInteraction, w: dt
  interactPos: vec4<f32>, // xyz in [-1, 1] normalized box space, w: active (0/1)
  beacon0: vec4<f32>,     // xyz in [-1, 1], w: strength (persistent nutrient beacon!)
  beacon1: vec4<f32>,     // xyz in [-1, 1], w: strength
};

fn pcgHash(v: u32) -> u32 {
  var state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn rand01(seed: ptr<function, u32>) -> f32 {
  *seed = pcgHash(*seed);
  return f32(*seed) * (1.0 / 4294967296.0);
}

fn randUnitVec3(seed: ptr<function, u32>) -> vec3<f32> {
  let z = rand01(seed) * 2.0 - 1.0;
  let a = rand01(seed) * TWO_PI;
  let r = sqrt(max(0.0, 1.0 - z * z));
  return vec3<f32>(r * cos(a), r * sin(a), z);
}

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Analytical 3D containment habitat SDF in normalized [-1, 1]^3 space (< 0 is inside vessel!)
fn habitatSDF(p: vec3<f32>, mode: u32) -> f32 {
  if (mode == 0u) {
    // Biosphere glass orb
    return length(p) - 0.86;
  } else if (mode == 1u) {
    // Sculptural Neural Torus
    let q = vec2<f32>(length(p.xz) - 0.56, p.y);
    return length(q) - 0.30;
  } else if (mode == 2u) {
    // Dual Cortex Lobes bridged by corpus callosum!
    let leftLobe = length((p - vec3<f32>(-0.34, 0.0, 0.0)) * vec3<f32>(1.15, 0.92, 0.88)) - 0.52;
    let rightLobe = length((p - vec3<f32>( 0.34, 0.0, 0.0)) * vec3<f32>(1.15, 0.92, 0.88)) - 0.52;
    let bridge = length(p * vec3<f32>(0.75, 2.2, 1.8)) - 0.34;
    return smin(smin(leftLobe, rightLobe, 0.16), bridge, 0.18);
  } else {
    // Rounded Specimen Glass Cube
    let d = abs(p) - vec3<f32>(0.80);
    return length(max(d, vec3<f32>(0.0))) + min(max(d.x, max(d.y, d.z)), 0.0) - 0.06;
  }
}

fn habitatNormal(p: vec3<f32>, mode: u32) -> vec3<f32> {
  let e = 0.008;
  let dx = habitatSDF(p + vec3<f32>(e, 0.0, 0.0), mode) - habitatSDF(p - vec3<f32>(e, 0.0, 0.0), mode);
  let dy = habitatSDF(p + vec3<f32>(0.0, e, 0.0), mode) - habitatSDF(p - vec3<f32>(0.0, e, 0.0), mode);
  let dz = habitatSDF(p + vec3<f32>(0.0, 0.0, e), mode) - habitatSDF(p - vec3<f32>(0.0, 0.0, e), mode);
  return normalize(vec3<f32>(dx, dy, dz) + vec3<f32>(1e-6));
}
`;
export const INIT_AGENTS_WGSL = MYCELIUM_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> sim: SimParams;
@group(0) @binding(1) var<storage, read_write> agents: array<Agent>;

@compute @workgroup_size(128)
fn init_agents(@builtin(global_invocation_id) gid: vec3<u32>) {
  let id = gid.x;
  if (id >= 1048576u) { return; }

  var seed = pcgHash(id * 2654435761u ^ (sim.counts.z * 747796405u + 918273u));
  let mode = sim.counts.y;
  let species = f32(id % 3u);

  // Sample a point inside the chosen 3D habitat!
  var p = vec3<f32>(0.0);
  if (mode == 0u) {
    // Concentric organic shells + core seed inside sphere for rapid rich neural emergence
    let dir = randUnitVec3(&seed);
    let r = select(pow(rand01(&seed), 0.38) * 0.80, 0.45 + rand01(&seed) * 0.34, rand01(&seed) < 0.55);
    p = dir * r;
  } else if (mode == 1u) {
    // Directly parameterize inside torus
    let u = rand01(&seed) * TWO_PI;
    let v = rand01(&seed) * TWO_PI;
    let rad = sqrt(rand01(&seed)) * 0.25;
    let R = 0.56 + rad * cos(v);
    p = vec3<f32>(R * cos(u), rad * sin(v), R * sin(u));
  } else if (mode == 2u) {
    // Dual Cortex lobes
    let side = select(-1.0, 1.0, (id % 2u) == 0u);
    let dir = randUnitVec3(&seed);
    let r = pow(rand01(&seed), 0.4) * 0.44;
    p = vec3<f32>(side * 0.34, 0.0, 0.0) + dir * r * vec3<f32>(0.85, 1.05, 1.08);
  } else {
    // Cube aquarium
    p = vec3<f32>(rand01(&seed) * 2.0 - 1.0, rand01(&seed) * 2.0 - 1.0, rand01(&seed) * 2.0 - 1.0) * 0.78;
  }

  let voxPos = (p * 0.5 + 0.5) * VOXEL_RES_F;
  // Aim inward or tangentially at start for immediate swirling neural tendrils
  var heading = randUnitVec3(&seed);
  if (length(p) > 0.05) {
    heading = normalize(mix(heading, normalize(-p), 0.35));
  }

  agents[id] = Agent(
    vec4<f32>(voxPos, species),
    vec4<f32>(heading, rand01(&seed) * TWO_PI)
  );
}
`;
export const STEP_AGENTS_WGSL = MYCELIUM_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> sim: SimParams;
@group(0) @binding(1) var<storage, read_write> agents: array<Agent>;
@group(0) @binding(2) var trailTex: texture_3d<f32>;
@group(0) @binding(3) var linSampler: sampler;
@group(0) @binding(4) var<storage, read_write> depositBuf: array<atomic<u32>>;

fn senseValue(voxPos: vec3<f32>, speciesMask: vec3<f32>) -> f32 {
  let uvw = clamp(voxPos / VOXEL_RES_F, vec3<f32>(0.004), vec3<f32>(0.996));
  let val = textureSampleLevel(trailTex, linSampler, uvw, 0.0).rgb;
  return dot(val, speciesMask);
}

@compute @workgroup_size(128)
fn step_agents(@builtin(global_invocation_id) gid: vec3<u32>) {
  let id = gid.x;
  if (id >= sim.counts.x) { return; }

  var ag = agents[id];
  var pos = ag.posSpecies.xyz;
  let species = u32(ag.posSpecies.w + 0.5);
  var dir = normalize(ag.dirState.xyz + vec3<f32>(1e-6));

  var seed = pcgHash(id ^ (sim.counts.z * 1664525u + 1013904223u));

  // Species affinity mask: attracted to own species, competitive/symbiotic with others!
  let inter = sim.physB.z;
  var mask = vec3<f32>(inter, inter, inter);
  if (species == 0u) { mask.x = 1.0; }
  else if (species == 1u) { mask.y = 1.0; }
  else { mask.z = 1.0; }

  // Build isotropic randomly rolled orthonormal frame around 3D heading
  let up = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(dir.y) < 0.92);
  let t0 = normalize(cross(up, dir));
  let b0 = cross(dir, t0);
  let roll = rand01(&seed) * TWO_PI;
  let cr = cos(roll);
  let sr = sin(roll);
  let T = t0 * cr + b0 * sr;
  let B = -t0 * sr + b0 * cr;

  // 5-probe 3D Physarum cone sensing
  let sa = sim.physA.x;
  let sd = sim.physA.y;
  let ca = cos(sa);
  let sna = sin(sa);

  let dF = dir;
  let d1 = normalize(dir * ca + T * sna);
  let d2 = normalize(dir * ca - T * sna);
  let d3 = normalize(dir * ca + B * sna);
  let d4 = normalize(dir * ca - B * sna);

  let wF = senseValue(pos + dF * sd, mask);
  let w1 = senseValue(pos + d1 * sd, mask);
  let w2 = senseValue(pos + d2 * sd, mask);
  let w3 = senseValue(pos + d3 * sd, mask);
  let w4 = senseValue(pos + d4 * sd, mask);

  // Pick winning steering direction
  var bestW = wF;
  var steerDir = dF;
  if (w1 > bestW) { bestW = w1; steerDir = d1; }
  if (w2 > bestW) { bestW = w2; steerDir = d2; }
  if (w3 > bestW) { bestW = w3; steerDir = d3; }
  if (w4 > bestW) { bestW = w4; steerDir = d4; }

  let dt = sim.physB.w;
  let turnAmt = clamp(sim.physA.z * dt, 0.0, 0.85);

  if (bestW <= wF + 0.0005 && wF < 0.02) {
    // Explore gently in low-pheromone space
    steerDir = normalize(dir + (T * (rand01(&seed) - 0.5) + B * (rand01(&seed) - 0.5)) * 0.65);
  }
  dir = normalize(mix(dir, steerDir, turnAmt));

  // Interactive 3D user tools (Nutrient Attractor / Repellent Scalpel / Spore Burst!)
  let normPos = (pos / VOXEL_RES_F) * 2.0 - 1.0;
  let tool = sim.counts.w;
  if (sim.interactPos.w > 0.5) {
    let toTool = sim.interactPos.xyz - normPos;
    let dTool = length(toTool);
    if (tool == 1u && dTool < 0.85 && dTool > 0.02) {
      // Nutrient attractor pulls agents to build glowing highways!
      let pull = (1.0 - dTool / 0.85) * 0.35;
      dir = normalize(mix(dir, toTool / dTool, pull));
    } else if (tool == 2u && dTool < 0.38) {
      // Repellent / Scalpel blasts agents outward!
      let away = select(randUnitVec3(&seed), -toTool / max(dTool, 0.001), dTool > 0.01);
      dir = normalize(mix(dir, away, 0.72));
      pos += away * 2.6;
    } else if (tool == 3u && (id % 32u == sim.counts.z % 32u)) {
      // Spore burst teleports a rotating slice of spores to cursor for instant explosive blooming!
      let jitter = randUnitVec3(&seed) * 0.08;
      pos = ((sim.interactPos.xyz + jitter) * 0.5 + 0.5) * VOXEL_RES_F;
      dir = randUnitVec3(&seed);
    }
  }

  // Persistent nutrient beacons gently attract nearby agents
  if (sim.beacon0.w > 0.05) {
    let toB = sim.beacon0.xyz - normPos;
    let dB = length(toB);
    if (dB < 0.65 && dB > 0.03) {
      dir = normalize(mix(dir, toB / dB, (1.0 - dB / 0.65) * 0.14));
    }
  }
  if (sim.beacon1.w > 0.05) {
    let toB = sim.beacon1.xyz - normPos;
    let dB = length(toB);
    if (dB < 0.65 && dB > 0.03) {
      dir = normalize(mix(dir, toB / dB, (1.0 - dB / 0.65) * 0.14));
    }
  }

  // Advance agent in 3D voxel space
  pos += dir * (sim.physA.w * dt);

  // Smooth analytical 3D habitat vessel containment!
  let mode = sim.counts.y;
  let nextNorm = (pos / VOXEL_RES_F) * 2.0 - 1.0;
  let sdf = habitatSDF(nextNorm, mode);
  if (sdf > -0.015) {
    let n = habitatNormal(nextNorm, mode);
    let corrected = nextNorm - n * (sdf + 0.022);
    pos = (corrected * 0.5 + 0.5) * VOXEL_RES_F;
    // Reflect + slightly randomize heading inward so filaments glide gracefully along the glass shell
    let refl = reflect(dir, n);
    dir = normalize(mix(refl, -n + randUnitVec3(&seed) * 0.55, 0.42));
  }

  pos = clamp(pos, vec3<f32>(1.0), vec3<f32>(VOXEL_RES_F - 2.0));
  agents[id] = Agent(vec4<f32>(pos, ag.posSpecies.w), vec4<f32>(dir, ag.dirState.w));

  // Atomic pheromone deposit into 128^3 x 3 fixed-point deposit buffer!
  let vx = u32(pos.x);
  let vy = u32(pos.y);
  let vz = u32(pos.z);
  let vIdx = (vz * VOXEL_RES * VOXEL_RES + vy * VOXEL_RES + vx) * 3u + species;
  atomicAdd(&depositBuf[vIdx], 38u);
}
`;
export const DIFFUSE_DECAY_WGSL = MYCELIUM_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> sim: SimParams;
@group(0) @binding(1) var trailRead: texture_3d<f32>;
@group(0) @binding(2) var trailWrite: texture_storage_3d<rgba16float, write>;
@group(0) @binding(3) var<storage, read_write> depositBuf: array<u32>;

@compute @workgroup_size(4, 4, 4)
fn diffuse_decay(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= VOXEL_RES || gid.y >= VOXEL_RES || gid.z >= VOXEL_RES) { return; }

  let c = vec3<i32>(gid);
  let maxC = i32(VOXEL_RES) - 1;

  // 7-tap 3D isotropic diffusion kernel (center + 6 face neighbors)
  let center = textureLoad(trailRead, c, 0).rgb;
  let nX0 = textureLoad(trailRead, vec3<i32>(max(c.x - 1, 0), c.y, c.z), 0).rgb;
  let nX1 = textureLoad(trailRead, vec3<i32>(min(c.x + 1, maxC), c.y, c.z), 0).rgb;
  let nY0 = textureLoad(trailRead, vec3<i32>(c.x, max(c.y - 1, 0), c.z), 0).rgb;
  let nY1 = textureLoad(trailRead, vec3<i32>(c.x, min(c.y + 1, maxC), c.z), 0).rgb;
  let nZ0 = textureLoad(trailRead, vec3<i32>(c.x, c.y, max(c.z - 1, 0)), 0).rgb;
  let nZ1 = textureLoad(trailRead, vec3<i32>(c.x, c.y, min(c.z + 1, maxC)), 0).rgb;

  let avg = (nX0 + nX1 + nY0 + nY1 + nZ0 + nZ1) * (1.0 / 6.0);
  var val = mix(center, avg, sim.physB.y) * sim.physB.x;

  // Add & clear atomic deposits in the same pass!
  let base = (gid.z * VOXEL_RES * VOXEL_RES + gid.y * VOXEL_RES + gid.x) * 3u;
  let d0 = f32(depositBuf[base + 0u]) * 0.00145;
  let d1 = f32(depositBuf[base + 1u]) * 0.00145;
  let d2 = f32(depositBuf[base + 2u]) * 0.00145;
  depositBuf[base + 0u] = 0u;
  depositBuf[base + 1u] = 0u;
  depositBuf[base + 2u] = 0u;

  val += vec3<f32>(d0, d1, d2);

  // Apply Repellent/Scalpel pheromone clearing right inside the 3D volume!
  let normP = ((vec3<f32>(gid) + 0.5) / VOXEL_RES_F) * 2.0 - 1.0;
  if (sim.interactPos.w > 0.5) {
    let dTool = length(normP - sim.interactPos.xyz);
    if (sim.counts.w == 2u && dTool < 0.28) {
      val *= smoothstep(0.14, 0.28, dTool);
    } else if (sim.counts.w == 1u && dTool < 0.14) {
      val += vec3<f32>(0.22) * (1.0 - dTool / 0.14);
    }
  }

  // Clamp cleanly to prevent fp16 overflow
  val = clamp(val, vec3<f32>(0.0), vec3<f32>(12.0));
  textureStore(trailWrite, vec3<i32>(gid), vec4<f32>(val, 1.0));
}
`;
//# sourceMappingURL=physarum.js.map