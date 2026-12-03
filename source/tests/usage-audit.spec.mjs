import {test,expect} from '@playwright/test';
import {gridLinePaths} from '../client/src/view.ts';
const key='simple-daw-piano-roll:project:v1', viewKey='jianyi-daw-pianororu:view';
const grid=p=>p.getByRole('application',{name:'ピアノロール グリッド'});
const menu=p=>p.getByRole('button',{name:/^メニュー\(音量/});
const roll=p=>p.locator('.roll-scroll').last();
const saved=p=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)).project,key);
const note=(id,start,midi=60,duration=4,cents=0)=>({id,start,midi,duration,cents});
async function fixture(page,{notes=[],texts=[],strokes=[],view={},width=390,height=844}={}){
  await page.setViewportSize({width,height});
  await page.addInitScript(({key,viewKey,notes,texts,strokes,view})=>{
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({updatedAt:null,project:{bpm:120,notes,texts,strokes}}));
    if(!localStorage.getItem(viewKey))localStorage.setItem(viewKey,JSON.stringify({cellW:18,rowH:20,sl:0,st:800,loop:false,...view}));
  },{key,viewKey,notes,texts,strokes,view});
  await page.goto('./');await expect(grid(page)).toBeVisible();
}
async function center(locator){const b=await locator.boundingBox();return {x:b.x+b.width/2,y:b.y+b.height/2};}
async function press(page,locator){const p=await center(locator);await page.mouse.move(p.x,p.y);await page.mouse.down();return p;}
async function releaseAt(page,locator){const p=await center(locator);await page.mouse.move(p.x,p.y);await page.mouse.up();}

test('fractional grid coordinates use independent musical boundaries for every bar beat step and pitch',()=>{
  for(const [w,h] of [[1,1],[2.63,3.79],[7.27,11.37],[18.123456,20.6789],[48,40]]){
    const p=gridLinePaths(w,h);
    const xs=[...Object.entries(p).filter(([k])=>k!=='pitches').flatMap(([k,v])=>[...v.matchAll(/M([^ ]+) 0V([^ ]+)/g)].map(m=>({k,x:Number(m[1])})))].sort((a,b)=>a.x-b.x);
    expect(xs).toHaveLength(129);
    for(let i=0;i<129;i++){
      expect(xs[i].x).toBeCloseTo(i*w,9);
      expect(xs[i].k).toBe(i%16===0?'bars':i%4===0?'beats':'steps');
    }
    const ys=[...p.pitches.matchAll(/M0 ([^ ]+)H([^ ]+)/g)].map(m=>Number(m[1]));
    expect(ys).toHaveLength(121);
    ys.forEach((y,i)=>expect(y).toBeCloseTo(i*h,9));
  }
});

test('fractional zoom at far score positions aligns keys rulers notes and painted grid lines',async({page})=>{
  await fixture(page,{notes:[note('late',112,12,2)],view:{cellW:7.27,rowH:11.37,sl:10000,st:10000}});
  const g=grid(page),keys=page.getByRole('button',{name:/^鍵盤 /});
  async function alignment(){
    await roll(page).evaluate(e=>{e.scrollLeft=e.scrollWidth;e.scrollTop=e.scrollHeight;});
    const dims=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),viewKey),w=dims.cellW,h=dims.rowH;
    const box=await g.boundingBox(),rows=await keys.evaluateAll(es=>es.map(e=>e.getBoundingClientRect().top));
    expect(rows).toHaveLength(120);
    rows.forEach((y,i)=>expect(Math.abs(y-(box.y+i*h))).toBeLessThan(.06));
    const ruler=page.getByRole('button',{name:/^再生位置を設定/});
    const ticks=await ruler.locator('span').evaluateAll(es=>es.filter(e=>/^\d+$/.test(e.textContent)).map(e=>e.getBoundingClientRect().left));
    expect(ticks).toHaveLength(8);
    ticks.forEach((x,i)=>expect(Math.abs(x-(box.x+i*16*w))).toBeLessThan(.06));
    const n=await page.locator('[data-note-id="late"]').boundingBox();
    expect(Math.abs(n.x-(box.x+112*w+Math.min(1,w/4)))).toBeLessThan(.06);
    expect(Math.abs(n.y-(box.y+107*h+Math.min(1.5,h/4)))).toBeLessThan(.06);
    const layer=g.locator('[data-grid-lines]');
    await expect(layer).toBeAttached();
    expect(await layer.locator('path').count()).toBe(4);
    const bar=await layer.locator('[data-grid-axis="bar"]').getAttribute('d');
    expect(bar).toContain('M'+112*w+' 0V'+120*h);
    // Inspect rendered pixels at a late visible bar, not just the CSS/DOM
    // geometry. Use a row centre without notes or selection highlights.
    const sc=await roll(page).boundingBox();
    const x=ticks.filter(x=>x>sc.x+65&&x<sc.x+sc.width-12).at(-1);
    const y=Math.floor(box.y+(Math.floor((sc.y+sc.height/2-box.y)/h)+.5)*h);
    expect(x).toBeDefined();
    const png=(await page.screenshot({scale:'css'})).toString('base64');
    const contrast=await page.evaluate(async({png,x,y})=>{
      const img=new Image();img.src='data:image/png;base64,'+png;await img.decode();
      const cv=document.createElement('canvas');cv.width=img.width;cv.height=img.height;
      const ctx=cv.getContext('2d');ctx.drawImage(img,0,0);
      const lum=(px)=>{const d=ctx.getImageData(px,y,1,1).data;return (d[0]+d[1]+d[2])/3;};
      const mid=Math.floor(x),peak=Math.max(lum(mid-1),lum(mid),lum(mid+1));
      return peak-Math.min(lum(mid-3),lum(mid+3));
    },{png,x,y});
    expect(contrast).toBeGreaterThan(12);
  }
  await alignment();
  await menu(page).click();await page.getByRole('button',{name:'横ズーム拡大',exact:true}).click();
  await page.getByRole('button',{name:'縦ズーム縮小',exact:true}).click();await menu(page).click();
  await expect.poll(()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).cellW,viewKey)).toBeCloseTo(10.27,6);
  await alignment();
  await page.reload();await expect(g).toBeVisible();await alignment();
});

test('overlapping note hit order matches the foreground highlight and deletion is undoable',async({page})=>{
  await fixture(page,{notes:[note('front',2,60,8),note('back',5,60,8)]});
  const front=page.locator('[data-note-id="front"]'),back=page.locator('[data-note-id="back"]'),b=await front.boundingBox();
  await page.mouse.click(b.x+10,b.y+b.height/2);await expect(front).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'セント調整を閉じる'}).click();
  const a=await back.boundingBox(),x=a.x+10,y=a.y+a.height/2;
  expect(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-note-id]')?.dataset.noteId,{x,y})).toBe('front');
  await page.mouse.dblclick(x,y);await expect(front).toHaveCount(0);await expect(back).toHaveCount(1);
  await expect.poll(async()=> (await saved(page)).notes.map(n=>n.id)).toEqual(['back']);
  await page.getByRole('button',{name:'元に戻す',exact:true}).click();
  await expect(front).toHaveCount(1);await expect(back).toHaveCount(1);
});

test('ruler and loop use one pointer owner; lost capture and blur terminate held audition',async({page})=>{
  await fixture(page,{notes:[note('n',4,60,8)]});
  await page.evaluate(()=>{
    window.__voices=[];const start=OscillatorNode.prototype.start,stop=OscillatorNode.prototype.stop;
    OscillatorNode.prototype.start=function(...a){window.__voices.push('start');return start.apply(this,a);};
    OscillatorNode.prototype.stop=function(...a){window.__voices.push('stop');return stop.apply(this,a);};
  });
  const ruler=page.getByRole('button',{name:/^再生位置を設定/}),b=await ruler.boundingBox();
  const counts=()=>page.evaluate(()=>({starts:window.__voices.filter(x=>x==='start').length,stops:window.__voices.filter(x=>x==='stop').length}));
  await page.mouse.click(b.x+90,b.y+10,{button:'right'});expect(await counts()).toEqual({starts:0,stops:0});
  await page.mouse.move(b.x+90,b.y+10);await page.mouse.down();
  await expect.poll(async()=> (await counts()).starts).toBe(1);
  await ruler.dispatchEvent('pointermove',{pointerId:99,pointerType:'touch',clientX:b.x+300,clientY:b.y+10,isPrimary:false});
  expect(await counts()).toEqual({starts:1,stops:0});
  await ruler.dispatchEvent('lostpointercapture',{pointerId:1,pointerType:'mouse'});
  await expect.poll(async()=> (await counts()).stops).toBe(1);
  await page.mouse.up();await page.mouse.move(b.x+90,b.y+10);await page.mouse.down();
  await expect.poll(async()=> (await counts()).starts).toBe(2);
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  await expect.poll(async()=> (await counts()).stops).toBe(2);
  await page.mouse.up();
  await expect(page.getByRole('button',{name:'再生',exact:true})).toBeVisible();
  await menu(page).click();await page.getByRole('button',{name:/^ループ範囲を作成/}).click();
  if(await menu(page).getAttribute('aria-expanded')==='true')await menu(page).click();
  const end=page.getByRole('slider',{name:/^ループ終了位置ハンドル/}),old=await end.getAttribute('aria-valuenow');
  const e=await press(page,end);await page.mouse.move(e.x-36,e.y);
  await expect(end).not.toHaveAttribute('aria-valuenow',old);
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.mouse.up();
  await expect(end).toHaveAttribute('aria-valuenow',old);
});

test('short landscape viewport retains every snap and cent preset and blur cancels press selection',async({page})=>{
  await fixture(page,{width:844,height:320,notes:[note('n',4)],view:{st:1100}});
  const magnet=page.getByRole('button',{name:/^クオンタイズ\(磁石\)/});
  await press(page,magnet);
  const list=page.getByRole('listbox',{name:/^クオンタイズ一覧/});await expect(list).toBeVisible();
  const items=await list.getByRole('option').all();expect(items).toHaveLength(12);
  for(const item of items){const b=await item.boundingBox();expect(b.y).toBeGreaterThanOrEqual(0);expect(b.y+b.height).toBeLessThanOrEqual(320);expect(b.height).toBeGreaterThan(12);}
  await releaseAt(page,items.at(-1));await expect(list).not.toBeVisible();await expect(magnet).toHaveAttribute('aria-label',/Bar/);
  await press(page,magnet);await expect(list).toBeVisible();
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await expect(list).not.toBeVisible();await page.mouse.up();
  await expect(magnet).toHaveAttribute('aria-label',/Bar/);
  // Bar snap could move the selected note only if one was selected: select it now.
  await page.locator('[data-note-id="n"]').click();
  const cent=page.getByRole('button',{name:/^セントプリセット 現在/});
  await press(page,cent);const cl=page.getByRole('listbox',{name:'セントプリセット一覧'});
  await expect(cl).toBeVisible();
  for(const item of await cl.getByRole('option').all()){const b=await item.boundingBox();expect(b.y).toBeGreaterThanOrEqual(0);expect(b.y+b.height).toBeLessThanOrEqual(320);}
  await releaseAt(page,cl.locator('[data-cent="50"]'));
  await expect.poll(async()=> (await saved(page)).notes[0].cents).toBe(50);
});

test('inline cents commit before selecting a different note; new placement inherits that value',async({page})=>{
  await fixture(page,{notes:[note('a',4),note('b',12,62)]});
  await page.locator('[data-note-id="a"]').click();
  await page.getByRole('button',{name:/^セント 0¢/}).click();
  const field=page.getByRole('spinbutton',{name:'セント調整 (¢)'});await field.fill('37');
  await page.locator('[data-note-id="b"]').click();
  await expect.poll(async()=> (await saved(page)).notes.map(n=>n.cents)).toEqual([37,0]);
  await page.mouse.click(115,350);
  await expect.poll(async()=> (await saved(page)).notes.length).toBe(3);
  expect((await saved(page)).notes.at(-1).cents).toBe(37);
});

test('BPM draft commits on page departure and cancelled range drag does not leak into next edit',async({page})=>{
  await fixture(page);
  const bpm=page.getByRole('button',{name:/^BPM \d/});
  await bpm.click();const field=page.getByRole('spinbutton',{name:'BPM',exact:true});await field.fill('133');
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await expect.poll(async()=> (await saved(page)).bpm).toBe(133);
  const slider=page.getByRole('slider',{name:'BPMスライダー'});
  const p=await press(page,slider);await page.mouse.move(p.x+50,p.y);
  await expect(bpm).not.toHaveText('133');
  await slider.dispatchEvent('lostpointercapture',{pointerId:1,pointerType:'mouse'});
  await page.mouse.up();await expect(bpm).toHaveText('133');
  await page.getByRole('button',{name:'BPMを上げる'}).click();
  await expect.poll(async()=> (await saved(page)).bpm).toBe(134);
});

test('memo text is committed when an outside pointer selects another object',async({page})=>{
  await fixture(page,{notes:[note('a',4,60)],texts:[{id:'memo',x:4,y:63.5,text:'before',color:'#ffffff',size:14}]});
  await page.getByRole('button',{name:'ツール: テキスト',exact:true}).click();
  await page.getByRole('button',{name:'テキストメモ: before'}).click();
  const text=page.getByRole('textbox',{name:'テキストメモ内容'});
  await text.fill('after');
  await page.getByRole('button',{name:'ツール: ノート',exact:true}).click();
  await page.locator('[data-note-id="a"]').click();
  await expect.poll(async()=> (await saved(page)).texts[0].text).toBe('after');
  await page.getByRole('button',{name:'元に戻す',exact:true}).click();
  await expect.poll(async()=> (await saved(page)).texts[0].text).toBe('before');
});
