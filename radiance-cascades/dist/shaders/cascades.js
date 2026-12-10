export const RADIANCE_CASCADES_WGSL = /* wgsl */ `
const TWO_PI: f32 = 6.28318530718;

struct CascadeParams {
  dims: vec4<u32>,     // x: simW, y: simH, z: cascadeIdx, w: numCascades
  opts: vec4<f32>,     // x: baseInterval, y: multiBounce (0/1), z: bounceStrength, w: ambientSky (0/1)
};

@group(0) @binding(0) var<uniform> cp: CascadeParams;
@group(0) @binding(1) var<storage, read> frameEmit: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> frameAlbedo: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> sdfBuf: array<f32>;
@group(0) @binding(4) var<storage, read> prevGI: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> rcRead: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read_write> rcWrite: array<vec4<f32>>;

fn fetchUpperProbe(px: i32, py: i32, upperAngIdx: u32, upperAngDim: u32, probesX: i32, probesY: i32, W: u32) -> vec4<f32> {
  let cx = u32(clamp(px, 0, probesX - 1));
  let cy = u32(clamp(py, 0, probesY - 1));
  let ax = upperAngIdx % upperAngDim;
  let ay = upperAngIdx / upperAngDim;
  let gx = cx * upperAngDim + ax;
  let gy = cy * upperAngDim + ay;
  return rcRead[gy * W + gx];
}

@compute @workgroup_size(8, 8)
fn rc_trace_merge(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = cp.dims.x;
  let H = cp.dims.y;
  if (gid.x >= W || gid.y >= H) { return; }

  let c = cp.dims.z;
  let numCascades = cp.dims.w;

  // Cascade geometry:
  // Probe spacing doubles each cascade: 2, 4, 8, 16, 32, 64
  // Angular side doubles each cascade:  2, 4, 8, 16, 32, 64 (so total angles 4x: 4, 16, 64, 256, 1024, 4096)
  let spacing = 2u << c;
  let angDim = 2u << c;
  let totalAngles = angDim * angDim;

  let probeX = gid.x / angDim;
  let probeY = gid.y / angDim;
  let angX = gid.x % angDim;
  let angY = gid.y % angDim;
  let angIdx = angY * angDim + angX;

  let probePos = (vec2<f32>(f32(probeX), f32(probeY)) + 0.5) * f32(spacing);

  // Geometric interval [tStart, tEnd] growing by 4x per cascade (zero gaps, zero overlap!)
  let baseLen = cp.opts.x;
  var tStart = 0.0;
  if (c > 0u) {
    tStart = baseLen * f32(1u << (2u * c - 2u));
  }
  var tEnd = baseLen * f32(1u << (2u * c));
  if (c + 1u == numCascades) {
    tEnd = max(tEnd, 1400.0);
  }

  let theta = (f32(angIdx) + 0.5) * (TWO_PI / f32(totalAngles));
  let rayDir = vec2<f32>(cos(theta), sin(theta));

  var localRad = vec3<f32>(0.0);
  var transmittance = vec3<f32>(1.0);
  var vis = 1.0;

  let multiBounceOn = cp.opts.y > 0.5;
  let bounceGain = cp.opts.z;

  // SDF-accelerated raymarch across [tStart, tEnd]
  var t = tStart;
  for (var step = 0; step < 56; step++) {
    if (t >= tEnd) { break; }
    let p = probePos + rayDir * t;
    if (p.x < 0.0 || p.x >= f32(W) || p.y < 0.0 || p.y >= f32(H)) {
      break;
    }

    let ix = u32(p.x);
    let iy = u32(p.y);
    let idx = iy * W + ix;
    let dist = sdfBuf[idx];

    if (dist > 1.35) {
      t += max(dist - 0.55, 1.0);
      continue;
    }

    let emit = frameEmit[idx];
    let opacity = emit.a;

    if (opacity >= 0.88) {
      // Hit opaque emitter or wall!
      var hitRad = emit.rgb;
      if (multiBounceOn) {
        let alb = frameAlbedo[idx];
        let matType = alb.a;
        if (matType > 1.5 && matType < 3.5) {
          // Diffuse bounce wall or subtle obsidian bounce using previous frame's converged GI!
          let gi = prevGI[idx].rgb;
          let reflScale = select(0.28, bounceGain, matType > 2.5);
          hitRad += alb.rgb * gi * reflScale;
        }
      }
      // Subtle physical atmospheric falloff so distant neon glows stay moody, rich, and saturated!
      let atten = exp(-t * 0.0028);
      localRad += transmittance * hitRad * atten;
      transmittance = vec3<f32>(0.0);
      vis = 0.0;
      break;
    } else if (opacity > 0.05) {
      // Translucent colored stained glass: spectrally filter both local & distant radiance!
      let alb = frameAlbedo[idx];
      let stepAlpha = clamp(opacity * 0.24, 0.0, 0.72);
      localRad += transmittance * emit.rgb * stepAlpha;
      let tintFilter = mix(vec3<f32>(1.0), alb.rgb * 1.18, stepAlpha);
      transmittance *= tintFilter * (1.0 - stepAlpha * 0.14);
      vis *= (1.0 - stepAlpha * 0.14);
      if (vis < 0.02) {
        vis = 0.0;
        break;
      }
      t += 1.35;
    } else {
      t += 1.15;
    }
  }

  // Merge with upper cascade c + 1 via bilinear spatial interpolation across 4 child angles!
  var finalRad = localRad;
  var finalVis = vis;

  if (vis > 0.002) {
    if (c + 1u < numCascades) {
      let upperSpacing = spacing * 2u;
      let upperAngDim = angDim * 2u;
      let upperProbesX = i32(W / upperSpacing);
      let upperProbesY = i32(H / upperSpacing);

      let uCoord = (probePos / f32(upperSpacing)) - vec2<f32>(0.5);
      let baseP = vec2<i32>(floor(uCoord));
      let frac = clamp(uCoord - vec2<f32>(baseP), vec2<f32>(0.0), vec2<f32>(1.0));

      let w00 = (1.0 - frac.x) * (1.0 - frac.y);
      let w10 = frac.x * (1.0 - frac.y);
      let w01 = (1.0 - frac.x) * frac.y;
      let w11 = frac.x * frac.y;

      var merged = vec4<f32>(0.0);
      let baseChildAng = angIdx * 4u;
      for (var k = 0u; k < 4u; k++) {
        let childAng = baseChildAng + k;
        let s00 = fetchUpperProbe(baseP.x,     baseP.y,     childAng, upperAngDim, upperProbesX, upperProbesY, W);
        let s10 = fetchUpperProbe(baseP.x + 1, baseP.y,     childAng, upperAngDim, upperProbesX, upperProbesY, W);
        let s01 = fetchUpperProbe(baseP.x,     baseP.y + 1, childAng, upperAngDim, upperProbesX, upperProbesY, W);
        let s11 = fetchUpperProbe(baseP.x + 1, baseP.y + 1, childAng, upperAngDim, upperProbesX, upperProbesY, W);
        merged += s00 * w00 + s10 * w10 + s01 * w01 + s11 * w11;
      }
      merged *= 0.25;

      finalRad += transmittance * merged.rgb;
      finalVis *= merged.a;
    } else if (cp.opts.w > 0.5) {
      // Optional ambient darkroom twilight sky at top cascade
      let skyGrad = mix(vec3<f32>(0.025, 0.045, 0.085), vec3<f32>(0.09, 0.14, 0.22), clamp(0.5 - rayDir.y * 0.5, 0.0, 1.0));
      finalRad += transmittance * skyGrad;
    }
  }

  rcWrite[gid.y * W + gid.x] = vec4<f32>(finalRad, finalVis);
}

// --- Final Cascade 0 Resolve: bilinearly interpolate 4-angle probe average onto full simW x simH GI buffer ---
@compute @workgroup_size(8, 8)
fn rc_resolve_gi(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = cp.dims.x;
  let H = cp.dims.y;
  if (gid.x >= W || gid.y >= H) { return; }

  let probesX = i32(W / 2u);
  let probesY = i32(H / 2u);
  let pPos = vec2<f32>(f32(gid.x) + 0.5, f32(gid.y) + 0.5);
  let coord = pPos * 0.5 - vec2<f32>(0.5);
  let bp = vec2<i32>(floor(coord));
  let f = clamp(coord - vec2<f32>(bp), vec2<f32>(0.0), vec2<f32>(1.0));

  let w00 = (1.0 - f.x) * (1.0 - f.y);
  let w10 = f.x * (1.0 - f.y);
  let w01 = (1.0 - f.x) * f.y;
  let w11 = f.x * f.y;

  // Helper inline: average the 2x2 angular block of probe (px, py)
  var sum = vec3<f32>(0.0);
  let offsets = array<vec2<i32>, 4>(
    vec2<i32>(0, 0), vec2<i32>(1, 0),
    vec2<i32>(0, 1), vec2<i32>(1, 1)
  );
  let weights = array<f32, 4>(w00, w10, w01, w11);

  for (var i = 0; i < 4; i++) {
    let cx = u32(clamp(bp.x + offsets[i].x, 0, probesX - 1));
    let cy = u32(clamp(bp.y + offsets[i].y, 0, probesY - 1));
    let bx = cx * 2u;
    let by = cy * 2u;
    let a0 = rcRead[by * W + bx].rgb;
    let a1 = rcRead[by * W + (bx + 1u)].rgb;
    let a2 = rcRead[(by + 1u) * W + bx].rgb;
    let a3 = rcRead[(by + 1u) * W + (bx + 1u)].rgb;
    sum += (a0 + a1 + a2 + a3) * (0.25 * weights[i]);
  }

  // Write smoothly into rcWrite (bound as currGI!)
  rcWrite[gid.y * W + gid.x] = vec4<f32>(sum, 1.0);
}
`;
//# sourceMappingURL=cascades.js.map