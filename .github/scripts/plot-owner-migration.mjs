
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const WS='projects', SRC={account:'e8e79c1a939bb7254e5f5f210626ddef',db:'aabb1afb-b9c9-4f17-8d5c-19848d0c87d2'}, DST={account:'7f8c51064926b430c21ea0198dd7782b',db:'f68b22ee-6e6c-4b46-9fd3-6ed3d4b7b1af'};
const STAGE='plot_owner_migration_20261227_v1';
const CANARY=STAGE+'_canary';
const defs={
  actions:['workspace,id,target,actor,action,outcome,stamp','id'],
  blobs:['workspace,hash,bytes,location','hash'],
  changes:['workspace,cursor,op,entity,version,data,modified,actor','cursor'],
  gas_cache:['workspace,hash,bytes,payload','hash',4],
  gas_entries:['workspace,entity','entity'],
  items:['workspace,entity,kind,project,parent,version,data,modified','entity'],
  memberships:['workspace,subject,role','subject'],
  profile_names:['workspace,subject,name','subject'],
  project_members:['workspace,id,project,subject,name,role','id'],
  project_messages:['workspace,cursor,id,project,actor,name,body,created,details','cursor']
};
const names=Object.keys(defs), scopes=[...names,'project_links','uploads','credentials','gas_state','gas_heads','gas_links'];
const liveOrder=['gas_cache','blobs','changes','memberships','profile_names','project_members','project_messages','gas_entries','actions'];
const fail=(code)=>{throw Object.assign(new Error(code),{safeCode:code})};
const must=(v,c)=>{if(!v)fail(c)};
const sha=s=>createHash('sha256').update(s).digest('hex');
const isHash=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const int=n=>Number.isSafeInteger(n)&&n>=0;
const stable=o=>JSON.stringify(o);
const normSchema=s=>s.replace(/\s+/g,' ').replace(/\(\s+/g,'(').replace(/\s+\)/g,')').trim();
const id=v=>typeof v==='string'&&v.length>0;
const safeCols=(name)=>defs[name][0].split(',');
const rowString=(name,row)=>stable(Object.fromEntries(safeCols(name).map(c=>[c,row[c]])));
const digestRows=(rows)=>{const h=createHash('sha256');for(const name of names)for(const row of rows[name])h.update(stable([name,rowString(name,row)])+'\n');return h.digest('hex')};
const normalizedDigest=(rows)=>{const h=createHash('sha256');for(const n of names){for(const row of rows[n]){const v={...row};if(n==='changes'||n==='project_messages')delete v.cursor;h.update(stable([n,v])+'\n')}}return h.digest('hex')};
const sqlReq=(sql,params=[])=>({sql,params});
const scopeArgs=(query,params=[])=>sqlReq(query,params.map(v=>typeof v==='number'?String(v):v));
const statusLog=(obj)=>process.stdout.write('PLOT-MIGRATION '+stable(obj)+'\n');
const stageKinds=['_manifest','_guard',...names].map(s=>"'"+s+"'").join(',');
const ddl="CREATE TABLE "+STAGE+" (kind TEXT NOT NULL CHECK(kind IN ("+stageKinds+")), idx INTEGER NOT NULL CHECK(idx>=0), payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(kind,idx))";
const ep=(t)=>'/accounts/'+t.account+'/d1/database/'+t.db;
let mode=process.env.MIGRATION_OPERATION||'test',phase='initial';

function validateRows(name,rs){
  const cols=safeCols(name);
  must(Array.isArray(rs), 'E_ROWS_SHAPE');
  for(const r of rs){
    must(r&&Object.keys(r).length===cols.length&&cols.every(c=>Object.hasOwn(r,c))&&r.workspace===WS,'E_SCOPE_OR_COLUMNS');
    if('cursor' in r) must(int(r.cursor)&&r.cursor>0,'E_CURSOR');
    if('version' in r) must(int(r.version)&&r.version>0,'E_VERSION');
    for(const key of ['bytes','modified','stamp','created']) if(Object.hasOwn(r,key)) must(int(r[key]),'E_NUMERIC');
    for(const c of cols) if(!['cursor','version','bytes','modified','stamp','created'].includes(c)){
      const v=r[c];must(typeof v==='string'||(['project','parent'].includes(c)&&v===null),'E_VALUE_TYPE');
    }
    for(const c of ['data','details']) if(Object.hasOwn(r,c)) {
      try{const p=JSON.parse(r[c]);must(p&&typeof p==='object'&&!Array.isArray(p),'E_JSON')}catch{fail('E_JSON')}
    }
    // Bound string/row lengths before using REST parameters.
    must(Buffer.byteLength(rowString(name,r))<1_900_000,'E_ROW_BOUND');
  }
  return rs.map(r=>Object.fromEntries(cols.map(c=>[c,r[c]])));
}

function checkAttachments(rows) {
  const cache=new Map(), blobs=new Map(), used=new Set();
  for(const r of rows.gas_cache){must(id(r.hash)&&!cache.has(r.hash)&&int(r.bytes)&&r.bytes<=524288,'E_CACHE_DUP');cache.set(r.hash,r)}
  for(const b of rows.blobs){
    must(isHash(b.hash)&&int(b.bytes)&&b.location==='gas:'+b.hash&&!blobs.has(b.hash),'E_EXTERNAL_OR_DUP_BLOB');
    blobs.set(b.hash,b);const root=cache.get(b.hash);must(root,'E_BLOB_CACHE_MISSING');used.add(b.hash);
    let pos=0;const hash=createHash('sha256');
    const append=r=>{
      must(r&&typeof r.payload==='string'&&r.payload.length<=700000,'E_CHUNK');
      const v=Buffer.from(r.payload,'base64');
      must(v.toString('base64')===r.payload&&v.length===r.bytes,'E_CHUNK_ENCODING');
      hash.update(v);pos+=v.length;
    };
    if(root.payload.startsWith('{')){
      let manifest;try{manifest=JSON.parse(root.payload)}catch{fail('E_MANIFEST')}
      must(root.bytes===0&&manifest&&int(manifest.size)&&manifest.size===b.bytes&&manifest.next===manifest.size,'E_MANIFEST_SIZE');
      while(pos<b.bytes){const key=b.hash+':'+pos,r=cache.get(key);must(r&&r.bytes>0&&!used.has(key),'E_CHUNK_GAP');used.add(key);append(r);must(pos<=b.bytes,'E_CHUNK_OVERFLOW')}
    }else append(root);
    must(pos===b.bytes&&hash.digest('hex')===b.hash,'E_FILE_HASH');
  }
  must(used.size===cache.size,'E_ORPHAN_CACHE');
  let externalRefs=0;
  for(const row of rows.items){let data=JSON.parse(row.data);if(data.kind==='file'&&!data.purged){
    if(data.hash)must(blobs.has(data.hash),'E_MISSING_FILE_BLOB');else externalRefs++;
  }}
  let historicalRefs=0;for(const r of rows.changes){const d=JSON.parse(r.data);if(d.kind==='file'&&!d.purged&&d.hash){must(blobs.has(d.hash),'E_HISTORICAL_BLOB_MISSING');historicalRefs++}}
  return {blobs:blobs.size,bytes:[...blobs.values()].reduce((a,b)=>a+b.bytes,0),cache:used.size,externalRefs,historicalRefs};
}

const fixtureSchema="CREATE TABLE workspaces(id TEXT PRIMARY KEY,name TEXT NOT NULL);CREATE TABLE changes(cursor INTEGER PRIMARY KEY AUTOINCREMENT,workspace TEXT NOT NULL REFERENCES workspaces(id),op TEXT NOT NULL,entity TEXT NOT NULL,version INTEGER NOT NULL CHECK(version>0),data TEXT NOT NULL CHECK(json_valid(data)),modified INTEGER NOT NULL,actor TEXT NOT NULL,UNIQUE(workspace,op),UNIQUE(workspace,entity,version));CREATE TABLE items(workspace TEXT NOT NULL REFERENCES workspaces(id),entity TEXT NOT NULL,kind TEXT NOT NULL,project TEXT,parent TEXT,version INTEGER NOT NULL,data TEXT NOT NULL,modified INTEGER NOT NULL,PRIMARY KEY(workspace,entity),FOREIGN KEY(workspace,project) REFERENCES items(workspace,entity),FOREIGN KEY(workspace,parent) REFERENCES items(workspace,entity));CREATE TRIGGER materialize AFTER INSERT ON changes BEGIN INSERT INTO items(workspace,entity,kind,project,parent,version,data,modified) VALUES(NEW.workspace,NEW.entity,json_extract(NEW.data,'$.kind'),json_extract(NEW.data,'$.project'),json_extract(NEW.data,'$.parent'),NEW.version,NEW.data,NEW.modified) ON CONFLICT(workspace,entity) DO UPDATE SET version=excluded.version,data=excluded.data,project=excluded.project,parent=excluded.parent,modified=excluded.modified;END;";
function replay(rows){
  const d=new DatabaseSync(':memory:');
  try{
    d.exec('PRAGMA foreign_keys=ON;'+fixtureSchema);
    d.prepare('INSERT INTO workspaces VALUES(?,?)').run(WS,'test');
    const ins=d.prepare('INSERT INTO changes (workspace,op,entity,version,data,modified,actor) VALUES(?,?,?,?,?,?,?)');
    let prev=0;for(const r of rows.changes){must(r.cursor>prev,'E_CHANGE_ORDER');prev=r.cursor;const data=JSON.parse(r.data);must(data.id===r.entity,'E_CHANGE_ENTITY');ins.run(r.workspace,r.op,r.entity,r.version,r.data,r.modified,r.actor)}
    const materialized=d.prepare('SELECT '+defs.items[0]+' FROM items ORDER BY entity').all().map(r=>rowString('items',r));
    must(stable(materialized)===stable(rows.items.map(r=>rowString('items',r))),'E_REPLAY_NOT_EQUAL');
    must(d.prepare('SELECT count(*) n FROM pragma_foreign_key_check').get().n===0,'E_REPLAY_FK');
  }catch(e){fail(e.safeCode||'E_REPLAY_SQL')}finally{d.close()}
  const projects=new Set(rows.items.filter(r=>r.kind==='project').map(r=>r.entity));
  for(const name of ['project_members','project_messages'])for(const r of rows[name]){
    must(projects.has(r.project),'E_COLLAB_FK');
    if(name==='project_members')must(['viewer','editor'].includes(r.role)&&id(r.subject),'E_ROLE');
    if(name==='project_messages'){let p=JSON.parse(r.details);if(p?.attachment?.hash)must(rows.blobs.some(b=>b.hash===p.attachment.hash),'E_MESSAGE_BLOB')}
  }
  for(const r of rows.memberships)must(['owner','editor','viewer'].includes(r.role)&&id(r.subject),'E_WORKSPACE_ROLE');
  const itemId=new Set(rows.items.map(r=>r.entity));for(const r of rows.gas_entries)must(itemId.has(r.entity),'E_GAS_ENTRY_FK');
}

function requestFactory(t, token, allowWrite=false){
  must(id(token),'E_TOKEN_MISSING');
  return async function(path='',body,write=false){
    must(path===''||path==='/query'||path==='/time_travel/bookmark','E_PATH');
    must(!write||allowWrite,'E_READ_ONLY');
    if(body&&!write){
      must(Object.keys(body).every(k=>['sql','params'].includes(k))&&typeof body.sql==='string'&&/^\s*SELECT\b/i.test(body.sql)&&!body.sql.includes(';'),'E_READ_SQL');
    }
    let response;try{response=await fetch('https://api.cloudflare.com/client/v4'+ep(t)+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?stable(body):undefined,redirect:'error',signal:AbortSignal.timeout(90000)})}catch{fail('E_NETWORK')}
    let j;try{j=await response.json()}catch{fail('E_API_FORMAT')}
    if(!response.ok||j?.success!==true||!Array.isArray(j.errors)||j.errors.length!==0||!Object.hasOwn(j,'result'))fail('E_HTTP_'+response.status);
    return j.result;
  }
}
async function sql(read,statement,params=[]){
  const r=await read('/query',scopeArgs(statement,params));must(Array.isArray(r)&&r.length===1&&r[0]?.success===true&&Array.isArray(r[0].results),'E_SQL_RESULT');return r[0].results;
}
async function write(w,statement,params=[]){
  const r=await w('/query',scopeArgs(statement,params),true);must(Array.isArray(r)&&r.length===1&&r[0]?.success===true,'E_WRITE_RESPONSE');return r[0];
}
async function batch(w, statements){
  const r=await w('/query',{batch:statements.map(s=>scopeArgs(s.sql,s.params||[]))},true);
  must(Array.isArray(r)&&r.length===statements.length&&r.every(v=>v?.success===true),'E_BATCH_RESULT');return r;
}
async function one(q,s,p){const r=await sql(q,s,p);must(r.length===1,'E_ONE_ROW');return r[0]}
async function count(q,table){const n=(await one(q,"SELECT COUNT(*) AS n FROM "+table+" WHERE workspace=?",[WS])).n;must(int(n),'E_COUNT');return n}
async function readTable(q,name){
  let all=[],n=await count(q,name),lim=defs[name][2]||20;
  must(n<=10000&&(name!=='gas_cache'||n<=1000),'E_TABLE_SIZE');
  for(let i=0;i<n;i+=lim){
    let result=await sql(q,'SELECT '+defs[name][0]+' FROM '+name+' WHERE workspace=? ORDER BY '+defs[name][1]+' LIMIT ? OFFSET ?',[WS,Math.min(lim,n-i),i]);
    must(result.length===Math.min(lim,n-i),'E_PAGE_COUNT');
    all.push(...validateRows(name,result));
  }
  must(await count(q,name)===n,'E_SOURCE_CHANGED');
  return all;
}
async function readDataset(q){
  let data={};for(const n of names)data[n]=await readTable(q,n);
  return data;
}
async function schema(q){
  let ss=await sql(q,"SELECT type,name,sql FROM sqlite_master WHERE (type='table' AND name IN ('"+[...names,'workspaces','replica','project_links','uploads','credentials','gas_state','gas_heads','gas_links'].join("','")+"')) OR (type='trigger' AND name='materialize') ORDER BY type,name");
  must(ss.length===names.length+9&&ss.every(r=>id(r.name)&&typeof r.sql==='string'),'E_SCHEMA_COUNT');
  // Excludes the private staging table and all data rows from comparison.
  return sha(stable(ss.map(r=>[r.type,r.name,normSchema(r.sql)])));
}
async function metadata(q,t){
  const r=await q();must(r?.uuid===t.db||r?.id===t.db,'E_DB_ID');must(r.name==='plot','E_DB_NAME');
  const b=await q('/time_travel/bookmark');
  must(typeof b?.bookmark==='string'&&/^[a-f0-9-]{12,180}$/i.test(b.bookmark),'E_BOOKMARK');
  const w=await one(q,"SELECT COUNT(*) n FROM workspaces WHERE id=?",[WS]);must(w.n===1,'E_WORKSPACE');
  must(int(r.file_size),'E_DB_SIZE_UNKNOWN');return {bookmark:b.bookmark,size:r.file_size};
}
async function empty(q){
  for(const n of scopes)must(await count(q,n)===0,'E_TARGET_NOT_EMPTY_'+n.toUpperCase());
}
const exists=async(q,name)=> (await one(q,"SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name=?",[name])).n>0;
function stageCondition(data){
  return ["(SELECT COUNT(*) FROM workspaces WHERE id='projects')=1",...scopes.map(n=>"(SELECT COUNT(*) FROM "+n+" WHERE workspace='projects')=0"),...names.map(n=>"(SELECT COUNT(*) FROM "+STAGE+" WHERE kind='"+n+"')="+data[n].length),"(SELECT COUNT(*) FROM "+STAGE+" WHERE kind='_manifest')=1","(SELECT COUNT(*) FROM "+STAGE+" WHERE kind='_guard')=0"].join(' AND ');
}
const jsonCol=c=>"json_extract(payload,'$."+c+"')";
const destCols=n=>safeCols(n).filter(c=>!(['changes','project_messages'].includes(n)&&c==='cursor'));
function finalStatements(data,manifest='{}'){
  let statements=[sqlReq("INSERT INTO "+STAGE+"(kind,idx,payload) SELECT '_guard',CASE WHEN "+stageCondition(data)+" AND (SELECT COUNT(*) FROM "+STAGE+" WHERE kind='_manifest' AND idx=0 AND payload=?)=1 THEN 0 ELSE -1 END,'{}'",[manifest])];
  for(const n of liveOrder){
    const c=destCols(n);
    // Cache batches stay below per-statement execution limits. API body has SQL only, never the blob data.
    let step=n==='gas_cache'?6:Math.max(1,data[n].length);
    for(let i=0;i<data[n].length;i+=step)
      statements.push(sqlReq('INSERT INTO '+n+'('+c.join(',')+') SELECT '+c.map(jsonCol).join(',')+' FROM '+STAGE+" WHERE kind='"+n+"' AND idx>="+i+' AND idx<'+(i+step)+' ORDER BY idx'));
  }
  // The exact expected content is in staging; count guards ensure no target extras.
  const checks=[];
  for(const n of names){
    const c=destCols(n), eq=c.map(k=>'t.'+k+' IS json_extract(s.payload,\'$.'+k+'\')').join(' AND ');
    const ex="SELECT COUNT(*) FROM "+STAGE+" s WHERE s.kind='"+n+"' AND EXISTS(SELECT 1 FROM "+n+" t WHERE t.workspace='projects' AND "+eq+")";
    checks.push("(SELECT COUNT(*) FROM "+n+" WHERE workspace='projects')="+data[n].length,"("+ex+")="+data[n].length);
  }
  checks.push("(SELECT COUNT(*) FROM project_links WHERE workspace='projects')=0");
  statements.push(sqlReq("INSERT INTO "+STAGE+"(kind,idx,payload) SELECT '_guard',CASE WHEN "+checks.join(' AND ')+" THEN 1 ELSE -1 END,'{}'"));
  must(statements.length<=100,'E_FINAL_BATCH_MAX');return statements;
}
async function canary(q,w){
  must(!(await exists(q,CANARY)),'E_CANARY_COLLISION');const good=await batch(w,[sqlReq('SELECT 1 AS n'),sqlReq('SELECT 2 AS n')]);must(good[0].results?.[0]?.n===1&&good[1].results?.[0]?.n===2,'E_BATCH_PROTOCOL');
  let rejected=false;
  try{await batch(w,[sqlReq("CREATE TABLE "+CANARY+"(n INTEGER CHECK(n=1))"),sqlReq("INSERT INTO "+CANARY+" VALUES (0)")])}
  catch{rejected=true}
  must(rejected&&!(await exists(q,CANARY)),'E_API_ATOMICITY');
}
async function stageData(q,w,data,manifest){
  if(!(await exists(q,STAGE)))await write(w,ddl);
  const found=await one(q,"SELECT sql FROM sqlite_master WHERE type='table' AND name=?",[STAGE]);must(normSchema(found.sql)===normSchema(ddl),'E_STAGE_SCHEMA');
  // Never overwrite or mix a staging table from a different plan.
  const current=await sql(q,"SELECT payload FROM "+STAGE+" WHERE kind='_manifest' AND idx=0");
  if(current.length===0){
    must((await one(q,'SELECT COUNT(*) n FROM '+STAGE)).n===0,'E_STAGE_UNKNOWN');
    await write(w,"INSERT INTO "+STAGE+" VALUES('_manifest',0,?)",[manifest]);
  }else must(current.length===1&&current[0].payload===manifest,'E_STAGE_MANIFEST');
  for(const n of names){
    const old=await sql(q,'SELECT idx FROM '+STAGE+' WHERE kind=? ORDER BY idx',[n]);must(old.every((r,i)=>int(r.idx)&&r.idx===i&&r.idx<data[n].length),'E_STAGE_SEQUENCE');
    let start=old.length;
    // Validate every prior staged row before accepting it as resumable.
    for(let i=0;i<start;i+=defs[n][2]||20){const size=Math.min(defs[n][2]||20,start-i);const rs=await sql(q,'SELECT idx,payload FROM '+STAGE+' WHERE kind=? ORDER BY idx LIMIT ? OFFSET ?',[n,size,i]);must(rs.length===size&&rs.every((r,j)=>r.idx===i+j&&r.payload===rowString(n,data[n][i+j])),'E_STAGE_EXISTING_MISMATCH');}
    for(let i=start;i<data[n].length;i++){
      const payload=rowString(n,data[n][i]);
      await write(w,'INSERT INTO '+STAGE+'(kind,idx,payload) VALUES(?,?,?)',[n,i,payload]);
      if(n==='gas_cache'&&(i+1)%25===0)statusLog({stage:'cache staged',done:i+1,total:data[n].length});
    }
    for(let i=0;i<data[n].length;i+=defs[n][2]||20){
      const size=Math.min(defs[n][2]||20,data[n].length-i);
      const check=await sql(q,'SELECT idx,payload FROM '+STAGE+' WHERE kind=? ORDER BY idx LIMIT ? OFFSET ?',[n,size,i]);
      must(check.length===size&&check.every((r,j)=>r.idx===i+j&&r.payload===rowString(n,data[n][i+j])),'E_STAGE_READBACK');
    }
  }
}

async function main(){
  must(['plan','copy'].includes(mode),'E_MODE');
  must(process.env.GITHUB_REPOSITORY==='chilu-da/plots'&&process.env.GITHUB_REF==='refs/heads/migrate/plot-owner-data-20261227','E_REPO_OR_REF');
  const a=requestFactory(SRC,process.env.PLOT_LEGACY_READ_TOKEN),b=requestFactory(DST,process.env.CHILU_DEPLOY_TOKEN),w=requestFactory(DST,process.env.CHILU_DEPLOY_TOKEN,true);
  must(process.env.VERIFIED_D1_ACCOUNT===DST.account&&process.env.VERIFIED_D1_ID===DST.db&&process.env.VERIFIED_WS===WS,'E_REPO_PINS');
  phase='metadata';const sm=await metadata(a,SRC),tm=await metadata(b,DST),sourceBookmark=sm.bookmark,targetBookmark=tm.bookmark;
  phase='schema';const ss=await schema(a),ts=await schema(b);must(ss===ts,'E_SCHEMA_DRIFT');
  phase='target scope';await empty(b);
  phase='source read';const source=await readDataset(a), ds=digestRows(source), files=checkAttachments(source);replay(source);
  const links=await count(a,'project_links');
  let stagedBytes=0;for(const n of names)for(const r of source[n])stagedBytes+=Buffer.byteLength(rowString(n,r));
  // Conservative allowance for staging plus visible duplicate, indexes, rollback and normal database overhead.
  must(tm.size+Math.ceil(stagedBytes*2.6)+32_000_000<450_000_000,'E_CAPACITY');
  statusLog({stage:'source verified',counts:Object.fromEntries(names.map(n=>[n,source[n].length])),files,legacyLinks:links,manifest:ds,sourceBookmark,targetBookmark,schema:ss,stagedBytes,targetBytesBefore:tm.size});
  if(mode==='plan')return;
  must(process.env.APPROVED_MANIFEST===ds,'E_APPROVED_MANIFEST');
  const manifest=stable({source:SRC,target:DST,workspace:WS,digest:ds,schema:ss,counts:Object.fromEntries(names.map(n=>[n,source[n].length]))});
  phase='atomic canary';await canary(b,w);
  phase='stage';await stageData(b,w,source,manifest);
  phase='before publish';await empty(b);
  const again=await readDataset(a);must(digestRows(again)===ds&&await count(a,'project_links')===links,'E_SOURCE_CHANGED');
  must(await schema(b)===ss&&await schema(a)===ss,'E_SCHEMA_DRIFT');
  phase='atomic publish';await batch(w,finalStatements(source,manifest));
  statusLog({stage:'atomic publish completed'});
  phase='final readback';const target=await readDataset(b);checkAttachments(target);replay(target);
  must(normalizedDigest(target)===normalizedDigest(source),'E_TARGET_DIGEST');
  must(await count(b,'project_links')===0,'E_LINK_EXPANSION');
  let sourceAfter=await readDataset(a);must(digestRows(sourceAfter)===ds&&await count(a,'project_links')===links,'E_SOURCE_CHANGED_AFTER');
  statusLog({stage:'readback verified',counts:Object.fromEntries(names.map(n=>[n,target[n].length])),files,digest:normalizedDigest(target),legacyLinksRetained:links,targetNewLinks:0});
  // Cleanup only our verified dedicated staging table, after independent full readback.
  const own=(await one(b,"SELECT payload FROM "+STAGE+" WHERE kind='_manifest' AND idx=0")).payload;
  must(own===manifest,'E_STAGE_MANIFEST');
  phase='cleanup';await write(w,'DROP TABLE '+STAGE);
  must(!(await exists(b,STAGE)),'E_STAGE_CLEANUP');
  statusLog({stage:'complete'});
}

function test(){
  const assert=(v)=>must(v,'E_FIXTURE');
  const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON;'+fixtureSchema);
  const tab={
    actions:'workspace,id,target,actor,action,outcome,stamp',blobs:'workspace,hash,bytes,location',gas_cache:'workspace,hash,bytes,payload',gas_entries:'workspace,entity',memberships:'workspace,subject,role',profile_names:'workspace,subject,name',project_members:'workspace,id,project,subject,name,role',project_messages:'workspace,cursor,id,project,actor,name,body,created,details',project_links:'workspace',uploads:'workspace',credentials:'workspace',gas_state:'workspace',gas_heads:'workspace',gas_links:'workspace'
  };
  for(const [n,col] of Object.entries(tab))db.exec('CREATE TABLE '+n+'('+col.split(',').map(c=>c+(c==='cursor'?' INTEGER PRIMARY KEY AUTOINCREMENT':['bytes','stamp','created'].includes(c)?' INTEGER':' TEXT')).join(',')+')');
  let rows=Object.fromEntries(names.map(n=>[n,[]]));
  const data=stable({id:'p',kind:'project',name:'test'});
  rows.changes=[{workspace:WS,cursor:12,op:'v1',entity:'p',version:1,data,modified:1,actor:'owner'}];
  rows.items=[{workspace:WS,entity:'p',kind:'project',project:null,parent:null,version:1,data,modified:1}];
  rows.project_members=[{workspace:WS,id:'m',project:'p',subject:'member',name:'m',role:'viewer'}];
  const b=Buffer.from('sample'),h=sha(b);
  rows.blobs=[{workspace:WS,hash:h,bytes:b.length,location:'gas:'+h}];
  rows.gas_cache=[{workspace:WS,hash:h,bytes:b.length,payload:b.toString('base64')}];
  rows.project_messages=[{workspace:WS,cursor:8,id:'message',project:'p',actor:'member',name:'m',body:'message',created:2,details:'{}'}];
  for(const n of names)rows[n]=validateRows(n,rows[n]);
  replay(rows);assert(checkAttachments(rows).blobs===1);
  const died=f=>{let x=false;try{f()}catch{x=true}assert(x)};
  const manifestRows=structuredClone(rows);const h1=h;manifestRows.gas_cache=[
      {workspace:WS,hash:h1,bytes:0,payload:stable({size:b.length,next:b.length,words:[],stamp:1})},
      {workspace:WS,hash:h1+':0',bytes:2,payload:b.subarray(0,2).toString('base64')},
      {workspace:WS,hash:h1+':2',bytes:b.length-2,payload:b.subarray(2).toString('base64')}
  ];assert(checkAttachments(manifestRows).bytes===b.length);
  const badChunk=structuredClone(manifestRows);badChunk.gas_cache[2].hash=h1+':4';died(()=>checkAttachments(badChunk));
  const split=structuredClone(rows);split.gas_cache[0].payload='BA==';died(()=>checkAttachments(split));died(()=>validateRows('blobs',[{...rows.blobs[0],workspace:'personal-x'}]));
  const corrupt=structuredClone(rows);corrupt.items[0].version=2;died(()=>replay(corrupt));
  db.prepare('INSERT INTO workspaces VALUES(?,?)').run(WS,'Plot');
  db.prepare('INSERT INTO workspaces VALUES(?,?)').run('other','Other');
  db.prepare('INSERT INTO changes(workspace,op,entity,version,data,modified,actor) VALUES(?,?,?,?,?,?,?)').run('other','v1','other',1,stable({id:'other',kind:'project',name:'other'}),1,'other');
  db.exec(ddl);
  db.prepare('INSERT INTO '+STAGE+' VALUES(?,?,?)').run('_manifest',0,'{}');
  for(const n of names)rows[n].forEach((r,i)=>db.prepare('INSERT INTO '+STAGE+' VALUES(?,?,?)').run(n,i,rowString(n,r)));
  const trans=()=>{db.exec('BEGIN');try{for(const q of finalStatements(rows))db.prepare(q.sql).run(...q.params);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}};
  db.prepare('INSERT INTO project_links VALUES(?)').run(WS);died(trans);assert(db.prepare("SELECT COUNT(*) n FROM changes WHERE workspace='projects'").get().n===0);db.prepare('DELETE FROM project_links WHERE workspace=?').run(WS);
  const remove=db.prepare('DELETE FROM '+STAGE+' WHERE kind=? AND idx=?');remove.run('items',0);died(trans);
  db.prepare('INSERT INTO '+STAGE+' VALUES(?,?,?)').run('items',0,rowString('items',rows.items[0]));
  db.prepare('UPDATE '+STAGE+' SET payload=? WHERE kind=? AND idx=?').run(stable({...rows.items[0],modified:8}),'items',0);died(trans);assert(db.prepare("SELECT COUNT(*) n FROM changes WHERE workspace='projects'").get().n===0);
  db.prepare('UPDATE '+STAGE+' SET payload=? WHERE kind=? AND idx=?').run(rowString('items',rows.items[0]),'items',0);
  trans();assert(db.prepare("SELECT COUNT(*) n FROM changes WHERE workspace='projects'").get().n===1);
  assert(db.prepare("SELECT COUNT(*) n FROM items WHERE workspace='other'").get().n===1);
  assert(db.prepare("SELECT cursor FROM changes WHERE workspace='projects'").get().cursor!==12);
  died(trans);
  db.close();statusLog({stage:'fixture passed'});
}

if(mode==='test'){try{test()}catch(e){statusLog({error:e.safeCode||'E_TEST'});process.exitCode=1}}
else {try{await main()}catch(e){statusLog({error:e.safeCode||'E_UNEXPECTED',phase});process.exitCode=1}}
