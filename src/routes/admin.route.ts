import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppBindings } from "../app.ts";
import {
  getNotification,
  getStore,
  notificationServices,
} from "../config/env.ts";
import { encryptDestination } from "../services/destinations.ts";
import { runWebhookNotifications } from "../services/schedule.ts";
import type { WebhookSettings } from "../types.ts";

const WEBHOOK_ID = /^[A-Za-z0-9_-]{1,128}$/;
const DISCORD_HOSTS = new Set([
  "discord.com",
  "discordapp.com",
  "ptb.discord.com",
  "canary.discord.com",
]);

export async function handleAdminStatus(c: Context<AppBindings>) {
  const store = getStore(c.env);
  const [registered, destinationSets] = await Promise.all([
    store.listWebhooks(),
    store.listDestinationSets(),
  ]);
  return c.json({
    destinations: notificationServices.map((name) => ({
      name,
      configured: Boolean(getNotification(c.env, name)),
    })),
    destinationSets: destinationSets.map(({ id, name, discord, x }) => ({
      id,
      name,
      discord: Boolean(discord),
      x: Boolean(x),
    })),
    webhooks: registered.map((webhook) => ({
      ...webhook,
      webhookUrl: webhookUrl(c, webhook.id),
    })),
  });
}

export async function handleCreateDestination(c: Context<AppBindings>) {
  const body = await readAdminJson(c);
  const name = text(body.name);
  if (!name || name.length > 80) {
    throw new HTTPException(400, {
      message: "Destination name is required (up to 80 characters)",
    });
  }

  const discord = body.discord === undefined
    ? undefined
    : { webhookUrl: discordWebhookUrl(object(body.discord)?.webhookUrl) };
  const x = body.x === undefined ? undefined : xCredentials(body.x);
  if (!discord && !x) {
    throw new HTTPException(400, {
      message: "Configure at least one destination",
    });
  }

  const id = crypto.randomUUID();
  let sealed: string;
  try {
    sealed = await encryptDestination(c.env, { discord, x });
  } catch {
    throw new HTTPException(503, {
      message: "Destination credential storage is not configured",
    });
  }
  const created = await getStore(c.env).createDestinationSet({
    id,
    name,
    sealed,
    discord: Number(Boolean(discord)),
    x: Number(Boolean(x)),
  });
  if (!created) {
    throw new HTTPException(409, {
      message: "Destination name is already in use",
    });
  }
  return c.json({ id, name, discord: Boolean(discord), x: Boolean(x) }, 201);
}

export async function handleRegisterWebhook(c: Context<AppBindings>) {
  const body = await readAdminJson(c);
  const id = body.webhookId === undefined
    ? crypto.randomUUID()
    : validWebhookId(body.webhookId);
  const settings = await readWebhookSettings(c, body);
  const created = await getStore(c.env).registerWebhookId(
    id,
    Date.now(),
    settings,
  );
  return c.json({
    status: created ? "registered" : "already_registered",
    webhookId: id,
    webhookUrl: webhookUrl(c, id),
  }, created ? 201 : 200);
}

export async function handleUpdateWebhook(c: Context<AppBindings>) {
  const id = validWebhookId(c.req.param("webhookId"));
  const body = await readAdminJson(c);
  const settings = await readWebhookSettings(c, body);
  if (!await getStore(c.env).updateWebhookSettings(id, settings)) {
    throw new HTTPException(404, { message: "Webhook ID was not found" });
  }
  return c.body(null, 204);
}

export async function handleDeleteWebhook(c: Context<AppBindings>) {
  requireSameOrigin(c);
  const id = validWebhookId(c.req.param("webhookId"));
  await getStore(c.env).deleteWebhookId(id);
  return c.body(null, 204);
}

export async function handleRunWebhook(c: Context<AppBindings>) {
  requireSameOrigin(c);
  const id = validWebhookId(c.req.param("webhookId"));
  const deliveries = await runWebhookNotifications(c.env, id, Date.now());
  if (!deliveries) {
    throw new HTTPException(404, { message: "Webhook ID was not found" });
  }
  if (deliveries.length === 0) {
    throw new HTTPException(409, {
      message: "Webhook has no notification destination",
    });
  }
  return c.json({ deliveries });
}

function validWebhookId(value: unknown): string {
  if (typeof value !== "string" || !WEBHOOK_ID.test(value)) {
    throw new HTTPException(400, { message: "Invalid webhookId format" });
  }
  return value;
}

function requireSameOrigin(c: Context<AppBindings>): void {
  const origin = c.req.header("Origin");
  if (origin && origin !== new URL(c.req.url).origin) {
    throw new HTTPException(403, { message: "Origin is not allowed" });
  }
}

async function readAdminJson(c: Context<AppBindings>) {
  requireSameOrigin(c);
  if (
    c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
  ) {
    throw new HTTPException(415, {
      message: "Content-Type must be application/json",
    });
  }
  const body = object(await c.req.json().catch(() => null));
  if (!body) {
    throw new HTTPException(400, { message: "Invalid JSON object" });
  }
  return body;
}

async function readWebhookSettings(
  c: Context<AppBindings>,
  body: Record<string, unknown>,
): Promise<WebhookSettings> {
  const purpose = text(body.purpose);
  if (!purpose || purpose.length > 300) {
    throw new HTTPException(400, {
      message: "Webhook purpose is required (up to 300 characters)",
    });
  }
  const destinationId = text(body.destinationId);
  if (
    !destinationId || !await getStore(c.env).hasDestinationSet(destinationId)
  ) {
    throw new HTTPException(400, {
      message: "Select an existing destination set",
    });
  }
  return { purpose, destinationId };
}

function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function discordWebhookUrl(value: unknown): string {
  try {
    const url = new URL(text(value));
    if (
      url.protocol === "https:" && DISCORD_HOSTS.has(url.hostname) &&
      !url.username && !url.password && !url.port && !url.search && !url.hash &&
      /^\/api\/(?:v[0-9]+\/)?webhooks\/[0-9]+\/[A-Za-z0-9._-]+$/.test(
        url.pathname,
      )
    ) {
      return url.href;
    }
  } catch {
    // Reject invalid or unsupported notification URLs.
  }
  throw new HTTPException(400, {
    message: "Enter a valid Discord webhook URL",
  });
}

function xCredentials(value: unknown) {
  const config = object(value);
  const apiKey = text(config?.apiKey);
  const apiKeySecret = text(config?.apiKeySecret);
  const accessToken = text(config?.accessToken);
  const accessTokenSecret = text(config?.accessTokenSecret);
  if (
    [apiKey, apiKeySecret, accessToken, accessTokenSecret].some(
      (entry) => !entry || entry.length > 512,
    )
  ) {
    throw new HTTPException(400, {
      message: "All four X API credentials are required",
    });
  }
  return { apiKey, apiKeySecret, accessToken, accessTokenSecret };
}

function webhookUrl(c: Context<AppBindings>, id: string): string {
  return new URL(`/api/webhooks/${id}/slack`, c.req.url).href;
}
