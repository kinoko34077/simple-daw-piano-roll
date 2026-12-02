// Product time axis, shared by editing, rendering, audio and MIDI.
export const TOTAL_BARS = 8;
export const BEATS_PER_BAR = 4;
export const STEPS_PER_BEAT = 4;
export const STEPS_PER_BAR = BEATS_PER_BAR * STEPS_PER_BEAT;
export const TOTAL_STEPS = TOTAL_BARS * STEPS_PER_BAR;
