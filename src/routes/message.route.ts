import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppBindings } from "../app.ts";
import { getStore } from "../config/env.ts";
import { NOTIFICATION_INTERVAL_MS } from "../repository.ts";
import { resolveWebhookNotifications } from "../services/destinations.ts";

export async function handleMessageSend(c: Context<AppBindings>) {
  const body = await c.req.json().catch(() => null);
  if (typeof body?.webhookId !== "string" || !body.webhookId) {
    throw new HTTPException(400, { message: "webhookId is required" });
  }

  const service: unknown = body.notification;
  if (service !== "Discord" && service !== "X") {
    throw new HTTPException(400, {
      message: "notification must be 'Discord' or 'X'",
    });
  }

  const now = Date.now() + 1;
  const timestamp = body.from_timestamp;
  const from = typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  if (timestamp !== undefined && !Number.isFinite(from)) {
    throw new HTTPException(400, {
      message: "Invalid from_timestamp format. Expected ISO 8601",
    });
  }

  const store = getStore(c.env);
  if (!await store.isValidWebhookId(body.webhookId)) {
    throw new HTTPException(400, { message: "Invalid webhook ID" });
  }

  const pages = await store.listPages(
    body.webhookId,
    timestamp === undefined ? now - NOTIFICATION_INTERVAL_MS : from,
    now,
  );
  if (pages.length === 0) {
    return c.json({
      status: "skipped",
      service,
      pageCount: 0,
      message: "No pages to notify",
    });
  }

  const route = await resolveWebhookNotifications(c.env, body.webhookId);
  const notification = route?.notifications[service];
  if (!notification) {
    return c.json({
      status: "skipped",
      service,
      pageCount: pages.length,
      message: "Notification destination is not configured",
    });
  }

  try {
    await notification.send(pages);
  } catch {
    throw new HTTPException(502, { message: `${service} notification failed` });
  }
  return c.json({ status: "sent", service, pageCount: pages.length });
}
