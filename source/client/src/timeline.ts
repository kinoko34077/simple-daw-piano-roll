// Product time axis, shared by editing, rendering, audio and MIDI.
export const TOTAL_BARS = 8;
export const BEATS_PER_BAR = 4;
export const STEPS_PER_BEAT = 4;
export const STEPS_PER_BAR = BEATS_PER_BAR * STEPS_PER_BEAT;
export const TOTAL_STEPS = TOTAL_BARS * STEPS_PER_BAR;
export const BOTTOM_MIDI = 0;
export const TOP_MIDI = 119;
export const GEOMETRY_EPS = 1e-9;
export const BPM_MIN = 40;
export const BPM_MAX = 240;
