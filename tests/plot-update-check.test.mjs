import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {verifyRelease,exactHome} from '../.github/scripts/plot-update-check.mjs';
const authPublic={FIREBASE_API_KEY:'MOCK_API_KEY',FIREBASE_PROJECT_ID:'plot-518705',FIREBASE_APP_ID:'mock-app'};
const authPins=Object.fromEntries(Object.entries(authPublic).map(([name,value])=>['EXPECTED_'+name+'_SHA256',createHash('sha256').update(value,'utf8').digest('hex')]));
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
await test('theme restoration stays inside the byte-verified fixed startup script',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const startup=readFileSync(new URL('../public/assets/brand/plot-startup.js',import.meta.url),'utf8');
  assert.equal((html.match(/src="\/assets\/brand\/plot-startup.js"/g)||[]).length,1);
  assert.doesNotMatch(html,/<script[^>]+src="\/assets\/daylight\//i);
  assert.match(startup,/window\.plotAppearance\s*=/);
});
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
await test('standalone verifier checks exact already deployed main and never uses deployment credentials',()=>{
  assert.match(verifyWf,/permissions:\n  contents: read/);
  assert.match(verifyWf,/"\$DEPLOYED_SHA" == "\$GITHUB_SHA"/);
  assert.match(verifyWf,/test "\$\(git rev-parse HEAD\)" = "\$GITHUB_SHA"/);
  assert.match(verifyWf,/run: node \.github\/scripts\/plot-update-check\.mjs dist/);
  assert.doesNotMatch(verifyWf,/secrets\.|wrangler|\bdeploy\b --|migrations apply|d1 execute|contents:\s*write/);
});
