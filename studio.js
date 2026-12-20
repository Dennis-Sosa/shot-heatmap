'use strict';
// One editor for locally recorded clips. Only the confirmed score uses the training store.
function localReviewer(plan){
 const shell=document.createElement('dialog');
 shell.id='filmEditor';shell.setAttribute('aria-label','本机逐球复核');
 document.body.append(shell);
 let generation=0,url='',dirty=false;
 function dispose(){
  ++generation;dirty=false;
  const player=$('filmPlayer');
  if(player){player.pause();player.removeAttribute('src');player.load()}
  if(url)URL.revokeObjectURL(url);
  url='';shell.close();shell.replaceChildren();
  document.documentElement.classList.remove('filmOpen');
 }
 window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
 window.addEventListener('pagehide',()=>{if(shell.open)$('filmPlayer').pause()});
 const available=m=>!m.deletedAt&&m.state!=='sent'&&canView(m.owner)&&!store.demo;
 function edit(row){
  const mark=filmMark(row);
  if(!mark)return false;
  const clip=rec.meta.find(m=>m.sessionId===row.sessionId&&m.owner===store.key&&m.segmentIndex===mark.part&&available(m));
  if(!clip)return false;
  openClip(clip,row.id);return true;
 }
 async function openClip(m,rowId){
  if(recBusy())return notify('请先停止拍摄或关闭预览。');
  if(!m||!available(m)||shell.open)return;
  const token=++generation,key=store.key;
  let blob;
  try{blob=await getClip(m.id)}catch{}
  if(token!==generation||store.key!==key||!available(m)||recBusy())return;
  if(!blob||!rec.meta.some(x=>x.id===m.id&&available(x)))return notify('请刷新录像库后重试。');
  const sid=m.sessionId,rows=store.rows(sid);
  const prior=rows.filter(r=>filmMark(r)?.part===m.segmentIndex);
  const baseline=JSON.stringify(prior);
  const marks=prior.map(r=>({id:r.id,ms:filmMark(r).ms,zoneId:r.zoneId,made:r.made}));
  const blocked=!store.ready||m.owner!==key?'切回录制时的资料库后可记分。':
   !store.sessions().some(s=>s.id===sid)?'原训练已移除，只能回看。':
   rows.some(r=>!filmMark(r))&&!prior.length?'本场已有记分，请在训练明细中改判，以免重复。':
   m.analyze&&!prior.length?'本段已提交 AI 判球，请在 AI 复盘中改判。':'';
  const stamp=ms=>duration(Math.floor(ms/1000)*1000)+'.'+String(Math.floor(ms%1000/100));
  const end=Math.ceil(m.durationMs);
  let selected=null,stopAt=null,overrideAt=null;
  shell.innerHTML='<div class="between"><h2>第 '+m.segmentIndex+' 段 · 本机回看</h2><button class="textbtn" id="filmClose">关闭</button></div>'+
   '<video id="filmPlayer" playsinline muted controls preload="auto"></video>'+
   '<div class="between shuttle"><button class="btn" id="rewind">−1 秒</button><b id="filmTime"></b><button class="btn" id="speed">1×</button><button class="btn" id="forward">+1 秒</button></div>'+
   '<div id="filmFeedback" role="status"></div><div id="filmConfirm" hidden><p></p><div class="flowLinks"><button class="btn" id="filmCancel">继续复核</button><button class="btn primary" id="filmOK"></button></div></div>'+
   '<div id="filmBody"><div id="markTools"><div class="between"><b id="pointLabel"></b><select id="markZone" aria-label="此球区域"></select></div>'+
   '<div class="flowLinks"><button class="btn" id="markHit"></button><button class="btn" id="markMiss"></button></div></div>'+
   '<div id="pointTools" class="between" hidden><button class="textbtn" id="playMark">慢放本球</button><button class="textbtn danger" id="removeMark">移除本球</button><button class="textbtn orange" id="addMark">继续标记</button></div>'+
   '<div class="between"><strong id="markScore"></strong><button class="btn primary" id="filmSave">保存复核</button></div>'+
   '<div id="points"></div><div id="filmZones" class="note"></div></div>';
  const v=$('filmPlayer'),zone=$('markZone'),msg=$('filmFeedback'),confirm=$('filmConfirm');
  for(const z of CONFIG.zones)zone.add(new Option(z.name,z.id));
  const now=()=>Math.min(end,Math.round(v.currentTime*1000));
  function zoneAt(ms){
   let id=m.zones[0].zoneId;
   for(const z of m.zones)if(z.offsetSec*1000<=ms)id=z.zoneId;
   return id;
  }
  function track(){
   $('filmTime').textContent=stamp(now());
   if(overrideAt!==null&&Math.abs(overrideAt-now())>80)overrideAt=null;
   if(!selected&&overrideAt===null)zone.value=zoneAt(now());
   if(stopAt!=null&&now()>=stopAt){stopAt=null;v.pause()}
  }
  function paint(){
   marks.sort((a,b)=>a.ms-b.ms);
   $('pointTools').hidden=!selected;
   $('pointLabel').textContent=selected?'改判第 '+(marks.indexOf(selected)+1)+' 球':'标记当前位置';
   zone.value=selected?.zoneId||zoneAt(now());
   for(const [id,k,name] of [['markHit',1,'命中'],['markMiss',0,'未中']]){
    $(id).textContent=(selected?'':'＋ ')+name;
    mark($(id),selected?.made===k);
    $(id).disabled=v.readyState<1;
   }
   const list=marks.map(p=>({...p,attempted:1}));
   const t=store.totals(list);
   $('markScore').textContent=t.attempted+' 投 '+t.made+' 中 · '+pct(t.rate);
   $('points').innerHTML=marks.map((p,i)=>'<button data-mark="'+i+'" aria-pressed="'+(p===selected)+'"><span>'+(i+1)+'　'+stamp(p.ms)+'</span>'+zoneName(p.zoneId)+'<b class="'+(p.made?'good':'muted')+'">'+(p.made?'命中':'未中')+'</b></button>').join('');
   $('filmZones').textContent=store.zones(list).filter(z=>z.count).map(z=>z.label+' '+z.made+'/'+z.attempted).join('　');
   $('filmSave').disabled=!dirty;
   if(blocked){
    $('markTools').hidden=true;$('filmSave').hidden=true;
    msg.textContent=blocked;
    if(m.owner===key&&((m.analyze&&canUpload())||rows.length)){
     $('filmSave').hidden=false;$('filmSave').disabled=false;
     $('filmSave').textContent=m.analyze&&canUpload()?'AI 复盘':'训练明细';
    }
   }
  }
  function add(made){
   if(blocked)return;
   v.pause();stopAt=null;
   if(selected)selected.made=made;
   else{
    const ms=now();
    if(marks.some(p=>Math.abs(ms-p.ms)<250)){
     msg.textContent='这里已经标过一球。点下方记录即可改判。';return;
    }
    marks.push({ms,made,zoneId:zone.value});
   }
   msg.textContent='';dirty=true;overrideAt=null;paint();
   if(!selected&&!v.ended)v.play().catch(()=>{});
  }
  function select(p,autoplay){
   selected=p;v.pause();stopAt=null;overrideAt=null;
   if(p){
    stopAt=Math.min(end,p.ms+1000);
    v.currentTime=Math.max(0,p.ms/1000-1.6);
    v.playbackRate=.5;
    if(autoplay)v.play().catch(()=>{});
   }else v.playbackRate=1;
   msg.textContent='';paint();track();
  }
  function question(text,label,accept){
   v.pause();confirm.hidden=false;$('filmBody').hidden=true;
   confirm.querySelector('p').textContent=text;$('filmOK').textContent=label;
   $('filmOK').onclick=()=>{cancel();accept()};
  }
  function cancel(){confirm.hidden=true;$('filmBody').hidden=false}
  function close(){
   if(!confirm.hidden)return cancel();
   if(!dirty)return dispose();
   question('放弃本段未保存的标记和改判？','放弃修改',dispose);
  }
  shell.oncancel=e=>{e.preventDefault();close()};
  $('filmCancel').onclick=cancel;$('filmClose').onclick=close;
  $('points').onclick=e=>{
   const b=e.target.closest('button');if(b)select(marks[+b.dataset.mark],true);
  };
  zone.onchange=()=>{v.pause();overrideAt=now();if(selected&&!blocked){selected.zoneId=zone.value;dirty=true;paint()}};
  $('markHit').onclick=()=>add(1);$('markMiss').onclick=()=>add(0);
  $('playMark').onclick=()=>select(selected,true);
  $('addMark').onclick=()=>{select(null,false);v.play().catch(()=>{})};
  $('removeMark').onclick=()=>{if(selected&&!blocked){marks.splice(marks.indexOf(selected),1);dirty=true;select(null,false)}};
  $('speed').onclick=()=>{v.playbackRate=v.playbackRate===1 ? .5 : 1};
  v.onratechange=()=>{if(token===generation)$('speed').textContent=v.playbackRate+'×'};
  for(const [id,step] of [['rewind',-1],['forward',1]])$(id).onclick=()=>{
   v.pause();stopAt=null;v.currentTime=Math.max(0,Math.min(end/1000,v.currentTime+step));
  };
  $('filmSave').onclick=()=>{
   if(blocked){dispose();if(m.analyze&&canUpload())return videoReview.open(sid);ui.session=sid;return go('history')}
   const destination=key===CONFIG.key?'只保存在本机。':'记分将按原账号设置同步。';
   question('更新原训练第 '+m.segmentIndex+' 段为 '+marks.length+' 球，移除的标记会从统计中删除。'+destination+' 不上传视频。','确认保存',()=>{
    try{
     if(!rec.meta.some(x=>x.id===m.id&&available(x)))throw Error('原片已移除，请刷新。');
     store.saveFilm(m,baseline,marks,plan.tags(sid));
     dispose();ui.session=sid;go('history');notify('已更新本场热区和统计');
    }catch(e){msg.textContent=e.message}
   });
  };
  v.ontimeupdate=()=>{if(token===generation)track()};
  v.onloadedmetadata=()=>{
   if(token!==generation)return;
   const requested=rowId&&marks.find(p=>p.id===rowId);
   if(requested)select(requested,true);else{paint();track()}
  };
  v.onerror=()=>{if(token===generation)msg.textContent='当前设备无法播放此片段，请在录像库下载原片。'};
  v.src=url=URL.createObjectURL(blob);
  shell.showModal();shell.scrollTop=0;document.documentElement.classList.add('filmOpen');
  paint();track();
 }
 return {openClip,edit,dispose};
}

// Preserve the total exactly, including plans shorter than the number of zones.
function practiceTargets(player,size){
 const zones=CONFIG.zones.map(z=>{
  const [made,attempted]=player.z[z.id];
  return {...z,made,attempted,count:attempted,rate:attempted?made*100/attempted:null};
 });
 const total=zones.reduce((n,z)=>n+z.attempted,0);
 for(const z of zones){
  z.target=Math.floor(size*z.attempted/total);
  z.remainder=size*z.attempted%total;
 }
 const left=size-zones.reduce((n,z)=>n+z.target,0);
 for(const z of [...zones].sort((a,b)=>b.remainder-a.remainder).slice(0,left))z.target++;
 return zones.sort((a,b)=>b.attempted-a.attempted);
}

function startPractice(){
 const {players,season,through}=campData;
 const sizes=[10,20,50];
 let player=players.find(p=>p.id==='3975')||players[0],size=20,focus='',source='all',back='train';
 const root=document.createElement('section');
 root.id='camp';root.hidden=true;root.className='stack';
 $('train').after(root);
 root.innerHTML='<div class="pagetop"><button class="textbtn" id="campBack">'+icon('back')+'返回</button><h1>球星训练</h1><select id="roster" aria-label="选择球星"></select></div>'+
  '<div class="grid"><div class="stack"><article id="jersey"></article>'+
  '<article class="card workout"><div class="between"><h2>同款出手分布</h2><div class="segmented" id="targets"></div></div>'+
  '<div id="drills"></div><button class="btn full primary" id="launchPlan"></button></article></div>'+
  '<article class="card mapCard"><div class="title"><h2>热区对比</h2><span class="small muted" id="compareBasis"></span></div>'+
  '<div class="court" id="playerCourt" role="group" aria-label="球星投篮热区"></div><div class="legend">'+legend()+'</div><div id="versus"></div>'+
  '<details><summary>数据来源与分区</summary><p class="note">射手训练营 · '+season+' 赛季快照，截至 '+through+'。按 ESPN 可定位的运动战出手分配球数，不含罚球。罚球线区域指中投。分区样本量不同，命中率仅供训练参考。</p></details></article></div>';
 for(const p of players)$('roster').add(new Option(p.short+' · '+p.team,p.id));
 $('targets').innerHTML=sizes.map(n=>'<button data-size="'+n+'">'+n+' 球</button>').join('');
 function shirt(p){
  return '<svg viewBox="0 0 180 192" aria-hidden="true"><defs><linearGradient id="thread" x2="1" y2=".5"><stop stop-color="#18253f"/><stop offset=".25" stop-color="#335bad"/><stop offset=".55" stop-color="#234284"/><stop offset=".88" stop-color="#162e5c"/><stop offset="1" stop-color="#3559ac"/></linearGradient><pattern id="mesh" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".67" fill="#06162c" opacity=".6"/></pattern><path id="kit" d="M56 8L30 18Q35 68 13 73L19 178Q91 187 161 178L167 73Q145 68 150 18L124 8Q90 38 56 8Z"/></defs>'+
   '<use href="#kit" fill="url(#thread)" stroke="#0e1c31" stroke-width="3"/><use href="#kit" fill="url(#mesh)"/>'+
   '<path d="M29 19Q36 62 14 73M151 19Q144 62 166 73M56 9Q90 39 124 9" stroke="#ffc652" fill="none" stroke-width="6"/>'+
   '<path d="M35 18Q42 68 14 79M145 18Q138 68 166 79M51 11Q90 49 129 11M20 170Q90 178 160 170" stroke="#fff" fill="none" stroke-width="2"/>'+
   '<path fill="#0a162d" opacity=".42" d="M13 78l12 98h8l-7-91 16 50L30 80ZM167 78l-12 98h-8l7-91-17 50 13-55Z"/>'+
   '<g font-family="Arial,sans-serif" font-weight="900" text-anchor="middle"><text x="90" y="60" font-size="14" fill="#fff" letter-spacing="1" textLength="'+Math.min(96,p.back.length*11)+'" lengthAdjust="spacingAndGlyphs">'+p.back+'</text><text x="90" y="139" font-size="80" fill="#ffce58" stroke="#fff" stroke-width="1.5">'+p.no+'</text></g></svg>';
 }
 function card(){
  const zones=practiceTargets(player,size);
  const t=store.totals(zones),hot=zones.find(z=>z.id===focus)||zones[0];
  focus=hot.id;
  $('roster').value=player.id;
  $('jersey').innerHTML='<div><small>'+season+'　/　'+player.team+'</small><h2>'+player.cn+'</h2><b>'+pct(t.rate)+'</b><span>运动战命中率</span><p>'+t.attempted+' 投　'+t.made+' 中</p></div>'+shirt(player);
  for(const b of $('targets').children)mark(b,+b.dataset.size===size);
  $('drills').innerHTML=zones.filter(z=>z.target).map(z=>'<button data-drill="'+z.id+'" aria-pressed="'+(z.id===focus)+'">'+z.label+'<i><em style="width:'+z.target/zones[0].target*100+'%"></em></i><b>'+z.target+' 球</b></button>').join('');
  const active=get(store.current()?.id);
  $('launchPlan').textContent=(active?.p.id===player.id&&active.n===size?'继续':'开始')+'同练 · '+size+' 球';
  drawCourt('playerCourt',zones,focus);
  const mine=store.zones(store.rows(source)).find(z=>z.id===focus);
  $('compareBasis').textContent=source==='all'?'我的累计':'所选训练';
  $('versus').innerHTML='<div class="between"><h2>'+zoneName(focus)+'</h2><button class="textbtn orange" data-practice="'+focus+'">单练这个区'+icon('next')+'</button></div>'+
   [[player.short,hot],['我',mine]].map(([name,z])=>'<div class="between"><span>'+name+'</span><span class="muted">'+z.made+' / '+z.attempted+'</span><b>'+pct(z.rate)+'</b></div>').join('');
 }
 function open(zone='',sid='all'){
  if(recBusy())return notify('请先结束拍摄或关闭预览。');
  back=ui.page==='camp'?back:ui.page;
  source=sid;
  const active=get(sid==='all'?store.current()?.id:sid);
  if(active){player=active.p;size=active.n}
  focus=zone;go('camp');
 }
 $('campBack').onclick=()=>go(back);
 $('roster').onchange=e=>{player=players.find(p=>p.id===e.target.value);focus='';card()};
 root.onclick=e=>{
  const d=e.target.closest('[data-zone],[data-size],[data-drill]')?.dataset;
  if(!d)return;
  if(d.size)size=+d.size;else focus=d.zone||d.drill;
  card();
  if(d.drill&&matchMedia('(max-width:800px)').matches)$('playerCourt').scrollIntoView({block:'center'});
 };
 // Account-local pointer allows an unscored plan to resume. Ordinary shot tags travel with sync.
 const pointer=sid=>store.key+'.practice.'+sid;
 function get(sid){
  if(!sid||store.demo)return null;
  const t=store.rows(sid).find(r=>r.tags?.some(a=>a.startsWith('同练 · ')))?.tags;
  let p=players.find(x=>t?.includes('同练 · '+x.short)),n=sizes.find(x=>t?.includes('目标 '+x+' 球'));
  if(!p||!n)try{
   const ref=JSON.parse(localStorage.getItem(pointer(sid)));
   p=players.find(x=>x.id===ref?.id);n=ref?.n;
  }catch{}
  return p&&sizes.includes(n)?{p,n}:null;
 }
 function tags(sid){
  const a=get(sid);
  return a?['同练 · '+a.p.short,'目标 '+a.n+' 球']:[];
 }
 function tag(values){
  const add=tags(store.current()?.id);
  if(!add.length)return values;
  const all=[...new Set([...add,...tagList(values)])];
  if(all.join('、').length>CONFIG.maxTagLength)throw Error('请缩短本组标签，为同练信息留出空间。');
  return {...values,tags:all};
 }
 function progress(sid){
  const a=get(sid);if(!a)return null;
  const mine=store.zones(store.rows(sid));
  const drills=practiceTargets(a.p,a.n).filter(z=>z.target);
  let count=0;
  for(const z of drills){
   const done=Math.min(z.target,mine.find(x=>x.id===z.id).attempted);
   z.left=z.target-done;count+=done;
  }
  return {...a,drills,count,next:drills.find(z=>z.left)};
 }
 function take(z){
  if(!z)return;
  videoZone(z.id);
  ui.record={...fresh(),zoneId:z.id,attempted:z.left,custom:!CONFIG.attempts.includes(z.left)};
  ui.scope='current';
 }
 $('launchPlan').onclick=()=>attempt(()=>{
  if(!store.ready)return notify('请先回到个人资料库，并允许本机保存。');
  const s=store.current(),a=get(s?.id);
  if(a?.p.id===player.id&&a.n===size){
   take(progress(s.id).next);return go('train');
  }
  if(s){
   notify('请先结束当前训练，再开始新的同练。');
   return go('train');
  }
  const sid=store.timer('start');
  try{localStorage.setItem(pointer(sid),JSON.stringify({id:player.id,n:size}))}
  catch{store.timer('finish');throw Error('计划保存失败，请检查设备空间。')}
  take(progress(sid).next);go('train');
 });
 function guide(){
  const a=progress(store.current()?.id);
  const box=$('planBar');box.hidden=!a;
  if(!a)return;
  const z=a.next;
  box.innerHTML='<button id="planInfo">'+a.p.short+'同练　'+a.count+' / '+a.n+'<i><em style="width:'+100*a.count/a.n+'%"></em></i></button>'+
   '<button id="nextSpot">'+(z?zoneName(z.id)+' · 还差 '+z.left+' 球':'完成 · 查看成绩')+icon('next')+'</button>';
  $('planInfo').onclick=()=>open(z?.id);
  $('nextSpot').onclick=()=>{
   if(!z)return $('sessionBtns').querySelector('[data-time=finish]').click();
   take(z);renderTrain();
   if(!recBusy()&&matchMedia('(max-width:800px)').matches)showQuickEntry();
  };
 }
 return {tag,tags,open,progress,guide,paint(){
  root.hidden=ui.page!=='camp';
  if(!root.hidden){card();mark($('navigation').querySelector('[data-go=train]'),true)}
  if(ui.page==='train')guide();
 },reset(){player=players[0];size=20;source='all';focus='';back='train'}};
}

function startStudio(){
 const practice=startPractice(),film=localReviewer(practice);
 const shirt='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3Q12 8 16 3l3 1v4l2 3-1 10H4L3 11l2-3V4ZM9 11h6l-3 6"/></svg>';
 const record='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/></svg>';
 document.querySelector('#train .banner').insertAdjacentHTML('afterend',
  '<div id="mainActions"><button id="toFilm">'+record+'录像训练</button><button id="toCamp">'+shirt+'球星训练</button></div><div id="planBar" hidden></div>');
 if($('iosQuick'))$('mainActions').prepend($('iosQuick'));
 else{
  $('mainActions').insertAdjacentHTML('afterbegin','<button id="webQuick">'+icon('bolt')+'逐球记分</button>');
  $('webQuick').onclick=()=>{
   if(recBusy()||store.current()&&!store.current().runningSince)return notify('请先停止拍摄或继续训练。');
   const sid=store.current()?.id,key=store.key,demo=store.demo,shots=[],zoneId=ui.record.zoneId;
   dialog('逐球记分 · '+zoneName(zoneId),'<div id="tally"><strong id="tallyScore"></strong><div class="flowLinks"><button class="btn" id="tallyHit">命中</button><button class="btn" id="tallyMiss">未中</button></div><div class="between"><button class="textbtn" id="tallyUndo">撤销上一球</button><button class="btn primary" id="tallySave">保存本组</button></div></div>');
   const made=()=>shots.reduce((a,b)=>a+b,0);
   const update=()=>{
    $('tallyScore').textContent=made()+' / '+shots.length;
    $('tallySave').disabled=$('tallyUndo').disabled=!shots.length;
    $('tallyHit').disabled=$('tallyMiss').disabled=shots.length>=CONFIG.maxAttempts;
   };
   $('tallyHit').onclick=()=>{shots.push(1);update()};$('tallyMiss').onclick=()=>{shots.push(0);update()};
   $('tallyUndo').onclick=()=>{shots.pop();update()};
   $('tallySave').onclick=()=>attempt(()=>{
    if(key!==store.key||sid!==store.current()?.id||demo!==store.demo||recBusy())throw Error('训练已变化，请重新核对。');
    store.save(practice.tag({made:made(),attempted:shots.length,zoneId,rpe:null,tags:['逐球记分']}));
    closeDialog();render();notify('已记入本场训练');
   });
   update();
  };
 }
 $('toFilm').onclick=()=>{go('video');tab('capture')};
 $('toCamp').onclick=()=>practice.open();
 $('anZone').insertAdjacentHTML('afterend','<div class="flowLinks" id="analysisActions"></div>');
 $('analysisEmpty').insertAdjacentHTML('afterend','<div class="flowLinks" id="emptyActions"></div>');
 $('filmTabs').hidden=false;
 const panels={capture:$('capturePanel'),library:$('libraryPanel'),review:$('aiPanel')};
 let showing='capture';
 const sample=$('iosSample');
 if(sample){sample.className='textbtn';sample.textContent='离线样片';$('video').querySelector('.pagetop').append(sample)}
 $('videoTip').querySelector('span').outerHTML='<svg class="aim" viewBox="0 0 196 80" fill="none" aria-hidden="true"><defs><radialGradient id="shotBall" cx=".3" cy=".2" r=".8"><stop stop-color="#ffbf78"/><stop offset="1" stop-color="#f44f11"/></radialGradient></defs>'+
  '<g stroke="#8fd8d3" stroke-linejoin="round"><path fill="#112c3b" d="M102 8h77v44h-77z"/><path d="M125 24h31v21h-31z"/><path stroke-width="3" d="M97 52h87"/><path d="M121 45l7 30q13-4 25 0l7-30M124 57l10-9 14 16 10-12M124 52l13 12 11-16 10 10M127 71l14-12 12 12" /></g>'+
  '<path d="M14 67Q78-38 139 39" stroke="#8febd1" stroke-width="1.8" stroke-dasharray="4 6" stroke-linecap="round"/><path d="M118 45h44" stroke="#ff8442" stroke-width="4" stroke-linecap="round"/>'+
  '<g transform="translate(70 19) rotate(-28)" stroke="#381d1c" stroke-width="1.6"><circle r="15" fill="url(#shotBall)"/><path d="M-15 0H15M0-15V15M-10-11Q1 0-10 11M10-11Q-1 0 10 11"/></g></svg>';
 $('libraryPanel').after(Object.assign(document.createElement('div'),{id:'libraryActions',className:'flowLinks'}));
 $('libraryActions').innerHTML='<button class="btn" id="newFilm">'+record+'拍摄新片</button><button class="btn" id="manageVideo">上传设置</button>';
 $('newFilm').onclick=()=>tab('capture');
 $('manageVideo').onclick=()=>{tab('capture');$('uploadSetup').open=true;$('uploadSetup').scrollIntoView({block:'start'})};
 function tab(id){
  if(id!=='capture'&&(rec.active||rec.starting||rec.opening||rec.resume||rec.finalizing)){
   notify('请先停止录像，等待本段保存。');return false;
  }
  if(id!=='capture'&&rec.stream)stopCamera();
  if(showing==='review'&&id!=='review')videoReview.leave();
  showing=id;
  for(const [name,el] of Object.entries(panels))el.hidden=name!==id;
  $('libraryActions').hidden=id!=='library';
  for(const b of $('filmTabs').children)mark(b,b.dataset.tab===id);
  if(id==='library')renderClips();

  return true;
 }
 $('filmTabs').onclick=e=>{
  const b=e.target.closest('button');if(b&&tab(b.dataset.tab)&&showing==='review')videoReview.refresh($('aiSessions').value,true);
 };
 tab('capture');
 const local=()=>rec.meta.filter(m=>!m.deletedAt&&m.state!=='sent');
 const videos=sid=>sessionVideos(sid).filter(m=>m.owner===store.key&&!store.demo);
 const latest=()=>local().find(m=>m.owner===store.key);
 $('latestFilm').onclick=()=>film.openClip(latest());
 function status(){
  const items=local(),m=latest();
  $('localCount').textContent=items.length||'';
  $('latestFilm').hidden=!m||!!recBusy();
  if(m)$('latestFilm').textContent='回看最近一段 · '+duration(m.durationMs)+'　›';
  $('policyName').textContent=rec.auto?'录完自动上传 · 核验后移除本机原片':'先存本机 · 手动上传';
  $('uploadAll').hidden=!canUpload()||!rec.meta.some(waitingClip);
  $('queueStatus').hidden=!rec.pending&&!rec.meta.some(waitingClip);
  $('consentTerms').hidden=$('aiEnabled').disabled&&!$('aiEnabled').checked;
  $('filmTabs').classList.toggle('recording',rec.active);
  if(ui.page==='history'&&ui.session)historyLinks();
  if(ui.page==='analysis'&&$('analysisContent').hidden)emptyLinks();
 }
 function videoLink(sid){
  const clips=videos(sid);
  if(!clips.length)return '';
  return '<button class="btn" data-films="'+sid+'">'+icon('film')+'本场录像 · '+clips.length+'</button>';
 }
 function filmSummary(sid){
  const list=store.rows(sid).sort((a,b)=>a.elapsedMs-b.elapsedMs);
  if(typeof trainingReport!=='function'||!list.length||!list.every(r=>filmMark(r)||r.tags?.includes('AI 判球')))return;
  const report=trainingReport({shots:list},store);
  const {best,misses,weak,split,threes}=report;
  const item=weak||(misses?.made<misses?.attempted?misses:null);
  const box=document.createElement('article');
  box.className='card';box.id='filmSummary';
  const link=item?'<button class="textbtn orange" data-practice="'+item.id+'">复练'+item.name+icon('next')+'</button>':'';
  box.innerHTML='<div class="between"><h2>逐球表现</h2>'+link+'</div><div id="shotRun"></div>';
  list.forEach((r,i)=>{
   const b=document.createElement('button');
   b.dataset.edit=r.id;b.className=r.made?'in':'out';b.textContent=i+1;
   b.setAttribute('aria-label','第 '+(i+1)+' 球，'+zoneName(r.zoneId)+(r.made?'，命中':'，未中')+'，查看记录');
   box.lastElementChild.append(b);
  });
  const lines=['最长连续未中 '+report.drought+' 球'];
  if(threes.attempted)lines.push('三分 '+threes.made+'/'+threes.attempted);
  if(split)lines.push('前后段 '+split.map(x=>pct(x.rate)).join(' → '));
  box.insertAdjacentHTML('beforeend','<div class="small muted">'+lines.join('　')+'</div>');
  $('history').querySelector('.detailCard').before(box);
  const stat=$('history').querySelector('.summary>div:last-child');
  if(stat)stat.innerHTML='<b>'+best+'</b><span>最长连中</span>';
 }
 function historyLinks(){
  const sid=ui.session,summary=$('history').querySelector('.summary');
  if(!sid||!summary)return;
  let box=$('sessionRelated');
  if(!box){box=document.createElement('div');box.id='sessionRelated';box.className='flowLinks';summary.after(box)}
  const a=practice.progress(sid);
  const active=store.current()?.id===sid;
  const finish=active&&videos(sid).length?'<button class="btn" id="finishFilm">结束训练</button>':'';
  const markup=videoLink(sid)+finish+(a?'<button class="btn" data-camp="'+sid+'">'+shirt+a.p.short+'同练 '+a.count+'/'+a.n+'</button>':'');
  if(box.dataset.markup!==markup){box.innerHTML=markup;box.dataset.markup=markup}
  box.hidden=!markup;
  if($('finishFilm'))$('finishFilm').onclick=()=>{
   renderTrain();$('sessionBtns').querySelector('[data-time=finish]')?.click();
  };
 }
 function analysis(id){
  const sid=ui.period;
  $('analysisActions').innerHTML=(id?'<button class="btn" data-practice="'+id+'">'+icon('target')+'复练该区</button>':'')+
   '<button class="btn" data-camp="'+sid+'" data-focus="'+(id||'')+'">'+shirt+'对比球星</button>'+videoLink(sid);
 }
 function aiLinks(sid,zone){
  const link=store.sessions().some(s=>s.id===sid)&&store.rows(sid).some(r=>r.tags?.includes('AI 判球'));
  $('aiLinks').innerHTML=(link?'<button class="btn" data-session="'+sid+'">本场明细</button>':'')+
   (zone?'<button class="btn" data-practice="'+zone+'">复练'+zoneName(zone)+'</button>':'');
 }
 document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  const d=b.dataset;
  if(d.films){
   if(!tab('library'))return;
   rec.library=d.films;go('video');renderClips();
  }
  if(d.camp)practice.open(d.focus||'',d.camp);
  if(d.practice){
   videoZone(d.practice);ui.scope='current';go('train');
   notify('已选 '+zoneName(d.practice));
  }
 });
 function emptyLinks(){
  $('emptyActions').hidden=$('analysisEmpty').hidden;
  if(!$('emptyActions').hidden)$('emptyActions').innerHTML=videoLink(ui.period)+'<button class="btn" data-camp="all">'+shirt+'球星训练</button>';
 }
 function paint(){
  practice.paint();
  if(ui.page==='history'){
   historyLinks();
   if(ui.session&&!$('filmSummary'))filmSummary(ui.session);
   if(ui.session)return;
   const kinds=new Map();
   for(const row of store.rows()){
    const p=campData.players.find(x=>row.tags?.includes('同练 · '+x.short));
    if(p)kinds.set(row.sessionId,p.short+'同练');
    else if(!kinds.has(row.sessionId)){
     if(row.tags?.includes('AI 判球'))kinds.set(row.sessionId,'AI 复盘');
     else if(filmMark(row))kinds.set(row.sessionId,'录像');
    }
   }
   for(const b of $('history').querySelectorAll('.historyRow')){
    const sid=b.dataset.session;
    const kind=kinds.get(sid)||(videos(sid).length?'录像':'');
    if(kind)b.querySelector('strong').insertAdjacentHTML('afterend',' <span class="tag">'+kind+'</span>');
   }
  }
  if(ui.page==='analysis')emptyLinks();
 }
 function depart(page){
  if(ui.page==='video'&&page!=='video'&&rec.stream&&!rec.active&&!rec.starting&&!rec.resume)stopCamera();
  if(page==='video'&&recBusy())tab('capture');
  if(ui.page!==page)$('toast').hidden=true;
 }
 function reset(){
  film.dispose();practice.reset();$('aiLinks').replaceChildren();tab('capture');
 }
 // Keep the consent and disabled state visible even if capacity arrives after the camera.
 new MutationObserver(status).observe($('aiEnabled'),{attributes:true,attributeFilter:['disabled']});
 return {paint,depart,reset,status,tab,analysis,emptyLinks,aiLinks,tag:practice.tag,tags:practice.tags,edit:film.edit,openClip:film.openClip};
}
