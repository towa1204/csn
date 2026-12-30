import type { CsnStore } from "../repository.ts";
import type { NotificationService } from "../types.ts";
import { NotificationFactory } from "../services/notification/index.ts";

export type Env = {
  CSN: DurableObjectNamespace<CsnStore>;
  ASSETS: Fetcher;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  CSN_DESTINATION_KEY?: string;
  DISCORD_WEBHOOK_URL?: string;
  API_KEY?: string;
  API_KEY_SECRET?: string;
  ACCESS_TOKEN?: string;
  ACCESS_TOKEN_SECRET?: string;
};

export const notificationServices: NotificationService[] = ["Discord", "X"];

export function getNotification(env: Env, service: NotificationService) {
  if (service === "Discord") {
    return env.DISCORD_WEBHOOK_URL
      ? NotificationFactory.create(service, {
        webhookUrl: env.DISCORD_WEBHOOK_URL,
      })
      : undefined;
  }

  const { API_KEY, API_KEY_SECRET, ACCESS_TOKEN, ACCESS_TOKEN_SECRET } = env;
  if (API_KEY && API_KEY_SECRET && ACCESS_TOKEN && ACCESS_TOKEN_SECRET) {
    return NotificationFactory.create(service, {
      apiKey: API_KEY,
      apiKeySecret: API_KEY_SECRET,
      accessToken: ACCESS_TOKEN,
      accessTokenSecret: ACCESS_TOKEN_SECRET,
    });
  }
}

export function getStore(env: Env) {
  return env.CSN.getByName("csn");
}
