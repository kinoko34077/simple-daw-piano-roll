import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const key='simple-daw-piano-roll:project:v1';
const notes=p=>p.locator('[data-note-id]');
const getRaw=p=>p.evaluate(k=>localStorage.getItem(k),key);
async function open(p) { await p.goto('./');await expect(p.getByRole('application',{name:'ピアノロール グリッド'})).toBeVisible(); }
test('discrete edits have immediate independent undo and redo; interrupted drag never persists draft',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.mouse.click(100,450);
  await expect(notes(page)).toHaveCount(25);
  await page.mouse.click(200,450);
  await expect(notes(page)).toHaveCount(26);
  const undo=page.getByRole('button',{name:'元に戻す',exact:true}),redo=page.getByRole('button',{name:'やり直し',exact:true});
  await expect(undo).toBeEnabled();
  await undo.click();await expect(notes(page)).toHaveCount(25);
  await redo.click();await expect(notes(page)).toHaveCount(26);
  const raw=await getRaw(page);
  const last=notes(page).last(), b=await last.boundingBox();
  await page.mouse.move(b.x+5,b.y+b.height/2);await page.mouse.down();
  await page.mouse.move(b.x+45,b.y+b.height/2,{steps:5});
  await page.waitForTimeout(1100);
  expect(await getRaw(page)).toBe(raw);
  await page.getByRole('application',{name:'ピアノロール グリッド'}).dispatchEvent('pointercancel',{pointerId:1,pointerType:'mouse'});
  await page.mouse.up();
  expect(await getRaw(page)).toBe(raw);
  expect((await last.boundingBox()).x).toBeCloseTo(b.x,0);
});
test('stale tab close never overwrites newer edit; stale save refuses and allows backup',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const a=await context.newPage(),b=await context.newPage();
  try{
    await open(a);await open(b);
    await a.mouse.click(100,450);await expect(notes(a)).toHaveCount(25);
    const raw=await getRaw(a);
    await b.close();
    expect(await getRaw(a)).toBe(raw);
    const c=await context.newPage();await open(c);
    await a.mouse.click(220,430);await expect(notes(a)).toHaveCount(26);
    const newer=await getRaw(a);
    await c.bringToFront();
    await c.getByRole('application',{name:'ピアノロール グリッド'}).focus();
    await c.keyboard.press('Control+a');await c.keyboard.press('Delete');
    await expect(notes(c)).toHaveCount(0);
    await expect(c.getByRole('alert')).toBeVisible();
    expect(await getRaw(c)).toBe(newer);
    const download=c.waitForEvent('download');
    await c.getByRole('button',{name:'編集データをバックアップ'}).click();
    const backup=JSON.parse(await readFile(await(await download).path(),'utf8'));
    expect(backup.project.notes).toHaveLength(0);
    expect(JSON.stringify(backup.project)).not.toBe(JSON.stringify(JSON.parse(newer).project));
  }finally{await context.close();}
});
