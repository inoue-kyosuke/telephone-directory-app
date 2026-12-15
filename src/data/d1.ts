// D1 版の DataSource: DB設計（docs/db-design-step1.md）の SQL で D1 を読み書きする

import { displayName } from "../domain/format.ts";
import type { CompanyInput, ContactInput, MemoInput, SettingChange } from "../domain/forms.ts";
import { normalizeText, SEARCH_PAGE_SIZE, type SearchTerm } from "../domain/search.ts";
import type {
  Addressee,
  CallerCandidate,
  CallerPrefill,
  CallMemo,
  Company,
  CompanyDetail,
  CompanyOption,
  Contact,
  ContactDetail,
  ContactDuplicates,
  HandledResult,
  LinkedParty,
  MemoDetail,
  MemoFilter,
  MemoListItem,
  MemoListPage,
  SearchCompany,
  SearchResultPage,
  SettingUpdate,
  TargetSummary,
  TransferRow,
  TransferTarget,
  WriteResult,
} from "../domain/types.ts";
import type { DataSource } from "./source.ts";

/** LIKE の % _ \ を文字として扱うためのエスケープ（ESCAPE '\' と組で使う） */
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * 検索の照合（仕様書 5.5、DB設計 4.1）。?1 = 数字の検索語、?2 = 正規化した検索語の LIKE パターン（使わない方は NULL）。
 * 電話番号は数字の部分一致、名前・よみがなは正規化カラムの部分一致
 */
const matchSql = (alias: string) =>
  `((?1 IS NOT NULL AND ${alias}.phone LIKE '%' || ?1 || '%')
    OR (?2 IS NOT NULL AND (${alias}.name_norm LIKE ?2 ESCAPE '\\' OR ${alias}.kana_norm LIKE ?2 ESCAPE '\\')))`;

/** 会社の検索。会社そのものがヒットしたか、有効な担当者がヒットした有効な会社を、並び順（仕様書 5.5）で返す */
const SEARCH_COMPANIES_SQL = `
  SELECT
    c.id,
    COALESCE(${matchSql("c")}, 0) AS company_hit,
    COALESCE(c.phone = ?1, 0)
      OR EXISTS (SELECT 1 FROM contacts x WHERE x.company_id = c.id AND x.deleted_at IS NULL AND x.phone = ?1)
      AS phone_matched
  FROM companies c
  WHERE c.deleted_at IS NULL
    AND (${matchSql("c")}
      OR EXISTS (SELECT 1 FROM contacts ct WHERE ct.company_id = c.id AND ct.deleted_at IS NULL AND ${matchSql("ct")}))
  ORDER BY phone_matched DESC, c.kana_norm, c.id`;

/** 表示する会社（?3 = 会社 ID の JSON 配列）の有効な担当者と、それぞれがヒットしたか */
const SEARCH_CONTACTS_SQL = `
  SELECT ct.*, COALESCE(${matchSql("ct")}, 0) AS contact_hit
  FROM contacts ct
  WHERE ct.deleted_at IS NULL AND ct.company_id IN (SELECT value FROM json_each(?3))
  ORDER BY ct.kana_norm, ct.id`;

async function searchParties(db: D1Database, term: SearchTerm, page: number): Promise<SearchResultPage> {
  const digits = term.kind === "digits" ? term.digits : null;
  const pattern = term.kind === "text" ? `%${escapeLike(term.text)}%` : null;

  const { results: hits } = await db
    .prepare(SEARCH_COMPANIES_SQL)
    .bind(digits, pattern)
    .all<{ id: number; company_hit: number; phone_matched: number }>();

  const totalPages = Math.max(1, Math.ceil(hits.length / SEARCH_PAGE_SIZE));
  const current = Math.min(Math.max(1, page), totalPages);
  const pageHits = hits.slice((current - 1) * SEARCH_PAGE_SIZE, current * SEARCH_PAGE_SIZE);
  const result = { totalCompanies: hits.length, page: current, totalPages };
  if (pageHits.length === 0) return { companies: [], ...result };

  const ids = JSON.stringify(pageHits.map((h) => h.id));
  const [companies, contacts] = await db.batch([
    db.prepare("SELECT * FROM companies WHERE id IN (SELECT value FROM json_each(?1))").bind(ids),
    db.prepare(SEARCH_CONTACTS_SQL).bind(digits, pattern, ids),
  ]);
  const companyById = new Map(((companies?.results ?? []) as Company[]).map((c) => [c.id, c]));
  const membersOf = new Map<number, { contact: Contact; hit: boolean }[]>();
  for (const { contact_hit, ...contact } of (contacts?.results ?? []) as (Contact & { contact_hit: number })[]) {
    const list = membersOf.get(contact.company_id) ?? [];
    list.push({ contact, hit: contact_hit === 1 });
    membersOf.set(contact.company_id, list);
  }

  // 会社がヒットしたら担当者を全員、担当者だけがヒットしたらその担当者だけを出す（仕様書 5.5）
  const shown = pageHits.map((h) => {
    const members = membersOf.get(h.id) ?? [];
    const contacts = h.company_hit === 1 ? members : members.filter((m) => m.hit);
    return { hit: h, members, contacts: contacts.map((m) => m.contact) };
  });

  // 取次設定は、会社単位と表示する担当者の分を1回で読む
  const owners = shown.flatMap(({ hit, contacts }) => [
    { companyId: hit.id, contactId: null },
    ...contacts.map((ct) => ({ companyId: hit.id, contactId: ct.id })),
  ]);
  const transfer = await readTransferRows(db, owners);
  let next = 0;
  const take = () => transfer[next++] ?? [];

  return {
    companies: shown.map(({ hit, members, contacts }): SearchCompany => {
      const company = companyById.get(hit.id);
      if (!company) throw new Error(`会社 ${hit.id} を読めませんでした`);
      return {
        company,
        phoneMatched: hit.phone_matched === 1,
        companyTransfer: take(),
        contacts: contacts.map((contact) => ({ contact, transfer: take() })),
        showingAllContacts: contacts.length === members.length,
      };
    }),
    ...result,
  };
}

/** 取次設定を読む対象。会社だけを特定したときは contactId を null にする */
export type TransferOwner = { companyId: number; contactId: number | null };

/**
 * 取次先ごとの会社設定・担当者設定と「優先」（DB設計 6.1）を、複数の対象についてまとめて読む。
 * 対象は JSON の配列で1つの引数として渡し（D1 の引数の個数の上限を避ける）、owners と同じ順で返す。
 */
export async function readTransferRows(db: D1Database, owners: TransferOwner[]): Promise<TransferRow[][]> {
  if (owners.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT
         o.key                                AS owner_index,
         t.id                                 AS target_id,
         t.display_name,
         COALESCE(cs.status, 'unset')         AS company_status,
         COALESCE(ps.status, 'unset')         AS contact_status,
         CASE
           WHEN ps.status IS NOT NULL THEN 'contact'
           WHEN cs.status IS NOT NULL THEN 'company'
           ELSE NULL
         END                                  AS preferred_side
       FROM json_each(?1) o
       CROSS JOIN transfer_targets t
       LEFT JOIN company_transfer_settings cs
         ON cs.target_id = t.id AND cs.company_id = json_extract(o.value, '$[0]')
       LEFT JOIN contact_transfer_settings ps
         ON ps.target_id = t.id AND ps.contact_id = json_extract(o.value, '$[1]')
       WHERE t.deleted_at IS NULL
       ORDER BY o.key, t.sort_order, t.id`,
    )
    .bind(JSON.stringify(owners.map((o) => [o.companyId, o.contactId])))
    .all<TransferRow & { owner_index: number }>();

  const grouped: TransferRow[][] = owners.map(() => []);
  for (const { owner_index, ...row } of results) grouped[owner_index]?.push(row);
  return grouped;
}

/** 取次設定の行の作成・最終更新（有効な取次先の行だけ。行があるのは つなぐ・つながない のときだけ） */
const settingUpdatesSql = (table: "company_transfer_settings" | "contact_transfer_settings", column: string) => `
  SELECT s.target_id, s.created_by, s.created_at, s.updated_by, s.updated_at
  FROM ${table} s
  JOIN transfer_targets t ON t.id = s.target_id AND t.deleted_at IS NULL
  WHERE s.${column} = ?1
  ORDER BY t.sort_order, t.id`;

async function getCompanyDetail(db: D1Database, id: number): Promise<CompanyDetail | null> {
  const [company, updates, contacts] = await db.batch([
    db.prepare("SELECT * FROM companies WHERE id = ?1 AND deleted_at IS NULL").bind(id),
    db.prepare(settingUpdatesSql("company_transfer_settings", "company_id")).bind(id),
    db.prepare("SELECT * FROM contacts WHERE company_id = ?1 AND deleted_at IS NULL ORDER BY kana_norm, id").bind(id),
  ]);
  const row = company?.results[0] as Company | undefined;
  if (!row) return null;
  const members = (contacts?.results ?? []) as Contact[];

  const [transfer = [], ...memberTransfer] = await readTransferRows(db, [
    { companyId: id, contactId: null },
    ...members.map((ct) => ({ companyId: id, contactId: ct.id })),
  ]);
  return {
    company: row,
    transfer,
    settingUpdates: (updates?.results ?? []) as SettingUpdate[],
    contacts: members.map((contact, i) => ({ contact, transfer: memberTransfer[i] ?? [] })),
  };
}

async function getContactDetail(db: D1Database, id: number): Promise<ContactDetail | null> {
  const [contact, company, updates] = await db.batch([
    db.prepare("SELECT * FROM contacts WHERE id = ?1 AND deleted_at IS NULL").bind(id),
    db
      .prepare(
        "SELECT * FROM companies WHERE id = (SELECT company_id FROM contacts WHERE id = ?1) AND deleted_at IS NULL",
      )
      .bind(id),
    db.prepare(settingUpdatesSql("contact_transfer_settings", "contact_id")).bind(id),
  ]);
  const contactRow = contact?.results[0] as Contact | undefined;
  const companyRow = company?.results[0] as Company | undefined;
  if (!contactRow || !companyRow) return null;

  const [transfer = []] = await readTransferRows(db, [{ companyId: companyRow.id, contactId: id }]);
  return {
    contact: contactRow,
    company: companyRow,
    transfer,
    settingUpdates: (updates?.results ?? []) as SettingUpdate[],
  };
}

/** 保存する日時（UTC の ISO 8601、秒まで。DB設計 3.1） */
function nowIso(): string {
  return new Date().toISOString().replace(/\.\d+Z$/, "Z");
}

/** 名前の正規化カラム。名前が空（NULL）なら NULL（DB設計 4.1・4.2） */
const normOrNull = (s: string | null) => (s === null ? null : normalizeText(s));

/**
 * 取次メモから登録に来たとき、そのメモ1件を登録した相手に紐付ける（仕様書 5.6.1、DB設計 4.5）。
 * 直前の INSERT で行が増えたとき（changes() = 1）だけ書く。二重送信の2回目ではメモを書き換えない。
 * 紐付けは担当者か会社のどちらか1つなので、もう片方は NULL にする
 */
function linkMemo(
  db: D1Database,
  table: "companies" | "contacts",
  memoId: number,
  requestToken: string,
  user: string,
  now: string,
): D1PreparedStatement {
  const [column, other] =
    table === "companies" ? ["linked_company_id", "linked_contact_id"] : ["linked_contact_id", "linked_company_id"];
  return db
    .prepare(
      `UPDATE call_memos
       SET ${column} = (SELECT id FROM ${table} WHERE request_token = ?2), ${other} = NULL,
           updated_by = ?3, updated_at = ?4, version = version + 1
       WHERE id = ?1 AND deleted_at IS NULL AND changes() = 1`,
    )
    .bind(memoId, requestToken, user, now);
}

async function createCompany(
  db: D1Database,
  input: CompanyInput,
  requestToken: string,
  linkMemoId: number | null,
  user: string,
): Promise<WriteResult> {
  const now = nowIso();
  // 同じ request_token の2回目は行を増やさず、1回目の会社を返す（DB設計 4.7）
  const insert = db
    .prepare(
      `INSERT INTO companies
         (name, name_kana, phone, memo, name_norm, kana_norm, request_token,
          created_by, created_at, updated_by, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?8, ?9)
       ON CONFLICT (request_token) DO NOTHING`,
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
    );
  const link = linkMemoId === null ? [] : [linkMemo(db, "companies", linkMemoId, requestToken, user, now)];
  const select = db.prepare("SELECT id FROM companies WHERE request_token = ?1").bind(requestToken);
  const results = await db.batch([insert, ...link, select]);
  const row = results.at(-1)?.results[0] as { id: number } | undefined;
  if (!row) throw new Error("登録した会社を読めませんでした");
  return { ok: true, id: row.id };
}

/** 担当者の所属会社の選択肢: 有効な会社をよみがな順に。会社名があれば「会社名（よみがな）」 */
async function listCompanyOptions(db: D1Database): Promise<CompanyOption[]> {
  const { results } = await db
    .prepare(
      `SELECT id, CASE WHEN name IS NULL THEN name_kana ELSE name || '（' || name_kana || '）' END AS label
       FROM companies WHERE deleted_at IS NULL ORDER BY kana_norm, id`,
    )
    .all<CompanyOption>();
  return results;
}

async function createContact(
  db: D1Database,
  input: ContactInput,
  requestToken: string,
  linkMemoId: number | null,
  user: string,
): Promise<WriteResult> {
  const now = nowIso();
  // 所属会社が有効なときだけ行を増やす（DB設計 4.2・7）。同じ request_token の2回目は増やさない（4.7）
  const insert = db
    .prepare(
      `INSERT INTO contacts
         (company_id, name, name_kana, phone, memo, name_norm, kana_norm, request_token,
          created_by, created_at, updated_by, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?9, ?10
       WHERE EXISTS (SELECT 1 FROM companies WHERE id = ?1 AND deleted_at IS NULL)
       ON CONFLICT (request_token) DO NOTHING`,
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
    );
  const link = linkMemoId === null ? [] : [linkMemo(db, "contacts", linkMemoId, requestToken, user, now)];
  const select = db.prepare("SELECT id FROM contacts WHERE request_token = ?1").bind(requestToken);
  const results = await db.batch([insert, ...link, select]);
  const row = results.at(-1)?.results[0] as { id: number } | undefined;
  // 行が無いのは、所属会社が無い・削除済みで登録しなかったとき
  return row ? { ok: true, id: row.id } : { ok: false, reason: "notfound" };
}

/**
 * 会社の重複の警告（仕様書 5.2.1、DB設計 4.1）。有効な会社（編集中の会社を除く）と比べ、
 * 正規化した会社名（空でないとき）かよみがなが同じなら1つ、電話番号（空でないとき）が同じならもう1つ警告する
 */
async function findCompanyDuplicates(db: D1Database, input: CompanyInput, excludeId: number | null): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT name, name_kana,
         COALESCE(name_norm = ?1, 0) AS name_hit,
         kana_norm = ?2              AS kana_hit,
         COALESCE(phone = ?3, 0)     AS phone_hit
       FROM companies
       WHERE deleted_at IS NULL AND (?4 IS NULL OR id <> ?4)
         AND (name_norm = ?1 OR kana_norm = ?2 OR phone = ?3)
       ORDER BY id`,
    )
    .bind(normOrNull(input.name), normalizeText(input.name_kana), input.phone, excludeId)
    .all<{ name: string | null; name_kana: string; name_hit: number; kana_hit: number; phone_hit: number }>();

  const warnings: string[] = [];
  for (const c of results) {
    if (c.name_hit === 1) warnings.push(`同じ会社名の会社「${displayName(c)}」が登録されています`);
    else if (c.kana_hit === 1) warnings.push(`同じよみがなの会社「${displayName(c)}」が登録されています`);
    if (c.phone_hit === 1) warnings.push(`同じ電話番号の会社「${displayName(c)}」が登録されています`);
  }
  return warnings;
}

/**
 * 担当者の重複（仕様書 5.2.2、DB設計 4.2）。有効な担当者（編集中の担当者を除く）のうち、
 * 同じ会社で（正規化した氏名かよみがなが同じ）かつ電話番号が同じなら登録不可、電話番号が同じ担当者がいれば警告
 */
async function findContactDuplicates(
  db: D1Database,
  input: ContactInput,
  excludeId: number | null,
): Promise<ContactDuplicates> {
  const { results } = await db
    .prepare(
      `SELECT ct.name, ct.name_kana, co.name AS company_name, co.name_kana AS company_kana,
         ct.company_id = ?1 AND (COALESCE(ct.name_norm = ?2, 0) OR ct.kana_norm = ?3) AS blocks
       FROM contacts ct
       LEFT JOIN companies co ON co.id = ct.company_id
       WHERE ct.deleted_at IS NULL AND (?5 IS NULL OR ct.id <> ?5) AND ct.phone = ?4
       ORDER BY ct.id`,
    )
    .bind(input.company_id, normOrNull(input.name), normalizeText(input.name_kana), input.phone, excludeId)
    .all<{
      name: string | null;
      name_kana: string;
      company_name: string | null;
      company_kana: string | null;
      blocks: number;
    }>();

  const warnings = results.map((c) => {
    const company =
      c.company_kana === null ? "" : `（${displayName({ name: c.company_name, name_kana: c.company_kana })}）`;
    return `同じ電話番号の担当者「${displayName(c)}${company}」が登録されています`;
  });
  const blocked = results.some((c) => c.blocks === 1) ? "同じ会社に同じ氏名・電話番号の担当者が登録済みです" : null;
  return { blocked, warnings };
}

/**
 * 版を確かめて更新する文と、対象（と参照先）がまだ有効かを読む文を1回の batch で実行し、結果を返す（DB設計 3.1・7）。
 * 更新件数が0のとき、有効でなければ「対象なし」、有効なら版が違うので「競合」
 */
async function updateWithVersion(
  db: D1Database,
  id: number,
  update: D1PreparedStatement,
  activeCheck: D1PreparedStatement,
): Promise<WriteResult> {
  const [updated, active] = await db.batch([update, activeCheck]);
  if ((updated?.meta.changes ?? 0) > 0) return { ok: true, id };
  return { ok: false, reason: (active?.results.length ?? 0) > 0 ? "conflict" : "notfound" };
}

function updateContact(
  db: D1Database,
  id: number,
  version: number,
  input: ContactInput,
  user: string,
): Promise<WriteResult> {
  // 所属会社（変更先を含む）が有効なときだけ更新する（DB設計 4.2・7）
  const activeCompany = (param: string) =>
    `EXISTS (SELECT 1 FROM companies WHERE id = ${param} AND deleted_at IS NULL)`;
  const update = db
    .prepare(
      `UPDATE contacts
       SET company_id = ?3, name = ?4, name_kana = ?5, phone = ?6, memo = ?7, name_norm = ?8, kana_norm = ?9,
           updated_by = ?10, updated_at = ?11, version = version + 1
       WHERE id = ?1 AND version = ?2 AND deleted_at IS NULL AND ${activeCompany("?3")}`,
    )
    .bind(
      id,
      version,
      input.company_id,
      input.name,
      input.name_kana,
      input.phone,
      input.memo,
      normOrNull(input.name),
      normalizeText(input.name_kana),
      user,
      nowIso(),
    );
  const activeCheck = db
    .prepare(`SELECT 1 AS ok FROM contacts WHERE id = ?1 AND deleted_at IS NULL AND ${activeCompany("?2")}`)
    .bind(id, input.company_id);
  return updateWithVersion(db, id, update, activeCheck);
}

function updateCompany(
  db: D1Database,
  id: number,
  version: number,
  input: CompanyInput,
  user: string,
): Promise<WriteResult> {
  const update = db
    .prepare(
      `UPDATE companies
       SET name = ?3, name_kana = ?4, phone = ?5, memo = ?6, name_norm = ?7, kana_norm = ?8,
           updated_by = ?9, updated_at = ?10, version = version + 1
       WHERE id = ?1 AND version = ?2 AND deleted_at IS NULL`,
    )
    .bind(
      id,
      version,
      input.name,
      input.name_kana,
      input.phone,
      input.memo,
      normOrNull(input.name),
      normalizeText(input.name_kana),
      user,
      nowIso(),
    );
  const activeCheck = db.prepare("SELECT 1 AS ok FROM companies WHERE id = ?1 AND deleted_at IS NULL").bind(id);
  return updateWithVersion(db, id, update, activeCheck);
}

/** 論理削除の SET 句（DB設計 3.2）。?N = 削除日時、?M = 削除した人。更新日時は削除日時と同じにし、版を上げる */
const softDeleteSet = (now: string, user: string) =>
  `deleted_at = ${now}, updated_at = ${now}, updated_by = ${user}, version = version + 1`;

/** 1行の論理削除（仕様書 5.3、DB設計 3.2）。版を確かめて削除し、更新0件なら有効かどうかで「競合」か「対象なし」を返す */
function softDelete(
  db: D1Database,
  table: "contacts" | "call_memos" | "transfer_targets",
  id: number,
  version: number,
  user: string,
): Promise<WriteResult> {
  const update = db
    .prepare(`UPDATE ${table} SET ${softDeleteSet("?3", "?4")} WHERE id = ?1 AND version = ?2 AND deleted_at IS NULL`)
    .bind(id, version, nowIso(), user);
  const activeCheck = db.prepare(`SELECT 1 AS ok FROM ${table} WHERE id = ?1 AND deleted_at IS NULL`).bind(id);
  return updateWithVersion(db, id, update, activeCheck);
}

/**
 * 会社の削除（仕様書 5.3、DB設計 6.3）。会社を版を確かめて論理削除し、会社を削除できたときだけ（changes() = 1）
 * 所属する有効な担当者を同じ削除日時で連動削除する。1回の batch（1トランザクション）で行い、取次設定の行は消さない
 */
async function deleteCompany(db: D1Database, id: number, version: number, user: string): Promise<WriteResult> {
  const now = nowIso();
  const [deleted, , active] = await db.batch([
    db
      .prepare(
        `UPDATE companies SET ${softDeleteSet("?3", "?4")} WHERE id = ?1 AND version = ?2 AND deleted_at IS NULL`,
      )
      .bind(id, version, now, user),
    db
      .prepare(
        `UPDATE contacts SET ${softDeleteSet("?2", "?3")}
         WHERE company_id = ?1 AND deleted_at IS NULL AND changes() = 1`,
      )
      .bind(id, now, user),
    db.prepare("SELECT 1 AS ok FROM companies WHERE id = ?1 AND deleted_at IS NULL").bind(id),
  ]);
  if ((deleted?.meta.changes ?? 0) > 0) return { ok: true, id };
  return { ok: false, reason: (active?.results.length ?? 0) > 0 ? "conflict" : "notfound" };
}

/**
 * 会社設定を変えたとき「優先」の対象が変わる担当者の人数（仕様書 5.4.2）。
 * 会社の有効な担当者のうち、その取次先の担当者設定が未設定（行が無い）の人数
 */
async function countPreferenceImpact(db: D1Database, companyId: number, targetId: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM contacts ct
       WHERE ct.company_id = ?1 AND ct.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM contact_transfer_settings s WHERE s.contact_id = ct.id AND s.target_id = ?2)`,
    )
    .bind(companyId, targetId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** 取次設定の対象ごとのテーブル・カラムと、対象が有効か（担当者は所属会社も有効か）の条件。?1 = 対象の ID */
const SETTING_OWNERS = {
  company: {
    table: "company_transfer_settings",
    column: "company_id",
    active: "EXISTS (SELECT 1 FROM companies WHERE id = ?1 AND deleted_at IS NULL)",
  },
  contact: {
    table: "contact_transfer_settings",
    column: "contact_id",
    active: `EXISTS (SELECT 1 FROM contacts ct JOIN companies co ON co.id = ct.company_id
                     WHERE ct.id = ?1 AND ct.deleted_at IS NULL AND co.deleted_at IS NULL)`,
  },
} as const;

/**
 * 直前の文の変更件数が1でなければエラーにして、batch 全体を取り消す文（D1 の batch は1つでも失敗すると全体を戻す）。
 * changes() は実行時にしか決まらないので、json() に不正な値を渡したときだけ「malformed JSON」のエラーになる
 */
const ABORT_UNLESS_CHANGED = "SELECT json(CASE WHEN changes() = 1 THEN '0' ELSE 'abort' END)";
const isAbort = (e: unknown) => e instanceof Error && /malformed JSON/i.test(e.message);

/**
 * 取次設定の変更（DB設計 4.4）。取次先ごとに、変更前 → 変更後に合わせて行を作る・書き換える・物理削除する。
 * どの文も、変更前の値・対象と取次先が有効であることを条件にし、1件でも変わらなければ全体を取り消す。
 * そのとき、対象か取次先が有効でなければ「対象なし」、有効なら変更前の値が違うので「競合」
 */
async function changeTransferSettings(
  db: D1Database,
  owner: { kind: "company" | "contact"; id: number },
  changes: SettingChange[],
  user: string,
): Promise<WriteResult> {
  const { table, column, active } = SETTING_OWNERS[owner.kind];
  // ?1 = 対象の ID、?2 = 取次先の ID
  const guard = `${active} AND EXISTS (SELECT 1 FROM transfer_targets WHERE id = ?2 AND deleted_at IS NULL)`;
  const now = nowIso();
  const writes = changes
    .filter((c) => c.before !== c.after)
    .map(({ target_id, before, after }) => {
      if (before === "unset") {
        // 未設定 → つなぐ / つながない。もう行があれば（他の人が先に設定した）挿入されない
        return db
          .prepare(
            `INSERT INTO ${table} (${column}, target_id, status, created_by, created_at, updated_by, updated_at)
             SELECT ?1, ?2, ?3, ?4, ?5, ?4, ?5 WHERE ${guard}
             ON CONFLICT DO NOTHING`,
          )
          .bind(owner.id, target_id, after, user, now);
      }
      if (after === "unset") {
        // つなぐ / つながない → 未設定は行を物理削除する
        return db
          .prepare(`DELETE FROM ${table} WHERE ${column} = ?1 AND target_id = ?2 AND status = ?3 AND ${guard}`)
          .bind(owner.id, target_id, before);
      }
      return db
        .prepare(
          `UPDATE ${table} SET status = ?4, updated_by = ?5, updated_at = ?6
           WHERE ${column} = ?1 AND target_id = ?2 AND status = ?3 AND ${guard}`,
        )
        .bind(owner.id, target_id, before, after, user, now);
    });
  if (writes.length === 0) return { ok: true, id: owner.id };

  try {
    await db.batch(writes.flatMap((w) => [w, db.prepare(ABORT_UNLESS_CHANGED)]));
    return { ok: true, id: owner.id };
  } catch (e) {
    if (!isAbort(e)) throw e;
  }
  const targetIds = JSON.stringify(changes.map((c) => c.target_id));
  const valid = await db
    .prepare(
      `SELECT ${active}
         AND (SELECT COUNT(*) FROM transfer_targets
              WHERE id IN (SELECT value FROM json_each(?2)) AND deleted_at IS NULL)
           = (SELECT COUNT(DISTINCT value) FROM json_each(?2)) AS ok`,
    )
    .bind(owner.id, targetIds)
    .first<{ ok: number }>();
  return { ok: false, reason: valid?.ok === 1 ? "conflict" : "notfound" };
}

// ---------------------------------------------------------------- 取次メモ

/** 宛先の選択肢（仕様書 5.6.2）。有効な取次先を表示順に、includeDeleted なら削除済みをその後ろに */
async function listAddressees(db: D1Database, includeDeleted: boolean): Promise<Addressee[]> {
  const { results } = await db
    .prepare(
      `SELECT id, display_name, deleted_at IS NOT NULL AS deleted
       FROM transfer_targets
       WHERE ?1 = 1 OR deleted_at IS NULL
       ORDER BY deleted_at IS NOT NULL, sort_order, id`,
    )
    .bind(includeDeleted ? 1 : 0)
    .all<{ id: number; display_name: string; deleted: number }>();
  return results.map((r) => ({ id: r.id, display_name: r.display_name, deleted: r.deleted === 1 }));
}

/** 取次メモの宛先（削除済みの取次先も表示のために読む。DB設計 4.5）。?1 = 取次メモの ID */
const MEMO_ADDRESSEE_SQL = `
  SELECT t.id, t.display_name, t.deleted_at IS NOT NULL AS deleted
  FROM call_memos m JOIN transfer_targets t ON t.id = m.addressee_id
  WHERE m.id = ?1`;

/** 紐付け先の担当者（と所属会社）。削除済みでも読む（仕様書 5.6.1）。idExpr = 担当者の ID の式 */
const linkedContactSql = (idExpr: string) => `
  SELECT ct.id, ct.name, ct.name_kana, ct.deleted_at,
         co.name AS company_name, co.name_kana AS company_kana
  FROM contacts ct LEFT JOIN companies co ON co.id = ct.company_id
  WHERE ct.id = ${idExpr}`;

/** 紐付け先の会社。削除済みでも読む。idExpr = 会社の ID の式 */
const linkedCompanySql = (idExpr: string) =>
  `SELECT id, name, name_kana, deleted_at FROM companies WHERE id = ${idExpr}`;

type LinkedContactRow = {
  id: number;
  name: string | null;
  name_kana: string;
  deleted_at: string | null;
  company_name: string | null;
  company_kana: string | null;
};
type LinkedCompanyRow = { id: number; name: string | null; name_kana: string; deleted_at: string | null };

/** 担当者の紐付け先の表示: 「氏名（会社名）」 */
function linkedContact(row: LinkedContactRow): LinkedParty {
  const company =
    row.company_kana === null ? "" : `（${displayName({ name: row.company_name, name_kana: row.company_kana })}）`;
  return { kind: "contact", id: row.id, label: `${displayName(row)}${company}`, deleted: row.deleted_at !== null };
}

function linkedCompany(row: LinkedCompanyRow): LinkedParty {
  return { kind: "company", id: row.id, label: displayName(row), deleted: row.deleted_at !== null };
}

function toAddressee(row: { id: number; display_name: string; deleted: number }): Addressee {
  return { id: row.id, display_name: row.display_name, deleted: row.deleted === 1 };
}

/** 有効な取次メモ1件と、その宛先・紐付け先（削除済みの宛先・紐付け先も、そのまま表示する） */
async function getMemo(db: D1Database, id: number): Promise<MemoDetail | null> {
  const [memo, addressee, contact, company] = await db.batch([
    db.prepare("SELECT * FROM call_memos WHERE id = ?1 AND deleted_at IS NULL").bind(id),
    db.prepare(MEMO_ADDRESSEE_SQL).bind(id),
    db.prepare(linkedContactSql("(SELECT linked_contact_id FROM call_memos WHERE id = ?1)")).bind(id),
    db.prepare(linkedCompanySql("(SELECT linked_company_id FROM call_memos WHERE id = ?1)")).bind(id),
  ]);
  const row = memo?.results[0] as CallMemo | undefined;
  const target = addressee?.results[0] as { id: number; display_name: string; deleted: number } | undefined;
  if (!row || !target) return null;
  const contactRow = contact?.results[0] as LinkedContactRow | undefined;
  const companyRow = company?.results[0] as LinkedCompanyRow | undefined;
  const linked = contactRow ? linkedContact(contactRow) : companyRow ? linkedCompany(companyRow) : null;
  return { memo: row, addressee: toAddressee(target), linked };
}

/** 候補にする有効な担当者（有効な所属会社と一緒に）。条件は cond に書く */
const candidateContactsSql = (cond: string) => `
  SELECT ct.id, ct.name, ct.name_kana, ct.phone, co.name AS company_name, co.name_kana AS company_kana
  FROM contacts ct JOIN companies co ON co.id = ct.company_id AND co.deleted_at IS NULL
  WHERE ct.deleted_at IS NULL AND ${cond}
  ORDER BY ct.id`;

const candidateCompaniesSql = (cond: string) => `
  SELECT id, name, name_kana, phone FROM companies WHERE deleted_at IS NULL AND ${cond} ORDER BY id`;

type CandidateContactRow = {
  id: number;
  name: string | null;
  name_kana: string;
  phone: string;
  company_name: string | null;
  company_kana: string;
};
type CandidateCompanyRow = { id: number; name: string | null; name_kana: string; phone: string | null };

/**
 * 相手の候補（仕様書 6.4 の暫定案）。有効な担当者・会社から、
 * 1. 電話番号の完全一致 → 2. 氏名と会社名の完全一致 → 3. 会社名の完全一致 の順に、重複なく返す。
 * 氏名・会社名は正規化して、名前かよみがなと比べる。入力の無い項目（NULL）は一致しない
 */
async function findCallerCandidates(
  db: D1Database,
  input: { company_name: string | null; name: string | null; phone: string | null },
): Promise<CallerCandidate[]> {
  const nameNorm = input.name === null ? null : normalizeText(input.name);
  const companyNorm = input.company_name === null ? null : normalizeText(input.company_name);
  const [phoneContacts, phoneCompanies, nameContacts, nameCompanies] = await db.batch([
    db.prepare(candidateContactsSql("ct.phone = ?1")).bind(input.phone),
    db.prepare(candidateCompaniesSql("phone = ?1")).bind(input.phone),
    db
      .prepare(
        candidateContactsSql("(ct.name_norm = ?1 OR ct.kana_norm = ?1) AND (co.name_norm = ?2 OR co.kana_norm = ?2)"),
      )
      .bind(nameNorm, companyNorm),
    db.prepare(candidateCompaniesSql("(name_norm = ?1 OR kana_norm = ?1)")).bind(companyNorm),
  ]);

  const contact = (row: CandidateContactRow, reason: string): CallerCandidate => ({
    kind: "contact",
    id: row.id,
    company_label: displayName({ name: row.company_name, name_kana: row.company_kana }),
    name_label: displayName(row),
    phone: row.phone,
    reason,
  });
  const company = (row: CandidateCompanyRow, reason: string): CallerCandidate => ({
    kind: "company",
    id: row.id,
    company_label: displayName(row),
    name_label: null,
    phone: row.phone,
    reason,
  });
  const contacts = (r: D1Result | undefined) => (r?.results ?? []) as CandidateContactRow[];
  const companies = (r: D1Result | undefined) => (r?.results ?? []) as CandidateCompanyRow[];

  const candidates: CallerCandidate[] = [];
  const seen = new Set<string>();
  for (const c of [
    ...contacts(phoneContacts).map((r) => contact(r, "電話番号が一致")),
    ...companies(phoneCompanies).map((r) => company(r, "電話番号が一致")),
    ...contacts(nameContacts).map((r) => contact(r, "会社名と氏名が一致")),
    ...companies(nameCompanies).map((r) => company(r, "会社名が一致")),
  ]) {
    const key = `${c.kind}:${c.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(c);
  }
  return candidates;
}

/** 登録済みの相手を選んだときの自動入力（仕様書 5.6.1）。担当者は所属会社も有効なときだけ */
async function getCallerPrefill(
  db: D1Database,
  kind: "contact" | "company",
  id: number,
): Promise<CallerPrefill | null> {
  if (kind === "contact") {
    const row = await db.prepare(candidateContactsSql("ct.id = ?1")).bind(id).first<CandidateContactRow>();
    if (!row) return null;
    const companyName = displayName({ name: row.company_name, name_kana: row.company_kana });
    return {
      linked: { kind, id, label: `${displayName(row)}（${companyName}）`, deleted: false },
      caller_company_name: companyName,
      caller_name: displayName(row),
      caller_phone: row.phone,
    };
  }
  const row = await db.prepare(candidateCompaniesSql("id = ?1")).bind(id).first<CandidateCompanyRow>();
  if (!row) return null;
  return {
    linked: { kind, id, label: displayName(row), deleted: false },
    caller_company_name: displayName(row),
    caller_name: null,
    caller_phone: row.phone,
  };
}

/** 取次メモ一覧の1ページの件数（仕様書 5.6.2 の本人の方針） */
const MEMO_PAGE_SIZE = 20;

/** 一覧の行: 取次メモと宛先（削除済みの取次先も表示する） */
const memoListSql = (where: string, tail = "") => `
  SELECT m.*, t.display_name AS addressee_name, t.deleted_at IS NOT NULL AS addressee_deleted
  FROM call_memos m JOIN transfer_targets t ON t.id = m.addressee_id
  WHERE ${where}
  ORDER BY m.received_at DESC, m.id DESC ${tail}`;

type MemoListRow = CallMemo & { addressee_name: string; addressee_deleted: number };

function toMemoListItem({ addressee_name, addressee_deleted, ...memo }: MemoListRow): MemoListItem {
  return {
    memo,
    addressee: { id: memo.addressee_id, display_name: addressee_name, deleted: addressee_deleted === 1 },
  };
}

/**
 * 取次メモ一覧（仕様書 5.6.2 の本人の方針）。有効なメモを受電日時の新しい順に20件ずつ。
 * 宛先・対処・用件は SQL で絞り込む。キーワード（相手情報・伝言・メモ）は表記ゆれをそろえて比べるため、
 * SQLite では正規化できないので、キーワードがあるときは残りの条件で読んだ行をアプリで絞り込む
 */
async function listMemos(db: D1Database, filter: MemoFilter, page: number): Promise<MemoListPage> {
  const where = `m.deleted_at IS NULL
    AND (?1 IS NULL OR m.addressee_id = ?1)
    AND (?2 = 'all' OR (m.handled_at IS NOT NULL) = (?2 = 'handled'))
    AND (?3 IS NULL OR m.purpose = ?3)`;
  const params = [filter.addressee === "all" ? null : filter.addressee, filter.handled, filter.purpose];
  const pageOf = (total: number) => {
    const totalPages = Math.max(1, Math.ceil(total / MEMO_PAGE_SIZE));
    return { total, page: Math.min(Math.max(1, page), totalPages), totalPages };
  };

  const keyword = filter.keyword.trim() === "" ? null : normalizeText(filter.keyword);
  if (keyword !== null) {
    const { results } = await db
      .prepare(memoListSql(where))
      .bind(...params)
      .all<MemoListRow>();
    const hits = results.filter((m) =>
      [m.caller_company_name, m.caller_name, m.caller_phone, m.message, m.memo].some(
        (v) => v !== null && normalizeText(v).includes(keyword),
      ),
    );
    const result = pageOf(hits.length);
    const start = (result.page - 1) * MEMO_PAGE_SIZE;
    return { items: hits.slice(start, start + MEMO_PAGE_SIZE).map(toMemoListItem), ...result };
  }

  const count = await db
    .prepare(`SELECT COUNT(*) AS n FROM call_memos m WHERE ${where}`)
    .bind(...params)
    .first<{ n: number }>();
  const result = pageOf(count?.n ?? 0);
  const { results } = await db
    .prepare(memoListSql(where, "LIMIT ?4 OFFSET ?5"))
    .bind(...params, MEMO_PAGE_SIZE, (result.page - 1) * MEMO_PAGE_SIZE)
    .all<MemoListRow>();
  return { items: results.map(toMemoListItem), ...result };
}

/**
 * 対処済みの切り替え（仕様書 5.6.2、DB設計 4.6）。対処済みにすると対処日時=今・対処者=JWT のメールアドレス、
 * 未対処に戻すと両方を NULL にし、どちらも版を上げる。版が違えば競合として変えず、どちらでも最新の状態を返す
 */
async function setMemoHandled(
  db: D1Database,
  id: number,
  version: number,
  handled: boolean,
  user: string,
): Promise<HandledResult> {
  const now = nowIso();
  const [updated, latest] = await db.batch([
    db
      .prepare(
        `UPDATE call_memos
         SET handled_at = CASE WHEN ?3 = 1 THEN ?4 END, handled_by = CASE WHEN ?3 = 1 THEN ?5 END,
             updated_by = ?5, updated_at = ?4, version = version + 1
         WHERE id = ?1 AND version = ?2 AND deleted_at IS NULL`,
      )
      .bind(id, version, handled ? 1 : 0, now, user),
    db.prepare(memoListSql("m.id = ?1 AND m.deleted_at IS NULL")).bind(id),
  ]);
  const row = latest?.results[0] as MemoListRow | undefined;
  if (!row) return { ok: false, reason: "notfound", item: null };
  const item = toMemoListItem(row);
  return (updated?.meta.changes ?? 0) > 0 ? { ok: true, item } : { ok: false, reason: "conflict", item };
}

/** 有効な取次先か（?N = 取次先の ID） */
const activeTarget = (param: string) =>
  `EXISTS (SELECT 1 FROM transfer_targets WHERE id = ${param} AND deleted_at IS NULL)`;

/** 有効な担当者か（所属会社も有効か）。?N = 担当者の ID */
const activeContact = (param: string) => `EXISTS (
  SELECT 1 FROM contacts ct JOIN companies co ON co.id = ct.company_id
  WHERE ct.id = ${param} AND ct.deleted_at IS NULL AND co.deleted_at IS NULL)`;

/** 有効な会社か。?N = 会社の ID */
const activeCompany = (param: string) => `EXISTS (SELECT 1 FROM companies WHERE id = ${param} AND deleted_at IS NULL)`;

/** 紐付け先が無いか、有効か。?N = 担当者・会社の ID */
const activeLinks = (contactParam: string, companyParam: string) =>
  `(${contactParam} IS NULL OR ${activeContact(contactParam)})
   AND (${companyParam} IS NULL OR ${activeCompany(companyParam)})`;

/**
 * 取次メモの登録（仕様書 5.6.1、DB設計 4.5・4.7）。未対処で作り、作成者（受電者）・更新者は JWT のメールアドレス。
 * 宛先・紐付け先が有効なときだけ行を増やす（DB設計 7）。同じ request_token の2回目は増やさず、1回目のメモを返す
 */
async function createMemo(db: D1Database, input: MemoInput, requestToken: string, user: string): Promise<WriteResult> {
  const now = nowIso();
  // 紐付けは担当者か会社のどちらか1つ（担当者を紐付けたら会社は持たない）
  const linkedCompanyId = input.linked_contact_id === null ? input.linked_company_id : null;
  const insert = db
    .prepare(
      `INSERT INTO call_memos
         (caller_company_name, caller_name, caller_phone, received_at, purpose, message, memo,
          addressee_id, linked_contact_id, linked_company_id, request_token,
          created_by, created_at, updated_by, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?12, ?13
       WHERE ${activeTarget("?8")} AND ${activeLinks("?9", "?10")}
       ON CONFLICT (request_token) DO NOTHING`,
    )
    .bind(
      input.caller_company_name,
      input.caller_name,
      input.caller_phone,
      input.received_at,
      input.purpose,
      input.message,
      input.memo,
      input.addressee_id,
      input.linked_contact_id,
      linkedCompanyId,
      requestToken,
      user,
      now,
    );
  const select = db.prepare("SELECT id FROM call_memos WHERE request_token = ?1").bind(requestToken);
  const [, selected] = await db.batch([insert, select]);
  const row = selected?.results[0] as { id: number } | undefined;
  // 行が無いのは、宛先・紐付け先が無い・削除済みで登録しなかったとき
  return row ? { ok: true, id: row.id } : { ok: false, reason: "notfound" };
}

/**
 * 取次メモの編集（仕様書 5.6.2、DB設計 4.5・4.6）。版を確かめて更新し、対処日時・対処者は変えない。
 * 付け替え先の宛先・紐付け先は有効なものだけ。今の宛先・紐付け先のままなら、削除済みでもそのまま保存できる
 */
function updateMemo(db: D1Database, id: number, version: number, input: MemoInput, user: string): Promise<WriteResult> {
  // 紐付けは担当者か会社のどちらか1つ（担当者を紐付けたら会社は持たない）
  const linkedCompanyId = input.linked_contact_id === null ? input.linked_company_id : null;
  // ?1 = メモの ID、?2 = 宛先、?3 = 紐付け（担当者）、?4 = 紐付け（会社）
  const allowed = `(?2 = m.addressee_id OR ${activeTarget("?2")})
    AND (?3 IS NULL OR ?3 = m.linked_contact_id OR ${activeContact("?3")})
    AND (?4 IS NULL OR ?4 = m.linked_company_id OR ${activeCompany("?4")})`;
  const update = db
    .prepare(
      `UPDATE call_memos AS m
       SET caller_company_name = ?6, caller_name = ?7, caller_phone = ?8, received_at = ?9, purpose = ?10,
           message = ?11, memo = ?12, addressee_id = ?2, linked_contact_id = ?3, linked_company_id = ?4,
           updated_by = ?13, updated_at = ?14, version = version + 1
       WHERE m.id = ?1 AND m.version = ?5 AND m.deleted_at IS NULL AND ${allowed}`,
    )
    .bind(
      id,
      input.addressee_id,
      input.linked_contact_id,
      linkedCompanyId,
      version,
      input.caller_company_name,
      input.caller_name,
      input.caller_phone,
      input.received_at,
      input.purpose,
      input.message,
      input.memo,
      user,
      nowIso(),
    );
  const activeCheck = db
    .prepare(`SELECT 1 AS ok FROM call_memos AS m WHERE m.id = ?1 AND m.deleted_at IS NULL AND ${allowed}`)
    .bind(id, input.addressee_id, input.linked_contact_id, linkedCompanyId);
  return updateWithVersion(db, id, update, activeCheck);
}

// ---------------------------------------------------------------- 取次先

/**
 * 有効な取次先を表示順に、宛先になっている有効で未対処の取次メモの件数と一緒に読む（仕様書 5.3・5.8.2）。
 * ?1 が NULL なら全件、そうでなければその取次先だけ
 */
async function readTargets(db: D1Database, id: number | null): Promise<TargetSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT t.*,
         (SELECT COUNT(*) FROM call_memos m
          WHERE m.addressee_id = t.id AND m.deleted_at IS NULL AND m.handled_at IS NULL) AS unhandled_count
       FROM transfer_targets t
       WHERE t.deleted_at IS NULL AND (?1 IS NULL OR t.id = ?1)
       ORDER BY t.sort_order, t.id`,
    )
    .bind(id)
    .all<TransferTarget & { unhandled_count: number }>();
  return results.map(({ unhandled_count, ...target }) => ({ target, unhandledCount: unhandled_count }));
}

export function createD1DataSource(db: D1Database): DataSource {
  return {
    // DB設計 6.2。自分宛ての判定は email の大文字・小文字を区別せず、削除済みの取次先は除く（4.3）
    async getHeader(userEmail) {
      const me = await db
        .prepare("SELECT id, display_name FROM transfer_targets WHERE email = ? COLLATE NOCASE AND deleted_at IS NULL")
        .bind(userEmail)
        .first<{ id: number; display_name: string }>();
      if (!me) return { userEmail, myTarget: null, myUnhandledCount: null };

      const row = await db
        .prepare(
          "SELECT COUNT(*) AS n FROM call_memos WHERE addressee_id = ? AND deleted_at IS NULL AND handled_at IS NULL",
        )
        .bind(me.id)
        .first<{ n: number }>();
      return {
        userEmail,
        myTarget: { id: me.id, display_name: me.display_name },
        myUnhandledCount: row?.n ?? 0,
      };
    },
    searchParties: (term, page) => searchParties(db, term, page),
    getCompanyDetail: (id) => getCompanyDetail(db, id),
    listCompanyOptions: () => listCompanyOptions(db),
    findCompanyDuplicates: (input, excludeId) => findCompanyDuplicates(db, input, excludeId),
    createCompany: (input, requestToken, linkMemoId, user) => createCompany(db, input, requestToken, linkMemoId, user),
    updateCompany: (id, version, input, user) => updateCompany(db, id, version, input, user),
    deleteCompany: (id, version, user) => deleteCompany(db, id, version, user),
    getContactDetail: (id) => getContactDetail(db, id),
    findContactDuplicates: (input, excludeId) => findContactDuplicates(db, input, excludeId),
    createContact: (input, requestToken, linkMemoId, user) => createContact(db, input, requestToken, linkMemoId, user),
    updateContact: (id, version, input, user) => updateContact(db, id, version, input, user),
    deleteContact: (id, version, user) => softDelete(db, "contacts", id, version, user),
    countPreferenceImpact: (companyId, targetId) => countPreferenceImpact(db, companyId, targetId),
    changeTransferSettings: (owner, changes, user) => changeTransferSettings(db, owner, changes, user),
    listTargets: () => readTargets(db, null),
    getTarget: async (id) => (await readTargets(db, id))[0] ?? null,
    // 取次メモの宛先・取次設定の行は変えない（読むときに取次先の deleted_at で除く。DB設計 3.2・4.3）
    deleteTarget: (id, version, user) => softDelete(db, "transfer_targets", id, version, user),
    listMemos: (filter, page) => listMemos(db, filter, page),
    listAddressees: (includeDeleted) => listAddressees(db, includeDeleted),
    getMemo: (id) => getMemo(db, id),
    findCallerCandidates: (input) => findCallerCandidates(db, input),
    getCallerPrefill: (kind, id) => getCallerPrefill(db, kind, id),
    createMemo: (input, requestToken, user) => createMemo(db, input, requestToken, user),
    updateMemo: (id, version, input, user) => updateMemo(db, id, version, input, user),
    setMemoHandled: (id, version, handled, user) => setMemoHandled(db, id, version, handled, user),
    deleteMemo: (id, version, user) => softDelete(db, "call_memos", id, version, user),
  };
}
