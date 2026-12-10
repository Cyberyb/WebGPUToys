export const PAINT_WGSL = /* wgsl */ `
struct StrokeUniforms {
  seg: vec4<f32>,      // x0, y0, x1, y1 (in sim pixels)
  color: vec4<f32>,    // rgb: paint color, w: intensity
  params: vec4<f32>,   // x: radiusPx, y: toolCode (0=neon,1=wall,2=bounce,3=glass,4=eraser), z: simW, w: simH
};

@group(0) @binding(0) var<uniform> stroke: StrokeUniforms;
@group(0) @binding(1) var<storage, read_write> paintEmit: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> paintAlbedo: array<vec4<f32>>;

fn distToSegment(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 {
  let ab = b - a;
  let len2 = dot(ab, ab);
  if (len2 < 1e-6) { return length(p - a); }
  let t = clamp(dot(p - a, ab) / len2, 0.0, 1.0);
  return length(p - (a + ab * t));
}

@compute @workgroup_size(8, 8)
fn clear_paint(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u32(stroke.params.z);
  let H = u32(stroke.params.w);
  if (gid.x >= W || gid.y >= H) { return; }
  let idx = gid.y * W + gid.x;
  paintEmit[idx] = vec4<f32>(0.0);
  paintAlbedo[idx] = vec4<f32>(0.0);
}

@compute @workgroup_size(8, 8)
fn stamp_stroke(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u32(stroke.params.z);
  let H = u32(stroke.params.w);
  if (gid.x >= W || gid.y >= H) { return; }

  let p = vec2<f32>(f32(gid.x) + 0.5, f32(gid.y) + 0.5);
  let d = distToSegment(p, stroke.seg.xy, stroke.seg.zw);
  let r = stroke.params.x;
  if (d > r + 1.5) { return; }

  let cov = smoothstep(r + 1.0, max(0.0, r - 0.8), d);
  if (cov <= 0.001) { return; }

  let idx = gid.y * W + gid.x;
  let tool = u32(stroke.params.y + 0.5);

  if (tool == 4u) {
    let keep = 1.0 - cov;
    paintEmit[idx] *= keep;
    if (paintEmit[idx].a < 0.02) {
      paintEmit[idx] = vec4<f32>(0.0);
      paintAlbedo[idx] = vec4<f32>(0.0);
    }
    return;
  }

  if (tool == 0u) {
    let emitRGB = stroke.color.rgb * stroke.color.w;
    paintEmit[idx] = vec4<f32>(mix(paintEmit[idx].rgb, emitRGB, cov), max(paintEmit[idx].a, cov));
    paintAlbedo[idx] = vec4<f32>(stroke.color.rgb, 1.0);
  } else if (tool == 1u) {
    paintEmit[idx] = vec4<f32>(mix(paintEmit[idx].rgb, vec3<f32>(0.0), cov), max(paintEmit[idx].a, cov));
    paintAlbedo[idx] = vec4<f32>(mix(paintAlbedo[idx].rgb, stroke.color.rgb * 0.25, cov), 2.0);
  } else if (tool == 2u) {
    paintEmit[idx] = vec4<f32>(mix(paintEmit[idx].rgb, vec3<f32>(0.0), cov), max(paintEmit[idx].a, cov));
    paintAlbedo[idx] = vec4<f32>(mix(paintAlbedo[idx].rgb, stroke.color.rgb, cov), 3.0);
  } else if (tool == 3u) {
    let glassAlpha = 0.58 * cov;
    paintEmit[idx] = vec4<f32>(stroke.color.rgb * 0.05, max(paintEmit[idx].a, glassAlpha));
    paintAlbedo[idx] = vec4<f32>(stroke.color.rgb, 4.0);
  }
}
`;
export const COMPOSE_WGSL = /* wgsl */ `
struct OrbData {
  posRad: vec4<f32>,   // x, y (sim px), radiusPx, intensity
  color: vec4<f32>,    // rgb, pad
};

struct ComposeUniforms {
  dims: vec4<u32>,     // x: simW, y: simH, z: orbCount, w: torchActive
  torchPos: vec4<f32>, // x, y (sim px), radiusPx, intensity
  torchCol: vec4<f32>, // rgb, pad
};

@group(0) @binding(0) var<uniform> comp: ComposeUniforms;
@group(0) @binding(1) var<storage, read> srcPaintEmit: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> srcPaintAlbedo: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> orbs: array<OrbData>;
@group(0) @binding(4) var<storage, read_write> frameEmit: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> frameAlbedo: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read_write> jfaOut: array<vec2<i32>>;

@compute @workgroup_size(8, 8)
fn compose_scene(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = comp.dims.x;
  let H = comp.dims.y;
  if (gid.x >= W || gid.y >= H) { return; }
  let idx = gid.y * W + gid.x;
  let p = vec2<f32>(f32(gid.x) + 0.5, f32(gid.y) + 0.5);

  var emit = srcPaintEmit[idx];
  var alb = srcPaintAlbedo[idx];

  let orbCount = comp.dims.z;
  for (var i = 0u; i < orbCount; i++) {
    let o = orbs[i];
    let d = length(p - o.posRad.xy);
    let r = o.posRad.z;
    if (d < r + 1.0) {
      let cov = smoothstep(r + 0.8, max(0.0, r - 1.2), d);
      let coreBoost = 1.0 + 0.55 * smoothstep(r, 0.0, d);
      emit = vec4<f32>(max(emit.rgb, o.color.rgb * o.posRad.w * coreBoost * cov), max(emit.a, cov));
      alb = vec4<f32>(o.color.rgb, 1.0);
    }
  }

  if (comp.dims.w > 0u) {
    let d = length(p - comp.torchPos.xy);
    let r = comp.torchPos.z;
    if (d < r + 1.0) {
      let cov = smoothstep(r + 0.8, max(0.0, r - 1.2), d);
      emit = vec4<f32>(max(emit.rgb, comp.torchCol.rgb * comp.torchPos.w * cov), max(emit.a, cov));
      alb = vec4<f32>(comp.torchCol.rgb, 1.0);
    }
  }

  frameEmit[idx] = emit;
  frameAlbedo[idx] = alb;

  if (emit.a > 0.08) {
    jfaOut[idx] = vec2<i32>(i32(gid.x), i32(gid.y));
  } else {
    jfaOut[idx] = vec2<i32>(-1, -1);
  }
}
`;
export const JFA_WGSL = /* wgsl */ `
struct JfaUniforms {
  dims: vec4<u32>,     // x: simW, y: simH, z: stepSize, w: pad
};

@group(0) @binding(0) var<uniform> jfa: JfaUniforms;
@group(0) @binding(1) var<storage, read> jfaIn: array<vec2<i32>>;
@group(0) @binding(2) var<storage, read_write> jfaDst: array<vec2<i32>>;
@group(0) @binding(3) var<storage, read_write> sdfOut: array<f32>;

@compute @workgroup_size(8, 8)
fn jfa_step(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = i32(jfa.dims.x);
  let H = i32(jfa.dims.y);
  let x = i32(gid.x);
  let y = i32(gid.y);
  if (x >= W || y >= H) { return; }

  let stepSz = i32(jfa.dims.z);
  let pos = vec2<f32>(f32(x), f32(y));
  var bestSeed = vec2<i32>(-1, -1);
  var bestDist2 = 1e20;

  for (var dy = -1; dy <= 1; dy++) {
    let ny = y + dy * stepSz;
    if (ny < 0 || ny >= H) { continue; }
    for (var dx = -1; dx <= 1; dx++) {
      let nx = x + dx * stepSz;
      if (nx < 0 || nx >= W) { continue; }
      let seed = jfaIn[u32(ny * W + nx)];
      if (seed.x >= 0) {
        let diff = pos - vec2<f32>(f32(seed.x), f32(seed.y));
        let d2 = dot(diff, diff);
        if (d2 < bestDist2) {
          bestDist2 = d2;
          bestSeed = seed;
        }
      }
    }
  }
  jfaDst[u32(y * W + x)] = bestSeed;
}

@compute @workgroup_size(8, 8)
fn jfa_to_sdf(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = jfa.dims.x;
  let H = jfa.dims.y;
  if (gid.x >= W || gid.y >= H) { return; }
  let idx = gid.y * W + gid.x;
  let seed = jfaIn[idx];
  if (seed.x < 0) {
    sdfOut[idx] = 2000.0;
  } else {
    let diff = vec2<f32>(f32(gid.x) - f32(seed.x), f32(gid.y) - f32(seed.y));
    sdfOut[idx] = length(diff);
  }
}
`;
//# sourceMappingURL=paint_jfa.js.map