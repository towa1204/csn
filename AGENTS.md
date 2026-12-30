# Repository Guidelines

## プロジェクト構成
アプリ本体は `src/` 配下です。Workers エントリポイントは `src/main.ts`、Hono のルーティングは `src/app.ts`、SQLite Durable Object は `src/repository.ts` が担当します。HTTP ハンドラは `src/routes/`、通知ロジックは `src/services/`、管理画面は `public/` に置きます。Cloudflare の設定は `wrangler.jsonc`、依存関係は `package.json` と `package-lock.json` で管理します。

## ビルド・テスト・開発コマンド

- `npm run dev` で Wrangler のローカル Worker を起動します。
- `npm run check` で TypeScript をチェックします。
- `npm test` で `src/tests/` の Workers テストを一括実行します。
- `npm run test:coverage` でカバレッジを確認します。
- TypeScript のローカル import には `.ts` 拡張子を付け、既存のスタイルに合わせてください。

## テスト方針

Webhook 処理、通知、永続化の正常系と異常系を確認します。コミット前に `npm test` を実行し、挙動変更が大きい場合はカバレッジも確認します。

## コミットと Pull Request
コミットメッセージは現状どおり Conventional Commits を基本にし、`feat: ...`、`fix: ...` の形式を使います。件名は短く、1コミット1目的を意識してください。Pull Request には変更概要、影響するエンドポイントやサービス、実行したテスト、API の挙動変更がある場合はサンプル payload を含めてください。

## セキュリティと設定
秘密情報や環境依存の値はコミットしないでください。設定は Worker のシークレットとバインディングを使い、例示はダミー値に置き換えます。
