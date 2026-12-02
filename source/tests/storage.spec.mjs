import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { projectSchema, legacyGeometry, validateForSave } from '../client/src/project.ts';
import { parseView } from '../client/src/view.ts';
const note=(id,start=0,duration=4)=>({id,midi:60,start,duration,cents:0});
const data=(notes=[])=>({bpm:70.5,notes,strokes:[],texts:[]});
test('storage accepts decimal tempo and no arbitrary count/text caps; rejects broken geometry/identity',()=>{
  const p=data(Array.from({length:2001},(_,i)=>note(String(i))));
  p.texts=[{id:'memo',x:0,y:60,text:'a'.repeat(301),color:'#FFFFFF',size:14}];
  expect(projectSchema.safeParse(p).success).toBe(true);
  expect(projectSchema.safeParse(data([note('a',126,4)])).success).toBe(false);
  expect(projectSchema.safeParse(data([note('a'),note('a')])).success).toBe(false);
});
test('view recovers only invalid fields',()=>{
  expect(parseView({cellW:'bad',rowH:30,loopRange:{start:32,end:16},snapIdx:0,showMemos:false,volume:3}))
    .toEqual({rowH:30,snapIdx:0,showMemos:false,volume:1});
});
test('browser restores preferences independently and retains them after reload',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const k='jianyi-daw-pianororu:view';
  await page.addInitScript(key=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({cellW:'bad',rowH:30,sl:123,st:1000,snapIdx:0,loop:false,loopRange:{start:16,end:32},followPlay:true,showLabels:false,scrubAudition:false,showMemos:false,metro:true,paletteMin:true,volume:.4}));},k);
  await page.goto('./');
  const grid=page.getByRole('application',{name:'ピアノロール グリッド'});
  await expect(grid).toBeVisible();
  expect(await grid.evaluate(e=>e.clientWidth)).toBe(2304);
  expect(await grid.evaluate(e=>e.clientHeight)).toBe(3600);
  await expect(page.getByRole('button',{name:/クオンタイズ\(磁石\) 現在/})).toHaveAttribute('aria-pressed','false');
  await expect(page.getByRole('button',{name:'再生ヘッドに追従'})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:'メモ・手書きの表示切替'})).toHaveAttribute('aria-pressed','false');
  await expect(page.getByRole('button',{name:'ループ再生(範囲指定あり)'})).toHaveAttribute('aria-pressed','false');
  await page.getByRole('button',{name:'再生ヘッドに追従'}).click();
  await page.reload();
  await expect(page.getByRole('button',{name:'再生ヘッドに追従'})).toHaveAttribute('aria-pressed','false');
  const v=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),k);
  expect(v).toMatchObject({rowH:30,snapIdx:0,loop:false,loopRange:{start:16,end:32},showLabels:false,scrubAudition:false,showMemos:false,metro:true,paletteMin:true,volume:.4});
});

test('only loaded legacy overflow geometry may be saved; no new invalid notes',()=>{
  const original=data([note('old',126,4)]);
  const legacy=legacyGeometry(original);
  expect(validateForSave(original,legacy)).toEqual(original);
  expect(validateForSave(data([note('old',126,2)]),legacy)).toEqual(data([note('old',126,2)]));
  expect(()=>validateForSave(data([note('new',126,4)]),legacy)).toThrow();
  expect(()=>validateForSave(data([note('old',127,4)]),legacy)).toThrow();
});
test('legacy end-overflow remains intact, editing continues, explicit edge repair and undo work',async({page})=>{
  const key='simple-daw-piano-roll:project:v1',original=data([note('old',126,4)]),raw=JSON.stringify({project:original,updatedAt:null});
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(({key,raw})=>{if(!localStorage.getItem(key))localStorage.setItem(key,raw);},{key,raw});
  await page.goto('./');
  const grid=page.getByRole('application',{name:'ピアノロール グリッド'});
  await expect(grid).toBeVisible();
  const notice=page.getByRole('status').filter({hasText:'旧版の終端超過'});
  await expect(notice).toBeVisible();
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBe(raw);
  const download=page.waitForEvent('download');
  await notice.getByRole('button',{name:'バックアップ',exact:true}).click();
  expect(JSON.parse(await readFile(await (await download).path(),'utf8')).project).toEqual(original);
  const stored=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).project,key);
  await page.getByRole('button',{name:/^BPM 70.5/}).click();
  await page.getByRole('button',{name:'BPMを上げる'}).click();
  await page.getByRole('button',{name:'BPM調整を閉じる'}).click();
  expect(await stored()).toEqual({...original,bpm:71.5});
  await page.locator('.roll-scroll').last().evaluate(e=>e.scrollLeft=e.scrollWidth);
  const n=page.locator('[data-note-id="old"]'),b=await n.boundingBox();
  await page.mouse.move(b.x+b.width-4,b.y+8);await page.mouse.down();await page.mouse.move(b.x+b.width-24,b.y+8);await page.mouse.up();
  await expect.poll(async()=> (await stored()).notes[0].duration).toBe(1);
  await expect(notice).not.toBeVisible();
  await page.getByRole('button',{name:'元に戻す',exact:true}).click();
  expect((await stored()).notes).toEqual(original.notes);
  await expect(notice).toBeVisible();
  await page.reload();await expect(notice).toBeVisible();
  expect((await stored()).notes).toEqual(original.notes);
});
test('unsupported old pitch remains raw and downloadable rather than rewritten',async({page})=>{
  const key='simple-daw-piano-roll:project:v1',raw=JSON.stringify({project:data([{...note('a'),midi:127}]),updatedAt:null});
  await page.addInitScript(({key,raw})=>localStorage.setItem(key,raw),{key,raw});
  await page.goto('./');
  await expect(page.getByText('読み込みに失敗しました。')).toBeVisible();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'保存データをバックアップ'}).click();
  expect(await readFile(await (await download).path(),'utf8')).toBe(raw);
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBe(raw);
});
