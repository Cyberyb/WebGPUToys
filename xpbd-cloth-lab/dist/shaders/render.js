import { COMPUTE_COMMON_WGSL } from './compute.js';
export const RENDER_COMMON_WGSL = /* wgsl */ `
struct RenderUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,         // xyz: eye, w: time
  baseColor: vec4<f32>,         // rgb: albedo, w: baseOpacity
  sheenColor: vec4<f32>,        // rgb: sheen, w: sheenRoughness
  transmissionColor: vec4<f32>, // rgb: subsurface/transmission, w: anisotropy
  materialParams: vec4<f32>,    // x: weaveType, y: weaveScale, z: metallic, w: restLen
  flags: vec4<u32>,             // x: W, y: H, z: sideLight(0/1) | stressView(bit1), w: colliderMode
  colliderPos: vec4<f32>,       // xyz: center, w: radius
  keyLightDir: vec4<f32>,       // xyz: dir, w: intensity
  rimLightDir: vec4<f32>,       // xyz: dir, w: intensity
  viewport: vec4<f32>,          // xy: width, height, zw: pointerNDC
};

fn acesToneMap(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn linearToSRGB(c: vec3<f32>) -> vec3<f32> {
  return pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
}
`;
export const STUDIO_BG_WGSL = COMPUTE_COMMON_WGSL + RENDER_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> ren: RenderUniforms;

struct BgOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

struct BgFragOut {
  @location(0) color: vec4<f32>,
  @builtin(frag_depth) depth: f32,
};

@vertex
fn vs_bg(@builtin(vertex_index) vid: u32) -> BgOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  var out: BgOut;
  let p = pts[vid];
  out.pos = vec4<f32>(p, 0.99999, 1.0);
  out.ndc = p;
  return out;
}

fn studioEnvironment(rd: vec3<f32>, sideLightOn: bool) -> vec3<f32> {
  // Editorial obsidian-teal studio cyclorama gradient
  let h = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
  let deep = vec3<f32>(0.025, 0.048, 0.062);
  let mid = vec3<f32>(0.075, 0.135, 0.165);
  let top = vec3<f32>(0.14, 0.215, 0.245);
  var col = mix(deep, mid, smoothstep(0.15, 0.58, h));
  col = mix(col, top, smoothstep(0.55, 0.95, h));

  // Soft studio spotlight halo behind center
  let centerGlow = pow(max(dot(rd, normalize(vec3<f32>(0.0, 0.1, -1.0))), 0.0), 4.0);
  col += vec3<f32>(0.06, 0.10, 0.12) * centerGlow;

  if (sideLightOn) {
    let rimGlow = pow(max(dot(rd, normalize(vec3<f32>(0.85, 0.25, -0.45))), 0.0), 6.0);
    col += vec3<f32>(0.12, 0.095, 0.07) * rimGlow;
  }
  return col;
}

@fragment
fn fs_bg(in: BgOut) -> BgFragOut {
  var out: BgFragOut;
  let sideLightOn = (ren.flags.z & 1u) != 0u;

  // Reconstruct world ray
  let nearClip = ren.invViewProj * vec4<f32>(in.ndc, 0.0, 1.0);
  let farClip = ren.invViewProj * vec4<f32>(in.ndc, 1.0, 1.0);
  let ro = ren.cameraPos.xyz;
  let rd = normalize(farClip.xyz / farClip.w - nearClip.xyz / nearClip.w);

  var col = studioEnvironment(rd, sideLightOn);
  // Subtle screen-space vignette
  let r2 = dot(in.ndc * vec2<f32>(1.0, 0.85), in.ndc * vec2<f32>(1.0, 0.85));
  col *= clamp(1.08 - r2 * 0.34, 0.42, 1.05);

  var bestDepth = 0.99999;

  // Studio floor plane at y = -1.635
  let floorY = -1.635;
  if (rd.y < -0.001) {
    let tFloor = (floorY - ro.y) / rd.y;
    if (tFloor > 0.1 && tFloor < 45.0) {
      let fp = ro + rd * tFloor;
      let distFromCenter = length(fp.xz);
      if (distFromCenter < 14.0) {
        let fade = exp(-distFromCenter * 0.24);
        let grid = smoothstep(0.96, 1.0, max(abs(sin(fp.x * 3.14159)), abs(sin(fp.z * 3.14159))));
        var floorCol = vec3<f32>(0.022, 0.036, 0.046) + vec3<f32>(0.018, 0.032, 0.04) * grid * 0.35;

        // Soft ambient shadow under cloth & collider
        let clothShadow = exp(-dot(fp.xz, fp.xz) * 0.55);
        floorCol *= (1.0 - clothShadow * 0.55);

        // Specular studio sheen on dark slate floor
        let reflDir = reflect(rd, vec3<f32>(0.0, 1.0, 0.0));
        let fresnel = pow(1.0 - max(dot(-rd, vec3<f32>(0.0, 1.0, 0.0)), 0.0), 4.0);
        floorCol += studioEnvironment(reflDir, sideLightOn) * fresnel * 0.38;

        col = mix(col, floorCol, fade);
        let clipF = ren.viewProj * vec4<f32>(fp, 1.0);
        bestDepth = clamp(clipF.z / clipF.w, 0.0, 0.99999);
      }
    }
  }

  // Analytical SDF Studio Collider Raymarching (exact match to physics SDF!)
  let colMode = ren.flags.w;
  if (colMode > 0u) {
    var t = 0.1;
    var hit = false;
    var hitPos = vec3<f32>(0.0);
    for (var i = 0; i < 64; i++) {
      let p = ro + rd * t;
      let d = evalColliderSDF(p, colMode, ren.colliderPos.xyz, ren.colliderPos.w);
      if (d < 0.0012) {
        hit = true;
        hitPos = p;
        break;
      }
      t += d;
      if (t > 24.0) { break; }
    }

    if (hit) {
      let n = evalColliderNormal(hitPos, colMode, ren.colliderPos.xyz, ren.colliderPos.w);
      let v = -rd;
      let lKey = normalize(ren.keyLightDir.xyz);
      let lRim = normalize(ren.rimLightDir.xyz);

      let ndl = max(dot(n, lKey), 0.0);
      let ndv = max(dot(n, v), 0.0);
      let hKey = normalize(lKey + v);
      let specKey = pow(max(dot(n, hKey), 0.0), 96.0);

      let ndlRim = max(dot(n, lRim), 0.0);
      let hRim = normalize(lRim + v);
      let specRim = pow(max(dot(n, hRim), 0.0), 64.0);

      let fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
      let refl = studioEnvironment(reflect(-v, n), sideLightOn);

      // Polished dark obsidian / smoked bronze studio sculpture material
      let obsidianBase = vec3<f32>(0.022, 0.032, 0.042);
      var surf = obsidianBase * (0.35 + 0.95 * ndl);
      surf += vec3<f32>(0.78, 0.88, 0.95) * specKey * 0.65 * ren.keyLightDir.w;
      if (sideLightOn) {
        surf += vec3<f32>(1.0, 0.82, 0.62) * (specRim * 0.9 + ndlRim * 0.14) * ren.rimLightDir.w;
      }
      surf = mix(surf, refl * 1.15, fresnel * 0.65);

      let clipH = ren.viewProj * vec4<f32>(hitPos, 1.0);
      let hitDepth = clamp(clipH.z / clipH.w, 0.0, 0.99999);
      if (hitDepth < bestDepth) {
        col = surf;
        bestDepth = hitDepth;
      }
    }
  }

  out.color = vec4<f32>(linearToSRGB(acesToneMap(col)), 1.0);
  out.depth = bestDepth;
  return out;
}
`;
export const CLOTH_RENDER_WGSL = COMPUTE_COMMON_WGSL + RENDER_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> ren: RenderUniforms;
@group(0) @binding(1) var<storage, read> positions: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> normals: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> clothState: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> edgeIntact: array<u32>;

struct ClothVertOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) state: vec4<f32>,  // x: strainX, y: strainY, z: wetness, w: char
  @location(4) fray: f32,
  @location(5) tangentX: vec3<f32>,
};

@vertex
fn vs_cloth(@builtin(vertex_index) vid: u32) -> ClothVertOut {
  var out: ClothVertOut;
  let W = ren.flags.x;
  let H = ren.flags.y;
  let quadsX = W - 1u;

  let quadIdx = vid / 6u;
  let triVert = vid % 6u;
  let qx = quadIdx % quadsX;
  let qy = quadIdx / quadsX;

  let isTri0 = triVert < 3u;

  // Check topological edge integrity for this specific triangle!
  let eDiag = edgeIntact[d2EdgeIdx(qx, qy, W, H)];
  var intact = eDiag == 1u;
  if (isTri0) {
    let eH = edgeIntact[hEdgeIdx(qx, qy, W)];
    let eV = edgeIntact[vEdgeIdx(qx, qy, W, H)];
    intact = intact && (eH == 1u) && (eV == 1u);
  } else {
    let eH = edgeIntact[hEdgeIdx(qx, qy + 1u, W)];
    let eV = edgeIntact[vEdgeIdx(qx + 1u, qy, W, H)];
    intact = intact && (eH == 1u) && (eV == 1u);
  }

  // Pick corner (vx, vy)
  var vx = qx;
  var vy = qy;
  if (triVert == 0u) { vx = qx; vy = qy; }
  else if (triVert == 1u) { vx = qx; vy = qy + 1u; }
  else if (triVert == 2u) { vx = qx + 1u; vy = qy; }
  else if (triVert == 3u) { vx = qx + 1u; vy = qy; }
  else if (triVert == 4u) { vx = qx; vy = qy + 1u; }
  else { vx = qx + 1u; vy = qy + 1u; }

  // Also cull if any corner of this triangle is completely burned away
  let c0 = clothState[vIdx(qx, qy, W)].w;
  let c1 = clothState[vIdx(qx + 1u, qy, W)].w;
  let c2 = clothState[vIdx(qx, qy + 1u, W)].w;
  let c3 = clothState[vIdx(qx + 1u, qy + 1u, W)].w;
  if (isTri0) {
    if (max(c0, max(c1, c2)) >= 0.98) { intact = false; }
  } else {
    if (max(c1, max(c2, c3)) >= 0.98) { intact = false; }
  }

  if (!intact) {
    out.clipPos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.worldPos = vec3<f32>(0.0);
    out.normal = vec3<f32>(0.0, 0.0, 1.0);
    out.uv = vec2<f32>(0.0);
    out.state = vec4<f32>(0.0);
    out.fray = 0.0;
    out.tangentX = vec3<f32>(1.0, 0.0, 0.0);
    return out;
  }

  let idx = vIdx(vx, vy, W);
  let p = positions[idx].xyz;
  let nData = normals[idx];
  let st = clothState[idx];

  // Approximate warp tangent for anisotropic silk highlights
  var tX = vec3<f32>(1.0, 0.0, 0.0);
  if (vx + 1u < W && edgeIntact[hEdgeIdx(vx, vy, W)] == 1u) {
    tX = normalize(positions[vIdx(vx + 1u, vy, W)].xyz - p + vec3<f32>(1e-5, 0.0, 0.0));
  } else if (vx > 0u && edgeIntact[hEdgeIdx(vx - 1u, vy, W)] == 1u) {
    tX = normalize(p - positions[vIdx(vx - 1u, vy, W)].xyz + vec3<f32>(1e-5, 0.0, 0.0));
  }

  out.clipPos = ren.viewProj * vec4<f32>(p, 1.0);
  out.worldPos = p;
  out.normal = nData.xyz;
  out.uv = vec2<f32>(f32(vx) / f32(W - 1u), f32(vy) / f32(H - 1u));
  out.state = st;
  out.fray = nData.w;
  out.tangentX = tX;
  return out;
}

// Estevez & Kulla (2017) Charlie Sheen NDF for realistic fabric grazing velvet/silk sheen
fn D_Charlie(roughness: f32, NoH: f32) -> f32 {
  let r = clamp(roughness, 0.08, 1.0);
  let invR = 1.0 / r;
  let cos2h = NoH * NoH;
  let sin2h = max(1.0 - cos2h, 0.0078125);
  return (2.0 + invR) * pow(sin2h, invR * 0.5) / (2.0 * 3.14159265);
}

fn V_Ashikhmin(NoV: f32, NoL: f32) -> f32 {
  return 1.0 / (4.0 * (NoL + NoV - NoL * NoV) + 1e-4);
}

fn stressHeatmap(t: f32) -> vec3<f32> {
  let x = clamp(t, 0.0, 1.0);
  let c0 = vec3<f32>(0.04, 0.16, 0.26);
  let c1 = vec3<f32>(0.06, 0.72, 0.78);
  let c2 = vec3<f32>(0.98, 0.72, 0.14);
  let c3 = vec3<f32>(1.00, 0.14, 0.22);
  if (x < 0.35) { return mix(c0, c1, x / 0.35); }
  if (x < 0.72) { return mix(c1, c2, (x - 0.35) / 0.37); }
  return mix(c2, c3, (x - 0.72) / 0.28);
}

// Returns vec4(yarnMask, heightShade, microAnisoShift, poreOpenness)
fn evalMicroWeave(uv: vec2<f32>, weaveType: f32, scale: f32, strainX: f32, strainY: f32) -> vec4<f32> {
  let p = uv * scale;
  // Filter strength via screen-space derivatives to eliminate moire!
  let fw = fwidth(p);
  let aa = clamp(1.0 - max(fw.x, fw.y) * 0.65, 0.0, 1.0);

  let warpWidth = clamp(0.42 - strainX * 0.14, 0.18, 0.48);
  let weftWidth = clamp(0.42 - strainY * 0.14, 0.18, 0.48);

  if (weaveType < 0.5) {
    // 0: Sheer fine silk/nylon mesh (strain opens micro-pores!)
    let gx = abs(fract(p.x) - 0.5);
    let gy = abs(fract(p.y) - 0.5);
    let threadX = smoothstep(warpWidth, warpWidth * 0.55, gx);
    let threadY = smoothstep(weftWidth, weftWidth * 0.55, gy);
    let thread = max(threadX, threadY);
    let crossOver = sin(p.x * 6.28318) * sin(p.y * 6.28318);
    let h = 0.5 + 0.35 * crossOver * aa;
    let pore = 1.0 - mix(0.62 - (strainX + strainY) * 0.15, thread, aa);
    return vec4<f32>(mix(0.75, thread, aa), h, crossOver * 0.25 * aa, clamp(pore, 0.0, 0.92));
  } else if (weaveType < 1.5) {
    // 1: Lush satin (long floating warp yarns -> high directional gloss)
    let cell = floor(p);
    let f = fract(p);
    let satinPattern = fract((cell.x + cell.y * 2.0) / 5.0);
    let isWarp = step(0.22, satinPattern);
    let profile = mix(sin(f.y * 3.14159), sin(f.x * 3.14159), isWarp);
    let h = mix(0.65, 0.35 + 0.65 * profile, aa);
    return vec4<f32>(1.0, h, (isWarp - 0.5) * 0.5 * aa, 0.08 + (strainX + strainY) * 0.12);
  } else if (weaveType < 2.5) {
    // 2: Plush Velvet (dense upright pile micro-texture)
    let n1 = hash31(vec3<f32>(floor(p * 2.0), 1.0));
    let h = mix(0.6, 0.42 + 0.58 * n1, aa * 0.65);
    return vec4<f32>(1.0, h, (n1 - 0.5) * 0.4 * aa, 0.02);
  } else if (weaveType < 3.5) {
    // 3: Raw Indigo Denim (3x1 bold diagonal twill)
    let diag = fract((p.x + p.y) * 0.25);
    let twill = smoothstep(0.18, 0.32, diag) * (1.0 - smoothstep(0.74, 0.88, diag));
    let ridge = 0.5 + 0.5 * sin((p.x + p.y) * 1.5708);
    let yarnVar = 0.85 + 0.15 * sin(p.x * 6.28318);
    let h = mix(0.7, (0.55 + 0.45 * ridge) * yarnVar, aa);
    // Use microAnisoShift channel to tint exposed ecru weft threads!
    return vec4<f32>(mix(0.8, twill, aa), h, (1.0 - twill) * aa, 0.01);
  } else {
    // 4: Cyber Hex/Diamond Open Metallic Mesh
    let q = p * vec2<f32>(1.0, 1.1547);
    let a = abs(fract(q.x + q.y * 0.5) - 0.5);
    let b = abs(fract(q.x - q.y * 0.5) - 0.5);
    let c = abs(fract(q.y) - 0.5);
    let wireDist = min(min(a, b), c);
    let wireWidth = clamp(0.15 - (strainX + strainY) * 0.035, 0.06, 0.18);
    let wire = smoothstep(wireWidth, wireWidth * 0.45, wireDist);
    let h = mix(0.55, 0.25 + 0.75 * wire, aa);
    let pore = 1.0 - mix(0.38, wire, aa);
    return vec4<f32>(mix(0.5, wire, aa), h, wire * aa, clamp(pore, 0.0, 0.96));
  }
}

@fragment
fn fs_cloth(in: ClothVertOut, @builtin(front_facing) isFront: bool) -> @location(0) vec4<f32> {
  let strainX = in.state.x;
  let strainY = in.state.y;
  let totalStrain = max(strainX, strainY);
  let wetness = clamp(in.state.z, 0.0, 1.0);
  let charVal = clamp(in.state.w, 0.0, 1.0);
  let fray = in.fray;

  let sideLightOn = (ren.flags.z & 1u) != 0u;
  let stressViewOn = (ren.flags.z & 2u) != 0u;
  let weaveType = ren.materialParams.x;
  let weaveScale = ren.materialParams.y;
  let metallic = ren.materialParams.z;

  // Evaluate procedural micro-weave
  let weave = evalMicroWeave(in.uv, weaveType, weaveScale, strainX, strainY);
  let yarnMask = weave.x;
  let microHeight = weave.y;
  let anisoFactor = weave.z;
  let poreOpen = weave.w;

  // Torn-edge fibrous fray silhouette: dissolve jagged polygon rim into organic warp/weft wisps!
  var frayAlpha = 1.0;
  if (fray > 0.05) {
    let strandU = sin(in.uv.x * weaveScale * 6.28318);
    let strandV = sin(in.uv.y * weaveScale * 6.28318);
    let strands = max(abs(strandU), abs(strandV));
    let nFray = hash31(vec3<f32>(floor(in.uv * weaveScale * 0.65), 3.0));
    let threshold = fray * (0.35 + 0.45 * nFray);
    if (strands < threshold * 0.82 && fray > 0.35) {
      discard;
    }
    frayAlpha = clamp(1.0 - fray * 0.35 + strands * 0.45, 0.25, 1.0);
  }

  // Open mesh transparency / cutout for Cyber Mesh when close
  if (weaveType > 3.5 && poreOpen > 0.88) {
    discard;
  }

  // Double-sided surface normal + subtle micro-weave normal perturbation
  var N = normalize(in.normal);
  if (!isFront) { N = -N; }
  let T = normalize(in.tangentX - N * dot(in.tangentX, N) + vec3<f32>(1e-5));
  let B = normalize(cross(N, T));
  N = normalize(N + (T * sin(in.uv.x * weaveScale * 6.28318) + B * sin(in.uv.y * weaveScale * 6.28318)) * 0.075 * (1.0 - wetness * 0.4));

  let V = normalize(ren.cameraPos.xyz - in.worldPos);
  let NoV = clamp(dot(N, V), 0.001, 1.0);

  // Base albedo modulated by weave pattern & denim ecru weft
  var albedo = ren.baseColor.rgb * (0.76 + 0.36 * microHeight);
  if (weaveType > 2.5 && weaveType < 3.5) {
    // Denim ecru weft showing through diagonal twill
    albedo = mix(albedo, vec3<f32>(0.58, 0.56, 0.52), anisoFactor * 0.42);
  }

  // Wetness darkens diffuse albedo physically (multiple internal reflections in wet yarn!)
  albedo = pow(max(albedo, vec3<f32>(0.002)), vec3<f32>(1.0 + wetness * 0.95));

  // Stress-driven fiber blanching / micro-tension shift
  albedo = mix(albedo, ren.sheenColor.rgb * 0.85, clamp(totalStrain * 0.22, 0.0, 0.32));

  // Thermal charring blackens fabric ahead of ember disintegration
  let charBlack = smoothstep(0.06, 0.55, charVal);
  albedo = mix(albedo, vec3<f32>(0.015, 0.012, 0.01), charBlack * 0.96);

  // Studio Lighting Setup
  let L_key = normalize(ren.keyLightDir.xyz);
  let L_rim = normalize(ren.rimLightDir.xyz);
  let L_fill = normalize(vec3<f32>(-0.72, 0.38, 0.58));
  let L_back = normalize(vec3<f32>(0.05, 0.25, -0.96));

  let keyCol = vec3<f32>(1.0, 0.96, 0.91) * ren.keyLightDir.w * 0.76;
  let rimCol = vec3<f32>(1.0, 0.84, 0.66) * ren.rimLightDir.w * select(0.16, 1.15, sideLightOn);
  let fillCol = vec3<f32>(0.34, 0.54, 0.70) * 0.36;
  let backCol = vec3<f32>(0.68, 0.84, 0.95) * 0.65;

  // Wrapped diffuse with rich sculptural fold contrast
  let wrapDiff = (max(dot(N, L_key) + 0.14, 0.0) / 1.14) * keyCol
               + (max(dot(N, L_fill) + 0.22, 0.0) / 1.22) * fillCol
               + (max(dot(N, L_rim) + 0.08, 0.0) / 1.08) * rimCol * 0.38;

  // Charlie Sheen grazing cloth BRDF (velvet/silk fuzz)
  let sheenRough = clamp(ren.sheenColor.w * (1.0 - wetness * 0.42), 0.08, 0.95);
  let H_key = normalize(L_key + V);
  let H_rim = normalize(L_rim + V);
  let NoL_key = max(dot(N, L_key), 0.0);
  let NoL_rim = max(dot(N, L_rim), 0.0);

  let sheenKey = D_Charlie(sheenRough, max(dot(N, H_key), 0.0)) * V_Ashikhmin(NoV, NoL_key) * NoL_key * keyCol;
  let sheenRim = D_Charlie(sheenRough * 0.85, max(dot(N, H_rim), 0.0)) * V_Ashikhmin(NoV, NoL_rim) * NoL_rim * rimCol;

  // Anisotropic silk / metallic highlight stretched along yarn tangent T
  let aniso = ren.transmissionColor.w;
  let ToH_key = dot(T, H_key);
  let BoH_key = dot(B, H_key);
  let specExp = mix(28.0, 140.0, 1.0 - sheenRough) * (1.0 + wetness * 1.6);
  let anisoSpecKey = pow(max(sqrt(max(0.0, 1.0 - ToH_key * ToH_key * (1.0 - aniso * 0.72) - BoH_key * BoH_key * 0.15)), 0.0), specExp) * NoL_key * keyCol;
  let ToH_rim = dot(T, H_rim);
  let anisoSpecRim = pow(max(sqrt(max(0.0, 1.0 - ToH_rim * ToH_rim * (1.0 - aniso * 0.75))), 0.0), specExp * 0.8) * NoL_rim * rimCol;

  // Backlight Subsurface Transmission (amplified by tensile strain thinning & sheer pore opening!)
  let stressThin = clamp(totalStrain * 0.85, 0.0, 0.95);
  let backScatter = pow(clamp(dot(V, -L_back), 0.0, 1.0), 2.5) * 0.85 + pow(clamp(dot(V, -L_rim), 0.0, 1.0), 3.0) * select(0.2, 0.95, sideLightOn);
  let transmitStrength = (1.0 - ren.baseColor.w * 0.65) + stressThin * 0.55 + wetness * 0.35 + poreOpen * 0.4;
  let transmission = ren.transmissionColor.rgb * backCol * backScatter * transmitStrength * (1.0 - charBlack * 0.9);

  // Fresnel grazing optical density (signature sheer stocking / organza look!)
  // Grazing angles look denser & more lustrous; head-on looks sheerer & more translucent
  let fresnel = pow(1.0 - NoV, 2.6);
  let wetSpecBoost = wetness * pow(max(dot(N, H_key), 0.0), 96.0) * 1.45;

  // Combine PBR cloth radiance
  let ambient = albedo * vec3<f32>(0.08, 0.13, 0.17);
  var sheenTint = mix(ren.sheenColor.rgb, vec3<f32>(0.95, 0.98, 1.0), wetness * 0.4 + fray * 0.35);
  sheenTint *= (1.0 - charBlack * 0.85);

  var color = ambient + albedo * wrapDiff * (1.0 - metallic * 0.55);
  color += sheenTint * (sheenKey * 0.42 + sheenRim * 0.78) * (0.45 + 0.55 * fresnel);
  color += mix(sheenTint, vec3<f32>(1.0), metallic) * (anisoSpecKey * (0.22 + metallic * 0.6) + anisoSpecRim * (0.36 + metallic * 0.72)) * (0.65 + 0.35 * yarnMask);
  color += vec3<f32>(0.85, 0.94, 1.0) * wetSpecBoost;
  color += transmission * 0.42;

  // Torn edge delicate catching-the-light micro-fiber rim
  color += sheenTint * fray * (0.22 + 0.55 * fresnel) * select(0.7, 1.25, sideLightOn);

  // Glowing HDR blackbody ember front along active burning zone!
  if (charVal > 0.04) {
    let emberBand = smoothstep(0.05, 0.32, charVal) * (1.0 - smoothstep(0.45, 0.92, charVal));
    let flicker = 0.82 + 0.28 * sin(ren.cameraPos.w * 19.0 + in.uv.x * 45.0 + in.uv.y * 37.0);
    let hotCore = pow(emberBand, 1.6) * flicker;
    let emberCol = mix(vec3<f32>(1.4, 0.22, 0.02), vec3<f32>(3.8, 1.95, 0.45), hotCore);
    color += emberCol * emberBand * 1.8;
  }

  // Optional Real-Time Stress / Strain Scientific Visualization Overlay
  if (stressViewOn) {
    let hm = stressHeatmap(totalStrain);
    color = mix(color * 0.45, hm * (0.85 + 0.35 * microHeight), 0.72);
  }

  // Physically-inspired Sheer Opacity (Fresnel thicker at edge, stress-thinned in middle!)
  var opacity = ren.baseColor.w;
  // Fresnel makes grazing silhouettes richer & darker like real organza/silk stockings
  opacity = mix(opacity * (1.0 - poreOpen * 0.55), min(0.98, opacity + 0.42), fresnel * 0.82);
  // Tensile strain visibly stretches and thins the weave!
  opacity *= clamp(1.0 - stressThin * 0.42, 0.24, 1.0);
  // Wet fabric becomes slightly more translucent on sheer cloth, slightly heavier on opaque cloth
  opacity = mix(opacity, opacity * (0.86 + 0.14 * ren.baseColor.w), wetness);
  // Apply frayed edge alpha and burned-out dissolution
  opacity *= frayAlpha * (1.0 - smoothstep(0.84, 0.98, charVal));
  opacity = clamp(opacity, 0.08, 0.995);

  let finalRgb = linearToSRGB(acesToneMap(color));
  return vec4<f32>(finalRgb, opacity);
}
`;
export const MICRO_THREADS_WGSL = COMPUTE_COMMON_WGSL + RENDER_COMMON_WGSL + /* wgsl */ `
@group(0) @binding(0) var<uniform> ren: RenderUniforms;
@group(0) @binding(1) var<storage, read> positions: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> edgeIntact: array<u32>;
@group(0) @binding(3) var<storage, read> clothState: array<vec4<f32>>;

struct ThreadOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) alpha: f32,
  @location(1) heat: f32,
};

@vertex
fn vs_threads(@builtin(vertex_index) vid: u32) -> ThreadOut {
  var out: ThreadOut;
  let W = ren.flags.x;
  let H = ren.flags.y;
  let hCount = (W - 1u) * H;

  let edgeNum = vid / 2u;
  let endPoint = vid % 2u;

  var idxA = 0u;
  var idxB = 0u;
  var eIdx = 0u;

  if (edgeNum < hCount) {
    let x = edgeNum % (W - 1u);
    let y = edgeNum / (W - 1u);
    idxA = vIdx(x, y, W);
    idxB = vIdx(x + 1u, y, W);
    eIdx = hEdgeIdx(x, y, W);
  } else {
    let vNum = edgeNum - hCount;
    let x = vNum % W;
    let y = vNum / W;
    idxA = vIdx(x, y, W);
    idxB = vIdx(x, y + 1u, W);
    eIdx = vEdgeIdx(x, y, W, H);
  }

  // Only render snapping micro-filaments across RECENTLY TORN gaps before they fully snap apart!
  if (edgeIntact[eIdx] == 1u) {
    out.clipPos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.alpha = 0.0;
    out.heat = 0.0;
    return out;
  }

  let pA = positions[idxA].xyz;
  let pB = positions[idxB].xyz;
  let dist = length(pB - pA);
  let restLen = ren.materialParams.w;

  // Elastic micro-filament visible between 1.05x and 5.2x rest length
  if (dist < restLen * 1.05 || dist > restLen * 5.2) {
    out.clipPos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.alpha = 0.0;
    out.heat = 0.0;
    return out;
  }

  let charMax = max(clothState[idxA].w, clothState[idxB].w);
  if (charMax >= 0.95) {
    out.clipPos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.alpha = 0.0;
    out.heat = 0.0;
    return out;
  }

  let p = select(pA, pB, endPoint == 1u);
  let tFade = 1.0 - smoothstep(restLen * 1.8, restLen * 5.2, dist);
  out.clipPos = ren.viewProj * vec4<f32>(p, 1.0);
  out.alpha = tFade * 0.85;
  out.heat = charMax;
  return out;
}

@fragment
fn fs_threads(in: ThreadOut) -> @location(0) vec4<f32> {
  if (in.alpha <= 0.01) { discard; }
  var col = mix(ren.sheenColor.rgb * 1.15, vec3<f32>(1.0, 0.96, 0.92), 0.35);
  if (in.heat > 0.1) {
    col = mix(col, vec3<f32>(1.8, 0.65, 0.15), clamp(in.heat * 1.5, 0.0, 1.0));
  }
  return vec4<f32>(linearToSRGB(acesToneMap(col)), in.alpha);
}
`;
//# sourceMappingURL=render.js.map