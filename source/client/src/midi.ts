// Static per-note pitch offsets encoded using MPE-style MIDI 1.0 channels.
// A single SMF track does not imply a single MIDI channel.
import type { Project } from "./project";
import { STEPS_PER_BEAT, MIDI_TICKS_PER_BEAT } from "./timeline";

const TPQ = MIDI_TICKS_PER_BEAT;
const TICKS_PER_STEP = TPQ / STEPS_PER_BEAT;
const MEMBERS = Array.from({ length: 15 }, (_, i) => i + 1); // zero-based channels 1..15
const BEND_RANGE = 200; // cents, explicitly configured with RPN 0
type Event = { tick: number; bytes: number[] };
type Voice = { channel: number; midi: number; end: number };
type Slot = { channel: number; cents: number; voices: Voice[] };

const vlq = (value: number): number[] => {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0x0fffffff)
    throw new Error("MIDIの時間範囲を超えています。");
  const out = [value & 127];
  while ((value >>>= 7) > 0) out.unshift((value & 127) | 128);
  return out;
};

export function encodeMidi(project: Pick<Project, "bpm" | "notes">): Uint8Array {
  const events: Event[] = [];
  const emit = (tick: number, ...bytes: number[]) => events.push({ tick, bytes });
  const cc = (ch: number, controller: number, value: number) =>
    emit(0, 0xb0 | ch, controller, value);
  const rpn = (ch: number, parameter: number, msb: number, lsb: number) => {
    cc(ch, 101, 0); cc(ch, 100, parameter);
    cc(ch, 6, msb); cc(ch, 38, lsb);
    cc(ch, 101, 127); cc(ch, 100, 127);
  };
  if (!Number.isFinite(project.bpm) || project.bpm <= 0) throw new Error("BPMが不正です。");
  const tempo = Math.round(60000000 / project.bpm);
  if (tempo < 1 || tempo > 0xffffff) throw new Error("MIDIのテンポ範囲を超えています。");
  emit(0, 0xff, 0x51, 3, tempo >>> 16, (tempo >>> 8) & 255, tempo & 255);
  // Lower zone manager channel 1, members 2–16. Set range after zone configuration.
  rpn(0, 6, MEMBERS.length, 0);
  rpn(0, 0, BEND_RANGE / 100, 0);
  for (const ch of MEMBERS) rpn(ch, 0, BEND_RANGE / 100, 0);

  const notes = project.notes.map(n => {
    if (!Number.isInteger(n.midi) || n.midi < 0 || n.midi > 127 ||
        !Number.isFinite(n.start) || n.start < 0 || !Number.isFinite(n.duration) || n.duration <= 0 ||
        !Number.isInteger(n.cents) || Math.abs(n.cents) > 100)
      throw new Error("書き出せないノート値があります。");
    const start = Math.round(n.start * TICKS_PER_STEP);
    const end = Math.max(start + 1, Math.round((n.start + n.duration) * TICKS_PER_STEP));
    if (end > 0x0fffffff) throw new Error("MIDIの時間範囲を超えています。");
    return { ...n, start, end };
  }).sort((a, b) => a.start - b.start);
  // Keep successful existing exports byte-for-byte compatible. Only when
  // first-fit exhausts the members, retry with compatible occupied slots
  // ordered by their latest remaining end, avoiding stranded short slots.
  // Both attempts enforce the same pitch-bend and repeated-key constraints.
  const allocate = (preferLongTail: boolean): Event[] | null => {
    const slots: Slot[] = MEMBERS.map(channel => ({ channel, cents: 0, voices: [] }));
    const assigned: Event[] = [];
    const emit = (tick: number, ...bytes: number[]) => assigned.push({ tick, bytes });
    const release = (until: number) => {
      for (const slot of slots) {
        for (const v of slot.voices) if (v.end <= until) emit(v.end, 0x80 | v.channel, v.midi, 0);
        slot.voices = slot.voices.filter(v => v.end > until);
      }
    };
    for (const n of notes) {
      release(n.start);
      let slot: Slot | undefined;
      let longest = -Infinity;
      for (const candidate of slots) {
        if (!candidate.voices.length || candidate.cents !== n.cents ||
            candidate.voices.some(v => v.midi === n.midi)) continue;
        if (!preferLongTail) { slot = candidate; break; }
        const end = candidate.voices.reduce((latest, v) => Math.max(latest, v.end), -Infinity);
        if (end > longest) { slot = candidate; longest = end; }
      }
      slot ??= slots.find(s => !s.voices.length);
      if (!slot) return null;
      if (!slot.voices.length) {
        const bend = Math.max(0, Math.min(16383, Math.round(8192 + n.cents * 8192 / BEND_RANGE)));
        emit(n.start, 0xe0 | slot.channel, bend & 127, bend >>> 7);
        slot.cents = n.cents;
      }
      emit(n.start, 0x90 | slot.channel, n.midi, 100);
      slot.voices.push({ channel: slot.channel, midi: n.midi, end: n.end });
    }
    release(Infinity);
    return assigned;
  };
  const assigned = allocate(false) ?? allocate(true);
  if (!assigned) throw new Error("現在の割当方式では音高を15チャンネルに保持して割り当てられませんでした。音の重なりを確認してください。");
  for (const event of assigned) events.push(event);
  // Stable sort preserves insertion order at equal ticks: setup, off, bend, on.
  events.sort((a, b) => a.tick - b.tick);
  const track: number[] = [];
  let last = 0;
  for (const ev of events) {
    track.push(...vlq(ev.tick - last), ...ev.bytes);
    last = ev.tick;
  }
  track.push(0, 0xff, 0x2f, 0);
  return new Uint8Array([
    0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,TPQ >>> 8,TPQ & 255,
    0x4d,0x54,0x72,0x6b,
    (track.length >>> 24) & 255,(track.length >>> 16) & 255,(track.length >>> 8) & 255,track.length & 255,
    ...track,
  ]);
}
