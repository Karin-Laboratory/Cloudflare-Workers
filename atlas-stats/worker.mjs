// karin-atlas-stats: private analytics dashboard for note-atlas.
// Reads the D1 table `atlas_events` (binding DB) written by karin-note-atlas and
// renders one HTML page. No static assets, no client-side JS.
//
// Auth: Cloudflare Access must sit in front of this Worker (workers_dev is
// disabled, so there is no public *.workers.dev route). As defense in depth
// we also reject requests without the Cf-Access-Jwt-Assertion header that
// Access injects. The JWT itself is validated by Access, not here.
const GRAPH_URL = 'https://note-atlas.karin-lab.com/graph.json';
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PERIODS = [
  { days: 1, label: '今日' },
  { days: 7, label: '直近7日' },
  { days: 30, label: '直近30日' },
  { days: 0, label: '全期間' },
];

// --- small helpers -----------------------------------------------------------
// Everything interpolated into HTML goes through esc(): referrer, destination,
// utm_* etc. are attacker-controlled strings stored from /api/event.
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const num = v => (Number(v) || 0).toLocaleString('ja-JP');
const trunc = (s, max) => (s.length > max ? s.slice(0, max) + '…' : s);
function dur(ms) {
  const s = Math.round((Number(ms) || 0) / 1000);
  if (s < 60) return s + '秒';
  const m = Math.floor(s / 60);
  if (m < 60) return m + '分' + (s % 60 ? (s % 60) + '秒' : '');
  return Math.floor(m / 60) + '時間' + (m % 60 ? (m % 60) + '分' : '');
}
const dtf = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const df = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' });

// Start of the period in epoch ms. days=1 is today (JST), days=7 is today and
// the previous 6 days, days=0 is all time.
function periodStart(days, now) {
  if (days === 0) return 0;
  const jst = new Date(now + JST_OFFSET_MS);
  const todayStartUtc = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate()) - JST_OFFSET_MS;
  return todayStartUtc - (days - 1) * DAY_MS;
}

// --- article titles and permalinks from graph.json ---------------------------
let articleCache = { at: 0, map: new Map() };
async function loadArticles() {
  if (articleCache.map.size && Date.now() - articleCache.at < 60 * 60 * 1000) return articleCache.map;
  try {
    const r = await fetch(GRAPH_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
    if (!r.ok) throw new Error('graph.json HTTP ' + r.status);
    const data = await r.json();
    const map = new Map();
    for (const n of data.nodes || []) {
      if (n?.id) map.set(n.id, { title: n.title || n.label || n.id, url: articleUrl(n.url, n.id) });
    }
    articleCache = { at: Date.now(), map };
    return map;
  } catch (e) {
    console.log(JSON.stringify({ atlas_stats_graph_error: String(e) }));
    return articleCache.map; // stale copy, or empty -> IDs are shown as-is
  }
}
// note article URLs look like https://note.com/<user>/n/<articleId>
function noteArticleId(destination) {
  try {
    const u = new URL(destination || '');
    if (u.hostname !== 'note.com' || !['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port) return '';
    const m = /^\/[^/]+\/n\/(n[0-9a-f]{12})\/?$/i.exec(u.pathname);
    return m ? m[1].toLowerCase() : '';
  } catch { return ''; }
}
// Only link to an article permalink. Never carry log query strings or fragments.
function articleUrl(destination, id) {
  if (!id || noteArticleId(destination) !== id) return '';
  const author = new URL(destination).pathname.split('/')[1];
  return /^[a-z0-9_]+$/i.test(author) ? `https://note.com/${author}/n/${id}` : '';
}
function destinationLabel(destination) {
  try {
    const u = new URL(destination);
    return u.hostname + u.pathname;
  } catch {
    return destination || '(なし)';
  }
}

// --- HTML fragments ----------------------------------------------------------
function table(headers, rows) {
  if (!rows.length) return '<p class="muted">データなし</p>';
  return `<div class="scroll"><table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
const tr = cells => `<tr>${cells.join('')}</tr>`;
const td = (html, cls = '') => `<td${cls ? ` class="${cls}"` : ''}>${html}</td>`; // html must already be escaped
function barRow(label, value, max) {
  const pct = max > 0 && value > 0 ? Math.max(1, Math.round((value / max) * 100)) : 0;
  return `<div class="bar-row"><span class="bar-label">${esc(label)}</span><span class="bar-track"><span class="bar" style="width:${pct}%"></span></span><span class="bar-value">${num(value)}</span></div>`;
}
function bars(entries) {
  if (!entries.length) return '<p class="muted">データなし</p>';
  const max = Math.max(...entries.map(e => e[1]));
  return entries.map(([label, value]) => barRow(label, value, max)).join('');
}
const topEntries = (map, limit) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);

// --- dashboard ---------------------------------------------------------------
const SCOPES = [
  { id: 'public', label: '一般訪問者のみ' },
  { id: 'internal', label: '内部アクセスのみ' },
  { id: 'all', label: '全アクセス' },
];
const INTERNAL = `(EXISTS (SELECT 1 FROM atlas_internal_ids i WHERE i.kind = 'visitor' AND i.id = e.visitor)
  OR EXISTS (SELECT 1 FROM atlas_internal_ids i WHERE i.kind = 'session' AND i.id = e.session))`;
function scopeQuery(sql, scope) {
  if (scope === 'all') return sql;
  const predicate = scope === 'internal' ? INTERNAL : 'NOT ' + INTERNAL;
  // One common filtered relation for every metric, including both sides
  // of conversion and every subquery. Preserve rowid for stable sorting.
  return `WITH scoped_events AS (SELECT e.rowid AS rowid, e.* FROM atlas_events e WHERE ${predicate}) `
    + sql.replace(/\batlas_events\b/g, 'scoped_events');
}
async function dashboard(env, days, scope) {
  const now = Date.now();
  const since = periodStart(days, now);
  const q = async (sql, ...binds) => (await env.DB.prepare(scopeQuery(sql, scope)).bind(...binds).all()).results || [];

  const [catalog, summaryRows, conversionRows, sourceRows, transitionRows, dwellRows, typeRows, recentRows,
    exitRows, lastOutboundRows, popularityRows, selectRows, envRows, hourRows, weekdayRows] = await Promise.all([
    loadArticles(),
    q(`SELECT
         COUNT(*) AS total,
         COUNT(DISTINCT NULLIF(visitor, '')) AS visitors,
         COUNT(DISTINCT NULLIF(session, '')) AS sessions,
         COALESCE(SUM(type = 'pageview'), 0) AS pageviews,
         COUNT(DISTINCT CASE WHEN type = 'pageview' THEN NULLIF(session, '') END) AS pv_sessions
       FROM atlas_events WHERE ts >= ?`, since),
    // Only sessions with a pageview in this period are eligible. Deduplicate
    // by session after validating both kinds of article-open destination.
    q(`SELECT DISTINCT e.session, e.destination FROM atlas_events e
       WHERE e.ts >= ? AND e.session <> '' AND e.type IN ('open_note', 'outbound')
         AND EXISTS (SELECT 1 FROM atlas_events p WHERE p.session = e.session
                     AND p.ts >= ? AND p.type = 'pageview')`, since, since),
    q(`SELECT referrer, utm_source, visitor, COUNT(*) AS c FROM atlas_events
       WHERE ts >= ? AND type = 'pageview' GROUP BY referrer, utm_source, visitor`, since),
    // destination is like https://note.com/<user>/n/<id>, hence the extra % segment.
    q(`SELECT destination, COUNT(*) AS c FROM atlas_events
       WHERE ts >= ? AND type IN ('open_note', 'outbound') AND destination LIKE '%note.com/%/n/%'
       GROUP BY destination`, since),
    q(`SELECT MAX(elapsed_ms) AS m FROM atlas_events WHERE ts >= ? AND session <> '' GROUP BY session`, since),
    q(`SELECT type, COUNT(*) AS c FROM atlas_events WHERE ts >= ? GROUP BY type ORDER BY c DESC`, since),
    q(`SELECT ts, type, visitor, session, article, destination, via, elapsed_ms, actions FROM atlas_events
       WHERE ts >= ? ORDER BY ts DESC, rowid DESC LIMIT 50`, since),
    q(`SELECT destination, COUNT(*) AS c FROM atlas_events WHERE ts >= ? AND type = 'exit'
       GROUP BY destination ORDER BY c DESC`, since),
    q(`SELECT destination, COUNT(*) AS c FROM (
         SELECT destination,
                ROW_NUMBER() OVER (PARTITION BY session ORDER BY ts DESC, rowid DESC) AS rn
         FROM atlas_events WHERE ts >= ? AND type = 'outbound' AND session <> ''
       ) WHERE rn = 1 GROUP BY destination`, since),
    q(`SELECT article,
         COALESCE(SUM(type = 'select'), 0) AS selects,
         COALESCE(SUM(type = 'open_note'), 0) AS opens
       FROM atlas_events WHERE ts >= ? AND article <> '' AND type IN ('select', 'open_note')
       GROUP BY article`, since),
    q(`SELECT session, visitor, article, ts FROM atlas_events
       WHERE ts >= ? AND type = 'select' AND article <> '' ORDER BY ts ASC, rowid ASC`, since),
    q(`SELECT viewport, lang, country, COUNT(*) AS c FROM atlas_events
       WHERE ts >= ? AND type = 'pageview' GROUP BY viewport, lang, country`, since),
    q(`SELECT CAST(strftime('%H', ts / 1000, 'unixepoch', '+9 hours') AS INTEGER) AS h, COUNT(*) AS c
       FROM atlas_events WHERE ts >= ? AND type = 'pageview' GROUP BY h`, since),
    q(`SELECT CAST(strftime('%w', ts / 1000, 'unixepoch', '+9 hours') AS INTEGER) AS w, COUNT(*) AS c
       FROM atlas_events WHERE ts >= ? AND type = 'pageview' GROUP BY w`, since),
  ]);

  // Old logs may reference articles no longer in the graph. Keep inferred URLs
  // local to this request, separate from the cached public catalog.
  const loggedUrls = new Map();
  for (const rows of [transitionRows, lastOutboundRows, recentRows, exitRows]) {
    for (const { destination } of rows) {
      if (!destination) continue;
      const id = noteArticleId(destination);
      if (id && !catalog.get(id)?.url && !loggedUrls.has(id)) {
        const url = articleUrl(destination, id);
        if (url) loggedUrls.set(id, url);
      }
    }
  }
  function articleLink(id, html) {
    const url = catalog.get(id)?.url || loggedUrls.get(id);
    return url ? `<a class="article" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${html}</a>` : html;
  }
  function articleCell(id) {
    const title = catalog.get(id)?.title;
    return articleLink(id, !title || title === id
      ? `<span class="mono">${esc(id)}</span>`
      : `${esc(title)} <span class="muted mono">${esc(id)}</span>`);
  }
  function destinationCell(destination, via) {
    const id = destination && noteArticleId(destination);
    const label = id ? catalog.get(id)?.title || id : destination ? destinationLabel(destination) : '';
    const text = trunc([label, via].filter(Boolean).join(' / ') || '—', 80);
    if (!id) return esc(text);
    // Apply the original 80-character limit before markup, leaving via outside the link.
    const shown = label.length > 80 ? text : label;
    return articleLink(id, esc(shown)) + esc(text.slice(shown.length));
  }

  const s = summaryRows[0] || {};
  const convSessions = new Set(conversionRows.filter(r => noteArticleId(r.destination)).map(r => r.session)).size;
  const convRate = s.pv_sessions > 0 ? ((convSessions / s.pv_sessions) * 100).toFixed(1) + '%' : '—';

  // 1. Traffic sources: utm_source wins, else referrer host, else direct.
  const sources = new Map();
  for (const r of sourceRows) {
    let key;
    if (r.utm_source) key = 'utm: ' + r.utm_source;
    else if (r.referrer) {
      try { key = new URL(r.referrer).hostname; } catch { key = trunc(r.referrer, 60); }
    } else key = '(直接・不明)';
    const entry = sources.get(key) || { count: 0, visitors: new Set() };
    entry.count += r.c;
    if (r.visitor) entry.visitors.add(r.visitor);
    sources.set(key, entry);
  }
  const sourceTable = table(['流入元', 'pageview', '訪問者'],
    [...sources.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 20)
      .map(([key, v]) => tr([td(esc(key)), td(num(v.count), 'r'), td(num(v.visitors.size), 'r')])));

  // 2. Transitions to note articles (open_note + outbound), by article ID.
  const transitions = new Map();
  for (const r of transitionRows) {
    const id = noteArticleId(r.destination);
    if (id) transitions.set(id, (transitions.get(id) || 0) + r.c);
  }
  const transitionTable = table(['記事', '遷移回数'],
    topEntries(transitions, 20).map(([id, c]) => tr([td(articleCell(id)), td(num(c), 'r')])));

  // 3. Dwell time: per-session max elapsed_ms (time of the last event seen).
  const dwell = dwellRows.map(r => Number(r.m) || 0).sort((a, b) => a - b);
  const dwellAvg = dwell.length ? dwell.reduce((a, b) => a + b, 0) / dwell.length : 0;
  const dwellMedian = dwell.length
    ? (dwell.length % 2 ? dwell[(dwell.length - 1) / 2] : (dwell[dwell.length / 2 - 1] + dwell[dwell.length / 2]) / 2)
    : 0;
  const dwellTable = dwell.length
    ? table(['', '滞在時間'], [
        tr([td('平均'), td(esc(dur(dwellAvg)), 'r')]),
        tr([td('中央値'), td(esc(dur(dwellMedian)), 'r')]),
        tr([td('最大'), td(esc(dur(dwell[dwell.length - 1])), 'r')]),
        tr([td('対象セッション'), td(num(dwell.length), 'r')]),
      ])
    : '<p class="muted">データなし</p>';

  // 4. Event type counts + most recent 50 events.
  const typeTable = table(['type', '回数'],
    typeRows.map(r => tr([td(`<span class="mono">${esc(r.type)}</span>`), td(num(r.c), 'r')])));
  const recentTable = table(['時刻 (JST)', 'type', '記事', '遷移先 / via', '経過', 'visitor'],
    recentRows.map(r => tr([
      td(esc(dtf.format(r.ts)), 'nowrap'),
      td(`<span class="mono">${esc(r.type)}</span>`),
      td(r.article ? articleCell(r.article) : '<span class="muted">—</span>'),
      td(destinationCell(r.destination, r.via)),
      td(esc(dur(r.elapsed_ms)), 'r nowrap'),
      td(`<span class="mono muted">${esc((r.visitor || '').slice(0, 8) || '—')}</span>`),
    ])));

  // 5. Exits: exit-event destination, and each session's last outbound target.
  const exitLabels = { note: 'noteへ遷移直後 (note)', leave: 'そのまま離脱 (leave)' };
  const exitTable = table(['exit destination', 'セッション'],
    exitRows.map(r => {
      const label = exitLabels[r.destination] || r.destination || '(なし)';
      return tr([td(articleLink(noteArticleId(r.destination), esc(label))), td(num(r.c), 'r')]);
    }));
  const lastOutbound = new Map();
  for (const r of lastOutboundRows) {
    const key = noteArticleId(r.destination) || r.destination || '(なし)';
    lastOutbound.set(key, (lastOutbound.get(key) || 0) + r.c);
  }
  const lastOutboundTable = table(['最後の outbound 先', 'セッション'],
    topEntries(lastOutbound, 20).map(([key, c]) => tr([
      td(catalog.has(key) ? articleCell(key) : articleLink(key, esc(trunc(destinationLabel(key), 80)))),
      td(num(c), 'r'),
    ])));

  // 6. Article popularity by select / open_note.
  const bySelects = [...popularityRows].filter(r => r.selects > 0).sort((a, b) => b.selects - a.selects).slice(0, 15);
  const byOpens = [...popularityRows].filter(r => r.opens > 0).sort((a, b) => b.opens - a.opens).slice(0, 15);
  const selectTable = table(['記事', 'select', 'open'],
    bySelects.map(r => tr([td(articleCell(r.article)), td(num(r.selects), 'r'), td(num(r.opens), 'r')])));
  const openTable = table(['記事', 'open', 'select'],
    byOpens.map(r => tr([td(articleCell(r.article)), td(num(r.opens), 'r'), td(num(r.selects), 'r')])));

  // 7. Browsing paths: consecutive select pairs + recent session examples.
  //    The initial auto-select on page load is included in the data.
  const sessions = new Map();
  for (const r of selectRows) {
    let sess = sessions.get(r.session);
    if (!sess) { sess = { visitor: r.visitor, lastTs: r.ts, path: [] }; sessions.set(r.session, sess); }
    sess.lastTs = Math.max(sess.lastTs, r.ts);
    if (sess.path[sess.path.length - 1] !== r.article) sess.path.push(r.article);
  }
  const pairs = new Map();
  for (const sess of sessions.values()) {
    for (let i = 0; i + 1 < sess.path.length; i++) {
      const key = sess.path[i] + '\0' + sess.path[i + 1];
      pairs.set(key, (pairs.get(key) || 0) + 1);
    }
  }
  const pairTable = table(['遷移 (select → select)', '回数'],
    topEntries(pairs, 15).map(([key, c]) => {
      const [from, to] = key.split('\0');
      return tr([td(`${articleCell(from)} → ${articleCell(to)}`), td(num(c), 'r')]);
    }));
  const recentPaths = [...sessions.values()]
    .filter(sess => sess.path.length >= 2)
    .sort((a, b) => b.lastTs - a.lastTs)
    .slice(0, 10);
  const pathTable = table(['最終 select (JST)', 'visitor', '経路'],
    recentPaths.map(sess => tr([
      td(esc(dtf.format(sess.lastTs)), 'nowrap'),
      td(`<span class="mono muted">${esc((sess.visitor || '').slice(0, 8) || '—')}</span>`),
      td(sess.path.slice(0, 12).map(id => articleLink(id, esc(catalog.get(id)?.title || id))).join(' → ') + (sess.path.length > 12 ? ` → … (${num(sess.path.length)}件)` : '')),
    ])));

  // 8. Environment (pageview basis): device by viewport width, lang, country.
  const devices = new Map([['スマホ (幅<768)', 0], ['PC (幅≥768)', 0], ['不明', 0]]);
  const langs = new Map();
  const countries = new Map();
  for (const r of envRows) {
    const width = parseInt(r.viewport, 10);
    const device = Number.isFinite(width) ? (width < 768 ? 'スマホ (幅<768)' : 'PC (幅≥768)') : '不明';
    devices.set(device, devices.get(device) + r.c);
    langs.set(r.lang || '(不明)', (langs.get(r.lang || '(不明)') || 0) + r.c);
    countries.set(r.country || '(不明)', (countries.get(r.country || '(不明)') || 0) + r.c);
  }

  // 9. Hour / weekday (pageview basis, JST).
  const hours = new Array(24).fill(0);
  for (const r of hourRows) if (r.h >= 0 && r.h < 24) hours[r.h] = r.c;
  const weekdays = new Array(7).fill(0);
  for (const r of weekdayRows) if (r.w >= 0 && r.w < 7) weekdays[r.w] = r.c;
  const weekdayNames = ['日', '月', '火', '水', '木', '金', '土'];

  const nav = PERIODS.map(p =>
    `<a href="?days=${p.days}&amp;scope=${scope}"${p.days === days ? ' class="active"' : ''}>${esc(p.label)}</a>`).join('');
  const scopeNav = SCOPES.map(p =>
    `<a href="?days=${days}&amp;scope=${p.id}"${p.id === scope ? ' class="active"' : ''}>${esc(p.label)}</a>`).join('');
  const range = days === 0 ? '全期間' : `${df.format(since)} 〜 ${df.format(now)} (JST)`;

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>note-atlas アクセス解析</title>
<style>
:root{color-scheme:light dark;--fg:#1c2430;--muted:#68707d;--border:#d8dde5;--card:#f4f6f9;--accent:#0b7285}
@media(prefers-color-scheme:dark){:root{--fg:#e6eaf0;--muted:#9aa4b2;--border:#39424f;--card:#1d242e;--accent:#4dd0e1}}
body{font-family:system-ui,-apple-system,"Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif;color:var(--fg);margin:0;padding:20px 16px 48px;line-height:1.55}
main{max-width:1100px;margin:0 auto}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 8px}h3{font-size:14px;margin:16px 0 6px}
.muted{color:var(--muted)}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.92em}
nav.period{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 4px}
nav.period a{padding:5px 14px;border:1px solid var(--border);border-radius:999px;text-decoration:none;color:var(--fg)}
nav.period a.active{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:16px 0 4px}
.card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px 16px}
.card .label{font-size:13px;color:var(--muted)}.card .value{font-size:28px;font-weight:700;line-height:1.25}
.card .sub{font-size:12px;color:var(--muted)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:0 28px}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{border-bottom:1px solid var(--border);padding:6px 8px;text-align:left;vertical-align:top}
th{color:var(--muted);font-weight:600;white-space:nowrap}
td.r,th.r{text-align:right}.nowrap{white-space:nowrap}
a.article{color:var(--accent);text-underline-offset:.18em;text-decoration-thickness:1px}
a.article:hover,a.article:focus-visible{text-decoration-thickness:2px}
a.article:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.bar-row{display:flex;align-items:center;gap:10px;margin:3px 0;font-size:14px}
.bar-label{flex:0 0 7.5em;text-align:right;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bar-track{flex:1;background:var(--card);border-radius:4px;height:14px;overflow:hidden}
.bar{display:block;height:100%;background:var(--accent);border-radius:4px}
.bar-value{flex:0 0 4em}
.note{font-size:13px;color:var(--muted)}
</style>
</head>
<body>
<main>
<h1>note-atlas アクセス解析</h1>
<div class="muted">${esc(range)} · 生成 ${esc(dtf.format(now))} (JST)</div>
<nav class="period" aria-label="集計期間">${nav}</nav>
<nav class="period" aria-label="アクセス区分">${scopeNav}</nav>
<p class="note">内部アクセスは登録済みブラウザまたはテストセッション。未判別のアクセスは一般訪問者に含みます。
  <a href="https://note-atlas.karin-lab.com/?atlas_internal=1" target="_blank" rel="noopener noreferrer">このブラウザを内部登録</a>
  · <a href="https://note-atlas.karin-lab.com/?atlas_test=1" target="_blank" rel="noopener noreferrer">テスト用Atlas</a></p>

<div class="cards">
  <div class="card"><div class="label">ユニーク訪問者</div><div class="value">${num(s.visitors)}</div><div class="sub">visitor (localStorage UUID)</div></div>
  <div class="card"><div class="label">セッション</div><div class="value">${num(s.sessions)}</div></div>
  <div class="card"><div class="label">pageview</div><div class="value">${num(s.pageviews)}</div></div>
  <div class="card"><div class="label">コンバージョン率</div><div class="value">${esc(convRate)}</div><div class="sub">note記事遷移 ${num(convSessions)} / pageview ${num(s.pv_sessions)} セッション</div></div>
  <div class="card"><div class="label">総イベント</div><div class="value">${num(s.total)}</div></div>
</div>

<h2>1. 流入元ランキング</h2>
<p class="note">pageview基準。utm_source があれば優先し、なければ referrer のホスト。</p>
${sourceTable}

<h2>2. 記事遷移回数 (noteへ)</h2>
<p class="note">open_note + outbound のうち destination が note 記事URLのもの。</p>
${transitionTable}

<h2>3. 滞在時間</h2>
<p class="note">セッションごとの最大 elapsed_ms（最後に記録されたイベント時点の経過時間）。</p>
${dwellTable}

<h2>4. 操作履歴</h2>
<h3>type別カウント</h3>
${typeTable}
<h3>最近50件</h3>
${recentTable}

<h2>5. 離脱先</h2>
<div class="grid">
<div><h3>exit destination別</h3>${exitTable}</div>
<div><h3>セッション最後の outbound 先</h3>${lastOutboundTable}</div>
</div>

<h2>6. 記事人気</h2>
<div class="grid">
<div><h3>select回数ランキング</h3>${selectTable}</div>
<div><h3>open回数ランキング</h3>${openTable}</div>
</div>

<h2>7. 回遊経路</h2>
<p class="note">ページ表示直後の自動選択も select に含まれる。</p>
<h3>頻出の遷移ペア (select → select)</h3>
${pairTable}
<h3>最近のセッションの経路例</h3>
${pathTable}

<h2>8. 環境</h2>
<p class="note">pageview基準。</p>
<div class="grid">
<div><h3>デバイス (viewport幅)</h3>${bars([...devices.entries()])}</div>
<div><h3>言語 (lang)</h3>${bars(topEntries(langs, 10))}</div>
<div><h3>国 (country)</h3>${bars(topEntries(countries, 10))}</div>
</div>

<h2>9. 時間帯・曜日別</h2>
<p class="note">pageview基準、JST。</p>
<div class="grid">
<div><h3>時間帯</h3>${bars(hours.map((c, h) => [h + '時', c]))}</div>
<div><h3>曜日</h3>${bars(weekdays.map((c, w) => [weekdayNames[w] + '曜', c]))}</div>
</div>
</main>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    if (!request.headers.get('cf-access-jwt-assertion')) {
      return new Response('Forbidden: Cloudflare Access required\n', {
        status: 403,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed\n', { status: 405, headers: { 'cache-control': 'no-store' } });
    }
    if (!env.DB) {
      return new Response('D1 binding DB is not configured\n', { status: 500, headers: { 'cache-control': 'no-store' } });
    }
    const params = new URL(request.url).searchParams;
    const raw = params.get('days');
    const requestedScope = params.get('scope');
    const scope = SCOPES.some(s => s.id === requestedScope) ? requestedScope : 'public';
    const days = ['1', '7', '30', '0'].includes(raw) ? Number(raw) : 7;
    try {
      const html = await dashboard(env, days, scope);
      return new Response(html, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        },
      });
    } catch (e) {
      console.log(JSON.stringify({ atlas_stats_error: String(e) }));
      return new Response('Internal error (see Worker logs)\n', { status: 500, headers: { 'cache-control': 'no-store' } });
    }
  },
};
