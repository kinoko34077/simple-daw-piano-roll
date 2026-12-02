import { test, expect } from '@playwright/test';
const grid=p=>p.getByRole('application',{name:'ピアノロール グリッド'});
const menu=p=>p.getByRole('button',{name:/^メニュー\(音量/});
const key='simple-daw-piano-roll:project:v1';
async function open(p,width=320,height=844){await p.setViewportSize({width,height});await p.goto('./');await expect(grid(p)).toBeVisible();}
for(const width of [320,390])test('cents two-row bar reachable at '+width,async({page})=>{
  await open(page,width);await grid(page).focus();await page.keyboard.press('Control+a');
  const sheet=page.getByRole('dialog',{name:/^セント調整 /});await expect(sheet).toBeVisible();
  const bounds=await sheet.boundingBox();expect(bounds.height).toBeLessThanOrEqual(844*.13);
  for(const b of await sheet.getByRole('button').all()){
    const r=await b.boundingBox();expect(r.x).toBeGreaterThanOrEqual(0);expect(r.x+r.width).toBeLessThanOrEqual(width+1);
  }
  const roll=await page.locator('.roll-scroll').last().boundingBox();expect(roll.y+roll.height).toBeLessThanOrEqual(bounds.y+1);
  await sheet.getByRole('button',{name:/^セント [+-]?\d+¢/}).click();
  const input=sheet.getByRole('spinbutton',{name:'セント調整 (¢)'});
  await expect(input).toBeVisible();
  for(const b of await sheet.getByRole('button').all()){const r=await b.boundingBox();expect(r.x+r.width).toBeLessThanOrEqual(width+1);}
});
test('short viewport menu scrolls and closing resets destructive confirmation',async({page})=>{
  await open(page,320,420);await menu(page).click();
  const dialog=page.getByRole('dialog',{name:'メニュー',exact:true});
  const clear=dialog.getByRole('button',{name:'ノートを全て消去'});
  await clear.click();await expect(clear).toContainText('本当に');
  await page.keyboard.press('Escape');await expect(dialog).not.toBeVisible();
  await menu(page).click();await expect(clear).not.toContainText('本当に');
  expect(await page.locator('[data-note-id]').count()).toBe(24);
});
test('help focus returns and keyboard list selection is not intercepted by playback',async({page})=>{
  await open(page,390);const help=page.getByRole('button',{name:/^ヘルプ\(/});
  await help.focus();await page.keyboard.press('Space');
  const close=page.getByRole('button',{name:'ヘルプを閉じる'});await expect(close).toBeFocused();
  await page.keyboard.press('Tab');await expect(close).toBeFocused();
  await page.keyboard.press('Escape');await expect(help).toBeFocused();
  await expect(page.getByRole('button',{name:'再生',exact:true})).toBeVisible();
  const magnet=page.getByRole('button',{name:/^クオンタイズ\(磁石\)/});
  await magnet.focus();await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox',{name:/クオンタイズ一覧/})).toBeVisible();
  await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox',{name:/クオンタイズ一覧/})).not.toBeVisible();
  await expect(magnet).toBeFocused();
});
test('empty and escaped tempo/cents input preserve original values',async({page})=>{
  await open(page,390);const tempo=page.getByRole('button',{name:/^BPM 70/});
  await tempo.click();const bpm=page.getByRole('spinbutton',{name:'BPM',exact:true});
  await bpm.fill('');await bpm.press('Enter');await expect(tempo).toHaveText('70');
  await bpm.fill('99');await bpm.press('Escape');await expect(tempo).toHaveText('70');
  await page.getByRole('button',{name:'BPM調整を閉じる'}).click();
  await page.mouse.click(100,450);
  const cents=page.getByRole('button',{name:/^セント [+-]?\d+¢/});
  await cents.click();const input=page.getByRole('spinbutton',{name:'セント調整 (¢)'});
  await input.fill('33');await input.press('Enter');
  await expect(cents).toContainText('33');
  await cents.click();await input.fill('');await input.press('Enter');await expect(cents).toContainText('33');
  await cents.click();await input.fill('50');await input.press('Escape');await expect(cents).toContainText('33');
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).project.notes.at(-1).cents,key)).toBe(33);
});
test('short loop handles remain separately reachable',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('jianyi-daw-pianororu:view',JSON.stringify({cellW:2,rowH:20,sl:0,loop:true,loopRange:{start:2,end:3}})));
  await open(page,320);
  const start=page.getByRole('slider',{name:/^ループ開始位置ハンドル/}),end=page.getByRole('slider',{name:/^ループ終了位置ハンドル/});
  const a=await start.boundingBox(),b=await end.boundingBox();expect(a.width).toBe(28);expect(b.width).toBe(28);expect(a.x+a.width).toBeLessThanOrEqual(b.x+0.5);
  await end.focus();await page.keyboard.press('ArrowRight');await expect(end).toHaveAttribute('aria-valuenow','4');
});

test('one delete control is available with cents bar open or dismissed; old note menu is gone',async({page})=>{
  await open(page,390);
  await page.mouse.click(100,450);
  const note=page.locator('[data-note-id]').last();
  const sheet=page.getByRole('dialog',{name:/^セント調整 /}),del=page.getByRole('button',{name:'選択ノートを削除',exact:true});
  await expect(sheet).toBeVisible();await expect(del).toHaveCount(1);
  await expect(sheet.getByRole('button',{name:'選択ノートを削除',exact:true})).toBeVisible();
  const id=await note.getAttribute('data-note-id');
  const b=await note.boundingBox();await page.mouse.click(b.x+8,b.y+b.height/2);
  await expect(page.getByRole('menu',{name:/^ノートメニュー/})).toHaveCount(0);
  await expect(note).toHaveAttribute('aria-pressed','true');
  await sheet.getByRole('button',{name:'セント調整を閉じる'}).click();
  await expect(sheet).not.toBeVisible();await expect(del).toHaveCount(1);
  await del.click();await expect(page.locator('[data-note-id]')).toHaveCount(24);
  await page.getByRole('button',{name:'元に戻す',exact:true}).click();
  await expect(page.locator('[data-note-id]')).toHaveCount(25);
  const restored=page.locator('[data-note-id="'+id+'"]');
  const rb=await restored.boundingBox();
  await page.mouse.dblclick(rb.x+8,rb.y+rb.height/2);
  await expect(restored).toHaveCount(0);
  await expect(page.locator('[data-note-id]')).toHaveCount(24);
  await expect(page.getByRole('menu',{name:/^ノートメニュー/})).toHaveCount(0);
  await page.getByRole('button',{name:'元に戻す',exact:true}).click();
  await expect(restored).toHaveCount(1);
});

test('eraser clears selection of deleted notes and does not destroy hidden annotations',async({page})=>{
  const fixture={bpm:120,notes:[{id:'anchor',midi:60,start:4,duration:4,cents:33}],texts:[{id:'memo',x:3,y:60,text:'保全',color:'#FFFFFF',size:14}],strokes:[]};
  await page.addInitScript(({key,fixture})=>{
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({updatedAt:null,project:fixture}));
    localStorage.setItem('jianyi-daw-pianororu:view',JSON.stringify({cellW:18,rowH:20,sl:0,st:800,snapIdx:1}));
  },{key,fixture});await open(page,390);
  const note=page.locator('[data-note-id="anchor"]'),b=await note.boundingBox();
  await page.mouse.click(b.x+10,b.y+8);
  const selected=page.getByRole('group',{name:'選択中のノート操作'});
  await expect(selected).toBeVisible();
  await page.getByRole('button',{name:/^ツール: 消しゴム/}).click();
  const p=await note.boundingBox();await page.mouse.click(p.x+10,p.y+8);
  await expect(note).toHaveCount(0);await expect(selected).toHaveCount(0);
  const stored=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).project,key);
  await expect.poll(async()=> (await stored()).notes.length).toBe(0);
  const memo=page.getByRole('button',{name:'テキストメモ: 保全'}),m=await memo.boundingBox();
  const toggle=page.getByRole('button',{name:'メモ・手書きの表示切替'});
  await toggle.click();await expect(memo).toHaveCount(0);
  const before=await page.evaluate(k=>localStorage.getItem(k),key);
  await page.mouse.click(m.x+4,m.y+8);
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBe(before);
  await toggle.click();await expect(memo).toBeVisible();
  const visible=await memo.boundingBox();await page.mouse.click(visible.x+4,visible.y+8);
  await expect(memo).toHaveCount(0);
  await expect.poll(async()=> (await stored()).texts.length).toBe(0);
  await page.getByRole('button',{name:'元に戻す',exact:true}).click();
  await expect(memo).toBeVisible();
});

test('both hold lists cancel plain taps and share keyboard selection/focus behavior',async({page})=>{
  await open(page,390);
  await page.mouse.click(100,450);
  const cent=page.getByRole('button',{name:/^セントプリセット 現在/});
  const magnet=page.getByRole('button',{name:/^クオンタイズ\(磁石\)/});
  const cl=page.getByRole('listbox',{name:'セントプリセット一覧'}),ml=page.getByRole('listbox',{name:/クオンタイズ一覧/});
  for(const [button,list] of [[cent,cl],[magnet,ml]]) {
    const before=await button.getAttribute('aria-label');
    await button.click();await expect(list).not.toBeVisible();
    await expect(button).toHaveAttribute('aria-label',before);
    await button.focus();await page.keyboard.press('Enter');await expect(list).toBeVisible();
    await page.keyboard.press('Escape');await expect(list).not.toBeVisible();
    await expect(button).toBeFocused();await expect(button).toHaveAttribute('aria-label',before);
    await page.keyboard.press('Enter');await expect(list).toBeVisible();
    await list.getByRole('option').first().focus();await page.keyboard.press('Enter');
    await expect(list).not.toBeVisible();await expect(button).toBeFocused();
  }
  await expect(cent).toHaveAttribute('aria-label',/現在\+100¢/);
  await expect(magnet).toHaveAttribute('aria-label',/現在\(none\)/);
});
