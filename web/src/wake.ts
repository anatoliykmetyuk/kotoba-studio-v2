import {QueryClient} from '@tanstack/react-query';

export function languageStatus(health?:{ready:boolean;workerReady:boolean}){
  if(!health?.ready)return 'Language tools unavailable';
  return health.workerReady?'Language tools ready':'Language tools on demand';
}

export function createAppClient(page:Window){
  return new QueryClient({defaultOptions:{queries:{
    retry:1,refetchOnWindowFocus:true,staleTime:2000,
    refetchOnReconnect:()=>page.document.visibilityState==='visible',
  }}});
}

// web/sw.js falls back after 8s. Allow a second between host readiness
// and the first data response when deciding whether to revalidate.
const slowWakeMs=7_000;
const cachedReads=new Set(['settings','library','text','word']);

// Only foreground user events renew the window for retrying outstanding work.
// Neither a successful API call nor an error can extend it.
export const activityEvent='kotoba:active';
let lastSignal=-Infinity;
export const recentlyActive=()=>Date.now()-lastSignal<5*60_000;

type ImportJob={kind:string;state:string};
export function importInterval({state:{data,error}}:{state:{data?:ImportJob|ImportJob[];error:unknown}}){
  if(error||!data||!recentlyActive())return false;
  const jobs=Array.isArray(data)?data:[data];
  return jobs.some(job=>job.kind==='import'&&(job.state==='pending'||job.state==='running'))?1000:false;
}

export async function importAccepted(client:QueryClient,id:string){
  // Even a first Library request may have started before the submission.
  void client.cancelQueries({queryKey:['jobs']});
  void client.invalidateQueries({queryKey:['jobs']});
  await client.resetQueries({queryKey:['job',id],exact:true});
}

function revalidate(client:QueryClient,slow:boolean,available:()=>boolean){
  for(const query of client.getQueryCache().findAll({type:'active'})){
    const key=query.queryKey[0];
    if(key!=='health'&&!(slow&&cachedReads.has(String(key))))continue;
    // A refetch during the first read would join the same stale promise.
    // Let that read settle first; never clear local state or cancel edits.
    const refresh=()=>{
      if(available())void client.refetchQueries({type:'active',queryKey:query.queryKey,exact:true},{cancelRefetch:false});
    };
    if(query.state.fetchStatus==='fetching'&&query.promise)void query.promise.then(refresh,refresh);
    else refresh();
  }
}

export function installWakeSignals(page:Window,client:QueryClient,launch?:()=>void) {
  const controller=new AbortController();
  const {signal}=controller;
  const available=()=>!signal.aborted&&page.document.visibilityState==='visible'&&page.navigator.onLine;
  function wake() {
    if(!available())return;
    const idle=!recentlyActive();
    const started=Date.now();
    lastSignal=started;
    // Best effort: offline clients and ordinary stacks without a wake endpoint
    // still render, read from the SW cache and process pending work.
    void page.fetch('/api/v1/wake',{method:'GET',cache:'no-store',signal:AbortSignal.timeout(120_000)})
    .catch(()=>null).then(response=>{
      if(!response?.ok||!available())return;
      revalidate(client,Date.now()-started>=slowWakeMs,available);
    });
    page.dispatchEvent(new Event(activityEvent));
    const history=['activity','history'];
    const today=client.getQueryData<{today:string}>(history)?.today;
    if(today&&started>=Date.parse(today+'T00:00:00+09:00')+86_400_000){
      void client.refetchQueries({type:'active',queryKey:history},{cancelRefetch:false});
    }
    void client.refetchQueries({type:'active',predicate:({queryKey:[key],state})=>
      (key==='job'||key==='jobs')&&(idle||!!state.error)},{cancelRefetch:false});
  }
  function suspend(){lastSignal=-Infinity}
  function resume(){
    if(page.document.visibilityState!=='visible'){suspend();return}
    if(Date.now()-lastSignal>=1000)wake();
    // Mount once, even offline. Hidden prerenders must not wake the proxy
    // indirectly via the app's ordinary initial data queries.
    launch?.();
    launch=undefined;
  }
  page.document.addEventListener('visibilitychange',resume,{signal});
  page.addEventListener('pagehide',suspend,{signal});
  page.addEventListener('pageshow',resume,{signal});
  page.addEventListener('online',wake,{signal});
  function interact(event:Event){
    if(event.isTrusted&&Date.now()-lastSignal>=60_000)wake();
  }
  // Scroll does not bubble from a nested reading panel. No trailing timer:
  // an open tab must never become a heartbeat after the reader leaves.
  for(const type of ['scroll','pointerdown','keydown','input','click','wheel']){
    page.addEventListener(type,interact,{capture:true,passive:true,signal});
  }
  resume();
  return ()=>{suspend();controller.abort()};
}