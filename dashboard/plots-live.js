export const plotsLiveScript = String.raw`'use strict';
// Supplement the archived charts with points obtained from the live, Access-gated API.
// Keep the archived series and interval segmentation unchanged.
(() => {
  const PERIOD_MS = 1000;
  const WINDOW_MS = 10 * 60 * 1000;
  const MAX_LIVE_POINTS = 3600;
  const liveId = Math.max(0, ...segments.map(s => Number(s.id) || 0)) + 1;
  const byId = new Map(charts.map(c => [c.id, c]));
  const archiveSizes = new Map(charts.map(c => [c.id, c.points.length]));
  const lastSamples = new Map();
  const nav = document.querySelector('nav[aria-label]');
  const note = document.querySelector('#note');
  let liveRange;
  let followLive = true;
  let lastSnapshot = 0;
  let errors = 0;
  let serverUtcMs = NaN;
  let serverReadAt = 0;

  const status = document.createElement('p');
  status.id = 'live-status';
  status.setAttribute('role', 'status');
  status.style.cssText = 'padding:9px 12px;border:1px solid #b5c9d0;border-radius:7px;background:#fff;color:#1c5262;margin:8px 0';
  status.textContent = 'ライブ計測値を確認中（1秒間隔）';
  note.before(status);

  const formatTime = ms => new Date(ms).toLocaleTimeString('ja-JP', {
    timeZone:'Asia/Tokyo', hour12:false, hour:'2-digit', minute:'2-digit', second:'2-digit'
  });
  const sampleTime = v => typeof v === 'string' ? Date.parse(v) : Number.isFinite(v) ? v : NaN;
  const within = (now, t, maxAge) => Number.isFinite(t) && t <= now + 3000 && now - t <= maxAge;

  // Switching to an archived session disables automatic return to the live tab.
  nav.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
    followLive = false;
  }));

  function addLiveTab() {
    const now = Date.now();
    liveRange = {start:now-WINDOW_MS, end:now, id:liveId};
    ranges.push(liveRange);
    const button = document.createElement('button');
    button.textContent = '最新10分（ライブ）';
    button.onclick = () => { followLive = true; select(liveRange); };
    nav.append(button);
    select(liveRange);
  }
  addLiveTab();

  function appendPoint(id, row) {
    const chart = byId.get(id);
    if (!chart) return false;
    chart.points.push(row);
    // Preserve every archived point. Cap only samples collected since page load.
    const archiveSize = archiveSizes.get(id);
    const over = chart.points.length - archiveSize - MAX_LIVE_POINTS;
    if (over > 0) chart.points.splice(archiveSize, over);
    return true;
  }

  function ingest(s) {
    const received = s.latest_received_ms;
    const now = Date.parse(s.utc);
    const age = s.source_age_s;
    if (!Number.isFinite(received) || !Number.isFinite(now) ||
        !Number.isFinite(age) || age < -5 || age > 35) return 0;
    let count = 0;
    const values = s.obd?.values || {};
    for (const id of byId.keys()) {
      if (id === 'RTT') continue;
      const p = values[id];
      if (!p || !['ok','estimated'].includes(p.quality)) continue;
      const timestamp = sampleTime(p.ts);
      const interval = Number(p.interval_s) > 0 ? Number(p.interval_s) : 1;
      if (!within(now, timestamp, Math.max(9000, interval * 3000))) continue;
      if (timestamp <= (lastSamples.get(id) ?? 0)) continue;
      if (!Number.isFinite(p.v)) continue;
      lastSamples.set(id, timestamp);
      if (appendPoint(id, [timestamp, p.v, liveId, interval])) count++;
    }
    // RTT is a value from a received snapshot, not a reconstructed 1 Hz probe.
    if (received > lastSnapshot) {
      lastSnapshot = received;
      const rtt = s.c?.lte_rtt_ms;
      if (Number.isFinite(rtt) && rtt >= 0 && appendPoint('RTT', [received, rtt])) count++;
    }
    return count;
  }

  async function poll() {
    const started = performance.now();
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 850);
    try {
      const response = await fetch('/api/state', {
        cache:'no-store', credentials:'same-origin', redirect:'error', signal:abort.signal
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const s = await response.json();
      const serverTime = Date.parse(s?.utc);
      if (!Number.isFinite(serverTime)) throw new Error('Invalid timestamp');
      serverUtcMs = serverTime;
      serverReadAt = performance.now();
      const added = ingest(s);
      if (added) {
        const newest = Math.max(...[...byId.values()].map(c => c.points.at(-1)?.[0] || 0));
        if (newest > ranges[0].end) ranges[0].end = newest;
      }
      const age = Number.isFinite(s.source_age_s) ? s.source_age_s : NaN;
      if (Number.isFinite(age) && age >= -5 && age <= 35) {
        status.textContent = 'ライブ受信中 ・ 最終計測 ' + formatTime(s.latest_received_ms) +
          ' JST ・ 1秒ごとに確認' + (added ? ' ・ 新規 ' + added + '点' : ' ・ 新しい測定値を待機中');
        status.style.borderColor = '#77ad91';
      } else {
        status.textContent = '送信待ち / 最終データが古い状態です。保存記録は閲覧できます。1秒ごとに確認中';
        status.style.borderColor = '#dc9b6a';
      }
      errors = 0;
    } catch {
      errors++;
      status.textContent = 'ライブデータ取得に失敗（' + errors + '回）。保存記録は閲覧できます。1秒ごとに再試行中';
      status.style.borderColor = '#dc9b6a';
    } finally {
      clearTimeout(timeout);
      // Refresh the time scale even when no new telemetry has arrived.
      if (active === liveRange || followLive) {
        liveRange.end = Number.isFinite(serverUtcMs)
          ? serverUtcMs + (performance.now() - serverReadAt)
          : Date.now();
        liveRange.start = liveRange.end - WINDOW_MS;
        select(liveRange);
      } else if (active === ranges[0]) {
        select(active);
      }
      setTimeout(poll, Math.max(100, PERIOD_MS - (performance.now() - started)));
    }
  }
  poll();
})();
`;
