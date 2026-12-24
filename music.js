'use strict';
// Private library. Only a user-initiated play loads audio. No remote URLs,
// account sync, or audio in the training backup and service worker.
function startTrainingMusic(){
 const audio=new Audio(),open=$('musicOpen');
 const note='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 18V6l12-3v12M8 10l12-3"/><ellipse cx="5" cy="18" rx="3" ry="2.5"/><ellipse cx="17" cy="15" rx="3" ry="2.5"/></svg>';
 const native=Array.isArray(window.iosPlaylist)&&typeof nativeSend==='function';
 let tracks=[],index=0,playing=false,repeat=false,volume=.55,url='',loaded=null,issue='',owner='',generation=0;
 const title=name=>name.replace(/\.[^.]+$/,'').replace(/^(?:\d+-)?\d+\s+/,'');
 const track=()=>tracks[index];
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
  $('musicStatus').textContent=issue||(playing?'播放中':track()?'已暂停 · '+tracks.length+' 首':'从本机添加歌曲');
  $('musicDeck').classList.toggle('listening',playing);
  $('musicPlay').textContent=playing?'暂停':'播放';
  $('musicRepeat').textContent=repeat?'单曲循环':'列表循环';
  $('musicRepeat').setAttribute('aria-pressed',String(repeat));
  $('musicVolume').value=Math.round(volume*100);
  for(const k of ['musicPlay','musicPrev','musicNext'])$(k).disabled=!track();
  for(const b of $('musicTracks').querySelectorAll('[data-song]'))mark(b,Number(b.dataset.song)===index);
 }
 function pause(){
  generation++;audio.pause();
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
  }catch{if(token===generation)failed()}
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
   b.onclick=()=>i===index&&playing?pause():play(i);row.append(b);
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
  unload();owner=store.key;index=0;issue='';repeat=false;volume=.55;
  const key=owner;
  tracks=[...bundled];restore();list();
  try{
   const files=await library('getAll',null,key);
   if(key!==owner)return;
   for(const x of files)if(!tracks.some(y=>y.id===x.id))tracks.push(x);
   if(!loaded)restore();list();draw();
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
    <div class="between"><h3>本机歌单</h3><button class="textbtn orange" id="addSongs">添加歌曲</button></div>
    <input hidden id="songFiles" type="file" multiple accept="audio/*,.m4a"><div id="musicTracks"></div>
    <p class="note">轻点歌曲开始播放，收起面板后可继续训练。音频保存在本机，不随训练同步。手机音量也可用机身按键调节。</p>`);
  $('musicPlay').onclick=()=>playing?pause():play();
  $('musicPrev').onclick=()=>step(-1);$('musicNext').onclick=()=>step(1);
  $('musicRepeat').onclick=()=>{repeat=!repeat;remember();draw()};
  $('musicVolume').oninput=e=>{
   volume=Number(e.target.value)/100;audio.volume=volume;remember();
   if(native)nativeSend('bgm',{action:'volume',volume});
  };
  $('addSongs').onclick=()=>$('songFiles').click();
  $('songFiles').onchange=e=>{const files=[...e.target.files];e.target.value='';add(files)};
  list();
 };
 document.addEventListener('play',e=>{if(e.target instanceof HTMLVideoElement&&playing)pause()},true);
 $('iosSample')?.addEventListener('click',pause);
 window.addEventListener('pagehide',pause);
 function attach(box){
  if(!loaded||!track())return;
  const b=document.createElement('button');
  b.id='musicShortcut';b.className='textbtn';
  b.onclick=()=>playing?pause():play();
  box.append(b);draw();
 }
 return {pause,reset,attach};
}
