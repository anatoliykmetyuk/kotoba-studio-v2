import {randomUUID} from 'node:crypto';
import {test,expect,type APIRequestContext,type Locator} from './fixtures';
import type {TextItem} from '../../web/src/api';
import {dayLabel,readingStreaks} from '../../web/src/statistics-data';

const levels=['learning','familiar','known'] as const;
type Level=typeof levels[number];
type Day=Record<Level,number>&{day:string;reading:number;newToLearning:number;firstLearning:number;firstFamiliar:number;firstKnown:number};
type History={today:string;days:Day[]};

async function get<T>(request:APIRequestContext,path:string):Promise<T>{
 const response=await request.get('/api/v1/'+path);
 expect(response.ok(),path).toBe(true);
 return response.json();
}

async function importLesson(request:APIRequestContext){
 const suffix=randomUUID().replace(/-/g,'').replace(/\d/g,d=>String.fromCharCode(103+Number(d)));
 const title='Statistics acceptance '+suffix;
 // The Latin suffix makes every reading occurrence fresh on repeated runs.
 const response=await request.post('/api/v1/imports',{data:{title,body:'猫。犬。猫。 '+suffix}});
 expect(response.ok()).toBe(true);
 const submitted=await response.json();
 let id:string=submitted.textId;
 if(!id){
  await expect.poll(async()=>{
   const job=await get<{state:string;error:string;result:{textId:string}}>(request,'jobs/'+submitted.jobId);
   expect(job.state,job.error).not.toBe('failed');
   id=job.result.textId;
   return job.state;
  },{timeout:90_000}).toBe('ready');
 }
 return get<TextItem>(request,'texts/'+id);
}

async function graduates(request:APIRequestContext,day:string,state:Level){
 const result=await get<{words:{id:string;surface:string}[]}>(request,`statistics/graduations?day=${day}&state=${state}`);
 return result.words.map(word=>word.id);
}

const words=(n:number)=>n.toLocaleString('en-US')+(n===1?' word read':' words read');
const span=(n:number)=>n+(n===1?' day':' days');

async function expectCalendar(calendar:Locator,history:History){
 const year=history.today.slice(0,4);
 const total=history.days.filter(row=>row.day.startsWith(year+'-')).reduce((n,row)=>n+row.reading,0);
 const {current,longest}=readingStreaks(history);
 await expect(calendar.getByRole('heading',{name:'Reading calendar'})).toBeVisible();
 await expect(calendar.getByRole('combobox',{name:'Calendar year'})).toHaveValue(year);
 await expect(calendar.getByText(words(total)+' in '+year,{exact:true})).toBeVisible();
 await expect(calendar.getByText('Streak: '+span(current),{exact:true})).toBeVisible();
 const longestText='Longest Streak: '+span(longest?.days??0)+(longest?' ('+dayLabel(longest.start)+' to '+dayLabel(longest.end)+')':'');
 await expect(calendar.getByText(longestText,{exact:true})).toBeVisible();
}

test('Statistics counts reading and vocabulary on a square contribution calendar',async({page,request,baseURL,browserName,isMobile},info)=>{
 const activate=(locator:Locator)=>isMobile?locator.tap():locator.click();
 const tooltip=page.getByRole('tooltip');
 async function tapAndRead(mark:Locator,label:string){
  await mark.tap();
  await expect(tooltip).toHaveText(label);
  // Observe the released tap beyond the old 180 ms hover timeout.
  await page.waitForTimeout(350);
  await expect(tooltip).toHaveText(label);
  // Safari need not leave a tapped button focused. Exercise focus loss and
  // trailing compatibility mouse events independently of the native tap.
  await mark.evaluate((button:HTMLElement)=>{
   button.focus({preventScroll:true});
   button.blur();
   for(const type of ['mouseover','mousemove','mouseout']){
    button.dispatchEvent(new MouseEvent(type,{bubbles:true,relatedTarget:document.body}));
   }
  });
  await page.waitForTimeout(350);
  await expect(tooltip).toHaveText(label);
 }
 expect(baseURL).toBe(process.env.KOTOBA_ACCEPTANCE_ORIGIN);
 const origin=new URL(baseURL!);
 expect(origin.protocol).toBe('https:');
 expect(origin.port).toBe('8443');
 const errors:string[]=[];
 page.on('pageerror',error=>errors.push(error.message));
 const lesson=await importLesson(request);
 try{
  const tokens=lesson.sentences.flatMap(sentence=>sentence.tokens);
  const cat=tokens.find(word=>word.surface==='猫')!,dog=tokens.find(word=>word.surface==='犬')!;
  expect(tokens.filter(word=>word.baseId===cat.baseId)).toHaveLength(2);
  for(const word of [cat,dog]){
   const reset=await request.put('/api/v1/words/'+word.baseId+'/status',{data:{state:'new'}});
   expect(reset.ok()).toBe(true);
  }

  const before=await get<History>(request,'statistics/history');
  const day=before.today;
  const beforeDay=before.days.find(row=>row.day===day);
  const previous=await Promise.all(levels.map(level=>graduates(request,day,level)));
  await page.goto('/');
  const calendar=page.getByRole('region',{name:'Reading calendar',exact:true});
  const cells=calendar.locator('button[data-day]');
  const today=cells.and(page.locator('[data-day="'+day+'"]'));
  await expectCalendar(calendar,before);
  await expect(page.getByText(/^(Streak|Words read this week|New words this week)$/)).toHaveCount(0);
  const originalLabel=dayLabel(day)+', '+words(beforeDay?.reading??0);
  await expect(today).toHaveAccessibleName(originalLabel);
  if(isMobile)await tapAndRead(today,originalLabel);
  else{
   await today.hover();
   await expect(tooltip).toHaveText(originalLabel);
  }
  await activate(calendar.getByRole('heading'));
  await expect(tooltip).toBeHidden();
  const nav=page.getByRole('navigation').getByRole('button',{name:'Statistics',exact:true});
  await activate(nav);
  await expect(page.getByRole('heading',{name:'Statistics',exact:true})).toBeVisible();
  await expectCalendar(calendar,before);
  await expect(today).toHaveAccessibleName(originalLabel);
  await activate(page.getByRole('navigation').getByRole('button',{name:'Library',exact:true}));
  await activate(page.getByRole('button').filter({has:page.getByRole('heading',{name:lesson.title,exact:true})}));
  await activate(page.locator('[data-token-id="'+cat.id+'"]'));
  const dialog=page.getByRole('dialog',{name:'Word details'});
  const status=dialog.getByRole('group',{name:'Learning Status'});
  await expect(status.getByRole('button',{name:'Learning',exact:true})).toHaveAttribute('aria-pressed','true');
  const beforeNew=beforeDay?.newToLearning??0;
  await expect.poll(async()=>(await get<History>(request,'statistics/history')).days.find(row=>row.day===day)?.newToLearning).toBe(beforeNew+1);
  // A genuine second New → Learning entry counts again, including on the same day.
  await activate(status.getByRole('button',{name:'New',exact:true}));
  await expect.poll(async()=>(await get<{status:{state:string}}>(request,'words/'+cat.baseId)).status.state).toBe('new');
  await activate(dialog.getByRole('button',{name:'Close word details'}));
  const repeatedCat=tokens.find(word=>word.baseId===cat.baseId&&word.id!==cat.id)!;
  await activate(page.locator('[data-token-id="'+repeatedCat.id+'"]'));
  await expect.poll(async()=>(await get<History>(request,'statistics/history')).days.find(row=>row.day===day)?.newToLearning).toBe(beforeNew+2);
  await activate(status.getByRole('button',{name:'Familiar',exact:true}));
  await expect.poll(async()=>(await get<{status:{state:string}}>(request,'words/'+cat.baseId)).status.state).toBe('familiar');
  await activate(dialog.getByRole('button',{name:'Close word details'}));
  await activate(page.getByRole('checkbox',{name:'Complete section 1',exact:true}));
  await expect.poll(async()=>(await get<TextItem>(request,'texts/'+lesson.id)).textState).toBe('completed');
  const after=await get<History>(request,'statistics/history');
  const row=after.days.find(item=>item.day===day)!;
  expect(row.reading).toBe((beforeDay?.reading??0)+tokens.length);
  // The section advanced the untouched dog directly to Known.
  expect(row.newToLearning).toBe(beforeNew+2);
  for(const [index,level] of levels.entries()){
   const id=level==='known'?dog.baseId:cat.baseId;
   const words=await graduates(request,day,level);
   expect(words).toContain(id);
   expect(new Set(words).size).toBe(words.length);
   expect(row[level]).toBe(words.length);
   expect(row[level]).toBe((beforeDay?.[level]??0)+(previous[index].includes(id)?0:1));
  }

  await activate(page.locator('.reader-toolbar').getByRole('button',{name:'Library',exact:true}));
  await expectCalendar(calendar,after);
  const todayLabel=dayLabel(day)+', '+words(row.reading);
  await expect(today).toHaveAccessibleName(todayLabel);
  await calendar.screenshot({path:info.outputPath('library-reading-calendar.png')});
  await activate(nav);
  await expect(page.getByRole('heading',{name:'Statistics',exact:true})).toBeVisible();
  await expect(page).toHaveURL(/#statistics$/);
  const portrait=page.viewportSize()!.height>page.viewportSize()!.width;
  const insets=portrait?{top:28,left:0,right:0,bottom:22}:{top:0,left:27,right:27,bottom:14};
  if(browserName==='chromium'){
   const cdp=await page.context().newCDPSession(page);
   await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets});
  }else{
   await page.evaluate(values=>{
    for(const [edge,pixels] of Object.entries(values))document.documentElement.style.setProperty('--safe-'+edge,pixels+'px');
   },insets);
  }
  await expectCalendar(calendar,after);
  const heading=page.getByRole('heading',{name:'Statistics',exact:true});
  const viewport=page.viewportSize()!;
  await page.evaluate(()=>window.scrollTo(0,0));
  await expect.poll(()=>heading.evaluate(node=>node.getBoundingClientRect().top)).toBeGreaterThanOrEqual(insets.top);
  const calendarBox=await calendar.boundingBox();
  expect(calendarBox!.x).toBeGreaterThanOrEqual(insets.left);
  expect(calendarBox!.x+calendarBox!.width).toBeLessThanOrEqual(viewport.width-insets.right+1);
  await expect(page.getByLabel('Selected day',{exact:true})).toHaveCount(0);
  await expect(calendar.locator('[aria-pressed], .calendar-selection')).toHaveCount(0);
  await expect(tooltip).toHaveCount(0);
  const volume=page.getByRole('region',{name:'Reading volume'});
  const vocabulary=page.getByRole('region',{name:'Vocabulary progress'});
  const volumeText=await volume.innerText();
  const vocabularyText=await vocabulary.innerText();
  await expect(calendar.locator('.statistics-heading svg')).toHaveCount(3);
  const readings=new Map(after.days.map(d=>[d.day,d.reading]));
  const otherDay=await cells.evaluateAll((buttons,days)=>{
   const dates=buttons.map(button=>(button as HTMLElement).dataset.day!).reverse().slice(1);
   return dates.find(date=>!days.includes(date))??dates[0];
  },after.days.filter(d=>d.reading>0).map(d=>d.day));
  for(const date of otherDay?[otherDay,day]:[day]){
   const cell=cells.and(page.locator('[data-day="'+date+'"]'));
   const label=dayLabel(date)+', '+words(readings.get(date)??0);
   if(isMobile)await tapAndRead(cell,label);
   else{
    await cell.hover();
    await expect(tooltip).toHaveText(label);
   }
   expect(await volume.innerText()).toBe(volumeText);
   expect(await vocabulary.innerText()).toBe(vocabularyText);
  }
  if(!isMobile){
   // The tooltip must not capture the pointer as it leaves the original square.
   expect(await tooltip.evaluate(popup=>{
    const box=popup.getBoundingClientRect();
    return popup.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
   })).toBe(false);
   await today.click();
   const box=(await today.boundingBox())!;
   await page.mouse.move(box.x+box.width+1,box.y+box.height/2);
   await expect(tooltip).toBeHidden({timeout:100});
   await calendar.getByRole('combobox').focus();
   await page.keyboard.press('Tab');
   await expect(today).toBeFocused();
   await expect(tooltip).toHaveText(todayLabel);
   await page.keyboard.press('Escape');
   await expect(tooltip).toBeHidden();
   await today.hover();
  }
  await expect(tooltip).toBeVisible();
  const tooltipBox=(await tooltip.boundingBox())!;
  expect(tooltipBox.x).toBeGreaterThanOrEqual(0);
  expect(tooltipBox.x+tooltipBox.width).toBeLessThanOrEqual(viewport.width+1);
  expect(tooltipBox.y).toBeGreaterThanOrEqual(0);
  expect(tooltipBox.y+tooltipBox.height).toBeLessThanOrEqual(viewport.height+1);
  const boxes=await calendar.locator('.calendar-day, .calendar-future').evaluateAll(nodes=>nodes.map(node=>{
   const {width,height,x,y}=node.getBoundingClientRect();
   return {width,height,x:Math.round(x),y:Math.round(y)};
  }));
  expect(boxes.every(box=>box.width>=8&&box.width<=22&&Math.abs(box.width-box.height)<1)).toBe(true);
  const rows=[...new Set(boxes.map(box=>box.y))].sort((a,b)=>a-b);
  expect(rows).toHaveLength(7);
  const jan1=new Date(after.today.slice(0,4)+'-01-01T00:00:00Z');
  const monday=(8-jan1.getUTCDay())%7;
  expect(boxes[monday].y).toBe(rows[0]);
  expect(boxes[monday+6].y).toBe(rows[6]);
  expect(boxes[monday+6].x).toBe(boxes[monday].x);
  const labels=await calendar.locator('.weekday-labels span').evaluateAll(nodes=>nodes.map(node=>Math.round(node.getBoundingClientRect().y)));
  expect(labels).toEqual([rows[0],rows[2],rows[4]]);
  const columns=[...new Set(boxes.map(box=>box.x))].sort((a,b)=>a-b);
  expect(columns.length).toBeGreaterThan(50);
  expect(columns[1]-columns[0]).toBeGreaterThan(boxes[0].width);
  expect(columns[1]-columns[0]).toBeLessThanOrEqual(boxes[0].width+6);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('reading-calendar.png')});

  await activate(calendar.getByRole('heading'));
  await expect(tooltip).toBeHidden();
  for(const interval of ['Week','Month','Year','Day']){
   const button=page.getByRole('button',{name:interval,exact:true});
   await activate(button);
   await expect(page.getByRole('img',{name:'Words read by '+interval.toLowerCase(),exact:true})).toBeVisible();
   const monday=new Date(day+'T00:00:00Z');
   monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
   const start=interval==='Week'?monday.toISOString().slice(0,10):interval==='Month'?day.slice(0,7)+'-01':interval==='Year'?day.slice(0,4)+'-01-01':day;
   const count=after.days.filter(d=>d.day>=start&&d.day<=day).reduce((n,d)=>n+d.reading,0);
   const marks=volume.getByRole('group',{name:'Inspect words read by '+interval.toLowerCase()}).getByRole('button');
   const mark=marks.last();
   const range=await mark.getAttribute('aria-label');
   expect(range?.endsWith(', '+words(count))).toBe(true);
   if(isMobile){
    if(interval==='Day'&&await marks.count()>1){
     const previous=marks.nth(-2);
     await tapAndRead(previous,(await previous.getAttribute('aria-label'))!);
    }
    await tapAndRead(mark,range!);
   }else{
    // Use the drawn positive bar: its full column also contains blank space.
    const bar=volume.locator('svg rect').last();
    await bar.scrollIntoViewIfNeeded();
    const box=(await bar.boundingBox())!;
    const x=box.x+box.width/2,y=box.y+box.height/2;
    await page.mouse.move(x,y);
    await expect(tooltip).toHaveText(range!);
    await page.mouse.click(x,y);
    await page.mouse.move(x,box.y-2);
    await expect(tooltip).toBeHidden({timeout:100});
    await button.focus();
    await mark.focus();
    await expect(tooltip).toHaveText(range!);
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
    await page.mouse.move(x,y);
    await expect(tooltip).toHaveText(range!);
   }
   await expect(volume.locator('.chart-selected-band, .chart-picks [aria-pressed]')).toHaveCount(0);
   expect(await vocabulary.innerText()).toBe(vocabularyText);
   if(interval==='Day')await page.screenshot({path:info.outputPath('reading-volume-tooltip.png')});
   if(isMobile)await activate(volume.getByRole('heading'));
   else await volume.getByRole('heading').hover();
   await expect(tooltip).toBeHidden();
   if(interval==='Day'){
    const empty=marks.and(volume.getByRole('button',{name:/, 0 words read$/})).first();
    if(await empty.count()){
     await empty.scrollIntoViewIfNeeded();
     const box=(await empty.boundingBox())!;
     await page.mouse.move(box.x+box.width/2,Math.floor(box.y+box.height/2));
     await expect(tooltip).toBeHidden();
     if(isMobile){
      await tapAndRead(empty,(await empty.getAttribute('aria-label'))!);
      await activate(volume.getByRole('heading'));
      await expect(tooltip).toBeHidden();
     }
    }
   }
  }
  await activate(page.getByRole('button',{name:'Cumulative',exact:true}));
  await expect(page.getByRole('img',{name:'Cumulative vocabulary graduations'})).toBeVisible();
  const firstCounts=['firstLearning','firstFamiliar','firstKnown'] as const;
  const totals=firstCounts.map(key=>after.days.reduce((sum,d)=>sum+d[key],0).toLocaleString('en-US'));
  await expect(page.locator('.graduation-counts b')).toHaveText(totals);
  await page.getByRole('img',{name:'Cumulative vocabulary graduations'}).scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('vocabulary-cumulative.png')});
  await activate(page.getByRole('button',{name:'Per day',exact:true}));
  await expect(page.getByRole('img',{name:'Daily vocabulary graduations'})).toBeVisible();
  for(const [index,level] of levels.entries()){
   const label=level[0].toUpperCase()+level.slice(1);
   const button=page.getByRole('button',{name:'Words reaching '+label,exact:true});
   await expect(button.locator('b')).toHaveText(row[level].toLocaleString('en-US'));
   await activate(button);
   const wordList=page.getByRole('list',{name:new RegExp('^Words reaching '+label+' on ')});
   await expect(wordList.getByRole('listitem')).toHaveCount(row[level]);
   await expect(wordList.getByText(index===2?dog.base:cat.base,{exact:true})).toBeVisible();
  }
  await page.reload();
  await expect(page.getByRole('heading',{name:'Statistics',exact:true})).toBeVisible();
  await expect(calendar).toBeVisible();
  await expect(today).toBeAttached();
  expect(errors).toEqual([]);
 }finally{
  const saved=await get<TextItem>(request,'texts/'+lesson.id);
  expect((await request.patch('/api/v1/texts/'+lesson.id,{data:{archived:true,revision:saved.revision}})).ok()).toBe(true);
 }
});
