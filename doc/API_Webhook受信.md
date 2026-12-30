# Cosense の更新を受信する

Cosense の **Slack Webhook** の通知先に、管理画面が発行した URL を指定します。

```text
https://your-worker.workers.dev/api/webhooks/{webhookId}
```

Cosense が末尾に `/slack` を付けて、次のエンドポイントに送信します。

```text
POST /api/webhooks/{webhookId}/slack
```

受信には登録済みの ID が必要です。Webhook URL を知っていれば更新を投稿できるため、通知設定以外では共有しないでください。

```json
{
  "attachments": [
    {
      "title": "ページ名",
      "title_link": "https://scrapbox.io/project-name/PageName",
      "author_name": "更新者",
      "image_url": "https://example.com/thumbnail.jpg"
    }
  ]
}
```

ページには `title`、`title_link`、`author_name` が必要です。サムネイルには `thumb_url`、`image_url`、または直後の画像専用 attachment を使用します。ページの更新は Webhook ID・プロジェクト・ページ名で集約し、著者名を重複なく保持します。

受信結果は HTTP 200 と `{"status":"received","count":1}` です。未登録 ID や、有効なページを含まない payload は HTTP 400 です。
