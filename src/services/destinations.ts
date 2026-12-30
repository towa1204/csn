import { base64url, compactDecrypt, CompactEncrypt } from "jose";
import { type Env, getNotification, getStore } from "../config/env.ts";
import { NotificationFactory } from "./notification/index.ts";
import type {
  NotificationServiceHandler,
  XConfig,
} from "./notification/types.ts";

type DestinationCredentials = {
  discord?: { webhookUrl: string };
  x?: Required<XConfig>;
};

function key(env: Env): Uint8Array {
  const value = env.CSN_DESTINATION_KEY;
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new Error(
      "CSN_DESTINATION_KEY must be a base64url-encoded 32-byte key",
    );
  }
  return base64url.decode(value);
}

export function encryptDestination(
  env: Env,
  destination: DestinationCredentials,
): Promise<string> {
  return new CompactEncrypt(
    new TextEncoder().encode(JSON.stringify(destination)),
  )
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .encrypt(key(env));
}

export async function resolveWebhookNotifications(env: Env, webhookId: string) {
  const route = await getStore(env).getWebhookDestination(webhookId);
  if (!route) {
    return null;
  }

  let discord: NotificationServiceHandler | undefined;
  let x: NotificationServiceHandler | undefined;
  if (route.sealed) {
    const { plaintext } = await compactDecrypt(route.sealed, key(env), {
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    const settings: DestinationCredentials = JSON.parse(
      new TextDecoder().decode(plaintext),
    );
    discord = settings.discord &&
      NotificationFactory.create("Discord", settings.discord);
    x = settings.x && NotificationFactory.create("X", settings.x);
  } else if (!route.destinationId) {
    discord = getNotification(env, "Discord");
    x = getNotification(env, "X");
  }
  return {
    destinationId: route.destinationId,
    linkedAt: route.linkedAt,
    notifications: { Discord: discord, X: x },
  };
}
