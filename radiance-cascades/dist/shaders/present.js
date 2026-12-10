export const PRESENT_LUMEN_WGSL = /* wgsl */ `
struct PresentUniforms {
  dims: vec4<u32>,     // x: simW, y: simH, z: showSdfDebug, w: pad
  opts: vec4<f32>,     // x: exposure, y: bloomStrength, z: time, w: cursorActive
  cursor: vec4<f32>,   // x, y (uv [0,1]), z: radiusUV, w: toolCode
  cursorCol: vec4<f32>,
};

@group(0) @binding(0) var<uniform> pres: PresentUniforms;
@group(0) @binding(1) var<storage, read> currGI: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> frameEmit: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> frameAlbedo: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> sdfBuf: array<f32>;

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

fn sampleBilinearGI(uv: vec2<f32>, W: i32, H: i32) -> vec3<f32> {
  let fx = uv.x * f32(W) - 0.5;
  let fy = uv.y * f32(H) - 0.5;
  let ix = clamp(i32(floor(fx)), 0, W - 2);
  let iy = clamp(i32(floor(fy)), 0, H - 2);
  let tx = clamp(fx - f32(ix), 0.0, 1.0);
  let ty = clamp(fy - f32(iy), 0.0, 1.0);

  let c00 = currGI[u32(iy * W + ix)].rgb;
  let c10 = currGI[u32(iy * W + ix + 1)].rgb;
  let c01 = currGI[u32((iy + 1) * W + ix)].rgb;
  let c11 = currGI[u32((iy + 1) * W + ix + 1)].rgb;
  return mix(mix(c00, c10, tx), mix(c01, c11, tx), ty);
}

fn sampleBilinearEmit(uv: vec2<f32>, W: i32, H: i32) -> vec4<f32> {
  let fx = uv.x * f32(W) - 0.5;
  let fy = uv.y * f32(H) - 0.5;
  let ix = clamp(i32(floor(fx)), 0, W - 2);
  let iy = clamp(i32(floor(fy)), 0, H - 2);
  let tx = clamp(fx - f32(ix), 0.0, 1.0);
  let ty = clamp(fy - f32(iy), 0.0, 1.0);

  let c00 = frameEmit[u32(iy * W + ix)];
  let c10 = frameEmit[u32(iy * W + ix + 1)];
  let c01 = frameEmit[u32((iy + 1) * W + ix)];
  let c11 = frameEmit[u32((iy + 1) * W + ix + 1)];
  return mix(mix(c00, c10, tx), mix(c01, c11, tx), ty);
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
  let W = i32(pres.dims.x);
  let H = i32(pres.dims.y);
  let ix = clamp(i32(in.uv.x * f32(W)), 0, W - 1);
  let iy = clamp(i32(in.uv.y * f32(H)), 0, H - 1);
  let idx = u32(iy * W + ix);

  // Optional JFA Signed Distance Field contour visualizer!
  if (pres.dims.z > 0u) {
    let d = sdfBuf[idx];
    let rings = 0.5 + 0.5 * sin(d * 0.45);
    let near = exp(-d * 0.04);
    let sdfCol = mix(vec3<f32>(0.03, 0.08, 0.14), vec3<f32>(0.18, 0.85, 0.96), rings * 0.5 + near * 0.5);
    return vec4<f32>(sdfCol, 1.0);
  }

  let gi = sampleBilinearGI(in.uv, W, H);
  let emit = sampleBilinearEmit(in.uv, W, H);
  let alb = frameAlbedo[idx];
  let matType = alb.a;

  // Moody darkroom architectural floor with subtle fine blueprint grid
  let gridCoord = in.uv * vec2<f32>(f32(W), f32(H)) * 0.0625;
  let gridLine = smoothstep(0.955, 1.0, max(abs(sin(gridCoord.x * 3.14159)), abs(sin(gridCoord.y * 3.14159))));
  let floorAlbedo = vec3<f32>(0.68, 0.72, 0.78) * (0.90 + 0.14 * gridLine);

  var col = gi * floorAlbedo;

  // Render crisp physical materials directly over the GI field!
  if (emit.a > 0.04) {
    if (matType > 0.5 && matType < 1.5) {
      // Blazing Neon Emitter: hot white core + rich saturated emissive edge
      let core = smoothstep(0.35, 0.98, emit.a);
      let neonCol = emit.rgb * 1.15 + vec3<f32>(0.55) * core * max(emit.r, max(emit.g, emit.b)) * 0.35;
      col = mix(col, neonCol, emit.a);
    } else if (matType > 1.5 && matType < 3.5) {
      // Solid Obsidian Wall or Diffuse Bounce Wall with bevelled edge highlight from neighboring GI!
      let isDiffuse = matType > 2.5;
      let baseTint = select(vec3<f32>(0.025, 0.032, 0.042), alb.rgb * 0.42, isDiffuse);
      // Sample nearby GI slightly outside wall edge to illuminate crisp architectural rim!
      let stepU = 2.0 / f32(W);
      let stepV = 2.0 / f32(H);
      let edgeGI = max(
        max(sampleBilinearGI(in.uv + vec2<f32>(stepU, 0.0), W, H), sampleBilinearGI(in.uv - vec2<f32>(stepU, 0.0), W, H)),
        max(sampleBilinearGI(in.uv + vec2<f32>(0.0, stepV), W, H), sampleBilinearGI(in.uv - vec2<f32>(0.0, stepV), W, H))
      );
      let rimLight = edgeGI * select(vec3<f32>(0.24, 0.30, 0.36), alb.rgb * 0.92, isDiffuse);
      let wallCol = baseTint + rimLight * 0.65;
      col = mix(col, wallCol, clamp(emit.a, 0.0, 1.0));
    } else if (matType > 3.5) {
      // Translucent Colored Stained Glass jewel block!
      let glassTint = alb.rgb;
      let glassGlow = gi * glassTint * 1.35 + glassTint * 0.14;
      col = mix(col, glassGlow, clamp(emit.a * 1.25, 0.0, 0.88));
    }
  }

  // Smooth multi-ring optical HDR Bloom around bright neon tubes & orbs!
  let bloomAmt = pres.opts.y;
  if (bloomAmt > 0.01) {
    var bloom = vec3<f32>(0.0);
    let radii = array<f32, 3>(5.0, 14.0, 30.0);
    let rW = array<f32, 3>(0.52, 0.34, 0.18);
    let dirs = array<vec2<f32>, 8>(
      vec2<f32>( 1.0,  0.0), vec2<f32>(-1.0,  0.0),
      vec2<f32>( 0.0,  1.0), vec2<f32>( 0.0, -1.0),
      vec2<f32>( 0.707,  0.707), vec2<f32>(-0.707,  0.707),
      vec2<f32>( 0.707, -0.707), vec2<f32>(-0.707, -0.707)
    );
    let invDim = vec2<f32>(1.0 / f32(W), 1.0 / f32(H));
    for (var r = 0; r < 3; r++) {
      var ring = vec3<f32>(0.0);
      for (var d = 0; d < 8; d++) {
        let sUv = clamp(in.uv + dirs[d] * radii[r] * invDim, vec2<f32>(0.0), vec2<f32>(1.0));
        let sE = sampleBilinearEmit(sUv, W, H).rgb;
        let sG = sampleBilinearGI(sUv, W, H);
        let sCol = sE + sG * 0.65;
        let luma = dot(sCol, vec3<f32>(0.2126, 0.7152, 0.0722));
        let excess = max(luma - 0.75, 0.0) / max(luma, 1e-4);
        ring += sCol * excess;
      }
      bloom += ring * (rW[r] * 0.125);
    }
    col += bloom * bloomAmt * 0.95;
  }

  // Subtle precision brush reticle rendered directly in shader (zero extra canvas!)
  if (pres.opts.w > 0.5) {
    let aspect = f32(W) / f32(H);
    let diff = (in.uv - pres.cursor.xy) * vec2<f32>(aspect, 1.0);
    let dist = length(diff);
    let rad = pres.cursor.z;
    let ring = smoothstep(0.004, 0.0012, abs(dist - rad));
    let dotC = smoothstep(0.004, 0.001, dist);
    col += (pres.cursorCol.rgb * 0.8 + vec3<f32>(0.45)) * (ring * 0.65 + dotC * 0.5);
  }

  col *= pres.opts.x;
  let mapped = acesToneMap(col);
  let srgb = pow(max(mapped, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
`;
//# sourceMappingURL=present.js.map