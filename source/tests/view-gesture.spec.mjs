import { test, expect } from '@playwright/test';
import { beginPinchState, advancePinch, pinchAnchorScroll, gridPosition, memoPoint, strokePolyline } from '../client/src/view.ts';
const key='simple-daw-piano-roll:project:v1';
const grid=p=>p.getByRole('application',{name:'ピアノロール グリッド'});
const menu=p=>p.getByRole('button',{name:/^メニュー\(音量/});
test('long press does not activate an icon even after 1.5 seconds',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto('./');await expect(grid(page)).toBeVisible();
  const b=page.getByRole('button',{name:'ツール: ペン',exact:true}),r=await b.boundingBox();
  await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();
  await page.waitForTimeout(1600);await page.mouse.up();
  await expect(b).toHaveAttribute('aria-pressed','false');
  await b.click();await expect(b).toHaveAttribute('aria-pressed','true');
});
test('fit reaches the full note extent on a narrow phone and reset uses its own zoom',async({page})=>{
  await page.setViewportSize({width:320,height:844});
  await page.addInitScript(k=>localStorage.setItem(k,JSON.stringify({updatedAt:null,project:{bpm:70,notes:[{id:'lo',midi:0,start:0,duration:1,cents:0},{id:'hi',midi:119,start:127,duration:1,cents:0}],texts:[],strokes:[]}})),key);
  await page.goto('./');await expect(grid(page)).toBeVisible();
  await menu(page).click();await page.getByRole('button',{name:/^全体表示/}).click();
  const sc=page.locator('.roll-scroll').last();
  await expect.poll(()=>sc.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await expect.poll(()=>sc.evaluate(e=>e.scrollHeight-e.clientHeight)).toBeLessThanOrEqual(1);
  await menu(page).click();await page.getByRole('button',{name:'表示をリセット',exact:true}).click();
  await expect.poll(()=>grid(page).evaluate(e=>e.clientWidth)).toBe(128*18);
  await expect.poll(()=>grid(page).evaluate(e=>e.clientHeight)).toBe(120*20);
  const pos=await sc.evaluate(e=>({st:e.scrollTop,h:e.clientHeight}));
  expect(Math.abs(pos.st-(59*20+22-pos.h/2))).toBeLessThan(3);
});

test('keyboard drag stops the held preview after crossing the movement threshold',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    window.__started=0;window.__stopped=0;
    const start=OscillatorNode.prototype.start, stop=OscillatorNode.prototype.stop;
    OscillatorNode.prototype.start=function(...args){window.__started++;return start.apply(this,args);};
    OscillatorNode.prototype.stop=function(...args){window.__stopped++;return stop.apply(this,args);};
  });
  await page.goto('./');await expect(grid(page)).toBeVisible();
  await page.mouse.move(16,400);await page.mouse.down();
  await expect.poll(()=>page.evaluate(()=>window.__started)).toBeGreaterThan(0);
  await page.mouse.move(28,400);
  await expect.poll(()=>page.evaluate(()=>window.__stopped)).toBeGreaterThan(0);
  const n=await page.evaluate(()=>window.__started);
  await page.mouse.move(28,460,{steps:5});
  expect(await page.evaluate(()=>window.__started)).toBe(n);
  await page.mouse.up();
});

test('pinch geometry preserves the dead zone, locked axis and anchor without a DOM',()=>{
  const start={sl:100,st:200,cellW:10,rowH:20},origin={left:0,top:0};
  const p=beginPinchState({x:100,y:100},{x:160,y:140},start,origin);
  expect(advancePinch(p,{x:99,y:100},{x:161,y:140})).toBeNull();
  expect(p.mode).toBe('undecided');
  expect(advancePinch(p,{x:85,y:100},{x:175,y:140})).toEqual({kind:'zoom',cellW:15});
  expect(p.axis).toBe('x');
  expect(advancePinch(p,{x:85,y:60},{x:175,y:180})).toEqual({kind:'zoom',cellW:15});
  expect(p.axis).toBe('x');
  const anchor=pinchAnchorScroll(p,15,20,origin);
  expect(anchor.st).toBeUndefined();
  expect((anchor.sl+130-44)/15).toBeCloseTo(p.anchorStep,10);
});
test('pan keeps its initial scroll and never changes mode into zoom',()=>{
  const p=beginPinchState({x:100,y:100},{x:160,y:140},{sl:100,st:200,cellW:10,rowH:20});
  expect(advancePinch(p,{x:80,y:90},{x:140,y:130})).toEqual({kind:'pan',sl:120,st:210});
  expect(advancePinch(p,{x:50,y:50},{x:170,y:170}).kind).toBe('pan');
  expect(pinchAnchorScroll(p,10,20,{left:0,top:0})).toEqual({});
});
test('diagonal pinch uses independent spreads and anchors both axes',()=>{
  const p=beginPinchState({x:100,y:100},{x:160,y:140},{sl:100,st:200,cellW:10,rowH:20},{left:0,top:0});
  const z=advancePinch(p,{x:85,y:90},{x:175,y:150});
  expect(z).toEqual({kind:'zoom',cellW:15,rowH:30});expect(p.axis).toBe('both');
  const anchor=pinchAnchorScroll(p,z.cellW,z.rowH,{left:0,top:0});
  expect((anchor.sl+130-44)/15).toBeCloseTo(p.anchorStep,10);
  expect(120-(anchor.st+120-22)/30).toBeCloseTo(p.anchorPitch,10);
});

test('memo projection roundtrips beat and pitch and clips only stroke display',()=>{
  for(const [w,h] of [[1,1],[18,20],[48,40]]) {
    const point={x:3.25,y:60.75}, p=memoPoint(point,w,h);
    const back=gridPosition(p.x,p.y,w,h);
    expect(back.beats).toBeCloseTo(point.x,10);
    expect(back.pitchFloat).toBeCloseTo(point.y,10);
    expect(back.midi).toBe(60);
    expect(gridPosition(0,0,w,h).midi).toBe(119);
    expect(gridPosition(0,120*h,w,h).midi).toBe(0);
    expect(memoPoint({x:-1,y:60},w,h).x).toBe(-4*w);
    expect(strokePolyline([{x:-1,y:60},point],w,h)).toBe(`0,${60*h} ${p.x},${p.y}`);
  }
});


test('static roll layers follow zoom and memo visibility during playback',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(k=>localStorage.setItem(k,JSON.stringify({updatedAt:null,project:{bpm:120,notes:[{id:'n',midi:60,start:0,duration:8,cents:0}],texts:[],strokes:[{id:'s',color:'#ffffff',width:2,points:[{x:1,y:60},{x:2,y:61}]}]}})),key);
  await page.goto('./');
  const g=grid(page), keys=page.getByRole('button',{name:/^鍵盤 /}), stroke=g.locator('svg polyline');
  const toggle=page.getByRole('button',{name:'メモ・手書きの表示切替',exact:true});
  await expect(keys).toHaveCount(120);
  await expect(stroke).toHaveAttribute('points','72,1200 144,1180');
  await page.getByRole('button',{name:'再生',exact:true}).click();
  await expect(page.getByRole('button',{name:'停止',exact:true})).toBeVisible();
  await toggle.click();await expect(stroke).toHaveCount(0);
  await menu(page).click();
  await page.getByRole('button',{name:'横ズーム拡大',exact:true}).click();
  await page.getByRole('button',{name:'縦ズーム拡大',exact:true}).click();
  await expect.poll(()=>g.evaluate(e=>e.clientHeight)).toBe(120*23);
  await expect.poll(()=>keys.first().evaluate(e=>e.getBoundingClientRect().height)).toBe(23);
  await menu(page).click();
  await toggle.click();await expect(stroke).toHaveAttribute('points','84,1380 168,1357');
  await expect(keys).toHaveCount(120);
  await page.getByRole('button',{name:'停止',exact:true}).click();
});
