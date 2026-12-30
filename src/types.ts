/**
 * CosenseからDiscordにWebhook送信するときのJSONスキーマ
 */
export type CosenseWebhookRequest = {
  "text": string;
  "mrkdown": boolean;
  "username": string;
  "attachments": CosenseWebhookAttachment[];
};

export type CosenseWebhookAttachment = {
  "title"?: string;
  "title_link"?: string;
  "text"?: string;
  "rawText"?: string;
  "mrkdwn_in"?: string[];
  "author_name"?: string;
  "thumb_url"?: string;
  "image_url"?: string;
};

export type Page = {
  projectName: string;
  name: string;
  link: string;
  thumbnailUrl?: string;
  authors: string[];
  updatedAt: string;
};

export type PageUpdate = Omit<Page, "updatedAt">;

/**
 * メッセージ送信APIのリクエスト
 */
export type MessageSendRequest = {
  webhookId: string;
  notification: "Discord" | "X";
  from_timestamp?: string;
};

/**
 * 通知サービスの種類
 */
export type NotificationService = "Discord" | "X";

export type WebhookSettings = {
  purpose: string;
  destinationId: string;
};

export type DestinationSetRecord = {
  id: string;
  name: string;
  discord: number;
  x: number;
  sealed: string;
};
