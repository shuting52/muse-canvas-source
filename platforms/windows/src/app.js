'use strict';
const $=s=>document.querySelector(s);
const TYPES={text:{n:'文本',c:'#38bdf8',i:'📝'},image:{n:'图片',c:'#f472b6',i:'🖼️'},video:{n:'视频',c:'#a855f7',i:'🎬'},audio:{n:'音频',c:'#34d399',i:'🎵'},script:{n:'脚本',c:'#fbbf24',i:'📋'},config:{n:'生成配置',c:'#fb923c',i:'⚙️'},compose:{n:'视频合成',c:'#22d3ee',i:'🎞️'}};
const PLATFORMS=['抖音','快手','小红书','微信视频号','微博'];
const PLAT_TODO=['B站','今日头条','西瓜视频','百家号','腾讯视频','优酷','爱奇艺','知乎','得物','皮皮虾'];
const MODELS=['Muse Video','Muse Image','Muse Audio'];
const REF_IMG_LIMIT=10;
const SKILLS=['/短剧工作室','剧本资产一站成片','角色三视图','创作分镜','视频反解','海报设计','电商套图','整理画布'];
let uid=()=> 'n'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
let DB;
try{DB=JSON.parse(localStorage.getItem('muse-canvas-win')||'null')}catch(e){DB=null}
if(!DB||!DB.canvases){DB={canvases:[seedCanvas()],publish:[]};}
if(!DB.publish)DB.publish=[];
if(!DB.settings)DB.settings={model:'Muse Video',res:'720P',dur:'10s',agentMode:'fullauto'};
let curId=null,sel=null,view={x:60,y:40,k:1},linesOn=true,undoOrg=null,connectFrom=null;
function save(){localStorage.setItem('muse-canvas-win',JSON.stringify(DB));renderBadges();}
function cur(){return DB.canvases.find(c=>c.id===curId)}
function node(id){return cur().nodes.find(n=>n.id===id)}
function toast(t,ms){const el=$('#toast');el.textContent=t;el.style.display='block';clearTimeout(el._t);el._t=setTimeout(()=>el.style.display='none',ms||3400);}
function seedCanvas(){
const mk=(type,title,content,x,y,review)=>({id:uid()+title,type,title,content,x,y,review:review||'pending',version:'R01',media:''});
const a=mk('text','故事梗概','女主重生回1980年，放弃抢来的未婚夫，转身重启荒废农机厂，结尾机器轰鸣。',40,60);
const b=mk('image','角色卡-林晚（三视图）','同一角色三视图：正面/侧面/背面全身并排，纯色背景；长相、服装、体型三面完全一致。',380,40);
const c=mk('image','场景-红星农机厂车间','1980年废弃车间空镜，无人物，生锈车床、帆布罩柴油机，真人写实。',380,360);
const d=mk('script','第1集·分镜表','镜01 醒来睁眼 0-6s\n镜02 挂历特写 6-12s\n镜03 当众退亲 12-19s\n镜04 走向荒厂 19-26s\n镜05 开厂门掀帆布 26-33s\n镜06 诊断故障 33-40s\n镜07 修机器蒙太奇 40-47s\n镜08 点火 47-53s\n镜09 轰鸣灯亮 53-60s',720,60);
const e=mk('image','第1集·镜01分镜图','按角色卡-林晚三视图+场景图生成单帧分镜：土炕上猛地睁眼坐起，锁脸锁服装。',1060,40);
const f=mk('video','第1集·镜01','以镜01分镜图为首帧+三视图锁脸图生视频，6秒，近景推镜。',1400,40);
const g=mk('audio','第1集·配音','林晚清冷女声为主，陈师傅沙哑老声，BGM年代弦乐。',1060,380);
const h=mk('compose','第1集·时间线','镜01–镜09按顺序拼接+配音混音，竖屏9:16约60秒成片。',1400,380);
const nodes=[a,b,c,d,e,f,g,h];
const E=(x,y)=>({id:uid(),from:x.id,to:y.id});
return {id:uid(),name:'重生八零·荒厂轰鸣',updated:Date.now(),nodes,edges:[E(a,d),E(b,e),E(c,e),E(d,e),E(e,f),E(b,f),E(d,g),E(f,h),E(g,h)]};
}
/* ---------- home ---------- */
function renderHome(){
$('#home').style.display='block';$('#app').style.display='none';
const box=$('#cards');box.innerHTML='';
DB.canvases.forEach(c=>{
const d=document.createElement('div');d.className='card';
d.innerHTML='<div class="thumb">🎬</div><h3></h3><p>'+c.nodes.length+' 个节点 · '+new Date(c.updated).toLocaleString('zh-CN')+'</p><div class="ops"><button data-a="open">打开</button><button data-a="rename">重命名</button><button data-a="del">删除</button></div>';
d.querySelector('h3').textContent=c.name;
d.onclick=ev=>{
const a=ev.target.dataset&&ev.target.dataset.a;
if(a==='rename'){const n=prompt('画布名称',c.name);if(n){c.name=n;save();
/* v0.4: 生成参数记忆 */
function syncGenBar(){const m=$('#genModel'),r=$('#genRes'),d=$('#genDur');if(m)m.value=DB.settings.model;if(r)r.value=DB.settings.res;if(d)d.value=DB.settings.dur;}
[['#genModel','model'],['#genRes','res'],['#genDur','dur']].forEach(([sel,key])=>{const el=$(sel);if(el)el.onchange=()=>{DB.settings[key]=el.value;save();render();toast('已记住默认：'+el.value+'（下次打开仍是它）');};});
syncGenBar();
/* v0.4: Agent 模式 + a 键全自动 */
function setAgentMode(mode){DB.settings.agentMode=mode;save();document.querySelectorAll('#agentModes button').forEach(b=>b.classList.toggle('on',b.dataset.mode===mode));}
document.querySelectorAll('#agentModes button').forEach(b=>b.onclick=()=>setAgentMode(b.dataset.mode));
setAgentMode(DB.settings.agentMode||'fullauto');
addEventListener('keydown',e=>{
if((e.key==='a'||e.key==='A')&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&curId&&cur()){
const t=document.activeElement;if(t&&(/TEXTAREA|INPUT|SELECT/.test(t.tagName)||t.isContentEditable))return;
e.preventDefault();openAgent();setAgentMode('fullauto');$('#agentInput').focus();toast('Agent 全自动已唤出（a 键）');
}});
/* v0.4: 资产库 */
function openAssets(){$('#assets').classList.add('open');renderAssets();}
$('#btnAssets').onclick=openAssets;
$('#assetsClose').onclick=()=>$('#assets').classList.remove('open');
$('#assetSearch').oninput=renderAssets;
function renderAssets(){
const q=($('#assetSearch').value||'').trim().toLowerCase();
const list=cur()?cur().nodes.filter(n=>['image','video','audio','compose'].includes(n.type)&&(!q||n.title.toLowerCase().includes(q)||(n.content||'').toLowerCase().includes(q))):[];
$('#assetList').innerHTML=list.length?list.map(n=>'<div class="asset"><div class="athumb">'+(n.media&&n.type==='image'?'<img src="'+n.media+'">':(TYPES[n.type]||{}).i)+'</div><div class="grow"><b>'+esc(n.title)+'</b><br><small>'+(TYPES[n.type]||{}).n+(n.refVideo?' · 参考视频':'')+'</small></div><button data-aloc="'+n.id+'">定位</button><button data-aadd="'+n.id+'">加入画布</button></div>').join(''):'<p style="color:#94a3b8;font-size:13px">暂无图片/视频资产，拖文件进画布或新建图片视频节点。</p>';
document.querySelectorAll('[data-aloc]').forEach(b=>b.onclick=()=>locate(b.dataset.aloc));
document.querySelectorAll('[data-aadd]').forEach(b=>b.onclick=()=>{const src=node(b.dataset.aadd);if(!src)return;const c=JSON.parse(JSON.stringify(src));c.id=uid();c.x+=60;c.y+=60;c.title+=' 副本';cur().nodes.push(c);sel=c.id;save();render();renderAssets();toast('资产已加入画布：'+c.title);});
}
renderHome();}return;}
if(a==='del'){if(confirm('删除画布「'+c.name+'」？')){DB.canvases=DB.canvases.filter(x=>x.id!==c.id);save();renderHome();}return;}
openCanvas(c.id);
};
box.appendChild(d);
});
renderBadges();
}
function renderBadges(){
const n=DB.publish.length;
const hb=$('#homePubBadge');if(hb)hb.textContent=n;
const pb=$('#pubBadge');if(pb)pb.textContent=n;
if(curId&&cur()){
$('#pendBadge').textContent=cur().nodes.filter(x=>x.review==='pending').length;
$('#confBadge').textContent=cur().nodes.filter(x=>x.review==='confirmed').length;
}
}
$('#newCanvas').onclick=()=>{
const c={id:uid(),name:'未命名画布 '+(DB.canvases.length+1),updated:Date.now(),nodes:[],edges:[]};
DB.canvases.unshift(c);save();openCanvas(c.id);
};
$('#homePublish').onclick=()=>{
if(!DB.canvases.length)return;
openCanvas(DB.canvases[0].id);openPublish();
};
/* ---------- canvas ---------- */
function openCanvas(id){
curId=id;sel=null;view={x:60,y:40,k:1};
$('#home').style.display='none';$('#app').style.display='flex';
$('#cvTitle').textContent=cur().name;
render();
}
$('#backHome').onclick=()=>{if(cur())cur().updated=Date.now();save();curId=null;renderHome();};
function applyView(){
$('#world').style.transform='translate('+view.x+'px,'+view.y+'px) scale('+view.k+')';
$('#zoomPct').textContent=Math.round(view.k*100)+'%';
}
function upstream(id){return cur().edges.filter(e=>e.to===id).map(e=>e.from)}
function downstream(id){return cur().edges.filter(e=>e.from===id).map(e=>e.to)}
function upNodes(id){return upstream(id).map(node).filter(Boolean)}
function genCounts(id){const u=upNodes(id);return{prompt:u.filter(n=>['text','script'].includes(n.type)).length,img:u.filter(n=>n.type==='image').length,vid:u.filter(n=>n.type==='video').length,aud:u.filter(n=>n.type==='audio').length};}
function refWarn(id){const c=genCounts(id);if(c.img>REF_IMG_LIMIT)toast('参考图超限：'+c.img+'/'+REF_IMG_LIMIT+'，请删减连线到 10 张以内',5200);return c;}
function related(){
if(!sel)return null;
const s=new Set([sel,...upstream(sel),...downstream(sel)]);return s;
}
function render(){
if(!cur())return;
applyView();
const box=$('#nodes');box.innerHTML='';
const rel=related();
$('#emptyTip').style.display=cur().nodes.length?'none':'block';
cur().nodes.forEach(n=>{
const t=TYPES[n.type]||TYPES.text;
const d=document.createElement('div');
d.className='node'+(sel===n.id?' sel':'')+(rel&&!rel.has(n.id)?' dim':'');
d.style.left=n.x+'px';d.style.top=n.y+'px';d.dataset.id=n.id;
let media='';
if(['image','video','audio','compose'].includes(n.type)){
if(n.media&&n.type==='image')media='<div class="media"><img src="'+n.media+'"></div>';
else if(n.media&&n.type==='video')media='<div class="media"><video src="'+n.media+'" controls></video></div>';
else media='<div class="media">'+t.i+'</div>';
}
let extra='';
if(n.type==='config'||n.type==='video'){const c=genCounts(n.id);const over=c.img>REF_IMG_LIMIT;
extra='<div class="slots'+(over?' over':'')+'"><span>提示词 '+c.prompt+'</span><span>参考图 '+c.img+'/'+REF_IMG_LIMIT+'</span><span>参考视频 '+c.vid+'</span><span>参考音频 '+c.aud+'</span></div>'+(over?'<div class="slotwarn">⚠ 参考图超限（上限10），删减连线</div>':'')+
'<div class="params">'+esc(DB.settings.model)+' · '+esc(DB.settings.res)+' · '+esc(DB.settings.dur)+'</div>';}
if(n.type==='video'&&n.refVideo)extra+='<div class="refbadge">🎬 参考视频（连到生成配置/视频节点即生效）</div>';
const rv=n.review==='confirmed'?'<span class="rv ok">已确认 '+n.version+'</span>':n.review==='discarded'?'<span class="rv no">已弃用</span>':'<span class="rv">待确认 '+n.version+'</span>';
d.innerHTML='<div class="hd"><span class="tag" style="background:'+t.c+'">'+t.n+'</span><span class="tt"></span>'+rv+'</div>'+media+extra+
'<textarea placeholder="提示词 / 内容…"></textarea>'+
'<div class="ft"><button data-a="gen">立即生成</button><button data-a="down">+下游</button><button data-a="chat">加入对话</button>'+(n.type==='video'?'<button data-a="refvid">'+(n.refVideo?'取消参考视频':'设为参考视频')+'</button>':'')+(n.type==='video'||n.type==='compose'?'<button data-a="pub">加入待发布</button>':'')+'</div>'+
'<div class="port" title="拖到其他节点连线">+</div>';
d.querySelector('.tt').textContent=n.title;
const ta=d.querySelector('textarea');ta.value=n.content||'';
ta.onchange=()=>{n.content=ta.value;cur().updated=Date.now();save();};
ta.onmousedown=e=>e.stopPropagation();
d.onmousedown=e=>{
if(e.target.closest('button')||e.target.closest('textarea')||e.target.closest('.port'))return;
sel=n.id;render();
const sx=e.clientX,sy=e.clientY,ox=n.x,oy=n.y;
const mv=ev=>{n.x=ox+(ev.clientX-sx)/view.k;n.y=oy+(ev.clientY-sy)/view.k;d.style.left=n.x+'px';d.style.top=n.y+'px';drawEdges();};
const up=()=>{removeEventListener('mousemove',mv);removeEventListener('mouseup',up);cur().updated=Date.now();save();};
addEventListener('mousemove',mv);addEventListener('mouseup',up);
};
d.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();sel=n.id;render();nodeMenu(e.clientX,e.clientY,n);};
d.querySelector('.port').onmousedown=e=>{
e.stopPropagation();connectFrom=n.id;toast('连线中：点目标节点完成连接，Esc 取消');
};
d.onclick=e=>{
if(connectFrom&&connectFrom!==n.id){
if(!cur().edges.some(x=>x.from===connectFrom&&x.to===n.id))
cur().edges.push({id:uid(),from:connectFrom,to:n.id});
const _t=n.id;connectFrom=null;save();render();const _c=refWarn(_t);if(_c.img<=REF_IMG_LIMIT)toast('已连线');
}
};
d.querySelectorAll('.ft button').forEach(b=>b.onclick=ev=>{
ev.stopPropagation();const a=b.dataset.a;
if(a==='gen')fakeGen(n);
if(a==='down')addDownstream(n);
if(a==='chat'){openAgent();$('#agentInput').value='@'+n.title+' ';$('#agentInput').focus();}
if(a==='pub')addPublish(n);
if(a==='refvid'){n.refVideo=!n.refVideo;save();render();toast(n.refVideo?'已设为参考视频：拖 + 连到生成配置或视频节点':'已取消参考视频');}
});
box.appendChild(d);
});
drawEdges();renderBadges();
}
function drawEdges(){
const svg=$('#edges');svg.innerHTML='';
if(!linesOn)return;
const pos=id=>{const n=node(id);return n?{x:n.x+250,y:n.y+70,x2:n.x,y2:n.y+70}:null};
cur().edges.forEach(e=>{
const a=pos(e.from),b=pos(e.to);if(!a||!b)return;
let color='rgba(255,255,255,.55)',w=2.4;
if(sel){if(e.to===sel){color='#f59e0b';w=3.6}else if(e.from===sel){color='#22d3ee';w=3.6}else color='rgba(255,255,255,.13)';}
const p=document.createElementNS('http://www.w3.org/2000/svg','path');
const mx=Math.max(60,Math.abs(b.x2-a.x)/2);
p.setAttribute('d','M '+(a.x+5000)+' '+(a.y+5000)+' C '+(a.x+5000+mx)+' '+(a.y+5000)+', '+(b.x2+5000-mx)+' '+(b.y2+5000)+', '+(b.x2+5000)+' '+(b.y2+5000));
p.setAttribute('fill','none');p.setAttribute('stroke',color);p.setAttribute('stroke-width',w/view.k>2.4?2.4:2.4);
svg.appendChild(p);
const ah=document.createElementNS('http://www.w3.org/2000/svg','circle');
ah.setAttribute('cx',b.x2+5000);ah.setAttribute('cy',b.y2+5000);ah.setAttribute('r',5);ah.setAttribute('fill',color);
svg.appendChild(ah);
});
}
async function fakeGen(n){
const p=$('#genPrompt').value.trim();
if(p){n.content=p;$('#genPrompt').value='';}
n.genParams={model:DB.settings.model,res:DB.settings.res,dur:DB.settings.dur,counts:genCounts(n.id)};
cur().updated=Date.now();save();render();
if(!AUTH||!AUTH.token){toast('请先卡密登录再生成（提示词已保存到节点）',5200);openLogin();return;}
const typeMap={image:'image',video:'video',audio:'audio',text:'text',script:'text',config:({'图片':'image','视频':'video','音频':'audio','文本':'text'}[$('#genKind').value]||'image'),compose:'video'};
const type=typeMap[n.type]||'image';
toast('正在提交生成到卡密后端…');
try{
 const{status,data}=await api('/api/generate',{method:'POST',body:{type,prompt:n.content||'',text:n.content||'',duration:parseInt(DB.settings.dur)||10,resolution:String(DB.settings.res||'720P').toLowerCase(),aspect_ratio:$('#genAspect').value,count:1}});
 if(data.balance!=null){AUTH.balance=data.balance;saveAuth();}
 if(data.ok){n.taskId=data.task_id;n.genStatus=data.status;const url=data.result&&(data.result.url||data.result.image_url||data.result.video_url);if(url)n.media=url;save();render();toast('生成已提交：扣 '+data.points+' 积分，状态 '+data.status+'，任务 '+String(data.task_id).slice(0,8));refreshBalance(false);}
 else if(data.code==='provider_not_configured'||status===503){toast('生成接口待接入：未扣分，余额 '+(data.balance!=null?data.balance:AUTH.balance)+' 积分。提示词已保存到节点「'+n.title+'」。',6200);}
 else if(status===401){AUTH=null;saveAuth();toast('登录已失效，请重新卡密登录');openLogin();}
 else toast('生成失败：'+(data.error||status)+(data.need?'（需 '+data.need+' 积分，余额 '+data.balance+'）':''),6200);
}catch(e){toast('连不上卡密后端，生成未提交、未扣分，请检查网络',6200);}
}
function addNode(type,x,y,title,content){
const n={id:uid(),type,title:title||(TYPES[type].n+'节点'),content:content||'',x:x||(200-view.x)/view.k,y:y||(160-view.y)/view.k,review:'pending',version:'R01',media:''};
cur().nodes.push(n);sel=n.id;cur().updated=Date.now();save();render();return n;
}
function addDownstream(n){
const next={text:'image',script:'image',image:'video',config:'video',video:'compose',audio:'compose',compose:'video'}[n.type]||'text';
const d=addNode(next,n.x+340,n.y,n.title+' → '+TYPES[next].n,'上游：@'+n.title+'\n');
cur().edges.push({id:uid(),from:n.id,to:d.id});save();render();
}
/* stage interactions */
const stage=$('#stage');
stage.onmousedown=e=>{
if(e.target!==stage&&e.target.id!=='world'&&e.target.id!=='nodes'&&e.target.id!=='edges')return;
sel=null;render();
const sx=e.clientX,sy=e.clientY,ox=view.x,oy=view.y;stage.classList.add('panning');
const mv=ev=>{view.x=ox+ev.clientX-sx;view.y=oy+ev.clientY-sy;applyView();};
const up=()=>{removeEventListener('mousemove',mv);removeEventListener('mouseup',up);stage.classList.remove('panning');};
addEventListener('mousemove',mv);addEventListener('mouseup',up);
};
stage.onwheel=e=>{
e.preventDefault();
const r=stage.getBoundingClientRect(),mx=e.clientX-r.left,my=e.clientY-r.top;
const k2=Math.min(2.2,Math.max(.18,view.k*(e.deltaY<0?1.1:0.9)));
view.x=mx-(mx-view.x)*(k2/view.k);view.y=my-(my-view.y)*(k2/view.k);view.k=k2;applyView();drawEdges();
};
stage.ondblclick=e=>{
if(e.target.closest('.node'))return;
const r=stage.getBoundingClientRect();
addNode('text',(e.clientX-r.left-view.x)/view.k,(e.clientY-r.top-view.y)/view.k);
};
stage.oncontextmenu=e=>{
if(e.target.closest('.node'))return;
e.preventDefault();
const r=stage.getBoundingClientRect(),x=(e.clientX-r.left-view.x)/view.k,y=(e.clientY-r.top-view.y)/view.k;
showMenu(e.clientX,e.clientY,Object.keys(TYPES).map(t=>['+ '+TYPES[t].n+'节点',()=>addNode(t,x,y)]));
};
stage.ondragover=e=>e.preventDefault();
stage.ondrop=e=>{
e.preventDefault();
const r=stage.getBoundingClientRect(),x=(e.clientX-r.left-view.x)/view.k,y=(e.clientY-r.top-view.y)/view.k;
[...e.dataTransfer.files].forEach((f,i)=>{
const type=f.type.startsWith('video')?'video':f.type.startsWith('audio')?'audio':'image';
const n=addNode(type,x+i*30,y+i*30,f.name,'本地素材：'+f.name);
if(f.size<8*1024*1024){const rd=new FileReader();rd.onload=()=>{n.media=rd.result;save();render();};rd.readAsDataURL(f);}
});
};
$('#zoomIn').onclick=()=>{view.k=Math.min(2.2,view.k*1.15);applyView();drawEdges();};
$('#zoomOut').onclick=()=>{view.k=Math.max(.18,view.k/1.15);applyView();drawEdges();};
$('#zoomFit').onclick=fit;
function fit(){
if(!cur().nodes.length){view={x:60,y:40,k:1};applyView();return;}
const xs=cur().nodes.map(n=>n.x),ys=cur().nodes.map(n=>n.y);
const w=Math.max(...xs)-Math.min(...xs)+300,h=Math.max(...ys)-Math.min(...ys)+320;
view.k=Math.min(1,Math.min(stage.clientWidth/w,stage.clientHeight/h));
view.x=40-Math.min(...xs)*view.k;view.y=30-Math.min(...ys)*view.k;applyView();drawEdges();
}
function locate(id){
const n=node(id);if(!n)return;sel=id;
view.x=stage.clientWidth/2-(n.x+125)*view.k;view.y=stage.clientHeight/2-(n.y+110)*view.k;
render();
}
/* rail */
Object.keys(TYPES).forEach(t=>{
const b=document.createElement('button');b.textContent=TYPES[t].i;b.title='添加'+TYPES[t].n+'节点';
b.onclick=()=>addNode(t);$('#rail').appendChild(b);
});
/* menu */
function showMenu(x,y,items){
const m=$('#menu');m.innerHTML='';
items.forEach(([label,fn])=>{const b=document.createElement('button');b.textContent=label;b.onclick=()=>{m.style.display='none';fn();};m.appendChild(b);});
m.style.left=Math.min(x,innerWidth-210)+'px';m.style.top=Math.min(y,innerHeight-items.length*38-20)+'px';m.style.display='block';
}
addEventListener('click',e=>{if(!e.target.closest('#menu'))$('#menu').style.display='none';});
function nodeMenu(x,y,n){
showMenu(x,y,[
['加入对话',()=>{openAgent();$('#agentInput').value='@'+n.title+' ';$('#agentInput').focus();}],
['找上游',()=>pickNeighbor(upstream(n.id),'上游')],
['找下游',()=>pickNeighbor(downstream(n.id),'下游')],
['确认',()=>{n.review='confirmed';save();render();}],
['弃用',()=>{n.review='discarded';save();render();}],
['复制节点',()=>{const c=JSON.parse(JSON.stringify(n));c.id=uid();c.x+=40;c.y+=40;c.title+=' 副本';cur().nodes.push(c);save();render();}],
(n.type==='video'?[(n.refVideo?'取消参考视频':'设为参考视频'),()=>{n.refVideo=!n.refVideo;save();render();}]:['加入待发布',()=>addPublish(n)]),
['加入待发布',()=>addPublish(n)],
['删除节点',()=>{cur().nodes=cur().nodes.filter(v=>v.id!==n.id);cur().edges=cur().edges.filter(v=>v.from!==n.id&&v.to!==n.id);sel=null;save();render();}]
]);
}
function pickNeighbor(ids,label){
if(!ids.length){toast('没有'+label+'节点');return;}
if(ids.length===1){locate(ids[0]);return;}
openSheet('<h2>'+label+'节点</h2><div class="hint">点击定位</div>'+ids.map(id=>'<div class="row"><div class="grow">'+esc(node(id).title)+'</div><button data-loc="'+id+'">定位</button></div>').join(''));
document.querySelectorAll('[data-loc]').forEach(b=>b.onclick=()=>{closeSheet();locate(b.dataset.loc);});
}
function esc(s){return String(s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
/* top buttons */
$('#btnLines').onclick=e=>{linesOn=!linesOn;e.target.textContent='连线 '+(linesOn?'开':'关');drawEdges();};
$('#btnAll').onclick=()=>{sel=null;render();fit();};
$('#btnOrganize').onclick=()=>{
undoOrg=cur().nodes.map(n=>({id:n.id,x:n.x,y:n.y}));
const order=['text','script','image','config','video','audio','compose'];
const cols={};order.forEach(t=>cols[t]=0);
[...cur().nodes].sort((a,b)=>order.indexOf(a.type)-order.indexOf(b.type)).forEach(n=>{
const ci=order.indexOf(n.type);n.x=40+ci*330;n.y=40+cols[n.type]*300;cols[n.type]++;
});
$('#btnUndoOrg').style.display='';save();render();fit();toast('已按工位整理：剧本→资产→分镜→镜头→配音→时间线');
};
$('#btnUndoOrg').onclick=()=>{
if(undoOrg)undoOrg.forEach(p=>{const n=node(p.id);if(n){n.x=p.x;n.y=p.y;}});
undoOrg=null;$('#btnUndoOrg').style.display='none';save();render();
};
$('#btnQuota').onclick=async()=>{if(AUTH)await refreshBalance(false);openPricing();};
function reviewList(kind){
const list=cur().nodes.filter(n=>n.review===kind);
openSheet('<h2>'+(kind==='pending'?'待确认':'已确认')+'（'+list.length+'）</h2><div class="hint">点击定位到节点；可单条确认/弃用，或批量确认。</div>'+
(list.length?list.map(n=>'<div class="row"><span>'+(TYPES[n.type]||{}).i+'</span><div class="grow"><b>'+esc(n.title)+'</b><br><small>'+(TYPES[n.type]||{}).n+' · '+n.version+'</small></div><button data-loc="'+n.id+'">定位</button>'+(kind==='pending'?'<button data-ok="'+n.id+'">确认</button><button data-no="'+n.id+'">弃用</button>':'')+'</div>').join(''):'<p>没有'+(kind==='pending'?'待确认':'已确认')+'节点 🎉</p>')+
(kind==='pending'&&list.length?'<button class="gold" id="okAll">全部确认</button> ':'')+'<button id="closeSheetBtn">关闭</button>');
document.querySelectorAll('[data-loc]').forEach(b=>b.onclick=()=>{closeSheet();locate(b.dataset.loc);});
document.querySelectorAll('[data-ok]').forEach(b=>b.onclick=()=>{node(b.dataset.ok).review='confirmed';save();render();reviewList(kind);});
document.querySelectorAll('[data-no]').forEach(b=>b.onclick=()=>{node(b.dataset.no).review='discarded';save();render();reviewList(kind);});
const oa=$('#okAll');if(oa)oa.onclick=()=>{list.forEach(n=>n.review='confirmed');save();render();reviewList(kind);};
$('#closeSheetBtn').onclick=closeSheet;
}
$('#btnPending').onclick=()=>reviewList('pending');
$('#btnConfirmed').onclick=()=>reviewList('confirmed');
$('#btnStudio').onclick=()=>{
openSheet('<h2>🎬 短剧工作室</h2><div class="hint">流水线：剧本大纲 → 资产区三视图锁脸 → 分镜表 → 逐镜分镜图（按三视图生成）→ 镜头视频 → 配音 → 时间线合成。桌面版先建结构，生成走卡密后端（生成接口待接入时不扣分）。</div>'+
'<label>一句话想法</label><textarea id="studioIdea" style="width:100%;min-height:70px;margin:8px 0" placeholder="如：女主重生回1980年重启荒废工厂…"></textarea>'+
'<label>集数</label> <input id="studioEps" type="number" value="1" min="1" max="100" style="width:80px"> '+
'<button class="gold" id="studioGo">建短剧结构</button> <button id="closeSheetBtn">关闭</button>');
$('#closeSheetBtn').onclick=closeSheet;
$('#studioGo').onclick=()=>{
const idea=$('#studioIdea').value.trim()||'未命名短剧';
const base=cur().nodes.length?Math.max(...cur().nodes.map(n=>n.y))+340:40;
const a=addNode('text',40,base,'故事梗概',idea);
const b=addNode('image',380,base,'角色卡-主角（三视图）','同一角色三视图正面/侧面/背面，锁脸锁服装锁体型。');
const c=addNode('script',720,base,'第1集·分镜表','镜01 …\n镜02 …\n镜03 …');
const d=addNode('image',1060,base,'第1集·镜01分镜图','按主角三视图+场景图生成单帧分镜。');
const e=addNode('video',1400,base,'第1集·镜01','分镜图作首帧+三视图锁脸。');
const f=addNode('compose',1400,base+320,'第1集·时间线','镜头拼接+配音混音成片。');
[[a,c],[b,d],[c,d],[d,e],[b,e],[e,f]].forEach(([x,y])=>cur().edges.push({id:uid(),from:x.id,to:y.id}));
save();closeSheet();render();fit();toast('短剧结构已建：三视图→分镜图→镜头→时间线');
};
};
/* generator */
$('#btnGen').onclick=()=>{
const n=sel?node(sel):null;
if(n){fakeGen(n);return;}
const kind={'图片':'image','视频':'video','音频':'audio','文本':'text'}[$('#genKind').value];
const created=addNode(kind,null,null,$('#genKind').value+'节点',$('#genPrompt').value.trim());
$('#genPrompt').value='';fakeGen(created);
};
/* agent */
function openAgent(){$('#agent').classList.add('open');if(!$('#chat').children.length)addMsg('ai','我是 Agent。桌面版可以帮你建节点、整理画布、写发布文案；生成走卡密后端（生成接口待接入时不扣分），不会假生成。点技能或直接下令。');}
$('#btnAgent').onclick=openAgent;
$('#agentClose').onclick=()=>$('#agent').classList.remove('open');
SKILLS.forEach(s=>{const b=document.createElement('button');b.textContent=s;b.onclick=()=>{$('#agentInput').value=s+' ';$('#agentInput').focus();};$('#skills').appendChild(b);});
function addMsg(who,text){const d=document.createElement('div');d.className='msg '+who;d.textContent=text;$('#chat').appendChild(d);$('#chat').scrollTop=1e9;}
$('#agentSend').onclick=agentSend;
$('#agentInput').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();agentSend();}};
function agentSend(){
const v=$('#agentInput').value.trim();if(!v)return;
addMsg('me',v);$('#agentInput').value='';
if(v.includes('整理')){$('#btnOrganize').click();addMsg('ai','已一键整理画布，可点「撤销整理」恢复。');return;}
if(v.includes('短剧')||v.includes('剧本')){
const a=addNode('text',null,null,'短剧想法',v);
const b=addNode('image',a.x+340,a.y,'角色卡-主角（三视图）','同一角色三视图，锁脸锁服装。');
const c=addNode('script',a.x+680,a.y,'第1集·分镜表','逐镜拆分，秒级子镜头。');
const d=addNode('image',a.x+1020,a.y,'第1集·镜01分镜图','按三视图生成分镜图。');
const e=addNode('video',a.x+1360,a.y,'第1集·镜01','分镜图首帧+三视图锁脸。');
[[a,c],[b,d],[c,d],[d,e],[b,e]].forEach(([x,y])=>cur().edges.push({id:uid(),from:x.id,to:y.id}));
save();render();fit();
addMsg('ai','已建短剧流水线：梗概→三视图→分镜表→分镜图→镜头。生成走卡密后端（生成接口待接入时不扣分），提示词已存节点，真生成请用 Muse 私有画布。');
return;
}
addNode('text',null,null,'Agent 任务',v);
addMsg('ai','已把任务建成节点并保存。桌面版生成走卡密后端（生成接口待接入时不扣分），不会假生成。');
}
/* publish */
function addPublish(n){
if(DB.publish.some(p=>p.nodeId===n.id&&p.canvasId===curId)){toast('已在待发布队列里');openPublish();return;}
DB.publish.unshift({id:uid(),canvasId:curId,nodeId:n.id,title:n.title,platforms:[...PLATFORMS],copy:'',status:'待发布',records:{},at:Date.now()});
save();toast('已加入待发布：'+n.title);openPublish();
}
$('#btnPublish').onclick=openPublish;
function openPublish(){
const items=DB.publish;
openSheet('<h2>待发布中心（'+items.length+'）</h2><div class="hint">首批抖音/快手/小红书/微信视频号/微博走你本人已登录账号的浏览器自动化；桌面版只做队列与文案，不假发布。登录失效/验证码需你本人扫码短信验证。B站等十家为待接入。</div>'+
(items.length?items.map(p=>'<div class="row" style="align-items:flex-start"><div class="grow"><b>'+esc(p.title)+'</b> <small>'+esc(p.status)+'</small>'+
'<div class="plats">'+PLATFORMS.map(pl=>'<button data-plat="'+p.id+'|'+pl+'" class="'+(p.platforms.includes(pl)?'on':'')+'">'+pl+(p.records[pl]?' · '+esc(p.records[pl]):'')+'</button>').join('')+
PLAT_TODO.map(pl=>'<button disabled title="待接入">'+pl+' 待接入</button>').join('')+'</div>'+
'<textarea data-copy="'+p.id+'" style="width:100%;min-height:64px" placeholder="发布文案：标题 / 正文 / #话题 / 活动标签（可编辑）">'+esc(p.copy)+'</textarea>'+
'<div style="display:flex;gap:7px;margin-top:8px;flex-wrap:wrap"><button data-aicopy="'+p.id+'">生成文案</button><button data-copybtn="'+p.id+'">复制文案包</button><button class="pink" data-pub="'+p.id+'">全自动发布</button><button data-delpub="'+p.id+'">移除</button></div>'+
'</div></div>').join(''):'<p>队列为空。选中成片/视频节点，点「加入待发布」。</p>')+
'<button id="closeSheetBtn">关闭</button>');
$('#closeSheetBtn').onclick=closeSheet;
document.querySelectorAll('[data-plat]').forEach(b=>b.onclick=()=>{
const [id,pl]=b.dataset.plat.split('|');const p=DB.publish.find(x=>x.id===id);
p.platforms=p.platforms.includes(pl)?p.platforms.filter(x=>x!==pl):[...p.platforms,pl];
save();openPublish();
});
document.querySelectorAll('[data-copy]').forEach(t=>t.onchange=()=>{
const p=DB.publish.find(x=>x.id===t.dataset.copy);p.copy=t.value;if(p.copy)p.status='文案已备';save();renderBadges();
});
document.querySelectorAll('[data-aicopy]').forEach(b=>b.onclick=()=>{
const p=DB.publish.find(x=>x.id===b.dataset.aicopy);
p.copy=''+p.title+'，这一集太上头了！#短剧 #重生 #年代剧\n'+p.title+'｜她不靠嫁人翻身，靠双手重启荒厂 #短剧推荐 #女性成长\n'+p.title+'，机器轰鸣那一刻全村都愣了 #短剧 #逆袭\n'+p.title+'：靠自己，才是真翻身\n'+p.title+' 上线，转发聊聊你最想重来的一年 #短剧#';
p.status='文案已备';save();openPublish();toast('文案已生成，可编辑');
});
document.querySelectorAll('[data-copybtn]').forEach(b=>b.onclick=async()=>{
const p=DB.publish.find(x=>x.id===b.dataset.copybtn);
try{await navigator.clipboard.writeText(p.copy||p.title);toast('文案包已复制');}catch(e){toast('复制失败，请手动选中复制');}
});
document.querySelectorAll('[data-pub]').forEach(b=>b.onclick=()=>{
const p=DB.publish.find(x=>x.id===b.dataset.pub);
p.platforms.forEach(pl=>{if(!p.records[pl])p.records[pl]='待你登录';});
p.status='待你登录';save();openPublish();
toast('桌面版不能替你登录各平台：已标记「待你登录」。请在 Muse 里点全自动发布，我用你已登录的浏览器逐平台发布并回填结果。',6000);
});
document.querySelectorAll('[data-delpub]').forEach(b=>b.onclick=()=>{
DB.publish=DB.publish.filter(x=>x.id!==b.dataset.delpub);save();openPublish();
});
}
/* modal */
function openSheet(html){$('#sheet').innerHTML=html;$('#modal').classList.add('open');}
function closeSheet(){$('#modal').classList.remove('open');}
$('#modal').onclick=e=>{if(e.target.id==='modal')closeSheet();};
addEventListener('keydown',e=>{
if(e.key==='Escape'){closeSheet();$('#menu').style.display='none';connectFrom=null;$('#agent').classList.remove('open');}
if((e.key==='Delete'||e.key==='Backspace')&&sel&&!/TEXTAREA|INPUT/.test(document.activeElement.tagName)){
cur().nodes=cur().nodes.filter(v=>v.id!==sel);cur().edges=cur().edges.filter(v=>v.from!==sel&&v.to!==sel);sel=null;save();render();
}
});

/* v0.5: 卡密积分后端 */
const API_BASE='https://api.chengshuting.eu.cc';
function machineId(){let m=localStorage.getItem('muse-machine-id');if(!m){m=(crypto.randomUUID?crypto.randomUUID():'m'+Date.now().toString(36)+Math.random().toString(36).slice(2));localStorage.setItem('muse-machine-id',m);}return m;}
let AUTH=null;try{AUTH=JSON.parse(localStorage.getItem('muse-canvas-auth')||'null')}catch(e){AUTH=null}
function saveAuth(){if(AUTH)localStorage.setItem('muse-canvas-auth',JSON.stringify(AUTH));else localStorage.removeItem('muse-canvas-auth');renderAuth();}
async function api(path,opts){opts=opts||{};const r=await fetch(API_BASE+path,{method:opts.method||'GET',headers:{'content-type':'application/json',...(AUTH&&AUTH.token?{authorization:'Bearer '+AUTH.token}:{})},body:opts.body?JSON.stringify(opts.body):undefined});const d=await r.json().catch(()=>({ok:false,error:'后端返回异常'}));return{status:r.status,data:d};}
function renderAuth(){document.querySelectorAll('.authBox').forEach(box=>{
 if(AUTH&&AUTH.token){box.innerHTML='<span style="font-size:13px;background:rgba(212,175,55,.15);border:1px solid rgba(212,175,55,.5);padding:7px 12px;border-radius:10px">💳 '+esc(AUTH.tier||'已登录')+' · 积分 <b>'+(AUTH.balance==null?'—':AUTH.balance)+'</b></span> <button data-auth="refresh">刷新余额</button> <button data-auth="logout">退出登录</button>';}
 else box.innerHTML='<button class="gold" data-auth="login">💳 卡密登录</button>';
 box.querySelectorAll('[data-auth]').forEach(b=>b.onclick=()=>{const k=b.dataset.auth;if(k==='login')openLogin();if(k==='logout'){AUTH=null;saveAuth();toast('已退出登录');}if(k==='refresh')refreshBalance(true);});
});}
async function refreshBalance(show){if(!AUTH||!AUTH.token)return;try{const{status,data}=await api('/api/balance');if(data.ok){AUTH.balance=data.balance;if(data.tier)AUTH.tier=data.tier;saveAuth();if(show)toast('余额已刷新：'+data.balance+' 积分');}else if(status===401){AUTH=null;saveAuth();toast('登录已失效，请重新卡密登录');}else if(show)toast('刷新失败：'+(data.error||status));}catch(e){if(show)toast('连不上卡密后端，请检查网络');}}
function openLogin(){openSheet('<h2>💳 卡密登录</h2><div class="hint">输入你的卡密登录，积分与档位来自卡密后端 api.chengshuting.eu.cc。机器码为本机持久标识，换机需后台解绑。</div><input id="kamiKey" placeholder="输入卡密" style="width:100%;margin-bottom:10px" autocomplete="off"><div style="display:flex;gap:8px"><button class="gold" id="kamiGo">登录</button><button id="kamiPricing">查看定价</button><button id="closeSheetBtn">关闭</button></div><div id="kamiMsg" style="margin-top:10px;font-size:13px;color:#fca5a5"></div>');
$('#closeSheetBtn').onclick=closeSheet;$('#kamiPricing').onclick=openPricing;
const go=async()=>{const key=$('#kamiKey').value.trim();if(!key){$('#kamiMsg').textContent='请先输入卡密';return;}$('#kamiGo').disabled=true;$('#kamiGo').textContent='登录中…';
 try{const{data}=await api('/api/login',{method:'POST',body:{key,machine:machineId()}});
  if(data.ok){AUTH={token:data.token,tier:data.tier||'',balance:data.balance,expires_at:data.expires_at||''};saveAuth();closeSheet();toast('登录成功：'+(AUTH.tier||'')+'，积分 '+AUTH.balance);}
  else{$('#kamiMsg').textContent=data.error||'卡密无效';$('#kamiGo').disabled=false;$('#kamiGo').textContent='登录';}}
 catch(e){$('#kamiMsg').textContent='连不上卡密后端，请检查网络';$('#kamiGo').disabled=false;$('#kamiGo').textContent='登录';}};
$('#kamiGo').onclick=go;$('#kamiKey').onkeydown=e=>{if(e.key==='Enter')go();};setTimeout(()=>$('#kamiKey').focus(),50);}
async function openPricing(){openSheet('<h2>积分定价</h2><div class="hint">正在从后端读取定价…</div><button id="closeSheetBtn">关闭</button>');$('#closeSheetBtn').onclick=closeSheet;
 try{const{data}=await api('/api/pricing');const p=data.pricing||{};
 openSheet('<h2>积分定价</h2><div class="hint">1 积分 = 1 分。生成失败自动退款；生成接口待接入期间不扣分。</div>'+
 '<div class="row"><div class="grow">图片</div><b>'+(p.image?p.image.pointsPerImage:'—')+' 积分/张</b></div>'+
 '<div class="row"><div class="grow">视频 720p</div><b>'+(p.video?p.video.pointsPerSecond720:'—')+' 积分/秒</b></div>'+
 '<div class="row"><div class="grow">视频 1080p</div><b>'+(p.video?p.video.pointsPerSecond1080:'—')+' 积分/秒</b></div>'+
 '<div class="row"><div class="grow">音频</div><b>'+(p.audio?p.audio.pointsPerSentence:'—')+' 积分/句</b></div>'+
 '<div class="row"><div class="grow">文本</div><b>'+(p.text?p.text.pointsPerThousandChars:'—')+' 积分/千字</b></div>'+
 (AUTH?'<div class="row"><div class="grow">我的余额（'+esc(AUTH.tier||'')+'）</div><b>'+AUTH.balance+' 积分</b></div>':'<div class="row"><div class="grow">未登录</div><button class="gold" id="pricingLogin">卡密登录</button></div>')+
 '<button id="closeSheetBtn">关闭</button>');$('#closeSheetBtn').onclick=closeSheet;const pl=$('#pricingLogin');if(pl)pl.onclick=openLogin;
 }catch(e){openSheet('<h2>积分定价</h2><div class="hint">定价读取失败，请检查网络后重试。</div><button id="closeSheetBtn">关闭</button>');$('#closeSheetBtn').onclick=closeSheet;}}

renderAuth();if(AUTH)refreshBalance(false);
renderHome();
