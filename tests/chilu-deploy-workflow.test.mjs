import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

const wf = readFileSync(new URL('../.github/workflows/deploy-chilu-dev.yml', import.meta.url), 'utf8');
const extract = marker => {
  const start = "<<'" + marker + "'\n";
  const end = '\n          ' + marker + '\n';
  assert.equal(wf.split(start).length, 2, 'exactly one source here-doc: ' + marker);
  assert.equal(wf.split(end).length, 2, 'exactly one closing marker: ' + marker);
  return wf.split(start)[1].split(end)[0].replace(/^ {10}/gm, '');
};
const preflight = extract('CHILU_PREFLIGHT');
const release = extract('CHILU_RELEASE');
const app = preflight.match(/host = '([^']+)\.chilu\.dev', worker = '([^']+)'/)?.[2];
assert.ok(['plot','tier-table'].includes(app));
const isPlot = app === 'plot';
const host = app + '.chilu.dev';
const account = '7f8c51064926b430c21ea0198dd7782b'; // Mock identity pins only; test fetch is synthetic.
const db = 'f68b22ee-6e6c-4b46-9fd3-6ed3d4b7b1af';
const zone = 'acf425b3fd4eca77ab7871dc6b473ad7';
const wid = '1e736eb3537549fdbf498b2fbe8ccb59';
const domainId = 'b6b455be8ee6a6e65a5302e98c425856df983437';
const dnsId='f6fa314fb2e784d8d6a12fa2e9d8b828';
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
// Keep the provider's opaque key undisclosed. Specialize exactly the observed
// key-set fingerprint to a synthetic key for local mock fixtures, preserving
// the comparison/negative cases and independently asserting the real pin.
const observedMetaPin='1450b2c47da500eb236b1af62f412dcd2dd5e09f52fbf011eeaa72b489b434b2';
const fixtureKey='mock_provider_metadata';
assert.equal(preflight.split(observedMetaPin).length,2);
const mockMetaPin=createHash('sha256').update(JSON.stringify([fixtureKey]),'utf8').digest('hex');
const mockPreflight=preflight.replace(observedMetaPin,mockMetaPin);
const execute = new AsyncFunction('process','fetch','writeFileSync','readdirSync','createHash', mockPreflight.replace(/^import .*;\n/gm,''));
const executeRelease = new AsyncFunction('process','fetch','readFileSync','appendFileSync','crypto',release.replace(/^import .*;\n/,''));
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
  if(p.endsWith('/workers/workers/plot')) return 'directWorker';
  if(p.endsWith('/workers/domains/'+domainId)) return 'directDomain';
  if(p.endsWith('/dns_records')) return url.searchParams.get('name.exact')==='*.chilu.dev'?'wild':'dns';
  if(p.endsWith('/dns_records/'+dnsId)) return 'directDns';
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

// Existing production custom domain update is separate from first publish.
const managedDns={id:dnsId,name:host,type:'AAAA',content:'100::',proxied:true,proxiable:true,ttl:1,meta:{read_only:true,[fixtureKey]:'synthetic'}};
function updateReady(c,op='update') {
  publishReady(c);
  existing(c);
  c.e.RELEASE_OPERATION=op;
  c.answers.workers[0].deployed_on='2026-12-27T00:00:00Z';
  c.answers.workers[0].subdomain={enabled:false,previews_enabled:false};
  c.answers.directDomain=structuredClone(domain);
  c.answers.directWorker=structuredClone(c.answers.workers[0]);
  c.answers.dns=[structuredClone(managedDns)];
  c.answers.directDns=structuredClone(managedDns);
}
for(const op of ['update-check','update']) await test('existing Plot '+op+' requires exact direct domain, Worker, pinned managed DNS, auth and schema',async()=>{
  const a=await attempt(c=>updateReady(c,op));
  await a.action(); assert.equal(a.c.creates,0);
  assert.ok(a.c.requests.includes('directDomain')&&a.c.requests.includes('directWorker')&&a.c.requests.includes('directDns')&&a.c.requests.includes('query'));
  assert.deepEqual(a.config().routes,[{pattern:host,custom_domain:true}]);
  assert.equal(a.config().account_id,account);assert.equal(a.config().d1_databases[0].database_id,db);
  assert.equal(a.config().workers_dev,false);assert.equal(a.config().preview_urls,false);
});
await allow('observed Worker direct read may have strict null/no-message success',c=>{updateReady(c);c.override.directWorker=b=>({...b,errors:null,messages:null});});
for(const [label,change] of [
  ['NEW',c=>c.e.EXPECTED_WORKER_ID='NEW'],
  ['wrong immutable pin',c=>c.e.EXPECTED_WORKER_ID='b'.repeat(32)],
  ['old account',c=>c.e.DESTINATION_ACCOUNT_ID=c.e.EXPECTED_ACCOUNT_ID='e8e79c1a939bb7254e5f5f210626ddef'],
  ['unapproved database',c=>c.e.DESTINATION_STORAGE_ID=c.e.EXPECTED_STORAGE_ID='12345678-1234-1234-1234-123456789012'],
  ['domain absent',c=>{c.answers.hostDomains=[];c.answers.serviceDomains=[];}],
  ['domain wrong immutable id',c=>{c.answers.hostDomains[0].id='wrong';c.answers.serviceDomains[0].id='wrong';}],
  ['foreign domain',c=>c.answers.hostDomains[0].service='another'],
  ['additional alias',c=>c.answers.serviceDomains.push({...domain,id:'other',hostname:'another.chilu.dev'})],
  ['direct domain mismatch',c=>c.answers.directDomain.hostname='another.chilu.dev'],
  ['direct domain different ID',c=>c.answers.directDomain.id='another'],
  ['direct domain preview enabled',c=>c.answers.directDomain.previews_enabled=true],
  ['direct Worker mismatch',c=>c.answers.directWorker.id='b'.repeat(32)],
  ['direct Worker refs missing',c=>delete c.answers.directWorker.references],
  ['direct Worker refs mismatch',c=>c.answers.directWorker.references.domains[0].id='other'],
  ['direct Worker refs dependency',c=>c.answers.directWorker.references.queues.push({name:'other'})],
  ['direct Worker subdomain unknown',c=>delete c.answers.directWorker.subdomain],
  ['direct Worker subdomain enabled',c=>c.answers.directWorker.subdomain.enabled=true],
  ['direct Worker bad envelope',c=>c.override.directWorker=b=>({...b,errors:null,messages:['warning']})],
  ['ordinary route',c=>c.answers.routes=[{pattern:'plot.chilu.dev/*',script:'other'}]],
  ['wildcard route',c=>c.answers.routes=[{pattern:'*.chilu.dev/*',script:'other'}]],
  ['DNS absent',c=>c.answers.dns=[]],
  ['DNS extra',c=>c.answers.dns.push({...managedDns,id:'another'})],
  ['DNS record replaced',c=>c.answers.dns[0].id='another'],
  ['DNS hostname differs',c=>c.answers.dns[0].name='other.chilu.dev'],
  ['ordinary AAAA',c=>c.answers.dns[0].content='2001:db8::1'],
  ['DNS type changed',c=>c.answers.dns[0].type='A'],
  ['DNS not proxied',c=>c.answers.dns[0].proxied=false],
  ['DNS ttl changed',c=>c.answers.dns[0].ttl=60],
  ['DNS metadata changed',c=>c.answers.dns[0].meta={managed_by_apps:true}],
  ['DNS read-only flag false',c=>c.answers.dns[0].meta.read_only=false],
  ['DNS read-only flag not boolean',c=>c.answers.dns[0].meta.read_only='true'],
  ['DNS metadata extra unknown key',c=>c.answers.dns[0].meta.unexpected=true],
  ['DNS metadata unknown key replaced',c=>c.answers.dns[0].meta={read_only:true,foreign:true}],
  ['DNS not proxiable',c=>c.answers.dns[0].proxiable=false],
  ['direct DNS record changed',c=>c.answers.directDns.id='another'],
  ['direct DNS content changed',c=>c.answers.directDns.content='2001:db8::1'],
  ['direct DNS metadata unknown value differs',c=>c.answers.directDns.meta[fixtureKey]='different'],
  ['DNS opaque metadata complex value',c=>{c.answers.dns[0].meta[fixtureKey]={unexpected:true};c.answers.directDns.meta[fixtureKey]={unexpected:true};}],
  ['DNS metadata type differs',c=>{c.answers.dns[0].meta[fixtureKey]='1';c.answers.directDns.meta[fixtureKey]=1;}],
  ['direct DNS read-only flag false',c=>c.answers.directDns.meta.read_only=false],
  ['DNS metadata missing',c=>delete c.answers.dns[0].meta],
  ['auth missing',c=>c.answers.settings.bindings=c.answers.settings.bindings.filter(b=>b.name!=='GITHUB_LOGIN_CLIENT_SECRET')],
  ['auth pin mismatched',c=>c.e.EXPECTED_GITHUB_OWNER_ID_SHA256='a'.repeat(64)],
  ['schema pending',c=>c.pending=true],
  ['workspace absent',c=>c.missingWorkspace=true],
  ['wrong existing DB binding',c=>c.answers.settings.bindings.find(b=>b.name==='DB').database_id='wrong'],
]) await deny('existing Plot update rejects '+label,c=>{updateReady(c);change(c);});
await deny('first publish remains private-only even with pinned managed DNS',c=>updateReady(c,'publish'));
await deny('ordinary preflight does not accept managed DNS implicitly',c=>updateReady(c,'preflight'));
await allow('DNS direct metadata canonicalizes key ordering without revealing opaque values',c=>{updateReady(c); c.answers.directDns.meta={[fixtureKey]:'synthetic',read_only:true};});

await test('explicit update step only deploys once and verifies same routed identity before and after',()=>{
  const step=wf.split('      - name: Update pinned existing Plot without database mutations\n')[1].split('      - name:')[0];
  assert.match(step,/if: inputs\.operation == 'update'/);
  assert.equal([...step.matchAll(/wrangler deploy --config wrangler\.chilu-dev\.json --keep-vars/g)].length,1);
  const command='node "$RUNNER_TEMP/chilu-preflight.mjs"';
  assert.ok(step.indexOf(command)<step.indexOf('wrangler deploy'));
  assert.ok(step.lastIndexOf(command)>step.indexOf('wrangler deploy'));
  assert.doesNotMatch(step,/migrations apply|d1 execute|dns.*delete|workers.*delete|time-travel restore/);
  assert.equal([...wf.matchAll(/if: inputs\.operation == 'update-check'/g)].length,0,'update-check only executes shared checks and dry run');
});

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
function releaseContext() {
  const origin='https://'+host;
  const ico=isPlot?'/assets/brand/plot-tab-dark-v3.png':'/favicon.svg',script='/assets/app.js';
  const html='<html><title>'+app+'</title><link rel="icon" href="'+ico+'"><script type="module" src="'+script+'"></script>'+(isPlot?'<script src="/assets/brand/plot-favicon-v3.js"></script>':'')+'</html>';
  return {origin,ico,script,html,live:html,badAsset:false,authEnabled:true,github:true,provider:'github',access:false,signup:true,
    firebase:{apiKey:authPublic.FIREBASE_API_KEY,projectId:authPublic.FIREBASE_PROJECT_ID,
      authDomain:authPublic.FIREBASE_PROJECT_ID+'.firebaseapp.com',appId:authPublic.FIREBASE_APP_ID},
    authPins:{...authPins},anonStatus:401,apiStatus:404,summary:''};
}
async function runRelease(change) {
  const c=releaseContext();change?.(c);
  const read=(path,encoding)=>path==='dist/index.html'?c.html:Buffer.from('valid-'+path);
  const fetch=async (path,options)=>{
    const u=new URL(path);assert.equal(u.origin,c.origin);
    if(u.pathname==='/')return {ok:true,headers:new Headers({'content-type':'text/html'}),text:async()=>c.live};
    if(u.pathname==='/auth/status')return {ok:true,headers:new Headers({'content-type':'application/json'}),json:async()=>({enabled:c.authEnabled,github:c.github,provider:c.provider,access:c.access,signup:c.signup,firebase:c.firebase})};
    if(u.pathname==='/api/session')return {status:c.anonStatus};
    if(u.pathname.startsWith('/api/boards/'))return {status:c.apiStatus,headers:new Headers({'content-type':'application/json'})};
    const asset=Buffer.from(c.badAsset&&u.pathname===c.ico?'wrong bytes':'valid-dist'+u.pathname);
    return {ok:true,arrayBuffer:async()=>asset};
  };
  await executeRelease({env:{GITHUB_STEP_SUMMARY:'mock-summary',...c.authPins}},fetch,read,(p,s)=>{assert.equal(p,'mock-summary');c.summary+=s},globalThis.crypto);
  return c.summary;
}
await test('publish automated smoke runs against matching root, title, assets and favicon',async()=>{
  const summary=await runRelease();assert.match(summary,/Automated checks passed/);
  if(isPlot)assert.match(summary,/Final release NOT verified/);
});
await test('publish rejects wrong title',()=>assert.rejects(runRelease(c=>c.live=c.live.replace('<title>'+app+'</title>','<title>wrong</title>'))));
await test('publish rejects wrong favicon link',()=>assert.rejects(runRelease(c=>c.live=c.live.replace(c.ico,'/wrong.svg'))));
await test('publish rejects changed favicon bytes',()=>assert.rejects(runRelease(c=>c.badAsset=true)));
if(isPlot){
  await test('publish rejects non-boolean enabled auth',()=>assert.rejects(runRelease(c=>c.authEnabled='true')));
  await test('published smoke rejects false GitHub auth',()=>assert.rejects(runRelease(c=>c.github=false)));
  await test('published smoke rejects truthy non-boolean GitHub auth',()=>assert.rejects(runRelease(c=>c.github='true')));
  await test('published smoke rejects wrong provider',()=>assert.rejects(runRelease(c=>c.provider='access')));
  await test('published smoke rejects unexpected alternate access',()=>assert.rejects(runRelease(c=>c.access=true)));
  await test('published smoke rejects disabled signup',()=>assert.rejects(runRelease(c=>c.signup=false)));
  await test('published smoke rejects absent Firebase config',()=>assert.rejects(runRelease(c=>c.firebase=null)));
  for(const key of ['apiKey','projectId','authDomain','appId'])await test('published smoke rejects mismatching Firebase '+key,()=>assert.rejects(runRelease(c=>c.firebase[key]='other')));
  await test('published smoke rejects absent Firebase pin',()=>assert.rejects(runRelease(c=>delete c.authPins.EXPECTED_FIREBASE_API_KEY_SHA256)));
  await test('publish rejects anonymous API access',()=>assert.rejects(runRelease(c=>c.anonStatus=200)));
}else await test('publish rejects broken non-mutating D1 API read',()=>assert.rejects(runRelease(c=>c.apiStatus=500)));

await allow('existing Plot update preserves a reviewed integration key and OAuth configuration',c=>{
  updateReady(c); c.answers.settings.bindings.push(
    {name:'INTEGRATION_KEY',type:'secret_text'},
    {name:'FIGMA_CLIENT_ID',type:'plain_text',text:'client'},
    {name:'FIGMA_CLIENT_SECRET',type:'secret_text'},
    {name:'DRIVE_TIER',type:'plain_text',text:'standard'},
    {name:'PLOT_GAS_KEY_HASH',type:'secret_text'}
  );
});
await deny('existing Plot update rejects insecure integration key binding', c=>{
  updateReady(c); c.answers.settings.bindings.push({name:'INTEGRATION_KEY',type:'plain_text',text:'unsafe'});
});
await deny('existing Plot update rejects plaintext GAS verifier', c=>{
  updateReady(c); c.answers.settings.bindings.push({name:'PLOT_GAS_KEY_HASH',type:'plain_text',text:'a'.repeat(64)});
});
await deny('existing Plot update rejects raw GAS pairing token', c=>{
  updateReady(c); c.answers.settings.bindings.push({name:'PLOT_GAS_TOKEN',type:'secret_text'});
});
await deny('first publication rejects GAS verifier from another environment', c=>{
  publishReady(c); c.answers.settings.bindings.push({name:'PLOT_GAS_KEY_HASH',type:'secret_text'});
});
await deny('existing Plot update still rejects external write permission', c=>{
  updateReady(c); c.answers.settings.bindings.push({name:'ALLOW_ACTIONS',type:'plain_text',text:'yes'});
});
await deny('first publication cannot migrate integration credentials', c=>{
  publishReady(c); c.answers.settings.bindings.push({name:'INTEGRATION_KEY',type:'secret_text'});
});

const { initializeIntegrationKey } = await import('../.github/scripts/setup-plot-integrations.mjs');
await test('integration setup creates one opaque secret only on the pinned empty destination', async () => {
  let installed = false;
  let writes = 0;
  const environment = {...env, RELEASE_OPERATION:'update', EXPECTED_WORKER_ID:wid};
  const request = async (url, init) => {
    assert.ok(url.startsWith('https://api.cloudflare.com/client/v4/accounts/' + account + '/'));
    const path = new URL(url).pathname;
    let result;
    if (path.endsWith('/workers/workers/plot')) result = worker;
    else if (path.endsWith('/settings')) result = {bindings:[...bindings.bindings,...(installed ? [{name:'INTEGRATION_KEY',type:'secret_text'}] : [])]};
    else if (path.endsWith('/query')) {
      assert.match(JSON.parse(init.body).sql,/^SELECT .*COUNT\(\*\) FROM credentials/);
      result = [{success:true,results:[{credentials:0,uploads:0}]}];
    } else if (path.endsWith('/secrets')) {
      assert.equal(init.method,'PUT');
      const body = JSON.parse(init.body);
      assert.equal(body.name,'INTEGRATION_KEY');
      assert.equal(body.type,'secret_text');
      assert.equal(Buffer.from(body.text,'base64url').byteLength,32);
      writes++; installed = true; result = {name:'INTEGRATION_KEY',type:'secret_text'};
    } else assert.fail('Unexpected integration request');
    return Response.json({success:true,errors:[],result});
  };
  assert.equal(await initializeIntegrationKey(environment,request),'created');
  assert.equal(await initializeIntegrationKey(environment,request),'existing');
  assert.equal(writes,1);
});
await test('integration setup refuses to replace a missing key when earlier credentials exist', async () => {
  const environment = {...env, RELEASE_OPERATION:'update', EXPECTED_WORKER_ID:wid};
  let writes = 0;
  const request = async (url, init) => {
    let result;
    if(url.endsWith('/workers/workers/plot')) result = worker;
    else if(url.endsWith('/settings')) result = bindings;
    else if(url.endsWith('/query')) result = [{success:true,results:[{credentials:1,uploads:0}]}];
    else { writes++; assert.fail('unexpected write'); }
    assert.notEqual(init.method,'PUT');
    return Response.json({success:true,errors:[],result});
  };
  await assert.rejects(initializeIntegrationKey(environment,request), /original key/);
  assert.equal(writes,0);
});
