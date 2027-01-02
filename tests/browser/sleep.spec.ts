import {test,expect} from './fixtures';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const execute=promisify(execFile);
const cli=async(command:string)=>JSON.parse((await execute('./kotoba',['--environment','acceptance',command])).stdout);

test('online launch wakes sleeping services without a manual retry',async({page,request,baseURL},info)=>{
 test.skip(process.env.KOTOBA_SLEEP_TEST!=='1','Requires exclusive access to the acceptance stack.');
 expect(baseURL).toBe(process.env.KOTOBA_ACCEPTANCE_ORIGIN);
 expect(new URL(baseURL!).port).toBe('8443');
 const health=async()=> (await request.get('/api/v1/health')).json();
 expect((await cli('sleep')).sleeping).toBe(true);
 expect(await health()).toMatchObject({sleeping:true,ready:false,workerReady:false});
 expect((await request.get('/sw.js')).ok()).toBe(true);
 expect((await cli('status')).sleeping).toBe(true);
 const start=Date.now();
 await page.goto('/');
 await expect.poll(async()=>(await health()).ready,{timeout:90000}).toBe(true);
 console.log('Cold wake ms',Date.now()-start);
 await expect(page.getByRole('heading',{name:'Library',exact:true})).toBeVisible();
 await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==='activated');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await page.screenshot({path:info.outputPath('awake.png')});
 await page.close();
 // The following project may pause the worker before submitting its first job.
 await cli('worker-restart');
});
