import { test, expect } from '@playwright/test';
import { createGeometry, resizeDuration, dragDelta, translateSelected, quantizeSelected, fitCopies, validGeometry, mapChanged, patchItem, noteAt, prepareMove } from '../client/src/edit.ts';

import { noteExtent, MIDI_TICKS_PER_BEAT, STEPS_PER_BEAT } from '../client/src/timeline.ts';
const n=(id,start,duration,midi)=>({id,start,duration,midi,cents:33});
test('note creation, resize and snap respect the roll and true off mode',()=>{
  expect(createGeometry(60,1.37,0)).toMatchObject({start:1.37,duration:4});
  const edge=createGeometry(60,127.9,0);
  expect(edge.start).toBe(127.9);
  expect(edge.start+edge.duration).toBeCloseTo(128,10);
  expect(createGeometry(60,127.9,1).duration).toBe(1);
  expect(resizeDuration(1.37,1.51,0)).toBeCloseTo(0.14,10);
  expect(resizeDuration(127,128,16)).toBe(1);
  expect(quantizeSelected([n('a',123.9,4,60)],['a'],16)[0]).toMatchObject({start:112,duration:4});
  // Legacy out-of-range notes are not silently rewritten by quantize.
  expect(quantizeSelected([n('a',126,4,60)],['a'],16)[0]).toMatchObject({start:126,duration:4});
});
test('group translation never collapses pitch/time intervals or trims copies',()=>{
  const group=[n('a',120,4,118),n('b',122,4,119)];
  expect(translateSelected(group,['a','b'],0,1)).toBe(group);
  expect(translateSelected(group,['a','b'],3,0)).toBe(group);
  expect(dragDelta(group,group[0],127,119,1)).toEqual({time:2,pitch:0});
  const copy=fitCopies(group,127,1);
  expect(copy.map(x=>[x.start,x.duration,x.midi])).toEqual([[122,4,118],[124,4,119]]);
  expect(copy.every(validGeometry)).toBe(true);
  expect(translateSelected(group,['a','b'],1,-1).map(x=>[x.start,x.midi])).toEqual([[121,117],[123,118]]);
});
test('browser magnet none keeps free positions and last-cell notes within eight bars',async({page})=>{
  const key='simple-daw-piano-roll:project:v1';
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(k=>localStorage.setItem(k,JSON.stringify({project:{bpm:120,notes:[],strokes:[],texts:[]},updatedAt:null})),key);
  await page.goto('./');
  const grid=page.getByRole('application',{name:'ピアノロール グリッド'});
  await expect(grid).toBeVisible();
  const magnet=page.getByRole('button',{name:/クオンタイズ\(磁石\) 現在/});
  const button=await magnet.boundingBox();
  await page.mouse.move(button.x+button.width/2,button.y+button.height/2);
  await page.mouse.down();
  const none=page.getByRole('option',{name:'(none)',exact:true});
  await expect(none).toBeVisible();
  const item=await none.boundingBox();
  await page.mouse.move(item.x+item.width/2,item.y+item.height/2);
  await page.mouse.up();
  await expect(magnet).toHaveAttribute('aria-pressed','false');
  const getNotes=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).project.notes,key);
  const b=await grid.boundingBox(), x=Math.round(b.x+18*1.37);
  await page.mouse.click(x,450);
  await expect.poll(async()=> (await getNotes()).length).toBe(1);
  const first=(await getNotes())[0];
  expect(first.start).toBeCloseTo((x-b.x)/18,4);
  expect(Math.abs(first.start-Math.round(first.start*4)/4)).toBeGreaterThan(0.01);
  await page.locator('.roll-scroll').last().evaluate(e=>e.scrollLeft=e.scrollWidth);
  const right=await grid.boundingBox();
  await page.mouse.click(Math.floor(right.x+right.width-3),450);
  await expect.poll(async()=> (await getNotes()).length).toBe(2);
  const edge=(await getNotes())[1];
  expect(edge.start).toBeGreaterThan(127);
  expect(edge.start+edge.duration).toBeCloseTo(128,6);
});

test('unchanged patches and quantization retain the original collection',()=>{
  const notes=[n('a',4,4,60),n('b',8,4,63)];
  expect(quantizeSelected(notes,['a'],1)).toBe(notes);
  expect(mapChanged(notes,x=>patchItem(x,{cents:33}))).toBe(notes);
  const changed=mapChanged(notes,x=>x.id==='a'?patchItem(x,{cents:50}):x);
  expect(changed).not.toBe(notes);expect(changed[1]).toBe(notes[1]);expect(changed[0].cents).toBe(50);
});

test('note hit testing preserves topmost order and half-open note intervals',()=>{
  const notes=[n('a',4,4,60),n('b',4,2,60)];
  expect(noteAt(notes,60,5)?.id).toBe('b');
  expect(noteAt(notes,60,6)?.id).toBe('a');
  expect(noteAt(notes,60,8)).toBeUndefined();
  expect(noteAt(notes,61,5)).toBeUndefined();
});

test('prepared move retains original geometry across repeated updates and roundtrip',()=>{
  const group=[n('a',120,4,118),n('b',122,4,119)], other=n('c',4,4,60);
  const notes=[...group,other], move=prepareMove(group,'a');
  for (const [time,midi,snap] of [[127,119,1],[121.37,117,0],[0,0,.5],[120,118,1]]) {
    const d=move.delta(time,midi,snap);
    expect(d).toEqual(dragDelta(group,group[0],time,midi,snap));
    const changed=move.apply(notes,d.time,d.pitch);
    expect(changed[2]).toBe(other);
    expect(move.apply(changed,0,0)).toEqual(notes);
  }
  expect(move.apply(notes,0,0)).toBe(notes);
  expect(prepareMove(group,'absent')).toBeNull();
});
test('extent supports large groups without argument spread and distinguishes legacy overflow',()=>{
  const notes=Array.from({length:200000},(_,i)=>n(String(i),i%120,4,i%120));
  expect(noteExtent(notes)).toEqual({start:0,end:123,low:0,high:119});
  expect(dragDelta(notes,notes[0],20,0,1)).toEqual({time:5,pitch:0});
  const legacy=[n('legacy',126,4,60)];
  expect(noteExtent(legacy)).toEqual({start:126,end:130,low:60,high:60});
  expect(noteExtent(legacy,true)).toEqual({start:126,end:128,low:60,high:60});
  expect(noteExtent([])).toBeNull();
  expect(createGeometry(60,128,0).duration).toBeCloseTo(STEPS_PER_BEAT/MIDI_TICKS_PER_BEAT,10);
});
