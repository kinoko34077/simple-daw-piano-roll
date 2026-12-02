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
  await expect.poll(async()=>JSON.parse(await getRaw(page)||'null')?.project.notes.length).toBe(26);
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
    await expect.poll(async()=>JSON.parse(await getRaw(a)||'null')?.project.notes.length).toBe(25);
    const raw=await getRaw(a);
    await b.close();
    expect(await getRaw(a)).toBe(raw);
    const c=await context.newPage();await open(c);
    await a.mouse.click(220,430);await expect(notes(a)).toHaveCount(26);
    await expect.poll(async()=>JSON.parse(await getRaw(a)||'null')?.project.notes.length).toBe(26);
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

const lockName=key+':write';
async function holdLock(page){
  await page.evaluate(name=>new Promise(resolve=>{
    void navigator.locks.request(name,()=>new Promise(release=>{window.__releaseSave=release;resolve();}));
  }),lockName);
}
async function releaseLock(page){await page.evaluate(()=>window.__releaseSave());}
test('simultaneous edits from same base serialize; losing tab retains its committed draft',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const a=await context.newPage(),b=await context.newPage(),gate=await context.newPage();
  try{
    await open(a);await open(b);await open(gate);
    await holdLock(gate);
    await a.mouse.click(100,450);await expect(notes(a)).toHaveCount(25);
    await b.mouse.click(220,430);await expect(notes(b)).toHaveCount(25);
    expect(await getRaw(a)).toBe(null);
    expect(await gate.evaluate(k=>Object.keys(localStorage).filter(x=>x.startsWith(k+':pending:')).length,key)).toBe(2);
    const aId=await notes(a).last().getAttribute('data-note-id'),bId=await notes(b).last().getAttribute('data-note-id');
    expect(aId).not.toBe(bId);
    await releaseLock(gate);
    await expect.poll(async()=>JSON.parse(await getRaw(a) || 'null')?.project.notes.length).toBe(25);
    const raw=await getRaw(a),winnerId=JSON.parse(raw).project.notes.at(-1).id;
    expect([aId,bId]).toContain(winnerId);
    const winner=winnerId===aId?a:b,loser=winnerId===aId?b:a;
    await expect(loser.getByRole('alert')).toBeVisible();
    const download=loser.waitForEvent('download');await loser.getByRole('button',{name:'編集データをバックアップ'}).click();
    const draft=JSON.parse(await readFile(await(await download).path(),'utf8'));
    expect(draft.project.notes).toHaveLength(25);
    expect(draft.project.notes.at(-1).id).toBe(winnerId===aId?bId:aId);
    expect(await getRaw(winner)).toBe(raw);
    await expect(winner.getByRole('alert')).not.toBeVisible();
    await expect.poll(()=>gate.evaluate(k=>Object.keys(localStorage).filter(x=>x.startsWith(k+':pending:')).length,key)).toBe(1);
  }finally{await context.close();}
});
test('queued edits coalesce, undo cancels only the latest change; no pending copy after success',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const a=await context.newPage(),gate=await context.newPage();
  try{
    await open(a);await open(gate);await holdLock(gate);
    await a.mouse.click(100,450);await a.mouse.click(220,430);
    await expect(notes(a)).toHaveCount(26);
    await a.getByRole('button',{name:'元に戻す',exact:true}).click();await expect(notes(a)).toHaveCount(25);
    expect(await getRaw(a)).toBe(null);
    await releaseLock(gate);
    await expect.poll(async()=>JSON.parse(await getRaw(a)||'null')?.project.notes.length).toBe(25);
    await expect.poll(()=>a.evaluate(k=>Object.keys(localStorage).filter(x=>x.startsWith(k+':pending:')).length,key)).toBe(0);
    await a.reload();await expect(notes(a)).toHaveCount(25);
  }finally{await context.close();}
});
test('reload while locked restores same-base staged edit and commits after release',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const a=await context.newPage(),gate=await context.newPage();
  try{
    await open(a);await open(gate);await holdLock(gate);
    await a.mouse.click(100,450);await expect(notes(a)).toHaveCount(25);
    expect(await getRaw(a)).toBe(null);
    a.once('dialog',d=>d.accept());
    await a.reload();await expect(notes(a)).toHaveCount(25);
    await releaseLock(gate);
    await expect.poll(async()=>JSON.parse(await getRaw(a)||'null')?.project.notes.length).toBe(25);
    await expect.poll(()=>a.evaluate(k=>Object.keys(localStorage).filter(x=>x.startsWith(k+':pending:')).length,key)).toBe(0);
  }finally{await context.close();}
});
test('closed queued tab leaves its committed data recoverable in the existing menu',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const a=await context.newPage(),gate=await context.newPage();
  try{
    await open(a);await open(gate);await holdLock(gate);
    await a.mouse.click(100,450);await expect(notes(a)).toHaveCount(25);
    await a.close();await releaseLock(gate);
    const next=await context.newPage();await open(next);
    await expect(notes(next)).toHaveCount(24);
    await next.getByRole('button',{name:/^メニュー\(音量/}).click();
    const download=next.waitForEvent('download');
    await next.getByRole('button',{name:'退避データ 1 をバックアップ'}).click();
    expect(JSON.parse(await readFile(await(await download).path(),'utf8')).project.notes).toHaveLength(25);
    expect(await getRaw(next)).toBe(null);
    await next.getByRole('button',{name:'退避データ 1 を復元',exact:true}).click();
    await expect(notes(next)).toHaveCount(25);
    await expect.poll(async()=>JSON.parse(await getRaw(next)||'null')?.project.notes.length).toBe(25);
    await next.keyboard.press('Escape');
    await next.getByRole('button',{name:'元に戻す',exact:true}).click();
    await expect.poll(async()=>JSON.parse(await getRaw(next)||'null')?.project.notes.length).toBe(24);
  }finally{await context.close();}
});
test('lock request rejection does not write without exclusion',async({page})=>{
  await page.addInitScript(()=>{navigator.locks.request=()=>Promise.reject(new Error('lock denied'));});
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.mouse.click(100,450);await expect(notes(page)).toHaveCount(25);
  await expect(page.getByRole('alert')).toContainText('lock denied');
  expect(await getRaw(page)).toBe(null);
  expect(await page.evaluate(k=>Object.keys(localStorage).filter(x=>x.startsWith(k+':pending:')).length,key)).toBe(1);
});
test('browser without Web Locks retains the original synchronous storage path with explicit boundary',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.mouse.click(100,450);await expect(notes(page)).toHaveCount(25);
  expect(JSON.parse(await getRaw(page)).project.notes).toHaveLength(25);
  await page.getByRole('button',{name:/^メニュー\(音量/}).click();
  await expect(page.getByText('このブラウザは同時保存の排他制御に非対応です。')).toBeVisible();
});

test('undo of all queued edits cancels the write and the pending snapshot',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const a=await context.newPage(),gate=await context.newPage();
  try{
    await open(a);await open(gate);await holdLock(gate);
    await a.mouse.click(100,450);await expect(notes(a)).toHaveCount(25);
    await a.getByRole('button',{name:'元に戻す',exact:true}).click();await expect(notes(a)).toHaveCount(24);
    expect(await getRaw(a)).toBe(null);
    await expect.poll(()=>a.evaluate(k=>Object.keys(localStorage).filter(x=>x.startsWith(k+':pending:')).length,key)).toBe(0);
    await releaseLock(gate);
    await a.getByRole('button',{name:/^メニュー\(音量/}).click();
    await expect(a.getByText(/端末内に保存済み/)).toBeVisible();
    expect(await getRaw(a)).toBe(null);
  }finally{await context.close();}
});
test('unavailable staging space does not prevent an otherwise viable canonical save',async({page})=>{
  await page.addInitScript(()=>{
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      if(k.startsWith('simple-daw-piano-roll:project:v1:pending:')) throw new DOMException('no staging space','QuotaExceededError');
      return original.call(this,k,v);
    };
  });
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.mouse.click(100,450);await expect(notes(page)).toHaveCount(25);
  await expect.poll(async()=>JSON.parse(await getRaw(page)||'null')?.project.notes.length).toBe(25);
  await expect(page.getByRole('alert')).not.toBeVisible();
});
test('divergent retained draft remains downloadable but cannot overwrite newer data',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const a=await context.newPage(),b=await context.newPage(),gate=await context.newPage();
  try{
    await open(a);await open(b);await open(gate);await holdLock(gate);
    await a.mouse.click(100,450);await expect(notes(a)).toHaveCount(25);
    await b.mouse.click(220,430);await expect(notes(b)).toHaveCount(25);
    const aId=await notes(a).last().getAttribute('data-note-id'),bId=await notes(b).last().getAttribute('data-note-id');
    expect(aId).not.toBe(bId);
    await releaseLock(gate);
    await expect.poll(async()=>JSON.parse(await getRaw(a)||'null')?.project.notes.length).toBe(25);
    const newer=await getRaw(a),winnerId=JSON.parse(newer).project.notes.at(-1).id;
    expect([aId,bId]).toContain(winnerId);
    const loser=winnerId===aId?b:a;
    await expect(loser.getByRole('alert')).toBeVisible();
    loser.once('dialog',d=>d.accept());await loser.reload();
    await expect(notes(loser)).toHaveCount(25);
    await loser.getByRole('button',{name:/^メニュー\(音量/}).click();
    await expect(loser.getByRole('button',{name:'退避データ 1 をバックアップ'})).toBeVisible();
    await expect(loser.getByRole('button',{name:'退避データ 1 を復元'})).toHaveCount(0);
    expect(await getRaw(loser)).toBe(newer);
  }finally{await context.close();}
});

test('a new opener-linked tab and its reload never replay the opener pending draft',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const a=await context.newPage(),gate=await context.newPage();
  try{
    await open(a);await open(gate);await holdLock(gate);
    await a.mouse.click(100,450);await expect(notes(a)).toHaveCount(25);
    const opened=a.waitForEvent('popup');await a.evaluate(()=>window.open(location.href));
    const b=await opened;await expect(notes(b)).toHaveCount(24);
    await b.reload();await expect(notes(b)).toHaveCount(24);
    expect(await getRaw(a)).toBe(null);
    await releaseLock(gate);
    await expect.poll(async()=>JSON.parse(await getRaw(a)||'null')?.project.notes.length).toBe(25);
  }finally{await context.close();}
});
test('a journal already identical to the canonical value never resurfaces after another save',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.mouse.click(100,450);await expect(notes(page)).toHaveCount(25);
  await expect.poll(async()=>JSON.parse(await getRaw(page)||'null')?.project.notes.length).toBe(25);
  const committed=await getRaw(page);
  await page.evaluate(({key,raw})=>localStorage.setItem(key+':pending:completed-test',JSON.stringify({base:null,raw})),{key,raw:committed});
  await page.mouse.click(220,430);await expect(notes(page)).toHaveCount(26);
  await expect.poll(async()=>JSON.parse(await getRaw(page)||'null')?.project.notes.length).toBe(26);
  expect(await page.evaluate(k=>localStorage.getItem(k+':pending:completed-test'),key)).toBe(null);
});

test('unchanged cent, tempo and drag roundtrip do not create saves or undo entries',async({page})=>{
  const fixture={bpm:120,notes:[{id:'anchor',midi:60,start:4,duration:4,cents:33}],texts:[],strokes:[]};
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(({key,fixture})=>{
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({updatedAt:null,project:fixture}));
    localStorage.setItem('jianyi-daw-pianororu:view',JSON.stringify({cellW:18,rowH:20,sl:0,st:800,snapIdx:1}));
  },{key,fixture});await open(page);
  const before=await getRaw(page),undo=page.getByRole('button',{name:'元に戻す',exact:true});
  const anchor=page.locator('[data-note-id="anchor"]'),b=await anchor.boundingBox();
  await page.mouse.click(b.x+10,b.y+8);
  const cents=page.getByRole('button',{name:/^セント \+33¢/});await cents.click();
  const field=page.getByRole('spinbutton',{name:'セント調整 (¢)'});
  await field.fill('33');await field.press('Enter');
  await expect(undo).toBeDisabled();
  await page.getByRole('button',{name:/^BPM 120/}).click();
  const bpm=page.getByRole('spinbutton',{name:'BPM',exact:true});await bpm.fill('120');await bpm.press('Enter');
  await page.getByRole('button',{name:'BPM調整を閉じる'}).click();
  await expect(undo).toBeDisabled();
  const p=await anchor.boundingBox(),x=p.x+10,y=p.y+8;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+36,y);
  await expect.poll(async()=> (await anchor.boundingBox()).x).toBeGreaterThan(p.x+30);
  await page.mouse.move(x,y);await page.mouse.up();
  await expect.poll(async()=> (await anchor.boundingBox()).x).toBeCloseTo(p.x,0);
  await expect(undo).toBeDisabled();expect(await getRaw(page)).toBe(before);
  await cents.click();await field.fill('50');await field.press('Enter');
  await expect.poll(async()=>JSON.parse(await getRaw(page)).project.notes[0].cents).toBe(50);
  await expect(undo).toBeEnabled();await undo.click();
  await expect.poll(async()=>JSON.parse(await getRaw(page)).project).toEqual(fixture);
});
