# telephone-directory-app
開発チーム勉強会アプリ用リポジトリ

## ローカルで D1 版を試す

画面のデータは D1（ローカルでは Wrangler が作る SQLite）から読む。初めて試すとき・共通ダミーデータを入れ直したいときは、次の順に実行する。

```sh
cp .dev.vars.example .dev.vars   # 初回だけ。ENVIRONMENT=local で Access の検証をスキップする
npm run db:migrate:local         # ローカル D1 にテーブルを作る（未適用のマイグレーションだけ適用される）
npm run db:seed:local            # 業務データを消して、共通ダミーデータ（seed/seed.sql）を入れ直す
npm run dev                      # http://localhost:8787 で開く
```

- ログインユーザーは `.dev.vars` の `DEV_USER_EMAIL`。取次先に対応するメールアドレス（例: `kikuchi@example.test`）にすると、ヘッダーに自分宛ての未対処件数が出る
- D1 版でまだ実装していない画面はエラーになる（`src/data/d1.ts`）。STEP1 のロードマップの親 Issue ごとに実装していく
