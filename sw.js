'use strict';
/* 每次发布同步修改 index.html 与这里的版本号。仅托管本应用的公开静态内容。 */
const RELEASE='5.4.0';
const base=self.registration.scope;
const prefix='shot-heatmap:'+new URL(base).pathname+':';
const current=prefix+RELEASE;
const here=path=>new URL(path,base).href;
const index=here('index.html');
const core=['index.html','review.js','studio.css','camp.js','league.js','music.js','studio.js','manifest.webmanifest','icons/180.png','icons/192.png','icons/512.png','icons/maskable.png','icons/ball.svg','qr.png'].map(here);
// 第三方资源锁定版本及完整性。网络受限时只影响云服务或图表，训练页仍可安装。
const vendors=new Map([
 ['https://cdn.jsdelivr.net/npm/chart.js@4.5.1/dist/chart.umd.min.js','sha384-jb8JQMbMoBUzgWatfe6COACi2ljcDdZQ2OxczGA3bGNeWe+6DChMTBJemed7ZnvJ'],
 ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/dist/umd/supabase.js','sha384-FwcSWLQVADltHPNUvAcFYVAWQOxfo21+ooyn1d4/w2k41CctUzs4Fn9o3nO11RE7']
]);
async function publicFile(url,integrity=''){
 const ctl=new AbortController(),t=setTimeout(()=>ctl.abort(),integrity?4500:16000);
 try{
  const r=await fetch(url,{cache:'no-store',credentials:'omit',mode:'cors',integrity,redirect:'error',referrerPolicy:'no-referrer',signal:ctl.signal});
  if(!r.ok||r.status!==200)throw Error('静态文件下载失败');
  if(url===index&&!(await r.clone().text()).includes('<meta name="app-version" content="'+RELEASE+'">'))throw Error('发布版本不一致');
  if(url.endsWith('.png')&&!r.headers.get('Content-Type')?.startsWith('image/png'))throw Error('图标无效');
  if(url.endsWith('.webmanifest')&&!(await r.clone().json()).icons?.length)throw Error('清单无效');
  return r;
 }finally{clearTimeout(t)}
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(current);
 const install=async url=>cache.put(url,await publicFile(url,vendors.get(url)));
 await Promise.all([...core.map(install),...[...vendors.keys()].map(url=>install(url).catch(()=>{}))]);
 // 保留旧版本控制权，等全部窗口关闭，或在空闲时由唯一窗口请求切换。
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==current)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('message',event=>{
 if(!event.source?.url.startsWith(base))return;
 if(event.data==='STATUS')event.waitUntil((async()=>{
  const cache=await caches.open(current);
  const ready=(await Promise.all(core.map(u=>cache.match(u)))).every(Boolean);
  event.ports[0]?.postMessage({release:RELEASE,ready});
 })());
 if(event.data==='APPLY')event.waitUntil((async()=>{
  const others=(await self.clients.matchAll({includeUncontrolled:true,type:'window'})).some(c=>c.url.startsWith(base)&&c.id!==event.source.id);
  event.ports[0]?.postMessage({others});
  if(!others)await self.skipWaiting();
 })());
});
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET'||req.headers.has('Authorization')||req.headers.has('Range'))return;
 const url=new URL(req.url);
 const home=url.origin+url.pathname;
 // 不拦截认证回跳、云数据、各类 API、录像或签名网址。缓存键不携带用户参数。
 const nav=req.mode==='navigate'&&(home===base||home===index)&&(!url.search||/^\?v=[\w.-]{1,64}$/.test(url.search));
 const key=nav?index:req.url;
 const cdn=vendors.has(key);
 if((!nav&&!core.includes(key)&&!cdn)||(cdn&&req.destination!=='script'))return;
 event.respondWith((async()=>{
  const cache=await caches.open(current);
  const saved=await cache.match(key);
  if(saved)return saved;
  try{
   const r=await publicFile(key,vendors.get(key));
   try{await cache.put(key,r.clone())}catch{}
   return r;
  }catch{
   if(nav)return fetch(req);
   return Response.error();
  }
 })());
});
