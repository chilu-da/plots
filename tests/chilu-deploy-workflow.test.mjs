import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {verifyRelease,exactHome} from '../.github/scripts/plot-release-check.mjs';

const wf = readFileSync(new URL('../.github/workflows/deploy-chilu-dev.yml', import.meta.url), 'utf8');
const extract = marker => {
  const start = "<<'" + marker + "'\n";
  const end = '\n          ' + marker + '\n';
  assert.equal(wf.split(start).length, 2, 'exactly one source here-doc: ' + marker);
  assert.equal(wf.split(end).length, 2, 'exactly one closing marker: ' + marker);
  return wf.split(start)[1].split(end)[0].replace(/^ {10}/gm, '');
};
const preflight = extract('CHILU_PREFLIGHT');
const app = preflight.match(/host = '([^']+)\.chilu\.dev', worker = '([^']+)'/)?.[2];
assert.ok(['plot','tier-table'].includes(app));
const isPlot = app === 'plot';
const host = app + '.chilu.dev';
const account = 'b'.repeat(32);
const db = '12345678-1234-1234-1234-123456789012';
const zone = 'f'.repeat(32);
const wid = 'c'.repeat(32);
const domainId = 'd'.repeat(32);
const env = {
  DESTINATION_ACCOUNT_ID:account, EXPECTED_ACCOUNT_ID:account, DESTINATION_STORAGE_ID:db,
  EXPECTED_STORAGE_ID:db, EXPECTED_D1_NAME:app+'-db', EXPECTED_WORKER_ID:'NEW',
  CLOUDFLARE_API_TOKEN:'MOCK-NOT-A-REAL-TOKEN', RELEASE_OPERATION:'preflight',
  PLOT_WORKSPACE_ID:'projects', EXPECTED_WORKSPACE_ID:'projects',
};
const z = {id:zone,name:'chilu.dev',status:'active',account:{id:account}};
const domain = {id:domainId,hostname:host,service:app,environment:'production',zone_id:zone,zone_name:'chilu.dev',enabled:true,previews_enabled:false};
const worker = {id:wid,name:app,references:{domains:[{id:domainId,hostname:host,zone_id:zone}],dispatch_namespace_outbounds:[],durable_objects:[],queues:[],workers:[]}};
const bindings = {bindings:[{name:'DB',type:'d1',database_id:db},{name:'ASSETS',type:'assets'}]};
const privateWorker = {id:wid,name:app,deployed_on:null,subdomain:{enabled:false,previews_enabled:false},
  references:{domains:[],dispatch_namespace_outbounds:[],durable_objects:[],queues:[],workers:[]}};
const paginated = new Set(['zone','allZones','hostDomains','serviceDomains','workers','dns','wild']);
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
const execute = new AsyncFunction('process','fetch','writeFileSync','readdirSync','createHash', preflight.replace(/^import .*;\n/gm,''));
function context() {
  return {e:{...env},answers:{zone:[structuredClone(z)],allZones:[structuredClone(z)],db:{uuid:db,name:env.EXPECTED_D1_NAME},
    hostDomains:[],serviceDomains:[],workers:[],dns:[],wild:[],routes:[],settings:structuredClone(bindings),
    subdomain:{enabled:false,previews_enabled:false},create:structuredClone(privateWorker)}, override:{},pending:false,extraMigration:false,missingWorkspace:false,querySuccess:true,blocked:false,requests:[],creates:0,createConflict:false};
}
function existing(c) {
  c.e.EXPECTED_WORKER_ID=wid;
  c.answers.hostDomains=[structuredClone(domain)];
  c.answers.serviceDomains=[structuredClone(domain)];
  c.answers.workers=[structuredClone(worker)];
}
function keyFor(url) {
  const p=url.pathname;
  if(p.endsWith('/zones')) return url.searchParams.has('name')?'zone':'allZones';
  if(p.endsWith('/workers/domains')) return url.searchParams.has('hostname')?'hostDomains':'serviceDomains';
  if(p.endsWith('/workers/workers')) return 'workers';
  if(p.endsWith('/dns_records')) return url.searchParams.get('name.exact')==='*.chilu.dev'?'wild':'dns';
  if(p.endsWith('/workers/routes')) return 'routes';
  if(p.endsWith('/settings')) return 'settings';
  if(p.endsWith('/subdomain')) return 'subdomain';
  if(p.endsWith('/query')) return 'query';
  if(p.includes('/d1/database/')) return 'db';
  assert.fail('Unexpected mock path: '+p);
}
async function attempt(change) {
  const c=context();change?.(c);let cfg, reservation;
  const fetch=async (path,init={})=>{
    const url=new URL(path);
    assert.equal(url.origin,'https://api.cloudflare.com');
    const k=init.method==='POST' && url.pathname.endsWith('/workers/workers')?'create':keyFor(url); c.requests.push(k);
    let result=c.answers[k];
    if(k==='create'){
      assert.equal(c.e.RELEASE_OPERATION,'bootstrap');
      assert.equal(c.e.BOOTSTRAP_PHASE,'reserve');
      assert.equal(url.pathname,'/client/v4/accounts/'+account+'/workers/workers');
      assert.deepEqual(JSON.parse(init.body),{name:app,logpush:false,observability:{enabled:false},tags:[],tail_consumers:[],subdomain:{enabled:false,previews_enabled:false}});
      c.creates++;
      if(c.createConflict)return {ok:false,status:409,json:async()=>({success:false,errors:[{code:10040}],result:null})};
    } else if(k==='query'){
      assert.equal(init.method,'POST');
      const q=JSON.parse(init.body);
      assert.ok(['SELECT name FROM d1_migrations','SELECT id FROM workspaces WHERE id = ?'].includes(q.sql),'only fixed SELECT queries permitted');
      const rows=q.sql.includes('workspaces')?(c.missingWorkspace?[]:[{id:'projects'}]):c.pending?[]:c.extraMigration?[{name:'0001.sql'},{name:'foreign.sql'}]:[{name:'0001.sql'}];
      result=[{success:c.querySuccess,results:rows}];
    }else assert.ok(init.method===undefined || init.method==='GET');
    let body={success:!c.blocked,errors:[],result};
    if(paginated.has(k)) body.result_info={page:1,count:result.length,per_page:100,total_count:result.length,total_pages:result.length?1:0};
    if(c.override[k]) body=c.override[k](body);
    return {ok:!c.blocked,status:c.blocked?403:200,json:async()=>body};
  };
  const action=()=>execute({env:c.e},fetch,(path,value,opts)=>{
    if(path==='mock-temp/plot-bootstrap-id'){
      assert.deepEqual(opts,{mode:0o600,flag:'wx'});
      reservation=value;return;
    }
    assert.equal(path,'wrangler.chilu-dev.json');cfg=JSON.parse(value)
  },()=>['0001.sql'],createHash);
  return {c,action,config:()=>cfg,reservation:()=>reservation};
}
const authPublic = {
  GITHUB_LOGIN_CLIENT_ID:'MOCK_CLIENT_ID',
  GITHUB_OWNER_ID:'236574629',
  FIREBASE_API_KEY:'MOCK_API_KEY',
  FIREBASE_PROJECT_ID:'plot-518705',
  FIREBASE_APP_ID:'mock-app',
};
const authPins = Object.fromEntries(Object.entries(authPublic).map(([name,value])=>['EXPECTED_'+name+'_SHA256',createHash('sha256').update(value,'utf8').digest('hex')]));
function publishReady(c) {
  c.e.RELEASE_OPERATION='publish';c.e.EXPECTED_WORKER_ID=wid;
  Object.assign(c.e,authPins);
  c.answers.workers=[{...structuredClone(privateWorker),deployed_on:'2026-12-27T00:00:00Z'}];
  c.answers.settings.bindings.push({name:'GITHUB_LOGIN_CLIENT_SECRET',type:'secret_text'},...Object.entries({
    ...authPublic,SITE_ORIGIN:'https://'+host,WORKSPACE:c.e.EXPECTED_WORKSPACE_ID,PUBLIC_SIGNUP:'yes'
  }).map(([name,text])=>({name,type:'plain_text',text})));
}

async function allow(name, change) {
  await test(name, async()=>{const a=await attempt(change);await a.action();assert.equal(a.config().d1_databases[0].database_id,db);assert.equal(a.config().routes[0].pattern,host);assert.equal(a.config().workers_dev,false);assert.ok(a.c.requests.includes('hostDomains')&&a.c.requests.includes('serviceDomains'));});
}
async function deny(name, change) {
  await test(name,async()=>{const a=await attempt(change);await assert.rejects(a.action());assert.equal(a.config(),undefined,'no deploy config on failed check');});
}

// Exact sanitized response shapes from the destination account; no record contents are logged.
const inventory = b => ({...b,errors:null,messages:null,result_info:{page:1,per_page:100,count:b.result.length,total_count:b.result.length}});
const domains = b => ({...inventory(b),result_info:{page:1,per_page:b.result.length,count:b.result.length,total_count:b.result.length}});
await allow('observed fourteen-worker and zero-domain API envelopes',c=>{
  c.answers.workers=Array.from({length:14},(_,i)=>({id:String(i+1).padStart(32,'0'),name:'other-'+i}));
  c.override.workers=inventory;c.override.hostDomains=domains;c.override.serviceDomains=domains;
});
await allow('new API envelope preserves existing domain and Worker pins',c=>{existing(c);c.override.workers=inventory;c.override.hostDomains=domains;c.override.serviceDomains=domains;});
for (const key of ['zone','db','dns','wild','routes']) await deny('null Workers envelope forbidden at '+key,c=>c.override[key]=b=>({...b,errors:null,messages:null}));
for (const alter of [
  b=>({...b,success:false}), b=>({...b,errors:[{code:1}]}), b=>({...b,messages:['warning']}),
  b=>{delete b.errors;return b}, b=>{delete b.messages;return b}, b=>{delete b.result;return b},
  b=>({...b,result:null}), b=>{delete b.result_info;return b},
  b=>({...b,result_info:{...b.result_info,next_page_token:'more'}}),
  b=>({...b,result_info:{...b.result_info,next_page_token:null}}),
  b=>({...b,result_info:{...b.result_info,has_more:true}}),
  b=>({...b,result_info:Object.assign([],{...b.result_info})}),
  b=>({...b,result_info:{...b.result_info,page:2}}), b=>({...b,result_info:{...b.result_info,per_page:-1}}),
  b=>({...b,result_info:{...b.result_info,total_pages:null}}), b=>({...b,result_info:{...b.result_info,total_pages:2}}),
  b=>({...b,result_info:{...b.result_info,total_count:1}}), b=>({...b,result_info:{...b.result_info,count:1}}),
  b=>({...b,result_info:{...b.result_info,next_cursor:'next'}}), b=>({...b,result_info:{...b.result_info,cursors:{after:'next'}}}),
]) await deny('reject corrupted Workers-domain observation '+String(alter),c=>c.override.hostDomains=b=>alter(domains(b)));
await deny('zero per_page never accepted for a nonempty domain list',c=>{existing(c);c.override.hostDomains=b=>{b=domains(b);b.result_info.per_page=0;return b}});
await deny('Workers inventory did not report zero per_page',c=>c.override.workers=b=>({...inventory(b),result_info:{page:1,per_page:0,count:0,total_count:0}}));

await allow('new independently verified destination',()=>{});
await allow('existing identity, bindings, aliases and previews verified',existing);
await allow('publish from pinned private deployment with exact auth, schema and workspace',publishReady);
await deny('publish rejects NEW even with schema/workspace ready',c=>c.e.RELEASE_OPERATION='publish');
await deny('publish rejects a foreign identity',c=>{publishReady(c);c.e.EXPECTED_WORKER_ID='a'.repeat(32)});
await deny('publish rejects existing public domain',c=>{publishReady(c);existing(c)});
await deny('publish rejects account inventory subdomain enablement',c=>{publishReady(c);c.answers.workers[0].subdomain.enabled=true});
await deny('publish rejects account inventory previews enablement',c=>{publishReady(c);c.answers.workers[0].subdomain.previews_enabled=true});
await deny('publish rejects missing private deployment',c=>{publishReady(c);c.answers.workers[0].deployed_on=null});
for(const name of ['GITHUB_LOGIN_CLIENT_SECRET',...Object.keys(authPublic),'SITE_ORIGIN','WORKSPACE','PUBLIC_SIGNUP']){
  await deny('publish rejects missing binding '+name,c=>{publishReady(c);c.answers.settings.bindings=c.answers.settings.bindings.filter(b=>b.name!==name)});
  await deny('publish rejects wrong binding type '+name,c=>{publishReady(c);c.answers.settings.bindings.find(b=>b.name===name).type='json'});
}
for(const name of Object.keys(authPublic)){
  await deny('publish rejects missing auth pin '+name,c=>{publishReady(c);delete c.e['EXPECTED_'+name+'_SHA256']});
  await deny('publish rejects malformed pin '+name,c=>{publishReady(c);c.e['EXPECTED_'+name+'_SHA256']='invalid'});
  await deny('publish rejects mismatched pinned value '+name,c=>{publishReady(c);c.answers.settings.bindings.find(b=>b.name===name).text='other'});
}
await deny('publish rejects non-numeric owner even if pin matches',c=>{
  publishReady(c);const owner='not-owner-id';
  c.answers.settings.bindings.find(b=>b.name==='GITHUB_OWNER_ID').text=owner;
  c.e.EXPECTED_GITHUB_OWNER_ID_SHA256=createHash('sha256').update(owner).digest('hex');
});
await deny('publish rejects a different numeric owner even with matching configured pin',c=>{
  publishReady(c);const owner='9999';
  c.answers.settings.bindings.find(b=>b.name==='GITHUB_OWNER_ID').text=owner;
  c.e.EXPECTED_GITHUB_OWNER_ID_SHA256=createHash('sha256').update(owner).digest('hex');
});
await deny('publish rejects a different Firebase project even with matching configured pin',c=>{
  publishReady(c);const project='different-project';
  c.answers.settings.bindings.find(b=>b.name==='FIREBASE_PROJECT_ID').text=project;
  c.e.EXPECTED_FIREBASE_PROJECT_ID_SHA256=createHash('sha256').update(project).digest('hex');
});
await deny('publish rejects signup drift',c=>{publishReady(c);c.answers.settings.bindings.find(b=>b.name==='PUBLIC_SIGNUP').text='no'});
await deny('publish rejects missing static assets binding',c=>{publishReady(c);c.answers.settings.bindings=c.answers.settings.bindings.filter(b=>b.name!=='ASSETS')});
for(const [name,type] of [['ALLOW_ACTIONS','plain_text'],['ACCESS_TEAM','plain_text'],['OWNER_EMAIL','plain_text'],['GITHUB_APP_PRIVATE_KEY','secret_text'],['CF_API_TOKEN','secret_text']]){
  await deny('publish refuses unreviewed binding '+name,c=>{publishReady(c);c.answers.settings.bindings.push({name,type})});
}
await deny('publish rejects origin drift',c=>{publishReady(c);c.answers.settings.bindings.find(b=>b.name==='SITE_ORIGIN').text='https://different.example'});
await deny('publish rejects workspace drift',c=>{publishReady(c);c.answers.settings.bindings.find(b=>b.name==='WORKSPACE').text='other'});
await deny('missing account pin',c=>delete c.e.EXPECTED_ACCOUNT_ID);
await deny('wrong storage pin',c=>c.e.EXPECTED_STORAGE_ID='wrong');
await deny('wrong database API name',c=>c.answers.db.name='wrong-app');
await deny('old account',c=>c.e.DESTINATION_ACCOUNT_ID=c.e.EXPECTED_ACCOUNT_ID='e8e79c1a939bb7254e5f5f210626ddef');
await deny('missing token',c=>delete c.e.CLOUDFLARE_API_TOKEN);
await deny('HTTP 403',c=>c.blocked=true);
await deny('truthy non-boolean API success',c=>c.override.zone=b=>({...b,success:'true'}));
await deny('API errors even with success true',c=>c.override.zone=b=>({...b,errors:[{code:1}]}));
await deny('missing errors field',c=>c.override.zone=b=>{delete b.errors;return b;});
await deny('null list result',c=>c.override.zone=b=>({...b,result:null}));
await deny('wrong zone account',c=>c.answers.zone[0].account.id='wrong');
for(const field of ['page','count','total_count','per_page','total_pages']) {
  await deny('missing pagination '+field,c=>c.override.hostDomains=b=>{delete b.result_info[field];return b});
}
await deny('second page',c=>c.override.hostDomains=b=>({...b,result_info:{...b.result_info,page:2}}));
await deny('truncated page',c=>c.override.hostDomains=b=>({...b,result_info:{...b.result_info,total_count:1}}));
await deny('more pages',c=>c.override.hostDomains=b=>({...b,result_info:{...b.result_info,total_pages:2}}));
await deny('count mismatch',c=>c.override.hostDomains=b=>({...b,result_info:{...b.result_info,count:1}}));
await deny('next cursor',c=>c.override.hostDomains=b=>({...b,result_info:{...b.result_info,cursor:'next'}}));
await deny('previous cursor',c=>c.override.dns=b=>({...b,result_info:{...b.result_info,prev_cursor:'prev'}}));
await deny('entire pagination missing',c=>c.override.workers=b=>{delete b.result_info;return b});
await deny('existing Worker without a pin',c=>{existing(c);delete c.e.EXPECTED_WORKER_ID;});
await deny('expected NEW but existing name',c=>{existing(c);c.e.EXPECTED_WORKER_ID='NEW';});
await deny('existing identity pin mismatch',c=>{existing(c);c.e.EXPECTED_WORKER_ID='a'.repeat(32)});
await deny('worker name inventory missing',c=>c.answers.workers=[{id:wid}]);
await deny('duplicate worker names',c=>{existing(c);c.answers.workers.push({...worker,id:'a'.repeat(32)})});
await deny('host belongs to different service',c=>{existing(c);c.answers.hostDomains[0].service='other'});
await deny('additional service custom domain alias',c=>{existing(c);c.answers.serviceDomains.push({...domain,hostname:'legacy.chilu.dev',id:'a'.repeat(32)})});
await deny('hostname/service IDs differ',c=>{existing(c);c.answers.serviceDomains[0].id='a'.repeat(32)});
await deny('service domain list missing host',c=>{existing(c);c.answers.serviceDomains=[]});
await deny('domain enabled is missing',c=>{existing(c);delete c.answers.hostDomains[0].enabled});
await deny('domain enabled string',c=>{existing(c);c.answers.hostDomains[0].enabled='true'});
await deny('domain disabled',c=>{existing(c);c.answers.hostDomains[0].enabled=false});
await deny('another environment',c=>{existing(c);c.answers.hostDomains[0].environment='preview'});
await deny('domain preview enabled',c=>{existing(c);c.answers.hostDomains[0].previews_enabled=true});
await deny('unexpected reference dependency',c=>{existing(c);c.answers.workers[0].references.workers=[{name:'foreign'}]});
await deny('worker references missing',c=>{existing(c);delete c.answers.workers[0].references});
await deny('existing wrong DB binding',c=>{existing(c);c.answers.settings.bindings[0].database_id='wrong'});
await deny('existing ambiguous DB binding IDs',c=>{existing(c);c.answers.settings.bindings[0].id='other'});
await deny('additional data binding',c=>{existing(c);c.answers.settings.bindings.push({name:'OTHER',type:'kv_namespace'})});
await deny('workers.dev enabled',c=>{existing(c);c.answers.subdomain.enabled=true});
await deny('previews unknown',c=>{existing(c);delete c.answers.subdomain.previews_enabled});
await deny('extra account zone',c=>{existing(c);c.answers.allZones.push({...z,id:'a'.repeat(32),name:'other.dev'})});
await deny('explicit DNS record',c=>c.answers.dns=[{name:host,type:'CNAME'}]);
await deny('wildcard DNS',c=>c.answers.wild=[{name:'*.chilu.dev',type:'A'}]);
await deny('foreign route intercepts target',c=>c.answers.routes=[{pattern:'https://*.chilu.dev/*',script:'foreign'}]);
await deny('same Worker legacy ordinary route',c=>c.answers.routes=[{pattern:'legacy.chilu.dev/*',script:app}]);
await deny('same Worker target ordinary route',c=>c.answers.routes=[{pattern:host+'/*',script:app}]);
await deny('malformed route pattern',c=>c.answers.routes=[{pattern:'https://',script:'other'}]);
await deny('explicit no-script exclusion intercepts target',c=>c.answers.routes=[{pattern:host+'/*',script:null}]);
await deny('publish missing migration',c=>{publishReady(c);c.pending=true});
await deny('publish unexpected extra migration',c=>{publishReady(c);c.extraMigration=true});
await deny('publish query success not boolean',c=>{publishReady(c);c.querySuccess='true'});
if(isPlot){
  await deny('workspace pin missing',c=>delete c.e.EXPECTED_WORKSPACE_ID);
  await deny('workspace pin mismatch',c=>c.e.EXPECTED_WORKSPACE_ID='another');
  await deny('publish missing workspace',c=>{publishReady(c);c.missingWorkspace=true});
}

// Plot private bootstrap runs only after the separate D1 migrate phase. It can create one
// Worker identity using create-only POST and otherwise makes only READs (including fixed SQL SELECTs).
function bootstrap(c,phase='') {
  c.e.RELEASE_OPERATION='bootstrap';c.e.BOOTSTRAP_PHASE=phase;c.e.RUNNER_TEMP='mock-temp';
  if(['verify-empty','verify-deployed'].includes(phase)){
    c.e.BOOTSTRAP_CREATED_ID=wid;
    c.answers.workers=[structuredClone(privateWorker)];
    if(phase==='verify-deployed')c.answers.workers[0].deployed_on='2026-12-27T00:00:00Z';
  }
}
function privateConfig(a) {
  assert.equal(a.config().name,'plot');
  assert.deepEqual(a.config().routes,[]);
  assert.equal(a.config().workers_dev,false);
  assert.equal(a.config().preview_urls,false);
  assert.ok(!('route' in a.config()));
  assert.equal(a.config().d1_databases[0].database_id,db);
  assert.ok(a.c.requests.includes('allZones')&&a.c.requests.includes('routes')&&a.c.requests.includes('dns')&&a.c.requests.includes('wild'));
  assert.equal(a.c.requests.filter(k=>k==='query').length,2);
}
await test('bootstrap initial preflight generates a strictly private config with no remote mutation',async()=>{
  const a=await attempt(c=>bootstrap(c));await a.action();privateConfig(a);
  assert.equal(a.c.creates,0);assert.equal(a.reservation(),undefined);
});
await test('bootstrap reserves exactly one new disabled Worker identity after all guards',async()=>{
  const a=await attempt(c=>bootstrap(c,'reserve'));await a.action();privateConfig(a);
  assert.equal(a.reservation(),wid);assert.equal(a.c.creates,1);
  assert.equal(a.c.requests.at(-1),'create');
});
await test('bootstrap create-only API conflict fails closed without config or retry',async()=>{
  const a=await attempt(c=>{bootstrap(c,'reserve');c.createConflict=true});
  await assert.rejects(a.action());assert.equal(a.c.creates,1);assert.equal(a.reservation(),undefined);assert.equal(a.config(),undefined);
});
for(const [name,change] of [
  ['non-NEW pin',c=>c.e.EXPECTED_WORKER_ID=wid],
  ['existing Worker',c=>c.answers.workers=[structuredClone(privateWorker)]],
  ['existing custom domain',c=>{c.answers.hostDomains=[structuredClone(domain)];c.answers.serviceDomains=[structuredClone(domain)]}],
  ['route conflict',c=>c.answers.routes=[{pattern:host+'/*',script:'foreign'}]],
  ['existing DNS record',c=>c.answers.dns=[{name:host,type:'AAAA'}]],
  ['wildcard DNS',c=>c.answers.wild=[{name:'*.chilu.dev',type:'A'}]],
  ['ambiguous zone',c=>c.answers.allZones.push({...z,id:'a'.repeat(32),name:'other.dev'})],
  ['unapplied schema',c=>c.pending=true],
  ['other schema',c=>c.extraMigration=true],
  ['missing workspace',c=>c.missingWorkspace=true],
  ['missing temporary directory',c=>delete c.e.RUNNER_TEMP],
  ['some other reserved ID',c=>c.e.BOOTSTRAP_CREATED_ID=wid],
]) {
  await test('bootstrap refuses '+name+' before any create',async()=>{
    const a=await attempt(c=>{bootstrap(c,'reserve');change(c)});
    await assert.rejects(a.action());assert.equal(a.c.creates,0);assert.equal(a.config(),undefined);
  });
}
await test('bootstrap rejects ambiguous create response; does not deploy or retry',async()=>{
  const a=await attempt(c=>{bootstrap(c,'reserve');c.answers.create.subdomain.previews_enabled=true});
  await assert.rejects(a.action());assert.equal(a.c.creates,1);assert.equal(a.reservation(),undefined);assert.equal(a.config(),undefined);
});
await test('verify-empty allows only the just-reserved private empty identity',async()=>{
  const a=await attempt(c=>bootstrap(c,'verify-empty'));await a.action();privateConfig(a);assert.equal(a.c.creates,0);
  assert.ok(!a.c.requests.includes('settings'),'an undeployed worker does not have script bindings yet');
});
await test('verify-deployed requires D1 binding and independent private settings',async()=>{
  const a=await attempt(c=>bootstrap(c,'verify-deployed'));await a.action();privateConfig(a);
  assert.equal(a.c.creates,0);assert.ok(a.c.requests.includes('settings')&&a.c.requests.includes('subdomain'));
});
for(const [name,phase,change] of [
  ['missing reserved Worker','verify-empty',c=>c.answers.workers=[]],
  ['wrong reserved worker ID','verify-empty',c=>c.answers.workers[0].id='a'.repeat(32)],
  ['active subdomain','verify-empty',c=>c.answers.workers[0].subdomain.enabled=true],
  ['active previews','verify-empty',c=>c.answers.workers[0].subdomain.previews_enabled=true],
  ['already deployed','verify-empty',c=>c.answers.workers[0].deployed_on='2026-12-27T00:00:00Z'],
  ['unknown prior deployment','verify-empty',c=>delete c.answers.workers[0].deployed_on],
  ['unexpected Worker integration','verify-empty',c=>c.answers.workers[0].references.workers.push({id:wid})],
  ['DNS changed after reservation','verify-empty',c=>c.answers.dns=[{name:host,type:'A'}]],
  ['route changed after reservation','verify-empty',c=>c.answers.routes=[{pattern:host+'/*',script:app}]],
  ['unproven deployment','verify-deployed',c=>c.answers.workers[0].deployed_on=null],
  ['wrong D1 binding after deploy','verify-deployed',c=>c.answers.settings.bindings[0].database_id='wrong'],
  ['active legacy subdomain after deploy','verify-deployed',c=>c.answers.subdomain.enabled=true],
  ['active preview after deploy','verify-deployed',c=>c.answers.subdomain.previews_enabled=true],
]) {
  await test('private '+phase+' rejects '+name,async()=>{
    const a=await attempt(c=>{bootstrap(c,phase);change(c)});
    await assert.rejects(a.action());assert.equal(a.c.creates,0);assert.equal(a.config(),undefined);
  });
}
await deny('non-bootstrap operation refuses reservation state',c=>{c.e.BOOTSTRAP_PHASE='reserve'});

await test('actual workflow shell syntax / separated write operation guards',()=>{
  const steps=[...wf.matchAll(/^ {6}- name: ([^\n]+)\n((?:^(?! {6}- )[^\n]*\n)*)/gm)].map(m=>({name:m[1],raw:m[2]}));
  const get=name=>steps.find(s=>s.name.includes(name))?.raw;
  const migrate=get('Record recovery'),publish=get('Publish Worker'),guard=get('Verify the destination'),verify=get('Verify published');
  assert.match(wf,/default: preflight/);assert.match(guard,/cat > "\$RUNNER_TEMP\/chilu-preflight\.mjs"/);
  assert.match(migrate,/if: inputs\.operation == 'migrate'/); assert.match(publish,/if: inputs\.operation == 'publish'/);
  assert.match(verify,/if: inputs\.operation == 'publish'/);
  assert.ok(migrate.indexOf('time-travel info')<migrate.indexOf('migrations apply'));
  const driftGuard='node "$RUNNER_TEMP/chilu-preflight.mjs"';
  assert.ok(migrate.lastIndexOf(driftGuard)>migrate.indexOf('time-travel info')&&migrate.lastIndexOf(driftGuard)<migrate.indexOf('migrations apply'));
  assert.ok(publish.indexOf(driftGuard)>=0&&publish.indexOf(driftGuard)<publish.indexOf('deploy --config'));
  assert.ok(!migrate.includes(' deploy ')&&!publish.includes('migrations apply')&&!wf.includes('time-travel restore'));
  assert.ok(wf.indexOf('--dry-run')<wf.indexOf('Record recovery bookmark'));
  const bootstrapStep=get('Bootstrap private');
  assert.match(bootstrapStep,/if: inputs\.operation == 'bootstrap'/);
  const reserve=bootstrapStep.indexOf('BOOTSTRAP_PHASE=reserve');
  const verifyEmpty=bootstrapStep.indexOf('BOOTSTRAP_PHASE=verify-empty');
  const privateDeploy=bootstrapStep.indexOf('deploy --config');
  const verifyDeployed=bootstrapStep.indexOf('BOOTSTRAP_PHASE=verify-deployed');
  assert.ok(reserve>=0&&reserve<verifyEmpty&&verifyEmpty<privateDeploy&&privateDeploy<verifyDeployed);
  assert.match(bootstrapStep,/c\.workers_dev!==false\|\|c\.preview_urls!==false\|\|!Array\.isArray\(c\.routes\)\|\|c\.routes\.length!==0/);
  assert.ok(!bootstrapStep.includes('migrations apply')&&!bootstrapStep.includes('d1 execute')&&!bootstrapStep.includes('CHILU_RELEASE'));
  assert.match(preflight,/config\.routes = bootstrap \? \[\] : \[\{ pattern: 'plot\.chilu\.dev', custom_domain: true \}\]/);
  assert.equal([...bootstrapStep.matchAll(/wrangler deploy --config/g)].length,1);
  for(const m of wf.matchAll(/^ {8}run: \|\n((?:^ {10}[^\n]*\n)+)/gm)){
    const shell=m[1].replace(/^ {10}/gm,'');
    const parsed=spawnSync('bash',['-n'],{input:shell,encoding:'utf8'});
    assert.equal(parsed.status,0,parsed.stderr);
  }
});

const home='<html><head><title>Plot</title><link rel="icon" href="/assets/brand/plot-tab-dark-v3.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=3"><script src="/assets/brand/plot-favicon-v3.js"></script><script src="/assets/brand/plot-startup.js"></script><script type="module" src="/assets/index-Ab123.js"></script><link rel="stylesheet" href="/assets/index-Xyz.css"><link rel="modulepreload" href="/assets/react-Qwe.js"></head><body>\n    <div>\n    </div>\n  </body>\n</html>\n';
const ico='/assets/brand/plot-tab-dark-v3.png';
function releaseContext(){
  return {home,live:home,badAsset:null,auth:{enabled:true,github:true,provider:'github',access:false,signup:true,
    firebase:{apiKey:authPublic.FIREBASE_API_KEY,projectId:authPublic.FIREBASE_PROJECT_ID,
      authDomain:authPublic.FIREBASE_PROJECT_ID+'.firebaseapp.com',appId:authPublic.FIREBASE_APP_ID}},
    pins:{...authPins},anonStatus:401,requests:[],summary:'',sleeps:[],clock:0,transient:[],rootStatus:200};
}
async function runRelease(change){
  const c=releaseContext();change?.(c);
  const read=(path,encoding)=>path==='dist/index.html'?c.home:Buffer.from('valid-'+path);
  const fetcher=async(path,opts)=>{
    const u=new URL(path);assert.equal(u.origin,'https://plot.chilu.dev');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');
    c.requests.push(u.pathname);assert.ok(opts.signal instanceof AbortSignal);
    if(c.transient.length){const next=c.transient.shift();if(typeof next==='string')throw Object.assign(new Error('synthetic network'),{cause:{code:next}});return {status:next,body:null}}
    const response=(status,kind,payload)=>({ok:status>=200&&status<300,status,headers:new Headers({'content-type':kind}),
      text:async()=>payload,json:async()=>payload,arrayBuffer:async()=>payload});
    if(u.pathname==='/')return response(c.rootStatus,'text/html',c.live);
    if(u.pathname==='/auth/status')return response(200,'application/json',c.auth);
    if(u.pathname==='/api/session')return response(c.anonStatus,'application/json',{error:'unauthorized'});
    return response(200,'application/octet-stream',Buffer.from(c.badAsset===u.pathname?'wrong bytes':'valid-dist'+u.pathname));
  };
  const action=()=>verifyRelease({fetcher,readFile:read,appendFile:(path,s)=>{assert.equal(path,'mock-summary');c.summary+=s},summary:'mock-summary',
    pins:c.pins,sleep:async(ms)=>{c.clock+=ms;c.sleeps.push(ms)},now:()=>c.clock});
  return {c,action};
}
const pass=async change=>{const a=await runRelease(change);let result=await a.action();assert.match(a.c.summary,/Automated checks passed/);assert.match(a.c.summary,/Final release NOT verified/);return {a,result}};
const fail=async(change,re)=>{const a=await runRelease(change);await assert.rejects(a.action(),re);assert.equal(a.c.summary,'');return a.c};
await test('published exact home, assets, auth pins and unauthenticated read',async()=>{
  const {a,result}=await pass();assert.ok(a.c.requests.includes(ico));assert.ok(a.c.requests.includes('/assets/brand/plot-tab-light-v3.png'));assert.ok(a.c.requests.includes('/assets/brand/plot-favicon-v3.js'));assert.ok(a.c.requests.includes('/api/session'));assert.equal(result.retries,0);
});
await test('published exact build rejects wrong title',()=>fail(c=>c.live=c.live.replace('<title>Plot</title>','<title>wrong</title>')));
await test('published exact build rejects changed favicon link',()=>fail(c=>c.live=c.live.replace(ico,'/wrong.svg')));
await test('published exact build rejects additional script',()=>fail(c=>c.live=c.live.replace('</head>','<script src="/assets/bad.js"></script></head>')));
await test('published exact assets reject changed favicon bytes',()=>fail(c=>c.badAsset=ico));
await test('published exact assets reject changed CSS bytes',()=>fail(c=>c.badAsset='/assets/index-Xyz.css'));
await test('published exact assets reject changed Startup JS',()=>fail(c=>c.badAsset='/assets/brand/plot-startup.js'));
for(const [key,value] of [['enabled','true'],['github',false],['github','true'],['provider','access'],['access',true],['signup',false],['firebase',null]])
  await test('published status rejects '+key+'='+String(value),()=>fail(c=>c.auth[key]=value));
for(const key of ['apiKey','projectId','authDomain','appId'])
  await test('published status rejects changed Firebase '+key,()=>fail(c=>c.auth.firebase[key]='other'));
await test('published status rejects missing Firebase pin',()=>fail(c=>delete c.pins.EXPECTED_FIREBASE_API_KEY_SHA256));
await test('published status rejects anonymous access',()=>fail(c=>c.anonStatus=200));
await test('GET-only finite transient DNS and 503 recover',async()=>{
  const {a,result}=await pass(c=>c.transient=['ENOTFOUND',503,'EAI_AGAIN']);assert.equal(result.retries,3);assert.deepEqual(a.c.sleeps,[1000,2000,4000]);
});
await test('GET-only transient retry limit is five attempts',async()=>{
  const c=await fail(c=>{c.transient=Array(5).fill('ENOTFOUND')},/retry limit/);assert.equal(c.requests.length,5);assert.deepEqual(c.sleeps,[1000,2000,4000,8000]);
});
await test('nonretryable browser/network code fails without fallback',async()=>{
  const c=await fail(c=>{c.transient=['CERT_HAS_EXPIRED']});assert.equal(c.requests.length,1);assert.equal(c.sleeps.length,0);
});
for(const status of [301,401,403,404,500])
  await test('no retry for wrong home HTTP '+status,async()=>{
    const c=await fail(c=>c.rootStatus=status);assert.equal(c.requests.length,1);assert.equal(c.sleeps.length,0);
  });
const fakeToken='a'.repeat(32);
const fakeTokenPin=createHash('sha256').update(fakeToken).digest('hex');
const pinned='<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/vce701823e78c4301a35b7e07294d87301792088814092" integrity="sha512-UKNk8GbxkABxKcXYuLkO16EleLGUkcvJWtpSNmExE0Too3ZaFAxTscNWEc1OdAv5/BikHawapSCaiD2XCmp+Bw==" data-cf-beacon=\'{"version":"2024.11.0","token":"'+fakeToken+'","r":1,"spa":2}\' crossorigin="anonymous"></script>';
const inject=s=>home.replace('  </body>','  '+s+'\n</body>');
await test('exact home accepts only independently pinned empty CF script at Plot boundary',()=>{
  assert.equal(exactHome(home,home),false);assert.equal(exactHome(inject(pinned),home,fakeTokenPin),true);
  assert.throws(()=>exactHome(inject(pinned),home));
});
for(const wrong of [pinned.replace('cloudflareinsights.com','example.com'), pinned.replace('vce701','vxx'),pinned.replace('sha512-UK','sha512-ab'),
  pinned.replace('anonymous','use-credentials'),pinned.replace('"spa":2','"spa":3'),pinned.replace('"r":1','"r":1,"r":1'),
  pinned.replace(fakeToken,'b'.repeat(32)),pinned.replace('</script>','alert(1)</script>'),pinned.replace('type="module"','type="module" defer="true"'),
  pinned+pinned])
  await test('exact home rejects unpinned or ambiguous beacon '+wrong.slice(0,30),()=>assert.throws(()=>exactHome(inject(wrong),home,fakeTokenPin)));
await test('pinned beacon in different location rejected',()=>assert.throws(()=>exactHome(home.replace('</head>',pinned+'</head>'),home,fakeTokenPin)));
await test('pinned beacon cannot conceal other HTML change',()=>assert.throws(()=>exactHome(inject(pinned).replace('<title>Plot','<title>wrong'),home,fakeTokenPin)));
const verifyWf=readFileSync(new URL('../.github/workflows/verify-chilu-dev.yml',import.meta.url),'utf8');
await test('standalone smoke with exact deployed ref invokes only public read checker',()=>{
  assert.match(verifyWf,/permissions:\n  contents: read/);
  assert.match(verifyWf,/ref: 7dafb25fe721301d0c0e70de845cf227d528eb9e/);
  assert.match(verifyWf,/run: node \.github\/scripts\/plot-release-check\.mjs release-source\/dist/);
  assert.doesNotMatch(verifyWf,/secrets\.|wrangler|\bdeploy\b --|migrations apply|d1 execute|contents:\s*write/);
  assert.match(wf,/run: node \.github\/scripts\/plot-release-check\.mjs dist/);
});
