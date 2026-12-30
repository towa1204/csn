import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { Env } from "./config/env.ts";
import { handleWebhook } from "./routes/webhook.route.ts";
import { handleMessageSend } from "./routes/message.route.ts";
import {
  handleAdminStatus,
  handleCreateDestination,
  handleDeleteWebhook,
  handleRegisterWebhook,
  handleRunWebhook,
  handleUpdateWebhook,
} from "./routes/admin.route.ts";
import { requireAdmin } from "./services/admin-auth.ts";

export type AppBindings = { Bindings: Env };

export const app = new Hono<AppBindings>().basePath("/api");

app.use("/admin/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await requireAdmin(c.req.raw, c.env);
  await next();
});

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse();
  }
  console.error("Unhandled CSN request error", err.name);
  return c.json({ status: "error", message: "Internal Server Error" }, 500);
});

app.post("/webhooks/:webhookId/slack", handleWebhook);
app.post("/message", handleMessageSend);
app.get("/admin/status", handleAdminStatus);
app.post("/admin/destinations", handleCreateDestination);
app.post("/admin/webhooks", handleRegisterWebhook);
app.post("/admin/webhooks/:webhookId/run", handleRunWebhook);
app.patch("/admin/webhooks/:webhookId", handleUpdateWebhook);
app.delete("/admin/webhooks/:webhookId", handleDeleteWebhook);
