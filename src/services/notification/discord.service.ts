import { Page } from "../../types.ts";
import { DiscordConfig, NotificationServiceHandler } from "./types.ts";

type DiscordEmbed = {
  title: string;
  url: string;
  thumbnail: { url: string };
};

type DiscordWebhookPayload = {
  content: string;
  embeds?: DiscordEmbed[];
  allowed_mentions: { parse: [] };
};

const DISCORD_MAX_EMBEDS = 10;
const DISCORD_MAX_CONTENT_LENGTH = 2000;
const DISCORD_EMBED_TITLE_MAX_LENGTH = 256;

type Fetcher = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

function truncateEmbedTitle(title: string): string {
  return [...title].slice(0, DISCORD_EMBED_TITLE_MAX_LENGTH).join("");
}

/**
 * Discord Webhook用payloadを構築する
 */
export function buildDiscordWebhookPayload(
  pages: Page[],
): DiscordWebhookPayload {
  const embeds = pages
    .flatMap((page) =>
      page.thumbnailUrl
        ? [{
          title: truncateEmbedTitle(page.name),
          url: page.link,
          thumbnail: { url: page.thumbnailUrl },
        }]
        : []
    )
    .slice(0, DISCORD_MAX_EMBEDS);

  return {
    content: formatDiscordMessage(pages),
    allowed_mentions: { parse: [] },
    ...(embeds.length > 0 ? { embeds } : {}),
  };
}

/**
 * Discord用メッセージを整形する
 */
export function formatDiscordMessage(pages: Page[]): string {
  if (pages.length === 0) {
    return "更新されたページはありません。";
  }

  let message = `📝 **ページ更新通知** (${pages.length}件)\n\n`;

  for (const [index, page] of pages.entries()) {
    const entry = `**${page.name}**\n` +
      `📌 プロジェクト: ${page.projectName}\n` +
      `👤 著者: ${page.authors.join(", ")}\n` +
      `🔗 ${page.link}\n` +
      `🕒 ${page.updatedAt}\n\n`;
    const remaining = pages.length - index - 1;
    const suffix = remaining ? `他${remaining}件の更新` : "";
    if (
      message.length + entry.length + suffix.length > DISCORD_MAX_CONTENT_LENGTH
    ) {
      return message + `他${remaining + 1}件の更新`;
    }
    message += entry;
  }

  return message;
}

/**
 * Discord通知サービス
 */
export class DiscordService implements NotificationServiceHandler {
  constructor(
    private readonly config: DiscordConfig,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  /**
   * メッセージを整形して送信
   */
  async send(pages: Page[]): Promise<void> {
    const payload = buildDiscordWebhookPayload(pages);
    await this.sendToDiscord(payload);
  }

  /**
   * Discord Webhookへ送信
   */
  private async sendToDiscord(payload: DiscordWebhookPayload): Promise<void> {
    if (!this.config.webhookUrl) {
      console.log("Discord webhook URL not configured, skipping actual send");
      return;
    }

    const response = await this.fetcher(this.config.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      throw new Error(
        `Discord webhook request failed: HTTP ${response.status}`,
      );
    }
  }
}
