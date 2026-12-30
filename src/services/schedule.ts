import { type Env, getStore, notificationServices } from "../config/env.ts";
import { RETENTION_MS } from "../repository.ts";
import type { NotificationService } from "../types.ts";
import { resolveWebhookNotifications } from "./destinations.ts";

type DeliveryResult =
  | {
    service: NotificationService;
    status: "sent";
    pageCount: number;
    sentAt: number | null;
  }
  | { service: NotificationService; status: "empty" | "skipped" | "failed" };

export async function runWebhookNotifications(
  env: Env,
  webhookId: string,
  until: number,
): Promise<DeliveryResult[] | null> {
  const store = getStore(env);
  const route = await resolveWebhookNotifications(env, webhookId);
  if (!route) return null;

  const deliveries: DeliveryResult[] = [];
  for (const service of notificationServices) {
    const notification = route.notifications[service];
    if (!notification) continue;

    const claim = await store.claimDelivery(
      webhookId,
      service,
      until,
      route.destinationId,
      route.linkedAt,
    );
    if (!claim) {
      deliveries.push({ service, status: "skipped" });
      continue;
    }

    let pageCount = 0;
    try {
      const pages = await store.listPages(webhookId, claim.from, until);
      pageCount = pages.length;
      if (pageCount > 0) await notification.send(pages);
    } catch {
      await store.releaseDelivery(webhookId, service, claim.token);
      console.error("Notification delivery failed", service);
      deliveries.push({ service, status: "failed" });
      continue;
    }

    try {
      const sentAt = await store.completeDelivery(
        webhookId,
        service,
        claim.token,
        until,
        pageCount > 0,
      );
      deliveries.push(
        pageCount > 0
          ? { service, status: "sent", pageCount, sentAt }
          : { service, status: "empty" },
      );
    } catch {
      // The destination may already have accepted the message. Keep the lease until it expires.
      console.error("Notification progress could not be saved", service);
      deliveries.push({ service, status: "failed" });
    }
  }
  return deliveries;
}

export async function runScheduledNotifications(env: Env, until: number) {
  const store = getStore(env);
  let failures = 0;
  for (const id of await store.listWebhookIds()) {
    try {
      const results = await runWebhookNotifications(env, id, until);
      failures += results?.filter((delivery) =>
        delivery.status === "failed"
      ).length ?? 0;
    } catch {
      console.error("Scheduled notification could not be processed");
      failures++;
    }
  }
  await store.prunePages(until - RETENTION_MS);
  if (failures > 0) {
    throw new Error(`${failures} scheduled notification(s) failed`);
  }
}
