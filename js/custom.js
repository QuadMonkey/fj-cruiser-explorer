// Customise panel and My Builds. Every option, rule and number comes from config.json.
import { tyreDiameter } from './ride.js';

const BUILDS = 'fj-vehicle-builds';
const HEX = /^#[0-9a-f]{6}$/i;
const byId = (list, id) => list.find((item) => item.id === id);

// Any input, however damaged, to a build the rules allow. `changed` names what had to be replaced.
export function settle(config, input) {
  const base = config.presets[0].state;
  const given = input && typeof input === 'object' ? input : {};
  const changed = [];
  const take = (key, ok, fallback = base[key]) => {
    if (ok(given[key])) return given[key];
    if (given[key] !== undefined) changed.push(key);
    return fallback;
  };
  const colour = (v) => typeof v === 'string' && HEX.test(v);
  const state = {
    paint: take('paint', (v) => byId(config.paints, v) || colour(v)),
    roof: take('roof', (v) => v === 'body' || v === 'white' || colour(v)),
    wheel: take('wheel', (v) => byId(config.wheels, v)),
    lift: take('lift', (v) => config.lifts.some((l) => l.mm === v)),
    tint: take('tint', (v) => byId(config.tints, v)),
  };
  const rim = byId(config.wheels, state.wheel).rim;
  const fits = (id) => { const t = byId(config.tyres, id); return t && Number(t.size.split('R')[1]) === rim && (t.minLift || 0) <= state.lift; };
  state.tyre = take('tyre', fits, config.tyres.find((t) => fits(t.id) && !t.minLift).id);

  const wanted = take('accessories', Array.isArray);
  let chosen = [];
  for (const id of wanted) {
    const item = byId(config.accessories, id);
    const clash = item && chosen.some((other) => item.excludes?.includes(other) || byId(config.accessories, other).excludes?.includes(id));
    if (!item || clash || chosen.includes(id)) changed.push('accessories');
    else chosen.push(id);
  }
  const before = chosen.length;
  for (let last = -1; last !== chosen.length;) {
    last = chosen.length;
    chosen = chosen.filter((id) => !byId(config.accessories, id).requires?.every((need) => !chosen.includes(need)));
  }
  if (chosen.length < before || chosen.length < new Set(wanted).size) changed.push('accessories');
  state.accessories = chosen;
  return { state, changed: [...new Set(changed)] };
}

// One build in words: what was chosen, and the heights that follow from it.
export function summary(config, state, has) {
  const tyre = byId(config.tyres, state.tyre);
  const rise = (tyreDiameter(tyre.size) - config.numbers.factoryTyre) / 2;
  const extra = Math.max(0, ...config.accessories.filter((a) => state.accessories.includes(a.id) && a.parts.every(has)).map((a) => a.height || 0));
  const height = Math.round(config.numbers.height + state.lift + rise);
  const name = (list, id) => byId(list, id)?.name;
  const roof = state.roof === 'body' ? 'Same as body' : state.roof === 'white' ? 'White' : `Own colour ${state.roof}`;
  return {
    choices: [
      ['Paint', name(config.paints, state.paint) || `Own colour ${state.paint}`], ['Roof', roof],
      ['Wheels', name(config.wheels, state.wheel)], ['Tyres', tyre.size],
      ['Suspension', config.lifts.find((l) => l.mm === state.lift).name], ['Window tint', name(config.tints, state.tint)],
      ['Accessories', config.accessories.filter((a) => state.accessories.includes(a.id)).map((a) => a.name).join(', ') || 'None'],
    ],
    numbers: [
      ['Height to the roof', `${height} mm`], ['With roof equipment, about', `${height + extra} mm`],
      ['Ground clearance under rear axle', `${Math.round(config.numbers.clearance + rise)} mm`],
      ['Body and frame raised', `${Math.round(state.lift + rise)} mm`], ['Tyre diameter', `${Math.round(tyreDiameter(tyre.size))} mm`],
    ],
  };
}

// A list of named builds from stored or imported text; throws a plain-English reason.
export function readBuilds(config, text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('the file is damaged'); }
  if (data?.app !== 'fj-vehicle' || !Array.isArray(data.builds)) throw new Error('it is not a saved-builds file');
  if (data.v !== 1) throw new Error('it was made by a different version of this app');
  let repaired = 0, skipped = 0;
  const builds = [];
  for (const entry of data.builds.slice(0, 200)) {
    if (!entry || typeof entry.state !== 'object' || !entry.state) { skipped++; continue; }
    const { state, changed } = settle(config, entry.state);
    if (changed.length) repaired++;
    builds.push({ name: (typeof entry.name === 'string' && entry.name.trim().slice(0, 60)) || 'Unnamed build', state });
  }
  return { builds, repaired, skipped };
}

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const file = (builds) => JSON.stringify({ app: 'fj-vehicle', v: 1, builds });

// apply(state) redraws the vehicle; has(componentId) says whether a model was loaded.
export function createCustomise(config, { box, apply, has, say }) {
  let state = settle(config, {}).state;
  let builds = [];
  let message = '';
  let undo = null; // the state before a choice that changed something else too
  let draft = '';

  try {
    const stored = localStorage.getItem(BUILDS);
    if (stored) {
      try {
        builds = readBuilds(config, stored).builds;
      } catch (error) {
        // Keep the unreadable text aside so saving cannot destroy it.
        localStorage.setItem(`${BUILDS}-damaged`, stored);
        message = `Your saved builds could not be read: ${error.message}. A copy has been kept.`;
      }
    }
  } catch { message = 'This browser is not letting the page store builds. Use Export to keep one.'; }

  function store() {
    try { localStorage.setItem(BUILDS, file(builds)); return true; } catch { return false; }
  }

  function set(next, note = '', back = null) {
    const settled = settle(config, next);
    state = settled.state;
    const lost = settled.changed.length && !back ? ` Changed to suit: ${settled.changed.join(', ')}.` : '';
    message = note + lost;
    undo = back;
    apply(state);
    render();
    say((message || 'Vehicle updated.').trim());
  }
  const change = (patch) => set({ ...state, ...patch });

  const accessory = (id) => byId(config.accessories, id);
  const names = (ids) => ids.map((id) => accessory(id).name).join(', ');
  // Fit an accessory with whatever it relies on; anything it cannot share the vehicle with comes off.
  function fit(list, id) {
    const item = accessory(id);
    const next = list.filter((other) => other !== id && !item.excludes?.includes(other) && !accessory(other).excludes?.includes(id));
    if (item.requires && !item.requires.some((need) => next.includes(need))) return [...fit(next, item.requires[0]), id];
    return [...next, id];
  }
  // A choice made by the user: never refused. What else had to change is said, and can be undone.
  function choose(patch, picked) {
    const before = state;
    const next = { ...state, ...patch };
    if (patch.tyre) next.lift = Math.max(state.lift, byId(config.tyres, patch.tyre).minLift || 0);
    const after = settle(config, next).state;
    const added = after.accessories.filter((id) => id !== picked && !before.accessories.includes(id));
    const removed = before.accessories.filter((id) => id !== picked && !after.accessories.includes(id));
    const said = [
      added.length && `Also added: ${names(added)}.`,
      removed.length && `Also taken off: ${names(removed)}.`,
      patch.lift === undefined && after.lift !== before.lift && `Also raised to the ${byId(config.lifts.map((l) => ({ ...l, id: l.mm })), after.lift).name}, which these tyres need.`,
      !patch.tyre && after.tyre !== before.tyre && `Tyres changed to ${byId(config.tyres, after.tyre).size}, to suit.`,
    ].filter(Boolean).join(' ');
    set(after, said, said ? before : null);
  }

  function unique(name) {
    let result = name;
    for (let n = 2; builds.some((b) => b.name === result); n++) result = `${name} (${n})`;
    return result;
  }

  function save(name) {
    builds.push({ name: unique(name.trim().slice(0, 60) || `Build ${builds.length + 1}`), state: structuredClone(state) });
    draft = '';
    undo = null;
    message = store() ? `Saved "${builds.at(-1).name}".` : 'Could not save in this browser. Use Export to keep it.';
    render();
    say(message);
  }

  function importText(text) {
    undo = null;
    try {
      const { builds: added, repaired, skipped } = readBuilds(config, text);
      for (const build of added) builds.push({ ...build, name: unique(build.name) });
      store();
      message = `Imported ${added.length} build${added.length === 1 ? '' : 's'}.`
        + (repaired ? ` ${repaired} had settings that were not valid; factory settings were used for those.` : '')
        + (skipped ? ` ${skipped} could not be read.` : '');
    } catch (error) {
      message = `Nothing was imported: ${error.message}.`;
    }
    render();
    say(message);
  }

  function exportFile() {
    const list = builds.length ? builds : [{ name: 'My build', state }];
    const link = el('a', { href: URL.createObjectURL(new Blob([file(list)], { type: 'application/json' })), download: 'fj-cruiser-builds.json' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  const section = (title, ...children) => el('fieldset', { className: 'info-section' }, el('legend', { textContent: title }), ...children);
  const note = (textContent) => el('p', { className: 'option-note', textContent });
  const button = (id, textContent, onclick, label) => {
    const node = el('button', { id, type: 'button', className: 'action-button', textContent, onclick });
    if (label) node.setAttribute('aria-label', label);
    return node;
  };
  function choice(type, group, value, text, checked, onchange, extra) {
    const input = el('input', { type, name: group, id: `opt-${group}-${value}`, value, checked, onchange });
    return el('label', { className: 'option' }, input, el('span', {}, text, extra && el('small', { textContent: extra })));
  }
  const swatch = (hex) => { const node = el('i', { className: 'swatch' }); node.style.background = hex; return node; };
  const picker = (id, label, value, pick) => el('label', { className: 'option' },
    el('input', { type: 'color', id, value, oninput: (e) => apply({ ...state, ...pick(e.target.value) }), onchange: (e) => change(pick(e.target.value)) }),
    el('span', { textContent: label }));

  function render() {
    if (box.closest('[inert]')) return;
    const focused = box.contains(document.activeElement) ? document.activeElement.id : '';
    const custom = HEX.test(state.paint);
    const paint = byId(config.paints, state.paint);
    const rim = byId(config.wheels, state.wheel).rim;
    const tyre = byId(config.tyres, state.tyre);
    const diameter = tyreDiameter(tyre.size);
    const items = config.accessories.filter((a) => a.parts.every(has));
    const { numbers } = summary(config, state, has);
    const fitting = config.tyres.filter((t) => Number(t.size.split('R')[1]) === rim);
    const roofKind = HEX.test(state.roof) ? 'custom' : state.roof;
    const current = custom ? state.paint : paint.hex;

    const paintList = config.paintGroups.flatMap((group) => [
      note(group.name),
      ...config.paints.filter((p) => p.group === group.id).map((p) => {
        const label = choice('radio', 'paint', p.id, `${p.name}, code ${p.code}`, state.paint === p.id, () => change({ paint: p.id, roof: p.roof }));
        label.insertBefore(swatch(p.hex), label.lastChild);
        return label;
      }),
    ]);
    const roof = el('select', { id: 'opt-roof', onchange: (e) => change({ roof: e.target.value === 'custom' ? current : e.target.value }) },
      ...[['body', 'Same as body'], ['white', 'White (factory on standard cars)'], ['custom', 'Another colour (not factory)']]
        .map(([value, textContent]) => el('option', { value, textContent, selected: value === roofKind })));

    const name = el('input', { id: 'build-name', type: 'text', maxLength: 60, value: draft, autocomplete: 'off', oninput: (e) => { draft = e.target.value; } });
    const chooser = el('input', {
      id: 'build-file', type: 'file', accept: '.json,application/json', className: 'sr-only',
      onchange: async (e) => {
        const [picked] = e.target.files;
        if (!picked) return;
        if (picked.size > 1e6) { message = 'Nothing was imported: the file is too big.'; return render(); }
        importText(await picked.text());
      },
    });

    box.replaceChildren(
      el('div', { id: 'custom-message', hidden: !message }, el('span', { textContent: message }),
        undo && button('custom-undo', 'Undo', () => set(undo, 'Undone.'))),
      el('dl', { id: 'custom-numbers', className: 'numbers' },
        // the roof-equipment line only when there is some
        ...numbers.filter(([, v], i) => i !== 1 || v !== numbers[0][1]).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v })))),
      section('Paint', ...paintList, note('Your own colour (not a factory colour)'),
        picker('opt-paint-custom', custom ? `Custom ${state.paint}` : 'Choose a colour', current, (hex) => ({ paint: hex })),
        el('label', { className: 'option' }, el('span', { textContent: 'Roof' }), roof),
        roofKind === 'custom' && picker('opt-roof-custom', 'Roof colour', state.roof, (hex) => ({ roof: hex })),
        note('Screen colours are matched by eye from photos.')),
      section('Wheels', ...config.wheels.filter((w) => has(w.id)).map((w) => choice('radio', 'wheel', w.id, w.name, state.wheel === w.id, () => choose({ wheel: w.id })))),
      section('Tyres', note(`Only ${rim}-inch tyres fit this wheel; other rim sizes are not listed.`),
        ...fitting.filter((t) => has(t.id)).map((t) => choice('radio', 'tyre', t.id, t.size, state.tyre === t.id, () => choose({ tyre: t.id }),
          (t.minLift || 0) > state.lift ? `Also raises it by ${t.minLift} mm` : '')),
        note(tyre.warn || tyre.note || 'No rubbing expected (estimate).'),
        diameter > config.rules.spareWarnOver && note(config.rules.spareWarn)),
      section('Suspension height', ...config.lifts.map((l) => choice('radio', 'lift', l.mm, l.name, state.lift === l.mm, () => choose({ lift: l.mm }))),
        note(byId(config.lifts.map((l) => ({ ...l, id: l.mm })), state.lift).note || 'As it left the factory.')),
      section('Window tint', ...config.tints.map((t) => choice('radio', 'tint', t.id, t.name, state.tint === t.id, () => change({ tint: t.id }))), note(config.tintNote)),
      items.length ? section('Accessories', ...items.flatMap((a) => {
        const on = state.accessories.includes(a.id);
        const missing = a.requires && !a.requires.some((id) => state.accessories.includes(id));
        const why = missing ? `Also adds: ${accessory(a.requires[0]).name.toLowerCase()}` : '';
        const toggle = () => choose({ accessories: on ? state.accessories.filter((id) => id !== a.id) : fit(state.accessories, a.id) }, a.id);
        return [choice('checkbox', 'acc', a.id, a.name, on, toggle, why), on && a.note && note(a.note)];
      })) : null,
      section('My Builds',
        el('label', { className: 'option' }, el('span', { textContent: 'Name' }), name),
        button('build-save', 'Save this build', () => save(name.value)),
        el('ul', { className: 'builds' }, ...builds.map((b, i) => el('li', {},
          el('span', { textContent: b.name }),
          button(`build-open-${i}`, 'Open', () => set(b.state, `Opened "${b.name}".`), `Open ${b.name}`),
          button(`build-rename-${i}`, 'Rename', () => {
            const next = prompt('New name', b.name)?.trim().slice(0, 60);
            if (!next || next === b.name) return;
            b.name = unique(next); store(); render();
          }, `Rename ${b.name}`),
          button(`build-delete-${i}`, 'Delete', () => {
            if (!confirm(`Delete "${b.name}"?`)) return;
            builds.splice(i, 1); store(); render(); say('Build deleted.');
          }, `Delete ${b.name}`)))),
        note('Builds are kept in this browser. Clearing browser data deletes them, so export a copy to keep.'),
        el('div', { className: 'button-row' },
          button('build-export', 'Export to a file', exportFile), button('build-import', 'Import a file', () => chooser.click()),
          ...config.presets.map((p) => button(`preset-${p.id}`, p.id === 'factory' ? 'Reset to factory' : p.name, () => set(p.state, p.note || ''))),
        ), chooser),
    );
    // Rebuilding must not move a keyboard or screen-reader user.
    // A deleted build takes its button with it: fall back to the name box.
    if (focused) (document.getElementById(focused) || document.getElementById('build-name'))?.focus({ preventScroll: true });
  }

  return { set, change, save, importText, render, get state() { return state; }, get builds() { return builds; } };
}
