"""Project-local operator CLI. All application output is JSON."""
import argparse,json,os,signal,subprocess,sys,time,secrets
from pathlib import Path
import httpx
from urllib.parse import urlsplit
ROOT=Path(__file__).resolve().parents[1]

def app_urls(url,public_url=None):
 """Report the selected endpoint and Serve routes proxying that endpoint."""
 urls=[url.rstrip('/')]
 if public_url and public_url.rstrip('/') not in urls:urls.append(public_url.rstrip('/'))
 target=urlsplit(url)
 if target.scheme!='http' or target.hostname not in ('localhost','127.0.0.1','::1'):return urls
 try:
  proc=subprocess.run(['tailscale','serve','status','--json'],capture_output=True,text=True,check=True,timeout=5)
  config=json.loads(proc.stdout)
  for address,site in config.get('Web',{}).items():
   endpoint=urlsplit('https://'+address)
   if not config.get('TCP',{}).get(str(endpoint.port or 443),{}).get('HTTPS'):continue
   proxy=urlsplit(site.get('Handlers',{}).get('/',{}).get('Proxy',''))
   if (proxy.scheme==target.scheme and proxy.hostname in ('localhost','127.0.0.1','::1')
       and (proxy.port or 80)==(target.port or 80) and proxy.path.rstrip('/')==target.path.rstrip('/')):
    candidate='https://'+address
    if candidate not in urls:urls.append(candidate)
 except (OSError,subprocess.SubprocessError,ValueError,TypeError,AttributeError):
  pass # Optional Tailscale discovery must not prevent health reporting.
 return urls

def environment(name):
 runtime=ROOT/'.runtime'/name;runtime.mkdir(parents=True,exist_ok=True);path=runtime/'environment.json'
 if path.exists():env=json.loads(path.read_text())
 else:
  env={'KOTOBA_WORKER_TOKEN':secrets.token_urlsafe(32),'KOTOBA_PORT':'3010' if name=='production' else '3011'}
  path.write_text(json.dumps(env));path.chmod(0o600)
 env['KOTOBA_DATA_DIR']=str(ROOT/'data/docker'/name)
 return runtime,env

def upstream_port(env):return str(int(env['KOTOBA_PORT'])+10000)

def compose(name,args,**kwargs):
 _,env=environment(name)
 env['KOTOBA_PORT']=upstream_port(env)
 if not kwargs.get('capture_output') and 'stdout' not in kwargs:kwargs['stdout']=sys.stderr
 files=['-f',str(ROOT/'compose.yaml')]
 if name=='production':files+=['-f',str(ROOT/'compose.production.yaml')]
 if name=='acceptance':files+=['-f',str(ROOT/'compose.acceptance.yaml')]
 return subprocess.run(['docker','compose','-p','kotoba-v2-'+name,*files,*args],cwd=ROOT,env=os.environ|env,check=True,**kwargs)
def start_ichiran(name):
 root=ROOT
 options=['--no-recreate']
 url='http://127.0.0.1:'+os.getenv('KOTOBA_ICHIRAN_PORT','8091')+'/health'
 with httpx.Client(timeout=5) as c:
  try:
   if c.get(url).is_success:return
  except httpx.HTTPError:pass
  if name=='acceptance':
   # A test worktree must use the main checkout's shared dictionary and storage.
   git=subprocess.run(['git','rev-parse','--path-format=absolute','--git-common-dir'],cwd=ROOT,capture_output=True,text=True)
   if git.returncode==0:root=Path(git.stdout.strip()).parent
  subprocess.run(['docker','compose','-p','kotoba-v2-ichiran','-f',str(root/'compose.ichiran.yaml'),'up','-d',*options],cwd=root,check=True,stdout=sys.stderr)
  deadline=time.monotonic()+300
  while time.monotonic()<deadline:
   try:
    if c.get(url).is_success:return
   except httpx.HTTPError:pass
   time.sleep(1)
 raise RuntimeError('Ichiran is still initializing. Inspect its compose logs before retrying.')

def worker_pid(name):
 runtime,_=environment(name);pidfile=runtime/'worker.pid'
 if pidfile.exists():
  pid=int(pidfile.read_text());cmd=subprocess.run(['ps','-p',str(pid),'-o','command='],capture_output=True,text=True).stdout
  cwd=subprocess.run(['lsof','-a','-p',str(pid),'-d','cwd','-Fn'],capture_output=True,text=True).stdout
  if '-m worker.main' in cmd and '\nn'+str(ROOT)+'\n' in cwd:
   return pid

def stop_worker(name):
 runtime,_=environment(name);pidfile=runtime/'worker.pid'
 if pidfile.exists():
  pid=worker_pid(name)
  if pid:
   os.kill(pid,signal.SIGTERM)
   for _ in range(40):
    try:
     if os.waitpid(pid,os.WNOHANG)[0]:break
    except ChildProcessError:pass
    try:os.kill(pid,0)
    except ProcessLookupError:break
    time.sleep(.25)
   else:os.kill(pid,signal.SIGKILL)
  pidfile.unlink(missing_ok=True)
def start_worker(name):
 stop_worker(name);runtime,env=environment(name)
 env=os.environ|env|{'KOTOBA_API_URL':'http://127.0.0.1:'+upstream_port(env),'KOTOBA_MANAGED':name,'HF_HUB_OFFLINE':'1','KOTOBA_TTS_MODEL':str(ROOT/'data/models/kokoro')}
 # Record the detached worker before honoring an interruption of its launcher.
 pending_signal=None
 def defer(signum,_frame):
  nonlocal pending_signal
  pending_signal=signum
 handlers={sig:signal.signal(sig,defer) for sig in (signal.SIGINT,signal.SIGTERM)}
 try:
  with (runtime/'worker.log').open('a') as log:
   proc=subprocess.Popen([str(ROOT/'.venv/bin/python'),'-m','worker.main'],cwd=ROOT,env=env,stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
  (runtime/'worker.pid').write_text(str(proc.pid))
 finally:
  for sig,handler in handlers.items():signal.signal(sig,handler)
 if pending_signal is not None:signal.raise_signal(pending_signal)

def call(url,path,body=None,method=None):
 with httpx.Client(timeout=300,headers={'X-Kotoba-Foreground':'1'}) as c:
  r=c.request(method or ('GET' if body is None else 'POST'),url.rstrip('/')+'/api/v1'+path,json=body);r.raise_for_status();return r.json()
def wait_ready(url):
 deadline=time.monotonic()+90
 with httpx.Client(timeout=5) as client:
  while time.monotonic()<deadline:
   try:
    response=client.get(url.rstrip('/')+'/api/v1/health')
    if response.is_success and response.json().get('ready'):return
   except (httpx.HTTPError,ValueError):pass
   time.sleep(1)
 raise RuntimeError('API did not become ready; inspect docker compose logs.')
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--environment',choices=['production','acceptance'],default='production');p.add_argument('--url');sub=p.add_subparsers(dest='command',required=True)
 for cmd in ('start','status','sleep','wake','worker-restart','schema','audit'):sub.add_parser(cmd)
 q=sub.add_parser('stop');q.add_argument('--remove-containers',action='store_true',help='Remove acceptance containers while preserving bind-mounted data')
 q=sub.add_parser('query');q.add_argument('cypher');q.add_argument('--params',default='{}')
 q=sub.add_parser('transaction');q.add_argument('file',type=Path);q.add_argument('--dry-run',action='store_true')
 q=sub.add_parser('request');q.add_argument('method');q.add_argument('path');q.add_argument('--json');q.add_argument('--file',type=Path)
 q=sub.add_parser('backup');q.add_argument('directory',type=Path)
 q=sub.add_parser('restore');q.add_argument('directory',type=Path)
 q=sub.add_parser('retokenize-plan');q.add_argument('--repair-family',action='append',default=[],metavar='SPELLING',help='Explicitly repair this stored form using its consistent analyzed root; repeat for multiple forms')
 q=sub.add_parser('retokenize-apply');q.add_argument('--job',required=True);q.add_argument('--backup',type=Path,required=True);q.add_argument('--fingerprint',required=True)
 q=sub.add_parser('vocabulary-plan')
 q=sub.add_parser('vocabulary-apply');q.add_argument('--backup',type=Path,required=True);q.add_argument('--fingerprint',required=True)
 q=sub.add_parser('schema-plan');q.add_argument('--transformation',type=Path);q.add_argument('--migration',choices=['spelling-identity','learning-status','reading-checkpoints'])
 q=sub.add_parser('schema-apply');q.add_argument('--transformation',type=Path);q.add_argument('--backup',type=Path,required=True);q.add_argument('--migration',choices=['spelling-identity','learning-status','reading-checkpoints'])
 a=p.parse_args();runtime,env=environment(a.environment);url=a.url or 'http://127.0.0.1:'+env['KOTOBA_PORT']
 from cli import supervisor
 if a.command in ('start','stop','sleep','wake','worker-restart') and a.url:p.error('Lifecycle commands are local only')
 if a.command in ('restore','backup','schema-plan','schema-apply','retokenize-apply','vocabulary-apply','worker-restart'):
  with supervisor.maintenance(runtime):
   if a.command in ('restore','worker-restart'):call(url,'/wake')
   return execute(a,runtime,env,url,p)
 return execute(a,runtime,env,url,p)

def execute(a,runtime,env,url,p):
 from cli import supervisor
 if a.command=='start':
  supervisor.install(a.environment,runtime,env)
  result={'url':env.get('KOTOBA_PUBLIC_URL',url),'environment':a.environment}
 elif a.command=='sleep':result=supervisor.control(runtime,'sleep')
 elif a.command=='wake':result=call(url,'/wake')
 elif a.command=='stop':
  if a.remove_containers and a.environment!='acceptance':p.error('--remove-containers requires the acceptance environment')
  supervisor.unload(a.environment,runtime)
  try:stop_worker(a.environment)
  finally:compose(a.environment,['down' if a.remove_containers else 'stop'])
  result={'stopped':a.environment}
 elif a.command=='worker-restart':start_worker(a.environment);result={'worker':'restarted'}
 elif a.command=='status':result=call(url,'/health')|{'urls':app_urls(url,env.get('KOTOBA_PUBLIC_URL') if not a.url else None)}
 elif a.command=='schema':result=call(url,'/schema')
 elif a.command=='audit':result=call(url,'/graph/audit')
 elif a.command=='query':result=call(url,'/graph/query',{'query':a.cypher,'params':json.loads(a.params)})
 elif a.command=='transaction':result=call(url,'/graph/transaction',{'statements':json.loads(a.file.read_text()),'dryRun':a.dry_run})
 elif a.command=='request':result=call(url,a.path,json.loads(a.file.read_text() if a.file else a.json) if a.file or a.json else None,a.method.upper())
 elif a.command=='retokenize-plan':result=call(url,'/maintenance/retokenize/plan',{'familyRepairs':a.repair_family})
 elif a.command=='retokenize-apply':
  from api.vocabulary_cleanup import fingerprint
  data=call(url,'/graph/export')
  if fingerprint(data)!=a.fingerprint:raise SystemExit('The corpus changed. Create and inspect a fresh retokenization plan.')
  a.backup.mkdir(parents=True,exist_ok=False)
  (a.backup/'graph.json').write_text(json.dumps(data,ensure_ascii=False));(a.backup/'schema.json').write_text(json.dumps(call(url,'/schema')))
  compose(a.environment,['exec','-T','api','tar','-czf','-','-C','/data','media'],stdout=(a.backup/'media.tar.gz').open('wb'))
  result=call(url,'/maintenance/retokenize/apply',{'jobId':a.job,'expectedFingerprint':a.fingerprint})
  (a.backup/'retokenize-report.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
 elif a.command=='vocabulary-plan':result=call(url,'/maintenance/exclude-latin-vocabulary',{'dryRun':True})
 elif a.command=='vocabulary-apply':
  from api.vocabulary_cleanup import fingerprint
  data=call(url,'/graph/export')
  if fingerprint(data)!=a.fingerprint:raise SystemExit('The corpus changed since the plan. Review a fresh vocabulary-plan.')
  a.backup.mkdir(parents=True,exist_ok=False)
  (a.backup/'graph.json').write_text(json.dumps(data,ensure_ascii=False));(a.backup/'schema.json').write_text(json.dumps(call(url,'/schema')))
  compose(a.environment,['exec','-T','api','tar','-czf','-','-C','/data','media'],stdout=(a.backup/'media.tar.gz').open('wb'))
  result=call(url,'/maintenance/exclude-latin-vocabulary',{'dryRun':False,'expectedFingerprint':a.fingerprint})
  (a.backup/'cleanup-report.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
 elif a.command=='backup':
  a.directory.mkdir(parents=True,exist_ok=True);data=call(url,'/graph/export');(a.directory/'graph.json').write_text(json.dumps(data,ensure_ascii=False));(a.directory/'schema.json').write_text(json.dumps(call(url,'/schema')))
  compose(a.environment,['exec','-T','api','tar','-czf','-','-C','/data','media'],stdout=(a.directory/'media.tar.gz').open('wb'));result={'backup':str(a.directory.resolve()),'nodes':len(data['nodes'])}
 elif a.command=='restore':
  from api.schema import validate_graph
  data=json.loads((a.directory/'graph.json').read_text());validate_graph(data)
  stop_worker(a.environment)
  try:
   compose(a.environment,['exec','-T','api','tar','-xzf','-','-C','/data'],stdin=(a.directory/'media.tar.gz').open('rb'))
   result=call(url,'/graph/restore',data)
  finally:start_worker(a.environment)
 elif a.command in ('schema-plan','schema-apply'):
  from api.schema import validate_graph,SCHEMA
  data=call(url,'/graph/export');old=call(url,'/schema')
  if a.command=='schema-apply':
   a.backup.mkdir(parents=True,exist_ok=False);(a.backup/'graph.json').write_text(json.dumps(data,ensure_ascii=False));(a.backup/'schema.json').write_text(json.dumps(old))
   compose(a.environment,['exec','-T','api','tar','-czf','-','-C','/data','media'],stdout=(a.backup/'media.tar.gz').open('wb'))
  transformation=json.loads(a.transformation.read_text()) if a.transformation else []
  from api.vocabulary_cleanup import fingerprint
  payload={'statements':transformation,'apply':a.command=='schema-apply','migration':a.migration,'sourceSchema':old,'expectedFingerprint':fingerprint(data)}
  compose(a.environment,['build','api'])
  if payload['apply']:stop_worker(a.environment);compose(a.environment,['stop','api'])
  try:
   proc=compose(a.environment,['run','--rm','--no-deps','-T','api','python','-m','cli.schema_admin'],input=json.dumps(payload),text=True,capture_output=True);result=json.loads(proc.stdout)
  except subprocess.CalledProcessError as error:
   if payload['apply']:
    # A failed transaction leaves the previous schema intact. Restart the
    # existing container, whose image still matches it. An index failure after
    # commit instead requires the newly built image matching the new schema.
    try:committed=json.loads(error.stdout or '{}').get('applied',False)
    except ValueError:committed=False
    compose(a.environment,['up','-d','api'] if committed else ['start','api'])
    wait_ready(url);start_worker(a.environment)
   raise SystemExit(error.stderr or str(error)) from error
  if payload['apply']:
   compose(a.environment,['up','-d','api']);compose(a.environment,['restart','web']);wait_ready(url);start_worker(a.environment)
 else:raise SystemExit('Unknown command')
 print(json.dumps(result,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
