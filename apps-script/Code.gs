// Private, installable time trigger. Never deploy this script as a web app.
const PLOT_ORIGIN = 'https://plot.chilu.workers.dev/api/gas-sync/';
const PLOT_CHUNK = 524288;
const PLOT_LIMIT = 268435456;
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files/';
const PROP = () => PropertiesService.getScriptProperties();
function hashBytes_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes).map(b => ('0'+((b+256)%256).toString(16)).slice(-2)).join('');
}
// Only the verifier may be copied to Plot. The raw pairing key stays in private Script Properties.
function preparePlotPairing() {
  const lock=LockService.getScriptLock();lock.waitLock(10000);
  try {
    const p=PROP();let key=p.getProperty('PLOT_GAS_TOKEN');
    if(!key){
      const bytes=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,[Utilities.getUuid(),Utilities.getUuid(),Utilities.getUuid()].join(':'));
      key=Utilities.base64EncodeWebSafe(bytes).replace(/=+$/,'');p.setProperty('PLOT_GAS_TOKEN',key);
    }
    const verifier=hashBytes_(Utilities.newBlob(key).getBytes());
    p.setProperty('PLOT_GAS_VERIFIER',verifier);
    console.log('PLOT_GAS_KEY_HASH: '+verifier);
  }finally{lock.releaseLock()}
}
function api_(op,data){
  const key=PROP().getProperty('PLOT_GAS_TOKEN');
  if(!key)throw new Error('先にpreparePlotPairingを実行してください。');
  const r=UrlFetchApp.fetch(PLOT_ORIGIN+op,{method:'post',contentType:'application/json',headers:{Authorization:'Bearer '+key},payload:JSON.stringify(data),followRedirects:false,muteHttpExceptions:true});
  const code=r.getResponseCode();
  if(code!==200)throw new Error('Plot '+op+' HTTP '+code);
  return JSON.parse(r.getContentText());
}
function scoped_(m,folder,tag){
  return !!m && !m.trashed && m.shared!==true && m.ownedByMe===true && m.appProperties && m.appProperties.plotBridge===tag &&
    (!folder || (m.parents || []).indexOf(folder)>=0);
}
const META_FIELDS='id,name,mimeType,parents,trashed,shared,ownedByMe,appProperties,size,sha256Checksum';
function newId_(){return Drive.Files.generateIds({count:1,space:'drive'}).ids[0]}
function ownFolder_(){
  const p=PROP();let id=p.getProperty('PLOT_ROOT_ID');
  const tag=p.getProperty('PLOT_TAG') || Utilities.getUuid();p.setProperty('PLOT_TAG',tag);
  if(!id){id=p.getProperty('PLOT_NEW_ROOT') || newId_();p.setProperty('PLOT_NEW_ROOT',id)}
  const pending=p.getProperty('PLOT_NEW_ROOT');
  if(pending && !p.getProperty('PLOT_ROOT_ID')){
    // Use a pre-generated ID; a response lost after create never creates a second folder.
    id=pending;
    const m=metaOrMissing_(id);
    if(!m)Drive.Files.create({id,name:'Plot',mimeType:'application/vnd.google-apps.folder',appProperties:{plotBridge:tag}},null,{fields:'id'});
  }
  const m=Drive.Files.get(id,{fields:META_FIELDS});
  if(!scoped_(m,null,tag)||m.mimeType!=='application/vnd.google-apps.folder')throw new Error('専用フォルダを確認できません。');
  const parent=Array.isArray(m.parents)&&m.parents.length===1?m.parents[0]:'';
  const registered=p.getProperty('PLOT_ROOT_PARENT');
  if(!parent || (registered && registered!==parent))throw new Error('専用フォルダの場所が変わりました。');
  p.setProperty('PLOT_ROOT_PARENT',parent);
  p.setProperty('PLOT_ROOT_ID',id);p.deleteProperty('PLOT_NEW_ROOT');
  return {folder:id,tag};
}
function metaOrMissing_(id){
  const r=UrlFetchApp.fetch(DRIVE_API+encodeURIComponent(id)+'?fields='+encodeURIComponent(META_FIELDS),{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},followRedirects:false,muteHttpExceptions:true});
  if(r.getResponseCode()===404)return null;
  if(r.getResponseCode()!==200)throw new Error('Google Drive HTTP '+r.getResponseCode());
  return JSON.parse(r.getContentText());
}
function checkRoot_(m){
  const f=Drive.Files.get(m.folder,{fields:META_FIELDS});
  if(!scoped_(f,null,m.tag)||f.mimeType!=='application/vnd.google-apps.folder'||!Array.isArray(f.parents)||f.parents.length!==1||f.parents[0]!==PROP().getProperty('PLOT_ROOT_PARENT'))throw new Error('専用フォルダの共有設定・場所を確認してください。');
}
function driveRequest_(url,options){
  options=options||{};options.headers=Object.assign({Authorization:'Bearer '+ScriptApp.getOAuthToken()},options.headers||{});
  options.followRedirects=false;options.muteHttpExceptions=true;
  return UrlFetchApp.fetch(url,options);
}
function header_(r,name){
  const h=r.getAllHeaders();const k=Object.keys(h).find(k=>k.toLowerCase()===name.toLowerCase());return k?String(h[k]):'';
}
function sessionUrl_(url){
  if(!/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?[^#]+$/.test(url))throw new Error('Drive の転送先が正しくありません。');
  return url;
}
function resumeExport_(m,j,id,prop,deadline){
  if(j.bytes>PLOT_LIMIT)throw new Error('同期容量を超えています。');
  const p=PROP(),key=prop+'_SESSION';
  checkRoot_(m);
  let url=p.getProperty(key),pos=0;
  if(url){
    url=sessionUrl_(url);
    const r=driveRequest_(url,{method:'put',headers:{'Content-Range':'bytes */'+j.bytes},payload:''});
    const code=r.getResponseCode();
    if(code===200||code===201)return true;
    if(code===404||code===410){p.deleteProperty(key);url=null}
    else if(code===308){const range=header_(r,'Range');pos=range?Number(range.split('-').pop())+1:0}
    else throw new Error('Drive 転送状態 HTTP '+code);
  }
  if(!url){
    checkRoot_(m);
    const r=driveRequest_(DRIVE_UPLOAD+'?uploadType=resumable&fields=id',{
      method:'post',contentType:'application/json',headers:{'X-Upload-Content-Type':'application/octet-stream','X-Upload-Content-Length':String(j.bytes)},
      payload:JSON.stringify({id,name:j.name,parents:[m.folder],appProperties:{plotBridge:m.tag,plotEntity:j.entity,plotVersion:j.hash}})
    });
    if(r.getResponseCode()!==200)throw new Error('Drive 転送開始 HTTP '+r.getResponseCode());
    url=sessionUrl_(header_(r,'Location'));p.setProperty(key,url);
  }
  while(pos<j.bytes && Date.now()<deadline){
    const start=Math.floor(pos/PLOT_CHUNK)*PLOT_CHUNK,end=Math.min(j.bytes,pos+PLOT_CHUNK);
    if(!Number.isSafeInteger(pos)||pos<0)throw new Error('Drive の転送位置が一致しません。');
    let bytes=[];
    for(let at=start;at<end;at+=PLOT_CHUNK){
      const part=api_('bytes',{folder:m.folder,entity:j.entity,hash:j.hash,pos:at});
      const raw=Utilities.base64Decode(part.payload);
      if(part.size!==j.bytes||part.next!==at+raw.length||raw.length!==Math.min(PLOT_CHUNK,j.bytes-at))throw new Error('ファイルの分割データが一致しません。');
      bytes=bytes.concat(raw.slice(Math.max(0,pos-at),Math.min(raw.length,end-at)));
    }
    if(bytes.length!==end-pos)throw new Error('ファイルの分割データが一致しません。');
    const r=driveRequest_(url,{method:'put',contentType:'application/octet-stream',headers:{'Content-Range':'bytes '+pos+'-'+(end-1)+'/'+j.bytes},payload:bytes});
    const code=r.getResponseCode();
    if(code===200||code===201){if(end!==j.bytes)throw new Error('Drive の転送サイズが一致しません。');return true}
    if(code!==308)throw new Error('Drive 分割転送 HTTP '+code);
    const range=header_(r,'Range'),next=range?Number(range.split('-').pop())+1:0;
    if(next!==end) return false;
    pos=next;
  }
  return false;
}
function exportOne_(m,j,deadline){
  const p=PROP(),prop='PLOT_PENDING_'+j.entity+'_'+j.hash;
  let id=p.getProperty(prop);
  if(!id){id=newId_();p.setProperty(prop,id)}
  let f=metaOrMissing_(id);
  if(!f && j.bytes>PLOT_CHUNK){
    if(!resumeExport_(m,j,id,prop,deadline))return false;
    f=metaOrMissing_(id);
    if(!f)return false;
  }
  if(!f){
    const b=Utilities.base64Decode(api_('bytes',{folder:m.folder,entity:j.entity,hash:j.hash}).payload);
    if(b.length!==j.bytes || b.length>PLOT_CHUNK||hashBytes_(b)!==j.hash)throw new Error('ファイルが一致しません。');
    const blob=Utilities.newBlob(b,'application/octet-stream',j.name);
    checkRoot_(m);
    Drive.Files.create({id,name:j.name,parents:[m.folder],appProperties:{plotBridge:m.tag,plotEntity:j.entity,plotVersion:j.hash}},blob,{fields:'id'});
    f=Drive.Files.get(id,{fields:META_FIELDS});
  }
  if(!scoped_(f,m.folder,m.tag)||f.appProperties.plotEntity!==j.entity||f.appProperties.plotVersion!==j.hash || f.sha256Checksum!==j.hash) throw new Error('Drive の版が一致しません。');
  api_('ack',{folder:m.folder,driveId:id,entity:j.entity,hash:j.hash});p.deleteProperty(prop);p.deleteProperty(prop+'_SESSION');return true;
}
function importOne_(m,j,deadline){
  const f=metaOrMissing_(j.driveId);
  if(!f || !scoped_(f,m.folder,m.tag)||f.appProperties.plotEntity!==j.entity) return;
  // Missing, moved, native Google documents and trash are never propagated as deletions.
  if(!f.sha256Checksum||f.sha256Checksum===j.hash)return;
  if(Number(f.size)>PLOT_LIMIT)throw new Error('Drive のファイルが256 MiBを超えています。');
  checkRoot_(m);
  if(Number(f.size)>PLOT_CHUNK){
    const size=Number(f.size),job={folder:m.folder,entity:j.entity,driveId:j.driveId,hash:j.hash,newHash:f.sha256Checksum,size};
    let status=api_('inbound-offset',job);
    if(status.done)return true;
    let pos=status.next===size?Math.floor((size-1)/PLOT_CHUNK)*PLOT_CHUNK:status.next;
    while(pos<size&&Date.now()<deadline){
      const end=Math.min(size,pos+PLOT_CHUNK);
      const r=driveRequest_(DRIVE_API+encodeURIComponent(j.driveId)+'?alt=media',{headers:{Range:'bytes='+pos+'-'+(end-1)}});
      if(r.getResponseCode()!==206||header_(r,'Content-Range')!=='bytes '+pos+'-'+(end-1)+'/'+size)throw new Error('Drive の分割取得に失敗しました。');
      const bytes=r.getBlob().getBytes();
      if(bytes.length!==end-pos)throw new Error('Drive のファイルが更新されました。');
      status=api_('inbound-chunk',Object.assign({},job,{pos,payload:Utilities.base64Encode(bytes)}));
      if(status.done)return true;
      if(status.next<=pos||status.next>size)throw new Error('分割転送が停止しました。');
      pos=status.next;
    }
    return false;
  }
  const r=UrlFetchApp.fetch(DRIVE_API+encodeURIComponent(j.driveId)+'?alt=media',{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},followRedirects:false,muteHttpExceptions:true});
  if(r.getResponseCode()!==200)throw new Error('Google Drive HTTP '+r.getResponseCode());
  const bytes=r.getBlob().getBytes();
  if(bytes.length>PLOT_CHUNK || hashBytes_(bytes)!==f.sha256Checksum)throw new Error('Drive のファイルが更新されました。');
  api_('inbound',{folder:m.folder,entity:j.entity,driveId:j.driveId,hash:j.hash,newHash:f.sha256Checksum,payload:Utilities.base64Encode(bytes)});
}
function syncPlotDrive(e){
  const lock=LockService.getScriptLock();if(!lock.tryLock(5000))return;
  try{
    const m=ownFolder_(),p=PROP();api_('hello',{folder:m.folder});
    const deadline=Date.now()+13000,errors=[];
    [['pull','PLOT_AFTER_ENTITY',exportOne_,'entity'],['mapped','PLOT_AFTER_DRIVE',importOne_,'driveId']].forEach(function(spec){
      const items=api_(spec[0],{folder:m.folder,after:p.getProperty(spec[1])||''}).items;
      const stop=Math.min(deadline,Date.now()+6500);
      let processed=0;
      for(const j of items){
        if(Date.now()>=stop)break;
        try{spec[2](m,j,stop)}catch(err){errors.push(String(err.message).slice(0,150))}
        processed++;
      }
      if(processed && (processed<items.length||items.length===8))p.setProperty(spec[1],items[processed-1][spec[3]]);
      else if(processed===items.length)p.deleteProperty(spec[1]);
    });
    if(errors.length)throw new Error(errors.join('; ').slice(0,360));
    api_('finish',{folder:m.folder,scheduled:!!(e&&e.triggerUid)});
  }finally{lock.releaseLock()}
}
function setupPlotSync(){
  syncPlotDrive();
  const lock=LockService.getScriptLock();lock.waitLock(10000);
  try{if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==='syncPlotDrive'))ScriptApp.newTrigger('syncPlotDrive').timeBased().everyMinutes(5).create()}
  finally{lock.releaseLock()}
}
