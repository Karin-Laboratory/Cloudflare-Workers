import { plotsLiveScript } from "./plots-live.js";
import { VehicleLive } from "./live.js";
import { assets } from "./live-assets.generated.js";
export { VehicleLive };

// Keep the previously saved reports at their existing named paths.
const reports = new Map([["/plots","plots"],["/pids","pids"],["/status","status"]]);
const publisherPath = "/api/vehicle-publish";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const headers = {
      "Cache-Control":"private, no-store",
      "Content-Type":"text/plain; charset=utf-8",
      "Referrer-Policy":"no-referrer",
      "Permissions-Policy":"camera=(), geolocation=(), microphone=()",
      "X-Content-Type-Options":"nosniff",
      "X-Frame-Options":"DENY",
      "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    };
    const send = (status, body) => new Response(request.method === "HEAD" ? null : body,{status,headers});
    if (url.hostname !== "dashboard.karin-lab.com" || !ctx.access) return send(403,"Access required");
    if (url.protocol !== "https:") {
      headers.Location = "https://dashboard.karin-lab.com" + path;
      return send(308,"");
    }
    const audiences = Array.isArray(ctx.access.aud) ? ctx.access.aud : [ctx.access.aud];
    const publisher = Boolean(env.PUBLISH_AUD && audiences.includes(env.PUBLISH_AUD));
    if (path === publisherPath) {
      if (!publisher) return send(403,"Publisher access required");
      if (!["GET","POST"].includes(request.method)) {
        headers.Allow = "GET, POST";
        return send(405,"Method");
      }
      try {
        const stub = env.VEHICLE_LIVE.getByName("terminal6-c");
        const response = await stub.fetch(request.method === "POST"
          ? new Request("https://vehicle.invalid/internal/publish", request)
          : new Request("https://vehicle.invalid/internal/summary"));
        headers["Content-Type"] = response.headers.get("Content-Type") || headers["Content-Type"];
        return send(response.status, response.body);
      } catch {
        return send(503,"Live receiver unavailable");
      }
    }
    if (publisher) return send(403,"Viewer access required");
    if (!["GET","HEAD"].includes(request.method)) {
      headers.Allow = "GET, HEAD";
      return send(405,"Read only");
    }
    if (path === "/plots-live.js") {
      headers["Content-Type"] = "application/javascript; charset=utf-8";
      return send(200, plotsLiveScript);
    }
    if (path === "/api/state") {
      try {
        const stub = env.VEHICLE_LIVE.getByName("terminal6-c");
        const response = await stub.fetch(new Request("https://vehicle.invalid/internal/state"));
        headers["Content-Type"] = "application/json; charset=utf-8";
        return send(response.status, response.body);
      } catch {
        return send(503,"Live dashboard unavailable");
      }
    }
    if (Object.hasOwn(assets,path)) {
      const [type,body] = assets[path];
      headers["Content-Type"] = type;
      headers["Content-Security-Policy"] = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
      return send(200,body);
    }
    const key = reports.get(path.replace(/(.)\/$/, "$1"));
    if (!key) return send(404,"Not found");
    try {
      const {value,metadata} = await env.VIEWS.getWithMetadata(key,"text");
      if (!value) return send(503,"No saved report available");
      if (key === "plots") {
        const hash = metadata?.script;
        if (!/^[A-Za-z0-9+/]{43}=$/.test(hash ?? "")) return send(503,"Missing chart integrity data");
        headers["Content-Security-Policy"] += "; script-src 'sha256-" + hash + "' 'self'; connect-src 'self'";
      }
      headers["Content-Type"] = "text/html; charset=utf-8";
      const html = key === "plots"
        ? value.replace("script-src 'unsafe-inline';", "script-src 'unsafe-inline' 'self'; connect-src 'self';")
          .replace("</head>", '<script defer src="/plots-live.js"></script>\n</head>')
          .replace("車両の収集は停止中です。停車後にご覧ください。", "過去の保存記録です。最新データは下の「最新10分（ライブ）」で確認できます。")
        : value;
      return send(200, html);
    } catch {
      return send(503,"Report unavailable");
    }
  }
};
