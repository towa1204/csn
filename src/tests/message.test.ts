import { reset } from "cloudflare:test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { app } from "../app.ts";
import { type Env, getStore } from "../config/env.ts";
import type { PageUpdate } from "../types.ts";
import { testEnv } from "./bindings.ts";

const webhookId = "test-webhook";
const page: PageUpdate = {
  projectName: "test-project",
  name: "TestPage",
  link: "https://scrapbox.io/test-project/TestPage",
  authors: ["Author"],
};

function send(body: object, bindings: Env = testEnv) {
  return app.request("/api/message", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, bindings);
}

beforeEach(async () => {
  await reset();
  await getStore(testEnv).registerWebhookId(webhookId);
});
afterEach(() => vi.unstubAllGlobals());

test("Discord への手動送信は開始時刻を省略できる", async () => {
  await getStore(testEnv).savePages(webhookId, [page]);
  const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  const response = await send({ webhookId, notification: "Discord" }, {
    ...testEnv,
    DISCORD_WEBHOOK_URL: "https://discord.example/webhook",
  });
  expect(response.status).toBe(200);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(await response.json()).toEqual({
    status: "sent",
    service: "Discord",
    pageCount: 1,
  });
});

test("X が未設定なら送信済みを返さない", async () => {
  await getStore(testEnv).savePages(webhookId, [page]);
  const response = await send({ webhookId, notification: "X" });
  expect(await response.json()).toMatchObject({
    status: "skipped",
    service: "X",
    pageCount: 1,
  });
});

test("不正な Webhook ID、通知先、日時を拒否する", async () => {
  expect((await send({ notification: "Discord" })).status).toBe(400);
  expect(
    (await send({ webhookId: "unregistered", notification: "Discord" })).status,
  ).toBe(400);
  expect((await send({ webhookId, notification: "Other" })).status).toBe(400);
  expect(
    (await send({
      webhookId,
      notification: "Discord",
      from_timestamp: "invalid",
    })).status,
  ).toBe(400);
});

test.each(["Discord", "X"])(
  "%s に送信する対象がなければスキップする",
  async (notification) => {
    await getStore(testEnv).savePages(
      webhookId,
      [page],
      Date.now() - 24 * 60 * 60 * 1000,
    );
    const response = await send({
      webhookId,
      notification,
      from_timestamp: new Date().toISOString(),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "skipped",
      service: notification,
      pageCount: 0,
      message: "No pages to notify",
    });
  },
);
