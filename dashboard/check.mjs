import { strict as assert } from "node:assert";
import worker from "./index.js";

const host = "https://dashboard.karin-lab.com";
const snapshot = {utc:"2026-12-31T06:00:00Z",source_age_s:1,latest_received_ms:1798696800000,obd:{values:{}}};
const embedded = '<!doctype html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\';"></head><body><script>originalChart()</script>車両の収集は停止中です。停車後にご覧ください。</body>';
let reads = 0, liveReads = 0;
const env = {
  PUBLISH_AUD:"publisher-aud",
  VEHICLE_LIVE: {getByName(name) {
    assert.equal(name,"terminal6-c");
    return {async fetch() {liveReads++; return Response.json(snapshot);}};
  }},
  VIEWS: {async getWithMetadata(name) {
    reads++;
    return {value:name === "plots" ? embedded : name,metadata:{script:"a".repeat(43)+"="}};
  }}
};
const viewer = {access:{aud:"viewer-aud"}};
const publisher = {access:{aud:"publisher-aud"}};
const fetchView = (path,method="GET",context=viewer) =>
  worker.fetch(new Request(host+path,{method}),env,context);

assert.equal((await worker.fetch(new Request(host+"/plots"),env,{})).status,403);
assert.equal((await worker.fetch(new Request("https://invalid.example/plots"),env,viewer)).status,403);
assert.equal((await fetchView("/plots","GET",publisher)).status,403);
for(const path of ["/logs","/config","/pids/key","/secrets"]) {
  assert.equal((await fetchView(path)).status,404);
}
assert.equal((await fetchView("/plots","POST")).status,405);
assert.equal(reads,0);

const plots=await fetchView("/plots");
assert.equal(plots.status,200);
assert.equal(plots.headers.get("Cache-Control"),"private, no-store");
assert.match(plots.headers.get("Content-Security-Policy"),/sha256-/);
assert.match(plots.headers.get("Content-Security-Policy"),/connect-src 'self'/);
const html=await plots.text();
assert.match(html,/plots-live\.js/);
assert.match(html,/最新10分（ライブ）/);
assert.match(html,/connect-src 'self'/);
assert.match(html,/originalChart\(\)/);

const liveJs=await fetchView("/plots-live.js");
assert.equal(liveJs.status,200);
assert.match(liveJs.headers.get("Content-Type"),/javascript/);
const js=await liveJs.text();
assert.match(js,/PERIOD_MS = 1000/);
assert.match(js,/fetch\('\/api\/state'/);
assert.match(js,/source_age_s/);
assert.equal((await fetchView("/plots-live.js","POST")).status,405);

const liveDashboard=await (await fetchView("/dashboard.js")).text();
assert.match(liveDashboard,/const period = 1000;/);
assert.equal((await fetchView("/api/state")).status,200);
assert.equal(liveReads,1);
for(const path of ["/","/live","/pids","/status"]) assert.equal((await fetchView(path)).status,200);
assert.equal(await (await fetchView("/pids","HEAD")).text(),"");
assert.equal((await fetchView("/api/vehicle-publish","GET",viewer)).status,403);
assert.equal((await fetchView("/api/vehicle-publish","GET",publisher)).status,200);
assert.equal((await worker.fetch(new Request(host+"/plots"),{},viewer)).status,503);
console.log("Access, live 1s API, archived plots, CSP and cache tests OK");
