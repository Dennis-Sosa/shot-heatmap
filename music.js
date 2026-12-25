'use strict';
// Private tracks are requested with the active session on demand. Never persist their
// bytes, titles or links in the service worker, IndexedDB, training logs or backups.
function startTrainingMusic(){
 const audio=new Audio(),open=$('musicOpen');
 const note='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 18V6l12-3v12M8 10l12-3"/><ellipse cx="5" cy="18" rx="3" ry="2.5"/><ellipse cx="17" cy="15" rx="3" ry="2.5"/></svg>';
 const native=Array.isArray(window.iosPlaylist)&&typeof nativeSend==='function';
 let tracks=[],index=0,playing=false,repeat=false,volume=.55,url='',loaded=null,issue='',owner='',generation=0;
 const title=name=>name.replace(/\.[^.]+$/,'').replace(/^(?:\d+-)?\d+\s+/,'');
 const track=()=>tracks[index];
 let libraryTask=null,playTask=null,waiting=false,remoteState='',epoch=0;
 const eligible=()=>!native&&location.protocol!=='file:'&&!store.demo&&cloud.user&&
  cloud.project?.url===CONFIG.supabase.url&&cloud.access==='allowed'&&owner===store.key;
 async function musicRequest(route,payload,signal){
  const uid=cloud.user?.id,token=await cloud.uploadToken(uid);
  if(!eligible()||uid!==cloud.user?.id||signal.aborted)throw Error();
  const response=await fetch(new URL('/api/music/'+route,CONFIG.video.uploadBase),{
   method:'POST',cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal,
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(payload)
  });
  if(!response.ok)throw Object.assign(Error(),{status:response.status});
  return response;
 }
 function forgetRemote(){
  libraryTask?.abort();libraryTask=null;remoteState='';
  const selected=track();
  if(selected?.remote){unload();issue=''}
  tracks=tracks.filter(t=>!t.remote);
  index=Math.max(0,tracks.indexOf(selected));list();draw();
 }
 async function accessChanged(){
  if(!eligible()){if(remoteState||libraryTask)forgetRemote();return}
  if(libraryTask||remoteState==='ready'||remoteState==='denied')return;
  const controller=new AbortController(),at=epoch;
  const timer=setTimeout(()=>controller.abort(),15000);
  libraryTask=controller;remoteState='loading';draw();
  try{
   const r=await musicRequest('list',{},controller.signal);
   const {tracks:items}=await r.json();
   if(at!==epoch||libraryTask!==controller||!eligible())return;
   if(!Array.isArray(items)||items.length!==5||!items.every((x,i)=>x.id==='0'+(i+1)&&typeof x.title==='string'&&x.title.length<=120))throw Error();
   const selected=track();
   const added=items.map(x=>({remote:true,id:'private:'+x.id,slot:x.id,name:x.title}));
   tracks.unshift(...added);
   if(selected&&(playing||loaded||waiting))index=tracks.indexOf(selected);
   else restore();
   remoteState='ready';
  }catch(e){
   if(at!==epoch||libraryTask!==controller)return;
   remoteState=e.status===403?'denied':'error';
  }finally{
   clearTimeout(timer);
   if(libraryTask===controller){libraryTask=null;list();draw()}
  }
 }
 const prefs=()=>store.key+'.music';
 function remember(){
  try{localStorage.setItem(prefs(),JSON.stringify({id:track()?.id,volume,repeat}))}catch{}
 }
 function restore(){
  try{
   const saved=JSON.parse(localStorage.getItem(prefs())||'{}');
   index=Math.max(0,tracks.findIndex(x=>x.id===saved.id));repeat=saved.repeat===true;
   if(Number.isFinite(saved.volume))volume=Math.max(0,Math.min(1,saved.volume));
  }catch{}
  draw();
 }
 function draw(){
  open.innerHTML=note+'<span>训练音乐<small></small></span>';
  open.classList.toggle('listening',playing);
  open.querySelector('small').textContent=track()?(playing?'正在播放 · ':'')+track().name:'选择本地 BGM';
  if($('musicShortcut')){
   const b=$('musicShortcut');
   b.hidden=!track();b.textContent=(playing?'暂停':'播放')+' · '+(track()?.name||'');
  }
  if(!$('musicDeck'))return;
  $('musicTitle').textContent=track()?.name||'选择训练音乐';
  const status=remoteState==='loading'?'正在获取私人歌单…':remoteState==='error'?'歌单加载失败，可重试':'从本机添加歌曲';
  $('musicStatus').textContent=issue||(waiting?'正在加载歌曲…':playing?'播放中':track()?'已暂停 · '+tracks.length+' 首':status);
  $('musicRetry').hidden=remoteState!=='error';
  $('musicLibraryLabel').textContent=remoteState==='ready'?'我的歌单':'本机歌单';
  $('musicHint').textContent=remoteState==='ready'?'私人歌曲仅当前账号联网播放。添加的本机歌曲只保存在此设备。':'轻点歌曲开始播放，收起面板后可继续训练。本机歌曲不随训练同步。';
  $('musicDeck').classList.toggle('listening',playing);
  $('musicPlay').textContent=waiting?'取消':playing?'暂停':'播放';
  $('musicRepeat').textContent=repeat?'单曲循环':'列表循环';
  $('musicRepeat').setAttribute('aria-pressed',String(repeat));
  $('musicVolume').value=Math.round(volume*100);
  for(const k of ['musicPlay','musicPrev','musicNext'])$(k).disabled=!track();
  for(const b of $('musicTracks').querySelectorAll('[data-song]'))mark(b,Number(b.dataset.song)===index);
 }
 function pause(){
  generation++;playTask?.abort();playTask=null;waiting=false;audio.pause();
  if(native)nativeSend('bgm',{action:'pause'});
  playing=false;draw();
 }
 function unload(){
  pause();audio.removeAttribute('src');audio.load();loaded=null;
  if(url)URL.revokeObjectURL(url);url='';
 }
 function failed(){
  playing=false;issue='播放失败，请检查音频格式或重新选择文件';draw();
 }
 async function play(i=index,restart=false){
  const next=tracks[i];if(!next)return;
  if(loaded!==next||restart)unload();
  index=i;issue='';remember();
  const token=++generation;
  try{
   if(next.remote&&!loaded){
    if(!eligible())return forgetRemote();
    waiting=true;draw();
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),45000);
    playTask=ctrl;
    try{
     const r=await musicRequest('play',{id:next.slot},ctrl.signal);
     if(!/^audio\/mp4\b/.test(r.headers.get('Content-Type')||''))throw Error();
     const data=await r.blob();
     if(token!==generation||!eligible()||track()!==next||ctrl.signal.aborted)return;
     if(!data.size||data.size>12*1024*1024)throw Error();
     url=URL.createObjectURL(data);
    }finally{
     clearTimeout(timer);
     if(playTask===ctrl){playTask=null;waiting=false;draw()}
    }
   }
   if(next.native){
    nativeSend('bgm',{action:'play',index:i,volume,restart});loaded=next;return;
   }
   if(!loaded){
    if(next.file)url=URL.createObjectURL(next.file);
    audio.src=url||next.src;loaded=next;
   }
   audio.volume=volume;
   await audio.play();
   if(token===generation){playing=true;draw()}
  }catch(e){
   if(token!==generation)return;
   if(next.remote){
    if(e.status===401||e.status===403){forgetRemote();remoteState='denied';issue='请重新登录以验证歌单权限'}
    else if(e.name==='NotAllowedError'&&loaded===next)issue='歌曲已就绪，轻点播放';
    else{unload();issue='歌曲加载失败，请联网重试'}
    draw();
   }else failed();
  }
 }
 function step(dir){
  if(tracks.length)play((index+tracks.length+dir)%tracks.length,true);
 }
 const ended=()=>repeat?play(index,true):step(1);
 audio.onended=ended;
 audio.onpause=()=>{if(!loaded?.native){playing=false;draw()}};
 if(native)window.iosMusicState=(status,i)=>{
  if(!loaded?.native||i!==index)return;
  if(status==='ended')return ended();
  if(status==='error')return failed();
  playing=status==='playing';draw();
 };
 function list(){
  if(!$('musicTracks'))return;
  const el=$('musicTracks');el.replaceChildren();
  for(const [i,x] of tracks.entries()){
   const row=document.createElement('div'),b=document.createElement('button');
   b.dataset.song=i;b.innerHTML='<small>'+String(i+1).padStart(2,'0')+'</small><span></span>'+note;
   b.querySelector('span').textContent=x.name;
   if(x.remote){
    const badge=document.createElement('small');badge.className='musicLock';badge.textContent='私享';
    b.lastElementChild.replaceWith(badge);
   }
   b.onclick=()=>i===index&&(playing||waiting)?pause():play(i);row.append(b);
   if(x.file){
    const del=document.createElement('button');del.className='round';del.innerHTML=icon('close');
    del.setAttribute('aria-label','移出歌单 '+x.name);
    del.onclick=async()=>{
     try{
      const key=owner;
      if(x.saved)await library('delete',x.id,key);
      if(owner!==key)return;
      const at=tracks.indexOf(x);if(at<0)return;
      if(at===index)unload();
      tracks.splice(at,1);if(at<index)index--;if(index>=tracks.length)index=0;
      remember();list();
     }catch{issue='无法从本机歌单移除';draw()}
    };row.append(del);
   }
   el.append(row);
  }
  draw();
 }
 let db;
 async function library(method,value,key){
  if(!db)db=new Promise((resolve,reject)=>{
   const r=indexedDB.open('shot-training-music',1);
   r.onupgradeneeded=()=>r.result.createObjectStore('songs');
   r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
  const base=await db;
  return new Promise((resolve,reject)=>{
   const tx=base.transaction('songs',method==='getAll'?'readonly':'readwrite'),s=tx.objectStore('songs');
   const prefix=key+'|';
   const r=method==='getAll'?s.getAll(IDBKeyRange.bound(prefix,prefix+'\uffff')):
    method==='delete'?s.delete(prefix+value):s.put(value,prefix+value.id);
   tx.oncomplete=()=>resolve(r.result);tx.onabort=()=>reject(tx.error);
  });
 }
 async function add(files){
  const key=owner;
  for(const file of files){
   if(key!==owner)return;
   if(!/\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(file.name)){issue='请选择可播放的音频文件';continue}
   const id=file.name+'-'+file.size+'-'+file.lastModified;
   if(tracks.some(x=>x.id===id))continue;
   const item={id,file,name:title(file.name),saved:true};
   try{await library('put',item,key)}
   catch{item.saved=false;issue='本机存储不可用，添加的歌曲仅本次有效'}
   if(owner===key)tracks.push(item);
  }
  list();draw();
 }
 let bundled=[];
 async function reset(){
  const at=++epoch;libraryTask?.abort();libraryTask=null;remoteState='';
  unload();owner=store.key;index=0;issue='';repeat=false;volume=.55;
  const key=owner;
  tracks=[...bundled];restore();list();accessChanged();
  try{
   const files=await library('getAll',null,key);
   if(key!==owner||at!==epoch)return;
   for(const x of files)if(!tracks.some(y=>y.id===x.id))tracks.push(x);
   if(!loaded&&!waiting)restore();list();draw();
  }catch{}
 }
 function catalog(names){
  bundled=names.filter(name=>typeof name==='string'&&/^[^/\\]+\.m4a$/i.test(name)).map(name=>({
   name:title(name),id:'library:'+name,native,src:native?'':'../ios/PersonalMusic/'+encodeURIComponent(name)
  }));
  reset();
 }
 if(native)catalog(window.iosPlaylist);
 else{
  reset();
  if(location.protocol==='file:'){
   window.localTrainingLibrary=catalog;
   const script=document.createElement('script');
   script.src='../ios/PersonalMusic/menu.js';document.head.append(script);
  }
 }
 open.onclick=()=>{
  dialog('训练音乐',`<div id="musicDeck"><div class="disc">${note}</div><div id="musicTitle"></div><small id="musicStatus" role="status"></small>
    <div class="musicKeys"><button id="musicPrev" aria-label="上一首">${icon('back')}</button><button id="musicPlay">播放</button><button id="musicNext" aria-label="下一首">${icon('next')}</button></div>
    <div class="between"><button id="musicRepeat">列表循环</button><label>音量 <input id="musicVolume" aria-label="音乐音量" type="range" min="0" max="100"></label></div></div>
    <div class="between"><h3 id="musicLibraryLabel">本机歌单</h3><button class="textbtn" id="musicRetry" hidden>重试</button><button class="textbtn orange" id="addSongs">添加歌曲</button></div>
    <input hidden id="songFiles" type="file" multiple accept="audio/*,.m4a"><div id="musicTracks"></div>
    <p class="note" id="musicHint"></p>`);
  $('musicRetry').onclick=accessChanged;
  $('musicPlay').onclick=()=>playing||waiting?pause():play();
  $('musicPrev').onclick=()=>step(-1);$('musicNext').onclick=()=>step(1);
  $('musicRepeat').onclick=()=>{repeat=!repeat;remember();draw()};
  $('musicVolume').oninput=e=>{
   volume=Number(e.target.value)/100;audio.volume=volume;remember();
   if(native)nativeSend('bgm',{action:'volume',volume});
  };
  $('addSongs').onclick=()=>$('songFiles').click();
  $('songFiles').onchange=e=>{const files=[...e.target.files];e.target.value='';add(files)};
  list();accessChanged();
 };
 document.addEventListener('play',e=>{if(e.target instanceof HTMLVideoElement&&playing)pause()},true);
 $('iosSample')?.addEventListener('click',pause);
 window.addEventListener('pagehide',()=>{pause();if(remoteState||libraryTask)forgetRemote()});
 window.addEventListener('pageshow',e=>{if(e.persisted)accessChanged()});
 window.addEventListener('online',()=>{if(remoteState==='error')accessChanged()});
 function attach(box){
  if(!loaded||!track())return;
  const b=document.createElement('button');
  b.id='musicShortcut';b.className='textbtn';
  b.onclick=()=>playing?pause():play();
  box.append(b);draw();
 }
 return {pause,reset,attach,accessChanged};
}
