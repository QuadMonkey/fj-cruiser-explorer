const DEFAULTS = Object.freeze({ position: false, headlights: false, fog: false, left: false, right: false, hazards: false, brake: false, reverse: false, cabin: false, dim: false });

export function createLightControls(onChange = () => {}) {
  const panel = document.getElementById('light-panel');
  if (!panel) throw new Error('Missing #light-panel');
  let state = { ...DEFAULTS };

  const publish = () => {
    for (const input of panel.querySelectorAll('[data-light]')) input.checked = state[input.dataset.light];
    for (const button of panel.querySelectorAll('[data-studio]')) button.setAttribute('aria-pressed', String(button.dataset.studio === (state.dim ? 'dim' : 'bright')));
    onChange({ ...state });
  };
  const setState = (next = {}) => {
    state = { ...DEFAULTS, ...Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, next[key] === true])) };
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
    if (studio) setState({ ...state, dim: studio === 'dim' });
    if (event.target.closest('#lights-reset')) reset();
  });
  function reset() { setState(DEFAULTS); }
  reset();
  return { reset, getState: () => ({ ...state }), setState };
}
