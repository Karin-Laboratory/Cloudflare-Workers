# Karin Atlas Stats

[note-atlas](https://note-atlas.karin-lab.com/) のアクセス解析ダッシュボード。
`karin-note-atlas` Worker が D1 に書き込んだイベントを読み、1枚のHTMLとして表示します。
静的アセットやクライアント側JSはありません。

- URL: `https://atlas-stats.karin-lab.com/`（Cloudflare Access の内側のみ）
- Worker: `karin-atlas-stats`（`worker.mjs`）。`workers_dev` は無効。
- 期間切替: `?days=1|7|30|0`（今日 / 直近7日 / 直近30日 / 全期間、既定7日）。日付の境界はJST。
- 記事タイトルは `https://note-atlas.karin-lab.com/graph.json` から解決します（1時間キャッシュ）。
  取得に失敗した場合は記事IDをそのまま表示します。

## 認証

Cloudflare Access が前段で認証・認可する前提です。防御として、Access が付与する
`Cf-Access-Jwt-Assertion` ヘッダが無いリクエストには Worker 自身も 403 を返します
（JWTの署名検証は Access 側の責務で、Worker ではヘッダ有無のみ確認します）。
そのため `wrangler dev` でローカル確認する場合は
`curl -H 'Cf-Access-Jwt-Assertion: dev' http://localhost:8787/` のようにヘッダを付けてください。

## データとプライバシー

- 保存先: D1 `karin-note-atlas-analytics` の `atlas_events` テーブル（binding `DB`）。
  `note-atlas/worker.mjs` の `POST /api/event` が Analytics Engine と並行して INSERT します。
  D1未バインド・INSERT失敗でもイベント受付は 204 を返します（エラーは Workers Logs へ）。
- IPアドレスは保存しません。`visitor` はブラウザの localStorage
  （キー `atlas_visitor`）に保存されるランダムUUIDで、個人を特定する情報は含みません。
  `country` / `colo` は Cloudflare の接続メタデータ由来です。

## スキーマ

```sql
CREATE TABLE IF NOT EXISTS atlas_events (
  ts INTEGER NOT NULL,          -- epoch ms (Worker側 Date.now())
  type TEXT NOT NULL,           -- pageview / select / open_note / outbound / exit / ...
  visitor TEXT NOT NULL DEFAULT '',
  session TEXT NOT NULL DEFAULT '',
  article TEXT NOT NULL DEFAULT '',
  destination TEXT NOT NULL DEFAULT '',
  via TEXT NOT NULL DEFAULT '',
  referrer TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  viewport TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT '',
  tz TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  colo TEXT NOT NULL DEFAULT '',
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  actions INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_atlas_events_ts ON atlas_events (ts);
CREATE INDEX IF NOT EXISTS idx_atlas_events_session_ts ON atlas_events (session, ts);
CREATE INDEX IF NOT EXISTS idx_atlas_events_type_ts ON atlas_events (type, ts);
```

## セットアップ（未実施・要手作業）

`wrangler.jsonc` の `database_id` はプレースホルダ `REPLACE_WITH_D1_ID` です。
デプロイ前に以下が必要です（`note-atlas/wrangler.jsonc` 側も同じIDに置換）。

1. D1 データベース `karin-note-atlas-analytics` を作成し、実IDを両方の `wrangler.jsonc` に記入。
2. 上記スキーマを D1 に適用。
3. `atlas-stats.karin-lab.com` に対して Cloudflare Access アプリケーションを作成。
4. `note-atlas` と `atlas-stats` の両 Worker をデプロイ。

## 集計の注意

- コンバージョン率は「選択期間内に pageview があり、note記事URLへの open_note または outbound が1回以上あるセッション ÷ 同期間の pageview セッション」。同一セッション内の複数遷移は1回と数え、プロフィール・外部サイトへの遷移や空のセッションIDは除外する。pageview セッションが0の場合は `—` を表示する。
- 記事遷移回数は `open_note` + `outbound` のうち destination が note 記事URL
  （`note.com/<user>/n/<id>`）のもの。ダブルクリック等は `open_note`、
  「noteで記事を読む」リンクのクリックは `outbound` として記録されます。
- 滞在時間はセッションごとの最大 `elapsed_ms`（最後に記録されたイベント時点）なので、
  実際の滞在より短く出ることがあります（heartbeat は30秒間隔、離脱時は `exit`）。
- `select` にはページ表示直後の自動選択が含まれます。回遊経路の先頭はその記事になりがちです。
- 個人サイト規模のイベント量を前提に、回遊経路などは期間内の全 `select` を読んで集計します。

## 内部アクセスの分類（2026-12-26）
- `?scope=public|internal|all`（既定 public）。期間切替でも区分を保持し、全SQLを同じ分類済みイベント集合に適用する。
- [internal-access-schema.sql](internal-access-schema.sql) を既存D1に適用する（追加テーブルのみ、ログの削除・変更なし）。
- [運営者登録](https://note-atlas.karin-lab.com/?atlas_internal=1) は匿名訪問者IDで永続分類、[動作確認](https://note-atlas.karin-lab.com/?atlas_test=1) はセッション単位分類。どちらも公開記事のリンクに使用しない。運営者は各ブラウザの登録が必要。
- 過去ログの分類は確実に特定できたIDのみを `atlas_internal_ids` に登録する。未確認アクセスは一般として集計。生イベント・Analytics Engineのデータはそのまま保存する。
- 本番の3区分の件数、期間切替、コンバージョン率、既存の認証保護を検証する。デプロイは既存の karin-atlas-stats Workerだけを対象にし、本体Workerとは分離する。
