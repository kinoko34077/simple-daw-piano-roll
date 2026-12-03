import { test, expect } from '@playwright/test';
const key='simple-daw-piano-roll:project:v1';
const grid=p=>p.getByRole('application',{name:'ピアノロール グリッド'});
const notes=p=>p.locator('[data-note-id]');
const raw=p=>p.evaluate(k=>localStorage.getItem(k),key);
async function open(p){await p.goto('./');await expect(grid(p)).toBeVisible();}
test('cancelled preset releases neither modify the note nor apply a new snap',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  await page.mouse.click(100,450);await expect(notes(page)).toHaveCount(25);
  await expect.poll(async()=>JSON.parse(await raw(page)||'null')?.project.notes.length).toBe(25);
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
  const after=await scroll.evaluate(e=>e.scrollLeft);
  await expect.poll(async()=>JSON.parse(await raw(page)||'null')?.project.notes.at(-1)?.start).toBeGreaterThan(3);
  const saved=await raw(page);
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
  await expect.poll(()=>raw(page)).not.toBe(before);
  const after=await raw(page);expect(after).not.toBe(before);
  const stroke=JSON.parse(after).project.strokes.at(-1);
  expect(stroke.points.length).toBeGreaterThan(1);
  for(const pt of stroke.points){expect(pt.x).toBeGreaterThanOrEqual(0);expect(pt.x).toBeLessThanOrEqual(32);expect(pt.y).toBeGreaterThanOrEqual(0);expect(pt.y).toBeLessThanOrEqual(120);}
});

async function touchFixture(browser,fixture) {
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await context.newPage();
  await page.addInitScript(({key,fixture})=>{
    if (!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify({updatedAt:null,project:{bpm:120,notes:fixture.notes ?? [{id:'anchor',midi:60,start:4,duration:4,cents:33}],texts:[],strokes:[]}}));
    if (!localStorage.getItem('jianyi-daw-pianororu:view')) localStorage.setItem('jianyi-daw-pianororu:view',JSON.stringify({cellW:18,rowH:20,sl:fixture.sl,st:800,snapIdx:1}));
  },{key,fixture});
  await open(page);
  const cdp=await context.newCDPSession(page);
  const send=async(type,touchPoints)=>{await cdp.send('Input.dispatchTouchEvent',{type,touchPoints});await page.waitForTimeout(60);};
  const get=async()=>JSON.parse(await raw(page)).project.notes;
  const anchor=page.locator('[data-note-id="anchor"]');
  return {context,page,send,get,anchor};
}
test('V01 real single-touch move and right-edge resize preserve note identity and cents',async({browser})=>{
  const {context,page,send,get,anchor}=await touchFixture(browser,{sl:0});
  try{
    let b=await anchor.boundingBox();
    const a={id:1,x:Math.round(b.x+10),y:Math.round(b.y+b.height/2)};
    await send('touchStart',[a]);
    await send('touchMove',[{...a,x:a.x+36,y:a.y-20}]);
    await send('touchEnd',[]);
    await expect.poll(async()=> (await get())[0]).toMatchObject({id:'anchor',start:6,midi:61,duration:4,cents:33});
    b=await anchor.boundingBox();
    const edge={id:2,x:Math.round(b.x+b.width-3),y:Math.round(b.y+b.height/2)};
    await send('touchStart',[edge]);
    await send('touchMove',[{...edge,x:edge.x+36}]);
    await send('touchEnd',[]);
    await expect.poll(async()=> (await get())[0]).toMatchObject({id:'anchor',start:6,midi:61,duration:6,cents:33});
    const saved=await anchor.boundingBox();
    await page.reload();
    await expect(anchor).toBeVisible();
    expect((await anchor.boundingBox()).width).toBeCloseTo(saved.width,0);
    expect(await get()).toEqual([{id:'anchor',start:6,midi:61,duration:6,cents:33}]);
  }finally{await context.close();}
});
test('V02 second finger cancels an actual in-progress note move before pan; subsequent move works',async({browser})=>{
  const {context,page,send,get,anchor}=await touchFixture(browser,{sl:0});
  try{
    const b=await anchor.boundingBox();
    const a={id:1,x:Math.round(b.x+10),y:Math.round(b.y+b.height/2)},moved={...a,x:a.x+36,y:a.y-20};
    const before=await raw(page);
    await send('touchStart',[a]);await send('touchMove',[moved]);
    await expect.poll(async()=> (await anchor.boundingBox()).x).toBeGreaterThan(b.x+30);
    expect(await raw(page)).toBe(before);
    const second={id:2,x:290,y:500};
    await send('touchStart',[moved,second]);
    await expect.poll(async()=> (await anchor.boundingBox()).x).toBeCloseTo(b.x,0);
    expect(await raw(page)).toBe(before);
    await send('touchMove',[{...moved,x:moved.x-25,y:moved.y-20},{...second,x:second.x-25,y:second.y-20}]);
    await send('touchEnd',[]);
    expect(await get()).toEqual([{id:'anchor',midi:60,start:4,duration:4,cents:33}]);
    const next=await anchor.boundingBox(),p={id:3,x:Math.round(next.x+10),y:Math.round(next.y+next.height/2)};
    await send('touchStart',[p]);await send('touchMove',[{...p,x:p.x+18}]);await send('touchEnd',[]);
    await expect.poll(async()=> (await get())[0].start).toBe(5);
  }finally{await context.close();}
});
test('V03 diagonal pinch uses independent axes and maintains score anchor; keys pinch vertically',async({browser})=>{
  const {context,page,send,get}=await touchFixture(browser,{sl:200});
  try{
    const g=grid(page);
    const rect=()=>g.evaluate(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};});
    const before=await rect(),mid={x:180,y:350};
    const anchorX=(mid.x-before.x)/before.w,anchorY=(mid.y-before.y)/before.h;
    const a={id:1,x:130,y:300},b={id:2,x:230,y:400};
    await send('touchStart',[a,b]);await send('touchMove',[{...a,x:110,y:280},{...b,x:250,y:420}]);await send('touchEnd',[]);
    const after=await rect();
    expect(after.w/before.w).toBeCloseTo(1.4,2);expect(after.h/before.h).toBeCloseTo(1.4,2);
    expect(Math.abs(after.x+anchorX*after.w-mid.x)).toBeLessThan(2);
    expect(Math.abs(after.y+anchorY*after.h-mid.y)).toBeLessThan(2);
    const k1={id:3,x:20,y:300},k2={id:4,x:20,y:400};
    await send('touchStart',[k1,k2]);await send('touchMove',[{...k1,y:280},{...k2,y:420}]);await send('touchEnd',[]);
    const end=await rect();
    expect(end.w).toBeCloseTo(after.w,0);expect(end.h/after.h).toBeCloseTo(1.4,2);
    expect(Math.abs(end.y+(350-after.y)/after.h*end.h-350)).toBeLessThan(2);
    // Fractional dimensions from both actual pinches must align every
    // absolute key row with the corresponding musical grid boundary.
    const view=await page.evaluate(()=>JSON.parse(localStorage.getItem('jianyi-daw-pianororu:view')));
    const keys=await page.getByRole('button',{name:/^鍵盤 /}).evaluateAll(es=>es.map(e=>e.getBoundingClientRect().top));
    expect(keys).toHaveLength(120);
    keys.forEach((y,i)=>expect(Math.abs(y-(end.y+i*view.rowH))).toBeLessThan(.06));
    const paths=g.locator('[data-grid-lines]');
    await expect(paths.locator('[data-grid-axis="bar"]')).toHaveAttribute('d',new RegExp('M'+String(16*view.cellW).replace('.','\\.')+' 0V'));
    expect(await get()).toHaveLength(1);
  }finally{await context.close();}
});

test('V04 selection drag autoscrolls left/up and right/down without editing notes',async({browser})=>{
  const {context,page,send,get}=await touchFixture(browser,{sl:200});
  try{
    await page.getByRole('button',{name:/^ツール: 選択/}).click();
    const scroll=page.locator('.roll-scroll').last();
    const pos=()=>scroll.evaluate(e=>({x:e.scrollLeft,y:e.scrollTop}));
    const first=await pos(),bounds=await scroll.boundingBox(),a={id:1,x:190,y:350};
    await send('touchStart',[a]);await send('touchMove',[{...a,x:50,y:Math.ceil(bounds.y+25)}]);
    await expect.poll(async()=> (await pos()).x).toBeLessThan(first.x);
    await expect.poll(async()=> (await pos()).y).toBeLessThan(first.y);
    const shifted=await pos();
    await send('touchMove',[{...a,x:380,y:Math.floor(bounds.y+bounds.height-8)}]);
    await expect.poll(async()=> (await pos()).x).toBeGreaterThan(shifted.x);
    await expect.poll(async()=> (await pos()).y).toBeGreaterThan(shifted.y);
    await send('touchEnd',[]);
    expect(await get()).toEqual([{id:'anchor',midi:60,start:4,duration:4,cents:33}]);
  }finally{await context.close();}
});
test('V07 stationary hold selects two notes, then moves the group without changing intervals',async({browser})=>{
  const fixture=[{id:'anchor',midi:60,start:4,duration:4,cents:33},{id:'second',midi:61,start:7,duration:2,cents:-25}];
  const {context,page,send,get,anchor}=await touchFixture(browser,{sl:0,notes:fixture});
  try{
    const b=await anchor.boundingBox(),a={id:1,x:Math.round(b.x-20),y:Math.round(b.y-30)};
    await send('touchStart',[a]);await page.waitForTimeout(550);
    await send('touchMove',[{...a,x:Math.round(b.x+b.width+40),y:Math.round(b.y+b.height+8)}]);
    await send('touchEnd',[]);
    await expect(anchor).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('[data-note-id="second"]')).toHaveAttribute('aria-pressed','true');
    expect(await get()).toEqual(fixture);
    const now=await anchor.boundingBox(),p={id:2,x:Math.round(now.x+10),y:Math.round(now.y+8)};
    await send('touchStart',[p]);await send('touchMove',[{...p,x:p.x+18}]);await send('touchEnd',[]);
    await expect.poll(get).toEqual(fixture.map(n=>({...n,start:n.start+1})));
  }finally{await context.close();}
});
test('V06 held ruler audition does not retrigger within one note, leaves and re-enters correctly',async({browser})=>{
  const {context,page,anchor}=await touchFixture(browser,{sl:0});
  try{
    await page.evaluate(()=>{
      window.__voices=[];const start=OscillatorNode.prototype.start,stop=OscillatorNode.prototype.stop;
      OscillatorNode.prototype.start=function(...args){window.__voices.push(['start',this.type,this.frequency.value]);return start.apply(this,args);};
      OscillatorNode.prototype.stop=function(...args){window.__voices.push(['stop',this.type,this.frequency.value]);return stop.apply(this,args);};
    });
    const ruler=page.getByRole('button',{name:/^再生位置を設定/}),b=await ruler.boundingBox(),y=b.y+10;
    const voices=()=>page.evaluate(()=>window.__voices);
    await page.mouse.move(b.x+81,y);await page.mouse.down();
    await expect.poll(async()=> (await voices()).filter(x=>x[0]==='start').length).toBe(1);
    expect((await voices())[0][2]).toBeCloseTo(440*2**((60-69)/12+33/1200),2);
    await expect.poll(()=>anchor.evaluate(e=>getComputedStyle(e).boxShadow)).toContain('rgb(94, 234, 212)');
    await page.mouse.move(b.x+100,y);await page.mouse.move(b.x+125,y);
    expect((await voices()).filter(x=>x[0]==='start').length).toBe(1);
    await page.mouse.move(b.x+160,y);
    await expect.poll(async()=> (await voices()).filter(x=>x[0]==='stop').length).toBe(1);
    await page.mouse.move(b.x+90,y);
    await expect.poll(async()=> (await voices()).filter(x=>x[0]==='start').length).toBe(2);
    await page.mouse.up();
    await expect.poll(async()=> (await voices()).filter(x=>x[0]==='stop').length).toBe(2);
    await expect.poll(()=>anchor.evaluate(e=>getComputedStyle(e).boxShadow)).toBe('none');
    const menu=page.getByRole('button',{name:/^メニュー\(音量/});
    await menu.click();await page.getByRole('button',{name:/^ループ範囲を作成/}).click();
    if(await menu.getAttribute('aria-expanded')==='true') await menu.click();
    const end=page.getByRole('slider',{name:/^ループ終了位置ハンドル/}),edge=await end.boundingBox();
    const old=Number(await end.getAttribute('aria-valuenow'));
    await page.mouse.move(edge.x+14,edge.y+10);await page.mouse.down();await page.mouse.move(edge.x+14-36,edge.y+10);await page.mouse.up();
    await expect(end).toHaveAttribute('aria-valuenow',String(old-2));
  }finally{await context.close();}
});
test('V08 cent preset grid order, preview pitch, matching note colour and one undo',async({browser})=>{
  const {context,page,anchor,get}=await touchFixture(browser,{sl:0});
  try{
    const b=await anchor.boundingBox();await page.mouse.click(b.x+10,b.y+8);
    await page.evaluate(()=>{window.__targets=[];const f=AudioParam.prototype.setTargetAtTime;AudioParam.prototype.setTargetAtTime=function(v,...args){window.__targets.push(v);return f.call(this,v,...args);};});
    const cent=page.getByRole('button',{name:/^セントプリセット 現在/}),cb=await cent.boundingBox();
    await page.mouse.move(cb.x+cb.width/2,cb.y+cb.height/2);await page.mouse.down();
    const list=page.getByRole('listbox',{name:'セントプリセット一覧'});await expect(list).toBeVisible();
    expect(await list.getByRole('option').evaluateAll(es=>es.map(e=>Number(e.dataset.cent)))).toEqual([100,0,50,-10,33,-25,25,-33,10,-50]);
    const item=list.locator('[data-cent="50"]'),p=await item.boundingBox(),color=await item.evaluate(e=>getComputedStyle(e).backgroundColor);
    await page.mouse.move(p.x+p.width/2,p.y+p.height/2);
    await expect.poll(()=>page.evaluate(()=>window.__targets.some(v=>Math.abs(v-440*2**((60-69)/12+50/1200))<.01))).toBe(true);
    expect((await get())[0].cents).toBe(33);
    await page.mouse.up();
    await expect.poll(async()=> (await get())[0].cents).toBe(50);
    expect(await anchor.evaluate(e=>getComputedStyle(e).backgroundColor)).toBe(color);
    await page.getByRole('button',{name:'元に戻す',exact:true}).click();
    await expect.poll(async()=> (await get())[0].cents).toBe(33);
    await expect(page.getByRole('button',{name:'元に戻す',exact:true})).toBeDisabled();
  }finally{await context.close();}
});
test('V09 magnet lists the full fixed FL labels',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  const magnet=page.getByRole('button',{name:/^クオンタイズ\(磁石\)/}),b=await magnet.boundingBox();
  await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
  const list=page.getByRole('listbox',{name:/^クオンタイズ一覧/});
  await expect(list).toBeVisible();
  expect(await list.getByRole('option').allTextContents()).toEqual(['(none)','Step','1/6 step','1/4 step','1/3 step','1/2 step','1/6 beat','1/4 beat','1/3 beat','1/2 beat','Beat','Bar']);
  await page.mouse.up();await expect(list).not.toBeVisible();
});
test('V10 metronome beat intervals, downbeat frequency, visual feedback and persistence',async({browser})=>{
  const {context,page}=await touchFixture(browser,{sl:0});
  try{
    await page.evaluate(()=>{window.__beats=[];const start=OscillatorNode.prototype.start;OscillatorNode.prototype.start=function(t){if(this.type==='square')window.__beats.push([t,this.frequency.value]);return start.call(this,t);};});
    const bpm=page.getByRole('button',{name:/^BPM 120/});await bpm.click();
    const metro=page.getByRole('button',{name:'メトロノーム OFF'});
    await metro.click();await expect(page.getByRole('button',{name:'メトロノーム ON'})).toBeVisible();
    await page.getByRole('button',{name:'BPM調整を閉じる'}).click();
    await page.getByRole('button',{name:'再生',exact:true}).click();
    await expect.poll(()=>bpm.evaluate(e=>getComputedStyle(e).backgroundColor),{intervals:[20,30,50]}).toMatch(/rgb\((255, 180, 84|94, 234, 212)\)/);
    await expect.poll(()=>page.evaluate(()=>window.__beats.length)).toBeGreaterThanOrEqual(3);
    const beats=await page.evaluate(()=>window.__beats);
    expect(beats.slice(0,3).map(x=>x[1])).toEqual([1960,1318,1318]);
    expect(beats[1][0]-beats[0][0]).toBeCloseTo(.5,3);
    expect(beats[2][0]-beats[1][0]).toBeCloseTo(.5,3);
    await page.getByRole('button',{name:'停止',exact:true}).click();
    await page.reload();await bpm.click();await expect(page.getByRole('button',{name:'メトロノーム ON'})).toBeVisible();
  }finally{await context.close();}
});
test('V11 palette state survives reload; native text selection is limited to inputs',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  const g=grid(page);expect(await g.evaluate(e=>getComputedStyle(e).userSelect)).toBe('none');
  await page.getByRole('button',{name:'ツール: ペン',exact:true}).click();
  await expect(page.getByRole('button',{name:/^ペンの色 #/})).toHaveCount(5);
  await page.getByRole('button',{name:'色パレットを最小化'}).click();
  await expect(page.getByRole('button',{name:/^ペンの色 #/})).toHaveCount(0);
  await page.reload();await page.getByRole('button',{name:'ツール: ペン',exact:true}).click();
  await expect(page.getByRole('button',{name:'色パレットを開く'})).toBeVisible();
  await page.getByRole('button',{name:'色パレットを開く'}).click();
  await expect(page.getByRole('button',{name:/^ペンの色 #/})).toHaveCount(5);
  await page.getByRole('button',{name:/^BPM 70/}).click();
  const field=page.getByRole('spinbutton',{name:'BPM',exact:true});
  expect(await field.evaluate(e=>getComputedStyle(e).userSelect)).toBe('text');
});
test('D02 note visual bounds agree with pitch rows and ruler height',async({browser})=>{
  const {context,page,anchor}=await touchFixture(browser,{sl:0});
  try{
    const b=await anchor.boundingBox(),r=await page.getByRole('button',{name:/^再生位置を設定/}).boundingBox();
    expect(b.height).toBe(17);
    expect(r.height).toBe(22);
    const roll=await page.locator('.roll-scroll').last().boundingBox();
    expect(roll.height/844).toBeGreaterThan(.8);
  }finally{await context.close();}
});

test('V04 placement drag continues extending a note as right edge scrolls',async({browser})=>{
  const {context,page,send,get}=await touchFixture(browser,{sl:0,notes:[]});
  try{
    const sc=page.locator('.roll-scroll').last(),before=await sc.evaluate(e=>e.scrollLeft);
    const a={id:1,x:170,y:350};
    await send('touchStart',[a]);await send('touchMove',[{...a,x:377}]);
    await expect.poll(()=>sc.evaluate(e=>e.scrollLeft)).toBeGreaterThan(before+36);
    await send('touchEnd',[]);
    await expect.poll(async()=> (await get()).length).toBe(1);
    const n=await get();expect(n).toHaveLength(1);expect(n[0].duration).toBeGreaterThan(12);
    expect(n[0].start+n[0].duration).toBeLessThanOrEqual(128);
  }finally{await context.close();}
});


test('UI baseline is enlarged at phone width without overflowing the transport or changing score geometry',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await open(page);
  const top=page.locator('[data-roll-pan-toolbar]').first();
  const tool=page.getByRole('button',{name:'ツール: ノート',exact:true});
  const play=page.getByRole('button',{name:'再生',exact:true});
  const width=await grid(page).evaluate(e=>e.clientWidth);
  expect((await tool.boundingBox()).width).toBeCloseTo(35.2,0);
  expect((await play.boundingBox()).height).toBeCloseTo(39.6,0);
  for(const w of [390,320]){
    await page.setViewportSize({width:w,height:844});
    await expect.poll(()=>top.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
    const menu=page.getByRole('button',{name:/^メニュー\(音量/}),b=await menu.boundingBox();
    expect(b.x+b.width).toBeLessThanOrEqual(w+1);
    await menu.click();await expect(menu).toHaveAttribute('aria-expanded','true');await menu.click();
    expect(await grid(page).evaluate(e=>e.clientWidth)).toBe(width);
  }
});

test('toolbar mouse and real touch drags pan horizontally without activating tools or transport',async({browser})=>{
  const {context,page,send,get}=await touchFixture(browser,{sl:200});
  try{
    const roll=page.locator('.roll-scroll').last(),pos=()=>roll.evaluate(e=>({x:e.scrollLeft,y:e.scrollTop}));
    const original=await pos(),notesBefore=await get();
    const menu=page.getByRole('button',{name:/^メニュー\(音量/});
    const mb=await menu.boundingBox(),p={id:11,x:Math.round(mb.x+mb.width/2),y:Math.round(mb.y+mb.height/2)};
    await send('touchStart',[p]);await send('touchMove',[{...p,x:p.x-85}]);await send('touchEnd',[]);
    await expect.poll(async()=> (await pos()).x).toBeGreaterThan(original.x+70);
    expect((await pos()).y).toBe(original.y);
    await expect(menu).toHaveAttribute('aria-expanded','false');
    const select=page.getByRole('button',{name:/^ツール: 選択/}),b=await select.boundingBox();
    const after=await pos();
    await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
    await page.mouse.move(b.x+b.width/2+75,b.y+b.height/2,{steps:5});await page.mouse.up();
    await expect.poll(async()=> (await pos()).x).toBeLessThan(after.x-60);
    await expect(select).toHaveAttribute('aria-pressed','false');
    const stationary=await pos();await select.click();await expect(select).toHaveAttribute('aria-pressed','true');
    expect(await pos()).toEqual(stationary);
    expect(await get()).toEqual(notesBefore);
  }finally{await context.close();}
});

test('explicit cents commit is retained for new notes, cancellation and selection do not overwrite it',async({browser})=>{
  const {context,page,get,anchor}=await touchFixture(browser,{sl:0});
  try{
    const tool=page.getByRole('button',{name:'ツール: ノート',exact:true});
    await expect(tool).toHaveAttribute('data-input-cents','0');
    await anchor.click();
    const preset=page.getByRole('button',{name:/^セントプリセット 現在/});
    await preset.press('Enter');await page.locator('[data-cent="50"]').click();
    await expect.poll(async()=> (await get())[0].cents).toBe(50);
    await expect(tool).toHaveAttribute('data-input-cents','50');
    const a=await anchor.boundingBox();
    await page.mouse.click(a.x+145,a.y-40);
    await expect.poll(async()=> (await get()).length).toBe(2);
    expect((await get())[1].cents).toBe(50);
    const value=page.getByRole('button',{name:/^セント \+50¢/});
    await value.click();
    const field=page.getByRole('spinbutton',{name:'セント調整 (¢)'});
    await field.fill('-25');await field.press('Escape');
    await expect(tool).toHaveAttribute('data-input-cents','50');
    await value.click();await field.fill('-25');await field.press('Enter');
    await expect(tool).toHaveAttribute('data-input-cents','-25');
    await expect.poll(async()=> (await get())[1].cents).toBe(-25);
    await anchor.click();await expect(tool).toHaveAttribute('data-input-cents','-25');
    await page.mouse.move(a.x+72,a.y-80);await page.mouse.down();
    await page.mouse.move(a.x+108,a.y-80,{steps:4});await page.mouse.up();
    await expect.poll(async()=> (await get()).length).toBe(3);
    expect((await get())[2].cents).toBe(-25);
    await page.getByRole('button',{name:/^ツール: 選択/}).click();
    await page.mouse.dblclick(a.x+40,a.y-120);
    await expect.poll(async()=> (await get()).length).toBe(4);
    expect((await get())[3].cents).toBe(-25);
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('jianyi-daw-pianororu:view')).inputCents)).toBe(-25);
    await page.reload();await expect(tool).toHaveAttribute('data-input-cents','-25');
    await anchor.click();
    await page.getByRole('button',{name:/^セント \+50¢/}).click();
    await field.fill('0');await field.press('Enter');
    await expect(tool).toHaveAttribute('data-input-cents','0');
  }finally{await context.close();}
});


test('toolbar pan tolerates vertical jitter, starts from gaps/disabled controls and reverses at the boundary',async({browser})=>{
  const {context,page,send,get}=await touchFixture(browser,{sl:0});
  try{
    const roll=page.locator('.roll-scroll').last(),pos=()=>roll.evaluate(e=>({x:e.scrollLeft,y:e.scrollTop}));
    const before=await pos(),original=await get();
    const undo=page.getByRole('button',{name:'元に戻す',exact:true});await expect(undo).toBeDisabled();
    const ub=await undo.boundingBox(),a={id:31,x:Math.round(ub.x+ub.width/2),y:Math.round(ub.y+ub.height/2)};
    await send('touchStart',[a]);await send('touchMove',[{...a,y:a.y+14}]);
    await send('touchMove',[{...a,x:a.x-8,y:a.y+14}]);
    await expect.poll(async()=> (await pos()).x).toBeGreaterThanOrEqual(6);
    await send('touchEnd',[]);
    expect((await pos()).y).toBe(before.y);expect(await get()).toEqual(original);
    const top=page.locator('[data-roll-pan-toolbar]').first();
    const b=await top.boundingBox(),p={id:32,x:Math.round(b.x+2),y:Math.round(b.y+b.height/2)};
    await roll.evaluate(e=>{e.scrollLeft=0;});
    // Start in the row padding, overdrag at the left edge, then reverse.
    await send('touchStart',[p]);await send('touchMove',[{...p,x:p.x+65}]);
    expect((await pos()).x).toBe(0);
    await send('touchMove',[{...p,x:p.x+45}]);await expect.poll(async()=> (await pos()).x).toBeGreaterThanOrEqual(19);
    await send('touchEnd',[]);
    await expect(page.getByRole('button',{name:'再生',exact:true})).toBeVisible();
    expect(await get()).toEqual(original);
  }finally{await context.close();}
});

test('note pencil double tap deletes only an existing target and Undo restores it',async({browser})=>{
  const {context,page,send,get,anchor}=await touchFixture(browser,{sl:0});
  try{
    const b=await anchor.boundingBox(),p={id:41,x:Math.round(b.x+12),y:Math.round(b.y+b.height/2)};
    await send('touchStart',[p]);await send('touchEnd',[]);
    await expect(anchor).toBeVisible();
    // The second completed tap of the same existing note deletes.
    await send('touchStart',[p]);await send('touchEnd',[]);
    await expect.poll(async()=> (await get()).length).toBe(0);
    await page.getByRole('button',{name:'元に戻す',exact:true}).click();
    await expect.poll(get).toEqual([{id:'anchor',midi:60,start:4,duration:4,cents:33}]);
    const q=await anchor.boundingBox();
    await page.mouse.dblclick(q.x+12,q.y+q.height/2);
    await expect.poll(async()=> (await get()).length).toBe(0);
    await page.mouse.dblclick(120,350);
    await expect.poll(async()=> (await get()).length).toBe(1);
  }finally{await context.close();}
});

test('long press tooltip stays for about one second after release without activating the control',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  const select=page.getByRole('button',{name:/^ツール: 選択/}),b=await select.boundingBox();
  const tip=page.getByRole('tooltip');
  await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
  await expect(tip).toBeVisible();await page.mouse.up();
  await expect(tip).toBeVisible();
  await expect(select).toHaveAttribute('aria-pressed','false');
  await page.waitForTimeout(450);await expect(tip).toBeVisible();
  await expect(tip).not.toBeVisible({timeout:1500});
  await select.click();await expect(select).toHaveAttribute('aria-pressed','true');
});

test('settings close on outside touch without losing committed BPM or blocking the next action',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);
  const bpm=page.getByRole('button',{name:/^BPM \d/}),menu=page.getByRole('button',{name:/^メニュー\(音量/});
  await bpm.click();const popup=page.getByRole('dialog',{name:'BPM調整'});
  const field=page.getByRole('spinbutton',{name:'BPM',exact:true});await field.fill('123');
  await expect(popup).toBeVisible();
  await page.getByRole('button',{name:'BPMを上げる'}).click();
  await expect(popup).toBeVisible();
  await field.fill('135');
  const tool=page.getByRole('button',{name:'ツール: ノート',exact:true});
  // Use a control outside the popover footprint to exercise click-through.
  await page.getByRole('button',{name:'停止',exact:true}).click();
  await expect(popup).not.toBeVisible();
  await expect(bpm).toHaveText('135');
  await expect.poll(async()=>JSON.parse(await raw(page)||'null')?.project.bpm).toBe(135);
  await menu.click();await expect(page.getByRole('dialog',{name:'メニュー',exact:true})).toBeVisible();
  await bpm.click();await expect(page.getByRole('dialog',{name:'メニュー',exact:true})).not.toBeVisible();
  await expect(popup).toBeVisible();await bpm.click();await expect(popup).not.toBeVisible();
  const magnet=page.getByRole('button',{name:/^クオンタイズ\(磁石\)/});
  await magnet.press('Enter');await expect(page.getByRole('listbox',{name:/^クオンタイズ一覧/})).toBeVisible();
  await tool.click();await expect(page.getByRole('listbox',{name:/^クオンタイズ一覧/})).not.toBeVisible();
});
