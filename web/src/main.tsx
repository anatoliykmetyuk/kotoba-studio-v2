import React,{useState,useEffect,useLayoutEffect,useRef,useMemo,useSyncExternalStore} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider,useQuery,useQueryClient} from '@tanstack/react-query';
import {BookOpen,ChartNoAxesColumn,Search,Plus,ArrowLeft,ArrowUpRight,Check,X,Volume2,Settings2,ChevronRight,MoreHorizontal,RefreshCw,Layers,Play,Sparkles,Folder,SlidersHorizontal,Download} from 'lucide-react';
import {api,waitJob,type TextItem,type Token,type WordDetail,type Sentence,type Example,type State,type Settings,type Job} from './api';
import './style.css';
import {useReadingPosition} from './reading-progress';
import {readingSections,type Checkpoint} from './checkpoints';
import {useCheckpointSync,useCheckpointQueue,queueCheckpoint,queuedText} from './checkpoint-sync';
import {useSpeech} from './speech';
import {Practice} from './practice';
import {Statistics} from './statistics';
import {QueryError} from './query-error';
import {PwaStatus,AppUpdates,usePwaUpdates} from './pwa';
import {useUnifiedActivation} from './pen-activation';
import {useSwipeDismiss,useTokenSelection} from './touch';
import {phraseRange,selectionTokens,type PhraseRange} from './selection';
import {ReaderSettings} from './reader-settings';
import {ReadingDetails} from './reading-details';
import {WordKanji} from './word-kanji';
import {CopyButton} from './copy-button';
import {MissingMeanings} from './missing-meanings';
import {usePopupScrollLock} from './popup-scroll-lock';
import {FuriganaText} from './furigana-text';
import {wordStatuses,displayTextStatuses,patchTextStatus,patchWordStatus,type LearningState} from './word-status';
import {FolderSelector,ImportFiling,scheduleImportFiling,type ExistingFolder} from './import-filing';
const qc=new QueryClient({defaultOptions:{queries:{retry:1,refetchOnWindowFocus:true,staleTime:2000}}});
const sliceText=(s:string,start:number,end?:number)=>Array.from(s).slice(start,end).join('');
const STATES:State[]=['new','learning','familiar','known'];
const navigation=[
 {view:'library',icon:BookOpen,label:'Library'},
 {view:'explore',icon:Search,label:'Explore'},
 {view:'statistics',icon:ChartNoAxesColumn,label:'Statistics'},
] as const;
const defaults:Settings={theme:'system',fontSize:20,lineHeight:1.85,checkpointWords:100,readerLayout:'book',furigana:true};
function useData<T>(key:unknown[],path:string,enabled=true){return useQuery<T>({queryKey:key,queryFn:({signal})=>api<T>(path,undefined,undefined,{signal}),enabled});}
function IconButton({label,children,onClick,disabled=false}:{label:string;children:React.ReactNode;onClick:()=>void;disabled?:boolean}){return <button className="icon-button" aria-label={label} title={label} onClick={onClick} disabled={disabled}>{children}</button>}
function Modal({title,children,onClose,wide=false}:{title:string;children:React.ReactNode;onClose:()=>void;wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null);const backdropPress=useRef(false);const drag=useSwipeDismiss(ref,onClose);usePopupScrollLock(ref);useEffect(()=>{const d=ref.current!;d.showModal();return()=>d.close()},[]);
 function outside(x:number,y:number){const r=ref.current?.getBoundingClientRect();return !!r&&(x<r.left||x>r.right||y<r.top||y>r.bottom)}
 // A mouse drag across child sections can synthesize a click on their common
 // dialog ancestor. Only a press and release outside the box is a backdrop tap.
 return <dialog aria-label={title} ref={ref} style={{transform:drag?`translateY(${drag}px)`:undefined}} className={wide?'wide':''} onCancel={onClose} onPointerDownCapture={e=>{backdropPress.current=e.target===ref.current&&outside(e.clientX,e.clientY)}} onClick={e=>{if(backdropPress.current&&e.target===ref.current&&(e.detail===0||outside(e.clientX,e.clientY)))onClose();backdropPress.current=false}}><div className="popup-drag-area" aria-hidden="true"><div className="sheet-handle"/></div><div className="dialog-head"><h2>{title}</h2><IconButton label="Close" onClick={onClose}><X size={20}/></IconButton></div>{children}</dialog>
}
function App(){
 useCheckpointSync();useUnifiedActivation();const checkpointQueue=useCheckpointQueue();const updates=usePwaUpdates();
 const client=useQueryClient();const [view,setView]=useState<'library'|'read'|'explore'|'practice'|'statistics'>('library');
 const [textId,setTextId]=useState<string|null>(null);const [selected,setSelected]=useState<Token|null>(null);const [importOpen,setImportOpen]=useState(false);const [editing,setEditing]=useState<TextItem|null>(null);const [settingsOpen,setSettingsOpen]=useState(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');
 const [settingsDraft,setSettingsDraft]=useState<Partial<Settings>>({});const settingsDraftRef=useRef<Partial<Settings>>({});const settingsQueue=useRef<Promise<void>>(Promise.resolve());const settingsVersion=useRef(0);const settingsFieldVersions=useRef<Partial<Record<keyof Settings,number>>>({});
 const {data:remoteSettings}=useData<Settings>(['settings'],'/settings');const settings={...defaults,...remoteSettings,fontSize:remoteSettings?.readerLayout==='book'?remoteSettings.fontSize:20,lineHeight:remoteSettings?.lineHeight??1.85,readerLayout:'book' as const,...settingsDraft};
 const {data:storedLibrary=[],isLoading:libraryLoading,error:libraryError}=useData<TextItem[]>(['library'],'/texts');
 const library=storedLibrary.map(item=>{const cached=client.getQueryData<TextItem>(['text',item.id]);if(!cached||!checkpointQueue.some(change=>change.textId===item.id))return item;const pending=queuedText(cached,checkpointQueue);return {...item,readingProgress:pending.readingProgress,textState:pending.textState}});
 const {data:storedText,error:textError}=useData<TextItem>(['text',textId],'/texts/'+textId,!!textId);
 const statusSnapshot=useSyncExternalStore(wordStatuses.subscribe,wordStatuses.getSnapshot);
 const text=storedText?displayTextStatuses(queuedText(displayTextStatuses(storedText,wordStatuses.getConfirmedSnapshot()),checkpointQueue),statusSnapshot,true):undefined;
 const {data:health}=useQuery({queryKey:['health'],queryFn:()=>api<{ready:boolean;workerReady:boolean}>('/health'),refetchInterval:15000});
 const {audioRef,busy,speak,enqueue,stop:stopSpeech}=useSpeech(setError);const settingsPending=useRef<Partial<Settings>>({});const settingsTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 useEffect(()=>{
  function saved(event:Event){
   const {baseId,status}=(event as CustomEvent<{baseId:string;status:LearningState}>).detail;
   client.setQueriesData<TextItem>({queryKey:['text']},old=>old?patchTextStatus(old,baseId,status):old);
   client.setQueriesData<WordDetail>({queryKey:['word']},old=>old?patchWordStatus(old,baseId,status):old);
   setSelected(old=>old?.baseId===baseId&&old.statusRevision<=status.revision?{...old,state:status.state,statusRevision:status.revision}:old);
   for(const key of ['explore','practice'])void client.invalidateQueries({queryKey:[key],refetchType:'none'});
   void client.invalidateQueries({queryKey:['activity']});
   navigator.serviceWorker?.controller?.postMessage({type:'word-status',baseId,status});
  }
  addEventListener('kotoba:word-status-saved',saved);return()=>removeEventListener('kotoba:word-status-saved',saved);
 },[client]);
 const [destination,setDestination]=useState<{id:string;occurrenceId:string;key:number}|null>(null);
 const [range,setRange]=useState<PhraseRange|null>(null);const [phraseReady,setPhraseReady]=useState(false);
 useEffect(()=>{document.documentElement.dataset.theme=settings.theme},[settings.theme]);
 useEffect(()=>{function route(){stopSpeech();const [hash,query]=location.hash.slice(1).split('?');setSelected(null);setRange(null);setPhraseReady(false);if(hash==='explore'||hash==='statistics'){setView(hash);setTextId(null)}else if(hash&&hash!=='practice'){setTextId(hash);setView(new URLSearchParams(query).get('mode')==='practice'?'practice':'read')}else{setView('library');setTextId(null)}}route();addEventListener('hashchange',route);return()=>removeEventListener('hashchange',route)},[]);
 useEffect(()=>{if(!notice)return;const id=setTimeout(()=>setNotice(''),3500);return()=>clearTimeout(id)},[notice]);
 async function perform(fn:()=>Promise<unknown>){setError('');try{await fn()}catch(e){setError((e as Error).message)}}
 function refresh(){client.invalidateQueries({queryKey:['word-examples'],refetchType:'none'});client.invalidateQueries({queryKey:['text']});client.invalidateQueries({queryKey:['library']});client.invalidateQueries({queryKey:['word']});client.invalidateQueries({queryKey:['explore']});client.invalidateQueries({queryKey:['practice']});client.invalidateQueries({queryKey:['activity']})}
 function openText(id:string,occurrenceId?:string){setDestination(occurrenceId?{id,occurrenceId,key:Date.now()}:null);stopSpeech();setTextId(id);setView('read');setSelected(null);setRange(null);setPhraseReady(false);location.hash=id+(occurrenceId?'?sentence='+occurrenceId:'');}
 function openPractice(){if(!textId)return;stopSpeech();setSelected(null);setRange(null);setPhraseReady(false);setDestination(null);setView('practice');location.hash=textId+'?mode=practice'}
 function navigate(v:typeof view){stopSpeech();setView(v);setSelected(null);setRange(null);setPhraseReady(false);if(v!=='read'){setTextId(null);location.hash=v==='library'?'':v}}
 function saveSettings(change:Partial<Settings>){
  const update={...change,readerLayout:'book' as const};
  const version=++settingsVersion.current;for(const key of Object.keys(update) as (keyof Settings)[])settingsFieldVersions.current[key]=version;
  settingsDraftRef.current={...settingsDraftRef.current,...update};setSettingsDraft(settingsDraftRef.current);
  settingsPending.current={...settingsPending.current,...update};clearTimeout(settingsTimer.current);
  settingsTimer.current=setTimeout(flushSettings,350);
 }
 function flushSettings(){
   clearTimeout(settingsTimer.current);
   // Read pending edits when the writer becomes free, so an in-flight save
   // cannot build a queue of obsolete slider positions.
   settingsQueue.current=settingsQueue.current.catch(()=>undefined).then(async()=>{
    const pending=settingsPending.current;const versions={...settingsFieldVersions.current};settingsPending.current={};
    if(!Object.keys(pending).length)return;
    try{
     const result=await api<{payload:string}>('/settings',pending,'PATCH');
     await client.cancelQueries({queryKey:['settings'],exact:true});
     client.setQueryData(['settings'],JSON.parse(result.payload));
     const draft={...settingsDraftRef.current};
     for(const key of Object.keys(pending) as (keyof Settings)[])if(settingsFieldVersions.current[key]===versions[key])delete draft[key];
     settingsDraftRef.current=draft;setSettingsDraft(draft);
    }catch(e){
     settingsPending.current={...pending,...settingsPending.current};
     setError((e as Error).message);
    }
   });
 }


 function currentStatus(token:Token,revision?:number):LearningState{
  const cached=client.getQueryData<WordDetail>(['word',token.baseId])?.status;
  return cached&&cached.revision>=token.statusRevision?cached:{state:token.state,revision:Math.max(token.statusRevision,revision??0)};
 }
 async function status(token:Token,state:State,revision?:number){
  try{await wordStatuses.change(token.baseId,state,currentStatus(token,revision),revision=>api('/words/'+token.wordId+'/status',{state,revision},'PUT'))}
  catch(error){void client.invalidateQueries({queryKey:['word',token.baseId],exact:true});throw error}
 }
 async function learn(token:Token){
  await wordStatuses.change(token.baseId,'learning',currentStatus(token),async()=>{
   const result=await api<{status:LearningState}>('/words/'+token.wordId+'/learn',{});return result.status;
  });
 }
 function selectTokens(anchor:string,end:string,finished:boolean){
  if(!text)return;
  try{const next=phraseRange(text,anchor,end);if(!next)return;stopSpeech();setError('');setSelected(null);setRange(finished&&next.tokens.length<2?null:next);const ready=finished&&next.tokens.length>1;setPhraseReady(ready);
   // Keep play() in the selection-release/tap gesture, using the already mounted
   // player. A mount effect would lose native media activation on mobile.
   if(ready)void speak({text:next.phrase,transient:true});
  }catch(e){setError((e as Error).message)}
 }
 function pick(token:Token,sentence:Sentence){
  setRange(null);setSelected(token);
  if(token.state==='new')void perform(()=>learn(token));
  void speak({text:token.base});
 }
 const activeSection=view==='read'||view==='practice'?'library':view;
 const completed=library.filter(t=>!t.archived&&t.textState==='completed').length;
 return <div className={"app-shell "+(view==='read'?'is-reading':'')}>
  <audio ref={audioRef} preload="none" aria-hidden="true"/><aside className="rail"><a className="brand" href="#" onClick={e=>{e.preventDefault();navigate('library')}}><span className="brand-mark">言</span><span>Kotoba<span className="brand-sub">STUDIO</span></span></a><nav aria-label="Main navigation">{navigation.map(({view:v,icon:Icon,label})=><button key={v} aria-label={label} title={label} aria-current={v===activeSection?'page':undefined} className={v===activeSection?'nav-active':''} onClick={()=>navigate(v)}><Icon size={19}/><span>{label}</span></button>)}</nav><div className="rail-bottom"><span className={'local-dot '+(!health?.workerReady?'quiet':'')}/><span>{health?.workerReady?'Language tools ready':'Language tools unavailable'}</span><button onClick={()=>setSettingsOpen(true)}><Settings2 size={17}/> Settings</button></div></aside>
  <main className="main"><PwaStatus updates={updates}/><ImportFiling/><header className="topbar"><span className="breadcrumb">{view==='read'?'Reading':view[0].toUpperCase()+view.slice(1)}</span><div className="top-actions"><IconButton label="Settings" onClick={()=>setSettingsOpen(true)}><Settings2 size={19}/></IconButton><button className="primary compact" onClick={()=>{setEditing(null);setImportOpen(true)}}><Plus size={17}/><span>Import text</span></button></div></header>
  {(error||libraryError||textError)&&<div className="error" role="alert"><span>{error||(libraryError as Error)?.message||(textError as Error)?.message}</span><button onClick={()=>{setError('');flushSettings();refresh()}}>Retry</button><IconButton label="Dismiss error" onClick={()=>setError('')}><X size={16}/></IconButton></div>}
  {notice&&<div className="toast" role="status"><Check size={17}/>{notice}</div>}
  {view==='library'&&<Library texts={library} loading={libraryLoading} completed={completed} open={openText} importText={()=>{setEditing(null);setImportOpen(true)}}/>}
  {view==='read'&&text&&<div className="reading-layout"><Reader key={text.id} destination={destination?.id===text.id?destination:null} text={text} settings={settings} openOptions={()=>setSettingsOpen(true)} selected={selected} range={range} selectTokens={selectTokens} pick={pick} close={()=>navigate('library')} practice={openPractice} checkpoint={section=>{try{queueCheckpoint({textId:text.id,start:section.start,end:section.end,completed:!section.completed});setError('')}catch(error){setError((error as Error).message);throw error}}} pending={checkpointQueue.some(change=>change.textId===text.id)} edit={()=>{setEditing(text);setImportOpen(true)}} archive={()=>perform(async()=>{await api('/texts/'+text.id,{archived:!text.archived,revision:text.revision},'PATCH');refresh();navigate('library')})}/>{selected&&<WordPanel token={selected} sentence={text.sentences.find(s=>s.tokens.some(t=>t.id===selected.id))} speakSentence={body=>speak({text:body})} close={()=>setSelected(null)} speak={()=>speak({text:selected.base})} speechBusy={busy} change={(s,r)=>perform(()=>status(selected,s,r))} open={openText} onCorrect={()=>{refresh();setSelected(null);setNotice('Meaning updated')}} onError={setError}/>}</div>}
  {view==='explore'&&<Explore open={openText}/>}
  {view==='statistics'&&<Statistics/>}
  {view==='practice'&&text&&<Practice key={text.id} textId={text.id} title={text.title} onClose={()=>openText(text.id)} onError={setError} speak={speak} enqueue={enqueue} stopSpeech={stopSpeech}/>}
  </main>
  <nav className="mobile-nav" aria-label="Mobile navigation">{navigation.map(({view:v,icon:Icon,label})=><button key={v} aria-current={v===activeSection?'page':undefined} className={v===activeSection?'active':''} onClick={()=>navigate(v)}><Icon size={20}/>{label}</button>)}</nav>
  {importOpen&&<ImportDialog previous={editing} onClose={()=>setImportOpen(false)} onImported={id=>{setImportOpen(false);refresh();openText(id)}}/>}
  {settingsOpen&&<Modal title="Settings" onClose={()=>setSettingsOpen(false)}><ReaderSettings settings={settings} change={saveSettings}/><AppUpdates updates={updates}/></Modal>}
  {range&&phraseReady&&range.tokens.length>1&&<PhraseDialog range={range} fontSize={settings.fontSize} speechBusy={busy} speechError={error} speak={()=>speak({text:range.phrase,transient:true})} close={()=>{stopSpeech();setError('');setRange(null);setPhraseReady(false)}}/>}
 </div>
}
function Library({texts,loading,completed,open,importText}:{texts:TextItem[];loading:boolean;completed:number;open:(id:string)=>void;importText:()=>void}){
 const [q,setQ]=useState('');const [filter,setFilter]=useState('all');const [folder,setFolder]=useState('');
 const client=useQueryClient();const completedImports=useRef(new Set<string>());
 const {data:jobs=[]}=useQuery({queryKey:['jobs'],queryFn:()=>api<Job[]>('/jobs'),refetchInterval:1000});
 useEffect(()=>{
  const ready=new Set(jobs.filter(j=>j.kind==='import'&&j.state==='ready').map(j=>j.id));
  const newlyCompleted=[...ready].some(id=>!completedImports.current.has(id));completedImports.current=ready;
  if(newlyCompleted)for(const key of ['library','statistics','text','word','word-examples','explore','practice','activity'])void client.invalidateQueries({queryKey:[key]});
 },[jobs,client]);
 const {data:statistics}=useData<{meanings:number;sentences:number}>(['statistics'],'/statistics');
 const active=texts.filter(t=>filter==='archived'?t.archived:!t.archived).filter(t=>(filter==='all'||filter==='archived'||t.textState===filter)&&(!folder||t.folders?.some(f=>f.name===folder))&&(t.title+' '+t.body).includes(q));

 return <section className="page library-page"><header className="page-heading"><h1>Library</h1></header><div className="stats-row"><div><span className="stat-number">{texts.filter(t=>!t.archived).length}</span><span>texts in your library</span></div><div><span className="stat-number">{completed}</span><span>completed</span></div><div><span className="stat-number">{statistics?.meanings??0}</span><span>meanings in your corpus</span></div></div>
 <div className="library-tools"><div className="tabs">{[['all','All texts'],['new','New'],['completed','Completed'],['archived','Archived']].map(([id,label])=><button key={id} className={filter===id?'active':''} onClick={()=>setFilter(id)}>{label}</button>)}</div><div className="search-field"><Search size={17}/><input aria-label="Search library" placeholder="Find a text…" value={q} onChange={e=>setQ(e.target.value)}/></div><select aria-label="Filter folder" value={folder} onChange={e=>setFolder(e.target.value)}><option value="">All folders</option>{[...new Set(texts.flatMap(t=>(t.folders??[]).map(f=>f.name)))].map(n=><option key={n}>{n}</option>)}</select></div>
 {jobs.filter(j=>j.kind==='import'&&j.state!=='ready').map(j=><div className="job-card" key={j.id}><RefreshCw size={17} className={j.state==='running'?'spin':''}/><JobProgress job={j}/>{j.state==='failed'&&<button onClick={()=>api('/jobs/'+j.id+'/retry',{})}>Retry</button>}</div>)}
 {loading?<p className="empty">Loading…</p>:active.length===0?<div className="empty"><BookOpen size={34}/><h3>{texts.length?'No matching texts':'No texts'}</h3><button className="primary" onClick={importText}><Plus size={17}/>Add text</button></div>:<div className="text-grid">{active.map((t,i)=><button className="text-card" key={t.id} onClick={()=>open(t.id)}><div className="card-top"><span className="card-index">{String(i+1).padStart(2,'0')}</span><span className={'pill '+t.textState}>{t.textState==='completed'?<Check size={12}/>:<span className="dot"/>}{t.textState==='completed'?'Completed':'New'}</span></div><h3>{t.title}</h3><p lang="ja" className="excerpt">{t.body.slice(0,90)}</p><div className="card-bottom"><span>{t.folders?.[0]?.name??'Unfiled'}</span><ChevronRight size={18}/></div><div className="progress-track"><span style={{width:100*t.readingProgress+'%'}}/></div></button>)}</div>}
 </section>
}
function JobProgress({job}:{job:Job}){
 const p=job.progress;const labels:Record<string,string>={queued:'Queued',starting:'Starting',title:'Generating title',dictionary:'Dictionary lookup',saving:'Saving words and sentences',validating:'Validating database',ready:'Completed',failed:'Failed'};
 const duration=(seconds:number)=>seconds<60?Math.ceil(seconds)+'s':Math.ceil(seconds/60)+' min';
 return <div className="import-progress" role="status"><strong>{job.title||'Import'}</strong>{job.state==='failed'?<span>{job.error}</span>:<><span>{labels[p.stage]??p.stage} · {p.percent}%{p.total>0&&['dictionary','saving'].includes(p.stage)?` · ${p.completed}/${p.total} sentences`:''}</span><progress aria-label="Import progress" max={100} value={p.percent}/><small>{duration(p.elapsedSeconds)} elapsed · {p.stalled?`No progress for ${duration(p.secondsSinceProgress)}`:p.estimatedRemainingSeconds!==null?`About ${duration(p.estimatedRemainingSeconds)} remaining`:p.stage==='queued'?'Waiting for worker':'Estimating remaining time…'}</small></>}</div>
}
function ImportDialog({previous,onClose,onImported}:{previous:TextItem|null;onClose:()=>void;onImported:(id:string)=>void}){
 const [title,setTitle]=useState(previous?.title??'');const [body,setBody]=useState(previous?.body??'');const [folder,setFolder]=useState<ExistingFolder|null>(previous?.folders?.[0]??null);const [source,setSource]=useState(previous?.sources?.find(s=>/^https?:/.test(s.url))?.url??'');const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [jobId,setJobId]=useState('');
 const client=useQueryClient();const mounted=useRef(true);const pending=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;pending.current=false}},[]);
 const {data:job,error:jobError}=useQuery({queryKey:['job',jobId],queryFn:({signal})=>api<Job>('/jobs/'+jobId,undefined,undefined,{signal}),enabled:!!jobId&&busy,refetchInterval:query=>['ready','failed'].includes(query.state.data?.state??'')?false:1000});
 function finish(id:string){
  if(!mounted.current||!pending.current)return;
  pending.current=false;setBusy(false);setJobId('');
  for(const key of ['library','statistics','text','word','explore','practice','activity','jobs'])void client.invalidateQueries({queryKey:[key]});
  onImported(id);
 }
 useEffect(()=>{
  if(!mounted.current||!pending.current||!job)return;
  if(job.state==='ready')finish(job.result.textId);
  else if(job.state==='failed'){pending.current=false;setBusy(false);setError(job.error||'Analysis failed. Retry the import or retry from the library.')}
 },[job,onImported,client]);
 function close(){
  mounted.current=false;pending.current=false;
  // Stop only this dialog's observation. The accepted server job keeps running.
  if(jobId)void client.cancelQueries({queryKey:['job',jobId],exact:true});
  onClose();
 }
 async function submit(e:React.FormEvent){
  e.preventDefault();if(pending.current||!mounted.current)return;
  pending.current=true;setError('');setJobId('');setBusy(true);
  try{
   if(previous&&body===previous.body)await api('/texts/'+previous.id,{title,revision:previous.revision},'PATCH');
   if(!mounted.current)return;
   const r=await api<{textId?:string;jobId?:string}>('/imports',{title,body,sourceUrl:source,...(previous?{previousId:previous.id}:{})});
   // A retry may reuse a job ID. Clear its previous terminal snapshot before
   // either the dialog or the independent folder observer reads it.
   if(r.jobId)await client.resetQueries({queryKey:['job',r.jobId],exact:true});
   scheduleImportFiling(r,folder);
   if(!mounted.current)return;
   if(r.textId)finish(r.textId);
   else if(r.jobId){
    if(mounted.current)setJobId(r.jobId);
   }else throw new Error('Import did not return a text or job. Please retry.');
  }catch(e){if(mounted.current){pending.current=false;setError((e as Error).message);setBusy(false)}}
 }
 const displayedError=error||(jobError as Error|null)?.message;
 return <Modal title={previous?'Edit text':'Import text'} onClose={close} wide><form onSubmit={submit} className="import-form"><label>Title<input autoFocus required={!!previous} maxLength={200} placeholder={previous?"Text title":"Optional, generated if blank"} value={title} onChange={e=>setTitle(e.target.value)} disabled={busy}/></label><label>Japanese text<textarea required lang="ja" placeholder="ここに日本語の文章を貼り付けてください。" value={body} onChange={e=>setBody(e.target.value)} maxLength={50000} disabled={busy}/></label><div className="import-meta"><label className="file-button"><Download size={15}/> Load a text file<input type="file" accept=".txt,.md,text/plain" disabled={busy} onChange={async e=>{const f=e.target.files?.[0];if(f){const text=await f.text();if(mounted.current){setBody(text);if(!title)setTitle(f.name.replace(/\.[^.]+$/,''))}}}}/></label><span>{body.length.toLocaleString()} / 50,000</span></div><div className="form-columns"><FolderSelector value={folder?.id??''} onChange={setFolder} disabled={busy} previous={previous?.folders}/><label>Source link <span className="muted">optional</span><input type="url" value={source} onChange={e=>setSource(e.target.value)} placeholder="https://…"/></label></div>{displayedError&&<p role="alert" className="error">{displayedError}</p>}<div className="dialog-footer"><span className="muted">{busy?'Import continues if you close this window.':''}</span><button className="primary" disabled={busy||!body.trim()||!!previous&&!title.trim()}>{busy?<RefreshCw size={16} className="spin"/>:<ArrowUpRight size={17}/>} {busy?'Importing…':previous?'Save revision':'Import & read'}</button></div>{job&&<JobProgress job={job}/>}</form></Modal>
}
function Reader({destination,text,settings,openOptions,selected,range,selectTokens,pick,close,practice,checkpoint,pending,edit,archive}:{destination:{occurrenceId:string;key:number}|null;text:TextItem;settings:Settings;openOptions:()=>void;selected:Token|null;range:PhraseRange|null;selectTokens:(anchor:string,end:string,finished:boolean)=>void;pick:(t:Token,s:Sentence)=>void;close:()=>void;practice:()=>void;checkpoint:(section:Checkpoint)=>void;pending:boolean;edit:()=>void;archive:()=>void}){
 const [menu,setMenu]=useState(false);const [pulse,setPulse]=useState<{end:number;key:number}|null>(null);
 useEffect(()=>{if(!pulse)return;const timer=setTimeout(()=>setPulse(null),900);return()=>clearTimeout(timer)},[pulse?.key]);
 const root=useRef<HTMLElement>(null);const book=useRef<HTMLDivElement>(null);const reflow=useRef<{end:number;top:number}|null>(null);
 useTokenSelection(book,text.id,selectTokens);useReadingPosition(text.id,root);
 useLayoutEffect(()=>{const anchor=reflow.current;if(!anchor)return;const button=root.current?.querySelector<HTMLElement>(`[data-checkpoint-end="${anchor.end}"]`);if(button)window.scrollBy({top:button.getBoundingClientRect().top-anchor.top,behavior:'instant'});reflow.current=null},[text]);
 function toggle(section:Checkpoint,button:HTMLButtonElement){
  reflow.current={end:section.end,top:button.getBoundingClientRect().top};
  try{checkpoint(section);if(!section.completed)setPulse({end:section.end,key:Date.now()})}catch{reflow.current=null}
 }
 const percent=text.textState==='completed'?100:Math.min(99,Math.round(100*text.readingProgress));
 useEffect(()=>{
  const placement=destination?.occurrenceId??new URLSearchParams(location.hash.split('?')[1]).get('sentence');
  if(!placement)return;
  const el=root.current?.querySelector<HTMLElement>(`[data-sentence="${CSS.escape(placement)}"]`);if(!el)return;
  el.scrollIntoView({block:'center'});el.classList.remove('example-highlight');void el.offsetWidth;el.classList.add('example-highlight');
  const timer=setTimeout(()=>el.classList.remove('example-highlight'),2200);return()=>clearTimeout(timer);
 },[text.id,destination?.key]);

 const sections=readingSections(text.sentences,settings.checkpointWords);
 function paragraphs(sentences:Sentence[]){
  const groups:Sentence[][]=[];
  for(const sentence of sentences){const group=groups.at(-1),previous=group?.at(-1);if(!previous||sliceText(text.body,previous.end,sentence.start).includes('\n'))groups.push([sentence]);else group!.push(sentence)}
  return groups;
 }
 return <article className="reader" ref={root} data-text-id={text.id}><div className="reader-toolbar"><button className="back-button" onClick={close}><ArrowLeft size={17}/>Library</button><span className={'pill '+text.textState}>{text.textState==='completed'?'Completed':'New'}</span><div className="reader-tools"><button className="reader-options" aria-label="Reading options" onClick={openOptions}>Aa</button><div className="menu-wrap"><IconButton label="Text options" onClick={()=>setMenu(v=>!v)}><MoreHorizontal size={20}/></IconButton>{menu&&<div className="dropdown"><button onClick={()=>{edit();setMenu(false)}}>Edit text</button><button onClick={()=>{archive();setMenu(false)}}>{text.archived?'Restore text':'Archive text'}</button></div>}</div></div><div className="reader-meter"><div className="reading-progress-track" role="progressbar" aria-label="Reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span className="reading-progress-fill" style={{width:100*text.readingProgress+'%'}}/>{pulse&&<span key={pulse.key} className="reading-progress-flash" onAnimationEnd={()=>setPulse(null)}/>}</div><span aria-hidden="true">{percent}%</span></div></div><div className="reader-heading"><h1>{text.title}</h1><div className="reader-meta"><span>{text.sentences.length} sentences</span><span>·</span><span>{text.sentences.reduce((n,s)=>n+s.tokens.length,0)} words</span>{text.sources.filter(s=>/^https?:/.test(s.url)).map(s=><a key={s.url} href={s.url} target="_blank" rel="noreferrer">Original source <ArrowUpRight size={13}/></a>)}</div></div><div className="reading-legend">{STATES.map(s=><span key={s}><i className={'state-dot '+s}/>{s[0].toUpperCase()+s.slice(1)}</span>)}</div>
 <div ref={book} className="japanese-text book-body" lang="ja" style={{fontSize:settings.fontSize,lineHeight:settings.lineHeight}}>{sections.map((section,sectionIndex)=><React.Fragment key={section.end}>{paragraphs(section.sentences).map((paragraph,index)=><p className="book-paragraph" key={index}>{paragraph.map((sentence,i)=>{let cursor=0;const content:React.ReactNode[]=[];const spans=selectionTokens(sentence);spans.forEach((span,tokenIndex)=>{content.push(sliceText(sentence.body,cursor,span.start));const tail=tokenIndex===spans.length-1?sliceText(sentence.body,span.end):'';const t=span.word;const highlighted=range?.tokens.some(r=>r.id===span.id);content.push(<span className={t&&/^\p{P}+$/u.test(tail)?'word-ending':undefined} key={span.id}>{t?<button className={'token '+t.state+(selected?.id===t.id?' is-selected':'')+(highlighted?' range-selected':'')} onClick={()=>pick(t,sentence)} aria-label={t.meaning?t.surface+' · '+t.meaning:t.surface} data-token-id={t.id} data-selection-id={t.id} data-word-end={sentence.start+t.end}><FuriganaText text={t.surface} reading={settings.furigana&&!['known','familiar'].includes(t.state)?t.reading:''}/></button>:<span className={'reader-literal'+(highlighted?' range-selected':'')} data-selection-id={span.id} data-word-end={sentence.start+span.end}>{span.surface}</span>}{tail}</span>);cursor=tail?Array.from(sentence.body).length:span.end});content.push(sliceText(sentence.body,cursor));return <React.Fragment key={sentence.id}>{i>0?sliceText(text.body,paragraph[i-1].end,sentence.start):null}<span className="sentence-row" data-sentence={sentence.id}><span className="sentence-content">{content}</span></span></React.Fragment>})}</p>)}<div className={"reading-checkpoint"+(section.completed?" is-complete":"")}><span aria-hidden="true"/><button role="checkbox" aria-checked={section.completed} aria-label={`Complete section ${sectionIndex+1}`} data-checkpoint-start={section.start} data-checkpoint-end={section.end} onClick={event=>toggle(section,event.currentTarget)}><span key={pulse?.end===section.end?pulse.key:0} className={pulse?.end===section.end?"checkpoint-pop":undefined}><Check size={23} strokeWidth={2.5}/></span></button><span aria-hidden="true"/></div></React.Fragment>)}</div>
 <div className="book-progress" role="status">{percent}% · {pending?'Waiting to sync checkpoints':'Checkpoints saved'}</div>
 {text.phrases.length>0&&<section className="saved-phrases"><h3>Saved phrases</h3>{text.phrases.map(p=><div key={p.phrase.id}><strong lang="ja">{p.phrase.surface}</strong><span>{p.phrase.meaning}</span></div>)}</section>}
 <footer className="reader-finish"><button className="secondary" onClick={practice}><Layers size={18}/>Practice</button></footer></article>
}
function WordPanel({token,sentence,speakSentence,close,speak,speechBusy,change,open,onCorrect,onError}:{token:Token;sentence?:Sentence;speakSentence:(text:string)=>Promise<void>;close:()=>void;speak:()=>Promise<void>;speechBusy:boolean;change:(s:State,r?:number)=>void;open:(id:string,occurrenceId?:string)=>void;onCorrect:()=>void;onError:(e:string)=>void}){
 const {data:word,error:wordError,isFetching:wordFetching,refetch:retryWord}=useData<WordDetail>(['word',token.baseId],'/words/'+token.baseId);
 const statuses=useSyncExternalStore(wordStatuses.subscribe,wordStatuses.getSnapshot);const pending=statuses.get(token.baseId);
 const savedStatus=word&&word.status.revision>token.statusRevision?word.status:{state:token.state,revision:token.statusRevision};const displayedStatus=pending&&(pending.pending?pending.revision>=savedStatus.revision:pending.revision>savedStatus.revision)?pending:savedStatus;
 const [translation,setTranslation]=useState('');const [translating,setTranslating]=useState(false);async function translateSentence(){if(!sentence)return;setTranslating(true);try{const r=await api<{translation?:string;jobId?:string}>('/translations',{text:sentence.body});setTranslation(r.translation??(await waitJob(r.jobId!)).translation)}catch(e){onError((e as Error).message)}finally{setTranslating(false)}}const [correcting,setCorrecting]=useState(false);const [meaning,setMeaning]=useState('');const [allMeanings,setAllMeanings]=useState(false);
 useEffect(()=>{setCorrecting(false);setMeaning('');setTranslation('');setAllMeanings(false)},[token.id]);
 async function correct(){try{await api('/occurrences/'+token.id+'/meaning',{meaning,reading:word?.reading??token.reading,baseForm:true});onCorrect()}catch(e){onError((e as Error).message)}}
 return <ReadingDetails label="Word details" closeLabel="Close word details" text={word?.surface??token.base} reading={word?.reading??(token.wordId===token.baseId?token.reading:'')} copyLabel="Copy word" pronounceLabel="Pronounce word" speak={speak} busy={speechBusy} close={close}><div className="word-meanings">{wordError&&<QueryError message="Could not load word details." retry={()=>void retryWord()} retrying={wordFetching}/>} {!word?(wordError?null:<p>Loading meanings…</p>):word.meanings.length?<ol>{(allMeanings?word.meanings:word.meanings.slice(0,3)).map(m=><li key={m.id}><span>{m.body}</span><small>{[m.reading,m.partOfSpeech,m.sourceType].filter(Boolean).join(' · ')}</small></li>)}</ol>:<MissingMeanings key={word.id} wordId={word.id}/>}{word&&word.meanings.length>3&&<button className="text-button" aria-expanded={allMeanings} onClick={()=>setAllMeanings(v=>!v)}>{allMeanings?'Show fewer meanings':`Show all meanings (${word.meanings.length})`}</button>}</div>{token.surface!==token.base&&<div className="base-note">In this sentence <strong lang="ja">{token.surface}</strong></div>}
 <WordKanji surface={token.surface}/>
 <div className="status-section"><h3>Learning Status</h3><p>Shared with the base form and its other forms.</p><div className="status-switch" role="group" aria-label="Learning Status">{STATES.map(state=><button key={state} aria-pressed={displayedStatus.state===state} className={displayedStatus.state===state?'chosen '+state:''} onClick={()=>change(state,displayedStatus.revision)}>{state[0].toUpperCase()+state.slice(1)}</button>)}</div>{pending?.pending&&<p role="status">Saving status…</p>}</div><section className="word-section sentence-context"><h3>Sentence</h3><div className="sentence-source">{sentence&&<CopyButton text={sentence.body} label="Copy sentence"/>}<p lang="ja">{sentence?.body}</p></div><div className="context-actions"><button className="text-button" disabled={speechBusy} onClick={()=>{if(sentence)void speakSentence(sentence.body)}}><Volume2 size={16}/>Listen</button><button className="text-button" disabled={translating} onClick={translateSentence}>{translating?'Translating…':'Sentence meaning'}</button></div>{translation&&<p className="context-translation">{translation}</p>}</section><section className="word-section"><h3>Word forms</h3><div className="form-chips">{word?.forms.map(f=><span key={f.id} lang="ja">{f.surface}</span>)}</div></section><WordExamples key={token.baseId} baseId={token.baseId} open={open}/><button className="text-button correct-button" onClick={()=>setCorrecting(v=>!v)}>Add meaning</button>{correcting&&<div className="correction-form"><label>Meaning<input value={meaning} onChange={e=>setMeaning(e.target.value)} placeholder="Enter a meaning"/></label><button className="primary" disabled={!meaning.trim()} onClick={correct}>Save meaning</button></div>}</ReadingDetails>
}
function WordExamples({baseId,open}:{baseId:string;open:(id:string,occurrenceId?:string)=>void}){
 const [requested,setRequested]=useState(false);
 const {data,error,isFetching,refetch}=useQuery<{examples:WordDetail['examples']}>({queryKey:['word-examples',baseId],queryFn:({signal})=>api('/words/'+baseId+'/examples',undefined,undefined,{signal}),enabled:requested,staleTime:60_000});
 return <section className="word-section"><h3>Examples</h3><button className="text-button" aria-expanded={requested} onClick={()=>setRequested(value=>!value)}>{requested?'Hide examples':'Show examples'}</button>{requested&&<>{error?<QueryError message="Could not load examples." retry={()=>void refetch()} retrying={isFetching}/>:!data?<p role="status">Loading examples…</p>:data.examples.length?data.examples.map((example,index)=><button className="example-link" key={example.occurrenceId+':'+index} onClick={()=>open(example.textId,example.occurrenceId)}><span lang="ja">{example.body}</span><small>{example.title}{example.seen?' · Already read':''}<ChevronRight size={12}/></small></button>):<p>No examples found.</p>}</>}</section>;
}
function PhraseDialog({range,fontSize,close,speak,speechBusy,speechError}:{range:PhraseRange;fontSize:number;close:()=>void;speak:()=>Promise<void>;speechBusy:boolean;speechError:string}){
 const [meaning,setMeaning]=useState('');const [translating,setTranslating]=useState(true);const [error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();setMeaning('');setTranslating(true);setError('');
  void (async()=>{
   try{const r=await api<{jobId:string}>('/phrase-tools/translation',{text:range.phrase,context:range.context},undefined,{signal:controller.signal});const result=await waitJob(r.jobId,controller.signal);if(!controller.signal.aborted)setMeaning(result.translation)}
   catch(e){if(!controller.signal.aborted)setError((e as Error).message)}finally{if(!controller.signal.aborted)setTranslating(false)}
  })();
  return()=>controller.abort();
 },[range.phrase,range.context]);
 return <ReadingDetails label="Selected phrase" closeLabel="Close" text={range.phrase} textClass="phrase-japanese" textSize={fontSize} copyLabel="Copy phrase" pronounceLabel="Pronounce phrase" speak={speak} busy={speechBusy} close={close}><p className="phrase-translation" aria-live="polite" aria-busy={translating}>{translating?'Translating…':meaning}</p>{(error||speechError)&&<p role="alert">{error||speechError}</p>}</ReadingDetails>
}
function Explore({open}:{open:(id:string,occurrenceId?:string)=>void}){
 const [q,setQ]=useState('');const [search,setSearch]=useState('');useEffect(()=>{const timer=setTimeout(()=>setSearch(q),200);return()=>clearTimeout(timer)},[q]);const [minimum,setMinimum]=useState(false);const [seen,setSeen]=useState('all');
 const {data:examples=[],isLoading,isFetching,error,refetch}=useData<Example[]>(['explore',search,minimum,seen],'/explore?'+new URLSearchParams({q:search,minimum:minimum?'0.8':'0',seen}));
 return <section className="page"><header className="page-heading"><h1>Explore</h1></header><div className="explore-search"><Search size={22}/><input autoFocus aria-label="Search corpus" placeholder="A Japanese word, an English meaning, a sentence…" value={q} onChange={e=>setQ(e.target.value)}/></div><div className="explore-filters"><label><input type="checkbox" checked={minimum} onChange={e=>setMinimum(e.target.checked)}/>At least 80% known</label><select aria-label="Reading history" value={seen} onChange={e=>setSeen(e.target.value)}><option value="all">Any reading history</option><option value="seen">Already read</option><option value="unseen">Not read yet</option></select></div><div className="section-heading"><h2>{isLoading?'Searching…':error&&!examples.length?'Search results':`${examples.length} sentences`}</h2></div>{error&&<QueryError message="Could not search the corpus." retry={()=>void refetch()} retrying={isFetching}/>}<div className="example-grid">{examples.map(e=><button className="explore-card" key={e.occurrenceId} onClick={()=>open(e.textId,e.occurrenceId)}><div className="example-top"><span>{e.title}</span><span>{e.seen?'Already read':'Unread'}</span></div><p lang="ja">{e.body}</p><div className="coverage-bar">{STATES.map(s=><span key={s} className={s} style={{width:100*(e.counts[s]??0)/e.words.length+'%'}}/>)}</div><div className="example-bottom"><span>{Math.round(e.coverage*100)}% known</span><ArrowUpRight size={17}/></div></button>)}</div>{!isLoading&&!error&&!examples.length&&<p className="empty">No matching sentences.</p>}</section>
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={qc}><App/></QueryClientProvider>);
