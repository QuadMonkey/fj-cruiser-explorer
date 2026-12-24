// Doors, bonnet, windows and steering, driven by config.json (Blender millimetres: -Y front, +Z up).
import * as THREE from 'three';

const vec = ([x, y, z], scale = 1) => new THREE.Vector3(x, z, -y).multiplyScalar(scale);

export function createMotions(list = [], byId, parts, reduced, changed, ride) {
  const motions = new Map(list.map((m) => [m.id, { ...m, value: 0, goal: 0, at: vec(m.pivot, 0.01), dir: vec(m.axis).normalize() }]));
  const memberOf = new Map();
  const slotOf = new Map();
  for (const m of motions.values()) {
    for (const id of m.members || []) memberOf.set(id, m);
    for (const slot of m.slots || []) slotOf.set(slot, m);
  }
  let last = 0;

  // Whole chain: a window moves in its door, and with it.
  function matrix(m) {
    const ease = Math.sign(m.value) * THREE.MathUtils.smootherstep(Math.abs(m.value), 0, 1);
    const own = new THREE.Matrix4().makeTranslation(m.at)
      .multiply(new THREE.Matrix4().makeRotationAxis(m.dir, THREE.MathUtils.degToRad(m.amount) * ease))
      .multiply(new THREE.Matrix4().makeTranslation(m.at.clone().negate()));
    return m.parent ? matrix(motions.get(m.parent)).multiply(own) : own;
  }

  // Place every part: its opening or steering movement, then the suspension height. Wheels move by hub (slot).
  function apply() {
    for (const part of parts) {
      const whole = memberOf.get(part.data.id);
      const wheel = /^(wheel|tyre)_/.test(part.data.id);
      part.instances.forEach((instance, i) => {
        const m = wheel ? slotOf.get(i) : whole;
        const object = instance.object;
        if (!instance.base) { object.updateMatrix(); instance.base = object.matrix.clone(); object.matrixAutoUpdate = false; }
        instance.moved = ride.matrix(part.data.id, i, (id) => (motions.has(id) ? matrix(motions.get(id)) : new THREE.Matrix4()));
        if (m) instance.moved.multiply(matrix(m));
        object.matrix.multiplyMatrices(instance.moved, instance.base);
        object.updateMatrixWorld(true);
      });
    }
  }

  // Which others must open first, or close first, for `m` to reach `goal`.
  function set(id, goal) {
    const m = motions.get(id);
    if (!m) return false;
    m.goal = THREE.MathUtils.clamp(goal, m.signed ? -1 : 0, 1);
    for (const other of m.with || []) motions.get(other).goal = m.goal;
    if (m.goal) for (const need of m.requires || []) set(need, 1);
    else for (const o of motions.values()) if (o.requires?.includes(id) && o.goal) set(o.id, 0);
    if (reduced) while (update(last + 50, true));
    changed();
    return true;
  }

  // One animation step; true while something is still moving.
  function update(now) {
    const dt = last ? Math.min(50, now - last) : 16;
    let busy = false;
    for (const m of motions.values()) {
      if (m.value === m.goal) continue;
      busy = true;
      const opening = Math.abs(m.goal) > Math.abs(m.value);
      if (opening && m.requires?.some((id) => motions.get(id).value < 0.45)) continue;
      if (!opening && [...motions.values()].some((o) => o.requires?.includes(m.id) && o.value > 0.3)) continue;
      const step = dt / m.duration;
      m.value = Math.abs(m.goal - m.value) <= step ? m.goal : m.value + Math.sign(m.goal - m.value) * step;
    }
    last = busy ? now : 0;
    if (busy) apply();
    return busy;
  }

  return {
    set, update, apply,
    all: (goal) => { for (const m of motions.values()) if (!m.signed && !(goal && m.id.startsWith('window'))) set(m.id, goal); },
    list: () => [...motions.values()].filter((m) => !m.hidden && m.members.some((id) => byId.has(id))),
    get: (id) => motions.get(id),
    forPart: (id) => memberOf.get(id),
  };
}
