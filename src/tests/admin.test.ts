import { createExecutionContext, reset } from "cloudflare:test";
import { base64url, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { app } from "../app.ts";
import { getStore } from "../config/env.ts";
import worker from "../main.ts";
import { resolveWebhookNotifications } from "../services/destinations.ts";
import { runScheduledNotifications } from "../services/schedule.ts";
import { testEnv } from "./bindings.ts";

const issuer = "https://csn-test.cloudflareaccess.com";
const audience = "csn-test-app";
const env = {
  ...testEnv,
  CF_ACCESS_TEAM_DOMAIN: issuer,
  CF_ACCESS_AUD: audience,
  CSN_DESTINATION_KEY: base64url.encode(new Uint8Array(32).fill(7)),
};
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let publicKey: Awaited<ReturnType<typeof exportJWK>>;
let auth: Record<string, string>;
let destinationId: string;
const firstDiscordUrl = "https://discord.com/api/webhooks/123456/test-token";

async function sign(
  tokenAudience = audience,
  expires = "5m",
  tokenIssuer = issuer,
  signingKey = keys.privateKey,
) {
  return await new SignJWT({ email: "admin@example.com" })
    .setProtectedHeader({ alg: "RS256", kid: "csn-test-key" })
    .setIssuer(tokenIssuer)
    .setAudience(tokenAudience)
    .setSubject("test-admin")
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(signingKey);
}

function register(
  body: object,
  headers: Record<string, string> = auth,
  bindings = env,
) {
  return app.request("https://csn.example/api/admin/webhooks", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({
      purpose: "個人 Wiki の通知",
      destinationId,
      ...body,
    }),
  }, bindings);
}

function createDestination(body: object) {
  return app.request("https://csn.example/api/admin/destinations", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify(body),
  }, env);
}

beforeAll(async () => {
  keys = await generateKeyPair("RS256");
  publicKey = await exportJWK(keys.publicKey);
  publicKey.kid = "csn-test-key";
  auth = { "Cf-Access-Jwt-Assertion": await sign() };
});

beforeEach(async () => {
  await reset();
  vi.stubGlobal("fetch", async (input: URL | string) => {
    if (input.toString() !== issuer + "/cdn-cgi/access/certs") {
      throw new Error("Unexpected outbound request");
    }
    return Response.json({ keys: [publicKey] });
  });
  const setup = await createDestination({
    name: "個人 Wiki",
    discord: { webhookUrl: firstDiscordUrl },
  });
  expect(setup.status).toBe(201);
  destinationId = (await setup.json<{ id: string }>()).id;
});
afterEach(() => vi.unstubAllGlobals());

test("Access で認証した管理者が Webhook を発行し、管理画面に表示できる", async () => {
  const response = await register({});
  expect(response.status).toBe(201);
  const webhook = await response.json<
    { webhookId: string; webhookUrl: string }
  >();
  expect(webhook.webhookId).toMatch(/^[0-9a-f-]{36}$/);
  expect(webhook.webhookUrl).toBe(
    `https://csn.example/api/webhooks/${webhook.webhookId}`,
  );
  expect(await getStore(env).isValidWebhookId(webhook.webhookId)).toBe(true);

  const status = await app.request("https://csn.example/api/admin/status", {
    headers: auth,
  }, env);
  expect(status.headers.get("Cache-Control")).toBe("no-store");
  expect(await status.json()).toMatchObject({
    webhooks: [{
      id: webhook.webhookId,
      webhookUrl: webhook.webhookUrl,
      purpose: "個人 Wiki の通知",
      destinationId,
      pageCount: 0,
      lastReceivedAt: null,
    }],
    destinationSets: [{
      id: destinationId,
      name: "個人 Wiki",
      discord: true,
      x: false,
    }],
    destinations: [
      { name: "Discord", configured: false },
      { name: "X", configured: false },
    ],
  });

  const incoming = await app.request(`${webhook.webhookUrl}/slack`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      attachments: [{
        title: "Cosense の更新",
        title_link: "https://scrapbox.io/example/Cosense",
        author_name: "Author",
      }],
    }),
  }, env);
  expect(incoming.status).toBe(200);
  expect(await incoming.json()).toEqual({ status: "received", count: 1 });
});

test("既存 ID の登録を繰り返しても同じ URL を返す", async () => {
  const response = await register({ webhookId: "existing-webhook" });
  expect(response.status).toBe(201);
  const repeated = await register({ webhookId: "existing-webhook" });
  expect(repeated.status).toBe(200);
  expect(await repeated.json()).toEqual({
    status: "already_registered",
    webhookId: "existing-webhook",
    webhookUrl: "https://csn.example/api/webhooks/existing-webhook",
  });
});

test("Access 未設定、未認証、以前の管理キーを拒否する", async () => {
  expect((await register({}, auth, { ...env, CF_ACCESS_AUD: "" })).status).toBe(
    503,
  );
  expect((await register({}, {})).status).toBe(401);
  expect(
    (await register({ apiKey: "old-key" }, { Authorization: "Bearer old-key" }))
      .status,
  ).toBe(401);
  expect((await app.request("/api/admin/status", {}, env)).status).toBe(401);
});

test("異なるアプリ・発行元・署名や、期限切れの Access トークンを拒否する", async () => {
  const other = await generateKeyPair("RS256");
  const tokens = await Promise.all([
    sign("other-app"),
    sign(audience, "-5m"),
    sign(audience, "5m", "https://other.cloudflareaccess.com"),
    sign(audience, "5m", issuer, other.privateKey),
  ]);
  for (const token of tokens) {
    expect((await register({}, { "Cf-Access-Jwt-Assertion": token })).status)
      .toBe(401);
  }
});

test("別オリジンからの登録および JSON 以外の登録を拒否する", async () => {
  expect(
    (await register({}, { ...auth, Origin: "https://other.example" })).status,
  ).toBe(403);
  expect((await register({}, { ...auth, "Content-Type": "text/plain" })).status)
    .toBe(415);
});

test("Worker は管理画面を保護し、Cosense の受信に Access を要求しない", async () => {
  const request = (path: string, init?: RequestInit) =>
    new Request(`https://csn.example${path}`, init);
  const ctx = createExecutionContext();
  const assets = { fetch: vi.fn(async () => new Response("admin page")) };
  const bindings = { ...env, ASSETS: assets as unknown as Fetcher };

  const root = await worker.fetch(request("/"), bindings, ctx);
  expect(root.headers.get("Location")).toBe("https://csn.example/admin/");
  expect((await worker.fetch(request("/admin/"), bindings, ctx)).status).toBe(
    401,
  );
  expect(assets.fetch).not.toHaveBeenCalled();
  const admin = await worker.fetch(
    request("/admin/", { headers: auth }),
    bindings,
    ctx,
  );
  expect(await admin.text()).toBe("admin page");
  expect(admin.headers.get("Cache-Control")).toBe("private, no-store");

  const webhook = await worker.fetch(
    request("/api/webhooks/unregistered/slack", { method: "POST" }),
    bindings,
    ctx,
  );
  expect(webhook.status).toBe(400);
  expect(await webhook.text()).toBe("Invalid webhook ID");
});

test("削除で Webhook と保存済みの更新・送信状況を消し、別の登録を保持する", async () => {
  const store = getStore(env);
  const id = "obsolete-webhook";
  const remainingId = "other-webhook";
  const now = Date.now();
  for (const webhookId of [id, remainingId]) {
    await store.registerWebhookId(webhookId, now - 2_000);
    await store.savePages(webhookId, [{
      projectName: "test-project",
      name: "Sample",
      link: "https://scrapbox.io/test-project/Sample",
      authors: ["Author"],
    }], now - 1_000);
    const claim = await store.claimDelivery(webhookId, "Discord", now);
    await store.completeDelivery(webhookId, "Discord", claim!.token, now, true);
  }

  const url = `https://csn.example/api/admin/webhooks/${id}`;
  for (let i = 0; i < 2; i++) {
    const deleted = await app.request(
      url,
      { method: "DELETE", headers: auth },
      env,
    );
    expect(deleted.status).toBe(204);
  }
  expect(await store.isValidWebhookId(id)).toBe(false);
  expect(await store.listPages(id, now - 3_000, now)).toEqual([]);
  expect(await store.claimDelivery(id, "Discord", now + 1)).toBeNull();
  expect(await store.savePages(id, [])).toBe(false);

  const incoming = await app.request(`/api/webhooks/${id}/slack`, {
    method: "POST",
  }, env);
  expect(incoming.status).toBe(400);
  expect(await incoming.text()).toBe("Invalid webhook ID");
  expect(await store.listWebhooks()).toMatchObject([{
    id: remainingId,
    pageCount: 1,
    discordLastSentAt: expect.any(Number),
  }]);

  await store.registerWebhookId(id);
  expect(await store.listWebhooks()).toEqual(expect.arrayContaining([
    expect.objectContaining({ id, pageCount: 0, discordLastSentAt: null }),
  ]));
});

test("未認証と別オリジンからの削除を拒否する", async () => {
  const store = getStore(env);
  const id = "protected-webhook";
  await store.registerWebhookId(id);
  const url = `https://csn.example/api/admin/webhooks/${id}`;
  expect((await app.request(url, { method: "DELETE" }, env)).status).toBe(401);
  expect(
    (await app.request(url, {
      method: "DELETE",
      headers: { ...auth, Origin: "https://other.example" },
    }, env)).status,
  ).toBe(403);
  expect(await store.isValidWebhookId(id)).toBe(true);
});

test("接続先は Discord または X が必要で、管理 API に認証情報を返さない", async () => {
  expect((await createDestination({ name: "空の設定" })).status).toBe(400);
  expect(
    (await createDestination({ name: "不完全な X", x: { apiKey: "test" } }))
      .status,
  ).toBe(400);
  expect(
    (await createDestination({
      name: "誤った Discord",
      discord: { webhookUrl: "https://example.net/api/webhooks/123/test" },
    })).status,
  ).toBe(400);
  expect(
    (await createDestination({
      name: "個人 Wiki",
      discord: { webhookUrl: firstDiscordUrl },
    })).status,
  ).toBe(409);
  expect((await register({ purpose: "" })).status).toBe(400);
  expect((await register({ destinationId: "unknown-destination" })).status)
    .toBe(400);

  const response = await createDestination({
    name: "X のみ",
    x: {
      apiKey: "test-key",
      apiKeySecret: "test-api-secret",
      accessToken: "test-token",
      accessTokenSecret: "test-access-secret",
    },
  });
  expect(response.status).toBe(201);
  const data = await response.json();
  expect(data).toEqual({
    id: expect.any(String),
    name: "X のみ",
    x: true,
    discord: false,
  });
  const status = await app.request("/api/admin/status", { headers: auth }, env);
  const body = await status.text();
  expect(body).not.toContain("test-access-secret");
  expect(body).not.toContain(firstDiscordUrl);
});

test("既存 Webhook に接続先を設定でき、送信先の変更時に過去の送信状況をリセットする", async () => {
  const webhookId = "legacy-webhook";
  const store = getStore(env);
  const now = Date.now();
  await store.registerWebhookId(webhookId, now - 2_000);
  await store.savePages(webhookId, [{
    projectName: "test-project",
    name: "Page",
    link: "https://scrapbox.io/test-project/Page",
    authors: ["Author"],
  }], now - 1_000);
  const claim = await store.claimDelivery(webhookId, "Discord", now);
  await store.completeDelivery(webhookId, "Discord", claim!.token, now, true);

  const url = `/api/admin/webhooks/${webhookId}`;
  const update = await app.request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({ purpose: "既存プロジェクトの通知", destinationId }),
  }, env);
  expect(update.status).toBe(204);
  expect(await store.listWebhooks()).toMatchObject([{
    purpose: "既存プロジェクトの通知",
    destinationId,
    pageCount: 1,
    discordLastSentAt: null,
  }]);
  const route = (await resolveWebhookNotifications(env, webhookId))!;
  expect(route.notifications.Discord).toBeDefined();
  expect(route.notifications.X).toBeUndefined();
  const next = await store.claimDelivery(
    webhookId,
    "Discord",
    Date.now() + 5_000,
    route.destinationId,
    route.linkedAt,
  );
  expect(next?.from).toBe(route.linkedAt);
  expect(await store.listPages(webhookId, next!.from, Date.now() + 5_000))
    .toEqual([]);
});

test("管理者の手動実行は定期実行と送信位置を共有する", async () => {
  const id = "manual-run";
  const now = Date.now();
  const store = getStore(env);
  await store.registerWebhookId(id, now - 2000, {
    purpose: "Manual test",
    destinationId,
  });
  await store.savePages(id, [{
    projectName: "test-project",
    name: "Manual test page",
    link: "https://scrapbox.io/test-project/Manual",
    authors: ["Author"],
  }], now - 1000);

  const fetchCerts = globalThis.fetch;
  const send = vi.fn(async (_destination: string, _options?: RequestInit) =>
    new Response(null, { status: 204 })
  );
  vi.stubGlobal(
    "fetch",
    (input: string | URL, options?: RequestInit) =>
      input.toString() === firstDiscordUrl
        ? send(input.toString(), options)
        : fetchCerts(input, options),
  );

  const endpoint = `https://csn.example/api/admin/webhooks/${id}/run`;
  const first = await app.request(
    endpoint,
    { method: "POST", headers: auth },
    env,
  );
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({
    deliveries: [{
      service: "Discord",
      status: "sent",
      pageCount: 1,
      sentAt: expect.any(Number),
    }],
  });
  await runScheduledNotifications(env, Date.now() + 1000);
  const repeat = await app.request(
    endpoint,
    { method: "POST", headers: auth },
    env,
  );
  expect(await repeat.json()).toEqual({
    deliveries: [{ service: "Discord", status: "skipped" }],
  });
  expect(send).toHaveBeenCalledOnce();
});

test("手動実行には認証・同一オリジン・接続先が必要", async () => {
  const id = "without-destination";
  await getStore(env).registerWebhookId(id);
  const endpoint = `https://csn.example/api/admin/webhooks/${id}/run`;
  expect((await app.request(endpoint, { method: "POST" }, env)).status).toBe(
    401,
  );
  expect(
    (await app.request(endpoint, {
      method: "POST",
      headers: { ...auth, Origin: "https://different.example" },
    }, env)).status,
  ).toBe(403);
  expect(
    (await app.request(endpoint, { method: "POST", headers: auth }, env))
      .status,
  ).toBe(409);
  expect(
    (await app.request("/api/admin/webhooks/missing/run", {
      method: "POST",
      headers: auth,
    }, env)).status,
  ).toBe(404);
});
