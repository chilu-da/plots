// Private, installable time trigger. Never deploy this script as a web app.
const PLOT_ORIGIN = 'https://plot.chilu.workers.dev/api/gas-sync/';
const PLOT_LIMIT = 524288;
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
function exportOne_(m,j){
  const p=PROP(),prop='PLOT_PENDING_'+j.entity+'_'+j.hash;
  let id=p.getProperty(prop);
  if(!id){id=newId_();p.setProperty(prop,id)}
  let f=metaOrMissing_(id);
  if(!f){
    const b=Utilities.base64Decode(api_('bytes',{folder:m.folder,entity:j.entity,hash:j.hash}).payload);
    if(b.length!==j.bytes || b.length>PLOT_LIMIT||hashBytes_(b)!==j.hash)throw new Error('ファイルが一致しません。');
    const blob=Utilities.newBlob(b,'application/octet-stream',j.name);
    checkRoot_(m);
    Drive.Files.create({id,name:j.name,parents:[m.folder],appProperties:{plotBridge:m.tag,plotEntity:j.entity,plotVersion:j.hash}},blob,{fields:'id'});
    f=Drive.Files.get(id,{fields:META_FIELDS});
  }
  if(!scoped_(f,m.folder,m.tag)||f.appProperties.plotEntity!==j.entity||f.appProperties.plotVersion!==j.hash || f.sha256Checksum!==j.hash) throw new Error('Drive の版が一致しません。');
  api_('ack',{folder:m.folder,driveId:id,entity:j.entity,hash:j.hash});p.deleteProperty(prop);
}
function importOne_(m,j){
  const f=metaOrMissing_(j.driveId);
  if(!f || !scoped_(f,m.folder,m.tag)||f.appProperties.plotEntity!==j.entity) return;
  // Missing, moved, native Google documents and trash are never propagated as deletions.
  if(!f.sha256Checksum||f.sha256Checksum===j.hash)return;
  if(Number(f.size)>PLOT_LIMIT)throw new Error('Drive のファイルが512 KiBを超えています。');
  checkRoot_(m);
  const r=UrlFetchApp.fetch(DRIVE_API+encodeURIComponent(j.driveId)+'?alt=media',{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},followRedirects:false,muteHttpExceptions:true});
  if(r.getResponseCode()!==200)throw new Error('Google Drive HTTP '+r.getResponseCode());
  const bytes=r.getBlob().getBytes();
  if(bytes.length>PLOT_LIMIT || hashBytes_(bytes)!==f.sha256Checksum)throw new Error('Drive のファイルが更新されました。');
  api_('inbound',{folder:m.folder,entity:j.entity,driveId:j.driveId,hash:j.hash,newHash:f.sha256Checksum,payload:Utilities.base64Encode(bytes)});
}
function syncPlotDrive(e){
  const lock=LockService.getScriptLock();if(!lock.tryLock(5000))return;
  try{
    const m=ownFolder_(),p=PROP();api_('hello',{folder:m.folder});
    const errors=[];
    [['pull','PLOT_AFTER_ENTITY',exportOne_,'entity'],['mapped','PLOT_AFTER_DRIVE',importOne_,'driveId']].forEach(function(spec){
      const items=api_(spec[0],{folder:m.folder,after:p.getProperty(spec[1])||''}).items;
      items.forEach(function(j){try{spec[2](m,j)}catch(err){errors.push(String(err.message).slice(0,150))}});
      if(items.length===8)p.setProperty(spec[1],items[items.length-1][spec[3]]);else p.deleteProperty(spec[1]);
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
