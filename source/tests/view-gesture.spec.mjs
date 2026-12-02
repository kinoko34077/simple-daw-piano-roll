import { test, expect } from '@playwright/test';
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
