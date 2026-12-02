import { test, expect } from '@playwright/test';
test('representative 1500-note playback frame distribution (informational)',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    const notes=Array.from({length:1500},(_,i)=>({id:'n'+i,midi:i%120,start:(i%128),duration:.5,cents:(i%5-2)*10}));
    const strokes=Array.from({length:100},(_,i)=>({id:'s'+i,color:'#FFFFFF',width:2.2,points:Array.from({length:30},(_,j)=>({x:j/2,y:(i+j)%120}))}));
    localStorage.setItem('simple-daw-piano-roll:project:v1',JSON.stringify({updatedAt:null,project:{bpm:120,notes,strokes,texts:[]}}));
  });
  await page.goto('./');const grid=page.getByRole('application',{name:'ピアノロール グリッド'});await expect(grid).toBeVisible();
  await expect(page.locator('[data-note-id]')).toHaveCount(1500);
  await grid.focus();await page.keyboard.press('Control+a');
  await page.getByRole('button',{name:'再生',exact:true}).click();
  const stats=await page.evaluate(async()=>{
    const ds=[];const start=performance.now();let last=start;
    await new Promise(resolve=>{const frame=(now)=>{ds.push(now-last);last=now;if(now-start>=1500)resolve();else requestAnimationFrame(frame);};requestAnimationFrame(frame);});
    ds.shift();ds.sort((a,b)=>a-b);return {frames:ds.length,medianMs:ds[Math.floor(ds.length/2)],p95Ms:ds[Math.min(ds.length-1,Math.floor(ds.length*.95))],maxMs:ds.at(-1)};
  });
  console.log('ROLL_PERF '+JSON.stringify(stats));
  await page.getByRole('button',{name:'停止',exact:true}).click();
  expect(stats.frames).toBeGreaterThan(0);
});


test('unchanged notes do not regenerate duration labels on playback frames',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    const notes=Array.from({length:120},(_,i)=>({id:'n'+i,midi:i,start:64,duration:.5,cents:0}));
    localStorage.setItem('simple-daw-piano-roll:project:v1',JSON.stringify({updatedAt:null,project:{bpm:120,notes,strokes:[],texts:[]}}));
    const fixed=Number.prototype.toFixed;
    window.__durationFormats=0;
    Number.prototype.toFixed=function(digits){if(Number(this)===.125&&digits===2)window.__durationFormats++;return fixed.call(this,digits);};
  });
  await page.goto('./');
  const grid=page.getByRole('application',{name:'ピアノロール グリッド'});
  await expect(grid.locator('[data-note-id]')).toHaveCount(120);
  expect(await page.evaluate(()=>window.__durationFormats)).toBeGreaterThanOrEqual(120);
  await page.getByRole('button',{name:'再生',exact:true}).click();
  const stats=await grid.evaluate(async g=>{
    const position=()=>parseFloat(g.querySelector('[class~="w-[2px]"][class~="bg-[#ffb454]"]')?.style.left??'NaN');
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    await frame();await frame();
    const before=position();window.__durationFormats=0;
    for(let i=0;i<12;i++)await frame();
    return {before,after:position(),formats:window.__durationFormats};
  });
  console.log('ROLL_UNCHANGED_NOTE_FORMATS '+JSON.stringify(stats));
  expect(stats.after).toBeGreaterThan(stats.before);
  expect(stats.formats).toBe(0);
  await page.getByRole('button',{name:'停止',exact:true}).click();
});

test('memoized note cells preserve playback highlight and keyboard selection',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    const notes=[{id:'first',midi:60,start:0,duration:32,cents:0},{id:'second',midi:62,start:64,duration:.5,cents:50}];
    localStorage.setItem('simple-daw-piano-roll:project:v1',JSON.stringify({updatedAt:null,project:{bpm:120,notes,strokes:[],texts:[]}}));
  });
  await page.goto('./');
  const first=page.locator('[data-note-id="first"]'),second=page.locator('[data-note-id="second"]');
  await expect(first).toHaveAttribute('tabindex','0');
  await page.getByRole('button',{name:'再生',exact:true}).click();
  await expect(first).toHaveCSS('filter','brightness(1.2)');
  await expect(second).toHaveCSS('filter','none');
  await first.focus();await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('ArrowRight');
  await expect(second).toBeFocused();await expect(second).toHaveAttribute('aria-pressed','true');
  await expect(first).toHaveAttribute('aria-pressed','false');
  await expect(second).toHaveAttribute('tabindex','0');
  await expect(first).toHaveCSS('filter','brightness(1.2)');
  await page.getByRole('button',{name:'停止',exact:true}).click();
  await expect(first).toHaveCSS('filter','none');
});

test('playback does not churn global keyboard listener and shortcuts read current state',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    const notes=[{id:'only',midi:60,start:0,duration:32,cents:0}];
    localStorage.setItem('simple-daw-piano-roll:project:v1',JSON.stringify({updatedAt:null,project:{bpm:120,notes,strokes:[],texts:[]}}));
    const add=window.addEventListener,remove=window.removeEventListener;
    window.__keyboardCounts={add:0,remove:0};
    window.addEventListener=function(type,...args){if(type==='keydown')window.__keyboardCounts.add++;return add.call(this,type,...args);};
    window.removeEventListener=function(type,...args){if(type==='keydown')window.__keyboardCounts.remove++;return remove.call(this,type,...args);};
  });
  await page.goto('./');
  const grid=page.getByRole('application',{name:'ピアノロール グリッド'});
  const note=page.locator('[data-note-id="only"]');
  await expect(note).toBeVisible();
  await grid.focus();await page.keyboard.press('Space');
  await expect(page.getByRole('button',{name:'一時停止',exact:true})).toBeVisible();
  const stats=await grid.evaluate(async g=>{
    const position=()=>parseFloat(g.querySelector('[class~="w-[2px]"][class~="bg-[#ffb454]"]')?.style.left??'NaN');
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    await frame();await frame();
    const before=position(),counts={...window.__keyboardCounts};
    for(let i=0;i<12;i++)await frame();
    return {before,after:position(),initial:counts.add,add:window.__keyboardCounts.add-counts.add,remove:window.__keyboardCounts.remove-counts.remove};
  });
  console.log('ROLL_KEYBOARD_SUBSCRIPTION '+JSON.stringify(stats));
  expect(stats.after).toBeGreaterThan(stats.before);
  expect(stats.initial).toBeGreaterThan(0);
  expect(stats.add).toBe(0);expect(stats.remove).toBe(0);
  await page.keyboard.press('Space');
  await expect(page.getByRole('button',{name:'再生',exact:true})).toBeVisible();
  await page.keyboard.press('Control+a');
  await expect(note).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:/^メニュー\(音量/}).click();
  await page.keyboard.press('Delete');await expect(note).toHaveCount(1);
  await page.keyboard.press('Escape');await grid.focus();
  await page.keyboard.press('Delete');await expect(note).toHaveCount(0);
  await page.keyboard.press('Control+z');await expect(note).toHaveCount(1);
});
