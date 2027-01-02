import type {createCheckpointStore} from './checkpoint-store';
import {activityEvent,recentlyActive} from './wake.ts';

export const changed='kotoba:checkpoint-changed';

/** Retry a pending write across a short upstream outage (which may not fire
 * `online`). Leave durable work queued while idle until the next activity. */
export function watchCheckpoints(page:Window,store:ReturnType<typeof createCheckpointStore>,flush:()=>Promise<void>){
  let timer:number|undefined,sending=false;
  const controller=new AbortController();
  const {signal}=controller;
  const pending=()=>!signal.aborted&&page.navigator.onLine&&recentlyActive()&&store.getSnapshot().length>0;
  async function resume(){
    page.clearTimeout(timer);
    store.sync();
    if(sending||!pending())return;
    sending=true;
    try{await flush()}
    finally{
      sending=false;
      if(pending())timer=page.setTimeout(resume,5000);
    }
  }
  for(const type of [changed,activityEvent,'storage'])page.addEventListener(type,resume,{signal});
  void resume();
  return ()=>{controller.abort();page.clearTimeout(timer)};
}
