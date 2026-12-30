import { HTTPException } from "hono/http-exception";
import { app } from "./app.ts";
import type { Env } from "./config/env.ts";
import { requireAdmin } from "./services/admin-auth.ts";
import { runScheduledNotifications } from "./services/schedule.ts";

export { CsnStore } from "./repository.ts";

export default {
  async fetch(request: Request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/") {
      return Response.redirect(new URL("/admin/", url).href, 302);
    }
    if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
      try {
        await requireAdmin(request, env);
      } catch (err) {
        if (!(err instanceof HTTPException)) throw err;
        return new Response(err.message, {
          status: err.status,
          headers: { "Cache-Control": "no-store" },
        });
      }
      const asset = await env.ASSETS.fetch(request);
      const response = new Response(asset.body, asset);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    return app.fetch(request, env, ctx);
  },
  async scheduled(controller, env) {
    await runScheduledNotifications(env, controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
