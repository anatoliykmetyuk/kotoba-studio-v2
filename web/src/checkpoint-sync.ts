import {useEffect,useSyncExternalStore} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {api,type TextItem} from './api';
import {reconcileTextStatuses} from './word-status';
import {applyCheckpoint,type CheckpointChange} from './checkpoints';
import {createCheckpointStore,nextCheckpointBatch,type QueuedCheckpoint} from './checkpoint-store';
import {changed,watchCheckpoints} from './checkpoint-retry';

function storage(){try{return localStorage}catch{return null}}
const store=createCheckpointStore(storage());

function checkpointPayload(change:QueuedCheckpoint){
 const {start,end,completed,createdAt}=change;
 return {start,end,completed,occurredAt:new Date(createdAt).toISOString()};
}

async function persistCheckpoint(text:TextItem){
 const worker=navigator.serviceWorker?.controller;if(!worker||!('caches' in window))return;
 // Both checkpoint receipts and word receipts use the worker's same write
 // queue. Acknowledge durability before removing the recoverable operation.
 await new Promise<void>((resolve,reject)=>{
  const channel=new MessageChannel();
  const finish=(error?:Error)=>{clearTimeout(timer);channel.port1.close();error?reject(error):resolve()};
  const timer=setTimeout(()=>finish(new Error('Reload the app to finish syncing reading progress.')),8000);
  channel.port1.onmessage=event=>finish(event.data?.ok?undefined:new Error('Could not save reading progress on this device.'));
  worker.postMessage({type:'checkpoint-cache',text:reconcileTextStatuses(text)},[channel.port2]);
 });
}

export function useCheckpointQueue(){return useSyncExternalStore(store.subscribe,store.getSnapshot)}
export function queuedText(text:TextItem,queue:ReturnType<typeof useCheckpointQueue>):TextItem{
 return queue.reduce((current,item)=>applyCheckpoint(current,item),text);
}
export function queueCheckpoint(change:CheckpointChange){store.add(change);dispatchEvent(new Event(changed))}

/** One acknowledged, idempotent writer, including lessons closed while offline. */
export function useCheckpointSync(){
 const client=useQueryClient();
 useEffect(()=>{
  let disposed=false;
  async function send(){
   store.sync();
   while(!disposed&&navigator.onLine){
    store.sync();const batch=nextCheckpointBatch(store.getSnapshot()),item=batch[0];if(!item)break;
    try{
     let result=batch.length===1
      ?await api<TextItem>('/texts/'+item.textId+'/checkpoint',checkpointPayload(item),'PUT',{headers:{'Idempotency-Key':item.id},signal:AbortSignal.timeout(12_000)})
      :await api<TextItem>('/texts/'+item.textId+'/checkpoints',{changes:batch.map(change=>({requestId:change.id,...checkpointPayload(change)}))},'POST',{signal:AbortSignal.timeout(12_000)});
     // An idempotent retry can return an older receipt after another device
     // edited this lesson. Prefer the current view whenever it is reachable.
     try{const current=await api<TextItem>('/texts/'+item.textId,undefined,undefined,{cache:'no-store',signal:AbortSignal.timeout(12_000)});if(current.revision>=result.revision)result=current}catch{}
     const cached=client.getQueryData<TextItem>(['text',item.textId]);if(cached&&cached.revision>result.revision)result=cached;
     // The lesson may be closed: invalidating its inactive query cannot update
     // the service-worker cache. Persist before removing the durable operation.
     await persistCheckpoint(result);
     await client.cancelQueries({queryKey:['text',item.textId],exact:true});
     client.setQueryData(['text',item.textId],result);
     client.setQueryData<TextItem[]>(['library'],old=>old?.map(text=>text.id===item.textId?{...text,readingProgress:result.readingProgress,textState:result.textState}:text));
     store.acknowledge(batch.map(change=>change.id));
     void client.invalidateQueries({queryKey:['word-examples'],refetchType:'none'});
     for(const key of ['text','library','word','explore','practice','activity'])void client.invalidateQueries({queryKey:[key]});
    }catch{break}
   }
  }
  async function flush(){
   if(navigator.locks)await navigator.locks.request('kotoba-checkpoints',{ifAvailable:true},async lock=>{if(lock)await send()});
   else await send();
  }
  const stop=watchCheckpoints(window,store,flush);
  return()=>{disposed=true;stop()};
 },[client]);
}
