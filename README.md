# 予約管理 SaaS(美容室・整体院・教室向け) — React / TypeScript / Hono / Cloudflare Workers + D1

美容室・整体院・教室などの小さな店向けの **予約管理システム(SaaS)** の見本です。お客様は空き枠から予約・確認・キャンセル、店は管理画面で予約・メニュー・営業時間・休日・売上を扱えます。**複数の店を 1 つのシステムで扱える(マルチテナント)** 作りです。

**ライブデモ: https://booking-saas.suno12.workers.dev**(架空の店 2 つ。毎日 3:00 JST に初期状態へ戻ります)

| お客様側(PC) | 管理画面(売上) | お客様側(スマホ) |
|---|---|---|
| ![予約](docs/images/customer-booking-pc.png) | ![売上](docs/images/admin-sales-pc.png) | ![スマホ](docs/images/customer-booking-mobile.png) |

その他の画面: [トップ](docs/images/customer-home-pc.png) / [予約完了(確認コード)](docs/images/customer-done-pc.png) / [管理ログイン](docs/images/admin-login-pc.png) / [予約一覧(日)](docs/images/admin-day-pc.png) / [予約一覧(週)](docs/images/admin-week-pc.png) / [設定](docs/images/admin-settings-pc.png) / [管理画面(スマホ)](docs/images/admin-day-mobile.png)

> 架空のサンプルデータです。実在の店舗・人物とは関係ありません。**決済機能はこの作品には含みません**(下記「含まないもの」)。

## デモの使い方

- お客様側: トップから店を選び、メニュー → 日にち → 時間 → お名前の順に進みます。予約すると **確認コード(8 文字)** が表示されます(メールは送信しません)。「予約の確認・キャンセル」でコードを入力すると確認・キャンセルできます。
- 店側: 「店側ログイン」から。デモ用アカウント(2 店とも同じパスワード)

| 店 | メールアドレス | パスワード |
|---|---|---|
| ヘアサロン ひなた(美容室) | `demo-hinata@example.com` | `demo-pass-2026` |
| やすらぎ整体院(整体) | `demo-yasuragi@example.com` | `demo-pass-2026` |

デモの制限(乱用対策):
- デモのアカウントでは **メニュー名の追加・変更はできません**(料金・所要時間・営業時間・休日・予約のキャンセルは試せます)。休日のメモは定型文になります。
- 予約の作成は 1 つの IP あたり 1 日 10 回・全体で 1 日 150 回まで、ログインは IP あたり 1 日 30 回まで。超えると「本日のデモの上限」と表示します。入力の長さにも上限があります。
- 毎日 3:00(JST)に Cron で予約・設定を初期状態へ戻します。

## こんな業務・ご依頼に

- 美容室・整体院・サロン・教室など、**電話や LINE で受けている予約をウェブ化したい**(24 時間予約、二重予約をなくしたい)
- **予約管理の SaaS を作りたい**(複数の店・教室を 1 つのシステムで運営し、店ごとにログイン・設定を分けたい)
- React / TypeScript / Next.js 系の **業務 Web アプリの開発**、Cloudflare Workers + D1 によるサーバーレス構成での低コスト運用

## アピールする技術

| 技術 | この作品での使いどころ |
|---|---|
| React 19 + TypeScript(Vite) | お客様の予約画面(カレンダー・空き枠)、管理画面(日/週の予約一覧、SVG の売上グラフ、設定)。React Router の SPA |
| Hono on Cloudflare Workers | REST API。ルーティング・Cookie・エラー処理・CSRF 対策(Origin 検査) |
| Cloudflare D1(SQLite) | 店・メニュー・予約・ユーザー・セッションのデータ。マイグレーション管理(`migrations/`) |
| マルチテナント設計 | すべてのテーブルに `tenant_id`。店側 API は「ログイン中の店」の ID だけでデータを絞る(他店の予約は見えない・キャンセルできないことをテスト) |
| 二重予約の防止 | 予約が使う 15 分枠を `booking_cells`(主キー: 店・日・枠番号)に 1 行ずつ登録し、予約本体と同じバッチ(トランザクション)で書く。同時リクエストでも 1 件しか通らない |
| 認証 | パスワードは Web Crypto の **PBKDF2-SHA256(100,000 回・ソルト付き)** でハッシュ。セッションは乱数トークン(DB には SHA-256 のみ保存)を HttpOnly / Secure / SameSite=Lax の Cookie で配布 |
| zod | API の入力検証(日付・時刻・氏名の長さ・電話番号・営業時間の整合性など) |
| Vitest | 予約ルール(重複・営業時間・キャンセル期限)と API の結合テスト(Miniflare の D1 で実 SQL を実行) |
| Cron Triggers | デモデータの毎日のリセット |

## 機能一覧

お客様側
- 店の一覧、メニュー選択(所要時間・料金)、月カレンダー(定休日・休業日・過去は選べない)、空き枠(所要時間を考慮して他の予約と重なる時間は選べない)
- 予約(氏名・電話番号(任意))→ 確認コードの発行
- 確認コードで予約の確認、キャンセル(店ごとの期限: 開始の N 時間前まで)

店側(管理画面)
- ログイン / ログアウト
- 予約一覧(日表示・週表示)、店からのキャンセル(期限に関係なく可)
- 売上の集計(7/14/30 日の日別棒グラフ、メニュー別、キャンセル数、今後の予約)
- 設定: 曜日ごとの営業時間と定休日、メニュー(追加・料金・所要時間・公開/非公開)、休日(臨時休業)

予約のルール(`src/shared/rules.ts`。画面にも API にも依存しない純粋な関数)
- 営業時間内・閉店をまたがない・30 分刻み・直前(60 分以内)と過去は不可・最大 60 日先まで
- 定休日・休業日は不可
- 同じ枠を使う予約は重ならない(1 店 1 席の想定)
- 時刻はすべて日本時間(JST)

## 含まないもの(正直に)

- **決済は実装していません。** Stripe などの決済連携も対応可能ですが、この作品には含まれません。
- メール・SMS・LINE での通知は行いません(デモでは確認コードを画面に表示)。実運用では Cloudflare Email などで追加できます(未実装)。
- 複数スタッフ・複数席の同時予約、店舗の新規登録画面(テナントの追加は SQL / シードで行う)、パスワードの再設定は未実装です。
- 本番運用に必要な監査・バックアップ・個人情報保護の設計は含みません(未確認)。

## 動かし方

```bash
npm install
npm run db:migrate:local          # ローカルの D1 にテーブルを作る
npm run build                     # 画面を dist/ にビルド
npx wrangler dev --var DEMO_RESET_TOKEN:localtoken &   # http://127.0.0.1:8787
curl -X POST localhost:8787/api/internal/reset -H 'X-Reset-Token: localtoken'   # デモデータの投入
```

画面だけを開発するときは `npm run dev`(Vite。`/api` は 8787 番へ転送)。

自分の Cloudflare アカウントに公開する場合: `wrangler d1 create booking-saas` → `wrangler.toml` の `database_id` を書き換え → `npm run db:migrate:remote` → `npm run deploy` → `wrangler secret put DEMO_RESET_TOKEN`(初回のデータ投入用)。無料プランの範囲で動きます。

## 構成

```
src/shared/   時刻・予約ルール・zod スキーマ(画面と API で共通)
src/worker/   Hono の API(index.ts)、認証(auth.ts)、デモのシード/リセット(seed.ts)
src/web/      React の画面(お客様側、admin/ 管理画面)
migrations/   D1 のスキーマ
tests/        Vitest(ルール 16 件 + API 結合 23 件)
scripts/      スクリーンショット撮影
```

設計の要点
- 時刻は「日付(YYYY-MM-DD)+ 0:00 からの分」で保持し、タイムゾーン変換の事故を避けています。
- 二重予約は「事前チェック(分かりやすいエラー)+ DB の主キー制約(最終防衛)」の二段構え。
- 画面・API・テストが同じ `rules.ts` と `schemas.ts` を使います。

## テスト

```bash
npm test          # Vitest 39 件
npm run typecheck
```

確かめていること: 予約ルール(重複・隣接・営業時間・閉店またぎ・直前・休業日・キャンセル期限・店ごとの期限)、API(予約・確認・キャンセル、5 件の同時予約で 1 件だけ成功、入力検証、未ログインは 401、他店のデータは見えない/操作できない、デモ権限の制限、IP/全体の回数制限、リセット)。テストは Miniflare の D1 で実際の SQL を動かします。ブラウザ操作の自動テスト(E2E)はなく、画面はデプロイ後に Playwright で操作してスクリーンショットを撮って確認しました。

## 制作について

個人制作(Suno12)。設計・実装に Claude Code(AI)を活用しています。ご依頼は、クラウドワークス / ランサーズ / ココナラの Suno12 までお願いします。

ライセンス: 閲覧のみ・無断利用禁止(`LICENSE` を参照)
