# Webhook 登録と受信状況

管理画面では、Worker の `/admin/` にアクセスし、Cloudflare Access でログインして、Webhook URL を発行できます。

## 接続先設定を作る

`POST /api/admin/destinations` に名前 `name` と、`discord: { webhookUrl }` または `x: { apiKey, apiKeySecret, accessToken, accessTokenSecret }` を送信します。Discord と X はそれぞれ1件まで指定でき、少なくとも一方が必要です。認証情報は暗号化して保存し、レスポンスには設定 ID、名前、サービスごとの設定有無を返します。

## Webhook を作る

`POST /api/admin/webhooks` に JSON オブジェクトを送信します。管理 API は Cloudflare Access で認証されたブラウザセッションから利用できます。Worker は受け取った Access トークンの署名、発行元、有効期限、対象アプリを検証します。

リクエストには用途 `purpose` と登録済みの接続先設定 ID `destinationId` が必要です。新規登録は HTTP 201 で、`status: "registered"`、`webhookId`、`webhookUrl` を返します。JSON に `webhookId` を指定すると、以前使っていた ID を再登録できます。登録済みの ID は HTTP 200 と `status: "already_registered"` を返します。ID は英数字、ハイフン、アンダースコアで最大128文字です。新規作成では省略して UUID を生成してください。

`webhookUrl` は Cosense の通知先に入力する URL です。送信時に Cosense が末尾に `/slack` を付けます。

## 用途や接続先を変更する

`PATCH /api/admin/webhooks/{webhookId}` に `purpose` と `destinationId` を指定します。成功時は HTTP 204 を返します。接続先が変わる場合、定期送信の位置を切り替え時刻に更新します。

## 受信状況を調べる

`GET /api/admin/status` は、同じ Access セッションで取得できます。`destinationSets` には利用できる接続先設定が、`webhooks` には URL、直近7日のページ数、最終受信日時、通知先ごとの最終定期送信日時が含まれます。日時は Unix 時刻のミリ秒で、履歴がなければ `null` です。

## Webhook を削除する

管理画面で対象の **削除** を選び、表示された ID を確認します。削除すると URL での受信が止まり、その ID のページ更新と送信状況を消去します。

管理 API は `DELETE /api/admin/webhooks/{webhookId}` です。Cloudflare Access の認証が必要で、削除済みの ID を指定した場合も HTTP 204 を返します。
