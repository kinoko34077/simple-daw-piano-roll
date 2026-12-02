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
