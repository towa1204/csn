# CSN の構成

```mermaid
flowchart LR
  Admin[管理画面] --> Worker[Cloudflare Worker]
  Cosense -- Slack Webhook --> Worker
  Cron[Cron Trigger] --> Worker
  Worker <--> Store[SQLite Durable Object]
  Worker --> Discord
  Worker --> X
```

- `public/admin/` は管理画面です。発行した URL と受信・送信状況を表示します。Cloudflare Access が管理者を認証し、Worker が管理画面と管理 API のトークンを検証します。
- `src/routes/` は管理 API、Cosense 受信 API、手動通知 API です。
- `src/repository.ts` の SQLite Durable Object が、Webhook 登録と用途、暗号化した接続先設定、最新のページ情報、通知先ごとの送信位置を保持します。初回デプロイ時の Wrangler マイグレーションで作成されます。
- `src/services/schedule.ts` は Cron が指定した予定時刻の直前までを確認します。同一 Webhook・通知先の同時送信を抑え、成功後に送信位置を進めます。送信先が受理してから位置を記録するまでに処理が中断すると、再送が発生することがあります。
- `src/services/notification/` は Discord および X のメッセージ整形と送信を担当します。

`npm test` は Workers ランタイム内でルートと SQLite ストレージを検証します。
