import fs from 'node:fs/promises';
const pause=ms=>new Promise(done=>setTimeout(done,ms));
async function read(url){
 const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!res.ok)throw Error('HTTP '+res.status);
 return res;
}
function imageURL(src){
 if(!src)return;
 const u=new URL(src.replaceAll('&amp;','&'));
 if(u.hostname!=='assets.st-note.com'||u.protocol!=='https:'||u.port||u.username||u.password||!/^\/(production\/|img\/)/.test(u.pathname))return;
 u.search='?width=240&height=126&fit=bounds&quality=80';
 return u;
}
export async function covers(nodes){
 const items=new Map(nodes.map(n=>[n.id,n])),urls=new Map();
 for(let page=1;page<=Math.ceil(nodes.length/5)+2;page++){
   try{
     const {data}=await (await read('https://note.com/api/v2/creators/deft_llama956/contents?kind=note&page='+page)).json();
     const before=urls.size;
     for(const entry of data.contents){
       if(!items.has(entry.key))continue;
       const url=imageURL(entry.eyecatch||entry.eyecatchUrl||entry.thumbnailExternalUrl);
       if(url)urls.set(entry.key,url);
     }
     if(data.isLastPage||urls.size===nodes.length||urls.size===before)break;
     await pause(200);
   }catch(err){console.log('Index lookup ended',err.message.slice(0,30));break}
 }
 console.log('Cover index matches:',urls.size);
 await fs.mkdir('dist/covers',{recursive:true});
 let total=0,failed=0;
 const queue=nodes.slice();
 async function download(n){
   let url=urls.get(n.id);
   if(!url&&n.id==='n1cf5bc7a2fc4')url=imageURL('https://assets.st-note.com/img/1791229018-gwG4BYnDIAFX6tM2qxdpE0N8.png');
   if(!url){
     const html=await (await read(n.url)).text();
     const meta=html.match(/<meta\b[^>]*property=["']og:image["'][^>]*>/i)?.[0];
     url=imageURL(meta?.match(/\bcontent=["']([^"']+)/i)?.[1]);
   }
   if(!url)return;
   const res=await read(url);
   const ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/avif':'avif','image/gif':'gif'})[res.headers.get('content-type')?.split(';')[0]];
   if(!ext)throw Error('invalid image');
   const buf=Buffer.from(await res.arrayBuffer());
   if(!buf.length||buf.length>1500000)throw Error('invalid size');
   const path='/covers/'+n.id+'.'+ext;
   await fs.writeFile('dist'+path,buf);
   n.cover=path;total+=buf.length;
 }
 async function run(){
   while(queue.length){
     const n=queue.shift();
     try{await download(n)}
     catch(e){
       if(failed++<5)console.log('Missing cover',n.id,e.message.slice(0,30));
     }
     await pause(120);
   }
 }
 await Promise.all(Array.from({length:4},run));
 console.log('Atlas covers:',nodes.filter(n=>n.cover).length,'of',nodes.length,'bytes:',total);
 if(nodes.filter(n=>n.cover).length<nodes.length*.9)throw Error('Cover source unavailable, preserving prior deployment');
}
