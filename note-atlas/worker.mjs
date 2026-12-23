// Only the allowlisted build output is served. No GitHub access at runtime.
// Analytics: POST /api/event writes to Workers Analytics Engine (binding ANALYTICS),
// D1 (binding DB, table atlas_events) and structured Workers Logs. No IP address is stored;
// visitor is a random UUID the browser keeps in localStorage.
const ALLOWED = new Set(['pageview','select','open_note','outbound','search','zoom_in','zoom_out','reset','toggle_themes','galaxy_switch','heartbeat','hidden','visible','exit']);
function clean(v, max = 300) { return typeof v === 'string' ? v.slice(0, max) : ''; }
async function handleEvent(request, env) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  let body;
  try { body = await request.json(); } catch { return new Response('Bad request', { status: 400 }); }
  const type = clean(body.type, 32);
  if (!ALLOWED.has(type)) return new Response('Bad request', { status: 400 });
  const cf = request.cf || {};
  const event = {
    type,
    visitor: clean(body.visitor, 64),
    session: clean(body.session, 64),
    article: clean(body.article || body.selected, 32),
    destination: clean(body.destination, 300),
    via: clean(body.via, 32),
    referrer: clean(body.referrer, 300),
    path: clean(body.path, 200),
    utm_source: clean(body.utm_source, 100),
    utm_medium: clean(body.utm_medium, 100),
    utm_campaign: clean(body.utm_campaign, 100),
    viewport: clean(body.viewport, 32),
    lang: clean(body.lang, 32),
    tz: clean(body.tz, 64),
    country: clean(cf.country, 8),
    colo: clean(cf.colo, 8),
    elapsed_ms: Number.isFinite(body.elapsed) ? Math.min(Math.max(body.elapsed, 0), 86400000) : 0,
    actions: Number.isFinite(body.actions) ? Math.min(Math.max(body.actions, 0), 100000) : 0,
  };
  console.log(JSON.stringify({ atlas_event: event }));
  try {
    env.ANALYTICS?.writeDataPoint({
      // visitor is appended last so existing blob positions keep their meaning.
      blobs: [event.type, event.session, event.article, event.destination, event.via, event.referrer, event.path, event.utm_source, event.utm_medium, event.utm_campaign, event.viewport, event.lang, event.tz, event.country, event.colo, event.visitor],
      doubles: [event.elapsed_ms, event.actions],
      indexes: [event.session || 'anonymous'],
    });
  } catch (e) { console.log(JSON.stringify({ atlas_event_error: String(e) })); }
  try {
    if (env.DB) {
      await env.DB.prepare(
        'INSERT INTO atlas_events (ts, type, visitor, session, article, destination, via, referrer, path, utm_source, utm_medium, utm_campaign, viewport, lang, tz, country, colo, elapsed_ms, actions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(
        Date.now(), event.type, event.visitor, event.session, event.article, event.destination,
        event.via, event.referrer, event.path, event.utm_source, event.utm_medium, event.utm_campaign,
        event.viewport, event.lang, event.tz, event.country, event.colo,
        Math.round(event.elapsed_ms), Math.round(event.actions)
      ).run();
    }
  } catch (e) { console.log(JSON.stringify({ atlas_event_db_error: String(e) })); }
  return new Response(null, { status: 204 });
}
export default { async fetch(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/api/event') return handleEvent(request, env);
  if (!['GET','HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
  if (!['/','/index.html','/app.js','/d3.min.js','/graph.json','/D3-LICENSE.txt'].includes(url.pathname) && !/^\/covers\/n[a-f0-9]{12}\.(?:jpg|webp|png|avif|gif)$/.test(url.pathname)) return new Response('Not found', { status: 404 });
  const r = await env.ASSETS.fetch(request);
  const headers = new Headers(r.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  headers.set('Cache-Control', 'no-cache');
  return new Response(r.body, { status: r.status, headers });
} };
