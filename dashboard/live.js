const MAX_SNAPSHOT_BYTES = 96 * 1024;
const NO_FIX = {valid:false};

function summary(snapshot) {
  return {
    received_ms: snapshot.capturedMs,
    relay_ms: snapshot.relayMs,
    obd_count: Object.keys(snapshot.state.obd.values).length,
    track_count: snapshot.state.track.length,
  };
}

function record(v) { return v && typeof v === "object" && !Array.isArray(v); }

async function decode(request) {
  const declared = Number(request.headers.get("content-length"));
  if (declared > MAX_SNAPSHOT_BYTES) return {status:413};
  if (!request.body || !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return {status:415};
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", {fatal:true});
  let size = 0;
  let text = "";
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SNAPSHOT_BYTES) {
        await reader.cancel();
        return {status:413};
      }
      text += decoder.decode(value, {stream:true});
    }
    const {capturedMs,state} = JSON.parse(text + decoder.decode());
    if (!Number.isSafeInteger(capturedMs) || capturedMs < 1 || capturedMs > Date.now() + 5000 ||
        !record(state) || !record(state.c) || !record(state.obd) || !record(state.obd.values) ||
        Object.keys(state.obd.values).length > 140 || !record(state.gnss) ||
        !Array.isArray(state.track) || state.track.length > 600) return {status:400};
    return {status:200,capturedMs,state};
  } catch {
    return {status:400};
  }
}

export class VehicleLive {
  constructor(ctx) { this.storage = ctx.storage; }

  async fetch(request) {
    if (request.method === "POST") {
      const snap = await decode(request);
      if (snap.status !== 200) return new Response("Invalid live payload", {status:snap.status});
      const next = {capturedMs:snap.capturedMs, state:snap.state, relayMs:Date.now()};
      const saved = await this.storage.transaction(async tx => {
        const previous = await tx.get("latest");
        if (previous && previous.capturedMs > next.capturedMs) return previous;
        await tx.put("latest",next);
        return next;
      });
      return Response.json(summary(saved));
    }

    const current = await this.storage.get("latest");
    if (new URL(request.url).pathname === "/internal/summary") {
      return current ? Response.json(summary(current)) : new Response("No vehicle data", {status:404});
    }
    const now = Date.now();
    const age = current ? (now-current.capturedMs)/1000 : null;
    const utc = new Date(now).toISOString();
    const base = {utc, session:"C 車載", source_age_s:age, state_age_s:0,
      c:{}, a:{}, host:{}, obd:{state:"waiting",values:{},updated:null}, gnss:NO_FIX, track:[],history:[]};
    if (!current) return Response.json(base);
    const s = current.state;
    const fresh = age >= -5 && age <= 35;
    return Response.json({
      ...base,
      c: fresh ? s.c : base.c,
      obd: fresh ? s.obd : base.obd,
      gnss: fresh ? s.gnss : NO_FIX,
      track:s.track,
      latest_received_ms:current.capturedMs,
      relay_ms:current.relayMs,
    });
  }
}
