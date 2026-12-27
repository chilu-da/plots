import {readFileSync, appendFileSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
const origin = 'https://plot.chilu.dev';
const maxAttempts = 5, deadlineMs = 60_000, requestTimeoutMs = 8_000;
const retryStatus = new Set([502,503,504,520,521,522,523,524]);
const retryCodes = new Set(['ENOTFOUND','EAI_AGAIN','ETIMEDOUT','ECONNRESET','ECONNREFUSED','EPIPE',
  'UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET']);
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
const isTransient = error => error?.name === 'TimeoutError' ||
  retryCodes.has(error?.code) || retryCodes.has(error?.cause?.code);

// This exact platform-injected module was independently observed for this one site.
// A different origin, versioned path, SRI, token, attributes or nonempty inline code fails closed.
const beaconSource = 'https://static.cloudflareinsights.com/beacon.min.js/vce701823e78c4301a35b7e07294d87301792088814092';
const beaconIntegrity = 'sha512-UKNk8GbxkABxKcXYuLkO16EleLGUkcvJWtpSNmExE0Too3ZaFAxTscNWEc1OdAv5/BikHawapSCaiD2XCmp+Bw==';
const beaconTokenSha256 = '5595f86fae7b6e5bf6d7c0b00ae9520d55dbc2204dff123cfb34a0869214e0ea';
const beaconVersion = '2024.11.0';
const beaconR = 1;
const beaconSpa = 2;
const attrs = value => {
  const found = new Map();let rest = value;
  while(rest.trim()){
    const m = rest.match(/^\s+([a-zA-Z][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    if (!m || found.has(m[1].toLowerCase())) return null;
    found.set(m[1].toLowerCase(),m[2] ?? m[3]);rest=rest.slice(m[0].length);
  }
  return found;
};
const approvedBeacon = (raw,body,expectedTokenSha256) => {
  if (body !== '') return false;
  const a=attrs(raw);
  if (!a || a.size!==5 || a.get('type')!=='module' || a.get('src')!==beaconSource ||
      a.get('integrity')!==beaconIntegrity || a.get('crossorigin')!=='anonymous' ||
      !a.has('data-cf-beacon')) return false;
  // Reject duplicate keys, escaped field names and unexpected tracking options.
  const data = a.get('data-cf-beacon').match(/^\{\s*"version"\s*:\s*"([^"]+)"\s*,\s*"token"\s*:\s*"([a-f0-9]{32})"\s*,\s*"r"\s*:\s*([0-9]+)\s*,\s*"spa"\s*:\s*([0-9]+)\s*\}$/);
  if (!data || data[1]!==beaconVersion || data[3]!==String(beaconR) || data[4]!==String(beaconSpa)) return false;
  return createHash('sha256').update(data[2],'utf8').digest('hex')===expectedTokenSha256;
};
// The optional digest argument is for synthetic unit fixtures only; verifyRelease always uses the fixed pin.
export function exactHome(html,built,expectedTokenSha256=beaconTokenSha256) {
  if (html===built) return false;
  const matches=[...html.matchAll(/<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(m=>approvedBeacon(m[1],m[2],expectedTokenSha256));
  if (matches.length!==1) throw new Error('Published home differs from the exact build; unknown or ambiguous script/HTML');
  const m=matches[0], after=m.index+m[0].length;
  const before=html.slice(0,m.index), tail=html.slice(after);
  if (!before.endsWith('\n    </div>\n  ') || tail!=='\n</body>\n</html>\n' || before+tail.slice(1)!==built)
    throw new Error('Published home differs from the exact build or the independently observed beacon boundary');
  return true;
}

export async function verifyRelease({
  distRoot='dist', summary=process.env.GITHUB_STEP_SUMMARY, fetcher=globalThis.fetch,
  readFile=readFileSync, appendFile=appendFileSync, sleep=delay, now=()=>performance.now(), pins=process.env,
}={}) {
  if (!summary) throw new Error('Missing workflow summary destination');
  const cutoff=now()+deadlineMs;
  let retries=0;
  async function get(url, inspect) {
    if (new URL(url).origin!==origin) throw new Error('Unexpected verification origin');
    for(let attempt=1;attempt<=maxAttempts;attempt++){
      const remaining=Math.floor(cutoff-now());
      if (remaining<=0) throw new Error('Read-only verification deadline exceeded');
      let retryable=false;
      try {
        const response=await fetcher(url,{method:'GET',redirect:'error',cache:'no-store',
          signal:AbortSignal.timeout(Math.min(requestTimeoutMs,remaining))});
        if (!retryStatus.has(response.status)) {
          const value=await inspect(response);
          if(now()>cutoff) throw new Error('Read-only verification deadline exceeded');
          return value;
        }
        retryable=true;
        // Discard only the transient response; never accept its content as a result.
        if(response.body) await response.body.cancel().catch(()=>{});
      } catch(error) {
        if(!isTransient(error)) throw error;
        retryable=true;
      }
      if (!retryable || attempt===maxAttempts) throw new Error('Transient read-only GET retry limit reached');
      const backoff=1000*2**(attempt-1);
      if (cutoff-now()<=backoff) throw new Error('Read-only verification deadline exceeded');
      retries++;
      await sleep(backoff);
    }
    throw new Error('Read-only verification stopped');
  }
  const built=readFile(join(distRoot,'index.html'),'utf8');
  const title = h => h.match(/<title[^>]*>[\s\S]*?<\/title>/i)?.[0];
  const attr = (tag,key) => tag.match(new RegExp('\\b'+key+'\\s*=\\s*["\\\']([^"\\\']+)["\\\']','i'))?.[1];
  const links=(h,rel)=>[...h.matchAll(/<link\b[^>]*>/gi)].map(m=>m[0]).filter(t=>attr(t,'rel')===rel).map(t=>attr(t,'href'));
  const scripts=[...built.matchAll(/<script\b[^>]*>/gi)].map(m=>m[0]).filter(t=>attr(t,'src')).map(t=>attr(t,'src'));
  const moduleSources=[...built.matchAll(/<script\b[^>]*>/gi)].map(m=>m[0]).filter(t=>attr(t,'type')==='module').map(t=>attr(t,'src'));
  const fixed=['/assets/brand/plot-tab-dark-v3.png','/assets/brand/plot-tab-light-v3.png','/assets/brand/plot-favicon-v3.js',
    '/assets/brand/plot-startup.js','/assets/brand/plot-light.svg','/assets/brand/plot-dark.svg','/apple-touch-icon.png?v=3'];
  const hashed=/^\/assets\/[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:js|css)$/;
  const icon=links(built,'icon'), css=links(built,'stylesheet'), preload=links(built,'modulepreload'), apple=links(built,'apple-touch-icon');
  if(title(built)!=='<title>Plot</title>' || icon.length!==1 || icon[0]!==fixed[0] ||
      apple.length!==1 || apple[0]!==fixed[6] || !moduleSources.length || !css.length ||
      !moduleSources.every(s=>typeof s==='string'&&hashed.test(s)) || ![...css,...preload].every(s=>typeof s==='string'&&hashed.test(s)) ||
      !scripts.includes(fixed[2]) || !scripts.includes(fixed[3]) ||
      scripts.some(s=>!fixed.includes(s)&&!hashed.test(s)))
    throw new Error('Unexpected trusted Plot build entrypoints');
  const html=await get(origin+'/',async r=>{
    if(r.status!==200 || r.ok!==true || !r.headers.get('content-type')?.includes('text/html'))
      throw new Error('Expected app home HTTP 200 and HTML content type');
    return r.text();
  });
  const hadPinnedBeacon=exactHome(html,built);
  for(const path of new Set([...fixed,...scripts,...css,...preload])){
    const url=new URL(path,origin);
    if(url.origin!==origin || (!fixed.includes(path)&&!hashed.test(path)) || url.pathname.split('/').includes('..'))
      throw new Error('Unexpected build asset path');
    const expected=readFile(join(distRoot,url.pathname.slice(1)));
    await get(url.href,async r=>{
      if(r.status!==200 || r.ok!==true || !expected.equals(Buffer.from(await r.arrayBuffer())))
        throw new Error('Published asset differs from the build: '+url.pathname);
    });
  }
  await get(origin+'/auth/status',async r=>{
    if(r.status!==200 || r.ok!==true || !r.headers.get('content-type')?.includes('application/json'))
      throw new Error('Destination login status is unavailable');
    const auth=await r.json();
    if(auth?.enabled!==true || auth.github!==true || auth.provider!=='github' || auth.access!==false || auth.signup!==true ||
       !auth.firebase || auth.firebase.projectId!=='plot-518705' || auth.firebase.authDomain!==auth.firebase.projectId+'.firebaseapp.com')
      throw new Error('Destination GitHub and Firebase login configuration requires attention before release');
    for(const [key,pinName] of [['apiKey','FIREBASE_API_KEY'],['projectId','FIREBASE_PROJECT_ID'],['appId','FIREBASE_APP_ID']]){
      const value=auth.firebase[key],pin=pins['EXPECTED_'+pinName+'_SHA256'];
      if(typeof value!=='string'||!value||!/^[0-9a-f]{64}$/.test(pin??'')||createHash('sha256').update(value,'utf8').digest('hex')!==pin)
        throw new Error('Published Firebase configuration does not match the independently verified pin');
    }
  });
  await get(origin+'/api/session',async r=>{
    if(![401,403].includes(r.status) || !r.headers.get('content-type')?.includes('application/json'))
      throw new Error('Unable to verify unauthenticated workspace access is denied');
  });
  appendFile(summary,'Automated checks passed: exact home, build entrypoints, both theme icons, auth status and anonymous API denial. '+
    (hadPinnedBeacon?'Independently pinned platform analytics injection only; other HTML exactly matches. ':'No platform injection; HTML exactly matches. ')+
    'Transient retries: '+retries+'.\n**Final release NOT verified:** the owner must complete a real login at the new origin, confirm /api/session identifies the intended owner/workspace, and verify known data via read-only app operations (e.g. /api/changes). This workflow neither performs login nor handles credentials. Do not update links or mark migration complete until the owner verification passes.\\n');
  return {retries,hadPinnedBeacon};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  await verifyRelease({distRoot:process.argv[2]??'dist'});
}
