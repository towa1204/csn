import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppBindings } from "../app.ts";
import { getStore } from "../config/env.ts";
import type { CosenseWebhookAttachment, PageUpdate } from "../types.ts";

export function extractProjectName(titleLink: string): string {
  return new URL(titleLink).pathname.split("/")[1];
}

function webUrl(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return;
  }
  try {
    const url = new URL(value.trim());
    if (url.protocol === "https:" || url.protocol === "http:") {
      return url.href;
    }
  } catch {
    return;
  }
}

export function extractThumbnailUrl(
  attachments: CosenseWebhookAttachment[],
  pageAttachmentIndex: number,
): string | undefined {
  for (let i = pageAttachmentIndex; i < attachments.length; i++) {
    const attachment = attachments[i];
    if (
      i > pageAttachmentIndex && typeof attachment.title === "string" &&
      attachment.title.trim()
    ) {
      break;
    }
    const imageUrl = webUrl(attachment.thumb_url) ??
      webUrl(attachment.image_url);
    if (imageUrl) {
      return imageUrl;
    }
  }
}

export async function handleWebhook(c: Context<AppBindings>) {
  const webhookId = c.req.param("webhookId")!;
  const store = getStore(c.env);
  if (!await store.isValidWebhookId(webhookId)) {
    throw new HTTPException(400, { message: "Invalid webhook ID" });
  }

  const body = await c.req.json().catch(() => null);
  if (!Array.isArray(body?.attachments) || body.attachments.length === 0) {
    throw new HTTPException(400, { message: "No attachments" });
  }

  const attachments: CosenseWebhookAttachment[] = body.attachments.map(
    (entry: unknown) => entry && typeof entry === "object" ? entry : {},
  );
  const pages: PageUpdate[] = [];
  for (let i = 0; i < attachments.length; i++) {
    const attachment = attachments[i];
    const link = webUrl(attachment.title_link);
    const name = typeof attachment.title === "string" ? attachment.title : "";
    const author = typeof attachment.author_name === "string"
      ? attachment.author_name
      : "";
    const projectName = link ? extractProjectName(link) : "";
    if (!link || !name.trim() || !author.trim() || !projectName) {
      continue;
    }
    pages.push({
      projectName,
      name,
      link,
      thumbnailUrl: extractThumbnailUrl(attachments, i),
      authors: [author],
    });
  }

  if (pages.length === 0) {
    throw new HTTPException(400, { message: "No page attachments" });
  }
  if (!await store.savePages(webhookId, pages)) {
    throw new HTTPException(400, { message: "Invalid webhook ID" });
  }
  return c.json({ status: "received", count: pages.length });
}
