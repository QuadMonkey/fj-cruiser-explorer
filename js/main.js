// Loading, component state, camera, interaction and the on-demand render loop.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TrackballOrbitControls } from './TrackballOrbitControls.js';
import { createStage, createMaterial } from './scene.js';
import { createPicker, idAt } from './picking.js';
import { createLabels } from './labels.js';
import { createMotions } from './motions.js';
import { createRide, tyreDiameter } from './ride.js';
import { createCustomise } from './custom.js';
import { createLights } from './lights.js';
import { createLightControls } from './light-controls.js';
import { createCompare } from './compare.js';
import { createDirectory, createInfoPanel, sheets } from './ui.js';

const $ = (id) => document.getElementById(id);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const api = window.FJ = {};
let resolveReady, rejectReady;
api.ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
api.ready.catch(() => {}); // the error screen reports it

const VIEWS = {
  'three-quarter': [0.68, 0.24, 0.72],
  front: [0, 0, 1],
  rear: [0, 0, -1],
  left: [1, 0, 0],
  right: [-1, 0, 0],
  top: [0, 1, 0],
  underneath: [0, -1, 0],
};
// Loaded in this order; the first is shown before the others are fetched.
const MODELS = [['exterior', 'Body and glass'], ['wheels', 'Wheels and tyres'], ['chassis', 'Chassis and suspension'],
  ['interior', 'Interior'], ['engine_lite', 'Engine'], ['engine_bay', 'Engine bay'],
  ['accessories', 'Accessories']];
// Hub faces in scene units (100 mm); the right side is turned to face outwards, the spare backwards.
const HUBS = [[8.17, 4.01, 13.45, 0], [8.17, 4.01, -13.45, 0], [-8.17, 4.01, 13.45, Math.PI], [-8.17, 4.01, -13.45, Math.PI]];
const SPARE = [0.49, 11.18, -23.0, Math.PI / 2];

function fallbackName(id) {
  const words = id.replace(/_l$/, ', left').replace(/_r$/, ', right').replaceAll('_', ' ');
  return words[0].toUpperCase() + words.slice(1);
}

// Outermost vertex in 26 directions: a few points that bound a part far tighter than its box.
const DIRECTIONS = [];
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) DIRECTIONS.push(new THREE.Vector3(x, y, z).normalize());
function hull(meshes) {
  const best = DIRECTIONS.map(() => -Infinity);
  const points = DIRECTIONS.map(() => new THREE.Vector3());
  const v = new THREE.Vector3();
  for (const mesh of meshes) {
    const { index, attributes: { position } } = mesh.geometry;
    for (let i = 0; i < (index ? index.count : position.count); i++) {
      v.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      for (let k = 0; k < 26; k++) {
        const d = v.dot(DIRECTIONS[k]);
        if (d > best[k]) { best[k] = d; points[k].copy(v); }
      }
    }
  }
  return points;
}

function fail(message, help) {
  $('loading-screen').hidden = true;
  $('error-screen').hidden = false;
  $('error-message').textContent = message;
  $('error-help').textContent = help;
}
$('error-retry').addEventListener('click', () => location.reload());

function progress(fraction, message) {
  const percent = Math.round(fraction * 100);
  $('loading-progress').style.width = `${percent}%`;
  $('loading-percent').textContent = `${percent}%`;
  $('loading-progress').parentElement.setAttribute('aria-valuenow', String(percent));
  if (message) $('loading-message').textContent = message;
}

async function request(url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw Object.assign(new Error(`${url} returned HTTP ${response.status}`), { status: response.status });
  return response;
}

async function download(url, onFraction) {
  const response = await request(url);
  const total = Number(response.headers.get('Content-Length'));
  if (!total || !response.body) return response.arrayBuffer();
  const chunks = [];
  let loaded = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onFraction(Math.min(1, loaded / total));
  }
  return new Blob(chunks).arrayBuffer();
}

// A missing or damaged file costs only its own parts.
async function loadModel(name, onFraction = () => {}) {
  try {
    const buffer = await download(`assets/${name}.glb`, onFraction);
    return (await new GLTFLoader().parseAsync(buffer, 'assets/')).scene;
  } catch (error) {
    console.warn(`${name}.glb not loaded: ${error.message}`);
    return null;
  }
}

async function start() {
  let stage;
  try {
    stage = createStage($('viewport'));
  } catch (error) {
    console.warn(error);
    rejectReady(error);
    return fail('This browser could not start WebGL 2, which the 3D view needs.',
      'Update the browser, turn hardware acceleration on in its settings, then try again.');
  }
  progress(0.02, 'Reading component data');
  let data = {};
  try {
    data = await (await request('assets/components.json')).json();
  } catch (error) {
    console.warn(`components.json not loaded: ${error.message}`);
  }
  data ||= {};
  try {
    data.config = await (await request('assets/config.json')).json();
  } catch (error) {
    console.warn(`config.json not loaded: ${error.message}`);
  }
  progress(0.05, 'Loading the body');
  const first = await loadModel(MODELS[0][0], (f) => progress(0.05 + f * 0.9));
  await run(stage, data, first);
}

async function run(stage, data, first) {
  const { renderer, scene, camera, composer, outline } = stage;
  const canvas = renderer.domElement;

  // ---- parts: one per top-level GLB node, described by components.json where it can be
  const described = new Map((data.components || []).map((d) => [d.id, d]));
  const categories = [...(data.categories || [])];
  const parts = [];
  const byId = new Map();
  const config = data.config || {};
  const paint = { paint: '#C9B78F', paint_roof: '#C9B78F' };
  let metallic = false, tint = null;
  const ride = createRide(config.ride);
  let fittedAccessories = new Set(), replaced = new Set(), carrier = false, covered = true;
  let syncLightAvailability = () => {};
  const tintParts = new RegExp(config.tintParts || '(?!)');
  let fitted = { wheel: 'wheel_20_alloy', tyre: 'tyre_245_60r20' };

  // Give the meshes of one copy this part's own materials, and remember what bounds it.
  function addInstance(part, object) {
    part.node.add(object);
    object.updateMatrixWorld(true);
    const meshes = [];
    object.traverse((mesh) => {
      if (!mesh.isMesh) return;
      const source = mesh.userData.source ||= mesh.material;
      let material = part.byName.get(source.name);
      if (!material) {
        material = createMaterial(source.name, source);
        if (part.data.id === 'grille' && source.name === 'badge_silver') Object.assign(material, { metalness: 0.6, roughness: 0.38 });
        if (part.data.id.startsWith('exhaust_') && source.name === 'stainless') material.userData.baseColor.set(0xb8babd);
        if (paint[source.name]) material.userData.baseColor.set(paint[source.name]);
        part.byName.set(source.name, material);
        dress(part, material);
      }
      mesh.material = mesh.userData.material = material;
      mesh.castShadow = mesh.receiveShadow = !material.transparent;
      meshes.push(mesh);
    });
    const points = hull(meshes);
    part.meshes.push(...meshes);
    part.instances.push({ object, hull: points, box: new THREE.Box3().setFromPoints(points) });
  }

  // Paint finish and window tint for one material.
  function dress(part, material) {
    const { userData, name } = material;
    if (paint[name]) userData.baseColor.set(paint[name]);
    if (name === 'paint' || name === 'paint_roof') {
      const flake = metallic && (name === 'paint' || paint.paint_roof === paint.paint);
      material.metalness = flake ? 0.52 : 0;
      material.roughness = flake ? 0.31 : 0.42;
    }
    if (tintParts.test(part.data.id) && (name === 'glass' || name === 'glass_dark')) {
      userData.factory ??= userData.base.opacity;
      userData.base.opacity = tint?.[name] ?? userData.factory;
    }
  }

  // Which parts the chosen accessories add or take away.
  const accessoryParts = () => new Set((config.accessories || []).flatMap((a) => a.parts));
  function fitParts() {
    if (!custom) return;
    const optional = accessoryParts();
    for (const part of parts) {
      const id = part.data.id;
      if (/^(wheel|tyre)_/.test(id)) {
        // always shown
      } else if (id === 'spare_cover') {
        part.fitted = !replaced.has(id) && covered;
      } else {
        part.fitted = !replaced.has(id) && (fittedAccessories.has(id) || (!optional.has(id) && part.file !== 'accessories'));
      }
    }
  }

  function addModel(model, file, label) {
    for (const source of model ? [...model.children] : []) {
      const id = source.name;
      // wheels.glb holds spares of everything; the brake discs are already in chassis.glb
      if (byId.has(id) || (file === 'wheels' && id.startsWith('brake_'))) continue;
      const d = { category: file, ...described.get(id), id };
      d.name ||= fallbackName(id);
      if (!categories.some((c) => c.id === d.category)) categories.push({ id: d.category, name: d.category === file ? label : fallbackName(d.category) });
      const part = { data: d, file, node: new THREE.Group(), byName: new Map(), meshes: [], instances: [], shown: true, ghosted: false, fitted: file !== 'wheels' && file !== 'accessories', template: source };
      scene.add(part.node);
      if (file !== 'wheels') addInstance(part, source);
      parts.push(part);
      byId.set(id, part);
    }
  }

  // Swap the rim and tyre on all four hubs and the spare.
  // The spare clears the bumper below it and whatever holds it, at any tyre size (metres / 10, viewer axes).
  function spareAt(tyreId) {
    const [width] = byId.get(tyreId).data.id.match(/\d+/), radius = tyreDiameter(config.tyres.find((t) => t.id === tyreId).size) / 2;
    covered = radius < 405; // the cover is made for the factory sizes
    return carrier ? [0.49, Math.max(1170, radius + 765) / 100, -(2222 + width / 2) / 100, SPARE[3]]
      : [SPARE[0], SPARE[1] + Math.max(0, radius - 402) / 100, SPARE[2] - Math.max(0, (width - 265) / 2) / 100, SPARE[3]];
  }
  function setWheels(wheelId, tyreId) {
    if (!byId.get(wheelId)?.data.id.startsWith('wheel_') || !byId.get(tyreId)?.data.id.startsWith('tyre_')) return false;
    fitted = { wheel: wheelId, tyre: tyreId };
    for (const part of parts) {
      if (!/^(wheel|tyre)_/.test(part.data.id)) continue;
      part.node.clear();
      part.meshes.length = part.instances.length = 0;
      part.fitted = part.data.id === wheelId || part.data.id === tyreId;
      if (!part.fitted) continue;
      for (const [x, y, z, turn] of [...HUBS, spareAt(tyreId)]) {
        const copy = part.template.clone(); // shares geometry
        copy.userData = {};
        copy.traverse((mesh) => { if (mesh.isMesh) mesh.userData = { source: mesh.userData.source || mesh.material }; });
        copy.position.set(x, y, z);
        copy.rotation.set(0, turn, 0);
        addInstance(part, copy);
      }
    }
    motions.apply();
    fitParts();
    if (selected && !selected.fitted) select(null);
    return true;
  }

  // Exploded view: parts move along their `explode` vector, the outer panels first.
  const OUTER = new Set(['body', 'doors', 'glass', 'lights', 'trim', 'accessories', 'wheels']);
  const apart = { value: 0, goal: 0, follow: false };
  let reach = 0;
  function shift(part, i) {
    const vector = part.data.explode;
    if (!vector || !apart.value) return null;
    const t = THREE.MathUtils.smoothstep(apart.value, OUTER.has(part.data.category) ? 0 : 0.4, OUTER.has(part.data.category) ? 0.6 : 1);
    let [x, y, z] = vector;
    if (/^(wheel|tyre)_/.test(part.data.id)) {
      // one part, five copies: each leaves its own side, the spare backwards
      if (i === 4) [x, z] = [0, -Math.abs(x)];
      else x = Math.sign(HUBS[i][0]) * Math.abs(x);
    }
    return [x * t, y * t, z * t];
  }
  const motions = createMotions(data.config?.motions, byId, parts, reduced, () => { renderer.shadowMap.needsUpdate = true; drawMotions(); labelsDirty = true; syncOpen(); requestRender(); }, ride, shift);
  const picker = createPicker(renderer, scene, camera, parts);
  const hidden = new Set();
  const ghost = new Set();
  let autoGhost = new Set();
  let isolated = null, selected = null, hovered = null;
  let revealed = false;
  let labelsOn = false, labelsDirty = false, labelsAt = 0;
  let touched = false; // the user has moved the camera: do not reframe behind their back
  let width = 1, height = 1;
  let shape = 1.15; // width / height of the model as last framed
  const offset = { x: 0, y: 0 }; // screen shift of the view centre, into the uncovered area
  let pointer = null;
  addModel(first, ...MODELS[0]);

  // ---- bounds
  const boundsBox = new THREE.Box3();
  // Refreshed as models arrive; a stand-in of vehicle size if none of them do.
  const home = new THREE.Sphere(new THREE.Vector3(0, 9, 0), 27);
  function measure() {
    boundsBox.makeEmpty();
    for (const part of parts) if (part.fitted) for (const i of part.instances) boundsBox.union(i.box);
    if (!boundsBox.isEmpty()) boundsBox.getBoundingSphere(home);
  }
  // Screen space each side of the free viewing area is covered by interface.
  function insets() {
    // On phones the panels are bottom sheets, and the vehicle stays above them.
    if (sheets.matches) {
      const sheet = lightsOpen() ? $('light-panel') : customOpen() ? $('custom-panel') : $('info-panel').classList.contains('is-open') ? $('info-panel') : document.querySelector('.control-dock');
      return { left: 0, right: 0, top: 70, bottom: height - sheet.offsetTop };
    }
    const dir = $('directory'), panel = $('info-panel');
    return {
      left: dir.classList.contains('is-collapsed') ? 0 : dir.offsetWidth + 24,
      right: Math.max(lightsOpen() ? $('light-panel').offsetWidth + 24 : 0, panel.classList.contains('is-open') ? panel.offsetWidth + 24 : 0, customOpen() ? $('custom-panel').offsetWidth + 24 : 0),
      top: 24, bottom: 84,
    };
  }
  const lightsOpen = () => $('light-panel').classList.contains('is-open');
  const customOpen = () => $('custom-panel').classList.contains('is-open');
  function freeTan(fill = 0.8) {
    if (compare?.active) {
      const [pane] = compare.panes(width, height), tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / pane.h;
      return { x: tan * pane.w * fill * 1.05, y: tan * (pane.h - 48) * fill };
    }
    const i = insets(), tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / height;
    // Side panels are left out here: the lens zoom in tick() makes room for them.
    return { x: tan * width * fill, y: tan * Math.max(200, height - i.top - i.bottom) * fill };
  }
  const fitDistance = (radius) => {
    const t = freeTan(1);
    return radius / Math.sin(Math.atan(Math.min(t.x, t.y)));
  };

  // Target and distance that centre the visible parts, seen along `direction`, in the free area.
  function framing(direction, up) {
    const d = direction.clone().normalize();
    const r = new THREE.Vector3().crossVectors(up, d).normalize();
    const u = new THREE.Vector3().crossVectors(d, r);
    const points = [];
    if (compare?.active) points.push(...compare.points);
    else for (const part of parts) if (part.shown) for (const i of part.instances) points.push(...(i.moved ? i.hull.map((p) => p.clone().applyMatrix4(i.moved)) : i.hull));
    if (!points.length) return { center: home.center.clone(), distance: fitDistance(home.radius), aspect: 1 };
    const center = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
    const limit = freeTan();
    const p = new THREE.Vector3();
    let distance = 0, aspect = 1;
    for (let pass = 0; pass < 4; pass++) {
      distance = 0;
      for (const point of points) {
        p.subVectors(point, center);
        distance = Math.max(distance, p.dot(d) + Math.abs(p.dot(r)) / limit.x, p.dot(d) + Math.abs(p.dot(u)) / limit.y);
      }
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const point of points) {
        p.subVectors(point, center);
        const depth = distance - p.dot(d), x = p.dot(r) / depth, y = p.dot(u) / depth;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      center.addScaledVector(r, (x0 + x1) / 2 * distance).addScaledVector(u, (y0 + y1) / 2 * distance);
      aspect = (x1 - x0) / (y1 - y0);
    }
    return { center, distance, aspect };
  }

  function frameModel(direction, up, duration) {
    const frame = framing(direction, up);
    shape = frame.aspect;
    controls.moveTo(direction.clone().normalize().multiplyScalar(frame.distance).add(frame.center), frame.center, up, duration);
  }

  // ---- render loop: frames only happen when something asks for one
  let frame = 0, last = 0, late = 0, counting = false, level = 0, settle = 0, frames = 0;
  // One picture quality, moving or still, so nothing blurs and sharpens. It only ever steps down, on slow graphics.
  const RATIOS = [1.5, 1.25, 1, 0.8];
  const ratio = () => Math.min(devicePixelRatio || 1, RATIOS[level]);
  api.ready.then(() => { counting = true; }, () => {}); // loading stutters say nothing about the graphics
  function requestRender() {
    if (!frame) frame = requestAnimationFrame(tick);
  }
  const controls = new TrackballOrbitControls(camera, canvas, requestRender, reduced);
  function labelArea() {
    const dir = $('directory'), info = lightsOpen() ? $('light-panel') : customOpen() ? $('custom-panel') : $('info-panel');
    return {
      left: dir.classList.contains('is-collapsed') ? 16 : dir.offsetLeft + dir.offsetWidth + 12,
      right: info.classList.contains('is-open') && !sheets.matches ? info.offsetLeft - 12 : width - 16,
      top: 80, bottom: height - 90,
    };
  }

  function tick(now) {
    frame = 0;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    const interval = now - last;
    last = now;
    let busy = !inside && (controls.update(now) || controls.moving);
    if (motions.update(now)) renderer.shadowMap.needsUpdate = busy = labelsDirty = true;
    if (apart.value !== apart.goal) {
      apart.value = reduced ? apart.goal : apart.value + THREE.MathUtils.clamp(apart.goal - apart.value, -dt * 1.2, dt * 1.2);
      motions.apply();
      renderer.shadowMap.needsUpdate = true;
      if (apart.follow) {
        const { direction, up } = controls.heading;
        controls.cancelAnimation();
        frameModel(direction, up, 0);
      }
      if (apart.value === apart.goal && selected && revealed) { // other parts are in the way now
        autoGhost = fromPose(camera.position, controls.target, camera.up, () => occluders(selected));
        refresh();
      }
      busy = labelsDirty = true;
    }

    const comparing = compare?.active;
    const pane = comparing ? compare.panes(width, height)[0] : undefined;
    const aspect = pane ? pane.w / pane.h : width / height;
    if (camera.aspect !== aspect) { camera.aspect = aspect; camera.updateProjectionMatrix(); }

    const inset = comparing ? { left: 0, right: 0, top: 0, bottom: 0 } : insets();
    for (const [axis, goal] of [['x', Math.round((inset.left - inset.right) / 2)], ['y', Math.round((inset.top - inset.bottom) / 2)]]) {
      if (goal === offset[axis]) continue;
      offset[axis] = reduced || Math.abs(goal - offset[axis]) < 1 ? goal : offset[axis] + (goal - offset[axis]) * (1 - Math.exp(-dt * 12));
      busy = labelsDirty = true;
    }
    // Narrow the lens when open panels leave less width than the model needs at full height.
    const room = (free) => Math.min(1, free / (Math.max(200, height - inset.top - inset.bottom) * shape * 1.02));
    const zoom = inside || comparing ? 1 : room(width - inset.left - inset.right) / room(width);
    if (zoom !== camera.zoom) {
      camera.zoom = reduced || Math.abs(zoom - camera.zoom) < 0.002 ? zoom : camera.zoom + (zoom - camera.zoom) * (1 - Math.exp(-dt * 12));
      busy = labelsDirty = true;
    }
    scene.background.offset.set(-offset.x / width, offset.y / height);
    if (inside) {
      camera.position.fromArray(inside.seat.eye).y += ride.body;
      camera.rotation.set(inside.pitch, inside.yaw, 0, 'YXZ');
      camera.updateMatrixWorld();
      camera.near = 0.3;
      camera.far = 300;
    } else {
      const distance = camera.position.distanceTo(controls.target);
      const span = home.radius;
      camera.near = Math.max(0.5, distance - span * 2.5 - apart.value * reach);
      camera.far = distance + span * 3 + apart.value * reach;
    }
    if (comparing) camera.setViewOffset(pane.w, pane.h, 0, -20, pane.w, pane.h); // below the build list at the top of each side
    else camera.setViewOffset(width, height, -offset.x, -offset.y, width, height);

    if (busy && counting && interval < 200) late = Math.max(0, late + (interval > 26 ? 1 : -2));
    if (late > 30 && // a second or so of steadily slow frames, not a stutter
       level < RATIOS.length - 1) {
      const now = ratio();
      while (level < RATIOS.length - 1 && ratio() === now) level++;
      late = 0;
    }
    stage.setQuality(ratio(), true, width, height, pane);
    renderer.info.reset();
    if (comparing) compare.render(renderer, composer, width, height);
    else composer.render();
    frames++;

    if (labelsOn && (labelsDirty || busy) && (now - labelsAt > 110 || !busy)) {
      labels.update(picker.map(width, height), width, height, labelArea(), selected);
      labelsAt = now;
      labelsDirty = false;
    }
    if (pointer && !controls.isDragging) {
      const part = picker.pick(pointer.x, pointer.y, width, height, offset);
      setHover(part, pointer);
      pointer = null;
    }
    if (busy) {
      clearTimeout(settle);
      settle = setTimeout(() => { labelsDirty = true; requestRender(); }, 160);
      requestRender();
    } else {
      last = 0;
    }
  }

  // ---- visibility and materials
  const GHOST = { transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.NormalBlending };
  // Have the graphics driver build every material, solid and ghosted, in the background. Otherwise the first click freezes.
  function warmUp() {
    const materials = parts.flatMap((part) => [...part.byName.values()]);
    renderer.setRenderTarget(composer.passes[0].target); // materials are built for the target they are drawn to
    for (const look of [() => GHOST, (material) => material.userData.base]) {
      for (const material of materials) { Object.assign(material, look(material)); material.needsUpdate = true; }
      renderer.compile(scene, camera);
    }
    renderer.setRenderTarget(null);
    refresh();
  }

  function refresh() {
    for (const part of parts) {
      const id = part.data.id;
      part.shown = part.fitted && !hidden.has(id) && (!isolated || isolated === part);
      part.ghosted = ghost.has(id) || autoGhost.has(id);
      if (part.node.visible !== part.shown) renderer.shadowMap.needsUpdate = true;
      part.node.visible = part.shown;
      const isSelected = part === selected;
      const isHovered = part === hovered;
      const dim = selected && !isSelected && !part.ghosted ? 0.72 : 1;
      for (const material of part.byName.values()) {
        material.color.copy(material.userData.baseColor).multiplyScalar(dim);
        material.emissive.setRGB(0.1, 0.42, 0.39).multiplyScalar(isSelected ? 0.045 : isHovered ? 0.05 : 0).add(material.userData.glow);
        material.userData.rim.value = isSelected ? 0.22 : isHovered ? 0.3 : 0;
        const look = part.ghosted ? GHOST : material.userData.base;
        if (material.opacity !== look.opacity || material.transparent !== look.transparent) {
          renderer.shadowMap.needsUpdate = true;
          Object.assign(material, look);
          material.needsUpdate = true;
        }
      }
      for (const mesh of part.meshes) {
        mesh.castShadow = !part.ghosted && !mesh.material.transparent;
        isSelected ? mesh.layers.enable(1) : mesh.layers.disable(1);
      }
    }
    outline.active = !!selected?.shown;
    directory?.update(selected, hovered);
    if (selected) info.pressed(isolated === selected, !selected.shown, ghost.has(selected.data.id));
    labelsDirty = true;
    requestRender();
  }

  function setHover(part, at) {
    const tooltip = $('tooltip');
    canvas.classList.toggle('is-hovering', !!part && !!at);
    tooltip.hidden = !part || !at;
    if (part && at) {
      tooltip.textContent = part.data.name;
      tooltip.style.left = `${Math.min(at.x + 14, width - tooltip.offsetWidth - 8)}px`;
      tooltip.style.top = `${Math.min(at.y + 16, height - tooltip.offsetHeight - 8)}px`;
    }
    if (part !== hovered) { hovered = part; refresh(); }
  }

  // Whatever covers an internal part (casings first, then other internals), seen from the destination camera.
  function occluders(part) {
    const found = new Set();
    const own = picker.map(width, height, (p) => p === part);
    const id = parts.indexOf(part) + 1;
    const total = own.data.filter((v, i) => i % 4 === 0 && v === id).length;
    for (let pass = 0; pass < 8 && total; pass++) {
      const map = picker.map(width, height, (p) => p === part || (p.shown && !ghost.has(p.data.id) && !found.has(p.data.id)));
      const count = new Map();
      let covered = 0;
      for (let i = 0; i < own.data.length; i += 4) {
        if (own.data[i] !== id || map.data[i] === id) continue;
        const other = parts[map.data[i] - 1];
        if (!other) continue;
        covered++;
        count.set(other.data.id, (count.get(other.data.id) || 0) + 1);
      }
      if (covered < total * (found.size ? 0.12 : 0.4)) break;
      for (const [other, n] of count) if (n > total * 0.02) found.add(other);
    }
    return found;
  }

  // Run fn with the camera where it is heading, then put it back.
  function fromPose(position, target, up, fn) {
    const saved = [camera.position.clone(), camera.quaternion.clone(), camera.near, camera.far];
    camera.position.copy(position);
    const oldUp = camera.up.clone();
    camera.up.copy(up);
    camera.lookAt(target);
    camera.near = 0.05;
    camera.far = 1000;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const result = fn();
    camera.up.copy(oldUp);
    camera.position.copy(saved[0]);
    camera.quaternion.copy(saved[1]);
    camera.near = saved[2];
    camera.far = saved[3];
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return result;
  }

  // A part with several copies (wheels) is focused on the copy nearest the camera.
  function focusPose(part) {
    const now = (i) => (i.moved ? i.box.clone().applyMatrix4(i.moved) : i.box);
    const near = (i) => now(i).getCenter(new THREE.Vector3()).distanceTo(camera.position);
    const sphere = now(part.instances.reduce((a, b) => (near(b) < near(a) ? b : a))).getBoundingSphere(new THREE.Sphere());
    const distance = THREE.MathUtils.clamp(fitDistance(sphere.radius) * 1.2, home.radius * 0.3, controls.maxDistance);
    const direction = camera.position.clone().sub(controls.target).normalize();
    return { position: sphere.center.clone().addScaledVector(direction, distance), target: sphere.center };
  }

  // reveal: chosen from a list rather than clicked, so whatever covers it goes see-through.
  function select(id, { focus = false, reveal = false } = {}) {
    const part = id ? byId.get(id) : null;
    if (id && !part?.fitted) return false;
    if (!part && $('info-panel').contains(document.activeElement)) canvas.focus({ preventScroll: true }); // the panel is about to go
    selected = part;
    revealed = reveal;
    autoGhost = new Set();
    if (part) {
      hidden.delete(id);
      ghost.delete(id);
      if (isolated && isolated !== part) isolated = null;
    }
    if (part && lightsOpen()) setLights(false);
    if (part && customOpen()) setCustom(false);
    info.show(part);
    syncOpen();
    refresh();
    if (part) {
      directory.reveal(part);
      if (focus) leaveInside();
      const pose = focus ? focusPose(part) : { position: camera.position, target: controls.target };
      if (reveal) {
        autoGhost = fromPose(pose.position, pose.target, camera.up, () => occluders(part));
        refresh();
      }
      if (focus) { touched = true; $('view-select').value = ''; controls.moveTo(pose.position, pose.target, camera.up, 650); }
    }
    $('status').textContent = part ? `Selected ${part.data.name}` : 'Selection cleared';
    return true;
  }

  const openMotion = () => {
    const m = selected && motions.forPart(selected.data.id);
    return m && !m.hidden && !m.signed ? m : null;
  };
  function syncOpen() { info?.openable(openMotion()); }

  // ---- inside view: the camera stays at a seat and only turns; the wheel changes the field of view
  let inside = null, studioMode = 'day';
  function setExposure() {
    const night = studioMode === 'night', inspection = studioMode === 'inspection';
    scene.background = stage.backgrounds[Number(night)];
    scene.environmentIntensity = (inside ? 1.75 : 1) * (night ? 0.225 : inspection ? 0.82 : 0.68);
    stage.key.intensity = night ? 0.06 : inspection ? 0.82 : 0.64;
  }
  setExposure();
  const OUTSIDE_FOV = camera.fov;
  function enterInside(seat) {
    if (!inside) controls.moveTo(camera.position.clone(), controls.target.clone(), camera.up.clone(), 0); // stop any glide
    inside = { seat, yaw: Math.PI, pitch: -0.08 };
    setExposure(); // eyes adjust to the cabin
    $('app').classList.add('is-inside');
    controls.enabled = false;
    camera.fov = width < height ? 85 : 62;
    camera.updateProjectionMatrix();
    touched = true;
    $('view-select').value = `inside-${seat.id}`;
    canvas.setAttribute('aria-label', 'View from inside. Arrow keys look around, plus and minus change how wide the view is, R goes back outside.');
    requestRender();
  }
  function leaveInside() {
    if (!inside) return;
    inside = null;
    setExposure();
    $('app').classList.remove('is-inside');
    controls.enabled = true;
    camera.fov = OUTSIDE_FOV;
    camera.position.copy(outsidePose.position);
    camera.quaternion.copy(outsidePose.quaternion);
    camera.up.copy(outsidePose.up);
    camera.updateProjectionMatrix();
    canvas.setAttribute('aria-label', 'Vehicle model. Arrow keys rotate, plus and minus zoom, R resets.');
    requestRender();
  }
  const outsidePose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), up: new THREE.Vector3() };
  function look(dx, dy) {
    inside.yaw += dx;
    inside.pitch = THREE.MathUtils.clamp(inside.pitch + dy, -1.45, 1.45);
    requestRender();
  }
  function widen(factor) {
    camera.fov = THREE.MathUtils.clamp(camera.fov * factor, 30, 95);
    camera.updateProjectionMatrix();
    requestRender();
  }

  function focusOn(part) {
    leaveInside();
    const pose = focusPose(part);
    controls.moveTo(pose.position, pose.target, camera.up, 650);
  }

  function view(name, duration = 700) {
    const seat = config.seats?.find((s) => `inside-${s.id}` === name);
    if (seat) {
      if (!inside) {
        outsidePose.position.copy(camera.position);
        outsidePose.quaternion.copy(camera.quaternion);
        outsidePose.up.copy(camera.up);
      }
      enterInside(seat);
      return true;
    }
    const preset = VIEWS[name];
    if (!preset) return false;
    leaveInside();
    // Seen from above or below, the length runs across a wide screen and up a tall one.
    const up = Math.abs(preset[1]) === 1 ? (width > height ? [1, 0, 0] : [0, 0, 1]) : [0, 1, 0];
    frameModel(new THREE.Vector3(...preset).normalize(), new THREE.Vector3(...up), duration);
    $('view-select').value = name;
    touched = false;
    return true;
  }

  function showAll() {
    hidden.clear();
    ghost.clear();
    autoGhost.clear();
    isolated = null;
    refresh();
  }

  function setLabels(on) {
    labelsOn = on;
    labelsDirty = true;
    $('labels-toggle').setAttribute('aria-pressed', String(on));
    if (!on) labels.update(null);
    requestRender();
  }

  function setDirectory(open) {
    if (open && sheets.matches && lightsOpen()) setLights(false);
    $('directory').classList.toggle('is-collapsed', !open);
    $('directory').inert = !open;
    $('directory-toggle').classList.toggle('is-visible', !open);
    $('directory-toggle').setAttribute('aria-expanded', String(open));
    labelsDirty = true;
    requestRender();
  }

  // Redraw the vehicle for one build.
  function applyState(state) {
    const entry = config.paints.find((p) => p.id === state.paint);
    const body = entry?.hex || state.paint;
    const roof = state.roof === 'body' ? body : state.roof === 'white' ? config.roofWhite : state.roof;
    Object.assign(paint, { paint: body, paint_roof: roof, trim_beige: body });
    metallic = !!entry?.metallic;
    tint = config.tints.find((t) => t.id === state.tint)?.opacity;
    for (const part of parts) for (const material of part.byName.values()) dress(part, material);
    const size = config.tyres.find((t) => t.id === state.tyre).size;
    ride.set(state.lift, (tyreDiameter(size) - config.numbers.factoryTyre) / 2);
    const chosen = config.accessories.filter((a) => state.accessories.includes(a.id));
    fittedAccessories = new Set(chosen.flatMap((a) => a.parts));
    replaced = new Set(chosen.flatMap((a) => a.replaces || []));
    const moved = carrier !== chosen.some((a) => a.carriesSpare);
    if (moved) { carrier = !carrier; motions.hang(4, carrier ? 'rear_carrier' : 'rear_door'); }
    motions.limit((config.tyres.find((t) => t.id === state.tyre).lock ?? 30) / 30);
    const wheels = `${state.wheel} ${state.tyre}`;
    const listed = parts.map((p) => p.fitted).join();
    if ((moved || wheels !== `${fitted.wheel} ${fitted.tyre}`) && byId.has(state.wheel) && byId.has(state.tyre)) setWheels(state.wheel, state.tyre);
    fitParts();
    syncLightAvailability();
    renderer.shadowMap.needsUpdate = true;
    motions.refit();
    motions.apply();
    drawMotions();
    if (selected && !selected.fitted) select(null);
    measure();
    if (listed !== parts.map((p) => p.fitted).join()) directory = createDirectory(categories, parts, actions);
    refresh();
  }
  function setLights(open) {
    if (open) {
      setCustom(false);
      select(null);
      if (sheets.matches) setDirectory(false);
    }
    const panel = $('light-panel');
    panel.classList.toggle('is-open', open);
    panel.setAttribute('aria-hidden', String(!open));
    panel.inert = !open;
    $('lights-toggle').setAttribute('aria-expanded', String(open));
    if (open) $('light-close').focus({ preventScroll: true });
    labelsDirty = true;
    requestRender();
  }
  function setCustom(open) {
    if (open) setLights(false);
    const panel = $('custom-panel');
    if (open && selected) select(null);
    if (open) info.show(null);
    panel.classList.toggle('is-open', open);
    panel.setAttribute('aria-hidden', String(!open));
    panel.inert = !open;
    $('custom-toggle').setAttribute('aria-expanded', String(open));
    if (open) custom.render();
    labelsDirty = true;
    requestRender();
  }
  let custom = null, compare = null;
  function setExplode(goal, follow = true) {
    if (follow) leaveInside();
    apart.goal = THREE.MathUtils.clamp(goal, 0, 1);
    apart.follow = follow;
    $('explode-range').value = Math.round(apart.goal * 100);
    requestRender();
  }
  function setCompare(open, a, b) {
    if (open) {
      setLights(false); select(null); setCustom(false); setLabels(false); setDirectory(false); leaveInside(); showAll();
      setExplode(0, false);
      apart.value = 0;
      motions.apply();
    }
    $('app').classList.toggle('is-comparing', open);
    for (const id of ['compare-panel', 'compare-a', 'compare-b']) $(id).hidden = !open;
    controls.centreZoom = open;
    setHover(null, null);
    if (open) {
      compare.open(a, b);
      applyState(custom.state);
      placePicks();
      view('three-quarter', 0);
      $('compare-a').focus({ preventScroll: true });
    } else {
      compare.close();
      refresh();
      view('three-quarter', 0);
      $('compare-toggle').focus({ preventScroll: true });
    }
  }
  function placePicks() {
    compare.panes(width, height).forEach((pane, i) => {
      const pick = $(i ? 'compare-b' : 'compare-a');
      pick.style.left = `${pane.x + 12}px`;
      pick.style.top = `${pane.y + 12}px`;
    });
  }
  function startCustomise() {
    custom = createCustomise(config, {
      box: $('custom-body'), apply: applyState, has: (id) => byId.has(id),
      say: (text) => { $('status').textContent = text; },
    });
    compare = createCompare({
      scene, parts, config, has: (id) => byId.has(id), show: applyState,
      entries: () => [...config.presets.map((p) => ({ id: p.id, name: p.name, state: p.state })),
        { id: 'current', name: 'Current build', state: custom.state },
        ...custom.builds.map((b, i) => ({ id: `saved-${i}`, name: b.name, state: b.state }))],
    });
    $('custom-toggle').hidden = $('compare-toggle').hidden = false;
    applyState(custom.state);
  }

  const reset = () => {
    select(null);
    showAll();
    // Frame the closed-up vehicle, then let the parts travel home while the camera does.
    const was = apart.value;
    if (was) { apart.value = 0; motions.apply(); }
    view('three-quarter');
    if (was) { apart.value = was; motions.apply(); }
    setExplode(0, false);
  };

  const actions = {
    choose(id) {
      if (sheets.matches) setDirectory(false);
      select(id, { focus: true, reveal: true });
    },
    hover(id) { setHover(id ? byId.get(id) : null, null); },
    setHidden(ids, hide) {
      for (const id of ids) hide ? hidden.add(id) : hidden.delete(id);
      if (!hide) isolated = null;
      refresh();
    },
  };
  let directory;
  const info = createInfoPanel(categories, byId, actions);
  const labels = createLabels($('labels'), $('leaders'), parts, (id) => select(id));

  // ---- interface events
  $('wordmark').addEventListener('click', () => {
    setLights(false);
    setCustom(false);
    select(null);
    info.showVehicle(data.vehicle || {});
    requestRender();
  });
  $('info-close').addEventListener('click', () => select(null));
  $('action-focus').addEventListener('click', () => selected && focusOn(selected));
  $('action-isolate').addEventListener('click', () => {
    isolated = isolated === selected ? null : selected;
    if (isolated) hidden.delete(selected.data.id);
    refresh();
    if (isolated) focusOn(selected);
  });
  $('action-hide').addEventListener('click', () => {
    if (isolated === selected) isolated = null;
    actions.setHidden([selected.data.id], selected.shown);
  });
  $('action-seethrough').addEventListener('click', () => {
    const id = selected.data.id;
    ghost.has(id) ? ghost.delete(id) : ghost.add(id);
    refresh();
  });
  $('show-all').addEventListener('click', showAll);
  $('lights-toggle').onclick = () => setLights(!lightsOpen());
  $('light-close').onclick = () => { setLights(false); $('lights-toggle').focus(); };
  $('custom-toggle').addEventListener('click', () => {
    setCustom(!customOpen());
    if (customOpen()) $('custom-close').focus({ preventScroll: true });
  });
  $('compare-toggle').addEventListener('click', () => setCompare(true));
  $('compare-close').addEventListener('click', () => setCompare(false));
  $('compare-reset').addEventListener('click', () => view('three-quarter'));
  for (const id of ['compare-a', 'compare-b']) $(id).addEventListener('change', () => {
    compare.update();
    applyState(custom.state);
    requestRender();
  });
  $('explode-range').addEventListener('input', (e) => setExplode(e.target.value / 100));
  $('custom-close').addEventListener('click', () => { setCustom(false); $('custom-toggle').focus(); });
  $('action-open').addEventListener('click', () => { const m = openMotion(); if (m) motions.set(m.id, m.goal ? 0 : 1); });
  for (const seat of config.seats || []) $('view-select').add(new Option(seat.name, `inside-${seat.id}`));
  $('directory-close').addEventListener('click', () => { setDirectory(false); $('directory-toggle').focus(); });
  $('directory-toggle').addEventListener('click', () => setDirectory($('directory').classList.contains('is-collapsed')));
  $('view-select').addEventListener('change', (e) => view(e.target.value));
  $('labels-toggle').addEventListener('click', () => setLabels(!labelsOn));
  $('reset-view').addEventListener('click', reset);
  $('help-button').addEventListener('click', () => $('help-dialog').showModal());
  $('help-close').addEventListener('click', () => $('help-dialog').close());
  controls.addEventListener('start', () => { touched = true; setHover(null, null); });
  canvas.addEventListener('wheel', (e) => {
    touched = true;
    if (!inside) return;
    e.preventDefault();
    widen(Math.exp(THREE.MathUtils.clamp(e.deltaY, -240, 240) * 0.001));
  }, { passive: false });
  // Inside: dragging turns the view, two fingers change its width.
  const fingers = new Map();
  let spread = 0;
  canvas.addEventListener('pointerdown', (e) => { if (inside) { try { canvas.setPointerCapture(e.pointerId); } catch {} fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); spread = 0; } });
  canvas.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId);
    if (!inside || !was) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size > 1) {
      const [a, b] = fingers.values();
      const next = Math.hypot(a.x - b.x, a.y - b.y);
      if (spread && next) widen(spread / next);
      spread = next;
    } else {
      const k = THREE.MathUtils.degToRad(camera.fov) / height;
      look((e.clientX - was.x) * k, (e.clientY - was.y) * k);
    }
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, (e) => fingers.delete(e.pointerId));

  // ---- pointer: hover, click (not drag), double-click
  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pickAt = (at) => picker.pick(at.x, at.y, width, height, offset);
  let press = null;
  canvas.addEventListener('pointerdown', (e) => {
    document.activeElement?.blur(); // so arrow keys drive the camera again, without a focus ring on the canvas
    press = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY, moved: false } : null;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (compare?.active) return;
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > (e.pointerType === 'touch' ? 10 : 5)) { press.moved = true; $('view-select').value = ''; }
    if (e.pointerType === 'mouse' && !e.buttons) { pointer = local(e); requestRender(); }
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!compare?.active && press && !press.moved && e.isPrimary && e.button === 0) select(pickAt(local(e))?.data.id ?? null);
    press = null;
  });
  canvas.addEventListener('pointerleave', () => { pointer = null; setHover(null, null); });
  canvas.addEventListener('dblclick', (e) => {
    const part = !compare?.active && pickAt(local(e));
    if (part) select(part.data.id, { focus: true });
  });

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || $('help-dialog').open) return;
    if (e.key === 'Escape') {
      if (compare?.active) return setCompare(false);
      if (lightsOpen()) return $('light-close').click();
      if (customOpen()) { setCustom(false); return $('custom-toggle').focus(); }
      return void select(null);
    }
    if (e.target.closest?.('input, select, textarea')) return;
    if (inside) {
      const looks = { ArrowLeft: () => look(0.1, 0), ArrowRight: () => look(-0.1, 0), ArrowUp: () => look(0, 0.1), ArrowDown: () => look(0, -0.1),
        '+': () => widen(0.9), '=': () => widen(0.9), '-': () => widen(1.1), r: reset, R: reset };
      if (looks[e.key]) { e.preventDefault(); looks[e.key](); }
      return;
    }
    const step = 0.13;
    const keys = {
      ArrowLeft: () => controls.rotateBy(-step, 0), ArrowRight: () => controls.rotateBy(step, 0),
      ArrowUp: () => controls.rotateBy(0, -step), ArrowDown: () => controls.rotateBy(0, step),
      '+': () => controls.zoomBy(0.85), '=': () => controls.zoomBy(0.85), '-': () => controls.zoomBy(1.18),
      r: reset, R: reset,
    };
    if (compare?.active) keys.r = keys.R = () => view('three-quarter');
    if (keys[e.key]) {
      e.preventDefault();
      if (!'rR'.includes(e.key)) touched = true;
      keys[e.key]();
    }
  });

  function resize() {
    width = Math.max(1, $('viewport').clientWidth);
    height = Math.max(1, $('viewport').clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    labelsDirty = true;
    level = late = 0;
    $('app').style.setProperty('--dock', `${height - document.querySelector('.control-dock').offsetTop + 8 || 110}px`);
    if (compare?.active) {
      placePicks();
      if (!touched) view('three-quarter', 0);
      return requestRender();
    }
    // Still on a preset view: fit it to the new shape.
    if (directory && !touched && VIEWS[$('view-select').value]) view($('view-select').value, 0);
    requestRender();
  }
  new ResizeObserver(resize).observe($('viewport'));
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    fail('The graphics context was lost.', 'Close other heavy 3D pages, then try again.');
  });

  // ---- opening parts
  function drawMotions() {
    const box = $('open-list');
    if ([...box.querySelectorAll('input')].map((i) => i.dataset.motion).join() !== motions.list().map((m) => m.id).join()) {
      box.replaceChildren(...motions.list().map((m) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.dataset.motion = m.id;
        if (m.signed) Object.assign(input, { type: 'range', min: -1, max: 1, step: 0.05, oninput: () => motions.set(m.id, -input.value) });
        else Object.assign(input, { type: 'checkbox', onchange: () => motions.set(m.id, input.checked ? 1 : 0) });
        label.append(input, m.name);
        return label;
      }));
    }
    for (const input of box.querySelectorAll('input')) {
      const { goal } = motions.get(input.dataset.motion);
      if (input.type === 'range') input.value = -goal; else input.checked = !!goal;
    }
  }
  $('open-all').onclick = () => motions.all(1);
  $('close-all').onclick = () => { motions.all(0); motions.set('steering', 0); };

  // A model has arrived: list it, and reframe if the user has not moved the camera.
  function arrived() {
    renderer.shadowMap.needsUpdate = true;
    fitParts();
    motions.apply();
    drawMotions();
    measure();
    const exploding = parts.filter((p) => p.data.explode);
    reach = Math.max(0, ...exploding.map((p) => Math.hypot(...p.data.explode)));
    $('explode-control').hidden = !exploding.length;
    controls.maxDistance = home.radius * 40;
    controls.minDistance = home.radius * 0.12;
    directory = createDirectory(categories, parts, actions);
    refresh();
    if (!touched) view($('view-select').value || 'three-quarter', 0);
  }
  const painted = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));

  // ---- test interface
  Object.assign(api, {
    open: (id, amount = 1) => (id === 'all' ? motions.all(amount) : motions.set(id, amount)),
    view,
    select: (id) => select(id, { focus: true, reveal: true }),
    // Put the camera anywhere (viewer units), for screenshots.
    pose(position, target) { touched = true; controls.moveTo(new THREE.Vector3(...position), new THREE.Vector3(...target), new THREE.Vector3(0, 1, 0), 0); },
    // x, y in CSS pixels from the canvas corner; returns a component id or null.
    pick: (x, y) => pickAt({ x, y })?.data.id ?? null,
    setPaint(hex, roofHex = hex) {
      Object.assign(paint, { paint: hex, paint_roof: roofHex });
      for (const part of parts) for (const [name, material] of part.byName) if (paint[name]) material.userData.baseColor.set(paint[name]);
      refresh();
    },
    setWheels(wheelId, tyreId) {
      if (!setWheels(wheelId, tyreId)) return false;
      arrived();
      return true;
    },
    setBuild: (patch) => { custom.change(patch); return custom.state; },
    saveBuild: (name) => custom.save(name),
    importBuilds: (text) => custom.importText(text),
    customise: setCustom,
    explode: (amount) => setExplode(amount),
    compare: (open = true, a, b) => setCompare(open, a, b),
    camera: () => [...camera.position.toArray(), ...camera.quaternion.toArray()].map((v) => Math.round(v * 1000) / 1000),
    // Where every copy of every part is, for checking that the exploded view closes exactly.
    placed: () => parts.flatMap((p) => p.instances.map((i) => i.object.matrix.elements.join())),
    // Time for one full-quality frame while turning, ms: draws `count` frames and waits for the graphics card.
    quality: () => ratio(),
    // How many points of a 480-wide picture each part covers, and where (CSS pixels). For the see-through test.
    seen() {
      const { w, h, data } = picker.map(width, height), found = {};
      for (let p = 0; p < w * h; p++) {
        const part = parts[idAt(data, p) - 1];
        if (part) (found[part.data.id] ??= { n: 0, x: Math.round((p % w) / w * width), y: Math.round((1 - ((p / w) | 0) / h) * height) }).n++;
      }
      return found;
    },
    bench(count = 60) {
      const gl = renderer.getContext(), pixel = new Uint8Array(4);
      const wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const pane = compare?.active ? compare.panes(width, height)[0] : undefined;
      stage.setQuality(ratio(), true, width, height, pane);
      const target = controls.target, from = camera.position.clone();
      const draw = (k) => {
        if (!inside) {
          camera.position.copy(from).sub(target).applyAxisAngle(camera.up, k * 0.1).add(target);
          camera.lookAt(target);
        }
        renderer.info.reset();
        if (pane) compare.render(renderer, composer, width, height);
        else composer.render();
        wait();
      };
      draw(0);
      const start = performance.now();
      for (let k = 1; k <= count; k++) draw(k);
      const ms = (performance.now() - start) / count;
      const result = { ms: Math.round(ms * 10) / 10, triangles: renderer.info.render.triangles, calls: renderer.info.render.calls };
      camera.position.copy(from);
      camera.lookAt(target);
      requestRender();
      return result;
    },
    ride: () => ({ body: ride.body * 100, joints: ride.joints() }),
    // Height of each copy's moved origin, mm.
    lifted: (id) => byId.get(id).instances.map((i) => new THREE.Vector3().applyMatrix4(i.moved).y * 100),
    parts: () => parts.map((p) => ({ id: p.data.id, name: p.data.name, fitted: p.fitted, shown: p.shown, at: p.node.children.map((c) => c.position.toArray()) })),
  });

  Object.defineProperty(api, 'build', { get: () => custom?.state });
  // Of the last frame drawn, including the few full-screen passes.
  Object.defineProperty(api, 'stats', { get: () => ({ triangles: renderer.info.render.triangles, calls: renderer.info.render.calls, fitted }) });

  resize();
  setDirectory(false);
  const inset = insets();
  offset.y = Math.round((inset.top - inset.bottom) / 2);
  arrived();
  progress(1, 'Ready');
  $('loading-screen').classList.add('is-complete');
  setTimeout(() => { $('loading-screen').hidden = true; }, 400);

  await painted();
  for (const [file, label] of MODELS.slice(1)) {
    const model = await loadModel(file);
    if (!model) continue;
    addModel(model, file, label);
    if (file === 'wheels') setWheels(fitted.wheel, fitted.tyre);
    arrived();
  }
  // After every model, so only accessories that exist are offered.
  if (config.presets) startCustomise();
  const lamps = createLights(parts, refresh);
  let timer;
  const lightControls = createLightControls((state) => {
    studioMode = state.studio;
    stage.bloom.value = Object.entries(state).some(([k,v]) => k !== 'studio' && v) ? (studioMode === 'night' ? 0.026 : 0.018) : 0;
    setExposure();
    clearInterval(timer);
    let on = true;
    lamps.apply(state, on);
    // Static signals for reduced motion. No idle render loop between flashes.
    if (!reduced && (state.left || state.right || state.hazards)) {
      timer = setInterval(() => lamps.apply(state, on = !on), 400);
    }
  });
  syncLightAvailability = () => lightControls.setAvailable(parts.filter((part) => part.fitted).map((part) => part.data.id));
  syncLightAvailability();
  $('lights-toggle').hidden = false;
  if (!parts.length) $('status').textContent = 'No model files were found.';
  await painted();
  warmUp();
  resolveReady();
}

start().catch((error) => {
  console.error(error);
  rejectReady(error);
  fail('The Explorer stopped while starting.', String(error.message || error));
});
