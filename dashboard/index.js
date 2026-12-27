// Only serve named, pre-rendered reports to requests authenticated by Access.
const paths = new Map([["/", "plots"], ["/plots", "plots"], ["/pids", "pids"], ["/status", "status"]]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const headers = {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/plain; charset=utf-8",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    };
    function send(status, text) {
      return new Response(request.method === "HEAD" ? null : text, { status, headers });
    }
    if (url.hostname !== "dashboard.karin-lab.com" || !ctx.access) return send(403, "Access required");
    if (url.protocol !== "https:") {
      headers.Location = "https://dashboard.karin-lab.com" + url.pathname;
      return send(308, "");
    }
    if (!["GET", "HEAD"].includes(request.method)) {
      headers.Allow = "GET, HEAD";
      return send(405, "Read only");
    }
    const key = paths.get(url.pathname.replace(/(.)\/$/, "$1"));
    if (!key) return send(404, "Not found");
    try {
      const { value, metadata } = await env.VIEWS.getWithMetadata(key, "text");
      if (!value) return send(503, "No saved report available");
      if (key === "plots") {
        const hash = metadata?.script;
        if (!/^[A-Za-z0-9+/]{43}=$/.test(hash ?? "")) return send(503, "Missing chart integrity data");
        headers["Content-Security-Policy"] += "; script-src 'sha256-" + hash + "'";
      }
      headers["Content-Type"] = "text/html; charset=utf-8";
      return send(200, value);
    } catch {
      return send(503, "Report unavailable");
    }
  }
};
