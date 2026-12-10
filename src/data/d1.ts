// D1 版のデータ源。DataSource（source.ts）を D1 で実装する。
// 全メソッドがそろうまでは src/index.tsx から使わない。未実装のメソッドは呼ぶと例外を投げる。

import type { CompanyInput } from "../domain/forms.ts";
import { normalizeText } from "../domain/search.ts";
import type { WriteResult } from "../domain/types.ts";
import type { DataSource } from "./source.ts";

/** 未実装のメソッド。DataSource の約束どおり、同期の例外ではなく reject した Promise を返す */
async function notImplemented(): Promise<never> {
  throw new Error("未実装");
}

/** 現在時刻を UTC の ISO 8601（秒まで、Z付き）で返す（DB設計 1章 方針7） */
export function nowUtc(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** 検索・重複判定用の正規化。null は null のまま（DB設計 4.1） */
function normOrNull(value: string | null): string | null {
  return value === null ? null : normalizeText(value);
}

/**
 * 更新件数が0だったときの結果。行が有効なら版が古い（競合）、削除済み・無いなら notfound。
 * table は呼び出し側で固定した名前だけを渡す。
 */
async function missedWrite(db: D1Database, table: "companies", id: number): Promise<WriteResult> {
  const alive = await db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND deleted_at IS NULL`).bind(id).first();
  return { ok: false, reason: alive ? "conflict" : "notfound" };
}

export function createD1DataSource(db: D1Database): DataSource {
  return {
    getHeader: notImplemented,
    searchParties: notImplemented,

    getCompanyDetail: notImplemented,
    listCompanyOptions: notImplemented,
    findCompanyDuplicates: notImplemented,

    async createCompany(input: CompanyInput, requestToken, linkMemoId, user) {
      if (linkMemoId !== null) return notImplemented();
      const now = nowUtc();
      // 同じトークンの2回目は UNIQUE 制約で入らないので、既存の1件を返す（DB設計 4.7）
      const inserted = await db
        .prepare(
          `INSERT INTO companies
             (name, name_kana, phone, memo, name_norm, kana_norm, request_token,
              created_by, created_at, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (request_token) DO NOTHING
           RETURNING id`,
        )
        .bind(
          input.name,
          input.name_kana,
          input.phone,
          input.memo,
          normOrNull(input.name),
          normalizeText(input.name_kana),
          requestToken,
          user,
          now,
          user,
          now,
        )
        .first<number>("id");
      if (inserted !== null) return { ok: true, id: inserted };

      const existing = await db
        .prepare("SELECT id FROM companies WHERE request_token = ?")
        .bind(requestToken)
        .first<number>("id");
      if (existing === null) throw new Error("会社を登録できませんでした");
      return { ok: true, id: existing };
    },

    async updateCompany(id, version, input, user) {
      const result = await db
        .prepare(
          `UPDATE companies
           SET name = ?, name_kana = ?, phone = ?, memo = ?, name_norm = ?, kana_norm = ?,
               updated_by = ?, updated_at = ?, version = version + 1
           WHERE id = ? AND version = ? AND deleted_at IS NULL`,
        )
        .bind(
          input.name,
          input.name_kana,
          input.phone,
          input.memo,
          normOrNull(input.name),
          normalizeText(input.name_kana),
          user,
          nowUtc(),
          id,
          version,
        )
        .run();
      if (result.meta.changes === 0) return missedWrite(db, "companies", id);
      return { ok: true, id };
    },

    async deleteCompany(id, version, user) {
      // 会社と有効な所属担当者を同じ日時で、1トランザクションで論理削除する（DB設計 6.3）。
      // 担当者の文は、1) で会社がこの日時・この版・この人で削除されたときだけ行を更新する
      const now = nowUtc();
      const results = await db.batch([
        db
          .prepare(
            `UPDATE companies
             SET deleted_at = ?, updated_at = ?, updated_by = ?, version = version + 1
             WHERE id = ? AND version = ? AND deleted_at IS NULL`,
          )
          .bind(now, now, user, id, version),
        db
          .prepare(
            `UPDATE contacts
             SET deleted_at = ?, updated_at = ?, updated_by = ?, version = version + 1
             WHERE company_id = ? AND deleted_at IS NULL
               AND EXISTS (SELECT 1 FROM companies
                           WHERE id = ? AND deleted_at = ? AND version = ? AND updated_by = ?)`,
          )
          .bind(now, now, user, id, id, now, version + 1, user),
      ]);
      if (results[0]?.meta.changes !== 1) return missedWrite(db, "companies", id);
      return { ok: true, id };
    },

    getContactDetail: notImplemented,
    findContactDuplicates: notImplemented,
    createContact: notImplemented,
    updateContact: notImplemented,
    deleteContact: notImplemented,

    countPreferenceImpact: notImplemented,
    changeTransferSettings: notImplemented,

    listTargets: notImplemented,
    getTarget: notImplemented,
    deleteTarget: notImplemented,

    listMemos: notImplemented,
    listAddressees: notImplemented,
    getMemo: notImplemented,
    findCallerCandidates: notImplemented,
    getCallerPrefill: notImplemented,
    createMemo: notImplemented,
    updateMemo: notImplemented,
    setMemoHandled: notImplemented,
    deleteMemo: notImplemented,
  };
}
