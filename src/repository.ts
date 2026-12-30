import { DurableObject } from "cloudflare:workers";
import type { Env } from "./config/env.ts";
import type {
  DestinationSetRecord,
  NotificationService,
  Page,
  PageUpdate,
  WebhookSettings,
} from "./types.ts";
import { dateJSTTimeFormat } from "./utils.ts";

export const NOTIFICATION_INTERVAL_MS = 2 * 60 * 60 * 1000;
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const LEASE_MS = 15 * 60 * 1000;

type PageRow = {
  project_name: string;
  name: string;
  link: string;
  thumbnail_url: string | null;
  authors: string;
  updated_at: number;
};

export class CsnStore extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS webhooks (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        last_received_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS pages (
        webhook_id TEXT NOT NULL REFERENCES webhooks(id),
        project_name TEXT NOT NULL,
        name TEXT NOT NULL,
        link TEXT NOT NULL,
        thumbnail_url TEXT,
        authors TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (webhook_id, project_name, name)
      );

      CREATE INDEX IF NOT EXISTS pages_webhook_updated
        ON pages (webhook_id, updated_at);

      CREATE INDEX IF NOT EXISTS pages_updated ON pages (updated_at);

      CREATE TABLE IF NOT EXISTS deliveries (
        webhook_id TEXT NOT NULL REFERENCES webhooks(id),
        service TEXT NOT NULL,
        checked_through INTEGER NOT NULL,
        last_sent_at INTEGER,
        lease_token TEXT,
        leased_until INTEGER,
        PRIMARY KEY (webhook_id, service)
      );

      CREATE TABLE IF NOT EXISTS destination_sets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        discord INTEGER NOT NULL,
        x INTEGER NOT NULL,
        sealed TEXT NOT NULL,
        CHECK (discord = 1 OR x = 1)
      );

      CREATE TABLE IF NOT EXISTS webhook_settings (
        webhook_id TEXT PRIMARY KEY REFERENCES webhooks(id),
        purpose TEXT NOT NULL,
        destination_id TEXT NOT NULL REFERENCES destination_sets(id),
        linked_at INTEGER NOT NULL
      );
    `);
  }

  registerWebhookId(
    webhookId: string,
    createdAt = Date.now(),
    settings?: WebhookSettings,
  ): boolean {
    return this.ctx.storage.transactionSync(() => {
      const [created] = this.sql.exec(
        "INSERT INTO webhooks (id, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING id",
        webhookId,
        createdAt,
      ).toArray();
      if (created && settings) {
        this.writeWebhookSettings(webhookId, settings, createdAt);
      }
      return Boolean(created);
    });
  }

  updateWebhookSettings(webhookId: string, settings: WebhookSettings): boolean {
    return this.ctx.storage.transactionSync(() => {
      if (!this.isValidWebhookId(webhookId)) {
        return false;
      }
      this.writeWebhookSettings(webhookId, settings, Date.now());
      return true;
    });
  }

  private writeWebhookSettings(
    webhookId: string,
    { purpose, destinationId }: WebhookSettings,
    linkedAt: number,
  ) {
    this.sql.exec(
      `
      DELETE FROM deliveries WHERE webhook_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM webhook_settings WHERE webhook_id = ? AND destination_id = ?
        )
    `,
      webhookId,
      webhookId,
      destinationId,
    );
    this.sql.exec(
      `
      INSERT INTO webhook_settings VALUES (?, ?, ?, ?)
      ON CONFLICT (webhook_id) DO UPDATE SET
        purpose = excluded.purpose,
        linked_at = CASE WHEN webhook_settings.destination_id = excluded.destination_id
          THEN webhook_settings.linked_at ELSE excluded.linked_at END,
        destination_id = excluded.destination_id
    `,
      webhookId,
      purpose,
      destinationId,
      linkedAt,
    );
  }

  isValidWebhookId(webhookId: string): boolean {
    return this.sql.exec("SELECT id FROM webhooks WHERE id = ?", webhookId)
      .toArray().length > 0;
  }

  deleteWebhookId(webhookId: string): void {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM deliveries WHERE webhook_id = ?", webhookId);
      this.sql.exec("DELETE FROM pages WHERE webhook_id = ?", webhookId);
      this.sql.exec(
        "DELETE FROM webhook_settings WHERE webhook_id = ?",
        webhookId,
      );
      this.sql.exec("DELETE FROM webhooks WHERE id = ?", webhookId);
    });
  }

  createDestinationSet(
    { id, name, discord, x, sealed }: DestinationSetRecord,
  ): boolean {
    return this.sql.exec(
      "INSERT INTO destination_sets VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id",
      id,
      name,
      discord,
      x,
      sealed,
    ).toArray().length > 0;
  }

  hasDestinationSet(id: string): boolean {
    return this.sql.exec("SELECT id FROM destination_sets WHERE id = ?", id)
      .toArray().length > 0;
  }

  listDestinationSets() {
    return this.sql.exec<Omit<DestinationSetRecord, "sealed">>(
      "SELECT id, name, discord, x FROM destination_sets ORDER BY name COLLATE NOCASE, id",
    ).toArray();
  }

  getWebhookDestination(webhookId: string) {
    const [record] = this.sql.exec<{
      destinationId: string | null;
      linkedAt: number | null;
      sealed: string | null;
    }>(
      `
      SELECT s.destination_id AS destinationId, s.linked_at AS linkedAt, d.sealed
      FROM webhooks AS w
      LEFT JOIN webhook_settings AS s ON s.webhook_id = w.id
      LEFT JOIN destination_sets AS d ON d.id = s.destination_id
      WHERE w.id = ?
    `,
      webhookId,
    ).toArray();
    return record ?? null;
  }

  listWebhookIds(): string[] {
    return this.sql.exec<{ id: string }>("SELECT id FROM webhooks ORDER BY id")
      .toArray().map(({ id }) => id);
  }

  listWebhooks() {
    return this.sql.exec<{
      id: string;
      purpose: string | null;
      destinationId: string | null;
      pageCount: number;
      lastReceivedAt: number | null;
      discordLastSentAt: number | null;
      xLastSentAt: number | null;
    }>(
      `
      SELECT w.id, s.purpose, s.destination_id AS destinationId,
        COUNT(p.name) AS pageCount, w.last_received_at AS lastReceivedAt,
        discord.last_sent_at AS discordLastSentAt, x.last_sent_at AS xLastSentAt
      FROM webhooks AS w
      LEFT JOIN webhook_settings AS s ON s.webhook_id = w.id
      LEFT JOIN pages AS p ON p.webhook_id = w.id AND p.updated_at >= ?
      LEFT JOIN deliveries AS discord ON discord.webhook_id = w.id AND discord.service = 'Discord'
      LEFT JOIN deliveries AS x ON x.webhook_id = w.id AND x.service = 'X'
      GROUP BY w.id
      ORDER BY w.created_at DESC, w.id
    `,
      Date.now() - RETENTION_MS,
    ).toArray();
  }

  savePages(
    webhookId: string,
    pages: PageUpdate[],
    updatedAt = Date.now(),
  ): boolean {
    return this.ctx.storage.transactionSync(() => {
      if (!this.isValidWebhookId(webhookId)) {
        return false;
      }
      for (const page of pages) {
        this.sql.exec(
          `
          INSERT INTO pages VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (webhook_id, project_name, name) DO UPDATE SET
            link = excluded.link,
            thumbnail_url = excluded.thumbnail_url,
            authors = CASE
              WHEN pages.updated_at < excluded.updated_at - ? THEN excluded.authors
              ELSE (
                SELECT json_group_array(DISTINCT value)
                FROM (
                  SELECT value FROM json_each(excluded.authors)
                  UNION ALL
                  SELECT value FROM json_each(pages.authors)
                )
              )
            END,
            updated_at = excluded.updated_at
          WHERE pages.updated_at <= excluded.updated_at
        `,
          webhookId,
          page.projectName,
          page.name,
          page.link,
          page.thumbnailUrl ?? null,
          JSON.stringify(page.authors),
          updatedAt,
          RETENTION_MS,
        );
      }
      this.sql.exec(
        `
        UPDATE webhooks SET last_received_at = MAX(COALESCE(last_received_at, ?), ?)
        WHERE id = ?
      `,
        updatedAt,
        updatedAt,
        webhookId,
      );
      return true;
    });
  }

  listPages(webhookId: string, from: number, until: number): Page[] {
    return this.sql.exec<PageRow>(
      `
      SELECT project_name, name, link, thumbnail_url, authors, updated_at
      FROM pages
      WHERE webhook_id = ? AND updated_at >= ? AND updated_at < ?
      ORDER BY updated_at DESC, project_name, name
    `,
      webhookId,
      Math.max(from, until - RETENTION_MS),
      until,
    )
      .toArray().map((record) => ({
        projectName: record.project_name,
        name: record.name,
        link: record.link,
        thumbnailUrl: record.thumbnail_url ?? undefined,
        authors: JSON.parse(record.authors),
        updatedAt: dateJSTTimeFormat(new Date(record.updated_at)),
      }));
  }

  prunePages(before: number): void {
    this.sql.exec("DELETE FROM pages WHERE updated_at < ?", before);
  }

  claimDelivery(
    webhookId: string,
    service: NotificationService,
    until: number,
    destinationId: string | null = null,
    linkedAt: number | null = null,
  ) {
    const now = Date.now();
    const token = crypto.randomUUID();
    const [claim] = this.sql.exec<{ checked_through: number }>(
      `
      INSERT INTO deliveries (webhook_id, service, checked_through, lease_token, leased_until)
      SELECT w.id, ?, MAX(w.created_at, COALESCE(s.linked_at, w.created_at), ?), ?, ?
      FROM webhooks AS w
      LEFT JOIN webhook_settings AS s ON s.webhook_id = w.id
      WHERE w.id = ?
        AND MAX(w.created_at, COALESCE(s.linked_at, w.created_at)) < ?
        AND s.destination_id IS ? AND s.linked_at IS ?
      ON CONFLICT (webhook_id, service) DO UPDATE SET
        lease_token = excluded.lease_token,
        leased_until = excluded.leased_until
      WHERE deliveries.checked_through < ?
        AND COALESCE(deliveries.leased_until, 0) <= ?
      RETURNING checked_through
    `,
      service,
      until - RETENTION_MS,
      token,
      now + LEASE_MS,
      webhookId,
      until,
      destinationId,
      linkedAt,
      until,
      now,
    )
      .toArray();
    return claim ? { token, from: claim.checked_through } : null;
  }

  completeDelivery(
    webhookId: string,
    service: NotificationService,
    token: string,
    until: number,
    sent: boolean,
  ): number | null {
    const [record] = this.sql.exec<{ last_sent_at: number | null }>(
      `
      UPDATE deliveries
      SET checked_through = ?,
        last_sent_at = COALESCE(?, last_sent_at),
        lease_token = NULL,
        leased_until = NULL
      WHERE webhook_id = ? AND service = ? AND lease_token = ?
      RETURNING last_sent_at
    `,
      until,
      sent ? Date.now() : null,
      webhookId,
      service,
      token,
    ).toArray();
    return record?.last_sent_at ?? null;
  }

  releaseDelivery(
    webhookId: string,
    service: NotificationService,
    token: string,
  ): void {
    this.sql.exec(
      `
      UPDATE deliveries SET lease_token = NULL, leased_until = NULL
      WHERE webhook_id = ? AND service = ? AND lease_token = ?
    `,
      webhookId,
      service,
      token,
    );
  }
}
