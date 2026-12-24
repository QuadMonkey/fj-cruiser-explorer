// Loading, component state, camera, interaction and the on-demand render loop.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TrackballOrbitControls } from './TrackballOrbitControls.js';
import { createStage, createMaterial } from './scene.js';
import { createPicker } from './picking.js';
import { createLabels } from './labels.js';
import { createMotions } from './motions.js';
import { createDirectory, createInfoPanel } from './ui.js';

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
const MODELS = [['exterior', 'Body and glass'], ['wheels', 'Wheels and tyres'], ['chassis', 'Chassis and suspension']];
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
  const paint = { paint: '#C9B78F', paint_roof: '#C9B78F' };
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
        if (paint[source.name]) material.userData.baseColor.set(paint[source.name]);
        part.byName.set(source.name, material);
      }
      mesh.material = mesh.userData.material = material;
      meshes.push(mesh);
    });
    const points = hull(meshes);
    part.meshes.push(...meshes);
    part.instances.push({ object, hull: points, box: new THREE.Box3().setFromPoints(points) });
  }

  function addModel(model, file, label) {
    for (const source of model ? [...model.children] : []) {
      const id = source.name;
      // wheels.glb holds spares of everything; the brake discs are already in chassis.glb
      if (byId.has(id) || (file === 'wheels' && id.startsWith('brake_'))) continue;
      const d = { category: file, ...described.get(id), id };
      d.name ||= fallbackName(id);
      if (!categories.some((c) => c.id === d.category)) categories.push({ id: d.category, name: d.category === file ? label : fallbackName(d.category) });
      const part = { data: d, node: new THREE.Group(), byName: new Map(), meshes: [], instances: [], shown: true, ghosted: false, fitted: file !== 'wheels', template: source };
      scene.add(part.node);
      if (part.fitted) addInstance(part, source);
      parts.push(part);
      byId.set(id, part);
    }
  }

  // Swap the rim and tyre on all four hubs and the spare.
  function setWheels(wheelId, tyreId) {
    if (!byId.get(wheelId)?.data.id.startsWith('wheel_') || !byId.get(tyreId)?.data.id.startsWith('tyre_')) return false;
    fitted = { wheel: wheelId, tyre: tyreId };
    for (const part of parts) {
      if (!/^(wheel|tyre)_/.test(part.data.id)) continue;
      part.node.clear();
      part.meshes.length = part.instances.length = 0;
      part.fitted = part.data.id === wheelId || part.data.id === tyreId;
      if (!part.fitted) continue;
      for (const [x, y, z, turn] of [...HUBS, SPARE]) {
        const copy = part.template.clone(); // shares geometry
        copy.userData = {};
        copy.traverse((mesh) => { if (mesh.isMesh) mesh.userData = { source: mesh.userData.source || mesh.material }; });
        copy.position.set(x, y, z);
        copy.rotation.set(0, turn, 0);
        addInstance(part, copy);
      }
    }
    motions.apply();
    if (selected && !selected.fitted) select(null);
    return true;
  }

  const motions = createMotions(data.config?.motions, byId, parts, reduced, () => { drawMotions(); labelsDirty = true; requestRender(); });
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
    for (const part of parts) for (const i of part.instances) boundsBox.union(i.box);
    if (!boundsBox.isEmpty()) boundsBox.getBoundingSphere(home);
  }
  // Screen space each side of the free viewing area is covered by interface.
  function insets() {
    if (width <= 760) return { left: 0, right: 0, top: 70, bottom: 90 };
    const dir = $('directory'), panel = $('info-panel');
    return {
      left: dir.classList.contains('is-collapsed') ? 0 : dir.offsetWidth + 24,
      right: panel.classList.contains('is-open') ? panel.offsetWidth + 24 : 0,
      top: 24, bottom: 84,
    };
  }
  function freeTan(fill = 0.8) {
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
    for (const part of parts) if (part.shown) for (const i of part.instances) points.push(...(i.moved ? i.hull.map((p) => p.clone().applyMatrix4(i.moved)) : i.hull));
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
  let frame = 0, last = 0, average = 16, slow = false, settle = 0, frames = 0;
  function requestRender() {
    if (!frame) frame = requestAnimationFrame(tick);
  }
  const controls = new TrackballOrbitControls(camera, canvas, requestRender, reduced);
  function labelArea() {
    const dir = $('directory'), info = $('info-panel');
    return {
      left: dir.classList.contains('is-collapsed') ? 16 : dir.offsetLeft + dir.offsetWidth + 12,
      right: info.classList.contains('is-open') ? info.offsetLeft - 12 : width - 16,
      top: 80, bottom: height - 90,
    };
  }

  function tick(now) {
    frame = 0;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    const interval = now - last;
    last = now;
    let busy = controls.update(now) || controls.moving;
    if (motions.update(now)) busy = labelsDirty = true;

    const inset = insets();
    for (const [axis, goal] of [['x', Math.round((inset.left - inset.right) / 2)], ['y', Math.round((inset.top - inset.bottom) / 2)]]) {
      if (goal === offset[axis]) continue;
      offset[axis] = reduced || Math.abs(goal - offset[axis]) < 1 ? goal : offset[axis] + (goal - offset[axis]) * (1 - Math.exp(-dt * 12));
      busy = labelsDirty = true;
    }
    // Narrow the lens when open panels leave less width than the model needs at full height.
    const room = (free) => Math.min(1, free / (Math.max(200, height - inset.top - inset.bottom) * shape * 1.02));
    const zoom = room(width - inset.left - inset.right) / room(width);
    if (zoom !== camera.zoom) {
      camera.zoom = reduced || Math.abs(zoom - camera.zoom) < 0.002 ? zoom : camera.zoom + (zoom - camera.zoom) * (1 - Math.exp(-dt * 12));
      busy = labelsDirty = true;
    }
    scene.background.offset.set(-offset.x / width, offset.y / height);
    const distance = camera.position.distanceTo(controls.target);
    const span = home.radius;
    camera.near = Math.max(0.5, distance - span * 2.5);
    camera.far = distance + span * 3;
    camera.setViewOffset(width, height, -offset.x, -offset.y, width, height);

    // Drop resolution and AO while moving if frames are slow; refine once still.
    if (busy && interval < 100) average += (interval - average) * 0.1;
    if (busy && average > 24) slow = true;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    stage.setQuality(busy && slow ? Math.min(ratio, 1) * 0.8 : ratio, !(busy && slow), width, height);
    renderer.info.reset();
    composer.render();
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
  function refresh() {
    for (const part of parts) {
      const id = part.data.id;
      part.shown = part.fitted && !hidden.has(id) && (!isolated || isolated === part);
      part.ghosted = ghost.has(id) || autoGhost.has(id);
      part.node.visible = part.shown;
      const isSelected = part === selected;
      const isHovered = part === hovered;
      const dim = selected && !isSelected && !part.ghosted ? 0.72 : 1;
      for (const material of part.byName.values()) {
        material.color.copy(material.userData.baseColor).multiplyScalar(dim);
        material.emissive.setRGB(0.1, 0.42, 0.39).multiplyScalar(isSelected ? 0.045 : isHovered ? 0.05 : 0);
        material.userData.rim.value = isSelected ? 0.22 : isHovered ? 0.3 : 0;
        const look = part.ghosted ? { transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.NormalBlending } : material.userData.base;
        if (material.opacity !== look.opacity || material.transparent !== look.transparent) {
          Object.assign(material, look);
          material.needsUpdate = true;
        }
      }
      for (const mesh of part.meshes) {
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
    const near = (i) => i.box.getCenter(new THREE.Vector3()).distanceTo(camera.position);
    const sphere = part.instances.reduce((a, b) => (near(b) < near(a) ? b : a)).box.getBoundingSphere(new THREE.Sphere());
    const distance = THREE.MathUtils.clamp(fitDistance(sphere.radius) * 1.2, home.radius * 0.3, controls.maxDistance);
    const direction = camera.position.clone().sub(controls.target).normalize();
    return { position: sphere.center.clone().addScaledVector(direction, distance), target: sphere.center };
  }

  // reveal: chosen from a list rather than clicked, so whatever covers it goes see-through.
  function select(id, { focus = false, reveal = false } = {}) {
    const part = id ? byId.get(id) : null;
    if (id && !part?.fitted) return false;
    selected = part;
    revealed = reveal;
    autoGhost = new Set();
    if (part) {
      hidden.delete(id);
      ghost.delete(id);
      if (isolated && isolated !== part) isolated = null;
    }
    info.show(part);
    refresh();
    if (part) {
      directory.reveal(part);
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

  function focusOn(part) {
    const pose = focusPose(part);
    controls.moveTo(pose.position, pose.target, camera.up, 650);
  }

  function view(name, duration = 700) {
    const preset = VIEWS[name];
    if (!preset) return false;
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
    $('directory').classList.toggle('is-collapsed', !open);
    $('directory').inert = !open;
    $('directory-toggle').classList.toggle('is-visible', !open);
    $('directory-toggle').setAttribute('aria-expanded', String(open));
    labelsDirty = true;
    requestRender();
  }

  const reset = () => { select(null); showAll(); view('three-quarter'); };

  const actions = {
    choose(id) {
      if (innerWidth <= 760) setDirectory(false);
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
  $('directory-close').addEventListener('click', () => { setDirectory(false); $('directory-toggle').focus(); });
  $('directory-toggle').addEventListener('click', () => setDirectory($('directory').classList.contains('is-collapsed')));
  $('view-select').addEventListener('change', (e) => view(e.target.value));
  $('labels-toggle').addEventListener('click', () => setLabels(!labelsOn));
  $('reset-view').addEventListener('click', reset);
  $('help-button').addEventListener('click', () => $('help-dialog').showModal());
  $('help-close').addEventListener('click', () => $('help-dialog').close());
  controls.addEventListener('start', () => { touched = true; setHover(null, null); });
  canvas.addEventListener('wheel', () => { touched = true; }, { passive: true });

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
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > (e.pointerType === 'touch' ? 10 : 5)) { press.moved = true; $('view-select').value = ''; }
    if (e.pointerType === 'mouse' && !e.buttons) { pointer = local(e); requestRender(); }
  });
  canvas.addEventListener('pointerup', (e) => {
    if (press && !press.moved && e.isPrimary && e.button === 0) select(pickAt(local(e))?.data.id ?? null);
    press = null;
  });
  canvas.addEventListener('pointerleave', () => { pointer = null; setHover(null, null); });
  canvas.addEventListener('dblclick', (e) => {
    const part = pickAt(local(e));
    if (part) select(part.data.id, { focus: true });
  });

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || $('help-dialog').open) return;
    if (e.key === 'Escape') return void select(null);
    if (e.target.closest?.('input, select, textarea')) return;
    const step = 0.13;
    const keys = {
      ArrowLeft: () => controls.rotateBy(-step, 0), ArrowRight: () => controls.rotateBy(step, 0),
      ArrowUp: () => controls.rotateBy(0, -step), ArrowDown: () => controls.rotateBy(0, step),
      '+': () => controls.zoomBy(0.85), '=': () => controls.zoomBy(0.85), '-': () => controls.zoomBy(1.18),
      r: reset, R: reset,
    };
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
    average = 16;
    slow = false;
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
    if (box.childElementCount !== motions.list().length) {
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
    motions.apply();
    drawMotions();
    measure();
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
    parts: () => parts.map((p) => ({ id: p.data.id, name: p.data.name, fitted: p.fitted, shown: p.shown, at: p.node.children.map((c) => c.position.toArray()) })),
  });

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
  if (!parts.length) $('status').textContent = 'No model files were found.';
  await painted();
  resolveReady();
}

start().catch((error) => {
  console.error(error);
  rejectReady(error);
  fail('The Explorer stopped while starting.', String(error.message || error));
});
