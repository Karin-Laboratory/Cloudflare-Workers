"use strict";
(async()=>{
const data=await fetch('/graph.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error('data');return r.json()});
const nodes=data.nodes.map(n=>({...n})), byId=new Map(nodes.map(n=>[n.id,n])), edges=data.edges.map(e=>({...e,source:byId.get(e.source),target:byId.get(e.target)})), themes=(data.themes||[]).map(e=>({...e,source:byId.get(e.source),target:byId.get(e.target),theme:true}));

const genId=()=>(crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random().toString(16).slice(2));
const sessionId=genId();
// Persistent anonymous visitor ID: random UUID kept in localStorage. No IP/fingerprint.
let visitorId='';try{visitorId=localStorage.getItem('atlas_visitor')||'';if(!visitorId){visitorId=genId();localStorage.setItem('atlas_visitor',visitorId)}}catch(e){if(!visitorId)visitorId=genId()}
const startedAt=Date.now(); let lastAction='pageview', selectedId='', actionCount=0;
function track(type,extra={}){lastAction=type;actionCount++;const payload={type,session:sessionId,visitor:visitorId,at:Date.now(),elapsed:Date.now()-startedAt,selected:selectedId,actions:actionCount,path:location.pathname+location.search,referrer:document.referrer||'',...extra};try{const body=JSON.stringify(payload);if(navigator.sendBeacon&&navigator.sendBeacon('/api/event',new Blob([body],{type:'application/json'})))return;fetch('/api/event',{method:'POST',headers:{'content-type':'application/json'},body,keepalive:true}).catch(()=>{})}catch(e){}}
const utm={};for(const k of ['utm_source','utm_medium','utm_campaign','article'])utm[k]=new URLSearchParams(location.search).get(k)||'';
track('pageview',{...utm,viewport:innerWidth+'x'+innerHeight,lang:navigator.language||'',tz:Intl.DateTimeFormat().resolvedOptions().timeZone||''});
setInterval(()=>{if(!document.hidden)track('heartbeat')},30000);
document.addEventListener('visibilitychange',()=>track(document.hidden?'hidden':'visible'));
addEventListener('pagehide',()=>track('exit',{destination:lastAction==='open_note'?'note':'leave'}));
const $=id=>document.getElementById(id), svg=d3.select('#graph'), viewport=svg.append('g'), defs=svg.append('defs'), palette={out:'#64e9ee',in:'#fac28a',normal:'#8298ba'};
for(const [name,color] of Object.entries(palette))defs.append('marker').attr('id','arrow-'+name).attr('viewBox','0 -4 8 8').attr('refX',7).attr('refY',0).attr('markerWidth',7).attr('markerHeight',7).attr('orient','auto').append('path').attr('d','M0,-4 L8,0 L0,4 Z').attr('fill',color);
const rings=viewport.append('g'), eg=viewport.append('g'), ng=viewport.append('g');
const zoom=d3.zoom().scaleExtent([.22,4]).on('zoom',e=>{viewport.attr('transform',e.transform);captions()});svg.call(zoom).on('dblclick.zoom',null);
let selected=null, showThemes=false, w=0,h=0,paths,near=new Set(),outSet=new Set(),inSet=new Set(),focusScale=1;
const colors=d3.scaleOrdinal().domain([...new Set(nodes.map(n=>n.group))]).range(['#b7abff','#89ded4','#ffcc87','#8db9ff','#f5a9cb','#c6e6a5','#b1c4e5']);
// "New!!" badge: articles dated within the last 7 days (near-future dates included).
const today=new Date();today.setHours(0,0,0,0);
function isNew(n){if(!n.date)return false;const d=new Date(n.date+'T00:00:00');if(isNaN(d))return false;const diff=(today-d)/86400000;return diff<=7&&diff>=-7}
for(const n of nodes)n.isNew=isNew(n);
const dots=ng.selectAll('g').data(nodes,d=>d.id).join('g').attr('class',d=>'node'+(d.isNew?' is-new':'')).attr('data-id',d=>d.id).attr('role','button').attr('tabindex',0).attr('aria-label',d=>(d.title||d.label)+(d.isNew?'（New!!）':''));
dots.append('circle').attr('class','hit').attr('r',19);
function titleCard(n){
 const canvas=document.createElement('canvas');canvas.width=320;canvas.height=168;
 const c=canvas.getContext('2d');
 c.fillStyle='#f5e6ce';c.fillRect(0,0,320,168);c.fillStyle='#ac4738';c.fillRect(0,0,12,168);
 c.font='bold 19px sans-serif';c.fillText('KARIN  /  NOTE',28,40);
 c.fillStyle='#202f48';c.font='bold 36px serif';c.fillText(n.label,26,110,270);
 return canvas.toDataURL();
}
dots.append('image').attr('class','cover')
 .attr('preserveAspectRatio','xMidYMid slice').attr('aria-hidden','true')
 .on('load',function(){this.classList.add('loaded')})
 .on('error',function(e,n){d3.select(this).on('error',null).attr('href',titleCard(n))})
 .attr('href',n=>n.cover||titleCard(n));
// The cover thumbnail itself is the node: a frame around it carries
// focus / near / far state (stroke colour + width, size by depth, opacity).
dots.append('rect').attr('class','frame').attr('rx',5).attr('stroke',d=>colors(d.group));
const badges=dots.filter(d=>d.isNew).append('g').attr('class','new-badge').attr('aria-hidden','true');
badges.append('rect').attr('x',-40).attr('y',-9).attr('width',42).attr('height',17).attr('rx',8.5);
badges.append('text').attr('x',-19).attr('y',3.5).attr('text-anchor','middle').text('New!!');
dots.append('text').attr('class','label').attr('x',0).attr('y',19).attr('text-anchor','middle').text(d=>d.label.length>17?d.label.slice(0,16)+'…':d.label);
dots.append('title').text(d=>d.title||d.label+'（正式タイトル未確認）');
function open(d,via='dblclick'){track('open_note',{article:d.id,destination:d.url,via});window.open(d.url,'_blank','noopener,noreferrer')}
let pending;dots.on('click',(e,d)=>{e.stopPropagation();clearTimeout(pending);pending=setTimeout(()=>select(d),290)}).on('dblclick',(e,d)=>{e.stopPropagation();clearTimeout(pending);open(d,'dblclick')}).on('keydown',(e,d)=>{if(e.key==='Enter'){e.preventDefault();select(d)}if(e.key===' '){e.preventDefault();open(d,'keyboard')}});
let lastTap={id:'',at:0};dots.on('touchend',(e,d)=>{if(e.changedTouches.length!==1)return;const now=Date.now();if(lastTap.id===d.id&&now-lastTap.at<350){e.preventDefault();clearTimeout(pending);open(d,'double_tap');lastTap={id:'',at:0}}else lastTap={id:d.id,at:now}});
const sim=d3.forceSimulation(nodes).alphaDecay(.055).velocityDecay(.55).force('x',d3.forceX(n=>n.tx).strength(.32)).force('y',d3.forceY(n=>n.ty).strength(.32)).force('collision',d3.forceCollide(d=>d===selected?55:36).strength(.85)).on('tick',draw);
dots.call(d3.drag().clickDistance(4)
 .on('start',(e,d)=>{clearTimeout(pending);d.dragging=true;d.fx=d.x;d.fy=d.y;sim.alphaTarget(.22).restart()})
 .on('drag',(e,d)=>{lastTap.at=0;d.fx=e.x;d.fy=e.y})
 .on('end',(e,d)=>{d.dragging=false;if(d!==selected)d.fx=d.fy=null;if(!e.active)sim.alphaTarget(0)}));
function draw(){captions();if(selected&&!selected.dragging){selected.fx=Math.abs(selected.fx)<.2?0:selected.fx*.82;selected.fy=Math.abs(selected.fy)<.2?0:selected.fy*.82;}dots.attr('transform',d=>'translate('+d.x+','+d.y+')');if(paths)paths.attr('d',e=>{const s=e.source,t=e.target,dx=t.x-s.x,dy=t.y-s.y,len=Math.hypot(dx,dy)||1,rs=s.radius+1,rt=t.radius+3;const x1=s.x+dx/len*rs,y1=s.y+dy/len*rs,x2=t.x-dx/len*rt,y2=t.y-dy/len*rt;const curve=e.theme?0:Math.min(22,len*.09);return 'M'+x1+','+y1+' Q'+((x1+x2)/2-dy/len*curve)+','+((y1+y2)/2+dx/len*curve)+' '+x2+','+y2})}
function edgeKind(e){return e.source===selected?'out':e.target===selected?'in':'normal'}
function setPaths(){paths=eg.selectAll('path').data(showThemes?[...themes,...edges]:edges,e=>(e.theme?'t':'r')+e.source.id+e.target.id).join('path').attr('class',e=>'edge '+(e.theme?'theme':selected&&(e.source===selected||e.target===selected)?'active':selected?'muted':'')).attr('stroke',e=>palette[edgeKind(e)]).attr('stroke-dasharray',e=>e.theme?'3 6':null).attr('marker-end',e=>e.theme?null:'url(#arrow-'+edgeKind(e)+')');}
function orbit(list,r,start=0,arc=Math.PI*2){list.forEach((n,i)=>{let a=start+(i+.5)/list.length*arc;n.tx=Math.cos(a)*r;n.ty=Math.sin(a)*r})}
// Undirected breadth-first distance, preserving the original directed edges.
function shells(root){
 const levels=[[root],[],[],[],[]];
 for(const n of nodes){n.depth=4;n.links=[]}
 for(const {source:a,target:b} of (showThemes?[...edges,...themes]:edges)){
   a.links.push(b); b.links.push(a);
 }
 root.depth=0;
 for(let k=1;k<=3;k++)for(const parent of levels[k-1]){
   for(const n of parent.links)if(n.depth===4){n.depth=k;levels[k].push(n)}
 }
 levels[4]=nodes.filter(n=>n.depth===4);
 return levels;
}
// Reserve space for the circles first, then fit the closest covers first.
function placeCovers(small){
 const occupied=nodes.map(n=>[n.tx-n.radius-2,n.ty-n.radius-2,n.tx+n.radius+2,n.ty+n.radius+2]);
 const widths=small?[93,66,51,39,26,81]:[168,126,93,69,41,99];
 for(const n of [...nodes].sort((a,b)=>a.depth-b.depth)){

   const x=n.tx+n.radius+(n.depth===0?8:4);
   let best=Infinity;
   for(const ratio of [1,.9,.8,.7,.6,.52]){
     const width=Math.round(widths[n.depth]*ratio),height=Math.round(width*670/1280);
     for(const shift of (n.depth===0?[0,-.68,.68,-1.16,1.16,-1.65,1.65,-2,2]:[0,-.68,.68,-1.16,1.16])){
       const y=n.ty+(shift-.5)*height,box=[x,y,x+width,y+height];
       let score=(1-ratio)*5+Math.abs(shift);
       if(selected&&n.depth<4&&box[2]>w/2-3)score+=10;
       // Keep the highlighted arrows visible between the image and its node.
       if(n.depth<2)for(const target of n.links){
         const dx=target.tx-n.tx;
         if(dx<=0||target.depth>1)continue;
         const slope=(target.ty-n.ty)/dx;
         const a=n.ty+slope*(x-n.tx),b=n.ty+slope*Math.min(dx,box[2]-n.tx);
         if(Math.min(a,b)<box[3]+6&&Math.max(a,b)>y-6)score+=4;
       }
       for(const b of occupied){
         const dx=Math.min(box[2],b[2])-Math.max(x,b[0]),dy=Math.min(box[3],b[3])-Math.max(y,b[1]);
         if(dx>0&&dy>0)score+=20+dx*dy;
       }
       if(score<best){best=score;n.photo={x:x-n.tx,y:y-n.ty,width,height,box}}
     }
   }
   occupied.push(n.photo.box);
 }
 dots.select('.cover').transition().duration(430)
   .attr('x',n=>n.photo.x).attr('y',n=>n.photo.y)
   .attr('width',n=>n.photo.width).attr('height',n=>n.photo.height);
 dots.select('.frame').transition().duration(430)
   .attr('x',n=>n.photo.x).attr('y',n=>n.photo.y)
   .attr('width',n=>n.photo.width).attr('height',n=>n.photo.height);
 dots.select('.new-badge').transition().duration(430)
   .attr('transform',n=>'translate('+(n.photo.x+n.photo.width)+','+n.photo.y+')');
}

function layout(){
 if(!w||!h)return;
 const small=w<550,rx=Math.max(116,w/2-(small?46:88)),ry=Math.max(126,h/2-(small?114:88));
 const bands=[0,small ? .49 : .43,.75,1], ellipses=[];
 let scale=1;
 if(selected){
   const levels=shells(selected);
   selected.tx=selected.ty=0;selected.fx=selected.x;selected.fy=selected.y;
   for(let k=1;k<=3;k++){
     const group=levels[k],a=rx*bands[k],b=ry*bands[k];
     if(group.length)ellipses.push([a,b]);
     // Place related branches close to their parents while sharing the perimeter.
     const direction=n=>Math.atan2(d3.mean(n.links.filter(p=>p.depth===k-1),p=>p.ty)/ry,d3.mean(n.links.filter(p=>p.depth===k-1),p=>p.tx)/rx);
     if(k>1)group.sort((x,y)=>direction(x)-direction(y));
     const step=2*Math.PI/Math.max(1,group.length);
     let start=-Math.PI/2+.18;
     if(k>1&&group.length){
       const delta=group.map((n,i)=>direction(n)-step*i);
       start=Math.atan2(d3.sum(delta,Math.sin),d3.sum(delta,Math.cos));
     }
     group.forEach((n,i)=>{n.tx=a*Math.cos(start+i*step);n.ty=b*Math.sin(start+i*step)});
   }
   levels[4].forEach((n,i)=>{
     const angle=i*2.39996,r=1.22+Math.floor(i/24)*.22;
     n.tx=rx*r*Math.cos(angle);n.ty=ry*r*Math.sin(angle);
   });
 }else{
   const sorted=[...nodes].sort((a,b)=>a.group.localeCompare(b.group)||a.label.localeCompare(b.label));
   let offset=0,r=110;
   while(offset<sorted.length){let count=Math.max(1,Math.floor(2*Math.PI*r/145));orbit(sorted.slice(offset,offset+count),r,offset*.12);offset+=count;r+=110}
   scale=Math.min(1,Math.min(w,h)/(2*r));
   for(const n of nodes)n.depth=5;
 }
 rings.selectAll('ellipse').data(ellipses).join('ellipse').attr('class','ring').attr('rx',d=>d[0]).attr('ry',d=>d[1]);
 const sizes=small?[25,17,11,7,4,13]:[35,23,15,10,5,13];
 const fonts=small?[15,13,11,10,10,14]:[20,16,14,12,11,14];
 for(const n of nodes){n.radius=sizes[n.depth];n.font=fonts[n.depth]}
 placeCovers(small);
 dots.attr('data-depth',n=>n.depth).classed('dim',n=>n.depth===4).sort((a,b)=>b.depth-a.depth);
 dots.select('.hit').attr('r',n=>Math.max(n.radius+4,small?17:15));
 dots.select('text.label').style('font-size',n=>n.font+'px').attr('y',n=>n.radius+n.font+4)
   .each(function(n){n.tw=this.getComputedTextLength()});
 paths.style('opacity',e=>!selected?null:Math.max(e.source.depth,e.target.depth)===4 ? .055:e.theme ? .21:Math.max(e.source.depth,e.target.depth)===3 ? .36:Math.max(e.source.depth,e.target.depth)===2 ? .62:1);
 sim.force('collision').radius(n=>n.radius+6);
 sim.force('x').x(n=>n.tx);sim.force('y').y(n=>n.ty);sim.alpha(1).restart();
 svg.transition().duration(650).call(zoom.transform,d3.zoomIdentity.translate(w/2,h/2).scale(scale));
}
// Give nearer titles priority. Zooming in reveals crowded outer labels.
function captions(){
 const {k,x,y}=d3.zoomTransform(svg.node());
 const boxes=nodes.filter(n=>n.depth<4).map(n=>[n.x-n.radius,n.y-n.radius,n.x+n.radius,n.y+n.radius]);
 for(const n of nodes)if(n.photo){
   const p=n.photo,l=n.x+p.x,t=n.y+p.y;
   boxes.push([l-1,t-1,l+p.width+1,t+p.height+1]);
 }
 d3.selectAll(ng.selectAll('.node text.label').nodes().reverse()).each(function(n){
   if(!selected){this.style.pointerEvents='visiblePainted';this.style.opacity=1;this.setAttribute('x',0);this.setAttribute('y',Math.max(n.radius,n.photo?n.photo.y+n.photo.height:0)+n.font+5);return}
   const factor=1/Math.max(1,Math.min(k,1.7)),half=n.tw*factor/2+3;
   this.style.fontSize=n.font*factor+'px';
   const dx=Math.max(-half*.8,Math.min(half*.8,Math.max(-n.x+half+(5-x)/k,Math.min(0,(w-5-x)/k-half-n.x))));
   let visible=false;
   const positions=[[dx,n.radius+n.font+4],[dx,-n.radius-5],[dx,n.radius+n.font+10],[dx,-n.radius-11]];
   if(n.depth===1)for(const side of [Math.sign(n.x)||1,-Math.sign(n.x)||-1]){
     const shift=side*(half+n.radius+4);
     if((n.x+shift-half)*k+x>2&&(n.x+shift+half)*k+x<w-2)
       positions.push([shift,n.font*.34],[shift,n.font+8]);
   }
   for(const [offset,dy] of n.depth===4&&k<=1?[]:positions){
     const box=[n.x+offset-half,n.y+dy-n.font-4,n.x+offset+half,n.y+dy+6];
     if(n.depth&&boxes.some(b=>box[0]<b[2]&&box[2]>b[0]&&box[1]<b[3]&&box[3]>b[1]))continue;
     boxes.push(box);this.setAttribute('x',offset);this.setAttribute('y',dy);visible=true;break;
   }
   this.style.opacity=visible?1:0;
   this.style.pointerEvents=visible?'visiblePainted':'none';
 });
}
function list(id,label,items){const el=$(id);el.replaceChildren();const h=document.createElement('h3');h.textContent=label+' ('+items.length+')';el.append(h);if(!items.length){const p=document.createElement('span');p.className='muted';p.textContent='台帳に確認済みのリンクなし';el.append(p)}for(const n of items){const b=document.createElement('button');b.textContent=n.label;b.onclick=()=>select(n);el.append(b)}}
function select(d){selectedId=d.id;track('select',{article:d.id});clearTimeout(pending);if(selected){selected.fx=null;selected.fy=null}selected=d;outSet=new Set(edges.filter(e=>e.source===d).map(e=>e.target.id));inSet=new Set(edges.filter(e=>e.target===d).map(e=>e.source.id));near=new Set([...outSet,...inSet]);dots.classed('focus',n=>n===d).classed('near',n=>near.has(n.id)).classed('dim',n=>n!==d&&!near.has(n.id));dots.select('.frame').attr('stroke',n=>n===d?'#dffbff':outSet.has(n.id)?palette.out:inSet.has(n.id)?palette.in:colors(n.group));dots.filter(n=>n===d).raise();$('title').textContent=d.title||d.label;$('titleStatus').textContent=d.title?'':'正式タイトルは台帳未収録';$('meta').textContent=d.group+(d.date?' · '+d.date:'');$('open').href=d.url;$('open').hidden=false;list('outList','この記事からのおすすめ',[...outSet].map(id=>byId.get(id)));list('inList','この記事へのおすすめ',[...inSet].map(id=>byId.get(id)));if(showThemes){list('themeList','テーマ関連（参考）',[...new Set(themes.filter(e=>e.source===d||e.target===d).map(e=>e.source===d?e.target:e.source))])}else $('themeList').replaceChildren();setPaths();layout()}
function resize(){const b=svg.node().getBoundingClientRect();w=b.width;h=b.height;if(w&&h)layout()}new ResizeObserver(resize).observe(svg.node());
$('plus').onclick=()=>{track('zoom_in');svg.transition().duration(200).call(zoom.scaleBy,1.3)};$('minus').onclick=()=>{track('zoom_out');svg.transition().duration(200).call(zoom.scaleBy,1/1.3)};
$('reset').onclick=()=>{track('reset');clearTimeout(pending);if(selected){selected.fx=null;selected.fy=null}selected=null;outSet.clear();inSet.clear();near.clear();dots.classed('focus near dim',false);dots.select('.frame').attr('stroke',n=>colors(n.group));$('title').textContent='記事を選択';$('titleStatus').textContent='';$('meta').textContent='全体表示';$('open').hidden=true;for(const id of ['outList','inList','themeList'])$(id).replaceChildren();setPaths();layout()};
$('related').onclick=()=>{track('toggle_themes');showThemes=!showThemes;$('related').setAttribute('aria-pressed',showThemes);$('related').textContent=showThemes?'テーマ関連を隠す':'テーマ関連を表示';$('themeLegend').hidden=!showThemes;if(selected)select(selected);else {setPaths();draw()}};
$('search').oninput=()=>{const q=$('search').value.trim().toLowerCase(),r=$('results');r.replaceChildren();r.hidden=!q;if(!q)return;const found=nodes.filter(n=>(n.label+' '+(n.title||'')).toLowerCase().includes(q));if(!found.length){r.textContent='該当記事なし';return}for(const d of found.slice(0,30)){const b=document.createElement('button');b.textContent=d.title||d.label;b.onclick=()=>{select(d);r.hidden=true;$('search').value=''};r.append(b)}};$('search').onkeydown=e=>{if(e.key==='Escape')$('results').hidden=true;if(e.key==='Enter')$('results').querySelector('button')?.click()};
document.addEventListener('pointerdown',e=>{if(!$('results').contains(e.target)&&e.target!==$('search'))$('results').hidden=true});
document.addEventListener('click',e=>{const a=e.target.closest('a');if(a)track('outbound',{destination:a.href,article:selectedId})});
// Galaxy switching: note (this graph) / Qiita / X (Coming Soon for now).
let galaxy='note';
function switchGalaxy(dest){
 if(dest===galaxy)return;
 galaxy=dest;
 track('galaxy_switch',{destination:dest});
 const away=dest!=='note';
 document.body.classList.toggle('galaxy-away',away);
 $('comingSoon').hidden=!away;
 if(away){
   $('comingGalaxy').textContent=(dest==='qiita'?'Qiita':'X')+'星系';
   $('results').hidden=true;
   $('backToNote').focus();
 }else{
   resize();
 }
}
$('galaxyQiita').onclick=()=>switchGalaxy('qiita');
$('galaxyX').onclick=()=>switchGalaxy('x');
$('backToNote').onclick=()=>switchGalaxy('note');
$('summary').textContent=nodes.length+' 記事 · '+edges.length+' 確認済み推薦 · 台帳 '+data.updated;
const requestedArticle=new URLSearchParams(window.location.search).get('article');
setPaths();resize();select(byId.get(requestedArticle)||byId.get('n7a59f5a9ec8c')||nodes.reduce((best,n)=>edges.filter(e=>e.source===n||e.target===n).length>edges.filter(e=>e.source===best||e.target===best).length?n:best,nodes[0]));
})().catch(e=>{document.getElementById('title').textContent='相関図を読み込めませんでした。再読み込みしてください。';console.error(e)});
