import { reset } from "cloudflare:test";
import { beforeEach, test } from "vitest";
import { deepEqual as assertEquals } from "node:assert/strict";
import { app } from "../app.ts";
import { getStore } from "../config/env.ts";
import { RETENTION_MS } from "../repository.ts";
import { testEnv } from "./bindings.ts";
import type { CosenseWebhookRequest, PageUpdate } from "../types.ts";

beforeEach(reset);

function listPages() {
  return getStore(testEnv).listPages("test-webhook", 0, Date.now() + 1);
}

test("POST /api/webhooks/:webhookId/slack - 未登録のwebhookId", async () => {
  const webhookBody: CosenseWebhookRequest = {
    text: "test",
    mrkdown: true,
    username: "testuser",
    attachments: [
      {
        title: "TestPage",
        title_link: "https://scrapbox.io/test-project/TestPage",
        text: "Test content",
        rawText: "Test raw",
        mrkdwn_in: [],
        author_name: "TestAuthor",
      },
    ],
  };

  const res = await app.request(
    "/api/webhooks/unregistered-webhook/slack",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(webhookBody),
    },
    testEnv,
  );

  assertEquals(res.status, 400);
  const text = await res.text();
  assertEquals(text, "Invalid webhook ID");
});

test("POST /api/webhooks/:webhookId/slack - 正常なリクエスト", async () => {
  // webhookIdを事前登録
  await getStore(testEnv).registerWebhookId("test-webhook");

  const webhookBody: CosenseWebhookRequest = {
    text: "test",
    mrkdown: true,
    username: "testuser",
    attachments: [
      {
        title: "TestPage",
        title_link: "https://scrapbox.io/test-project/TestPage",
        text: "Test content",
        rawText: "Test raw",
        mrkdwn_in: [],
        author_name: "TestAuthor",
        thumb_url: "https://example.com/thumbnail.png",
      },
    ],
  };

  const res = await app.request(
    "/api/webhooks/test-webhook/slack",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(webhookBody),
    },
    testEnv,
  );

  assertEquals(res.status, 200);
  const json = await res.json<{ status: string; count: number }>();
  assertEquals(json.status, "received");
  assertEquals(json.count, 1);

  const [page] = await listPages();
  assertEquals(
    page.thumbnailUrl,
    "https://example.com/thumbnail.png",
  );
});

test("POST /api/webhooks/:webhookId/slack - image_urlをサムネイルとして保存", async () => {
  await getStore(testEnv).registerWebhookId("test-webhook");

  const webhookBody: CosenseWebhookRequest = {
    text: "test",
    mrkdown: true,
    username: "testuser",
    attachments: [
      {
        title: "ImagePage",
        title_link: "https://scrapbox.io/test-project/ImagePage",
        text: "Test content",
        rawText: "Test raw",
        mrkdwn_in: [],
        author_name: "TestAuthor",
        image_url: "https://gyazo.com/primary/max_size/2000",
      },
      { image_url: "https://gyazo.com/secondary/max_size/2000" },
    ],
  };

  const res = await app.request(
    "/api/webhooks/test-webhook/slack",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(webhookBody),
    },
    testEnv,
  );

  assertEquals(res.status, 200);
  const json = await res.json<{ status: string; count: number }>();
  assertEquals(json.count, 1);

  const [page] = await listPages();
  assertEquals(
    page?.thumbnailUrl,
    "https://gyazo.com/primary/max_size/2000",
  );
});

test("POST /api/webhooks/:webhookId/slack - 後続の画像専用attachmentをサムネイルとして保存", async () => {
  await getStore(testEnv).registerWebhookId("test-webhook");

  const webhookBody: CosenseWebhookRequest = {
    text: "test",
    mrkdown: true,
    username: "testuser",
    attachments: [
      {
        title: "ImagePage",
        title_link: "https://scrapbox.io/test-project/ImagePage",
        text: "Test content",
        rawText: "Test raw",
        mrkdwn_in: [],
        author_name: "TestAuthor",
      },
      { image_url: "https://gyazo.com/primary/max_size/2000" },
      { image_url: "https://gyazo.com/secondary/max_size/2000" },
    ],
  };

  const res = await app.request(
    "/api/webhooks/test-webhook/slack",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(webhookBody),
    },
    testEnv,
  );

  assertEquals(res.status, 200);
  const json = await res.json<{ status: string; count: number }>();
  assertEquals(json.count, 1);

  const [page] = await listPages();
  assertEquals(
    page?.thumbnailUrl,
    "https://gyazo.com/primary/max_size/2000",
  );
});

test("POST /api/webhooks/:webhookId/slack - attachmentsが空", async () => {
  // webhookIdを事前登録
  await getStore(testEnv).registerWebhookId("test-webhook");

  const webhookBody = {
    text: "test",
    mrkdown: true,
    username: "testuser",
    attachments: [],
  };

  const res = await app.request(
    "/api/webhooks/test-webhook/slack",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(webhookBody),
    },
    testEnv,
  );

  assertEquals(res.status, 400);
  const text = await res.text();
  assertEquals(text, "No attachments");
});

test("POST /api/webhooks/:webhookId/slack - 同じページを複数回更新（著者マージ）", async () => {
  // webhookIdを事前登録
  await getStore(testEnv).registerWebhookId("test-webhook");

  const createWebhookBody = (author: string): CosenseWebhookRequest => ({
    text: "test",
    mrkdown: true,
    username: "testuser",
    attachments: [
      {
        title: "SharedPage",
        title_link: "https://scrapbox.io/test-project/SharedPage",
        text: "Test content",
        rawText: "Test raw",
        mrkdwn_in: [],
        author_name: author,
      },
    ],
  });

  // 1回目：Author1
  await app.request(
    "/api/webhooks/test-webhook/slack",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(createWebhookBody("Author1")),
    },
    testEnv,
  );

  // 2回目：Author2
  await app.request(
    "/api/webhooks/test-webhook/slack",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(createWebhookBody("Author2")),
    },
    testEnv,
  );

  // 著者がマージされていることを確認
  const [page] = await listPages();
  assertEquals(page.authors.sort(), ["Author1", "Author2"]);
});

test("一週間以上前のページを定期処理で削除する", async () => {
  const store = getStore(testEnv);
  await store.registerWebhookId("test-webhook");
  const now = Date.now();
  const page: PageUpdate = {
    name: "OldPage",
    projectName: "test-project",
    link: "https://scrapbox.io/test-project/OldPage",
    authors: ["Author"],
  };
  await store.savePages("test-webhook", [page], now - RETENTION_MS - 60_000);
  await store.savePages(
    "test-webhook",
    [{ ...page, name: "RecentPage" }],
    now - 60_000,
  );
  await store.prunePages(now - RETENTION_MS);
  const oldPages = await store.listPages("test-webhook", 0, now - RETENTION_MS);
  assertEquals(oldPages, []);
  const recentPages = await listPages();
  assertEquals(recentPages.map(({ name }) => name), ["RecentPage"]);
});
