# telephone-directory-app
開発チーム勉強会アプリ用リポジトリ

## ローカルで試す

画面は D1 のデータを読み書きする。今は会社・担当者（検索・詳細・登録・編集・削除）だけが動き、
取次メモ・取次先・取次設定の変更の画面は D1 版が未実装のためエラーになる。

```sh
npm run db:migrate:local   # ローカル D1 にテーブルを作る
npm run db:seed:local      # 共通ダミーデータを入れる（業務データは消えて入れ直される）
npm run dev                # http://localhost:8787
```
