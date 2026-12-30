# CSN

Cosense のページ更新をためて、設定した Discord または X に2時間ごとにまとめて通知します。管理画面、Webhook 受信、SQLite ストレージ、定期実行は1つの Cloudflare Worker に含まれます。

## Cloudflare に公開する

Node.js 22.12 以降と Cloudflare アカウントが必要です。

```sh
npm ci
npx wrangler login
npm run deploy -- --keep-vars
```

## 管理画面へのアクセスを設定する

1. Cloudflare One で Zero Trust を設定し、Access のログイン方法に **One-time PIN** を追加します。
2. Access の自己ホスト型アプリに同じ Worker の `/admin`、`/admin/*`、`/api/admin/*` を登録し、管理者のメールアドレスを **Allow** に設定します。Cosense の Webhook パス `/api/webhooks/*` は対象に含めません。
3. **Workers & Pages → csn → Settings → Variables and Secrets** で、`CF_ACCESS_TEAM_DOMAIN` に `https://<チーム名>.cloudflareaccess.com`、`CF_ACCESS_AUD` に Access アプリの Application Audience (AUD) を設定します。

接続先の認証情報は暗号化して保存します。Worker の `CSN_DESTINATION_KEY` に、32バイトのランダムな値を Base64URL で設定します。登録済みの設定を復号するため、同じキーを使い続けてください。

## Cosense をつなぐ

1. デプロイ先の `/admin/` をブラウザで開き、許可されたメールアドレスに届くコードでログインします。
2. **接続先を作成**で、名前を入力し、Discord の Webhook URL または X の認証情報を登録します。1つの設定に Discord と X を各1件まで登録でき、どちらか一方の設定が必要です。
3. **Webhook を登録**で用途を入力し、接続先を選びます。発行された URL を Cosense プロジェクトの **Slack Webhook** の通知先に貼り付けます。以前の ID が分かる場合は、**既存の Webhook ID を引き継ぐ**で指定できます。
4. Cosense でページを更新し、管理画面で **更新** を押すと最終受信時刻を確認できます。

複数の Webhook が同じ接続先設定を参照できます。既存の Webhook に用途や接続先を設定するには **設定を編集** を使います。接続先を切り替えると、新しい接続先への定期通知は切り替え以降の更新を対象にします。

定期実行は UTC の偶数時の正時です。通知先ごとに最後に確認した時刻を記録し、更新がない場合は送信を省略します。送信失敗分は次回処理の対象に残ります。ページは7日間保持します。Webhook の **削除** を確定すると、該当 URL の受信が止まり、その ID のページ更新と送信状況が消去されます。

接続先をまだ割り当てていない既存 ID は、従来の Worker シークレットに通知先があれば引き続きその設定を使います。

### 今すぐ通知する

管理画面で対象の Webhook の **今すぐ実行** を選び、送信を確定します。定期実行と同じ送信位置を使い、各接続先に未送信の更新を通知します。成功した接続先の送信位置だけが進み、失敗した分は次回の実行で再試行できます。

### Deno Deploy からの切り替え

Workers 側の URL を登録し、Cosense の通知先を差し替えます。受信を確認したら、`csn-caller` の旧 GitHub Actions スケジュールを無効にしてください。Worker が切り替え後の更新を通知します。旧 Deno KV の受信履歴は管理画面から引き継げません。既存 ID の再登録で引き継ぐのは URL パスの ID です。

## ローカルで確認する

```sh
npm ci
cp .dev.vars.example .dev.vars
npm run dev
```

ローカルでは、通知先を空のままにして Webhook の受信経路を検証できます。管理用ルートの認証は、テストで署名付きのテストトークンを使って検証します。

```sh
npm run check
npm test
```

[Webhook 登録 API](./doc/API_Webhook登録.md) · [Webhook 受信 API](./doc/API_Webhook受信.md) · [手動送信 API](./doc/API_メッセージ送信.md) · [構成](./doc/ARCHITECTURE.md)
