const DEFAULTS = Object.freeze({ position: false, headlights: false, fog: false, left: false, right: false, hazards: false, brake: false, reverse: false, cabin: false });
const AUXILIARY = ['spot_lamps', 'light_bar_screen', 'light_bar_rack', 'pod_light_l', 'pod_light_r', 'roof_rounds', 'amber_pair'];
const LABELS = { spot_lamps: 'Bull bar spot lamps', light_bar_screen: 'Windscreen light bar', light_bar_rack: 'Rack light bar', pod_light_l: 'Left pillar light', pod_light_r: 'Right pillar light', roof_rounds: 'Roof round lights', amber_pair: 'Amber pair' };

export function createLightControls(onChange = () => {}) {
  const panel = document.getElementById('light-panel');
  if (!panel) throw new Error('Missing #light-panel');
  let state = { ...DEFAULTS };
  let available = [];

  const publish = () => {
    for (const input of panel.querySelectorAll('[data-light]')) input.checked = state[input.dataset.light];
    for (const button of panel.querySelectorAll('[data-studio]')) button.setAttribute('aria-pressed', String(button.dataset.studio === state.studio));
    onChange({ ...state });
  };
  const setState = (next = {}) => {
    state = { ...DEFAULTS, studio: ['day', 'night', 'inspection'].includes(next.studio) ? next.studio : state.studio || 'day', ...Object.fromEntries([...Object.keys(DEFAULTS), ...available].map((key) => [key, next[key] === true])) };
    if (state.fog) state.headlights = true;
    if (state.headlights) state.position = true;
    if (!state.position) state.headlights = state.fog = false;
    if (state.hazards) state.left = state.right = false;
    else if (state.left) state.right = false;
    else if (state.right) state.left = false;
    publish();
    return { ...state };
  };

  panel.addEventListener('change', (event) => {
    const key = event.target.dataset.light;
    if (!key) return;
    const next = { ...state, [key]: event.target.checked };
    if (key === 'position' && !next.position) next.headlights = next.fog = false;
    if (key === 'headlights' && !next.headlights) next.fog = false;
    if (key === 'left' || key === 'right') next.hazards = false;
    if (key === 'right' && next.right) next.left = false;
    setState(next);
  });
  panel.addEventListener('click', (event) => {
    const studio = event.target.closest('[data-studio]')?.dataset.studio;
    if (studio) setState({ ...state, studio });
    if (event.target.closest('#lights-reset')) reset();
  });
  function reset() { setState({ ...DEFAULTS, studio: 'day' }); }
  reset();
  function setAvailable(ids) {
    const nextAvailable = AUXILIARY.filter((id) => ids.includes(id));
    if (available.join() === nextAvailable.join()) return;
    const previous = state;
    available = nextAvailable;
    let group = panel.querySelector('#fitted-light-group');
    if (available.length) {
      if (!group) {
        group = document.createElement('fieldset'); group.id = 'fitted-light-group'; group.className = 'light-group'; group.innerHTML = '<legend>Fitted auxiliary lights</legend>';
        panel.querySelector('.light-reset').before(group);
      }
      group.querySelectorAll('label').forEach((label) => label.remove());
      for (const id of available) {
        const label = document.createElement('label'); label.className = 'light-switch';
        label.innerHTML = `<input type="checkbox" data-light="${id}"><span class="switch-copy"><strong>${LABELS[id]}</strong></span>`;
        group.append(label);
      }
    } else group?.remove();
    for (const id of AUXILIARY) delete state[id];
    for (const id of available) state[id] = previous[id] === true;
    publish();
  }
  return { reset, getState: () => ({ ...state }), setState, setAvailable };
}
