// D1 版の DataSource（DB設計 3章・4章・6章）
// 型と書き込みの約束は source.ts。まだ実装していないメソッドは「未実装」の例外を投げる。

import type { CompanyInput, ContactInput } from "../domain/forms.ts";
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

/** 書き込みに付ける追加の条件（SQL の式と、その ? に入れる値） */
type Guard = { sql: string; binds: (string | number)[] };

/**
 * 新規登録の INSERT を実行し、id を返す（DB設計 4.7）。
 * 同じ request_token の行が既にあれば挿入せず、その行の id を返す（二重送信の抑止）。
 * guard を渡すと、その条件を満たすときだけ挿入する。満たさず挿入しなかったときは null を返す
 */
async function insertOnce(
  db: D1Database,
  table: Table,
  values: Record<string, string | number | null>,
  requestToken: string,
  user: string,
  guard?: Guard,
): Promise<number | null> {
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
  const placeholders = cols.map(() => "?").join(", ");
  // 条件付きの挿入は INSERT ... SELECT ... WHERE にして、確かめるのと書き込むのを1つの文で行う
  const source = guard ? `SELECT ${placeholders} WHERE ${guard.sql}` : `VALUES (${placeholders})`;
  const inserted = await db
    .prepare(`INSERT INTO ${table} (${cols.join(", ")}) ${source} ON CONFLICT (request_token) DO NOTHING RETURNING id`)
    .bind(...Object.values(row), ...(guard?.binds ?? []))
    .first<{ id: number }>();
  if (inserted) return inserted.id;
  const existing = await db
    .prepare(`SELECT id FROM ${table} WHERE request_token = ?`)
    .bind(requestToken)
    .first<{ id: number }>();
  if (existing) return existing.id;
  if (guard) return null;
  throw new Error(`${table} の登録に失敗しました`);
}

/**
 * 版を確かめて書き込んだ結果を返す（DB設計 7章）。更新件数0のとき:
 * 有効な行が無ければ対象なし、版が違えば競合、版が同じなら guard の条件を満たさなかったので対象なし
 */
async function writeResult(
  db: D1Database,
  table: Table,
  id: number,
  version: number,
  changes: number,
): Promise<WriteResult> {
  if (changes > 0) return { ok: true, id };
  const current = await db
    .prepare(`SELECT version FROM ${table} WHERE id = ? AND deleted_at IS NULL`)
    .bind(id)
    .first<{ version: number }>();
  return { ok: false, reason: current && current.version !== version ? "conflict" : "notfound" };
}

/** 版を確かめて項目を更新し、更新者・更新日時・版も更新する（DB設計 3.1・7章）。guard は追加の条件 */
async function updateVersioned(
  db: D1Database,
  table: Table,
  id: number,
  version: number,
  values: Record<string, string | number | null>,
  user: string,
  guard?: Guard,
): Promise<WriteResult> {
  const set = Object.keys(values).map((col) => `${col} = ?`);
  const result = await db
    .prepare(
      `UPDATE ${table}
       SET ${set.join(", ")}, updated_by = ?, updated_at = ?, version = version + 1
       WHERE id = ? AND version = ? AND deleted_at IS NULL${guard ? ` AND ${guard.sql}` : ""}`,
    )
    .bind(...Object.values(values), user, nowUtc(), id, version, ...(guard?.binds ?? []))
    .run();
  return writeResult(db, table, id, version, result.meta.changes);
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

function contactColumns(input: ContactInput) {
  return {
    company_id: input.company_id,
    name: input.name,
    name_kana: input.name_kana,
    phone: input.phone,
    memo: input.memo,
    name_norm: norm(input.name),
    kana_norm: normalizeText(input.name_kana),
  };
}

/**
 * 所属会社の条件（DB設計 4.2・7章）。新たに所属させる会社は有効なものだけ。
 * 今の所属会社のままなら、会社が削除済みでも紐付けを維持する（UPDATE の WHERE では company_id は変更前の値）
 */
const ACTIVE_COMPANY = "EXISTS (SELECT 1 FROM companies WHERE id = ? AND deleted_at IS NULL)";

/**
 * 担当者を論理削除する。削除日時と更新日時は同じ値にし、更新者を削除した人にする（DB設計 3.2）。
 * 会社は所属担当者の連動削除があるので deleteCompany で行う（DB設計 6.3）
 */
async function softDeleteContact(db: D1Database, id: number, version: number, user: string): Promise<WriteResult> {
  const result = await db
    .prepare(
      `UPDATE contacts
       SET deleted_at = ?1, updated_at = ?1, updated_by = ?2, version = version + 1
       WHERE id = ?3 AND version = ?4 AND deleted_at IS NULL`,
    )
    .bind(nowUtc(), user, id, version)
    .run();
  return writeResult(db, "contacts", id, version, result.meta.changes);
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
      return id === null ? { ok: false, reason: "notfound" } : { ok: true, id };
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
      return writeResult(db, "companies", id, version, company?.meta.changes ?? 0);
    },

    // ---------------------------------------------------------------- 担当者

    getContactDetail: notImplemented,
    findContactDuplicates: notImplemented,
    async createContact(input, requestToken, linkMemoId, user) {
      if (linkMemoId !== null) notImplemented();
      const id = await insertOnce(db, "contacts", contactColumns(input), requestToken, user, {
        sql: ACTIVE_COMPANY,
        binds: [input.company_id],
      });
      return id === null ? { ok: false, reason: "notfound" } : { ok: true, id };
    },

    async updateContact(id, version, input, user) {
      // 所属会社の変更は company_id の更新だけ。取次設定は contact_id に付いているので維持される（DB設計 4.2）
      return updateVersioned(db, "contacts", id, version, contactColumns(input), user, {
        sql: `(company_id = ? OR ${ACTIVE_COMPANY})`,
        binds: [input.company_id, input.company_id],
      });
    },

    async deleteContact(id, version, user) {
      return softDeleteContact(db, id, version, user);
    },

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
