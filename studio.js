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

// Treat a daily data file as data only, never as a script or a source of URLs.
function isCampUpdate(d,current){
 try{
  const fields=v=>typeof v==='string'&&v.length>0&&v.length<=100&&!/[<>"&\x00-\x1f]/.test(v);
  const count=v=>Number.isSafeInteger(v)&&v>=0;
  const validDate=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x);
  if(d.schema!==1||d.season!==current.season||!count(d.serial)||d.serial<=current.serial||
   !validDate(d.through)||d.through<current.through||!validDate(d.rosterDate)||d.rosterDate<current.rosterDate||
   d.rosterDate<d.through||d.prior!==20||d.minGames!==5||!count(d.games)||d.games<current.games)return false;
  if(Object.keys(d.teams).length!==30||Object.keys(d.boards).length!==CONFIG.zones.length)return false;
  for(const [code,t] of Object.entries(d.teams)){
   if(!Object.hasOwn(current.teams,code)||t.cn!==current.teams[code].cn||t.code!==current.teams[code].code||
    ![t.main,t.alt].every(c=>typeof c==='string'&&/^#[a-f0-9]{6}$/.test(c))||t.main===t.alt)return false;
  }
  if(!Array.isArray(d.players)||!Array.isArray(d.profiles)||d.players.length<400||d.players.length+d.profiles.length>1000)return false;
  const byId=new Map(),tags=new Set();
  for(const p of d.players.concat(d.profiles)){
   if(![p.id,p.en,p.cn,p.tag,p.short,p.back,p.team,p.photo].every(fields)||!/^\d+$/.test(p.id)||byId.has(p.id)||
    !Object.hasOwn(d.teams,p.team)||typeof p.no!=='string'||!/^\d{0,2}$/.test(p.no)||!/^[0-9a-f]{12}$/.test(p.photo)||
    (p.nbaId!==undefined&&(!fields(p.nbaId)||!/^\d+$/.test(p.nbaId))))return false;
   let total=0;
   for(const z of CONFIG.zones){
    const pair=p.z[z.id];
    if(!Array.isArray(pair)||pair.length!==2||!pair.every(count)||pair[0]>pair[1])return false;
    total+=pair[1];
   }
   if((total>0)!==(byId.size<d.players.length)||total>10000)return false;
   if(total&&tags.has(p.tag))return false;
   byId.set(p.id,p);if(total)tags.add(p.tag);
  }
  if(current.players.some(p=>byId.get(p.id)?.tag!==p.tag))return false;
  for(const z of CONFIG.zones){
   const b=d.boards[z.id];
   if(b.min!==current.boards[z.id].min||!count(b.count)||b.count<20||!count(b.m)||!count(b.a)||!b.a||
    b.avg!==b.m/b.a||b.avg>1||!Array.isArray(b.leaders)||b.leaders.length!==20||
    new Set(b.leaders.map(r=>r.id)).size!==20)return false;
   for(const [i,r] of b.leaders.entries()){
    const [m,a]=byId.get(r.id).z[z.id];
    if(r.rank!==i+1||r.m!==m||r.a!==a||a<b.min||!count(r.gp)||r.gp<d.minGames||!Number.isFinite(r.adj)||
     Math.abs(r.adj-(m+d.prior*b.avg)/(a+d.prior))>1e-10||i&&r.adj>b.leaders[i-1].adj)return false;
   }
  }
  return ShotLeague.valid(d);
 }catch{return false}
}

const playersByTag=new Map(campData.players.map(p=>['同练 · '+p.tag,p]));
function playerForTags(tags){return playersByTag.get(tags?.find(t=>playersByTag.has(t)))}

function startPractice(motion){
 let live=campData,{players,profiles,teams,season,through}=live;
 let everyone=players.concat(profiles);
 let canTrain=new Set(players.map(p=>p.id));
 const sizes=[10,20,50];
 let roster=new Map(everyone.map(p=>[p.id,p]));
 let player=roster.get('3975')||players[0],size=20,focus='',source='all',back='train';
 const root=document.createElement('section');
 root.id='camp';root.hidden=true;root.className='stack';
 $('train').after(root);
 const searchIcon='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/></svg>';
 root.innerHTML=`<div class="pagetop"><button class="textbtn" id="campBack">${icon('back')}返回</button><h1>球星训练</h1>
  <button id="roster" aria-haspopup="dialog">${searchIcon}全部球员 <span id="campTotal">${everyone.length}</span></button></div>
  <div id="campNav"><div class="segmented" role="group" aria-label="球星训练视图"><button id="campPlan">同练</button><button id="campTop">综合榜</button><button id="campRanks">分区榜</button><button id="campFT">罚球榜</button></div><small id="campDates"></small></div>
  <article id="leagueBoard" class="card" hidden></article>
  <article id="zoneBoard" class="card" hidden>
   <div class="between"><h2>分区 TOP 20</h2><select id="rankZone" aria-label="选择排名热区"></select></div>
   <div id="rankBrief"></div>
   <details id="rankRules"><summary>入榜标准与校正率</summary><div id="rankRuleText"></div></details>
   <div class="rankCols rankHead"><span>排名</span><span>球员 · 球队</span><span>命中 / 出手</span><span>校正率</span></div>
   <div id="zoneRows"></div>
  </article>
  <div class="grid" id="campProfile"><div class="stack">
   <article class="starCard">
    <div id="jersey" tabindex="0" role="group" aria-label="推荐球星，左右滑动或按方向键切换" aria-live="polite" aria-atomic="true"></div>
    <div class="swipeGuide" aria-hidden="true"><span>左右滑动切换球星</span></div>
    <div class="starShelf"><button class="stepStar" id="prevStars" aria-label="向前浏览球星">${icon('back')}</button>
     <div id="starRail" role="group" aria-label="推荐球星"></div>
     <button class="stepStar" id="nextStars" aria-label="向后浏览球星">${icon('next')}</button>
    </div>
   </article>
   <div id="matchActions"></div>
   <article class="card" id="noWorkout" hidden><h2>暂无同练计划</h2><p class="note">截至 ${through}，没有这名球员可核验的运动战出手位置。请另选一名球员。</p><button class="btn full" id="chooseAnother">选择其他球员</button></article>
   <article class="card workout"><div class="between"><h2>同款出手分布</h2><div class="segmented" id="targets"></div></div>
   <p id="fewAttempts" class="note" hidden></p><button class="btn full primary" id="launchPlan"></button><div id="drills"></div></article></div>
   <article class="card mapCard"><div class="title"><h2>热区对比</h2><span class="small muted" id="compareBasis"></span></div>
   <div class="court" id="playerCourt" role="group" aria-label="球星投篮热区"></div><div class="legend">${legend()}</div><div id="versus"></div><button id="rankThisZone" class="textbtn"></button>
   <details><summary>数据来源与分区</summary><p class="note" id="campSource"></p>
   <p class="note">球员照片来自 ESPN 与 NBA，队徽来自 ESPN。照片可能随赛季更新，离线时显示球队配色与球衣号码。</p></details></article></div>`;
 $('targets').innerHTML=sizes.map(n=>'<button data-size="'+n+'">'+n+' 球</button>').join('');
 let ranked=false,area='top',kind='zones';
 const zoneTitle=id=>id==='ft'?'罚球线中投':zoneName(id);
 const rate=value=>(100*value).toFixed(1)+'%';
 const jerseyNo=p=>p.no?'#'+p.no:'号码待定';
 const affiliation=p=>(p.lastTeam?'末场 · ':'')+teams[p.team].cn;
 for(const z of CONFIG.zones)$('rankZone').add(new Option(zoneTitle(z.id),z.id));
 function dates(){
  const md=date=>date.slice(5).replace('-','/');
  $('campDates').textContent='比赛 '+md(through)+' · 名单 '+md(live.rosterDate);
  $('campDates').title='比赛统计截至 '+through+'，阵容核对于 '+live.rosterDate+'（美东）';
  $('campSource').textContent=season+' 赛季 · 比赛截至 '+through+'。球队、号码和配色核对于 '+live.rosterDate+'，无现役名单的球员标注末场球队。热区统计为赛季运动战，罚球线区域只含中投。';
  $('noWorkout').querySelector('p').textContent='截至 '+through+'，没有这名球员可核验的运动战出手位置。请另选一名球员。';
  $('campTotal').textContent=everyone.length;
 }
 function drawBoard(){
  const b=live.boards[area];
  $('rankZone').value=area;
  $('rankBrief').innerHTML=`<strong>${zoneTitle(area)}</strong> · 至少 ${live.minGames} 场在该区出手，累计 ≥ ${b.min} 投<br>联盟命中率 ${rate(b.avg)}　·　${b.count} 人达标　·　按校正率排名`;
  const thresholds=[...new Set(CONFIG.zones.map(z=>live.boards[z.id].min))].sort((a,b)=>b-a);
  $('rankRuleText').innerHTML=`<p>每个热区独立从全联盟选前 20。球员须至少有 ${live.minGames} 场在该区出手，并达到以下赛季累计出手数。</p>`+
   thresholds.map(n=>`<p><b>${n} 投</b>${CONFIG.zones.filter(z=>live.boards[z.id].min===n).map(z=>zoneTitle(z.id)).join('、')}</p>`).join('')+
   `<p>校正率 =（该区命中数 + ${live.prior} × 该区联盟命中率）÷（该区出手数 + ${live.prior}）。少量出手的球员受联盟平均水平影响更大。按未舍入的校正率排序，同率优先出手多者。</p><p>仅统计可定位的运动战。罚球线中投不含正式罚球。点球员可打开该区热图并同练。</p>`;
  $('zoneRows').innerHTML=b.leaders.map(r=>{
   const p=roster.get(r.id);
   return `<button data-star="${p.id}" class="rankCols rankPick" style="${palette(p)}" aria-label="${zoneTitle(area)}第 ${r.rank} 名，${p.cn}，${r.m} 中 ${r.a} 投，校正率 ${rate(r.adj)}">
     <b>${r.rank}</b><span class="rankName">${portrait(p)}<span>${p.cn}<small>${affiliation(p)} · ${r.gp} 场</small></span></span>
     <span>${r.m} / ${r.a}<small>实际 ${rate(r.m/r.a)}</small></span><strong>${rate(r.adj)}</strong></button>`;
  }).join('');
 }
 function view(ranks,next=kind){
  const changed=ranked!==ranks||kind!==next;
  ranked=ranks;kind=next;
  mark($('campPlan'),!ranked);mark($('campRanks'),ranked&&kind==='zones');
  mark($('campTop'),ranked&&kind==='top');mark($('campFT'),ranked&&kind==='free');
  $('zoneBoard').hidden=!ranked||kind!=='zones';$('campProfile').hidden=ranked;
  $('leagueBoard').hidden=!ranked||kind==='zones';
  if(!ranked)card();else if(kind==='zones')drawBoard();else league.board(kind);
  if(changed)motion.reveal(!ranked?$('campProfile'):kind==='zones'?$('zoneBoard'):$('leagueBoard'),ranked?1:-1);
 }
 $('rankZone').onchange=e=>{area=e.target.value;drawBoard()};
 $('campRanks').onclick=()=>view(true,'zones');
 $('campTop').onclick=()=>view(true,'top');
 $('campFT').onclick=()=>view(true,'free');
 $('campPlan').onclick=()=>view(false);
 $('rankThisZone').onclick=()=>{area=focus;view(true,'zones');window.scrollTo(0,0)};
 $('leagueBoard').onclick=$('zoneRows').onclick=e=>{
  const row=e.target.closest('[data-star]');if(!row)return;
  const face=row.querySelector('.starFace').getBoundingClientRect();
  player=roster.get(row.dataset.star);focus=kind==='zones'?area:'';view(false);highlight();window.scrollTo(0,0);
  motion.fromRank(face,row);
 };
 dates();
 // Use the ESPN athlete IDs from the same box scores as the shot snapshot.
 const asset=(path,w)=>'https://a.espncdn.com/'+(w?'combiner/i?img=/'+path+'&w='+w:path);
 const head=(p,w)=>(p.nbaId?'https://cdn.nba.com/headshots/nba/latest/'+(w?'260x190':'1040x760')+'/'+p.nbaId+'.png':asset('i/headshots/nba/players/full/'+p.id+'.png',w))+(p.nbaId||!w?'?':'&')+'v='+p.photo;
 const logo=(p,w)=>asset('i/teamlogos/nba/500/'+p.team.toLowerCase()+'.png',w);
 const palette=p=>'--kit:'+teams[p.team].main+';--trim:'+teams[p.team].alt;
 const portrait=p=>`<span class="starFace" aria-hidden="true"><span>${p.no||"–"}</span><img alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" ${p.nbaId?'':'crossorigin="anonymous"'} src="${head(p,160)}"></span>`;
 function imageFallback(e){
  const img=e.target;
  if(!(img instanceof HTMLImageElement))return;
  const parent=img.parentElement;
  if(!parent||!parent.matches('.starFace,.starPhoto,.teamLogo'))return;
  const data=img.closest('[data-star],[data-hero]')?.dataset;
  const p=roster.get(data?.star||data?.hero);
  if(!p)return;
  if(!img.dataset.retried){
   img.dataset.retried='1';
   img.src=parent.matches('.teamLogo')?logo(p):head(p,parent.matches('.starPhoto')?160:0);
  }else{
   parent.classList.add('noImage');img.remove();
  }
 }
 root.addEventListener('error',imageFallback,true);
 // The jersey stays visible even when a player photo is unavailable.
 function shirt(p){
  return `<svg class="teamKit" viewBox="0 0 100 116" aria-hidden="true">
   <path d="M32 5 13 12Q17 39 4 44L9 108Q50 113 91 108L96 44Q83 39 87 12L68 5Q50 20 32 5Z" fill="var(--kit)" stroke="#ffffffac" stroke-width="2.6"/>
   <path d="M14 13Q18 40 5 45M86 13Q82 40 95 45M32 7Q50 23 68 7" stroke="var(--trim)" fill="none" stroke-width="6"/>
   <path d="M19 11Q23 40 6 50M81 11Q77 40 94 50M28 9Q50 31 72 9M10 103Q50 108 90 103" stroke="#fff" opacity=".85" fill="none" stroke-width="2"/>
   <path d="M6 48 10 106 19 107 13 59 23 84 16 48M94 48 90 106 81 107 87 59 77 84 84 48" fill="#000" opacity=".19"/>
   <g text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" fill="white">
    <text x="50" y="43" font-size="12" letter-spacing=".7" textLength="${Math.min(62,p.back.length*8)}" lengthAdjust="spacingAndGlyphs">${p.back}</text>
    <text x="50" y="89" font-size="49" stroke="var(--trim)" stroke-width="2.6" paint-order="stroke">${p.no||"–"}</text>
   </g></svg>`;
 }
 $('chooseAnother').onclick=()=>$('roster').click();
 const rail=$('starRail');
 const chooseFeatured=()=>[...new Set(['3975','3945274','3202','6475','3992',...live.competition.top.map(p=>p.id)])].map(id=>roster.get(id)).filter(Boolean);
 let featured=chooseFeatured();
 function railButton(p){
  return `<button class="quickStar" style="${palette(p)}" data-star="${p.id}" aria-label="${p.cn}，${teams[p.team].cn}" aria-pressed="false">${portrait(p)}<span>${p.short}</span></button>`;
 }
 function railEdges(){
  $('prevStars').disabled=rail.scrollLeft<1;
  $('nextStars').disabled=rail.scrollWidth-rail.clientWidth-rail.scrollLeft<2;
 }
 rail.onscroll=railEdges;
 new ResizeObserver(railEdges).observe(rail);
 for(const [id,dir] of [['prevStars',-1],['nextStars',1]]){
  $(id).onclick=()=>rail.scrollBy({left:dir*rail.clientWidth*.82,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
 }
 function highlight(){
  if(!rail.childElementCount)rail.innerHTML=featured.map(railButton).join('');
  rail.querySelector('[data-extra]')?.remove();
  let button=rail.querySelector('[data-star="'+player.id+'"]');
  if(!button){
   rail.insertAdjacentHTML('afterbegin',railButton(player));button=rail.firstElementChild;button.dataset.extra='1';
  }
  for(const b of rail.children)mark(b,b===button);
  const r=rail.getBoundingClientRect(),pos=button.getBoundingClientRect();
  if(pos.left<r.left||pos.right>r.right)rail.scrollLeft+=pos.left-r.left-(r.width-pos.width)/2;
  railEdges();
 }
 function showPlayer(t){
  const el=$('jersey');
  if(el.dataset.hero===player.id)return;
  const p=player,team=teams[p.team];
  el.dataset.hero=p.id;el.classList.toggle('oldPortrait',!!p.portraitPending);
  el.style.setProperty('--kit',team.main);el.style.setProperty('--trim',team.alt);
  el.innerHTML=`<div class="starCopy">
    <div class="starTeam"><span class="teamLogo"><img alt="" referrerpolicy="no-referrer" crossorigin="anonymous" src="${logo(p,80)}"></span>${team.cn}<span class="starNo">${jerseyNo(p)}</span></div>
    <h2 class="${p.cn.length>8?'longName':''}">${p.cn}</h2><p class="englishName">${p.en}</p>${p.lastTeam?'<small class="rosterNote">按末场球队展示</small>':p.portraitPending?'<small class="rosterNote">新队定妆照待更新</small>':''}
    <div class="starStats" ${t.attempted?"":"hidden"}><div><b>${pct(t.rate)}</b><span>运动战命中率</span></div><div><b>${t.made}<small> / ${t.attempted}</small></b><span>命中 / 出手</span></div></div>
   </div>
   <div class="starPhoto" aria-hidden="true"><strong>${p.no||"–"}</strong><img alt="" decoding="async" fetchpriority="high" referrerpolicy="no-referrer" ${p.nbaId?'':'crossorigin="anonymous"'} src="${head(p)}">${shirt(p)}</div>`;
  highlight();
 }
 function choose(id,dir){
  if(!roster.has(id))return;
  const index=pid=>featured.findIndex(p=>p.id===pid);
  const old=player.id;
  player=roster.get(id);focus='';card();
  if(old!==id)motion.turn(dir||Math.sign(index(id)-index(old))||1);
 }
 motion.cards(dir=>{
  const i=featured.findIndex(p=>p.id===player.id);
  const next=i<0?(dir>0?0:featured.length-1):(i+dir+featured.length)%featured.length;
  if(featured[next])choose(featured[next].id,dir);
 });
 rail.onclick=e=>{
  const b=e.target.closest('[data-star]');
  if(b)choose(b.dataset.star);
 };
 const normalize=s=>s.normalize('NFD').replace(/[\u0300-\u036f\s.'’·-]/g,'').toLowerCase();
 const terms=()=>new Map(everyone.map(p=>[p.id,normalize([p.cn,p.en,p.short,p.back,p.team,teams[p.team].code,teams[p.team].cn].join(' '))]));
 let searchTerms=terms();
 $('roster').onclick=()=>{
  dialog('选择球星',`<div id="starFinder"><div class="finderTools">
   <label>${searchIcon}<input id="starQuery" type="search" autocomplete="off" aria-label="搜索球员、球队或号码" placeholder="球员、球队或号码"></label>
   <select id="starTeam" aria-label="按球队筛选"><option value="">所有球队</option></select></div>
   <p id="starCount" aria-live="polite"></p><div id="starResults" role="group" aria-label="可选球员"></div></div>`);
  const list=$('starResults'),input=$('starQuery'),team=$('starTeam');
  for(const code of Object.keys(teams).sort())team.add(new Option(teams[code].cn,code));
  list.addEventListener('error',imageFallback,true);
  let matches,shown;
  function more(){
   list.querySelector('.showPlayers')?.remove();
   const next=matches.slice(shown,shown+40);
   shown+=next.length;
   list.insertAdjacentHTML('beforeend',next.map(p=>`<button class="starResult" data-star="${p.id}" style="${palette(p)}" aria-pressed="${p===player}">
    ${portrait(p)}<span><b>${p.cn}</b><small>${affiliation(p)} · ${jerseyNo(p)}${canTrain.has(p.id)?'':' · 仅看资料'}</small></span>
    ${p===player?icon('check'):''}${shirt(p)}</button>`).join(''));
   if(matches.length>shown)list.insertAdjacentHTML('beforeend','<button class="showPlayers btn full">查看更多球员</button>');
  }
  function filter(){
   const q=normalize(input.value),num=/^#?(\d{1,2})$/.exec(q);
   matches=everyone.filter(p=>(!team.value||p.team===team.value)&&
    (num?p.no===num[1]||(!q.startsWith('#')&&searchTerms.get(p.id).includes(q)):searchTerms.get(p.id).includes(q)));
   $('starCount').textContent=matches.length+' 名球员 · '+matches.filter(p=>canTrain.has(p.id)).length+' 人可同练';
   list.replaceChildren();shown=0;
   if(matches.length)more();
   else list.innerHTML='<p class="emptyStars">没有匹配的球员，请更换关键词或球队。</p>';
   list.scrollTop=0;
  }
  list.onclick=e=>{
   if(e.target.closest('.showPlayers')){more();return}
   const b=e.target.closest('[data-star]');if(!b)return;
   closeDialog();choose(b.dataset.star);view(false);highlight();window.scrollTo(0,0);
  };
  input.oninput=team.onchange=filter;filter();
  if(matchMedia('(pointer:fine)').matches)input.focus();
 };
 const league=startLeague(()=>({data:live,player,roster,palette,portrait}),motion);
 function card(){
  league.actions();
  const available=canTrain.has(player.id);
  $('noWorkout').hidden=available;
  root.querySelector('.workout').hidden=!available;
  root.querySelector('.mapCard').hidden=!available;
  if(!available){showPlayer({attempted:0,made:0,rate:null});return}
  const zones=practiceTargets(player,size);
  const t=store.totals(zones),hot=zones.find(z=>z.id===focus)||zones[0];
  focus=hot.id;
  showPlayer(t);
  $('fewAttempts').hidden=t.attempted>=10;
  $('fewAttempts').textContent='仅有 '+t.attempted+' 次可定位出手，分区比例仅供参考。';
  for(const b of $('targets').children)mark(b,+b.dataset.size===size);
  $('drills').innerHTML=zones.filter(z=>z.target).map(z=>'<button data-drill="'+z.id+'" aria-pressed="'+(z.id===focus)+'">'+z.label+'<i><em style="width:'+z.target/zones[0].target*100+'%"></em></i><b>'+z.target+' 球</b></button>').join('');
  const active=get(store.current()?.id);
  $('launchPlan').textContent=(active?.p.id===player.id&&active.n===size?'继续':'开始')+'同练 · '+size+' 球';
  drawCourt('playerCourt',zones,focus);
  const mine=store.zones(store.rows(source)).find(z=>z.id===focus);
  $('rankThisZone').textContent='查看'+zoneTitle(focus)+' TOP 20';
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
  ranked=false;focus=zone;go('camp');
 }
 $('campBack').onclick=()=>go(back);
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
  let p=playerForTags(t),n=sizes.find(x=>t?.includes('目标 '+x+' 球'));
  if(!p||!n)try{
   const ref=JSON.parse(localStorage.getItem(pointer(sid)));
   p=players.find(x=>x.id===ref?.id);n=ref?.n;
  }catch{}
  return p&&sizes.includes(n)?{p,n}:null;
 }
 function tags(sid){
  const a=get(sid);
  return a?['同练 · '+a.p.tag,'目标 '+a.n+' 球']:[];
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
  if(!canTrain.has(player.id))return;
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
 // Fully validate the new public snapshot before replacing any live data.
 // In-progress training, camera sessions and open dialogs keep their state.
 let pending=null,checking=false,checkedAt=0,readCache=false;
 const feedURL=new URL('./data/camp.json',document.baseURI);
 function adopt(){
  if(!pending||store.current()||store.demo||recBusy()||!$('overlay').hidden)return;
  live=pending;pending=null;
  ({players,profiles,teams,through}=live);
  everyone=players.concat(profiles);
  roster=new Map(everyone.map(p=>[p.id,p]));canTrain=new Set(players.map(p=>p.id));
  playersByTag.clear();
  for(const p of players)playersByTag.set('同练 · '+p.tag,p);
  player=roster.get(player.id)||players[0];
  featured=chooseFeatured();searchTerms=terms();
  $('jersey').removeAttribute('data-hero');rail.replaceChildren();
  dates();
  if(ui.page==='camp')view(ranked);
 }
 function offer(next){
  if(!isCampUpdate(next,pending||live))return false;
  pending=next;adopt();return true;
 }
 async function checkCamp(){
  if(document.hidden||checking||!['http:','https:'].includes(feedURL.protocol))return;
  adopt();
  if(checkedAt&&Date.now()-checkedAt<15*60000)return;
  checking=true;
  try{
   if(!readCache){
    readCache=true;
    try{
     const last=await (await caches.open('shot-player-data-v1')).match(feedURL.href);
     if(last?.ok)offer(await last.json());
    }catch{}
   }
   if(!navigator.onLine)return;
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
   try{
    const r=await fetch(feedURL,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:controller.signal});
    if(!r.ok)return;
    const text=await r.text();if(text.length>3500000)return;
    const next=JSON.parse(text);
    if(offer(next)){
     try{await (await caches.open('shot-player-data-v1')).put(feedURL.href,new Response(text,{headers:{'Content-Type':'application/json'}}))}catch{}
    }
    checkedAt=Date.now();
   }finally{clearTimeout(timer)}
  }catch{ /* Stay on the last verified snapshot while offline. */ }
  finally{checking=false}
 }
 window.addEventListener('online',()=>{checkedAt=0;checkCamp()});
 document.addEventListener('visibilitychange',checkCamp);
 setInterval(checkCamp,15*60000);
 setTimeout(checkCamp,1200);
 return {league,tag,tags,open,progress,guide,board(){ranked=true;kind='zones';go('camp')},paint(){
  root.hidden=ui.page!=='camp';
  if(!root.hidden){view(ranked);checkCamp();mark($('navigation').querySelector('[data-go=train]'),true)}
  if(ui.page==='train')guide();
 },reset(){ranked=false;player=players[0];size=20;source='all';focus='';back='train'}};
}

// A number adds a completed set to the tray. No synthetic per-shot events.
let groupFeedback;
function openGroupPad(partner,free=null){
 if(recBusy())return notify('请先结束拍摄或关闭预览。');
 if(free&&!store.ready)return notify('请先回到可保存的个人资料库。');
 const started=Date.now(),key=store.key,sid=store.current()?.id,demo=store.demo;
 const sizes=free?[5,10,20,50]:CONFIG.attempts,unit=free?'罚':'投';
 const draft=free?fresh():ui.record;
 let n=draft.attempted,zone=free?'free':draft.zoneId,saved=false;
 const groups=[];
 const validSize=()=>Number.isInteger(n)&&n>0&&n<=CONFIG.maxAttempts;
 const choices=sizes.includes(n)||!validSize()?sizes:[...sizes,n].sort((a,b)=>a-b);
 const options=choices.map(k=>`<button data-size="${k}" aria-label="每组 ${k} ${unit}">${k}</button>`).join('');
 const selector=free?'<b id="groupFT"></b>':`<label id="groupSpot">${icon('pin')}<select id="groupZone" aria-label="下一组的投篮区域">${CONFIG.zones.map(z=>`<option value="${z.id}">${z.name}</option>`).join('')}</select>${icon('down')}</label>`;
 dialog(free?'罚球专项':'按组记分',`<div id="groupPad">
  <div class="groupBoard">
   <div class="between">${selector}<strong id="groupTotal" role="status"></strong></div>
   <div id="groupTray" aria-label="待保存的组"></div>
  </div>
  <div class="between groupLabel"><b>每组${free?'罚球':'出手'}</b>${free?'<span id="ftGoal"></span>':'<button id="groupOptions" aria-expanded="false" aria-controls="groupExtra">体感与标签'+icon('down')+'</button>'}</div>
  ${free?'':`<div id="groupExtra" hidden><div class="faces">${CONFIG.rpe.map(r=>`<button data-effort="${r.value}">${effortBars(r)}${r.label}</button>`).join('')}</div>
   <input class="full" id="groupTags" aria-label="本批各组标签" maxlength="${CONFIG.maxTagLength}" placeholder="添加标签，如接球投篮"><small>体感和标签会用于这次保存的每一组。</small></div>`}
  <div id="groupSizes" class="segmented" style="--items:${choices.length+1}">${options}<button data-size="custom">自定</button></div>
  <div id="groupCustom" hidden>
   <label>出手数<input id="groupAttempts" type="number" inputmode="numeric" min="1" max="${CONFIG.maxAttempts}" placeholder="1–${CONFIG.maxAttempts}"></label>
   <label>命中数<input id="groupMakes" type="number" inputmode="numeric" min="0" placeholder="进球数"></label>
   <button class="btn" id="groupAdd">添加一组</button>
  </div>
  <div id="groupError" role="alert" hidden></div>
  <div id="groupNumbers">
   <div class="between groupLabel"><b>命中数</b><span>点一个数字，添加一组</span></div>
   <div id="groupKeys"></div>
  </div>
  <div class="groupFooter"><button id="groupUndo" aria-label="撤回最后添加的一组">${icon('undo')}撤回</button><button id="groupSave" class="btn primary" disabled>保存本组</button></div>
  ${free?'<div class="between"><button class="textbtn" id="logFT">我的罚球记录</button><button class="textbtn orange" id="seeFT">罚球 TOP 20</button></div>':''}
 </div>
 <div id="groupExit" hidden><h3>放弃未保存的记录？</h3><p class="note"></p><div class="actions"><button class="btn primary" id="groupKeep">继续记录</button><button class="btn danger" id="groupDrop">放弃记录</button></div></div>`);
 const box=$('groupPad'),tray=$('groupTray'),makes=$('groupMakes'),attempts=$('groupAttempts');
 const other=free?document.createElement('button'):partner;
 if(free){
  other.id='startFT';
  other.onclick=()=>free.partner(n||0);
  $('groupFT').textContent=free.name;
  $('logFT').onclick=free.log;$('seeFT').onclick=free.rank;
 }else{
  $('groupZone').value=zone;
  $('groupZone').onchange=e=>{
   zone=e.target.value;videoZone(zone);drawTrainMap();syncSpots();
  };
  $('groupOptions').onclick=()=>{
   const extra=$('groupExtra');
   extra.hidden=!extra.hidden;$('groupOptions').setAttribute('aria-expanded',String(!extra.hidden));
  };
 }
 other.hidden=false;other.className='groupPartner';other.textContent='同伴代记';
 $('dialogTitle').after(other);
 let rpe=draft.rpe,custom=false;
 function effort(){
  for(const b of box.querySelectorAll('[data-effort]')){
   const on=+b.dataset.effort===rpe;
   b.classList.toggle('selectedKey',on);b.setAttribute('aria-pressed',String(on));
  }
 }
 if(!free){
  $('groupTags').value=tagList(draft).join('、');
  if(rpe||$('groupTags').value)$('groupOptions').click();
  effort();
 }
 const typed=()=>custom&&makes.value!==''?Number(makes.value):null;
 const typedValid=()=>validScore({attempted:n,made:typed()});
 const staged=()=>typedValid()?groups.concat({zoneId:zone,attempted:n,made:typed()}):groups;
 function syncSpots(){
  tray.classList.toggle('multi',groups.some(g=>g.zoneId!==zone));
  if(groups.length>2||tray.classList.contains('multi'))requestAnimationFrame(()=>{tray.scrollLeft=tray.scrollWidth});
 }
 function update(){
  const pending=typed()!==null;
  const list=staged();
  const t=store.totals(list),dirty=!!(groups.length||pending||rpe||$('groupTags')?.value);
  box.dataset.dirty=dirty?'yes':'no';
  other.disabled=dirty||free&&n!==null&&!validSize();
  if(free){
   $('logFT').disabled=$('seeFT').disabled=dirty;
   $('ftGoal').textContent=free.goal(validSize()?n:0);
  }
  $('groupTotal').textContent=t.count?t.count+' 组 · '+pct(t.rate):free?'独立统计':'待保存 0 组';
  $('groupAdd').disabled=!typedValid();
  $('groupUndo').disabled=!groups.length&&!pending;
  $('groupSave').disabled=!t.count||pending&&!typedValid();
  $('groupSave').textContent=t.count?'保存 '+t.count+' 组 · '+t.attempted+' '+unit+' '+t.made+' 中':'保存本组';
  const error=custom&&n!==null&&!validSize()?'出手数应为 1 到 '+CONFIG.maxAttempts+' 的整数':pending&&!typedValid()?'请填写出手数，命中数应在 0 到出手数之间':'';
  $('groupError').hidden=!error;$('groupError').textContent=error;
  if(!tray.children.length)tray.textContent=custom?'填好后直接保存，或添加一组继续记':n===1?'命中点 1，未中点 0':'比如两组进了 '+Math.ceil(n*.7)+' 和 '+Math.floor(n*.6)+' 球，就依次点这两个数';
 }
 function remove(i){
  groups.splice(i,1);tray.children[i].remove();syncSpots();update();
 }
 function add(made){
  if(!validScore({made,attempted:n}))return;
  groups.push({zoneId:zone,attempted:n,made});
  const chip=document.createElement('button');
  const name=(free?'':zoneName(zone)+' ')+made+'/'+n;
  chip.setAttribute('aria-label','移除 '+name);
  chip.innerHTML=(free?'':'<span>'+zoneName(zone)+'</span>')+made+'/'+n+icon('close');
  chip.onclick=()=>remove([...tray.children].indexOf(chip));
  if(!tray.children.length)tray.replaceChildren();
  tray.append(chip);syncSpots();
  makes.value='';update();
  if(typeof nativeSend==='function')nativeSend('selection');
 }
 function choose(size){
  if(typedValid())add(typed());
  custom=size==='custom'||size>CONFIG.keypadMax;
  n=size==='custom'?null:Number(size);
  for(const b of $('groupSizes').children)mark(b,b.dataset.size===String(size));
  $('groupCustom').hidden=!custom;$('groupNumbers').hidden=custom;
  attempts.value=n??'';attempts.readOnly=size!=='custom';makes.max=n||0;
  if(!custom){
   // Keep short drills and non-standard set sizes evenly spread across the pad.
   const count=n+1,columns=Math.ceil(count/Math.ceil(count/6));
   $('groupKeys').style.setProperty('--columns',columns);
   $('groupKeys').style.setProperty('--last',columns-(n%columns));
   $('groupKeys').innerHTML=Array.from({length:n+1},(_,i)=>`<button data-count="${i}" aria-label="${n} ${unit} ${i} 中">${i}</button>`).join('');
  }
  update();
 }
 box.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  const d=b.dataset;
  if(d.size){
   if(b.classList.contains('active'))return;
   if(typed()!==null&&!typedValid())return makes.focus();
   const before=$('groupSizes').getBoundingClientRect().top;
   choose(d.size);
   const delta=before-$('groupSizes').getBoundingClientRect().top;
   if(Math.abs(delta)>1)studio.motion.resizePad(box,delta);
   if(custom){const input=attempts.readOnly?makes:attempts;input.focus();input.select()}
  }
  if('count' in d)add(+d.count);
  if(d.effort){rpe=rpe===+d.effort?null:+d.effort;effort();update()}
 };
 box.oninput=()=>{
  if(custom){n=attempts.value===''?null:Number(attempts.value);makes.max=n||0}
  update();
 };
 $('groupAdd').onclick=()=>{add(typed());makes.focus({preventScroll:true})};
 $('groupUndo').onclick=()=>{
  if(typed()!==null){makes.value='';update()}
  else if(groups.length)remove(groups.length-1);
 };
 box.requestExit=()=>{
  box.hidden=other.hidden=true;$('groupExit').hidden=false;
  $('groupExit').querySelector('p').textContent=$('groupTotal').textContent;
  $('groupKeep').focus();
 };
 $('groupKeep').onclick=()=>{box.hidden=other.hidden=false;$('groupExit').hidden=true;$('dialog').focus()};
 $('groupDrop').onclick=()=>studio.motion.closeGroups();
 $('groupSave').onclick=()=>attempt(()=>{
  if(saved||$('groupSave').disabled)return;
  if(key!==store.key||sid!==store.current()?.id||demo!==store.demo||recBusy())throw Error('训练已变化，请重新核对。');
  const list=staged();
  const tags=free?['罚球专项',free.name]:$('groupTags').value;
  store.saveGroups(list.map(g=>free?{...g,rpe:null,tags}:studio.tag({...g,rpe,tags})),free?started:null);
  saved=true;
  const t=store.totals(list);
  if(free){closeDialog();render();free.log();notify('已保存 '+t.count+' 组 · '+t.attempted+' 罚 '+t.made+' 中');return}
  ui.record=nextGroup(list.at(-1));render();
  const button=$('beginGroup');
  button.innerHTML=icon('check')+'已记 '+t.count+' 组';
  clearTimeout(groupFeedback);
  groupFeedback=setTimeout(()=>{button.innerHTML=icon('plus')+'按组记分'},1450);
  studio.motion.closeGroups();
 });
 choose(validSize()?n:'custom');
 if(validScore(draft))add(draft.made);
}

function startStudio(){
 const motion=createMotion(),practice=startPractice(motion),film=localReviewer(practice);
 const shirt='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3Q12 8 16 3l3 1v4l2 3-1 10H4L3 11l2-3V4ZM9 11h6l-3 6"/></svg>';
 const record='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/></svg>';
 document.querySelector('#train .banner').insertAdjacentHTML('afterend','<div id="planBar" hidden></div>');
 document.querySelector('#train .grid').insertAdjacentHTML('afterend',
  '<div id="trainingTools"><button id="freeNow"></button><button id="toCamp">'+shirt+'球星训练</button><button id="toFilm">'+record+'录像训练</button><button id="musicOpen" aria-controls="dialog"></button></div>');
 const partner=$('iosQuick')||document.createElement('button');
 if(partner.id)partner.remove();
 else{
  partner.id='webQuick';
  partner.onclick=()=>{
   if(recBusy()||store.current()&&!store.current().runningSince)return notify('请先停止拍摄或继续训练。');
   const sid=store.current()?.id,key=store.key,demo=store.demo,shots=[],zoneId=ui.record.zoneId;
   dialog('同伴代记 · '+zoneName(zoneId),'<div id="tally"><div class="scoreFace"><strong id="tallyRate"></strong><div id="tallyScore" role="status"></div><div id="tallyTrail" aria-hidden="true"></div><small>最近十球 · 橙色命中，蓝色未中</small></div><div class="flowLinks"><button class="btn" id="tallyHit">'+icon('check')+'命中</button><button class="btn" id="tallyMiss">'+icon('close')+'未中</button></div><div class="between"><button class="textbtn" id="tallyUndo">撤销上一球</button><button class="btn primary" id="tallySave">保存本组</button></div></div>');
   music.attach($('tally'));
   const made=()=>shots.reduce((a,b)=>a+b,0);
   const update=()=>{
    const hits=made(),last=shots.slice(-10);
    $('tallyScore').textContent='命中 '+hits+'  /  出手 '+shots.length;
    $('tallyRate').textContent=pct(shots.length?hits*100/shots.length:null);
    $('tallyTrail').innerHTML=Array.from({length:10},(_,i)=>'<i class="'+(i>=last.length?'':last[i]?'hit':'miss')+'"></i>').join('');
    motion.score($('tallyTrail').children[last.length-1]);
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
 const music=startTrainingMusic();
 $('freeNow').onclick=()=>practice.league.free();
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
  motion.refresh();
  if(ui.page==='train')practice.league.home();
  if(ui.page==='history'){
   historyLinks();
   if(ui.session&&!$('filmSummary'))filmSummary(ui.session);
   if(ui.session)return;
   const kinds=new Map();
   for(const row of store.rows()){
    const p=playerForTags(row.tags);
    if(p)kinds.set(row.sessionId,p.short+'同练');
    else if(!kinds.has(row.sessionId)){
     if(row.tags?.includes('比赛挑战'))kinds.set(row.sessionId,'比赛挑战');
     else if(row.tags?.includes('AI 判球'))kinds.set(row.sessionId,'AI 复盘');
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
  music.reset();motion.reset();film.dispose();practice.reset();$('aiLinks').replaceChildren();tab('capture');
 }
 // Keep the consent and disabled state visible even if capacity arrives after the camera.
 new MutationObserver(status).observe($('aiEnabled'),{attributes:true,attributeFilter:['disabled']});
 motion.observe();
 return {motion,music,groups:free=>openGroupPad(partner,free),league:practice.league,paint,depart,reset,status,tab,analysis,board:practice.board,emptyLinks,aiLinks,tag:practice.tag,tags:practice.tags,edit:film.edit,openClip:film.openClip};
}

// Touch interactions live above the existing actions. A drag commits through
// the same controls as a tap, and cancelling never changes training data.
function createMotion(){
 const body=document.body,main=document.querySelector('main'),panel=$('dialog'),mask=$('overlay');
 const mobile=matchMedia('(max-width:800px)'),reduce=matchMedia('(prefers-reduced-motion:reduce)');
 const spring='cubic-bezier(.2,.82,.27,1.09)',ease='cubic-bezier(.2,.72,.22,1)';
 const clamp=(v,min=0,max=1)=>Math.max(min,Math.min(max,v));
 const playing=new Map();
 function stop(el){
  playing.get(el)?.cancel();playing.delete(el);
 }
 function animate(el,frames,ms,curve=ease){
  if(!el)return;
  stop(el);
  if(reduce.matches||!el.animate)return;
  const a=el.animate(frames,{duration:ms,easing:curve});
  playing.set(el,a);
  const done=()=>{if(playing.get(el)===a)playing.delete(el)};
  a.onfinish=a.oncancel=done;
  return a;
 }
 function reveal(el,dir=1){
  animate(el,[{opacity:.55,transform:'translateX('+dir*18+'px)'},{opacity:1,transform:'none'}],245);
 }
 function selection(){
  if(typeof nativeSend==='function')nativeSend('selection');
 }
 document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(e.isTrusted&&b&&!b.disabled&&!b.matches('.active,[aria-pressed=true]')&&
   b.matches('#navigation button,.segmented button,[data-zone],[data-pick],.rankPick'))selection();
 },true);

 // The moving selection is a pseudo-element, so keyboard order, names and
 // the existing button-only children of these groups remain unchanged.
 const groups='#scope,#periods,#targets,#campNav .segmented,#filmTabs,#navigation,#themes,#gameModes,#groupSizes';
 let dragging=null;
 function sync(g){
  if(g===dragging)return;
  const b=g.querySelector('button.active');
  if(!b||!b.offsetWidth||(g===$('navigation')&&!mobile.matches)){
   if(g.classList.contains('sliding'))g.classList.remove('sliding');return;
  }
  const s=g.style;
  s.setProperty('--thumb-x',b.offsetLeft+'px');s.setProperty('--thumb-w',b.offsetWidth+'px');
  s.setProperty('--thumb-y',b.offsetTop+'px');s.setProperty('--thumb-h',b.offsetHeight+'px');
  if(!g.classList.contains('sliding'))g.classList.add('sliding');
 }
 // A sheet only watches its own switches. Leave the page observers in place.
 function observe(root=document){
  const resize=new ResizeObserver(entries=>entries.forEach(e=>sync(e.target)));
  const watch=new MutationObserver(records=>{
   const dirty=new Set(records.map(r=>r.target.closest(groups)));
   for(const g of dirty)if(g)sync(g);
  });
  for(const g of root.querySelectorAll(groups)){
   resize.observe(g);
   watch.observe(g,{attributes:true,attributeFilter:['class'],childList:true,subtree:true});
  }
  return ()=>{resize.disconnect();watch.disconnect()};
 }
 let unwatchPanel;
 function slide(g){
  const buttons=[...g.querySelectorAll('button:not(:disabled)')].filter(b=>b.offsetWidth);
  // Measure once, before the finger moves. Frame updates only set the thumb position.
  const stops=buttons.map(b=>({b,x:b.offsetLeft,w:b.offsetWidth}));
  const first=stops[0],last=stops.at(-1);
  const left=g.getBoundingClientRect().left+g.clientLeft;
  let target=null;
  return {
   move(dx,dy,x){
    dragging=g;g.classList.add('tracking');
    target=stops.reduce((a,b)=>Math.abs(b.x+b.w/2-x+left)<Math.abs(a.x+a.w/2-x+left)?b:a);
    const pos=clamp(x-left-target.w/2,first.x,last.x+last.w-target.w);
    g.style.setProperty('--thumb-x',pos+'px');g.style.setProperty('--thumb-w',target.w+'px');
   },
   end(cancel){
    dragging=null;g.classList.remove('tracking');
    if(!cancel&&target&&!target.b.classList.contains('active')){selection();target.b.click()}
    sync(g);
   }
  };
 }

 // Swipe the athlete facing the viewer. The shelf and its shadow stay still.
 let cycle;
 function cards(change){
  cycle=change;
  $('jersey').onkeydown=e=>{
   if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
   e.preventDefault();change(e.key==='ArrowRight'?1:-1);
  };
  $('jersey').ondragstart=e=>e.preventDefault();
 }
 function turn(dir){
  selection();
  animate($('jersey'),[{transform:'translateX('+dir*16+'%) rotateY('+dir*46+'deg) scale(.95)',opacity:.64},
   {transform:'none',opacity:1}],335,spring);
 }
 function fromRank(rect,row){
  const photo=document.querySelector('#jersey .starPhoto');
  stop($('campProfile'));stop($('jersey'));
  const to=photo.getBoundingClientRect();
  if(!reduce.matches&&rect.width&&to.width&&rect.top<innerHeight&&rect.bottom>0){
   // The card clips its children. Carry the selected portrait above it until the handoff.
   const token=row.querySelector('.starFace').cloneNode(true);
   token.style.cssText=row.style.cssText;
   Object.assign(token.style,{position:'fixed',pointerEvents:'none',zIndex:24,color:'white',top:rect.top+'px',
    left:rect.left+'px',width:rect.width+'px',height:rect.height+'px'});
   body.append(token);
   const x=to.left-rect.left+(to.width-rect.width)/2,y=to.top-rect.top+(to.height-rect.height)/2;
   const flight=animate(token,[{transform:'none',opacity:1},{opacity:1,offset:.48},
    {transform:'translate('+x+'px,'+y+'px) scale('+to.width*.64/rect.width+')',opacity:0}],340);
   if(flight)flight.finished.then(()=>token.remove(),()=>token.remove());
   else token.remove();
   animate(photo,[{transform:'scale(.83)',opacity:0,offset:.25},{transform:'none',opacity:1}],410,spring);
  }
  animate($('jersey').querySelector('.starCopy'),[{opacity:0,transform:'translateY(12px)'},{opacity:1,transform:'none'}],320);
 }
 function tilt(el){
  const width=el.clientWidth;
  stop(el);
  return {
   move(dx){
    const n=clamp(dx/width,-.8,.8);
    if(!reduce.matches)el.style.transform='translateX('+n*21+'%) rotateY('+n*55+'deg) scale('+(1-Math.abs(n)*.08)+')';
   },
   end(cancel,dx,dy,velocity){
    const from=el.style.transform;el.style.transform='';
    if(!cancel&&(Math.abs(dx)>width*.21||Math.abs(dx)>25&&velocity>.48))cycle(dx<0?1:-1);
    else if(from)animate(el,[{transform:from},{transform:'none'}],270,spring);
   }
  };
 }
 function resizePad(box,dy){
  if(!mobile.matches||reduce.matches)return;
  for(const el of [panel.firstElementChild,...box.children]){
   if(el.classList.contains('groupFooter'))break;
   if(!el.hidden)animate(el,[{transform:'translateY('+dy+'px)'},{transform:'none'}],180);
  }
 }
 function score(dot){
  if(dot)animate(dot,[{transform:'scale(.45)'},{transform:'scale(1.35)',offset:.58},{transform:'scale(1)'}],225);
 }

 // The sheet owns only its handle. A vertical pan inside a form still scrolls.
 function depth(progress){
  mask.style.setProperty('--shade',.46*progress);
 }
 function present(){
  stop(panel);stop(mask);
  const first=!body.classList.contains('sheetOpen');
  panel.inert=false;
  depth(1);body.classList.add('sheetOpen');
  if(first)animate(mask,[{opacity:0},{opacity:1}],185);
  animate(panel,[{transform:first&&mobile.matches?'translateY(100%)':'translateY(12px) scale(.985)',opacity:.7},
   {transform:'none',opacity:1}],first?245:170);
  unwatchPanel?.();unwatchPanel=observe(panel);
 }
 function dismiss(){
  stop(panel);stop(mask);body.classList.remove('sheetOpen','sheetDrag');
  panel.style.transform='';panel.inert=false;depth(0);
  unwatchPanel?.();unwatchPanel=null;
 }
 function closeGroups(){
  if(panel.inert)return;
  if(!mobile.matches||reduce.matches||!panel.animate)return closeDialog();
  const exit=animate(panel,[{transform:'none'},{transform:'translateY(102%)'}],165,'cubic-bezier(.4,0,.8,.55)');
  depth(0);panel.inert=true;
  exit.finished.then(closeDialog,()=>{if(panel.inert)closeDialog()});
 }
 function requestClose(){
  if(mask.hidden||panel.inert)return;
  if($('groupPad'))return $('groupPad').dataset.dirty==='yes'?$('groupPad').requestExit():closeGroups();
  if($('seriesRun')?.dataset.dirty==='yes')return $('seriesExit').click();
  if($('tally')&&!$('tallySave').disabled){
   if($('tallyExit')){$('keepTally').focus();return}
   $('tally').hidden=true;
   panel.insertAdjacentHTML('beforeend','<div id="tallyExit"><h3>放弃未保存的本组记录？</h3><p class="muted"></p><div class="actions"><button class="btn primary" id="keepTally">继续记录</button><button class="btn danger" id="dropTally">放弃本组</button></div></div>');
   $('tallyExit').querySelector('p').textContent=$('tallyScore').textContent;
   $('keepTally').onclick=()=>{$('tallyExit').remove();$('tally').hidden=false;$('tallyHit').focus()};
   $('dropTally').onclick=closeDialog;
   $('keepTally').focus();reveal($('tallyExit'));
   return;
  }
  closeDialog();
 }
 function pull(){
  const height=panel.offsetHeight;
  stop(panel);
  return {
   move(dx,dy){
    const y=Math.max(0,dy);
    body.classList.add('sheetDrag');
    if(!reduce.matches){panel.style.transform='translateY('+y+'px)';depth(1-clamp(y/height))}
   },
   end(cancel,dx,dy,v){
    const drop=!cancel&&(dy>height*.26||dy>36&&v>.55);
    const from=panel.style.transform;
    panel.style.transform='';body.classList.remove('sheetDrag');depth(1);
    if(drop&&$('groupPad')?.dataset.dirty!=='yes'&&$('seriesRun')?.dataset.dirty!=='yes'&&(!$('tally')||$('tallySave').disabled)&&from){
     const exit=animate(panel,[{transform:from},{transform:'translateY(105%)'}],160);
     if(exit){
      depth(0);
      exit.finished.then(()=>{if(!mask.hidden)closeDialog()},()=>{});
      return;
     }
    }
    if(drop)requestClose();
    if(from&&!mask.hidden)animate(panel,[{transform:from},{transform:'none'}],300,spring);
   }
  };
 }

 // Use the original page behind the drag where possible. The history list
 // shares a section with its detail view, so render an inert preview on demand.
 // Give touch hit-testing a real target so it cannot retarget to a nearby rail button.
 const edge=document.createElement('button');edge.type='button';edge.tabIndex=-1;
 edge.id='returnEdge';edge.hidden=true;edge.setAttribute('aria-hidden','true');body.append(edge);
 let campFrom='train',returning=false;
 function route(){
  if(ui.page==='camp')return [$('campBack'),$(campFrom)];
  if(ui.page==='history'&&$('backHistory'))return [$('backHistory'),null];
  if(ui.page==='analysis'&&$('backHistory'))return [document.querySelector('#filterInfo [data-session]'),$('history')];
  return [];
 }
 function refresh(){
  edge.hidden=!route()[0];
 }
 function navigate(previous,fromList){
  if(ui.page==='camp'&&previous!=='camp')campFrom=previous;
  if(returning)return;
  const index=id=>['train','camp','analysis','history','video','me'].indexOf(id);
  const dir=previous===ui.page?(fromList?1:-1):previous==='camp'?-1:Math.sign(index(ui.page)-index(previous));
  if(previous!==ui.page||ui.page==='history')reveal($(ui.page),dir);
 }
 function back(){
  const [button,under]=route(),page=$(ui.page),width=innerWidth;
  if(!button||recBusy()||!mask.hidden||under===page)return;
  let preview;
  function prepare(){
   stop(page);
   preview=under||document.createElement('section');
   if(!under){
    preview.className='stack';
    preview.innerHTML=historyListHTML(store.sessions().slice(0,12));
    main.append(preview);
   }
   const box=page.getBoundingClientRect();
   preview.style.setProperty('--preview-top',Math.max(0,box.top+scrollY)+'px');
   preview.style.setProperty('--preview-width',box.width+'px');
   preview.classList.add('backPreview');preview.inert=true;preview.hidden=false;
   page.classList.add('backFront');
  }
  return {
   move(dx){
    if(reduce.matches)return;
    if(!preview)prepare();
    const p=clamp(dx/width);
    page.style.transform='translateX('+width*p+'px)';
    preview.style.transform='translateX('+(p-1)*width*.30+'px)';
    preview.style.opacity=.52+.48*p;
   },
   end(cancel,dx,dy,v){
    const goBack=!cancel&&(dx>width*.34||dx>32&&v>.55);
    if(preview){
     const from=page.style.transform;
     page.style.transform='';page.classList.remove('backFront');
     if(!under)preview.remove();
     else{
      under.hidden=true;under.inert=false;under.classList.remove('backPreview');
      for(const key of ['--preview-top','--preview-width','transform','opacity'])under.style.removeProperty(key);
     }
     if(!goBack)animate(page,[{transform:from},{transform:'none'}],210);
    }
    if(goBack&&button.isConnected){
     returning=true;
     try{button.click();selection()}finally{returning=false}
     animate($(ui.page),[{transform:'translateX('+Math.min(0,(dx-width)*.3)+'px)'},{transform:'none'}],195);
    }
   }
  };
 }

 // Direction lock leaves vertical scrolling and pinch zoom to the browser.
 let gesture=null,pressed=null;
 function finish(e,cancel=false){
  if(pressed&&(!e||e.pointerId===pressed.id)){pressed.el.classList.remove('isDown');pressed=null}
  if(!gesture||e&&e.pointerId!==gesture.id)return;
  const g=gesture;gesture=null;
  if(!g.locked)return;
  if(g.el.hasPointerCapture(g.id))g.el.releasePointerCapture(g.id);
  const dx=e?e.clientX-g.x:0,dy=e?e.clientY-g.y:0;
  const v=e&&e.timeStamp-g.lastTime<90?g.v:0;
  g.handler.end(cancel,dx,dy,v);
 }
 document.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0){finish(null,true);return}
  if(gesture||pressed)finish(null,true);
  const key=e.target.closest('button:not(:disabled):not(.zone)');
  if(key&&key!==edge){key.classList.add('isDown');pressed={el:key,id:e.pointerId}}
  const el=e.target.closest(groups+',#jersey,#returnEdge,#dialog>.title');
  if(!el)return;
  const y=el.matches('#dialog>.title');
  if(y&&(!mobile.matches||key))return;
  if(el!==edge&&!el.matches('#jersey,#dialog>.title,.sliding'))return;
  gesture={el,id:e.pointerId,x:e.clientX,y:e.clientY,vertical:y,lastTime:e.timeStamp,last:y?e.clientY:e.clientX,v:0};
 },true);
 document.addEventListener('pointermove',e=>{
  const g=gesture;
  if(!g||e.pointerId!==g.id)return;
  const dx=e.clientX-g.x,dy=e.clientY-g.y;
  if(!g.locked){
   if(Math.max(Math.abs(dx),Math.abs(dy))<7)return;
   if(g.vertical?dy<Math.abs(dx):Math.abs(dx)<Math.abs(dy)){finish(e,true);return}
   const el=g.el;
   g.handler=el===edge?back():g.vertical?pull():el.id==='jersey'?tilt(el):slide(el);
   if(!g.handler){finish(e,true);return}
   g.locked=true;el.setPointerCapture(g.id);
   if(pressed)pressed.el.classList.remove('isDown');
  }
  const current=g.vertical?e.clientY:e.clientX;
  const delta=current-g.last;
  g.v=(g.vertical||g.el===edge?delta:Math.abs(delta))/Math.max(1,e.timeStamp-g.lastTime);
  g.last=current;g.lastTime=e.timeStamp;
  g.handler.move(dx,dy,e.clientX);
 },true);
 document.addEventListener('pointerup',e=>finish(e),true);
 document.addEventListener('pointercancel',e=>finish(e,true),true);
 document.addEventListener('lostpointercapture',e=>{if(gesture?.el===e.target)finish(e,true)},true);
 function reset(){
  finish(null,true);
  for(const el of playing.keys())stop(el);
 }
 window.addEventListener('blur',()=>finish(null,true));
 window.addEventListener('resize',()=>{finish(null,true);document.querySelectorAll(groups).forEach(sync)});
 reduce.addEventListener('change',reset);
 body.classList.add('hasMotion');
 return {cards,turn,fromRank,reveal,score,resizePad,present,dismiss,closeGroups,requestClose,navigate,reset,refresh,observe};
}
