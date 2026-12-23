import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const data=JSON.parse(await fs.readFile(new URL('./generated.json',import.meta.url),'utf8'));
assert.equal(data.schemaVersion,1);assert.match(data.updated,/^\d{4}-\d{2}-\d{2}$/);
const ids=new Set();
const nodes=data.nodes.map(({id,url,label,title,group,date})=>{
 assert.match(id,/^n[0-9a-f]{12}$/); assert.equal(url,'https://note.com/deft_llama956/n/'+id);assert.ok(!ids.has(id));ids.add(id);assert.ok(typeof label==='string'&&label.trim()&&label.length<=100);assert.ok(title===null||typeof title==='string'&&title.length<=500);assert.ok(typeof group==='string'&&group.length<=100);assert.ok(!date||/^\d{4}-\d{2}-\d{2}$/.test(date));return {id,url,label,title,group,date};
});
assert.ok(nodes.length);function cleanEdges(items){const seen=new Set();return items.map(({source,target})=>{assert.ok(ids.has(source)&&ids.has(target)&&source!==target);const key=source+'>'+target;assert.ok(!seen.has(key),'duplicate '+key);seen.add(key);return {source,target}})}
const graph={updated:data.updated,nodes,edges:cleanEdges(data.edges),themes:cleanEdges(data.themes||[])};
await fs.rm('dist',{recursive:true,force:true});await fs.mkdir('dist');
for(const file of ['index.html','app.js'])await fs.copyFile(file,'dist/'+file);
await fs.copyFile('node_modules/d3/dist/d3.min.js','dist/d3.min.js');
await fs.copyFile('node_modules/d3/LICENSE','dist/D3-LICENSE.txt');
import {covers} from './covers.mjs';
await covers(nodes);
await fs.writeFile('dist/graph.json',JSON.stringify(graph));
console.log(nodes.length+' nodes, '+graph.edges.length+' recommendations, '+graph.themes.length+' thematic links');
