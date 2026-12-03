import { test, expect } from '@playwright/test';
import { encodeMidi } from '../client/src/midi.ts';

// Decode the actual SMF bytes, including absolute time, channel and bend.
function decode(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('MThd');
  expect(view.getUint16(12)).toBe(480);
  expect(view.getUint32(18)).toBe(bytes.length - 22);
  let i = 22, tick = 0;
  const readVLQ = () => { let value = 0, b; do { b = bytes[i++]; value = value * 128 + (b & 127); } while (b & 128); return value; };
  const bend = Array(16).fill(8192), active = new Map(), notes = [], controllers = [];
  let tempo;
  while (i < bytes.length) {
    tick += readVLQ();
    const status = bytes[i++];
    if (status === 255) {
      const type = bytes[i++], length = readVLQ();
      if (type === 0x51) tempo = bytes[i] * 65536 + bytes[i+1] * 256 + bytes[i+2];
      i += length;
      if (type === 47) break;
      continue;
    }
    const kind = status & 240, ch = status & 15, a = bytes[i++], b = bytes[i++];
    expect(ch).toBeGreaterThanOrEqual(0);
    if (kind === 0xb0) controllers.push([ch,a,b]);
    else if (kind === 0xe0) {
      const next = a + b * 128;
      for (const v of active.values()) if (v.ch === ch) expect(next).toBe(v.bend);
      bend[ch] = next;
    } else if (kind === 0x90) {
      const key = ch + ':' + a;
      expect(ch).toBeGreaterThan(0);
      expect(active.has(key)).toBe(false);
      active.set(key, { ch, midi:a, bend:bend[ch], start:tick });
    } else if (kind === 0x80) {
      const key = ch + ':' + a, v = active.get(key);
      expect(v).toBeDefined();
      notes.push({ ...v, end:tick, cents:(v.bend - 8192)*200/8192 });
      active.delete(key);
    } else throw Error('unexpected status '+status);
  }
  expect(active.size).toBe(0);
  return { notes, tempo, controllers };
}
const note = (midi,cents,start=0,duration=4) => ({ id:String(midi)+':'+cents+':'+start, midi,cents,start,duration });
test('MPE-style SMF: independent pitch, equal-tick reuse, repeated key, range and timing', () => {
  const input = [note(65,50),note(48,0),note(60,-33),note(60,-33,1,2),note(63,-25,4),note(53,0,4),note(70,100,8,1/6),note(71,-100,9)];
  const result = decode(encodeMidi({bpm:70,notes:input}));
  expect(result.tempo).toBe(Math.round(60000000/70));
  expect(result.controllers).toContainEqual([0,100,6]);
  expect(result.controllers).toContainEqual([0,6,15]);
  for (let ch=1;ch<16;ch++) {
    expect(result.controllers).toContainEqual([ch,100,0]);
    expect(result.controllers).toContainEqual([ch,6,2]);
  }
  expect(result.notes).toHaveLength(input.length);
  for (const n of input) {
    const found = result.notes.find(v=>v.midi===n.midi && v.start===Math.round(n.start*120) && v.end===Math.round((n.start+n.duration)*120));
    expect(found).toBeDefined();
    expect(Math.abs(found.cents-n.cents)).toBeLessThan(0.013);
  }
});
test('static equal offsets share safely; incompatible overlap refuses instead of corrupting pitch', () => {
  const many = Array.from({length:30},(_,i)=>note(30+i,33));
  expect(decode(encodeMidi({bpm:120,notes:many})).notes).toHaveLength(30);
  const incompatible = Array.from({length:16},(_,i)=>note(40+i,i-8));
  expect(()=>encodeMidi({bpm:120,notes:incompatible})).toThrow(/15チャンネル/);
  expect(()=>encodeMidi({bpm:120,notes:[note(60,0,0,0)]})).toThrow();
});

test('recoverable channel fragmentation retries without corrupting pitch or durations', () => {
  const input = [note(60,0,0,2),note(60,0,1,8),note(64,0,1.5,8),...Array.from({length:14},(_,i)=>note(70,i+1,3,5))];
  const bytes = encodeMidi({bpm:120,notes:input});
  const result = decode(bytes);
  expect(result.notes).toHaveLength(17);
  expect(new Set(result.notes.map(n=>n.ch)).size).toBe(15);
  for (const n of input) {
    const found = result.notes.find(v=>v.midi===n.midi && v.start===Math.round(n.start*120) && v.end===Math.round((n.start+n.duration)*120) && Math.abs(v.cents-n.cents)<0.013);
    expect(found).toBeDefined();
  }
  const a = result.notes.find(n=>n.midi===60 && n.start===0);
  const b = result.notes.find(n=>n.midi===60 && n.start===120);
  const c = result.notes.find(n=>n.midi===64);
  expect(b.ch).toBe(c.ch);
  expect(a.ch).not.toBe(b.ch);
  expect(encodeMidi({bpm:120,notes:input})).toEqual(bytes);
});
