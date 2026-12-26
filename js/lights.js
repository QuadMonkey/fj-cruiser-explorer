import * as THREE from 'three';

const COLORS = {
  white: new THREE.Color(0xffefcf),
  red: new THREE.Color(0xff1610),
  amber: new THREE.Color(0xff8a18),
};
const AUXILIARY = new Set(['spot_lamps', 'light_bar_screen', 'light_bar_rack', 'pod_light_l', 'pod_light_r', 'roof_rounds', 'amber_pair']);

export function createLights(parts, invalidate = () => {}) {
  const reset = [];
  const liner = parts.find((p) => p.data.id === 'headliner');
  const cabin = new THREE.PointLight(0xffdfad, 0, 12);
  cabin.position.set(0, 15.2, -1.8);
  liner?.instances[0]?.object.add(cabin);
  for (const part of parts) for (const material of part.byName.values()) {
    const { glow } = material.userData;
    if (!['lens_clear', 'lens_orange', 'lens_red', 'reflector', 'bulb', 'plate_white',
      'gauge_text', 'gauge_needle', 'screen'].includes(material.name)) continue;
    reset.push([part.data.id, material.name, glow, glow.clone()]);
  }

  function apply(state = {}, blinkOn = true) {
    const position = !!(state.position || state.headlights || state.fog);
    const headlights = !!state.headlights || !!state.fog;
    const indicators = blinkOn && !!(state.left || state.right || state.hazards);
    cabin.intensity = state.cabin ? 48 : 0;
    for (const [id, name, glow, base] of reset) {
      glow.copy(base);
      const left = id.endsWith('_l'), right = id.endsWith('_r');
      const signal = indicators && (state.hazards || (left && state.left) || (right && state.right));
      let color = null, power = 0;
      if (AUXILIARY.has(id) && state[id] && ['bulb', 'reflector', 'lens_clear'].includes(name)) {
        color = id === 'amber_pair' ? COLORS.amber : COLORS.white;
        power = name === 'bulb' ? 12 : name === 'reflector' ? 1.7 : 0.18;
      } else if ((id.startsWith('headlamp_') && position) || (id.startsWith('fog_lamp_') && state.fog)) {
        color = COLORS.white;
        const intensity = id.startsWith('fog') ? 0.65 : headlights ? 1 : 0.09;
        if (name === 'bulb') power = 12 * intensity;
        if (name === 'reflector') power = 1.7 * intensity;
        if (name === 'lens_clear') power = 0.18 * intensity;
      } else if (id === 'plate_rear' && position) {
        color = COLORS.white; power = name === 'lens_clear' ? 1.2 : 0.16;
      } else if (id.startsWith('turn_lamp_front_') && name === 'lens_orange' && signal) {
        color = COLORS.amber; power = 2.2;
      } else if (id.startsWith('side_marker_') && name === 'lens_orange' && signal) {
        color = COLORS.amber; power = 1.4;
      } else if (id.startsWith('tail_lamp_') && name === 'lens_red' && (position || state.brake)) {
        color = COLORS.red; power = state.brake ? 2.1 : 0.32;
      } else if (id.startsWith('tail_lamp_') && name === 'lens_clear' && signal) {
        color = COLORS.amber; power = 2.2;
      } else if (id.startsWith('bumper_lamp_') && name === 'lens_red' && state.fog) {
        color = COLORS.red; power = 1.3;
      } else if (id.startsWith('bumper_lamp_') && name === 'lens_orange' && state.reverse) {
        color = COLORS.white; power = 1.0;
      } else if (id === 'stop_lamp_high' && name === 'lens_red' && state.brake) {
        color = COLORS.red; power = 1.35;
      } else if ((id === 'instrument_cluster' || id === 'dashboard' || id === 'centre_stack') && position && (name === 'gauge_text' || name === 'gauge_needle' || name === 'screen')) {
        color = base; power = name === 'screen' ? 1.2 : 2.2;
      } else if (id === 'headliner' && state.cabin && name === 'lens_clear') {
        color = COLORS.white; power = 1.0;
      }
      if (power) glow.copy(color || base).multiplyScalar(power);
    }
    invalidate();
  }

  return { apply };
}
