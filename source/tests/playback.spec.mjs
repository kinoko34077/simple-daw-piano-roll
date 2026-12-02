import { test, expect } from '@playwright/test';
import { makePlan, eventsIn, positionAt, envelopeTimes } from '../client/src/playback.ts';

const n = (start,duration,midi=60,cents=0) => ({id:String(start)+':'+midi,start,duration,midi,cents});
const project = (notes,bpm=120) => ({notes,bpm,texts:[],strokes:[]});
const noteEvents = (events) => events.filter(e=>e.kind==='note');

test('mid-note seek resumes only remaining duration; adjacent scheduling windows never duplicate',()=>{
  const plan=makePlan(project([n(0,4,60,33),n(4,1,62,-10)]),false,null,2,false);
  expect(noteEvents(eventsIn(plan,2,3))).toEqual([{kind:'note',at:2,end:4,midi:60,cents:33}]);
  expect(eventsIn(plan,3,4)).toEqual([]);
  expect(noteEvents(eventsIn(plan,4,5))).toEqual([{kind:'note',at:4,end:5,midi:62,cents:-10}]);
});
test('partial loops retain a continuous clock and clip sustained notes at both boundaries',()=>{
  const plan=makePlan(project([n(2,4,60),n(7,4,62),n(0,1,64),n(8,1,65)]),true,{start:4,end:8},4,true);
  expect(noteEvents(eventsIn(plan,4,12))).toEqual([
    {kind:'note',at:4,end:6,midi:60,cents:0},{kind:'note',at:7,end:8,midi:62,cents:0},
    {kind:'note',at:8,end:10,midi:60,cents:0},{kind:'note',at:11,end:12,midi:62,cents:0}
  ]);
  expect(eventsIn(plan,4,12).filter(e=>e.kind==='click')).toEqual([{kind:'click',at:4,accent:false},{kind:'click',at:8,accent:false}]);
  expect(positionAt(plan,8)).toBe(4);
  expect(positionAt(plan,9.25)).toBe(5.25);
  expect(eventsIn(plan,4,8)).toEqual(eventsIn(plan,4,5).concat(eventsIn(plan,5,8)));
});
test('tempo, short duration, stopped range and catch-up use the same time axis',()=>{
  const p=makePlan(project([n(0,1/6),n(126,4)],240),false,null,0,false);
  const short=noteEvents(eventsIn(p,0,1))[0];
  const seconds=(short.end-short.at)*p.secondsPerStep;
  expect(seconds).toBeCloseTo(0.0104166667,9);
  const env=envelopeTimes(seconds);
  expect(env.attack+env.release).toBeLessThan(seconds);
  expect(noteEvents(eventsIn(p,127,129,127))[0]).toMatchObject({at:127,end:128});
  expect(eventsIn(p,128,130)).toEqual([]);
  expect(positionAt(p,200)).toBe(128);
});
test('browser schedules the actual short saw note without an 80ms floor', async ({page})=>{
  const key='simple-daw-piano-roll:project:v1';
  await page.addInitScript(({key,data})=>{
    localStorage.setItem(key,JSON.stringify({project:data,updatedAt:null}));
    window.__scheduled=[];
    const start=OscillatorNode.prototype.start, stop=OscillatorNode.prototype.stop;
    const starts=new WeakMap();
    OscillatorNode.prototype.start=function(when){ if(typeof when==='number') starts.set(this,when); return start.apply(this,arguments); };
    OscillatorNode.prototype.stop=function(when){ if(starts.has(this)&&typeof when==='number'&&this.type==='sawtooth') window.__scheduled.push(when-starts.get(this)); return stop.apply(this,arguments); };
  },{key,data:project([n(0,1/6)],240)});
  await page.goto('./');
  await expect(page.getByRole('application',{name:'ピアノロール グリッド'})).toBeVisible();
  await page.getByRole('button',{name:'再生',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.__scheduled.length)).toBeGreaterThan(0);
  expect(await page.evaluate(()=>window.__scheduled[0])).toBeCloseTo(0.0104166667,6);
  await page.getByRole('button',{name:'停止',exact:true}).click();
});

test('browser applies BPM and cents changes to the playing plan without resetting position', async ({page})=>{
  const key='simple-daw-piano-roll:project:v1';
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(({key,data})=>{
    localStorage.setItem(key,JSON.stringify({project:data,updatedAt:null}));
    window.__voices=[];
    const start=OscillatorNode.prototype.start, stop=OscillatorNode.prototype.stop;
    const starts=new WeakMap();
    OscillatorNode.prototype.start=function(when){
      if(typeof when==='number' && this.type==='sawtooth') starts.set(this,when);
      return start.apply(this,arguments);
    };
    OscillatorNode.prototype.stop=function(when){
      if(starts.has(this)&&typeof when==='number')
        window.__voices.push({hz:this.frequency.value,duration:when-starts.get(this)});
      return stop.apply(this,arguments);
    };
  },{key,data:project([n(0,64)],120)});
  await page.goto('./');
  await expect(page.getByRole('application',{name:'ピアノロール グリッド'})).toBeVisible();
  await page.getByRole('button',{name:'再生',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.__voices.length)).toBeGreaterThan(0);
  expect(await page.evaluate(()=>window.__voices[0].duration)).toBeCloseTo(8,5);
  await page.getByRole('button',{name:/^BPM 120/}).click();
  await page.getByRole('spinbutton',{name:'BPM',exact:true}).fill('240');
  await page.getByRole('button',{name:'BPM調整を閉じる'}).click();
  await expect.poll(()=>page.evaluate(()=>window.__voices.some(v=>v.duration>0 && v.duration<4))).toBe(true);
  // Click the start-side of the C4 note, then edit cents in its inspector.
  const note=page.locator('[data-note-id]').first();
  const bounds=await note.boundingBox();
  await page.mouse.click(bounds.x+10,bounds.y+bounds.height/2);
  await page.getByRole('button',{name:/^セント 0¢/}).click();
  const field=page.getByRole('spinbutton',{name:'セント調整 (¢)'});
  await field.fill('50');await field.press('Enter');
  const expected=440*2**((60-69)/12+50/1200);
  await expect.poll(()=>page.evaluate(hz=>window.__voices.some(v=>Math.abs(v.hz-hz)<0.01),expected)).toBe(true);
  await expect(page.getByRole('button',{name:'一時停止',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'停止',exact:true}).click();
});
