// D1 版の DataSource（DB設計 3章・4章・6章）
// 型と書き込みの約束は source.ts。まだ実装していないメソッドは「未実装」の例外を投げる。

import type { CompanyInput } from "../domain/forms.ts";
import { normalizeText } from "../domain/search.ts";
import type { WriteResult } from "../domain/types.ts";
import type { DataSource } from "./source.ts";

type Table = "companies" | "contacts";

function notImplemented(): never {
  throw new Error("未実装");
}

/** 現在時刻の UTC 文字列（YYYY-MM-DDTHH:MM:SSZ）。1つの操作の中では1回だけ取り、同じ値を使う */
export function nowUtc(): string {
  return new Date().toISOString().replace(/\.\d+Z$/, "Z");
}

/** 検索・重複判定用の正規化（DB設計 4.1）。項目が NULL なら NULL */
function norm(value: string | null): string | null {
  return value === null ? null : normalizeText(value);
}

/**
 * 新規登録の INSERT を実行し、id を返す（DB設計 4.7）。
 * 同じ request_token の行が既にあれば挿入せず、その行の id を返す（二重送信の抑止）
 */
async function insertOnce(
  db: D1Database,
  table: Table,
  values: Record<string, string | number | null>,
  requestToken: string,
  user: string,
): Promise<number> {
  const now = nowUtc();
  const row = {
    ...values,
    request_token: requestToken,
    created_by: user,
    created_at: now,
    updated_by: user,
    updated_at: now,
  };
  const cols = Object.keys(row);
  const inserted = await db
    .prepare(
      `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})
       ON CONFLICT (request_token) DO NOTHING RETURNING id`,
    )
    .bind(...Object.values(row))
    .first<{ id: number }>();
  if (inserted) return inserted.id;
  const existing = await db
    .prepare(`SELECT id FROM ${table} WHERE request_token = ?`)
    .bind(requestToken)
    .first<{ id: number }>();
  if (!existing) throw new Error(`${table} の登録に失敗しました`);
  return existing.id;
}

/**
 * 版を確かめて更新した結果を返す。更新件数0なら、有効な行があれば競合、無ければ対象なし（DB設計 7章）
 */
async function writeResult(db: D1Database, table: Table, id: number, changes: number): Promise<WriteResult> {
  if (changes > 0) return { ok: true, id };
  const active = await db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND deleted_at IS NULL`).bind(id).first();
  return { ok: false, reason: active ? "conflict" : "notfound" };
}

/** 版を確かめて項目を更新し、更新者・更新日時・版も更新する（DB設計 3.1・7章） */
async function updateVersioned(
  db: D1Database,
  table: Table,
  id: number,
  version: number,
  values: Record<string, string | number | null>,
  user: string,
): Promise<WriteResult> {
  const set = Object.keys(values).map((col) => `${col} = ?`);
  const result = await db
    .prepare(
      `UPDATE ${table}
       SET ${set.join(", ")}, updated_by = ?, updated_at = ?, version = version + 1
       WHERE id = ? AND version = ? AND deleted_at IS NULL`,
    )
    .bind(...Object.values(values), user, nowUtc(), id, version)
    .run();
  return writeResult(db, table, id, result.meta.changes);
}

function companyColumns(input: CompanyInput) {
  return {
    name: input.name,
    name_kana: input.name_kana,
    phone: input.phone,
    memo: input.memo,
    name_norm: norm(input.name),
    kana_norm: normalizeText(input.name_kana),
  };
}

export function createD1DataSource(db: D1Database): DataSource {
  return {
    getHeader: notImplemented,
    searchParties: notImplemented,

    // ---------------------------------------------------------------- 会社

    getCompanyDetail: notImplemented,
    listCompanyOptions: notImplemented,
    findCompanyDuplicates: notImplemented,

    async createCompany(input, requestToken, linkMemoId, user) {
      if (linkMemoId !== null) notImplemented();
      const id = await insertOnce(db, "companies", companyColumns(input), requestToken, user);
      return { ok: true, id };
    },

    async updateCompany(id, version, input, user) {
      return updateVersioned(db, "companies", id, version, companyColumns(input), user);
    },

    async deleteCompany(id, version, user) {
      // 会社と、所属する有効な担当者を同じ削除日時で論理削除する（DB設計 6.3）。
      // 担当者の文は、1つ目の文で会社が実際に削除されたとき（changes() > 0）だけ効く
      const now = nowUtc();
      const [company] = await db.batch([
        db
          .prepare(
            `UPDATE companies
             SET deleted_at = ?1, updated_at = ?1, updated_by = ?2, version = version + 1
             WHERE id = ?3 AND version = ?4 AND deleted_at IS NULL`,
          )
          .bind(now, user, id, version),
        db
          .prepare(
            `UPDATE contacts
             SET deleted_at = ?1, updated_at = ?1, updated_by = ?2, version = version + 1
             WHERE company_id = ?3 AND deleted_at IS NULL
               AND changes() > 0 AND (SELECT deleted_at FROM companies WHERE id = ?3) = ?1`,
          )
          .bind(now, user, id),
      ]);
      return writeResult(db, "companies", id, company?.meta.changes ?? 0);
    },

    // ---------------------------------------------------------------- 担当者

    getContactDetail: notImplemented,
    findContactDuplicates: notImplemented,
    createContact: notImplemented,
    updateContact: notImplemented,
    deleteContact: notImplemented,

    // ---------------------------------------------------------------- 取次設定・取次先・取次メモ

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
