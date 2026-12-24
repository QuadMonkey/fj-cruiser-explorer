// Suspension height and tyre size: the body and frame rise, wheels and axle stay on the ground line,
// and every link between them is re-aimed and stretched to reach both ends.
import * as THREE from 'three';

const at = ([x, y, z]) => new THREE.Vector3(x, z, -y).multiplyScalar(0.01); // Blender mm to viewer units

export const tyreDiameter = (size) => {
  const [, width, aspect, rim] = size.match(/(\d+)\/(\d+)R(\d+)/);
  return rim * 25.4 + 2 * width * aspect / 100;
};

export function createRide(config = {}) {
  const onAxle = new Set(config.onAxle);
  const links = new Map();
  for (const link of config.links || []) {
    const side = (flip) => ({ inner: at([flip * link.inner[0], link.inner[1], link.inner[2]]), outer: at([flip * link.outer[0], link.outer[1], link.outer[2]]), follow: link.follow ?? 1, motion: link.motion });
    if (link.single) links.set(link.id, side(1));
    else { links.set(`${link.id}_l`, side(1)); links.set(`${link.id}_r`, side(-1)); }
  }
  let body = 0, wheel = 0; // how far each has risen, viewer units

  // Where the two joints of a link are now. An outer joint may instead ride on an opening part (the bonnet struts).
  function ends(link, motion) {
    const inner = link.inner.clone(), outer = link.outer.clone();
    inner.y += body;
    if (link.motion) { if (motion) outer.applyMatrix4(motion(link.motion)); outer.y += body; }
    else outer.y += wheel * link.follow + body * (1 - link.follow);
    return [inner, outer];
  }

  // World movement of copy i of a part (slot 4 is the spare, which travels with the body).
  function matrix(id, i, motion) {
    const link = links.get(id);
    if (link) {
      const [inner, outer] = ends(link, motion);
      const from = link.outer.clone().sub(link.inner), to = outer.sub(inner);
      const stretch = to.length() / from.length() - 1;
      const d = from.normalize();
      const s = (a, b) => (a === b) + stretch * d.getComponent(a) * d.getComponent(b);
      return new THREE.Matrix4().makeTranslation(inner)
        .multiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(d, to.normalize())))
        .multiply(new THREE.Matrix4().set(s(0, 0), s(0, 1), s(0, 2), 0, s(1, 0), s(1, 1), s(1, 2), 0, s(2, 0), s(2, 1), s(2, 2), 0, 0, 0, 0, 1))
        .multiply(new THREE.Matrix4().makeTranslation(link.inner.clone().negate()));
    }
    const low = onAxle.has(id) || (/^(wheel|tyre)_/.test(id) && i < 4);
    return new THREE.Matrix4().makeTranslation(0, low ? wheel : body, 0);
  }

  return {
    matrix,
    set(liftMm, riseMm) { wheel = riseMm / 100; body = (liftMm + riseMm) / 100; },
    get body() { return body; },
    // For tests: each joint as moved, and where the part's matrix actually puts it.
    joints: () => [...links].map(([id, link]) => {
      const [inner, outer] = ends(link), m = matrix(id, 0);
      return { id, miss: Math.max(link.inner.clone().applyMatrix4(m).distanceTo(inner), link.outer.clone().applyMatrix4(m).distanceTo(outer)) * 100 };
    }),
  };
}
