<!-- gh issue create --title "D1版データ源: 会社の登録・編集・削除を D1 に保存する" --label ready-for-agent --body-file docs/agents/issue-drafts/01-d1-company-write.md -->

## 目的

画面は今 `src/data/mock.ts`（仮データ）で動いている。本実装に向けて、同じ `DataSource` 型（`src/data/source.ts`）の D1 版を作り始める。この Issue では会社の書き込み3つだけを実装する。

## 範囲

- `src/data/d1.ts` を新しく作り、`createD1DataSource(db: D1Database): DataSource` を用意する
  - この Issue で実装するのは `createCompany` / `updateCompany` / `deleteCompany` だけ
  - ほかのメソッドは `throw new Error("未実装")` でよい
- テストは `test/d1-companies.test.ts` に置き、本物のローカル D1（`env.DB`）で確かめる
- 正規化（`name_norm` / `kana_norm`）は `src/domain/search.ts` の `normalizeText` を使う

## 範囲外（この Issue ではやらない）

- `src/index.tsx` を D1 版に切り替えること（全メソッドがそろってから別の Issue で行う）
- 会社の読み取り（`getCompanyDetail` など）、重複の警告（`findCompanyDuplicates`、AC-CO-06/11 は「案」）
- 取次メモとの紐付け（`linkMemoId`）: 引数は受け取るが、null 以外なら `throw new Error("未実装")` でよい
- 入力チェック（`validateCompany` で実装済み）、画面、マイグレーションの追加

## 受け入れ条件

テストで次を確かめる。

- [ ] `createCompany` で会社が保存され、`created_by` / `updated_by` が引数 `user`、`created_at` / `updated_at` が UTC の `YYYY-MM-DDTHH:MM:SSZ`、`version` が 1 になる（AC-CO-01 の保存部分、FR-AUD-01）
- [ ] 会社名・電話番号・メモが null なら NULL で保存され、`name_norm` も NULL になる（AC-CO-08, AC-CO-09）
- [ ] `kana_norm` と `name_norm` が DB設計 4.1 の正規化ルールで保存される
- [ ] 新規登録で取次設定の行は作られない（行が無い＝未設定。AC-CO-01 の「全取次先が未設定」）
- [ ] 同じ `requestToken` で2回呼ぶと会社は1件だけで、2回目も同じ `id` を返す（DB設計 4.7）
- [ ] `updateCompany` で内容・`updated_by` / `updated_at` が変わり、`version` が1増える。`created_by` / `created_at` は変わらない（AC-CO-07）
- [ ] `updateCompany` / `deleteCompany` に古い `version` を渡すと `{ ok: false, reason: "conflict" }` が返り、DB は変わらない
- [ ] 削除済み・存在しない会社には `{ ok: false, reason: "notfound" }` が返る
- [ ] `deleteCompany` は論理削除で、`deleted_at` と `updated_at` が同じ値、`updated_by` が削除した人になる（DB設計 3.2）。会社と有効な所属担当者に同じ `deleted_at` が入る。先に個別削除されていた担当者の `deleted_at` は変わらない。取次設定の行は残る（DB設計 6.3、AC-DEL-02/03/04/08）
- [ ] `npm run check` が通る

## 参照

- `src/data/source.ts`（型と「書き込みの約束」のコメント）、`src/data/mock.ts`
- 仕様書 5.2.1, 5.3, 5.7, 9.2, 9.7
- DB設計 3章, 4.1, 4.7, 6.3
- 既存の DB テストの書き方: `test/schema.test.ts`
- `conflict` と `notfound` の見分け方（更新0件のあと再取得するか等）は実装に任せる
