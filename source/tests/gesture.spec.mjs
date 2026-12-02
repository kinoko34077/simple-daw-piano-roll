import { test, expect } from '@playwright/test';
const key='simple-daw-piano-roll:project:v1';
const grid=p=>p.getByRole('application',{name:'ピアノロール グリッド'});
const notes=p=>p.locator('[data-note-id]');
const raw=p=>p.evaluate(k=>localStorage.getItem(k),key);
async function open(p){await p.goto('./');await expect(grid(p)).toBeVisible();}
test('cancelled preset releases neither modify the note nor apply a new snap',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.mouse.click(100,450);await expect(notes(page)).toHaveCount(25);
  const before=await raw(page);
  const cent=page.getByRole('button',{name:/^セントプリセット 現在/});
  const cb=await cent.boundingBox();
  await page.mouse.move(cb.x+cb.width/2,cb.y+cb.height/2);await page.mouse.down();
  const preset=page.locator('[data-cent="50"]');
  await expect(preset).toBeVisible();
  const pb=await preset.boundingBox();await page.mouse.move(pb.x+pb.width/2,pb.y+pb.height/2);
  await cent.dispatchEvent('pointercancel',{pointerId:1,pointerType:'mouse'});
  await page.mouse.up();
  expect(await raw(page)).toBe(before);
  await expect(preset).not.toBeVisible();
  const magnet=page.getByRole('button',{name:/^クオンタイズ\(磁石\)/});
  const old=await magnet.getAttribute('aria-label'),mb=await magnet.boundingBox();
  await page.mouse.move(mb.x+mb.width/2,mb.y+mb.height/2);await page.mouse.down();
  const item=page.locator('[data-snap="0"]');await expect(item).toBeVisible();
  const ib=await item.boundingBox();await page.mouse.move(ib.x+ib.width/2,ib.y+ib.height/2);
  await magnet.dispatchEvent('pointercancel',{pointerId:1,pointerType:'mouse'});
  await page.mouse.up();
  expect(await magnet.getAttribute('aria-label')).toBe(old);
  await expect(item).not.toBeVisible();
});
test('select double tap requires completed taps on the same target',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.getByRole('button',{name:/^ツール: 選択\(ドラッグ/}).click();
  await page.mouse.move(100,450);await page.mouse.down();
  await grid(page).dispatchEvent('pointercancel',{pointerId:1,pointerType:'mouse'});
  await page.mouse.up();
  await page.mouse.click(100,450);
  await expect(notes(page)).toHaveCount(24);
  await page.mouse.click(100,450);
  await expect(notes(page)).toHaveCount(25);
  await page.waitForTimeout(400);
  await page.mouse.click(100,450);await expect(notes(page)).toHaveCount(25);
  await page.mouse.click(100,450);await expect(notes(page)).toHaveCount(24);
});
test('cross-surface pinch, residual fingers, and new taps do not edit during multi-touch',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await context.newPage();
  try{
    await open(page);
    const cdp=await context.newCDPSession(page);
    const send=async(type,touchPoints)=>{await cdp.send('Input.dispatchTouchEvent',{type,touchPoints});await page.waitForTimeout(60);};
    const a={id:1,x:20,y:400},b={id:2,x:145,y:460};
    const width=await grid(page).evaluate(e=>e.clientWidth);
    await send('touchStart',[a]);await send('touchStart',[a,b]);
    await send('touchMove',[a,{...b,x:210}]);
    await expect.poll(()=>grid(page).evaluate(e=>e.clientWidth)).toBeGreaterThan(width);
    await send('touchEnd',[{...b,x:210}]);
    await send('touchStart',[{...b,x:210},{id:3,x:170,y:500}]);
    await send('touchEnd',[]);
    await expect(notes(page)).toHaveCount(24);
    await page.touchscreen.tap(120,450);
    await expect(notes(page)).toHaveCount(25);
  }finally{await context.close();}
});
test('memo overlay is transparent outside the text tool',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.getByRole('button',{name:'ツール: テキスト',exact:true}).click();
  await page.mouse.click(120,450);
  const memo=page.getByRole('button',{name:/^テキストメモ:/}).last();
  await expect(memo).toBeVisible();
  expect(await memo.evaluate(e=>getComputedStyle(e).pointerEvents)).toBe('auto');
  await page.getByRole('button',{name:'ツール: ノート',exact:true}).click();
  expect(await memo.evaluate(e=>getComputedStyle(e).pointerEvents)).toBe('none');
});

test('edge drag scrolls with latest geometry and ends without later writes',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.mouse.click(100,450);await expect(notes(page)).toHaveCount(25);
  const scroll=page.locator('.roll-scroll').last(), last=notes(page).last();
  const b=await last.boundingBox(), x=await scroll.evaluate(e=>e.scrollLeft);
  await page.mouse.move(b.x+4,b.y+b.height/2);await page.mouse.down();
  await page.mouse.move(375,450,{steps:8});
  await expect.poll(()=>scroll.evaluate(e=>e.scrollLeft)).toBeGreaterThan(x);
  await page.mouse.up();
  const after=await scroll.evaluate(e=>e.scrollLeft), saved=await raw(page);
  await page.waitForTimeout(250);
  expect(await scroll.evaluate(e=>e.scrollLeft)).toBe(after);
  expect(await raw(page)).toBe(saved);
});
test('memo strokes stay in the roll even when captured pointer leaves its edges',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.getByRole('button',{name:'ツール: ペン',exact:true}).click();
  const before=await raw(page);
  await page.mouse.move(120,450);await page.mouse.down();
  await page.mouse.move(1,0,{steps:5});await page.mouse.move(389,843,{steps:5});await page.mouse.up();
  const after=await raw(page);expect(after).not.toBe(before);
  const stroke=JSON.parse(after).project.strokes.at(-1);
  expect(stroke.points.length).toBeGreaterThan(1);
  for(const pt of stroke.points){expect(pt.x).toBeGreaterThanOrEqual(0);expect(pt.x).toBeLessThanOrEqual(32);expect(pt.y).toBeGreaterThanOrEqual(0);expect(pt.y).toBeLessThanOrEqual(120);}
});
