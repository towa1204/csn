import { reset } from "cloudflare:test";
import { base64url } from "jose";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getStore } from "../config/env.ts";
import { NOTIFICATION_INTERVAL_MS } from "../repository.ts";
import { runScheduledNotifications } from "../services/schedule.ts";
import { encryptDestination } from "../services/destinations.ts";
import { testEnv } from "./bindings.ts";

const env = {
  ...testEnv,
  DISCORD_WEBHOOK_URL: "https://discord.example/webhook",
};
const webhookId = "test-webhook";
const until = Date.now();
const page = {
  projectName: "test-project",
  name: "TestPage",
  link: "https://scrapbox.io/test-project/TestPage",
  authors: ["Author"],
};

beforeEach(async () => {
  await reset();
  const store = getStore(env);
  await store.registerWebhookId(
    webhookId,
    until - 2 * NOTIFICATION_INTERVAL_MS,
  );
  await store.savePages(webhookId, [page], until - 1000);
});
afterEach(() => vi.unstubAllGlobals());

test("重複した Cron が同じ Webhook と送信先に再送しない", async () => {
  const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);

  await Promise.all([
    runScheduledNotifications(env, until),
    runScheduledNotifications(env, until),
  ]);
  await runScheduledNotifications(env, until + NOTIFICATION_INTERVAL_MS);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(await getStore(env).listWebhooks()).toMatchObject([{
    id: webhookId,
    pageCount: 1,
    discordLastSentAt: expect.any(Number),
  }]);
});

test("送信失敗時に次回の Cron で再試行する", async () => {
  const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
  fetcher.mockResolvedValueOnce(new Response(null, { status: 500 }));
  vi.stubGlobal("fetch", fetcher);

  await expect(runScheduledNotifications(env, until)).rejects.toThrow(
    "scheduled notification",
  );
  await runScheduledNotifications(env, until + NOTIFICATION_INTERVAL_MS);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test("定期通知は各 Webhook に割り当てられた接続先へ送る", async () => {
  const bindings = {
    ...testEnv,
    CSN_DESTINATION_KEY: base64url.encode(new Uint8Array(32).fill(11)),
  };
  const store = getStore(bindings);
  const webhookUrls = {
    alpha: "https://discord.com/api/webhooks/101/destination-alpha",
    beta: "https://discord.com/api/webhooks/102/destination-beta",
  };
  for (const [id, webhookUrl] of Object.entries(webhookUrls)) {
    await store.createDestinationSet({
      id,
      name: id,
      discord: 1,
      x: 0,
      sealed: await encryptDestination(bindings, { discord: { webhookUrl } }),
    });
    await store.registerWebhookId(id, until - 2000, {
      purpose: `${id} の通知`,
      destinationId: id,
    });
    await store.savePages(id, [{ ...page, name: `Page-${id}` }], until - 1000);
  }

  const fetcher = vi.fn(async (_url: string, _request: RequestInit) =>
    new Response(null, { status: 204 })
  );
  vi.stubGlobal("fetch", fetcher);
  await runScheduledNotifications(bindings, until);

  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenCalledWith(
    webhookUrls.alpha,
    expect.objectContaining({ body: expect.stringContaining("Page-alpha") }),
  );
  expect(fetcher).toHaveBeenCalledWith(
    webhookUrls.beta,
    expect.objectContaining({ body: expect.stringContaining("Page-beta") }),
  );
});
