<!-- gh issue create --title "D1版データ源: 担当者の登録・編集・削除を D1 に保存する" --label ready-for-agent --body-file docs/agents/issue-drafts/02-d1-contact-write.md -->

Blocked by: #<01 の Issue 番号>（`src/data/d1.ts` の土台を使うため）

## 目的

D1 版の `DataSource`（`src/data/d1.ts`）に、担当者の書き込みを足す。

## 範囲

- `src/data/d1.ts` の `createContact` / `updateContact` / `deleteContact` を実装する
- テストは `test/d1-contacts.test.ts` に置き、本物のローカル D1（`env.DB`）で確かめる
- 会社の書き込み（Issue 01）で作った共通の処理があれば使い回す

## 範囲外（この Issue ではやらない）

- `src/index.tsx` の切り替え、担当者の読み取り（`getContactDetail`）
- 重複の判定（`findContactDuplicates`、AC-CT-09/10 は「案」）
- 取次メモとの紐付け（`linkMemoId`）: null 以外なら `throw new Error("未実装")` でよい
- 入力チェック（`validateContact` で実装済み）、画面、マイグレーションの追加

## 受け入れ条件

テストで次を確かめる。

- [ ] `createContact` で担当者が保存され、電話番号は先頭の0を含めて `0300000001` のまま保存される（AC-CT-01）
- [ ] 氏名が null なら NULL で保存され、`name_norm` も NULL になる（AC-CT-16）
- [ ] 作成者・更新者・日時・`version` の決まりは会社と同じ（FR-AUD-01）
- [ ] 同じ `requestToken` で2回呼ぶと担当者は1件だけで、2回目も同じ `id` を返す（DB設計 4.7）
- [ ] 所属会社が削除済み・存在しないときは保存されず `{ ok: false, reason: "notfound" }` が返る（DB設計 4.2「新規・変更時は有効な会社のみ」）
- [ ] `updateContact` で所属会社を変えても、担当者の取次設定の行はそのまま残る（DB設計 4.2）
- [ ] `updateContact` / `deleteContact` に古い `version` を渡すと `conflict`、削除済み・存在しない担当者は `notfound` が返り、DB は変わらない
- [ ] `deleteContact` は論理削除で、`deleted_at` と `updated_at` が同じ値になり、`updated_by` が削除した人、`version` が1増える。所属会社は削除されない（DB設計 3.2、AC-DEL-08）
- [ ] `npm run check` が通る

## 参照

- `src/data/source.ts`、`src/data/mock.ts`、Issue 01 の実装
- 仕様書 5.2.2, 5.3, 5.7, 9.3, 9.7
- DB設計 3章, 4.2, 4.7
