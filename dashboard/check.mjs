import { strict as assert } from "node:assert";
import worker from "./index.js";

const host = "https://dashboard.karin-lab.com";
let reads=0;
const env = { VIEWS: { async getWithMetadata(name) {
  ++reads;
  return { value:name, metadata:{script:"a".repeat(43)+"="} };
} } };
const context = { access:{} };
const fetchView = (path,method="GET")=>worker.fetch(new Request(host+path,{method}),env,context);

assert.equal((await worker.fetch(new Request(host+"/pids"),env,{})).status,403);
assert.equal((await worker.fetch(new Request("https://example.org/pids"),env,context)).status,403);
for(const path of ["/api/state","/logs","/index.js","/readme","/config","/test","/pids/key"]) {
  assert.equal((await fetchView(path)).status,404);
}
assert.equal((await fetchView("/pids","POST")).status,405);
assert.equal(reads,0);
for (const path of ["/","/plots","/pids","/status","/pids/"]) {
  const res=await fetchView(path);
  assert.equal(res.status,200);
  assert.equal(res.headers.get("Cache-Control"),"private, no-store");
  const name=path.split("/")[1]||"plots";
  assert.equal(await res.text(),name);
  assert.equal(res.headers.get("Content-Security-Policy").includes("sha256-"),name==="plots");
}
assert.equal(await (await fetchView("/pids","HEAD")).text(),"");
assert.equal((await worker.fetch(new Request(host),{},context)).status,503);
console.log("Access gate, read-only routes, CSP, cache and error responses OK");
