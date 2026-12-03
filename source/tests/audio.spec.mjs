import { test, expect } from '@playwright/test';
import { playbackGain, scrubGain } from '../client/src/audio.ts';
import { makePlan } from '../client/src/playback.ts';
import { freqOf } from '../client/src/timeline.ts';

const note=(i,start=0,duration=4)=>({id:'n'+i,midi:69,cents:0,start,duration});
const project=notes=>({notes,bpm:120,texts:[],strokes:[]});

test('voice budget is based on overlap, not number of notes',()=>{
  expect(playbackGain(makePlan(project([note(0),note(1,4)]),false,null,0,false))).toBe(.42);
  expect(playbackGain(makePlan(project(Array.from({length:12},(_,i)=>note(i))),false,null,0,true))).toBeCloseTo(.5/12,10);
  expect(playbackGain(makePlan(project(Array.from({length:1000},(_,i)=>note(i))),false,null,0,false))).toBe(.0005);
  expect(scrubGain(1)).toBe(.22);
  expect(scrubGain(12)).toBeCloseTo(.5/12,10);
});

test('representative coherent chord PCM peak without altering single-note gain',async({page})=>{
  const gain=playbackGain(makePlan(project(Array.from({length:12},(_,i)=>note(i))),false,null,0,true));
  const peak=await page.evaluate(async({gain})=>{
    async function render(level){
      const ctx=new OfflineAudioContext(1,24000,48000);
      const master=ctx.createGain();master.gain.value=.9;master.connect(ctx.destination);
      for(let i=0;i<12;i++){const osc=ctx.createOscillator(),g=ctx.createGain();osc.type='sawtooth';osc.frequency.value=440;g.gain.value=level;osc.connect(g).connect(master);osc.start(0);osc.stop(.4);}
      const b=await ctx.startRendering();let peak=0;for(const v of b.getChannelData(0))peak=Math.max(peak,Math.abs(v));return peak;
    }
    return {old:await render(.42),protected:await render(gain)};
  },{gain});
  console.log('AUDIO_PEAK '+JSON.stringify(peak));
  expect(peak.old).toBeGreaterThan(1);expect(peak.protected).toBeLessThan(1);
});

test('audio resume denial leaves editing available and reports retry',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    AudioContext.prototype.resume=function(){return Promise.reject(new Error('denied'));};
    Object.defineProperty(AudioContext.prototype,'state',{get(){return 'suspended';}});
    // Keep the placement area empty regardless of UI chrome dimensions.
    localStorage.setItem('simple-daw-piano-roll:project:v1',JSON.stringify({updatedAt:null,project:{bpm:120,notes:[{id:'existing',midi:60,start:64,duration:4,cents:0}],texts:[],strokes:[]}}));
    localStorage.setItem('jianyi-daw-pianororu:view',JSON.stringify({cellW:18,rowH:20,sl:0}));
  });
  await page.goto('./');
  const grid=page.getByRole('application',{name:'ピアノロール グリッド'});
  await expect(grid).toBeVisible();
  const before=await grid.boundingBox();
  await page.getByRole('button',{name:'再生',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'音声を開始できませんでした'})).toBeVisible();
  expect(await grid.boundingBox()).toEqual(before);
  await expect(page.getByRole('button',{name:'再生',exact:true})).toBeVisible();
  const notes=page.locator('[data-note-id]');await expect(notes).toHaveCount(1);
  await page.mouse.click(100,450);await expect(notes).toHaveCount(2);
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('simple-daw-piano-roll:project:v1')).project.notes.length)).toBe(2);
});

test('static build serves the upstream icon notices',async({request})=>{
  const r=await request.get('./licenses/lucide.txt');
  expect(r.ok()).toBeTruthy();
  const body=await r.text();
  expect(body).toContain('ISC License');
  expect(body).toContain('Feather');
});

test('pitch display and all saw voices share the same cent conversion',()=>{
  expect(freqOf(69,0)).toBe(440);
  expect(freqOf(69,100)).toBeCloseTo(freqOf(70,0),10);
  expect(freqOf(69,-100)).toBeCloseTo(freqOf(68,0),10);
  expect(freqOf(57,50)*2).toBeCloseTo(freqOf(69,50),10);
});
