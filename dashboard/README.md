# Karin Dashboard

Cloudflare Access で認証した利用者が保存済みのレポートを読むための Worker です。ホスト全体を Access で保護します。Worker 側でも認証されたリクエストに限定します。ログイン設定や実データはこのリポジトリに含めません。

- `/` と `/plots` はグラフ、`/pids` は一覧、`/status` は収集状態です。
- KV バインド `VIEWS` の `plots`、`pids`、`status` に信頼済みの生成済み HTML を別途配置します。グラフは単一のインラインスクリプトの SHA-256 を Base64 に変換し、KV metadata の `script` に指定します。配信側に書き込み API はありません。
- プレビューと workers.dev は無効です。更新後はログアウト状態で全経路が Access に遷移し、本人のブラウザでのみ表示できることを確かめます。

Workers Builds は `main` の `dashboard/**` を対象に `/dashboard` で実行します。検査は `npm install --no-audit --no-fund && npm run check && npx wrangler deploy --dry-run`、本番反映は `npx wrangler deploy --keep-vars` です。Access 設定、保存データ、KV 名前空間は再作成しません。
