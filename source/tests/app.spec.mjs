import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const key = 'simple-daw-piano-roll:project:v1';
const notes = page => page.locator('[data-note-id]');
const grid = page => page.getByRole('application', { name: 'ピアノロール グリッド' });
const bpm = page => page.getByRole('button', { name: /^BPM [0-9]+/ });
const menu = page => page.getByRole('button', { name: /メニュー\(音量/ });
async function open(page) {
  await page.goto('./');
  await expect(grid(page)).toBeVisible();
  await expect(notes(page)).toHaveCount(24);
  await expect(bpm(page)).toHaveText('70');
}
for (const width of [320,390,1280]) {
  test('viewport '+width+' initial data and controls', async ({page}) => {
    await page.setViewportSize({width,height:844});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await open(page);
    const bounds=await menu(page).boundingBox();
    expect(bounds.x+bounds.width).toBeLessThanOrEqual(width+1);
    await menu(page).click();
    await expect(page.getByRole('button',{name:'MIDIファイルで書き出し'})).toBeVisible();
    expect(errors).toEqual([]);
  });
}
test('edit, microtone, save, reload, playback and MIDI', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.__oscStarts=0;
    const start=OscillatorNode.prototype.start;
    OscillatorNode.prototype.start=function(...args){window.__oscStarts++;return start.apply(this,args);};
  });
  await open(page);
  // x=100, y=450 is within the visible scroll viewport and away from seed notes.
  await page.mouse.click(100,450);
  await expect(notes(page)).toHaveCount(25);
  const cent=page.getByRole('button',{name:/^セント [+-]?\d+¢/});
  await cent.click();
  const field=page.getByRole('spinbutton',{name:'セント調整 (¢)'});
  await field.fill('33');await field.press('Enter');
  await expect.poll(async()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k) || "null")?.project.notes.some(n=>n.cents===33) ?? false,key)).toBe(true);
  await bpm(page).click();
  await page.getByRole('button',{name:'BPMを上げる'}).click();
  await page.getByRole('button',{name:'BPM調整を閉じる'}).click();
  await expect(bpm(page)).toHaveText('71');
  await page.reload();
  await expect(notes(page)).toHaveCount(25);
  await expect(bpm(page)).toHaveText('71');
  await page.getByRole('button',{name:'再生',exact:true}).click();
  await expect(page.getByRole('button',{name:'一時停止',exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>window.__oscStarts)).toBeGreaterThan(0);
  await page.getByRole('button',{name:'停止',exact:true}).click();
  await menu(page).click();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'MIDIファイルで書き出し'}).click();
  const d=await download;
  expect((await readFile(await d.path())).subarray(0,4).toString()).toBe('MThd');
  expect(errors).toEqual([]);
});
test('corrupt storage preserved; explicit error instead of indefinite spinner',async({page})=>{
  await page.addInitScript(k=>localStorage.setItem(k,'corrupt'),key);
  await page.goto('./');
  await expect(page.getByText('読み込みに失敗しました。')).toBeVisible();
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBe('corrupt');
});


test('touch placement, two-finger pan and horizontal pinch preserve note count',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await context.newPage();
  try {
    await open(page);
    await page.touchscreen.tap(120,450);
    await expect(notes(page)).toHaveCount(25);
    const scroll=page.locator('.roll-scroll').last();
    const initial=await scroll.evaluate(e=>({x:e.scrollLeft,y:e.scrollTop}));
    const initialWidth=await grid(page).evaluate(e=>e.clientWidth);
    const initialHeight=await grid(page).evaluate(e=>e.clientHeight);
    const cdp=await context.newCDPSession(page);
    const pts=(x1,y1,x2,y2)=>[{x:x1,y:y1,id:1},{x:x2,y:y2,id:2}];
    const touch=async(type,touchPoints)=>{await cdp.send('Input.dispatchTouchEvent',{type,touchPoints});await page.waitForTimeout(70);};
    await touch('touchStart',pts(145,400,235,480));
    await touch('touchMove',pts(115,365,205,445));
    await touch('touchMove',pts(95,345,185,425));
    await touch('touchEnd',[]);
    await expect.poll(()=>scroll.evaluate(e=>e.scrollTop)).toBeGreaterThan(initial.y);
    await expect.poll(()=>scroll.evaluate(e=>e.scrollLeft)).toBeGreaterThan(initial.x);
    await expect(notes(page)).toHaveCount(25);
    await touch('touchStart',pts(145,400,235,480));
    await touch('touchMove',pts(125,400,255,480));
    await touch('touchMove',pts(100,400,280,480));
    await touch('touchEnd',[]);
    await expect.poll(()=>grid(page).evaluate(e=>e.clientWidth)).toBeGreaterThan(initialWidth);
    expect(await grid(page).evaluate(e=>e.clientHeight)).toBe(initialHeight);
    const zoomWidth=await grid(page).evaluate(e=>e.clientWidth);
    await touch('touchStart',pts(145,400,235,480));
    await touch('touchMove',pts(145,375,235,505));
    await touch('touchMove',pts(145,350,235,530));
    await touch('touchEnd',[]);
    await expect.poll(()=>grid(page).evaluate(e=>e.clientHeight)).toBeGreaterThan(initialHeight);
    expect(await grid(page).evaluate(e=>e.clientWidth)).toBe(zoomWidth);
    await expect(notes(page)).toHaveCount(25);
  } finally { await context.close(); }
});

test('imported original project round-trips without changing any note or memo value',async({page})=>{
  const original=JSON.parse(await readFile(new URL('../../data/project-data.json',import.meta.url),'utf8')).project;
  await page.setViewportSize({width:390,height:844});await open(page);
  await bpm(page).click();await page.getByRole('button',{name:'BPMを上げる'}).click();
  await page.getByRole('button',{name:'BPM調整を閉じる'}).click();
  await page.getByRole('button',{name:'元に戻す',exact:true}).click();
  const stored=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).project,key);
  await expect.poll(stored).toEqual(original);
  await page.reload();await expect(grid(page)).toBeVisible();
  expect(await stored()).toEqual(original);
  await expect(notes(page)).toHaveCount(original.notes.length);
  await expect(page.getByRole('button',{name:'テキストメモ: '+original.texts[0].text})).toHaveCount(1);
});
