# Karin Dashboard

Cloudflare Access で認証した利用者向けの、Terminal Pi 6 車載実証ダッシュボードです。Web アクセス全体を Access で保護し、Worker 側では `ctx.access` と認証 audience で閲覧用と送信用を分離します。認証設定や実データは GitHub に含めません。

## 本番の構成（2026-12-31 時点）

- `/` と `/live`: ライブ計器盤。車速・RPM・LTE・GNSS・稼働情報などを `/api/state` から **1秒間隔**で取得します。
- `/plots`: KV `VIEWS` の `plots` に保存された **2026-12-27 の過去の時系列記録を保持**し、追加の `/plots-live.js` が `/api/state` から **1秒間隔**で新規計測値を読み込みます。「最新10分（ライブ）」タブを追加し、保存データと混同しません。ページを開いている間に受信した実測値をグラフへ追記します。
- `/pids` と `/status`: 既存の保存済みレポート（KV）。
- `/api/state`: Access 閲覧 audience にのみライブスナップショットを返す、読み取り専用の Durable Object プロキシ。
- `/api/vehicle-publish`: 独立した Access 送信用 audience (`PUBLISH_AUD`) のみ許可。車載端末が `VEHICLE_LIVE` の Durable Object にスナップショットを送信します。閲覧 audience に書き込み権限はありません。

`VEHICLE_LIVE` の `VehicleLive` クラスと `vehicle-live-v1` マイグレーションを保持します。最新スナップショットのみを永続化する実装のため、`/plots` のライブ部分はページを開いた時点から表示し、**ページを再読込した際にページ内だけのライブ履歴は消えます**。履歴を永続化するには別途サーバー側の記録機構が必要です。取得間隔が1秒でも、元の測定・車載送信間隔が1秒以下になるわけではありません。データが古い場合は「送信待ち」等を表示し、推定の中間値で線をつなぎません。

## 保存済みレポートと保護

KV `VIEWS` の `plots`、`pids`、`status` は信頼済み生成HTMLです。グラフの単一インラインスクリプトの SHA-256 Base64 を KV metadata `script` に格納し、配信時の CSP ハッシュで検査します。ライブ用 JS のみ同一オリジン `/plots-live.js` を許可し、`connect-src 'self'` で本人の `/api/state` をポーリングします。公開CDN・外部サイトへの通信は許可しません。

Workers のソース一式は本ディレクトリの `index.js`、`live.js`、`live-assets.generated.js`、`plots-live.js` に保存しています。Access ポリシー、KV の保存レポート、送信用 `PUBLISH_AUD` は再作成しません。Preview と workers.dev は無効です。

## デプロイと検査

Workers Builds は `main` の `dashboard/**` を対象に作業ディレクトリ `/dashboard` から実行します。検査は `npm install --no-audit --no-fund && npm run check && npx wrangler deploy --dry-run`、反映は `npx wrangler deploy --keep-vars` です。`--keep-vars` で既存の `PUBLISH_AUD` を保持してください。

Cloudflare 本番へは 2026-12-31 15:09 JST に既存の3モジュールと新規 `plots-live.js` をマルチパートでアップロードし、バインディングを `inherit` + `strict` で継承しました。Access 関連のバインディング、KV、DO マイグレーションタグと本番100%配信を読み戻して確認しています。エンドユーザーの認証済みブラウザでの実表示試験は別途確認します。
