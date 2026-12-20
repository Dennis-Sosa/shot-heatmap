'use strict';
// The server keeps the original detection. Reviewed values are a separate layer.
function scoredShots(doc){
 return doc.shots.map((raw,index)=>({
  ...raw, number:index+1, attempted:1, original:raw.made,
  made:Number(raw.review?.made??raw.made), zoneId:raw.review?.zoneId??raw.zoneId,
  excluded:!!raw.review?.excluded, pending:raw.unmatched||(!raw.review&&raw.confidence<.65)
 }));
}
function trainingReport(doc,db){
 const all=scoredShots(doc), rows=all.filter(s=>!s.excluded);
 const totals=db.totals(rows), zones=db.zones(rows);
 let streak=0,best=0,run=0,drought=0;
 for(const r of rows){
  streak=r.made?streak+1:0;run=r.made?0:run+1;
  best=Math.max(best,streak);drought=Math.max(drought,run);
 }
 const n=Math.floor(rows.length/2);
 const split=n>=5?[db.totals(rows.slice(0,n)),db.totals(rows.slice(-n))]:null;
 const ranked=zones.filter(z=>z.attempted>=10).sort((a,b)=>a.rate-b.rate||b.attempted-a.attempted);
 const attempts=zones.filter(z=>z.attempted).sort((a,b)=>b.attempted-a.attempted);
 const weak=ranked[0],strong=ranked.at(-1);
 const threes=db.totals(rows.filter(r=>['lc','rc','lw','top','rw'].includes(r.zoneId)));
 const misses=attempts.slice().sort((a,b)=>(b.attempted-b.made)-(a.attempted-a.made))[0];
 return {all,rows,totals,zones,best,drought,split,weak,strong,attempts,threes,misses,
   pending:all.filter(r=>r.pending).length};
}

function mergeReview(db,now,doc,plan=[]){
 const sid=doc.sessionId, rows=scoredShots(doc), stamp=new Date(now).toISOString();
 const existing=db.shots.filter(r=>r.sessionId===sid);
 const index=new Map(db.shots.map(r=>[r.id,r]));
 const ids=new Set(rows.map(r=>r.id));
 const session=db.sessions.find(s=>s.id===sid);
 if(session?.deletedAt)throw Error('这场训练已删除，未恢复任何记录。');
 if(doc.state!=='ready'||rows.some(r=>r.pending))throw Error('请先完成判球和低置信度复核。');
 if(existing.some(r=>!r.deletedAt&&(!ids.has(r.id)||!r.tags?.includes('AI 判球')||r.attempted!==1)))
  throw Error('本场已有其他记分。为避免重复计入，已保留原记录，录像报告仍可查看。');
 if(!session){
  const start=Math.min(...doc.clips.map(c=>c.startedAt-c.trainingElapsedMs));
  const end=Math.max(...doc.clips.map(c=>c.startedAt+c.durationMs));
  db.sessions.push({id:sid,startedAt:new Date(start).toISOString(),endedAt:new Date(end).toISOString(),
    createdAt:new Date(start).toISOString(),updatedAt:stamp,deletedAt:null,runningSince:null,
    elapsedMs:Math.max(...doc.clips.map(c=>c.trainingElapsedMs+c.durationMs))});
 }
 for(const s of rows){
  const row=index.get(s.id);
  if(row && (row.sessionId!==sid || !row.tags?.includes('AI 判球')))
   throw Error('发现同编号的其他记录，未覆盖原数据。');
  if(row?.deletedAt&&!row.tags.includes('复核排除')){
   if(!s.excluded)throw Error('有投篮已从历史删除，请在复核页排除后再同步。');
   continue;
  }
  if(s.excluded){
   if(row&&!row.deletedAt)Object.assign(row,{deletedAt:stamp,updatedAt:stamp,tags:['AI 判球','复核排除']});
   continue;
  }
  const fields={attempted:1,made:s.made,zoneId:s.zoneId,deletedAt:null,
   tags:['AI 判球',...plan,'第'+s.segment+'段',s.timeSec.toFixed(3)+'秒',s.original===null?'人工补录':s.review?'人工复核':'自动判定']};
  if(!row)db.shots.push({id:s.id,sessionId:sid,createdAt:new Date(s.absoluteMs).toISOString(),
   recordedAt:new Date(s.absoluteMs).toISOString(),elapsedMs:s.elapsedMs,rpe:null,updatedAt:stamp,...fields});
  else if(row.deletedAt||row.made!==s.made||row.zoneId!==s.zoneId||row.tags.at(-1)!==fields.tags.at(-1))
   Object.assign(row,fields,{updatedAt:stamp});
 }
}

function startReview(){
 const root=$('aiPanel'), video=$('aiVideo'), picker=$('aiSessions');
 const states={queued:'排队中',running:'分析中',ready:'已完成',failed:'分析失败'};
 const owner=()=>canUpload()&&cloud.access==='allowed'?cloud.user.id:null;
 const note=(text,bad=false)=>{$('aiNote').textContent=text;$('aiNote').classList.toggle('danger',bad)};
 let doc=null,report=null,selected=null,uid=null,filter='',zone='',timer,gen=0,playing=0,busy=false;
 let segment=null,limit=null,points=null,follow=null;
 let capacity=null;
 function setCapacity(value){
  capacity=value;
  const enabled=value?.enabled&&value.remaining>0;
  $('aiEnabled').disabled=!enabled;
  if(!enabled)$('aiEnabled').checked=false;
  $('aiQuota').textContent=enabled?'剩余 '+value.remaining+' 次。录制前勾选，录像会在约 '+Math.min(29,value.maxMs/1000)+' 秒自动停止。':
   value?.enabled?'试跑次数已用完，仍可上传及复核。':'自动判球尚未启用，仍可正常录像上传。';
  $('aiRetry').disabled=!enabled;
  $('aiMark').disabled=!enabled;
 }
 function eligible(clip){
  return capacity?.enabled&&capacity.remaining>0&&clip.startedAt>=capacity.since&&clip.durationMs<=capacity.maxMs;
 }
 const valid=(g,u)=>gen===g&&owner()===u&&u===uid;
 const options=CONFIG.zones.map(z=>new Option(z.name,z.id));
 $('aiZone').replaceChildren(...options);
 function stop(){
  playing++;limit=null;segment=null;points=null;follow=null;
  video.pause();video.removeAttribute('src');video.load();
  $('aiPlayer').hidden=true;$('aiCalibrate').hidden=true;$('aiDots').replaceChildren();
 }
 function reset(){
  gen++;clearTimeout(timer);stop();if(busy)lock(false);uid=null;doc=null;report=null;selected=null;
  filter=zone='';picker.replaceChildren();$('aiDetails').hidden=true;
  for(const id of ['aiSummary','aiAdvice','aiList','aiCourt','aiInfo','aiIssues','aiZoneDetails','aiStatus','aiUsage'])$(id).replaceChildren();
  $('aiFilter').value='';$('aiSessions').disabled=false;picker.hidden=true;$('aiRefresh').disabled=false;
  $('aiSegments').replaceChildren();$('aiPlayNote').textContent='';
  setCapacity(null);
  note('登录有录像权限的账号后，可查看云端判球记录。');
 }
 const api=async(route,body={},u=uid)=>{
  if(!u||u!==owner())throw Error('请先登录录像账号。');
  const result=await uploadAPI('analysis/'+route,u,body,AbortSignal.timeout(25000));
  if(result.owner!==u||owner()!==u)throw Error('账号已变化，请重新打开。');
  return result;
 };
 function later(){
  clearTimeout(timer);
  if(ui.page==='video'&&uid&&!document.hidden)
   timer=setTimeout(()=>refresh(picker.value,true),doc&&['queued','running'].includes(doc.state)?12000:90000);
 }
 async function refresh(wanted='',quiet=false){
  if(busy)return;
  const u=owner();
  if(uid&&uid!==u)reset();
  if(!u){note(cloud.user?'正在核对录像权限。仅已授权账号可分析。':'登录有录像权限的账号后，可查看云端判球记录。');return}
  uid=u;
  if(!cloud.analysisAvailable&&!capacity){
   const check=await uploadAPI('storage-check',u,{},AbortSignal.timeout(12000)).catch(()=>null);
   if(owner()!==u)return;
   if(!check?.capacity){note('原上传服务已连接，云端判球正在配置。');return}
   setCapacity(check.capacity);
  }
  const g=++gen;clearTimeout(timer);
  if(!quiet)note('正在读取云端训练…');
  if(wanted&&doc?.sessionId!==wanted){stop();$('aiDetails').hidden=true;doc=null}
  try{
   const list=[];let cursor;
   do{
    const page=await api('list',{cursor},u);
    if(!valid(g,u))return;
    setCapacity(page.capacity);list.push(...page.sessions);cursor=page.cursor;
   }while(cursor);
   list.sort((a,b)=>b.startedAt-a.startedAt);
   const id=list.find(x=>x.sessionId===(wanted||picker.value))?.sessionId||list[0]?.sessionId;
   picker.replaceChildren(...list.map(x=>new Option(when(+x.startedAt,true)+' · '+x.count+' 段 · '+states[x.state],x.sessionId)));
   picker.hidden=!id;
   if(wanted&&wanted!==id){
    stop();doc=null;picker.selectedIndex=-1;$('aiDetails').hidden=true;
    note('没有找到本场判球记录，请刷新或选择其他场次。');return;
   }
   if(!id){
    stop();doc=null;$('aiDetails').hidden=true;
    note('还没有云端判球记录。录制前勾选授权，上传后将在这里显示结果。');return;
   }
   picker.value=id;
   const next=await api('report',{sessionId:id},u);
   if(!valid(g,u))return;
   if(doc?.sessionId!==id){stop();filter=zone='';selected=null;$('aiFilter').value=''}
   if(next.revision!==doc?.revision||!quiet){doc=next;paint()}
   else status();
  }catch(e){if(valid(g,u))note('读取失败 · '+uploadError(e),true)}
  finally{if(valid(g,u))later()}
 }
 function status(){
  const text={queued:'已在云端排队。分析设备在线时会自动领取任务。',running:'正在分析投篮轨迹，可关闭页面，稍后回来查看。',
   failed:'分析未完成。请检查录像或重新分析。',ready:(doc.clips.some(c=>c.status==='failed')?'部分判球未完成':'判球完成')+' · '+doc.clips.length+' 段 · '+(doc.model||'')};
  note(text[doc.state],doc.state==='failed');
  const opt=picker.selectedOptions[0];
  if(opt)opt.textContent=when(doc.clips[0].startedAt,true)+' · '+doc.clips.length+' 段 · '+states[doc.state];
 }
 const current=()=>report.all.find(s=>s.id===selected);
 const rate=r=>r.attempted?r.made+'/'+r.attempted+' · '+pct(r.rate):'暂无出手';
 function paint(){
  status();
  const waiting=['queued','running'].includes(doc.state);
  $('aiDetails').hidden=waiting;
  if(waiting){stop();return}
  report=trainingReport(doc,store);
  const {all,rows,totals:t,zones,best,drought,weak,strong,split,threes,attempts,misses,pending}=report;
  const gaps=doc.clips.filter((c,i)=>c.segmentIndex!==(doc.clips[i-1]?.segmentIndex||0)+1);
  const reasons={budget:'试跑次数已用完，未发起推理',quota:'API 额度不足或请求受限',access:'模型访问未获授权',
   coverage:'无法核实全段画面覆盖，请回看并补录',changed:'原片已变化，分析已停止',timeout:'推理超时，未自动重试',
   invalid:'判球结果不完整，请手动复核',provider:'服务请求失败，未自动重试'};
  const issues=doc.errors.map(e=>'第 '+e.segment+' 段 · '+(reasons[e.code]||'请回放检查'));
  const usage=doc.clips.filter(c=>Number.isFinite(c.usage?.input)&&Number.isFinite(c.usage?.output));
  $('aiUsage').textContent=usage.length?'API 用量 · 输入 '+usage.reduce((n,c)=>n+c.usage.input,0)+' / 输出 '+usage.reduce((n,c)=>n+c.usage.output,0)+' tokens':'';
  if(gaps.length)issues.push('云端段号不连续，报告只统计已分析的部分');
  if(!all.length&&!issues.length)issues.push('没有识别到出手，请回看整段录像并补录。');
  $('aiIssues').textContent=issues.join('。');
  $('aiSummary').innerHTML=[[pct(t.rate),'命中率'],[t.made+'/'+t.attempted,'命中 / 出手'],[best,'最长连中'],[pending,'待复核']]
    .map(([n,l])=>'<div><b>'+n+'</b><span>'+l+'</span></div>').join('');
  drawCourt('aiCourt',zones,zone);
  detail();
  const advice=[];
  if(rows.length){
   advice.push('三分 '+rate(threes)+'。最长连续未中 '+drought+' 球。');
   if(split){
    const delta=split[1].rate-split[0].rate;
    advice.push('前后各 '+split[0].attempted+' 投分别为 '+pct(split[0].rate)+' 和 '+pct(split[1].rate)+'，'+
     (delta?'后段'+(delta>0?'提高':'下降')+Number(Math.abs(delta).toFixed(1))+' 个百分点。':'两段持平。'));
   }
   if(strong&&strong.rate>weak.rate)advice.push('表现最佳为'+strong.name+'（'+rate(strong)+'），'+weak.name+'为 '+rate(weak)+'。仅比较至少 10 投的区域。');
   if(misses.attempted>misses.made)advice.push(misses.name+'有 '+(misses.attempted-misses.made)+' 次未中，可优先回看。');
   const target=weak||attempts[0];
   advice.push((weak?'':'各区样本不足 10 投，暂不排名。')+'下次在'+target.name+'做 3 组定点投篮，每组 10 球，逐组记录命中数，和本次 '+pct(target.rate)+' 对照。');
  }
  $('aiAdvice').replaceChildren(...advice.map(text=>{const p=document.createElement('p');p.textContent=text;return p}));
  $('aiSegments').replaceChildren(...doc.clips.map(c=>new Option('第 '+c.segmentIndex+' 段 · '+duration(c.durationMs),c.segmentIndex)));
  if(segment)$('aiSegments').value=segment;
  $('aiSave').disabled=!!pending||doc.state!=='ready'||!all.length||(!rows.length&&!all.some(s=>s.saved));
  const local=new Map(store.rows(doc.sessionId).map(r=>[r.id,r]));
  const synced=all.length&&all.every(s=>s.saved&&(s.excluded?!local.has(s.id):
    local.get(s.id)?.zoneId===s.zoneId&&local.get(s.id)?.made===s.made));
  $('aiStatus').textContent=pending?'有 '+pending+' 球待复核。请选择命中、未中或排除。':
    synced?'已同步到训练历史 · '+rows.length+' 投。再次改判后请重新同步。':
    '已排除 '+(all.length-rows.length)+' 球。改判保存在云端，确认后同步到训练历史。';
  if(!current())selected=(all.find(s=>s.pending)||all[0])?.id;
  paintList();paintDecision();
 }
 function detail(){
  const z=report.zones.find(z=>z.id===zone);
  window.studio?.aiLinks(doc.sessionId,zone||report.weak?.id||report.misses?.id);
  $('aiZoneDetails').textContent=z?z.name+' · '+rate(z)+'　再点一次查看全部':'点选热区查看该区出手';
 }
 function filtered(){
  return report.all.filter(s=>(!zone||zone===s.zoneId)&&(!filter||(
    filter==='pending'?s.pending:filter==='excluded'?s.excluded:!s.excluded&&s.made===Number(filter))));
 }
 function paintList(){
  const entries=filtered();
  const list=$('aiList');
  list.replaceChildren(...entries.map(s=>{
   const b=document.createElement('button');b.type='button';b.dataset.shot=s.id;
   b.setAttribute('aria-pressed',String(s.id===selected));
   b.className=s.excluded?'skip':s.pending?'check':s.made?'hit':'miss';
   b.textContent=s.number+' '+(s.excluded?'排除':s.pending?'待核':s.made?'中':'失');
   b.title=zoneName(s.zoneId)+' · 第 '+s.segment+' 段 '+s.timeSec.toFixed(1)+' 秒';
   return b;
  }));
  if(!entries.length)list.textContent='此范围没有出手';
 }
 function paintDecision(){
  const s=current();
  $('aiDecision').hidden=!s;
  if(!s)return;
  $('aiZone').value=s.zoneId;
  $('aiInfo').textContent='第 '+s.number+' 球 · 第 '+s.segment+' 段 '+duration(s.timeSec*1000)+' · '+
    (s.original===null?'人工补录':'AI '+(s.original?'命中':'未中')+' · 置信度 '+Math.round(s.confidence*100)+'%')+
    (s.excluded?' · 已排除':s.review?' · 已改为'+(s.made?'命中':'未中'):'');
  $('aiExclude').textContent=s.excluded?'恢复':'排除';
  $('aiMade').setAttribute('aria-pressed',String(!s.excluded&&!!s.made));
  $('aiMiss').setAttribute('aria-pressed',String(!s.excluded&&!s.made));
 }
 function choose(s,watch=true){
  if(!s){selected=null;paintDecision();return}
  selected=s.id;paintList();paintDecision();
  if(watch)replay(s);
 }
 $('aiCourt').onclick=e=>{
  const id=e.target.closest('[data-zone]')?.dataset.zone;
  if(!id)return;
  zone=zone===id?'':id;
  drawCourt('aiCourt',report.zones,zone);detail();paintList();choose(filtered()[0],false);
 };
 $('aiFilter').onchange=e=>{filter=e.target.value;paintList();choose(filtered()[0],false)};
 $('aiList').onclick=e=>choose(report.all.find(s=>s.id===e.target.closest('[data-shot]')?.dataset.shot));

 async function play(part,from=0,to=null,continuation=null){
  stop();
  const u=uid,token=playing,id=doc.sessionId;
  $('aiPlayer').hidden=false;$('aiPlayNote').textContent='正在打开第 '+part+' 段…';
  try{
   const {url}=await api('play',{sessionId:id,segment:part},u);
   if(token!==playing||u!==owner()||doc?.sessionId!==id)return;
   if(!/^https:\/\/[a-z0-9.-]+\.r2\.cloudflarestorage\.com\//.test(url))throw Error('播放地址异常');
   segment=part;$('aiSegments').value=part;
   limit=to;follow=continuation;
   video.onloadedmetadata=async()=>{
    if(token!==playing)return;
    video.currentTime=from;
    $('aiPlayNote').textContent='第 '+part+' 段 · '+(to?'逐球回放':'整段回放')+' · 暂停后可补录';
    try{await video.play()}catch{if(token===playing)$('aiPlayNote').textContent='请点视频播放键继续。'}
   };
   video.onerror=()=>{if(token===playing)$('aiPlayNote').textContent='链接可能过期或格式不支持，请重新点回看。'};
   video.src=url;video.load();
  }catch(e){if(token===playing)$('aiPlayNote').textContent=uploadError(e)}
 }
 function replay(s){
  if(!s)return;
  const clip=doc.clips.find(c=>c.segmentIndex===s.segment);
  const next=doc.clips.find(c=>c.segmentIndex===s.segment+1);
  const end=Math.max(s.timeSec+2,s.frameSegment===s.segment?s.frameSec+1.5:0);
  const cross=next&&!clip.interrupted&&Math.abs(next.startedAt-clip.startedAt-clip.durationMs)<650&&
   (s.frameSegment===next.segmentIndex||end>clip.durationMs/1000);
  play(s.segment,Math.max(0,s.timeSec-2.5),cross?null:end,cross?{part:next.segmentIndex,to:s.frameSegment===next.segmentIndex?s.frameSec+1.5:2}:null);
 }
 video.ontimeupdate=()=>{if(limit!==null&&video.currentTime>=limit){limit=null;video.pause()}};
 video.onended=()=>{if(follow)play(follow.part,0,follow.to)};
 $('aiReplay').onclick=()=>replay(current());
 $('aiWhole').onclick=()=>play(+$('aiSegments').value);
 $('aiPrev').onclick=()=>step(-1);
 $('aiNext').onclick=()=>step(1);
 function step(d){
  const list=filtered();if(!list.length)return;
  const i=list.findIndex(s=>s.id===selected);
  choose(list[(i+d+list.length)%list.length]);
 }
 function lock(value){
  busy=value;
  for(const b of root.querySelectorAll('button,select')){
   if(value){b.dataset.disabled=String(b.disabled);b.disabled=true}
   else if(b.dataset.disabled!==undefined){b.disabled=b.dataset.disabled==='true';delete b.dataset.disabled}
  }
 }
 async function guarded(fn){
  if(busy||!doc||uid!==owner())return;
  clearTimeout(timer);lock(true);
  const g=++gen,u=uid;
  try{
   const result=await fn(doc,u,()=>valid(g,u));
   if(!valid(g,u))return;
   lock(false);
   if(result){doc=result;paint();if(doc.state==='queued')setCapacity({...capacity,remaining:0})}
  }catch(e){
   if(valid(g,u)){note(uploadError(e),true);notify(uploadError(e))}
  }finally{if(valid(g,u)){if(busy)lock(false);later()}}
 }
 function edit(data){
  return guarded((d,u)=>api('edit',{sessionId:d.sessionId,revision:d.revision,...data},u));
 }
 function review(made,excluded=false){
  const s=current();if(!s)return;
  edit({action:'review',id:s.id,zoneId:$('aiZone').value,made,excluded});
 }
 $('aiMade').onclick=()=>review(true);
 $('aiMiss').onclick=()=>review(false);
 $('aiExclude').onclick=()=>review(!!current().made,!current().excluded);
 $('aiZone').onchange=()=>{
  if(current().pending){notify('请继续确认命中或未中，以保存区域。');return}
  review(!!current().made,current().excluded);
 };
 $('aiAdd').onclick=()=>{
  if(!segment||!video.readyState)return notify('请先播放录像并暂停在出手时刻。');
  video.pause();
  const timeSec=+video.currentTime.toFixed(3),clip=doc.clips.find(c=>c.segmentIndex===segment);
  const zone=clip.zones.filter(z=>z.offsetSec<=timeSec).at(-1).zoneId;
  const rev=doc.revision;
  dialog('补录一次投篮','<p>第 '+segment+' 段 · '+timeSec.toFixed(2)+' 秒</p><select id="aiNewZone" aria-label="补录区域"></select><div class="actions"><button class="btn primary" id="addHit">命中</button><button class="btn" id="addMiss">未中</button></div>');
  $('aiNewZone').replaceChildren(...CONFIG.zones.map(z=>new Option(z.name,z.id)));$('aiNewZone').value=zone;
  for(const id of ['addHit','addMiss'])$(id).onclick=()=>{
   const zoneId=$('aiNewZone').value;closeDialog();
   if(doc?.revision===rev)edit({action:'add',segment,timeSec,zoneId,made:id==='addHit'});
  };
 };
 $('aiRetry').onclick=()=>{
  const segment=+$('aiSegments').value;
  confirmAction('重新分析第 '+segment+' 段？','再次将本段视频发送到 OpenAI 进行判球。消耗 1 次 API 调用，按用量计费。','同意并重试',()=>edit({action:'retry',segment,consent:'astra-v1'}));
 };
 $('aiMark').onclick=()=>{
  if(!video.videoWidth)return notify('请等待视频载入。');
  video.pause();points=[];$('aiCalibrate').hidden=false;$('aiDots').replaceChildren();
  $('aiPlayNote').textContent='依次点篮圈的左端和右端。此标定将用于当前片段。';
 };
 $('aiCalibrate').onclick=e=>{
  const r=video.getBoundingClientRect();
  const s=Math.min(r.width/video.videoWidth,r.height/video.videoHeight);
  const w=s*video.videoWidth,h=s*video.videoHeight;
  const x=(e.clientX-r.x-(r.width-w)/2)/w,y=(e.clientY-r.y-(r.height-h)/2)/h;
  if(x<0||x>1||y<0||y>1)return;
  points.push([x,y]);
  const mark=document.createElement('i');
  mark.style.left=(e.clientX-r.x)+'px';mark.style.top=(e.clientY-r.y)+'px';$('aiDots').append(mark);
  if(points.length===2){
   $('aiCalibrate').hidden=true;
   const [[a,b],[c,d]]=points;
   if(Math.abs(a-c)<.008)return notify('两点太近，请重新标定。');
   const rim=[(a+c)/2,(b+d)/2,Math.abs(c-a)];
   confirmAction('使用新的篮圈位置？','再次将本段发送到 OpenAI，消耗 1 次 API 调用。重新判球后请核对改判。','同意并重试',()=>edit({action:'retry',segment,consent:'astra-v1',rim}));
  }
 };
 $('aiClose').onclick=stop;
 $('aiSave').onclick=()=>{
  const rev=doc.revision;
  const partial=doc.errors.length||doc.clips.some((c,i)=>c.segmentIndex!==i+1);
  confirmAction('同步到当前账号？',(partial?'部分片段缺失或分析异常。':'')+
   '将已选的 '+report.rows.length+' 投同步到这场训练。重复同步会更新同一球，排除的球不计入统计。', '确认同步',()=>{
    if(doc?.revision!==rev)return notify('报告有变化，请重新确认。');
    guarded(async(d,u,still)=>{
     if(!await cloud.sync()||!still())throw Error('请等待账号完成同步，再试一次。');
     const fresh=await api('report',{sessionId:d.sessionId},u);
     if(!still()||fresh.revision!==rev)throw Error('报告已变化，请刷新后再确认。');
     store.applyReview(d);render();
     if(!await cloud.sync()||!still()||cloud.pending)throw Error('已保存本机，云同步尚未完成，请联网后重试。');
     const next=await api('edit',{sessionId:d.sessionId,revision:rev,action:'saved'},u);
     if(still())notify('已同步到原账号，可在训练历史查看。');
     return next;
    });
   });
 };
 $('aiRefresh').onclick=()=>refresh(picker.value);
 picker.onchange=()=>refresh(picker.value);
 $('aiExport').onclick=()=>{
  const {rows,totals,zones,best,drought,split,threes,pending}=report;
  const lines=['投篮训练报告　'+when(doc.clips[0].startedAt,true),'命中 / 出手　'+rate(totals),
   '最长连中 '+best+' 球 · 最长未中 '+drought+' 球 · 待复核 '+pending+' 球',
   $('aiIssues').textContent,$('aiAdvice').innerText,'','投篮热区',
   ...zones.filter(z=>z.attempted).map(z=>z.name+'　'+rate(z)),'','逐球记录',
   ...rows.map(s=>'第 '+s.segment+' 段 '+s.timeSec.toFixed(2)+' 秒　'+zoneName(s.zoneId)+'　'+(s.made?'命中':'未中')+(s.pending?'　待复核':s.review?'　人工确认':''))];
  downloadBlob(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}),'训练报告-'+localDate(doc.clips[0].startedAt)+'.txt');
 };
 async function open(id,shotId){
  if(window.studio&&!studio.tab('review'))return;
  if(ui.page!=='video')go('video');
  await refresh(id);
  if(shotId&&id===doc?.sessionId&&report){
   filter=zone='';$('aiFilter').value='';paint();
   choose(report.all.find(s=>s.id===shotId),false);
  }
  root.scrollIntoView({block:'start'});
 }
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&ui.page==='video')refresh(picker.value,true)});
 window.addEventListener('online',()=>{if(ui.page==='video')refresh(picker.value)});
 reset();
 return {reset,refresh,open,eligible,setCapacity,leave(){clearTimeout(timer);stop()},get busy(){return busy}};
}
