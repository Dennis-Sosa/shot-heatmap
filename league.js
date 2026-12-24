'use strict';
// Shared between the updater and the app. A digit changes quarter. Letters
// encode a location and result, preserving chronology without executable data.
const ShotLeague=(()=>{
 const zones=['lc','ls','rim','rs','rc','lm','ft','rm','lw','top','rw','free'];
 const modes={fg:'运动战',all:'含罚球',three:'只投三分',last:'末节',free:'只罚球'};
 const points=z=>z==='free'?1:['lc','rc','lw','top','rw'].includes(z)?3:2;
 function encode(shots){
  let last=0,out='';
  for(const {q,z,m} of shots){
   if(!Number.isInteger(q)||q<1||q>9||q<last||!zones.includes(z)||![0,1].includes(m))throw Error('无效的比赛出手');
   if(last!==q){out+=q;last=q}
   out+=String.fromCharCode((m?65:97)+zones.indexOf(z));
  }
  return out;
 }
 function decode(seq,mode='all'){
  const shots=[];let q=0;
  if(typeof seq!=='string'||!/^([1-9][a-lA-L]+)+$/.test(seq)||seq.length>180)throw Error('比赛顺序缺失');
  for(const c of seq){
   if(+c){if(+c<=q)throw Error('节次顺序有误');q=+c;continue}
   const z=zones[c.toLowerCase().charCodeAt(0)-97],p=points(z);
   if(mode==='all'||mode==='fg'&&p>1||mode==='free'&&p===1||mode==='three'&&p===3||mode==='last'&&q===4&&p>1)
    shots.push({q,z,p,m:Number(c===c.toUpperCase())});
  }
  return shots;
 }
 // A verified free-throw-only record may have an incomplete field log.
 // Never present that subset as the full game.
 function challenge(seq,mode){
  const shots=decode(seq,mode);
  return mode==='all'&&!shots.some(x=>x.p>1)?[]:shots;
 }
 function ftRanking(c){
  return Object.entries(c.free).filter(([,x])=>x[1]>=50&&x[2]>=5)
   .sort(([i,[m,a]],[j,[n,b]])=>n*a-m*b||b-a||Number(i)-Number(j)).map(([id])=>id);
 }
 function valid(d){
  try{
   const c=d.competition,byId=new Map([...d.players,...d.profiles].map(p=>[p.id,p]));
   const n=x=>Number.isSafeInteger(x)&&x>=0;
   if(!c||c.through!==d.through||c.games!==d.games||!n(c.qualified)||c.qualified<20||
     !Array.isArray(c.top)||c.top.length!==20||new Set(c.top.map(r=>r.id)).size!==20)return false;
   let fta=0,ftm=0;
   for(const [id,row] of Object.entries(c.free)){
    if(!byId.has(id)||!Array.isArray(row)||row.length!==3||!row.every(n)||row[0]>row[1]||row[2]>row[1]||row[1]>5000)return false;
    ftm+=row[0];fta+=row[1];
   }
   const leaders=ftRanking(c);
   if(fta!==c.fta||ftm!==c.ftm||!fta||leaders.length<20||Object.keys(c.free).length!==c.players)return false;
   const required=new Set([...leaders.slice(0,20),...Object.values(d.boards).flatMap(b=>b.leaders.map(r=>r.id))]);
   for(const [i,r] of c.top.entries()){
    if(typeof r.id!=='string'||!byId.has(r.id)||![r.score,r.efg,r.xefg,r.excess,r.shoot36,r.ftReg,r.ts].every(Number.isFinite)||
      r.score<0||r.score>100||i&&r.score>c.top[i-1].score||![r.gp,r.tpm,r.tpa,r.shots].every(n)||r.gp<15||r.shots<100||r.tpm>r.tpa)return false;
    required.add(r.id);
   }
   if(Object.keys(c.matches).length!==required.size)return false;
   for(const id of required){
    const games=c.matches[id],player=byId.get(id);
    if(!player||!Array.isArray(games)||!games.length||games.length>100||!Object.hasOwn(c.free,id))return false;
    const ids=new Set(),sums=Object.fromEntries(zones.map(z=>[z,[0,0]]));
    for(const row of games){
     if(!Array.isArray(row)||row.length!==6)return false;
     const [gid,date,team,vs,away,seq]=row;
     if(typeof gid!=='string'||!/^\d{6,12}$/.test(gid)||ids.has(gid)||typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||
        date>d.through||![team,vs].every(k=>typeof k==='string'&&Object.hasOwn(d.teams,k))||team===vs||![0,1].includes(away))return false;
     ids.add(gid);
     for(const shot of decode(seq)){sums[shot.z][0]+=shot.m;sums[shot.z][1]++}
    }
    for(const z of zones){
     const [m,a]=z==='free'?c.free[id]:player.z[z], [sm,sa]=sums[z];
     if(z==='free'?sm>m||sa>a||sa-sm>a-m:sm!==m||sa!==a)return false;
    }
   }
   return true;
  }catch{return false}
 }
 return {encode,decode,challenge,points,ftRanking,valid,modes};
})();
if(typeof module!=='undefined')module.exports=ShotLeague;

// One scorer for challenges and free throws. Only field shots reach the court.
function startLeague(state,motion){
 const ratio=(m,a)=>a?(100*m/a).toFixed(1)+'%':'—';
 const total=xs=>xs.reduce((n,x)=>n+x.m,0);
 const points=xs=>xs.reduce((n,x)=>n+x.m*x.p,0);
 const names=z=>z==='free'?'正式罚球':z==='ft'?'罚球线中投':zoneName(z);
 const targetIcon=icon('target');
 const trophy='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v6a5 5 0 0 1-10 0zm0 2H3v2q0 4 4 4m10-6h4v2q0 4-4 4m-5 3v6m-5 1h10"/></svg>';
 const pct2=n=>n.toFixed(2)+'%';
 function board(kind){
  const {data,roster,palette,portrait}=state(),c=data.competition,free=kind==='free';
  const ids=free?ShotLeague.ftRanking(c):c.top.map(r=>r.id);
  const rows=ids.slice(0,20).map((id,i)=>{
   const p=roster.get(id),r=c.top[i],[m,a,gp]=c.free[id];
   return `<button class="rankPick rankCols" data-star="${id}" style="${palette(p)}">
     <b>${i+1}</b><span class="rankName">${portrait(p)}<span>${p.cn}<small>${data.teams[p.team].code} · ${free?gp:r.gp} 场</small></span></span>
     <span>${free?m+' / '+a:ratio(r.tpm,r.tpa)}<small>${free?'罚中 / 罚球':r.tpm+' / '+r.tpa}</small></span>
     <strong>${free?pct2(100*m/a):r.score.toFixed(2)}</strong></button>`;
  }).join('');
  $('leagueBoard').innerHTML=`<div class="leagueHeading"><span>${data.season} · NBA 常规赛</span>
   <h2>${free?'正式罚球':'综合投射'} TOP 20</h2>
   <p>${free?'联盟罚球命中率 '+pct2(c.ftm*100/c.fta)+' · '+ids.length+' 人达标':c.qualified+' 人达标 · 综合评分满分 100'}</p></div>
   <details class="leagueRules"><summary>${free?'罚球榜怎么算？':'综合评分怎么算？'}</summary>
   <p>${free?'至少 5 场有罚球，累计至少 50 罚。按未舍入的罚中数 ÷ 罚球数排序，同率时出手更多者优先。正式罚球不计入罚球线中投。':'至少 15 场、300 分钟已核验比赛和 100 次中远投。按达标球员的百分位加权，校正后超预期中远投 eFG% 占 60%，每 36 分钟中远投得分占 25%，校正罚球命中率占 15%。'}</p></details>
   <div class="rankCols rankHead"><span>排名</span><span>球员 · 球队</span><span>${free?'罚中 / 次数':'三分率'}</span><span>${free?'FT%':'评分'}</span></div>
   <div id="leagueRows">${rows}</div>`;
 }
 function actions(){
  const {player:p,data}=state(),c=data.competition;
  const [m,a]=c.free[p.id]||[0,0],games=c.matches[p.id];
  const i=c.top.findIndex(v=>v.id===p.id),r=c.top[i];
  $('matchActions').innerHTML=`<button id="matchGame" ${games?'':'disabled'}>${trophy}<span>比赛挑战<small>${games?games.length+' 场可选':'暂无核验场次'}</small></span></button>
   <button id="starFT">${targetIcon}<span>罚球专项<small>${a?'FT '+ratio(m,a):'自由练习'}</small></span></button>
   ${r?'<button id="advancedStats">综合第 '+(i+1)+' · '+r.score.toFixed(2)+' 分<span>投射详情 '+icon('next')+'</span></button>':''}`;
  $('matchGame').onclick=()=>game(p);
  $('starFT').onclick=()=>free(p);
  if(r)$('advancedStats').onclick=()=>{
   dialog('综合投射 · '+p.short,`<div class="leagueHeading"><span>联盟第 ${i+1} 名 · ${r.gp} 场</span><h2>${r.score.toFixed(2)} 分</h2>
   <p>三分 ${r.tpm} / ${r.tpa}　·　真实命中率 ${pct2(r.ts)}</p></div>
   <div class="statRows">${[['中远投实际 eFG%',pct2(r.efg)],['预期 eFG%',pct2(r.xefg)],['校正后超预期 · 60%',(r.excess>0?'+':'')+r.excess.toFixed(2)+' 个百分点'],['每 36 分钟中远投 · 25%',r.shoot36.toFixed(2)+' 分'],['校正罚球率 · 15%',pct2(r.ftReg)]].map(([k,v])=>'<div><span>'+k+'</span><b>'+v+'</b></div>').join('')}</div>
   <p class="note">中远投样本 ${r.shots} 次。各指标按达标球员的百分位加权，比赛截至 ${c.through}。</p>`);
  };
 }
 function home(){
  const t=store.totals(store.rows('all','free'));
  $('freeNow').innerHTML=targetIcon+'<span>正式罚球<small>'+(t.attempted?'累计 '+t.made+' / '+t.attempted+' · '+pct(t.rate):'独立统计')+'</small></span>';
 }
 function analysis(period){
  const b=$('freeAnalysis'),t=store.totals(store.rows(period,'free'));
  b.hidden=!t.attempted;
  if(b.hidden)return;
  b.innerHTML=targetIcon+'<span>正式罚球 · FT%<small>'+t.attempted+' 罚 '+t.made+' 中 · '+t.count+' 组</small></span><b>'+pct(t.rate)+'</b>'+icon('next');
  b.onclick=()=>log(period);
 }
 function history(sid){
  const anchor=$('history').querySelector(sid?'.summary':'.pagetop');
  if(!anchor)return;
  const t=store.totals(store.rows(sid||'all','free'));
  if(sid){
   const rows=store.rows(sid,'both');
   const label=rows.find(r=>r.tags?.[0]==='比赛挑战')?.tags[1];
   if(label){
    const score=rows.reduce((v,r)=>v+r.made*ShotLeague.points(r.zoneId),0);
    const info=document.createElement('div');info.className='leagueHeading';
    info.innerHTML='<span>比赛挑战</span><h2></h2><p></p>';
    const goal=label.match(/ · \d+ \/ (\d+) 分$/);
    info.querySelector('h2').textContent=score+' 分'+(goal?' · 目标 '+goal[1]+' 分':'');
    info.querySelector('p').textContent=goal?label.slice(0,goal.index):label;
    anchor.before(info);
   }
   if(!t.attempted)return;
  }
  const b=document.createElement('button');b.className='freeSummary';b.id='freeSummary';
  b.innerHTML=targetIcon+'<span>'+(sid?'本场正式罚球':'我的罚球记录')+'<small>'+(t.attempted?t.attempted+' 罚 '+t.made+' 中 · 单独统计':'每次罚中计 1 分')+'</small></span><b>'+pct(t.rate)+'</b>'+icon('next');
  b.onclick=()=>log(sid);anchor.after(b);
  if(!sid&&t.attempted){
   const empty=$('history').querySelector('.empty h3');
   if(empty)empty.textContent='暂无运动战训练';
  }
 }
 function log(sid=null){
  const all=store.rows(sid||'all','free').sort((a,b)=>b.recordedAt.localeCompare(a.recordedAt));
  const t=store.totals(all);
  const period=CONFIG.periods.find(p=>p.key===sid);
  dialog(period?period.label+' · 正式罚球':sid?'本场正式罚球':'我的罚球记录',`<div class="leagueHeading"><span>正式罚球 · FT%</span><h2>${pct(t.rate)}</h2>
   <p>${t.attempted} 罚 ${t.made} 中 · ${all.length} 组</p></div>
   <p class="note">不计入运动战热区和命中率。混合挑战的记录可在对应场次查看。</p>
   <button class="btn full" id="newFT">开始罚球练习</button><div id="ftEntries"></div>`);
  $('newFT').onclick=()=>free();
  const mixed=new Set(store.rows().map(r=>r.sessionId));
  for(const row of all){
   const b=document.createElement('button');b.className='historyRow';b.dataset.freeId=row.id;
   b.innerHTML='<span class="grow"><strong></strong><small></small></span><b>'+row.made+' / '+row.attempted+'</b>'+icon('next');
   const label=tagList(row).join(' · ')||'正式罚球';
   b.querySelector('strong').textContent=label;
   b.querySelector('small').textContent=when(row.recordedAt,true)+' · '+ratio(row.made,row.attempted);
   b.onclick=()=>{
    if(mixed.has(row.sessionId)){closeDialog();ui.session=row.sessionId;go('history');return}
    confirmAction('删除这组罚球？',label+' · '+row.attempted+' 罚 '+row.made+' 中','删除',()=>{
     store.remove(row.id);render();log(sid);
    },true);
   };
   $('ftEntries').append(b);
  }
 }

 const options=(xs,id)=>xs.map(([value,label])=>`<button data-choice="${value}" class="${value===id?'active':''}" aria-pressed="${value===id}">${label}</button>`).join('');
 function free(p=null){
  const c=state().data.competition;
  const [m,a]=c.free[p?.id]||[0,0];
  let n=10;
  dialog('罚球专项',`<div id="freeSetup"><div class="leagueHeading"><span>${p?p.cn:'自由练习'} · 正式罚球</span><h2 id="ftGoal"></h2>
   <p>${a?'赛季 '+m+' / '+a+' · FT '+pct2(100*m/a):'每罚中一球得 1 分，单独保存'}</p></div>
   <div id="freeSizes" class="segmented">${options([[0,'自由'],[10,'10 罚'],[20,'20 罚'],[50,'50 罚']],n)}</div>
   <button class="btn primary full" id="startFT">开始罚球</button>
   <div class="between"><button class="textbtn" id="logFT">我的罚球记录</button><button class="textbtn orange" id="seeFT">罚球 TOP 20</button></div></div>`);
  function update(){
   $('ftGoal').textContent=n?(a?'目标 '+n+' 罚 '+Math.round(n*m/a)+' 中':n+' 次罚球'):'不限球数';
   for(const b of $('freeSizes').children)mark(b,Number(b.dataset.choice)===n);
  }
  update();
  $('freeSizes').onclick=e=>{const b=e.target.closest('button');if(b){n=+b.dataset.choice;update()}};
  $('startFT').onclick=()=>run({label:p?p.short+' · '+(n?n+' 罚':'自由练习'):'自由练习',limit:n,goal:n&&a?Math.round(n*m/a):null});
  $('logFT').onclick=()=>log();
  $('seeFT').onclick=()=>{closeDialog();if(ui.page!=='camp')$('toCamp').click();$('campFT').click();window.scrollTo(0,0)};
 }
 function game(p){
  const {data}=state(),games=data.competition.matches[p.id];
  if(!games)return;
  const modes=Object.entries(ShotLeague.modes).filter(([k])=>games.some(g=>ShotLeague.challenge(g[5],k).length));
  let mode=modes[0][0],id=games[0][0],queue,chosen;
  dialog('比赛挑战 · '+p.short,`<div id="gameSetup"><div id="gameModes" class="segmented">${options(modes,mode)}</div>
    <select aria-label="选择比赛" id="gameSelect"></select>
    <div class="leagueHeading" id="gameTarget"></div><div id="gameOrder" class="shotOrder"></div>
    <p class="note">按原场次的出手顺序挑战。数字为分值，橙色为球员命中。正式罚球单独统计。</p>
    <button class="btn full primary" id="startGame">开始挑战</button></div>`);
  function update(){
   for(const b of $('gameModes').children)mark(b,b.dataset.choice===mode);
   const available=games.filter(g=>ShotLeague.challenge(g[5],mode).length);
   chosen=available.find(g=>g[0]===id)||available[0];id=chosen[0];
   const select=$('gameSelect');select.replaceChildren();
   for(const [gid,date,team,vs,away] of available)select.add(new Option(date+'　'+team+(away?' @ ':' vs ')+vs,gid));
   select.value=id;queue=ShotLeague.challenge(chosen[5],mode);
   const ft=queue.filter(x=>x.p===1).length;
   $('gameTarget').innerHTML=`<span>${p.short} · ${ShotLeague.modes[mode]}</span><h2>目标 ${points(queue)} 分</h2>
    <p>${queue.length} 球 · 命中 ${total(queue)} 球${ft?' · 含 '+ft+' 罚':''}</p>`;
   $('gameOrder').innerHTML=queue.map(s=>'<i class="'+(s.m?'made':'')+'" title="第 '+s.q+' 节 · '+names(s.z)+'">'+s.p+'</i>').join('');
   $('startGame').textContent='开始挑战 · '+names(queue[0].z)+'起手';
  }
  $('gameModes').onclick=e=>{const b=e.target.closest('button');if(b){mode=b.dataset.choice;update()}};
  $('gameSelect').onchange=e=>{id=e.target.value;update()};
  $('startGame').onclick=()=>run({label:p.short+' · '+chosen[1]+' 对 '+chosen[3]+' · '+ShotLeague.modes[mode],queue,limit:queue.length,goal:points(queue)});
  update();
 }
 function run({label,queue,limit,goal}){
  if(!store.ready||recBusy())return notify('请先回到个人资料库并结束拍摄。');
  const key=store.key,started=Date.now(),results=[];
  let saved=false;
  dialog(queue?'比赛挑战':'正式罚球',`<div id="seriesRun">
   <div class="leagueHeading" role="status"><span>${label}</span><h2 id="seriesNext"></h2><p id="seriesScore"></p>
   <div class="runBar"><i></i></div></div><div id="seriesTrail" class="shotOrder"></div>
   <div class="seriesKeys"><button id="seriesHit">${icon('check')}命中</button><button id="seriesMiss">${icon('close')}未中</button></div>
   <div class="between"><button id="seriesUndo" class="textbtn">撤销上一球</button><button id="seriesSave" class="btn primary">保存本组</button></div>
   <button class="textbtn" id="seriesExit">退出</button></div>
   <div id="seriesConfirm" hidden><h3>放弃本组记录？</h3><p class="note">已记录的出手还未保存。</p><div class="actions"><button class="btn primary" id="seriesKeep">继续记录</button><button class="btn danger" id="seriesDrop">放弃本组</button></div></div>`);
  const box=$('seriesRun');
  window.studio?.music.attach(box);
  function paint(){
   const n=results.length,done=n===(limit||CONFIG.maxAttempts),next=queue?.[n],score=points(results);
   const finish=goal==null?'已完成':(score===goal?'追平目标':score>goal?'超出目标 '+(score-goal)+' 分':'还差 '+(goal-score)+' 分');
   box.dataset.dirty=n?'yes':'no';
   $('seriesNext').textContent=done?finish:next?'第 '+next.q+' 节 · '+names(next.z)+' · '+next.p+' 分':n+' 罚 '+total(results)+' 中';
   $('seriesScore').textContent=(queue?n+' / '+limit+' 球 · '+score+' 分':ratio(total(results),n)+(limit?' · 共 '+limit+' 罚':''))+(goal==null?'':' · 目标 '+goal+' 分');
   box.querySelector('.runBar').hidden=!limit;
   box.querySelector('.runBar i').style.width=(limit?100*n/limit:0)+'%';
   const trail=$('seriesTrail');
   trail.innerHTML=results.slice(-10).map(x=>'<i class="'+(x.m?'made':'')+'">'+(x.m?'✓':'×')+'</i>').join('');
   motion.score(trail.lastElementChild);
   $('seriesUndo').disabled=!n;
   $('seriesHit').disabled=$('seriesMiss').disabled=done;
   $('seriesSave').disabled=!n||!!queue&&!done;
   $('seriesSave').textContent=queue?'保存挑战':'保存本组';
  }
  function shot(m){
   if(saved||results.length>=(limit||CONFIG.maxAttempts))return;
   results.push({...queue?.[results.length]||{p:1,z:'free'},m});paint();
   if(typeof nativeSend==='function')nativeSend('selection');
  }
  $('seriesHit').onclick=()=>shot(1);$('seriesMiss').onclick=()=>shot(0);
  $('seriesUndo').onclick=()=>{results.pop();paint()};
  $('seriesExit').onclick=()=>{
   if(!results.length)return closeDialog();
   box.hidden=true;$('seriesConfirm').hidden=false;$('seriesKeep').focus();
  };
  $('seriesKeep').onclick=()=>{box.hidden=false;$('seriesConfirm').hidden=true;$('seriesUndo').focus()};
  $('seriesDrop').onclick=closeDialog;
  $('seriesSave').onclick=()=>attempt(()=>{
   if(saved||!results.length||queue&&results.length!==limit)return;
   if(store.key!==key||!store.ready||recBusy())throw Error('训练环境已改变，请核对账号与录像状态。');
   const sid=store.saveSeries(started,label+(queue?' · '+points(results)+' / '+goal+' 分':''),results,!!queue);
   saved=true;closeDialog();
   const f=results.filter(x=>x.p===1);
   if(f.length===results.length){render();log()}
   else{ui.session=sid;go('history')}
   notify('已保存'+(f.length?' · 罚球 '+total(f)+' / '+f.length:''));
  });
  paint();
 }
 return {actions,analysis,board,free,history,home,log};
}
