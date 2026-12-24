// Two builds side by side (stacked on phones). Each side is a frozen copy of the meshes that shares
// the loaded shapes, so one camera and one renderer draw both and nothing is loaded twice.
import * as THREE from 'three';
import { createMaterial } from './scene.js';
import { summary } from './custom.js';
import { sheets } from './ui.js';

const $ = (id) => document.getElementById(id);

// show(state) redraws the live vehicle as that build; entries() lists what can be compared.
export function createCompare({ scene, parts, config, has, show, entries }) {
  let sides = null; // [{ group, points, state, name }]
  const materials = new Map();

  function material(source) {
    const { baseColor, base } = source.userData;
    const key = [source.name, baseColor.getHexString(), source.metalness, source.roughness, base.opacity].join();
    let copy = materials.get(key);
    if (!copy) {
      copy = createMaterial(source.name, source);
      copy.color.copy(baseColor);
      Object.assign(copy, base, { metalness: source.metalness, roughness: source.roughness });
      materials.set(key, copy);
    }
    return copy;
  }

  function snapshot({ state, name }) {
    show(state);
    const group = new THREE.Group();
    const points = [];
    for (const part of parts) {
      if (!part.fitted) continue;
      for (const instance of part.instances) {
        if (!instance.object.visible) continue;
        instance.object.traverse((mesh) => {
          if (!mesh.isMesh) return;
          const copy = new THREE.Mesh(mesh.geometry, material(mesh.userData.material));
          copy.matrixAutoUpdate = false;
          copy.matrix.copy(mesh.matrixWorld);
          group.add(copy);
        });
        points.push(...(instance.moved ? instance.hull.map((p) => p.clone().applyMatrix4(instance.moved)) : instance.hull));
      }
    }
    scene.add(group);
    return { group, points, state, name };
  }

  const clear = () => {
    for (const side of sides || []) scene.remove(side.group);
    sides = null;
  };

  function table() {
    const [a, b] = sides.map((side) => summary(config, side.state, has));
    const rows = a.choices.map(([label, value], i) => [label, value, b.choices[i][1]]).filter(([, x, y]) => x !== y);
    // the roof-equipment line only when either side has some
    const numbers = a.numbers.map(([label, value], i) => [label, value, b.numbers[i][1]])
      .filter(([, x, y], i) => i !== 1 || x !== a.numbers[0][1] || y !== b.numbers[0][1]);
    const cell = (tag, textContent, scope) => Object.assign(document.createElement(tag), { textContent }, scope && { scope });
    const row = (cells) => { const tr = document.createElement('tr'); tr.append(...cells); return tr; };
    $('compare-table').replaceChildren(
      row([cell('td', ''), ...sides.map((s) => cell('th', s.name, 'col'))]),
      ...[...rows, ...numbers].map(([label, ...values]) => row([cell('th', label, 'row'), ...values.map((v) => cell('td', v))])),
    );
    $('compare-same').hidden = rows.length > 0;
  }

  // Rebuild both sides from the two lists.
  function update() {
    const list = entries();
    const picked = ['compare-a', 'compare-b'].map((id) => list.find((e) => e.id === $(id).value) || list[0]);
    clear();
    sides = picked.map(snapshot);
    table();
  }

  function open(a = 'factory', b = 'current') {
    const list = entries();
    for (const [id, value] of [['compare-a', a], ['compare-b', b]]) {
      $(id).replaceChildren(...list.map((e) => new Option(e.name, e.id)));
      $(id).value = value;
    }
    update();
  }

  // Panes in CSS pixels from the canvas top left, above the table.
  function panes(width, height) {
    const free = height - $('compare-panel').offsetHeight;
    const stacked = sheets.matches;
    const w = stacked ? width : Math.floor(width / 2), h = stacked ? Math.floor(free / 2) : free;
    return [{ x: 0, y: 0, w, h }, { x: stacked ? 0 : w, y: stacked ? h : 0, w, h }];
  }

  return {
    open, update, panes,
    close: clear,
    get active() { return !!sides; },
    get points() { return sides.flatMap((side) => side.points); },
    render(renderer, composer, width, height) {
      for (const part of parts) part.node.visible = false;
      renderer.setScissorTest(true);
      panes(width, height).forEach((pane, i) => {
        sides.forEach((side, k) => { side.group.visible = k === i; });
        for (const call of ['setViewport', 'setScissor']) renderer[call](pane.x, height - pane.y - pane.h, pane.w, pane.h);
        composer.render();
      });
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      for (const side of sides) side.group.visible = false; // never picked or mapped
    },
  };
}
