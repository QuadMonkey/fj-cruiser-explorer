// Renderer, studio lighting, materials and the post-processing chain.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

const coat = (rough) => ({ clearcoat: 1, clearcoatRoughness: rough });
// Adds the reflection at full strength over what is behind, which alpha only dims.
const clear = (opacity) => ({ transparent: true, opacity, depthWrite: false, forceSinglePass: true,
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
const lens = { transparent: true, opacity: 0.86, depthWrite: false, forceSinglePass: true, ...coat(0.04) };

// name: [colour, metalness, roughness, grain strength, extra MeshPhysicalMaterial params]
const MATERIALS = {
  paint: [0xc9b78f, 0, 0.49, 0, coat(0.105)],
  paint_roof: [0xc9b78f, 0, 0.49, 0, coat(0.105)],
  trim_black: [0x4a4b4c, 0, 0.55, 1],
  satin_black: [0x2c2d2e, 0, 0.4, 0],
  gloss_black: [0x08090a, 0, 0.14, 0, coat(0.06)],
  chrome: [0xe8eaec, 1, 0.06, 0],
  glass: [0x020607, 0, 0.045, 0, { ...clear(0.2), ior: 1.55 }],
  glass_dark: [0x010304, 0, 0.045, 0, { ...clear(0.87), ior: 1.55 }],
  lens_clear: [0x000000, 0, 0.04, 0, clear(0.1)],
  lens_orange: [0xe8740c, 0, 0.12, 0, lens],
  lens_red: [0x8c0a0a, 0, 0.12, 0, lens],
  reflector: [0xdfe2e4, 1, 0.16, 0],
  bulb: [0xfff6e0, 0, 0.2, 0],
  mirror: [0xf2f4f5, 1, 0.02, 0],
  plate_white: [0xe9e9e4, 0, 0.45, 0],
  badge_silver: [0xc8cbcd, 1, 0.24, 0],
  seal: [0x1c1c1d, 0, 0.75, 0.5],
  underbody: [0x2a2b2c, 0.2, 0.65, 0.5],
  wheel_silver: [0xb4b7ba, 0.85, 0.3, 0, coat(0.12)],
  wheel_dark: [0x3c3f43, 0.85, 0.36, 0, coat(0.12)],
  wheel_bronze: [0x7a5a36, 0.85, 0.36, 0, coat(0.12)],
  wheel_black: [0x0e0f10, 0.4, 0.34, 0, coat(0.15)],
  steel_wheel: [0x8d9195, 0.7, 0.42, 0],
  tyre: [0x3a3a3b, 0, 0.68, 0.8, { specularIntensity: 0.55 }],
  tyre_text: [0x5a5a5c, 0, 0.7, 0],
  brake_disc: [0x77787a, 0.9, 0.42, 0],
  cast_alu: [0xb4b7b9, 0.9, 0.46, 0.6],
  machined_alu: [0xd8dadc, 1, 0.24, 0],
  steel: [0x9a9da1, 1, 0.34, 0],
  dark_steel: [0x46494d, 0.9, 0.42, 0.5],
  stainless: [0xb2ab9f, 1, 0.32, 0],
  heatshield: [0xc0c2c1, 0.9, 0.45, 0.5],
  cast_iron: [0x4a4b50, 0.8, 0.6, 0.6],
  copper: [0xb87352, 1, 0.34, 0],
  spring_paint: [0x1b1d20, 0.2, 0.34, 0, coat(0.16)],
  black_paint: [0x101113, 0.2, 0.34, 0, coat(0.16)],
  black_plastic: [0x141516, 0, 0.45, 0.6],
  rubber: [0x262626, 0, 0.82, 0.5],
  // interior
  fabric_beige: [0xb3a07a, 0, 0.95, 1.4, { weave: true, sheen: 0.4, sheenRoughness: 0.8, sheenColor: 0xd8c9a6, specularIntensity: 0.3 }],
  vinyl_black: [0x343436, 0, 0.62, 0.6],
  plastic_dark: [0x4b4c4e, 0, 0.66, 0.7],
  plastic_grey: [0x5b5d60, 0, 0.7, 0.7],
  trim_beige: [0xc9b78f, 0.05, 0.42, 0, coat(0.1)],
  carpet: [0x2a2a2c, 0, 1, 1.5, { specularIntensity: 0.15 }],
  headliner: [0xb9b6ac, 0, 0.98, 1, { specularIntensity: 0.15 }],
  leather_black: [0x303032, 0, 0.52, 0.8],
  gauge_face: [0x0b0b0c, 0, 0.5, 0],
  gauge_text: [0xe6e6e0, 0, 0.5, 0, { glow: 0.22 }],
  gauge_needle: [0xd9481a, 0, 0.4, 0, { glow: 0.3 }],
  screen: [0x06090c, 0, 0.12, 0, { glow: 0.02, glowColor: 0x4a8fc0, ...coat(0.05) }],
  metal_satin: [0xb9babc, 1, 0.34, 0],
  belt_webbing: [0x202022, 0, 0.75, 1.3],
};

// Names not in the table (interior, later stages) keep the colour the model file gave them.
export function createMaterial(name, source) {
  const [color, metalness, roughness, grain, extra] = MATERIALS[name]
    || [source?.color ?? 0x8a8d90, source?.metalness ?? 0.3, source?.roughness ?? 0.5, 0];
  const { weave, glow, glowColor, ...physical } = extra || {};
  const material = new THREE.MeshPhysicalMaterial({ color, metalness, roughness, side: THREE.DoubleSide, ...physical });
  material.name = name;
  material.userData.glow = new THREE.Color(glow ? glowColor ?? color : 0).multiplyScalar(glow || 0);
  material.emissive.copy(material.userData.glow);
  material.userData.baseColor = material.color.clone();
  const { transparent, opacity, depthWrite, blending } = material;
  material.userData.base = { transparent, opacity, depthWrite, blending };
  const rim = material.userData.rim = { value: 0 };
  const painted = name === 'paint' || name === 'paint_roof';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRim = rim;
    let head = 'uniform float uRim;\n';
    if (grain || painted) {
      // Mesh-local position, so the pattern stays on the part. Fades out before it can shimmer.
      shader.uniforms.uGrain = { value: grain };
      shader.vertexShader = 'varying vec3 vObjPos;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;');
      head += `uniform float uGrain;
varying vec3 vObjPos;
float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
}\n`;
      head += `uniform mat3 normalMatrix;
float grainHeight(vec3 p) { return vnoise(p)${weave ? ' + 0.3 * sin(p.x * 3.5) * sin((p.y + p.z) * 3.5)' : ''}; }
`;
      if (painted) {
        // Object-space orange peel in the clear layer. Filter out subpixel detail during orbit.
        shader.fragmentShader = shader.fragmentShader.replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>
{
  float footprint = length(fwidth(vObjPos));
  float detail = 1.0 - smoothstep(0.012, 0.065, footprint);
  if (detail > 0.0) {
    vec3 p = vObjPos * 23.0;
    vec3 slope = vec3(vnoise(p), vnoise(p + 31.7), vnoise(p - 19.3)) - 0.5;
    clearcoatNormal = normalize(clearcoatNormal + normalMatrix * slope * (0.026 * detail));
    float flakes = (1.0 - smoothstep(0.003, 0.015, footprint)) * metalnessFactor;
    diffuseColor.rgb *= 1.0 + flakes * (vnoise(p * 6.0) - 0.5);
  }
}`);
      } else shader.fragmentShader = shader.fragmentShader
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float fade = 1.0 - smoothstep(0.6, 1.6, length(fwidth(vObjPos)) * 60.0);
  if (fade > 0.0) {
    // Slope measured on the part itself: screen-space derivatives would show as blocks up close.
    vec3 p = vObjPos * 60.0; const float e = 0.2;
    float h0 = grainHeight(p);
    vec3 slope = vec3(grainHeight(p + vec3(e,0,0)) - h0, grainHeight(p + vec3(0,e,0)) - h0, grainHeight(p + vec3(0,0,e)) - h0) / e;
    slope = normalMatrix * slope * (gl_FrontFacing ? 1.0 : -1.0);
    normal = normalize(normal - (slope - normal * dot(slope, normal)) * 0.2 * uGrain * fade);
  }
}`);
    }
    shader.fragmentShader = head + shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += vec3(0.17, 0.62, 0.57) * uRim * pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0);`);
  };
  material.customProgramCacheKey = () => (painted ? 'paint' : weave ? 'weave' : grain ? 'grain' : 'plain');
  return material;
}

// Car studio: dim grey room with long softboxes running the length of the vehicle (Z),
// so the body sides and roof carry long clean highlights. Fixed: reflections move as you orbit.
function studioEnvironment(renderer) {
  const scene = new THREE.Scene();
  // Bake the studio once. Graduated cards give curved panels a soft falloff
  // and a crisp edge to reflect, with a dark strip below the belt line.
  const room = new THREE.Mesh(new THREE.SphereGeometry(30, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `varying vec3 ray;
      void main() { ray = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec3 ray;
      float card(vec3 d, vec3 centre, vec2 size, float feather) {
        vec3 n = normalize(centre), u = normalize(cross(n, vec3(0,1,0))), v = cross(u,n);
        float z = dot(d,n);
        vec2 uv = vec2(dot(d,u), dot(d,v)) / max(0.001,z) / size;
        float edge = max(abs(uv.x), abs(uv.y));
        return step(0.0,z) * (1.0 - smoothstep(1.0-feather,1.0,edge)) * (0.68 + 0.32 * clamp(uv.y,-1.0,1.0));
      }
      void main() {
        vec3 d = normalize(ray);
        vec3 sky = mix(vec3(.032,.038,.05),vec3(.33,.38,.46),smoothstep(-.24,.82,d.y));
        sky += vec3(.32,.30,.28) * smoothstep(.25,1.0,-d.y);
        vec3 side = vec3(abs(d.x),d.y,d.z);
        float key = card(d,vec3(.54,.88,1),vec2(.87,.48),.65) * 3.2;
        key += card(d,vec3(-.3,.78,-1),vec2(.85,.38),.55) * 2.7;
        key += card(d,vec3(.12,1,.01),vec2(.42,1.1),.43) * 1.45;
        float strip = card(side,vec3(1,.42,-.23),vec2(1.8,.175),.38) * 3.3;
        strip += card(side,vec3(1,.005,-.12),vec2(1.75,.033),.5) * 1.65;
        strip += card(side,vec3(1,.1,.93),vec2(.12,.72),.42) * 1.1;
        gl_FragColor = vec4(sky + vec3(1,.976,.945)*key + vec3(.89,.94,1)*strip,1);
      }`,
  }));
  scene.add(room);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(scene, 0.004).texture;
  room.geometry.dispose();
  room.material.dispose();
  pmrem.dispose();
  return texture;
}

// Plain dark grey with a soft glow; main.js slides it to stay behind the vehicle.
function backdrop(dim = false) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(256, 256, 0, 256, 256, 340);
  gradient.addColorStop(0, dim ? '#39404b' : '#73777c');
  gradient.addColorStop(0.5, dim ? '#242933' : '#53575d');
  gradient.addColorStop(1, dim ? '#12151b' : '#33363b');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 512);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const QUAD_VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

// Scene render (MSAA, HalfFloat) plus a half-resolution depth-only ambient occlusion.
// GTAOPass is not part of the vendored addons, hence this small one.
class SceneAOPass extends Pass {
  constructor(scene, camera) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.ao = true;
    this.needsSwap = true;
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) });
    this.aoTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.aoMaterial = new THREE.ShaderMaterial({
      uniforms: { tDepth: { value: this.target.depthTexture }, projection: { value: new THREE.Matrix4() }, inverse: { value: new THREE.Matrix4() }, texel: { value: new THREE.Vector2() } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: `uniform sampler2D tDepth; uniform mat4 projection, inverse; uniform vec2 texel; varying vec2 vUv;
vec3 viewPos(vec2 uv) { vec4 p = inverse * vec4(vec3(uv, texture2D(tDepth, uv).x) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
void main() {
  if (texture2D(tDepth, vUv).x >= 1.0) { gl_FragColor = vec4(1.0); return; }
  vec3 p = viewPos(vUv);
  vec3 r = viewPos(vUv + vec2(texel.x, 0)) - p, l = p - viewPos(vUv - vec2(texel.x, 0));
  vec3 u = viewPos(vUv + vec2(0, texel.y)) - p, d = p - viewPos(vUv - vec2(0, texel.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  float angle = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2832;
  float radius = 1.2, occlusion = 0.0;
  float screen = radius * projection[1][1] * 0.5 / -p.z;
  for (int i = 0; i < 16; i++) {
    float k = (float(i) + 0.5) / 16.0, a = angle + float(i) * 2.3999;
    vec2 uv = vUv + vec2(cos(a) * texel.x / texel.y, sin(a)) * screen * sqrt(k);
    vec3 v = viewPos(uv) - p;
    float len = length(v);
    occlusion += max(dot(n, v / max(len, 1e-4)) - 0.08, 0.0) * (1.0 - smoothstep(radius * 0.7, radius * 1.6, len));
  }
  gl_FragColor = vec4(vec3(pow(clamp(1.0 - occlusion / 16.0 * 2.4, 0.0, 1.0), 1.6)), 1.0);
}`,
    });
    // A small highlight buffer keeps the halo tied to visible lamps, even through glass.
    this.halo = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.highlights = new THREE.ShaderMaterial({
      uniforms: { tColor: { value: this.target.texture }, texel: { value: new THREE.Vector2() } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: `uniform sampler2D tColor; uniform vec2 texel; varying vec2 vUv;
void main() {
  vec3 sum = vec3(0);
  for (int x = -2; x < 2; x++) for (int y = -2; y < 2; y++) {
    vec3 c = texture2D(tColor, vUv + (vec2(x,y) + 0.5) * texel).rgb;
    sum += min(vec3(2), c * smoothstep(0.8, 1.9, max(c.r,max(c.g,c.b))));
  }
  gl_FragColor = vec4(sum / 32.0, 1);
}`,
    });
    this.composite = new THREE.ShaderMaterial({
      uniforms: { bloom: { value: 0 }, tHalo: { value: this.halo.texture }, tColor: { value: this.target.texture }, tAO: { value: this.aoTarget.texture }, tDepth: { value: this.target.depthTexture }, nearFar: { value: new THREE.Vector2() }, texel: { value: new THREE.Vector2() }, strength: { value: 1 } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: `uniform float bloom; uniform sampler2D tHalo, tColor, tAO, tDepth; uniform vec2 texel, nearFar; uniform float strength; varying vec2 vUv;
float viewZ(vec2 uv) { return nearFar.x * nearFar.y / (nearFar.y - texture2D(tDepth, uv).x * (nearFar.y - nearFar.x)); }
void main() {
  float ao = 0.0, total = 1e-4, z = viewZ(vUv);
  for (int x = -1; x <= 2; x++) for (int y = -1; y <= 2; y++) {
    vec2 uv = vUv + (vec2(x, y) - 0.5) * texel;
    float w = 1.0 / (0.001 + abs(viewZ(uv) - z) * 30.0 / z);
    ao += texture2D(tAO, uv).r * w; total += w;
  }
  vec4 color = texture2D(tColor, vUv);
  color.rgb *= mix(1.0, ao / total, strength);
  if (bloom > 0.0) {
    vec3 glow = vec3(0);
    for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
      vec2 p = vec2(x,y);
      glow += texture2D(tHalo,vUv + p * texel * 6.0).rgb * exp(-0.36 * dot(p,p));
    }
    color.rgb += glow * bloom;
  }
  gl_FragColor = color;
}`,
    });
    this.quad = new FullScreenQuad(this.composite);
  }

  setSize(width, height) {
    this.target.setSize(width, height);
    const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
    this.aoTarget.setSize(w, h);
    this.halo.setSize(Math.max(1,w >> 2), Math.max(1,h >> 2));
    this.highlights.uniforms.texel.value.set(1 / w, 1 / h);
    this.aoMaterial.uniforms.texel.value.set(1 / w, 1 / h);
    this.composite.uniforms.texel.value.set(1 / w, 1 / h);
  }

  render(renderer, writeBuffer) {
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    this.composite.uniforms.strength.value = this.ao ? 1 : 0;
    if (this.ao) {
      this.aoMaterial.uniforms.projection.value.copy(this.camera.projectionMatrix);
      this.aoMaterial.uniforms.inverse.value.copy(this.camera.projectionMatrixInverse);
      this.quad.material = this.aoMaterial;
      renderer.setRenderTarget(this.aoTarget);
      this.quad.render(renderer);
    }
    if (this.composite.uniforms.bloom.value) {
      this.quad.material = this.highlights;
      renderer.setRenderTarget(this.halo);
      this.quad.render(renderer);
    }
    this.composite.uniforms.nearFar.value.set(this.camera.near, this.camera.far);
    this.quad.material = this.composite;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
}

// Silhouette of the meshes on layer 1 (the selected part), about 2 px wide.
class OutlinePass extends Pass {
  constructor(scene, camera) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.active = false;
    this.mask = new THREE.WebGLRenderTarget(1, 1);
    this.white = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    this.material = new THREE.ShaderMaterial({
      uniforms: { tColor: { value: null }, tMask: { value: this.mask.texture }, texel: { value: new THREE.Vector2() }, outlined: { value: 0 } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: `uniform sampler2D tColor, tMask; uniform vec2 texel; uniform float outlined; varying vec2 vUv;
void main() {
  vec4 color = texture2D(tColor, vUv);
  if (outlined > 0.5 && texture2D(tMask, vUv).r < 0.5) {
    float edge = 0.0;
    for (int i = 0; i < 8; i++) { float a = float(i) * 0.7854; edge = max(edge, texture2D(tMask, vUv + vec2(cos(a), sin(a)) * texel * 2.0).r); }
    color.rgb = mix(color.rgb, vec3(0.50, 0.88, 0.85), edge);
  }
  gl_FragColor = color;
}`,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setSize(width, height) {
    this.mask.setSize(width, height);
    this.material.uniforms.texel.value.set(1 / width, 1 / height);
  }

  render(renderer, writeBuffer, readBuffer) {
    if (this.active) {
      const { background } = this.scene, layers = this.camera.layers.mask;
      this.scene.background = null;
      this.scene.overrideMaterial = this.white;
      this.camera.layers.set(1);
      renderer.setRenderTarget(this.mask);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(this.scene, this.camera);
      this.camera.layers.mask = layers;
      this.scene.overrideMaterial = null;
      this.scene.background = background;
    }
    this.material.uniforms.outlined.value = this.active ? 1 : 0;
    this.material.uniforms.tColor.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
}

export function createStage(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps paint colours close to the chosen hex
  renderer.toneMappingExposure = 1;
  renderer.info.autoReset = false;
  container.appendChild(renderer.domElement);
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', 'Vehicle model. Arrow keys rotate, plus and minus zoom, R resets.');

  const scene = new THREE.Scene();
  const backgrounds = [backdrop(), backdrop(true)];
  scene.background = backgrounds[0];
  scene.environment = studioEnvironment(renderer);
  const key = new THREE.DirectionalLight(0xfff1de, 0.64);
  key.position.set(24, 46, 33);
  key.target.position.set(0, 9, 0);
  scene.add(key, key.target);
  renderer.shadowMap.enabled = renderer.capabilities.maxTextureSize >= 2048;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  key.castShadow = renderer.shadowMap.enabled;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -31, right: 31, top: 31, bottom: -31, near: 5, far: 108 });
  key.shadow.normalBias = 0.045;
  key.shadow.bias = -0.00025;
  key.shadow.radius = 3;
  const camera = new THREE.PerspectiveCamera(24, 1, 0.5, 1000);

  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
  const scenePass = new SceneAOPass(scene, camera);
  composer.addPass(scenePass);
  composer.addPass(new OutputPass());
  const outline = new OutlinePass(scene, camera);
  composer.addPass(outline);
  composer.addPass(new SMAAPass());

  let scale = 0;
  // pane: the size of one side when two builds are compared.
  const setQuality = (ratio, ao, width, height, pane = { w: width, h: height }) => {
    scenePass.ao = ao;
    const next = `${ratio}|${width}|${height}|${pane.w}|${pane.h}`;
    if (next === scale) return;
    scale = next;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(ratio);
    composer.setSize(pane.w, pane.h);
  };

  return { renderer, scene, camera, composer, outline, setQuality, backgrounds, key, bloom: scenePass.composite.uniforms.bloom };
}
