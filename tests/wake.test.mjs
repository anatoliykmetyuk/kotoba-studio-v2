import assert from 'node:assert/strict';
import {test} from 'node:test';
import {watchCheckpoints,changed} from '../web/src/checkpoint-retry.ts';
import {QueryClient,QueryObserver} from '@tanstack/react-query';
import {setImmediate as settle} from 'node:timers/promises';
import {installWakeSignals,importInterval,importAccepted,createAppClient} from '../web/src/wake.ts';

test('a sleeping native worker is available on demand, not an outage',async()=>{
  const {languageStatus}=await import('../web/src/wake.ts');
  assert.equal(languageStatus({ready:true,workerReady:false}),'Language tools on demand');
  assert.equal(languageStatus({ready:true,workerReady:true}),'Language tools ready');
  assert.equal(languageStatus(undefined),'Language tools unavailable');
});

function fixture() {
  const requests=[];
  const page=Object.assign(new EventTarget(),{
    document:Object.assign(new EventTarget(),{visibilityState:'visible'}),
    navigator:{onLine:true},
    fetch:async (url,options)=>{requests.push({url,...options});return new Response(null,{status:404})},
  });
  return {page,requests};
}

test('visible launch sends a non-blocking uncached wake even without host support',()=>{
  const {page,requests}=fixture();
  const stop=installWakeSignals(page,new QueryClient());
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,'/api/v1/wake');
  assert.equal(requests[0].method,'GET');
  assert.equal(requests[0].cache,'no-store');
  stop();
});

test('wake on foreground, page restore and network return, never hidden or offline',()=>{
  const {page,requests}=fixture();
  const visibility=state=>{
    page.document.visibilityState=state;
    page.document.dispatchEvent(new Event('visibilitychange'));
  };
  page.document.visibilityState='hidden';
  const stop=installWakeSignals(page,new QueryClient());
  page.dispatchEvent(new Event('online'));
  page.dispatchEvent(new Event('pageshow'));
  assert.equal(requests.length,0);
  visibility('visible');
  assert.equal(requests.length,1);
  visibility('hidden');
  page.navigator.onLine=false;
  visibility('visible');
  assert.equal(requests.length,1);
  page.navigator.onLine=true;
  page.dispatchEvent(new Event('online'));
  assert.equal(requests.length,2);
  page.dispatchEvent(new Event('pagehide'));
  page.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
  assert.equal(requests.length,3);
  stop();
  visibility('visible');
  page.dispatchEvent(new Event('online'));
  assert.equal(requests.length,3);
});

test('initial pageshow and a paired restore/visibility event are single wakeups',()=>{
  const {page,requests}=fixture();
  const stop=installWakeSignals(page,new QueryClient());
  page.dispatchEvent(new Event('pageshow'));
  assert.equal(requests.length,1);
  page.dispatchEvent(new Event('pagehide'));
  page.document.dispatchEvent(new Event('visibilitychange'));
  page.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
  assert.equal(requests.length,2);
  stop();
});

test('only trusted foreground input, including captured reader scroll, extends wake once a minute',t=>{
  let now=0;
  t.mock.method(Date,'now',()=>now);
  const {page,requests}=fixture();
  const listen=t.mock.method(page,'addEventListener');
  class Input extends Event { get isTrusted(){return true} }
  const stop=installWakeSignals(page,new QueryClient());
  for(const type of ['scroll','pointerdown','keydown','input','click','wheel']){
    const count=requests.length;
    now+=60_000;
    page.dispatchEvent(new Event(type));
    assert.equal(requests.length,count,'ignore synthetic events');
    page.dispatchEvent(new Input(type));
    page.dispatchEvent(new Input('scroll'));
    now+=59_999;
    page.dispatchEvent(new Input('pointerdown'));
    assert.equal(requests.length,count+1,type);
  }
  const scroll=listen.mock.calls.find(c=>c.arguments[0]==='scroll');
  assert.ok(scroll.arguments[2].capture && scroll.arguments[2].passive);
  now+=600_000;
  page.document.visibilityState='hidden';
  page.dispatchEvent(new Input('scroll'));
  stop();
  page.document.visibilityState='visible';
  page.dispatchEvent(new Input('scroll'));
  assert.equal(requests.length,7);
});

test('network failure is best effort, bounded and retried only on the next event',async()=>{
  const {page,requests}=fixture();
  page.fetch=async (url,options)=>{requests.push(options);throw new TypeError('network down')};
  const stop=installWakeSignals(page,new QueryClient());
  await settle();
  assert.equal(requests.length,1);
  assert.ok(requests[0].signal instanceof AbortSignal);
  page.dispatchEvent(new Event('online'));
  await settle();
  assert.equal(requests.length,2);
  stop();
});

function observe(t,client,key,queryFn) {
  const observer=new QueryObserver(client,{
    queryKey:[key],queryFn,staleTime:Infinity,initialData:'cached',retry:false,
  });
  t.after(observer.subscribe(()=>{}));
  return observer;
}

test('a slow successful wake refreshes only active SW reads and health, not drafts or inactive lessons',async t=>{
  const {page}=fixture(),client=new QueryClient();
  let now=0;
  t.mock.method(Date,'now',()=>now);
  const reads=[];
  for(const key of ['health','library','text','word','settings','practice','word-examples']){
    observe(t,client,key,async()=>{reads.push(key);return 'fresh'});
  }
  client.setQueryData(['text','closed'],'cached');
  let status=404;
  page.fetch=async()=>new Response(null,{status});
  t.after(installWakeSignals(page,client));
  now+=10_000;
  await settle();
  assert.deepEqual(reads,[]);
  status=200;
  page.dispatchEvent(new Event('online'));
  await settle();
  assert.deepEqual(reads,['health']);
  reads.length=0;
  page.dispatchEvent(new Event('online'));
  // Wake readiness can precede the first data response by a second.
  now+=7_000;
  await settle();
  assert.deepEqual(reads.sort(),['health','library','settings','text','word']);
  assert.equal(client.getQueryData(['text','closed']),'cached');
});

test('late SW fallback cannot win the race with a slow wake',async t=>{
  const {page}=fixture(),client=new QueryClient();
  let now=0,reads=0;
  t.mock.method(Date,'now',()=>now);
  const fallback=Promise.withResolvers();
  const observer=new QueryObserver(client,{queryKey:['text','open'],
    queryFn:()=>++reads===1?fallback.promise:'fresh'});
  t.after(observer.subscribe(()=>{}));
  page.fetch=async()=>new Response();
  t.after(installWakeSignals(page,client));
  now+=8_100;
  await settle();
  fallback.resolve('cached');
  await settle();
  assert.equal(observer.getCurrentResult().data,'fresh');
});

test('job observers run only for unfinished imports during recent activity',t=>{
  let now=0;
  t.mock.method(Date,'now',()=>now);
  const {page}=fixture(),stop=installWakeSignals(page,new QueryClient());
  const pending={kind:'import',state:'pending'},running={...pending,state:'running'};
  const interval=(data,error=null)=>importInterval({state:{data,error}});
  for(const data of [undefined,[],{...running,state:'failed'},{...running,state:'ready'},
    [{...running,state:'failed'},{...running,state:'ready'},{...running,kind:'speech'}]]){
    assert.equal(interval(data),false);
  }
  assert.equal(interval(pending),1000);
  assert.equal(interval([running]),1000);
  assert.equal(interval(pending,new Error('unreachable')),false);
  now+=5*60_000;
  assert.equal(interval(running),false);
  page.dispatchEvent(new Event('pageshow'));
  assert.equal(interval(running),1000);
  page.document.visibilityState='hidden';
  page.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(interval([pending]),false);
  stop();
});

test('resume after idle restarts import observation even on the ordinary stack',async t=>{
  const {page}=fixture(),client=new QueryClient();
  let now=0;
  t.mock.method(Date,'now',()=>now);
  t.after(installWakeSignals(page,client));
  const reads=[];
  for(const key of ['job','jobs','practice'])observe(t,client,key,async()=>{reads.push(key);return 'fresh'});
  now+=600_000;
  await settle();
  assert.deepEqual(reads,[]);
  page.dispatchEvent(new Event('pageshow'));
  await settle();
  assert.deepEqual(reads.sort(),['job','jobs']);
});

test('accepted imports and retries restart Library and only the matching filing observer',async t=>{
  const client=new QueryClient(),reads=[];
  for(const key of [['jobs'],['job','failed'],['job','other']]){
    const observer=new QueryObserver(client,{queryKey:key,initialData:'failed',staleTime:Infinity,
      queryFn:async()=>{reads.push(key);return 'pending'}});
    t.after(observer.subscribe(()=>{}));
  }
  await importAccepted(client,'failed');
  assert.deepEqual(reads.sort(),[['job','failed'],['jobs']]);
  assert.equal(client.getQueryData(['job','failed']),'pending');
});

test('the Tokyo calendar catches up on activity, not a midnight network timer',async t=>{
  let now=Date.parse('2026-01-01T23:58:00+09:00'),reads=0;
  t.mock.method(Date,'now',()=>now);
  const {page}=fixture(),client=new QueryClient();
  const history=new QueryObserver(client,{queryKey:['activity','history'],staleTime:Infinity,
    initialData:{today:'2026-01-01'},queryFn:async()=>{reads++;return {today:'2026-01-02'}}});
  t.after(history.subscribe(()=>{}));
  t.after(installWakeSignals(page,client));
  now+=10*60_000;
  await settle();
  assert.equal(reads,0);
  page.dispatchEvent(new Event('pageshow'));
  await settle();
  assert.equal(reads,1);
});

test('checkpoint retries cover an outage but stop when idle and resume with the reader',async t=>{
  let now=0,sends=0,queued=false,recovered=false;
  t.mock.method(Date,'now',()=>now);
  const {page}=fixture();
  const timers=new Set();
  page.setTimeout=page.setInterval=fn=>{timers.add(fn);return fn};
  page.clearTimeout=page.clearInterval=fn=>timers.delete(fn);
  const stop=installWakeSignals(page,new QueryClient());
  const store={sync(){},getSnapshot:()=>queued?[{}]:[]};
  const cleanup=watchCheckpoints(page,store,async()=>{sends++;if(recovered)queued=false});
  await settle();
  assert.equal(timers.size,0);
  queued=true;
  page.dispatchEvent(new Event(changed));
  await settle();
  assert.equal(sends,1);
  const tick=async ms=>{
    now+=ms;
    assert.equal(timers.size,1);
    const [retry]=timers; timers.clear();retry();await settle();
  };
  await tick(5_000);
  assert.equal(sends,2);
  await tick(600_000);
  assert.equal(sends,2);
  assert.equal(timers.size,0);
  recovered=true;
  page.dispatchEvent(new Event('pageshow'));
  await settle();
  assert.equal(sends,3);
  assert.equal(timers.size,0);
  cleanup();stop();
});

test('a background launch defers ordinary API reads until visible but does not gate offline rendering',()=>{
  const {page,requests}=fixture();
  let launches=0;
  page.document.visibilityState='hidden';
  const stop=installWakeSignals(page,new QueryClient(),()=>launches++);
  assert.equal(launches,0);
  page.navigator.onLine=false;
  page.document.visibilityState='visible';
  page.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(launches,1);
  assert.equal(requests.length,0);
  page.navigator.onLine=true;
  page.dispatchEvent(new Event('online'));
  page.dispatchEvent(new Event('pageshow'));
  assert.equal(launches,1);
  assert.equal(requests.length,1);
  stop();
});

test('network return in a hidden tab does not wake through React Query',async t=>{
  const {page}=fixture(),client=createAppClient(page);
  let reads=0;
  const observer=new QueryObserver(client,{queryKey:['library'],staleTime:0,initialData:'cached',
    refetchOnMount:false,queryFn:async()=>{reads++;return 'fresh'}});
  t.after(observer.subscribe(()=>{}));
  page.document.visibilityState='hidden';
  client.getQueryCache().onOnline();
  await settle();
  assert.equal(reads,0);
  page.document.visibilityState='visible';
  client.getQueryCache().onOnline();
  await settle();
  assert.equal(reads,1);
});