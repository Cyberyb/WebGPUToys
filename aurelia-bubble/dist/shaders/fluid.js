const FLUID_COMMON = /* wgsl */ `
const FW: u32 = 512u;
const FH: u32 = 256u;
const FW_F: f32 = 512.0;
const FH_F: f32 = 256.0;
const PI: f32 = 3.14159265359;

struct FluidParams {
  timeDt: vec4<f32>,    // x: time, y: dt, z: vorticity, w: gravityDrain
  flowOpts: vec4<f32>,  // x: swirlForce, y: dissipation, z: seed, w: toolCode (0=blow,1=poke,2=inject,3=orbit)
  cursorUV: vec4<f32>,  // x: u, y: v, z: active (0/1), w: radiusUV
  cursorVel: vec4<f32>, // x: du, y: dv, z: strength, w: pad
};

fn wrapIdx(x: i32, y: i32) -> u32 {
  let wx = ((x % i32(FW)) + i32(FW)) % i32(FW);
  let wy = clamp(y, 0, i32(FH) - 1);
  return u32(wy) * FW + u32(wx);
}

fn hash21(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}

fn valueNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2<f32>(0.0, 0.0)), hash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(hash21(i + vec2<f32>(0.0, 1.0)), hash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}
`;
export const FLUID_INIT_WGSL = FLUID_COMMON + /* wgsl */ `
@group(0) @binding(0) var<uniform> fp: FluidParams;
@group(0) @binding(1) var<storage, read_write> stateOut: array<vec4<f32>>; // xy: vel, z: thickness h in [0,1], w: pad
@group(0) @binding(2) var<storage, read_write> pressureOut: array<f32>;

@compute @workgroup_size(8, 8)
fn init_fluid(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= FW || gid.y >= FH) { return; }
  let u = (f32(gid.x) + 0.5) / FW_F;
  let v = (f32(gid.y) + 0.5) / FH_F;
  let phi = u * 2.0 * PI;
  let theta = v * PI;

  // Periodic seamless spherical 3D coordinates for initial organic film thickness & swirl!
  let sx = sin(theta) * cos(phi);
  let sy = cos(theta);
  let sz = sin(theta) * sin(phi);

  // Realistic gravity thickness gradient (thinner at north pole, richer toward south) + swirling bands!
  let n1 = sin(sx * 4.5 + sy * 3.2 + sz * 4.1 + fp.flowOpts.z) * 0.5 + 0.5;
  let n2 = cos(sx * 8.2 - sz * 7.4 + sy * 5.0 - fp.flowOpts.z * 1.3) * 0.5 + 0.5;
  let n3 = sin((sx + sz) * 13.0 - sy * 9.0) * 0.5 + 0.5;

  let h = clamp(0.18 + 0.42 * v + (n1 - 0.5) * 0.36 + (n2 - 0.5) * 0.22 + (n3 - 0.5) * 0.10, 0.04, 0.96);

  // Initial swirling Marangoni currents (divergence-free-ish curl!)
  let vx = cos(theta * 3.0) * 18.0 + sin(phi * 3.0 + theta * 2.0) * 14.0;
  let vy = cos(phi * 3.0 - theta * 2.0) * 10.0 * sin(theta);

  let idx = gid.y * FW + gid.x;
  stateOut[idx] = vec4<f32>(vx, vy, h, 0.0);
  pressureOut[idx] = 0.0;
}
`;
export const FLUID_ADVECT_WGSL = FLUID_COMMON + /* wgsl */ `
@group(0) @binding(0) var<uniform> fp: FluidParams;
@group(0) @binding(1) var<storage, read> stateIn: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> stateOut: array<vec4<f32>>;

fn sampleStateBilinear(fx: f32, fy: f32) -> vec4<f32> {
  let ix = i32(floor(fx));
  let iy = i32(floor(fy));
  let tx = fx - f32(ix);
  let ty = fy - f32(iy);
  let c00 = stateIn[wrapIdx(ix, iy)];
  let c10 = stateIn[wrapIdx(ix + 1, iy)];
  let c01 = stateIn[wrapIdx(ix, iy + 1)];
  let c11 = stateIn[wrapIdx(ix + 1, iy + 1)];
  return mix(mix(c00, c10, tx), mix(c01, c11, tx), ty);
}

@compute @workgroup_size(8, 8)
fn advect_force(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= FW || gid.y >= FH) { return; }
  let idx = gid.y * FW + gid.x;
  let dt = fp.timeDt.y;
  let time = fp.timeDt.x;

  let cur = stateIn[idx];
  let x = f32(gid.x);
  let y = f32(gid.y);
  let u = (x + 0.5) / FW_F;
  let v = (y + 0.5) / FH_F;
  let phi = u * 2.0 * PI;
  let theta = v * PI;
  let sinT = max(sin(theta), 0.14);

  // Semi-Lagrangian backtrace (account gently for spherical metric near poles!)
  let bx = x - (cur.x / sinT) * dt;
  let by = clamp(y - cur.y * dt, 0.5, FH_F - 1.5);
  var adv = sampleStateBilinear(bx, by);

  // Subtle viscous damping + polar stability damping
  let poleDamp = smoothstep(0.0, 0.10, v) * smoothstep(1.0, 0.90, v);
  adv.x *= (0.994 - (1.0 - poleDamp) * 0.04);
  adv.y *= (0.994 - (1.0 - poleDamp) * 0.08);

  // Continuous gentle Marangoni thermal convection + gravity drainage!
  let swirl = fp.flowOpts.x;
  if (swirl > 0.001) {
    let sx = sin(theta) * cos(phi);
    let sy = cos(theta);
    let sz = sin(theta) * sin(phi);
    let fU = sin(sy * 5.2 + time * 0.55) * cos(sz * 4.4 - time * 0.35) + cos(sx * 7.5 + time * 0.7) * 0.5;
    let fV = sin(sx * 4.8 - time * 0.48) * cos(sy * 4.0 + time * 0.42) * sinT;
    adv.x += fU * swirl * 16.0 * dt;
    adv.y += fV * swirl * 12.0 * dt;
  }

  // Gravity buoyancy / drainage: thicker soap film sinks slightly toward south pole (+y), thin pockets rise!
  let drain = fp.timeDt.w;
  adv.y += (adv.z - 0.50) * drain * 22.0 * sinT * dt;

  // Gentle thickness relaxation toward natural richness so rainbow contrast never washes flat
  let targetH = clamp(0.16 + 0.56 * v, 0.05, 0.95);
  adv.z = mix(adv.z, targetH, dt * 0.018);

  // Interactive 3D Cursor Forces mapped onto spherical (u, v)!
  if (fp.cursorUV.z > 0.5) {
    var du = u - fp.cursorUV.x;
    if (du > 0.5) { du -= 1.0; }
    if (du < -0.5) { du += 1.0; }
    let dv = v - fp.cursorUV.y;
    // Account for 2:1 equirectangular aspect ratio
    let dist = length(vec2<f32>(du * 2.0 * sinT, dv));
    let rad = fp.cursorUV.w;
    if (dist < rad) {
      let falloff = exp(-(dist * dist) / max(rad * rad * 0.28, 1e-4));
      let tool = u32(fp.flowOpts.w + 0.5);
      if (tool == 0u) {
        // Blow & Swirl: inject strong tangential flow + subtle thickness ripple!
        adv.x += fp.cursorVel.x * falloff * 140.0;
        adv.y += fp.cursorVel.y * falloff * 140.0;
        // Swirl curl vortex around brush
        let tang = vec2<f32>(-dv, du * 2.0 * sinT) / max(dist, 0.02);
        adv.x += tang.x * falloff * 28.0 * dt * 60.0;
        adv.y += tang.y * falloff * 28.0 * dt * 60.0;
        adv.z = clamp(adv.z + sin(dist * 45.0) * 0.02 * falloff, 0.02, 1.0);
      } else if (tool == 1u) {
        // Poke: push film radially outward from impact point -> dazzling expanding color rings!
        let dir = vec2<f32>(du * 2.0 * sinT, dv) / max(dist, 0.015);
        adv.x += dir.x * falloff * 48.0;
        adv.y += dir.y * falloff * 48.0;
        adv.z = clamp(adv.z - 0.14 * falloff * dt * 20.0, 0.02, 1.0);
      } else if (tool == 2u) {
        // Inject thick rainbow soap solution!
        adv.z = clamp(adv.z + 0.85 * falloff * dt * 6.0, 0.02, 1.0);
        adv.y += 18.0 * falloff * dt;
      }
    }
  }

  // Clamp velocity for rock-solid numerical stability
  let spd = length(adv.xy);
  if (spd > 180.0) {
    adv = vec4<f32>(adv.xy * (180.0 / spd), adv.z, adv.w);
  }
  stateOut[idx] = adv;
}
`;
export const FLUID_VORTICITY_WGSL = FLUID_COMMON + /* wgsl */ `
@group(0) @binding(0) var<uniform> fp: FluidParams;
@group(0) @binding(1) var<storage, read> stateIn: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> curlOut: array<f32>;
@group(0) @binding(3) var<storage, read_write> stateOut: array<vec4<f32>>;

@compute @workgroup_size(8, 8)
fn compute_curl(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= FW || gid.y >= FH) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let vL = stateIn[wrapIdx(x - 1, y)].y;
  let vR = stateIn[wrapIdx(x + 1, y)].y;
  let uB = stateIn[wrapIdx(x, y - 1)].x;
  let uT = stateIn[wrapIdx(x, y + 1)].x;
  curlOut[gid.y * FW + gid.x] = 0.5 * ((vR - vL) - (uT - uB));
}

@compute @workgroup_size(8, 8)
fn apply_vorticity(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= FW || gid.y >= FH) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let idx = gid.y * FW + gid.x;

  let wL = abs(curlOut[wrapIdx(x - 1, y)]);
  let wR = abs(curlOut[wrapIdx(x + 1, y)]);
  let wB = abs(curlOut[wrapIdx(x, y - 1)]);
  let wT = abs(curlOut[wrapIdx(x, y + 1)]);
  let wC = curlOut[idx];

  var grad = vec2<f32>(0.5 * (wR - wL), 0.5 * (wT - wB));
  let len = length(grad) + 1e-5;
  grad /= len;

  // Vorticity confinement force preserves crisp curling rainbow swirls forever!
  let force = vec2<f32>(grad.y * wC, -grad.x * wC) * fp.timeDt.z;
  let st = stateIn[idx];
  stateOut[idx] = vec4<f32>(st.xy + force * fp.timeDt.y, st.z, st.w);
}
`;
export const FLUID_PRESSURE_WGSL = FLUID_COMMON + /* wgsl */ `
@group(0) @binding(0) var<uniform> fp: FluidParams;
@group(0) @binding(1) var<storage, read> stateIn: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> divBuf: array<f32>;
@group(0) @binding(3) var<storage, read> pRead: array<f32>;
@group(0) @binding(4) var<storage, read_write> pWrite: array<f32>;
@group(0) @binding(5) var<storage, read_write> stateOut: array<vec4<f32>>;

@compute @workgroup_size(8, 8)
fn compute_divergence(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= FW || gid.y >= FH) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let uL = stateIn[wrapIdx(x - 1, y)].x;
  let uR = stateIn[wrapIdx(x + 1, y)].x;
  let vB = stateIn[wrapIdx(x, y - 1)].y;
  let vT = stateIn[wrapIdx(x, y + 1)].y;
  divBuf[gid.y * FW + gid.x] = 0.5 * ((uR - uL) + (vT - vB));
}

@compute @workgroup_size(8, 8)
fn jacobi_pressure(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= FW || gid.y >= FH) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let idx = gid.y * FW + gid.x;
  let pL = pRead[wrapIdx(x - 1, y)];
  let pR = pRead[wrapIdx(x + 1, y)];
  let pB = pRead[wrapIdx(x, y - 1)];
  let pT = pRead[wrapIdx(x, y + 1)];
  pWrite[idx] = (pL + pR + pB + pT - divBuf[idx]) * 0.25;
}

@compute @workgroup_size(8, 8)
fn project_velocity(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= FW || gid.y >= FH) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let idx = gid.y * FW + gid.x;
  let pL = pRead[wrapIdx(x - 1, y)];
  let pR = pRead[wrapIdx(x + 1, y)];
  let pB = pRead[wrapIdx(x, y - 1)];
  let pT = pRead[wrapIdx(x, y + 1)];
  let st = stateIn[idx];
  stateOut[idx] = vec4<f32>(st.x - 0.5 * (pR - pL), st.y - 0.5 * (pT - pB), st.z, st.w);
}
`;
//# sourceMappingURL=fluid.js.map