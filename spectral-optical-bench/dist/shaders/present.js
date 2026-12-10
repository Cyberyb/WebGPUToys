import { OPTICS_COMMON_WGSL } from './common.js';
export const PRESENT_WGSL = OPTICS_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> scene: SceneUniforms;
@group(0) @binding(1) var<storage, read> accumBuffer: array<vec4<f32>>;

struct PresentOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_present(@builtin(vertex_index) vid: u32) -> PresentOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = pts[vid];
  var out: PresentOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn fetchHDR(ix: i32, iy: i32, W: i32, H: i32, invSamples: f32) -> vec3<f32> {
  let cx = clamp(ix, 0, W - 1);
  let cy = clamp(iy, 0, H - 1);
  return accumBuffer[u32(cy * W + cx)].rgb * invSamples;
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
fn fs_present(in: PresentOut) -> @location(0) vec4<f32> {
  let W = i32(scene.counts.y);
  let H = i32(scene.counts.z);
  let ix = clamp(i32(in.uv.x * f32(W)), 0, W - 1);
  let iy = clamp(i32(in.uv.y * f32(H)), 0, H - 1);
  let invSamples = 1.0 / max(scene.camForward.w, 1.0);

  var col = fetchHDR(ix, iy, W, H, invSamples);

  // Optical Glare / Bloom around super-bright spectral caustics & laser beams
  let bloomAmt = scene.renderOpts.w;
  if (bloomAmt > 0.01) {
    var bloom = vec3<f32>(0.0);
    let radii = array<i32, 3>(3, 8, 17);
    let rWeights = array<f32, 3>(0.50, 0.34, 0.18);
    let dirs = array<vec2<f32>, 8>(
      vec2<f32>( 1.0,  0.0), vec2<f32>(-1.0,  0.0),
      vec2<f32>( 0.0,  1.0), vec2<f32>( 0.0, -1.0),
      vec2<f32>( 0.707,  0.707), vec2<f32>(-0.707,  0.707),
      vec2<f32>( 0.707, -0.707), vec2<f32>(-0.707, -0.707)
    );
    for (var r = 0; r < 3; r++) {
      let rad = f32(radii[r]);
      var ringSum = vec3<f32>(0.0);
      for (var d = 0; d < 8; d++) {
        let sx = ix + i32(dirs[d].x * rad);
        let sy = iy + i32(dirs[d].y * rad);
        let sCol = fetchHDR(sx, sy, W, H, invSamples);
        let luma = dot(sCol, vec3<f32>(0.2126, 0.7152, 0.0722));
        let excess = max(luma - 0.65, 0.0) / max(luma, 1e-4);
        ringSum += sCol * excess;
      }
      bloom += ringSum * (rWeights[r] * 0.125);
    }
    col += bloom * bloomAmt * 1.45;
  }

  // Exposure + ACES Filmic Tone Mapping + subtle darkroom vignette
  col *= scene.renderOpts.z;
  let ndc = in.uv * 2.0 - 1.0;
  let vig = clamp(1.04 - dot(ndc, ndc) * 0.18, 0.68, 1.02);
  col *= vig;

  let mapped = acesToneMap(col);
  let srgb = pow(max(mapped, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
`;
//# sourceMappingURL=present.js.map