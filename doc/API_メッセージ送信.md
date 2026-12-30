# 通知を手動で送る

通常は Worker の Cron が自動送信します。必要な場合は従来の `POST /api/message` で特定の通知先へ送信できます。手動送信は定期実行の送信位置に影響しません。

```sh
curl -X POST "$CSN_URL/api/message" \
  -H "Content-Type: application/json" \
  -d '{"webhookId":"登録済みのID","notification":"Discord"}'
```

| フィールド | 内容 |
| --- | --- |
| `webhookId` | 登録済みの ID |
| `notification` | `Discord` または `X` |
| `from_timestamp` | 任意。取得開始の ISO 8601 日時。省略時は直近2時間 |

HTTP 200 のレスポンスには `status`、`service`、`pageCount` が含まれます。`sent` は外部サービスへの送信成功、`skipped` は対象データや通知先設定がないことを表します。無効なリクエストは HTTP 400、外部サービスの送信失敗は HTTP 502 です。

## 管理画面から今すぐ実行する

Cloudflare Access で認証された管理者は、`POST /api/admin/webhooks/{webhookId}/run` を呼び出せます。指定した Webhook の接続先へ、定期実行と同じ送信位置から未送信分を通知します。

HTTP 200 の `deliveries` には、接続先ごとの `sent`、`empty`、`skipped`、`failed` が入ります。`sent` の場合は件数と送信時刻も返します。ID がなければ HTTP 404、接続先がなければ HTTP 409 です。
