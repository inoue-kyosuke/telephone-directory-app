// D1 版のデータ源。DataSource（source.ts）を D1 で実装する。
// 未実装のメソッドは呼ぶと例外を投げる（reject する）。src/index.tsx から使うと、未実装の画面はエラーになる。

import { displayName } from "../domain/format.ts";
import type { CompanyInput, ContactInput } from "../domain/forms.ts";
import { normalizeText } from "../domain/search.ts";
import type { Company, CompanyDetail, Contact, SettingUpdate, TransferRow, WriteResult } from "../domain/types.ts";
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

/** 新規登録のあるテーブル。SQL に埋め込むので、この固定の名前だけを受け付ける */
type PartyTable = "companies" | "contacts";

/** 有効な（削除されていない）行があるか */
async function isAlive(db: D1Database, table: PartyTable, id: number): Promise<boolean> {
  const row = await db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND deleted_at IS NULL`).bind(id).first();
  return row !== null;
}

/** 更新件数が0だったときの結果。行が有効なら版が古い（競合）、削除済み・無いなら notfound */
async function missedWrite(db: D1Database, table: PartyTable, id: number): Promise<WriteResult> {
  return { ok: false, reason: (await isAlive(db, table, id)) ? "conflict" : "notfound" };
}

/** 同じ requestToken で登録済みの行の id。無ければ null（DB設計 4.7） */
function findByRequestToken(db: D1Database, table: PartyTable, requestToken: string): Promise<number | null> {
  return db.prepare(`SELECT id FROM ${table} WHERE request_token = ?`).bind(requestToken).first<number>("id");
}

/** 取次設定の表（DB設計 6.1）。contactId が null なら担当者側はすべて未設定 */
function transferRowsStatement(db: D1Database, companyId: number, contactId: number | null): D1PreparedStatement {
  return db
    .prepare(
      `SELECT
         t.id                         AS target_id,
         t.display_name,
         COALESCE(cs.status, 'unset') AS company_status,
         COALESCE(ps.status, 'unset') AS contact_status,
         CASE
           WHEN ps.status IS NOT NULL THEN 'contact'
           WHEN cs.status IS NOT NULL THEN 'company'
           ELSE NULL
         END                          AS preferred_side
       FROM transfer_targets t
       LEFT JOIN company_transfer_settings cs ON cs.target_id = t.id AND cs.company_id = ?
       LEFT JOIN contact_transfer_settings ps ON ps.target_id = t.id AND ps.contact_id = ?
       WHERE t.deleted_at IS NULL
       ORDER BY t.sort_order, t.id`,
    )
    .bind(companyId, contactId);
}

/** 担当者ごとの取次設定の表の1行（contact_id 付き） */
type ContactTransferRow = TransferRow & { contact_id: number };

/**
 * 有効な担当者ごとの取次設定の表を1つの SELECT で読む（DB設計 6.1 を担当者の数だけ並べたもの）。
 * 担当者の数だけ文を発行しないため、担当者 × 取次先を1回で取り出し、JS で担当者ごとに分ける。
 * where は担当者の絞り込み。呼び出し側で固定した文だけを渡す。
 */
function contactTransferRowsStatement(
  db: D1Database,
  where: "ct.company_id = ?" | "ct.id = ?",
  value: number,
): D1PreparedStatement {
  return db
    .prepare(
      `SELECT
         ct.id                        AS contact_id,
         t.id                         AS target_id,
         t.display_name,
         COALESCE(cs.status, 'unset') AS company_status,
         COALESCE(ps.status, 'unset') AS contact_status,
         CASE
           WHEN ps.status IS NOT NULL THEN 'contact'
           WHEN cs.status IS NOT NULL THEN 'company'
           ELSE NULL
         END                          AS preferred_side
       FROM contacts ct
       CROSS JOIN transfer_targets t
       LEFT JOIN company_transfer_settings cs ON cs.target_id = t.id AND cs.company_id = ct.company_id
       LEFT JOIN contact_transfer_settings ps ON ps.target_id = t.id AND ps.contact_id = ct.id
       WHERE ${where} AND ct.deleted_at IS NULL AND t.deleted_at IS NULL
       ORDER BY ct.id, t.sort_order, t.id`,
    )
    .bind(value);
}

/** contactTransferRowsStatement の結果を担当者ごとに分ける */
function groupByContact(rows: ContactTransferRow[]): Map<number, TransferRow[]> {
  const grouped = new Map<number, TransferRow[]>();
  for (const { contact_id, ...row } of rows) {
    const list = grouped.get(contact_id) ?? [];
    list.push(row);
    grouped.set(contact_id, list);
  }
  return grouped;
}

/** 取次設定の行の最終更新。削除済みの取次先の行は出さない */
function settingUpdatesStatement(
  db: D1Database,
  owner: { kind: "company" | "contact"; id: number },
): D1PreparedStatement {
  // テーブル名・列名は kind から固定の値を選ぶ
  const [table, column] =
    owner.kind === "company"
      ? ["company_transfer_settings", "company_id"]
      : ["contact_transfer_settings", "contact_id"];
  return db
    .prepare(
      `SELECT s.target_id, s.updated_by, s.updated_at
       FROM ${table} s
       JOIN transfer_targets t ON t.id = s.target_id
       WHERE s.${column} = ? AND t.deleted_at IS NULL
       ORDER BY t.sort_order, t.id`,
    )
    .bind(owner.id);
}

export function createD1DataSource(db: D1Database): DataSource {
  return {
    async getHeader(userEmail) {
      // ログインユーザーに対応する有効な取次先と、その宛先の未対処件数（DB設計 6.2）。
      // COLLATE NOCASE は英字（ASCII）だけの大文字小文字を区別しない。メールアドレスは英字なのでこれで足りる
      const me = await db
        .prepare(
          `SELECT t.id, t.display_name,
             (SELECT COUNT(*) FROM call_memos m
              WHERE m.addressee_id = t.id AND m.deleted_at IS NULL AND m.handled_at IS NULL) AS unhandled
           FROM transfer_targets t
           WHERE t.email = ? COLLATE NOCASE AND t.deleted_at IS NULL`,
        )
        .bind(userEmail)
        .first<{ id: number; display_name: string; unhandled: number }>();
      if (me === null) return { userEmail, myTarget: null, myUnhandledCount: null };
      return {
        userEmail,
        myTarget: { id: me.id, display_name: me.display_name },
        myUnhandledCount: me.unhandled,
      };
    },

    searchParties: notImplemented,

    async getCompanyDetail(id) {
      // batch は1トランザクションなので、会社・担当者・取次設定が同じ時点の値になる
      const [company, transfer, settingUpdates, contacts, memberTransfers] = await db.batch<unknown>([
        db.prepare("SELECT * FROM companies WHERE id = ? AND deleted_at IS NULL").bind(id),
        transferRowsStatement(db, id, null),
        settingUpdatesStatement(db, { kind: "company", id }),
        db
          .prepare("SELECT * FROM contacts WHERE company_id = ? AND deleted_at IS NULL ORDER BY kana_norm, id")
          .bind(id),
        contactTransferRowsStatement(db, "ct.company_id = ?", id),
      ]);
      const row = company?.results[0] as Company | undefined;
      if (row === undefined) return null;

      const transfers = groupByContact((memberTransfers?.results ?? []) as ContactTransferRow[]);
      const detail: CompanyDetail = {
        company: row,
        transfer: (transfer?.results ?? []) as TransferRow[],
        settingUpdates: (settingUpdates?.results ?? []) as SettingUpdate[],
        contacts: ((contacts?.results ?? []) as Contact[]).map((contact) => ({
          contact,
          transfer: transfers.get(contact.id) ?? [],
        })),
      };
      return detail;
    },

    async listCompanyOptions() {
      const { results } = await db
        .prepare("SELECT id, name, name_kana FROM companies WHERE deleted_at IS NULL ORDER BY kana_norm, id")
        .all<{ id: number; name: string | null; name_kana: string }>();
      return results.map((c) => ({ id: c.id, label: c.name ? `${c.name}（${c.name_kana}）` : c.name_kana }));
    },
    async findCompanyDuplicates(input, excludeId) {
      // 判定と文言はモック版と同じ（仕様書 6.4 は「案」。決まったら直す）。excludeId は編集中の会社
      const nameNorm = normOrNull(input.name);
      const kanaNorm = normalizeText(input.name_kana);
      const { results } = await db
        .prepare(
          `SELECT id, name, name_kana, name_norm, kana_norm, phone FROM companies
           WHERE deleted_at IS NULL AND (? IS NULL OR id <> ?)
             AND (name_norm = ? OR kana_norm = ? OR phone = ?)
           ORDER BY id`,
        )
        .bind(excludeId, excludeId, nameNorm, kanaNorm, input.phone)
        .all<Pick<Company, "id" | "name" | "name_kana" | "name_norm" | "kana_norm" | "phone">>();
      const warnings: string[] = [];
      for (const c of results) {
        // 会社名とよみがなの両方が一致したら「同じ会社名」だけを出す
        if (nameNorm !== null && c.name_norm === nameNorm) {
          warnings.push(`同じ会社名の会社「${displayName(c)}」が登録されています`);
        } else if (c.kana_norm === kanaNorm) {
          warnings.push(`同じよみがなの会社「${displayName(c)}」が登録されています`);
        }
        if (input.phone !== null && c.phone === input.phone) {
          warnings.push(`同じ電話番号の会社「${displayName(c)}」が登録されています`);
        }
      }
      return warnings;
    },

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

      const existing = await findByRequestToken(db, "companies", requestToken);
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

    async getContactDetail(id) {
      // batch は1トランザクションなので、担当者・所属会社・取次設定が同じ時点の値になる
      const [contact, company, transfer, settingUpdates] = await db.batch<unknown>([
        db.prepare("SELECT * FROM contacts WHERE id = ? AND deleted_at IS NULL").bind(id),
        db
          .prepare(
            `SELECT co.* FROM companies co JOIN contacts ct ON ct.company_id = co.id
             WHERE ct.id = ? AND co.deleted_at IS NULL`,
          )
          .bind(id),
        contactTransferRowsStatement(db, "ct.id = ?", id),
        settingUpdatesStatement(db, { kind: "contact", id }),
      ]);
      const contactRow = contact?.results[0] as Contact | undefined;
      const companyRow = company?.results[0] as Company | undefined;
      if (contactRow === undefined || companyRow === undefined) return null;
      return {
        contact: contactRow,
        company: companyRow,
        transfer: groupByContact((transfer?.results ?? []) as ContactTransferRow[]).get(id) ?? [],
        settingUpdates: (settingUpdates?.results ?? []) as SettingUpdate[],
      };
    },

    async findContactDuplicates(input, excludeId) {
      // 判定と文言はモック版と同じ（DB設計 4.2。仕様書 6.4 は「案」）。excludeId は編集中の担当者
      // - 登録不可: 同じ会社の有効な担当者で（氏名 または よみがな）かつ電話番号が一致
      // - 警告: 他の有効な担当者（別会社を含む）と電話番号が一致
      const nameNorm = normOrNull(input.name);
      const kanaNorm = normalizeText(input.name_kana);
      const { results } = await db
        .prepare(
          `SELECT ct.company_id, ct.name, ct.name_kana, ct.name_norm, ct.kana_norm,
                  co.name AS company_name, co.name_kana AS company_name_kana
           FROM contacts ct
           LEFT JOIN companies co ON co.id = ct.company_id
           WHERE ct.deleted_at IS NULL AND (? IS NULL OR ct.id <> ?) AND ct.phone = ?
           ORDER BY ct.id`,
        )
        .bind(excludeId, excludeId, input.phone)
        .all<{
          company_id: number;
          name: string | null;
          name_kana: string;
          name_norm: string | null;
          kana_norm: string;
          company_name: string | null;
          company_name_kana: string | null;
        }>();
      const blocked = results.some(
        (c) =>
          c.company_id === input.company_id &&
          ((nameNorm !== null && c.name_norm === nameNorm) || c.kana_norm === kanaNorm),
      );
      const warnings = results.map((c) => {
        const company =
          c.company_name_kana === null
            ? ""
            : `（${displayName({ name: c.company_name, name_kana: c.company_name_kana })}）`;
        return `同じ電話番号の担当者「${displayName(c)}${company}」が登録されています`;
      });
      return { blocked: blocked ? "同じ会社に同じ氏名・電話番号の担当者が登録済みです" : null, warnings };
    },
    async createContact(input: ContactInput, requestToken, linkMemoId, user) {
      if (linkMemoId !== null) return notImplemented();
      const now = nowUtc();
      // 所属会社が有効なときだけ入れる（DB設計 4.2）。確認と保存を1文にして、間に会社が削除されても入らないようにする。
      // 同じトークンの2回目は UNIQUE 制約で入らないので、既存の1件を返す（DB設計 4.7）
      const inserted = await db
        .prepare(
          `INSERT INTO contacts
             (company_id, name, name_kana, phone, memo, name_norm, kana_norm, request_token,
              created_by, created_at, updated_by, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM companies WHERE id = ? AND deleted_at IS NULL)
           ON CONFLICT (request_token) DO NOTHING
           RETURNING id`,
        )
        .bind(
          input.company_id,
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
          input.company_id,
        )
        .first<number>("id");
      if (inserted !== null) return { ok: true, id: inserted };

      const existing = await findByRequestToken(db, "contacts", requestToken);
      if (existing !== null) return { ok: true, id: existing };
      // トークンの行が無いなら、入らなかったのは所属会社が有効でないため
      if (!(await isAlive(db, "companies", input.company_id))) return { ok: false, reason: "notfound" };
      throw new Error("担当者を登録できませんでした");
    },

    async updateContact(id, version, input, user) {
      // 所属会社の変更は company_id を変えるだけ。取次設定は contact_id に付いているので残る（DB設計 4.2）
      const result = await db
        .prepare(
          `UPDATE contacts
           SET company_id = ?, name = ?, name_kana = ?, phone = ?, memo = ?, name_norm = ?, kana_norm = ?,
               updated_by = ?, updated_at = ?, version = version + 1
           WHERE id = ? AND version = ? AND deleted_at IS NULL
             AND EXISTS (SELECT 1 FROM companies WHERE id = ? AND deleted_at IS NULL)`,
        )
        .bind(
          input.company_id,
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
          input.company_id,
        )
        .run();
      if (result.meta.changes > 0) return { ok: true, id };
      // 所属会社が有効でなければ、担当者の版に関係なく notfound（モック版と同じ）
      if (!(await isAlive(db, "companies", input.company_id))) return { ok: false, reason: "notfound" };
      return missedWrite(db, "contacts", id);
    },

    async deleteContact(id, version, user) {
      const now = nowUtc();
      const result = await db
        .prepare(
          `UPDATE contacts
           SET deleted_at = ?, updated_at = ?, updated_by = ?, version = version + 1
           WHERE id = ? AND version = ? AND deleted_at IS NULL`,
        )
        .bind(now, now, user, id, version)
        .run();
      if (result.meta.changes === 0) return missedWrite(db, "contacts", id);
      return { ok: true, id };
    },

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
