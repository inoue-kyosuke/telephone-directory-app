// D1 版データ源と画面: 会社の削除と担当者の連動削除（仕様書 5.3、DB設計 3.2・6.3）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { normalizeText, parseSearchTerm } from "../src/domain/search.ts";
import type { Company, Contact } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const CREATOR = "creator@example.test";
const DELETER = "deleter@example.test";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: DELETER };

beforeEach(() => seedCommonData());

const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const readCompany = (id: number) => env.DB.prepare("SELECT * FROM companies WHERE id = ?").bind(id).first<Company>();
const readContact = (id: number) => env.DB.prepare("SELECT * FROM contacts WHERE id = ?").bind(id).first<Contact>();

async function search(q: string) {
  const parsed = parseSearchTerm(q);
  if (!parsed.ok) throw new Error(parsed.message);
  return data.searchParties(parsed.term, 1);
}

async function insertCompany(name: string, nameKana: string): Promise<number> {
  const row = await env.DB.prepare(
    `INSERT INTO companies (name, name_kana, name_norm, kana_norm, created_by, updated_by)
     VALUES (?1, ?2, ?3, ?4, ?5, ?5) RETURNING id`,
  )
    .bind(name, nameKana, normalizeText(name), normalizeText(nameKana), CREATOR)
    .first<{ id: number }>();
  if (!row) throw new Error("会社を入れられませんでした");
  return row.id;
}

async function insertContact(
  companyId: number,
  name: string,
  nameKana: string,
  phone: string,
  deletedAt: string | null = null,
): Promise<number> {
  const row = await env.DB.prepare(
    `INSERT INTO contacts
       (company_id, name, name_kana, phone, name_norm, kana_norm, created_by, updated_by, updated_at, deleted_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, COALESCE(?8, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), ?8) RETURNING id`,
  )
    .bind(companyId, name, nameKana, phone, normalizeText(name), normalizeText(nameKana), CREATOR, deletedAt)
    .first<{ id: number }>();
  if (!row) throw new Error("担当者を入れられませんでした");
  return row.id;
}

/** 会社「テスト削除商事」と、有効な担当者A・C、先に個別削除済みの担当者B */
async function setUp() {
  const companyId = await insertCompany("テスト削除商事", "てすとさくじょしょうじ");
  const a = await insertContact(companyId, "削除 一郎", "さくじょ いちろう", "0300009901");
  const b = await insertContact(companyId, "削除 二郎", "さくじょ じろう", "0300009902", "2026-01-01T00:00:00Z");
  const c = await insertContact(companyId, "削除 三郎", "さくじょ さぶろう", "0300009903");
  // 最初の有効な取次先を「つながない」にした取次設定を持たせる
  await env.DB.prepare(
    `INSERT INTO company_transfer_settings (company_id, target_id, status, created_by, updated_by)
     SELECT ?1, MIN(id), 'block', ?2, ?2 FROM transfer_targets WHERE deleted_at IS NULL`,
  )
    .bind(companyId, CREATOR)
    .run();
  return { companyId, a, b, c };
}

describe("deleteCompany", () => {
  it("会社を論理削除し、削除日時・更新日時を同じにし、更新者を削除した人にし、版を+1する（AC-DEL-02・AC-DEL-08）", async () => {
    const { companyId } = await setUp();
    const before = await readCompany(companyId);
    if (!before) throw new Error("会社がありません");

    expect(await data.deleteCompany(companyId, before.version, DELETER)).toEqual({ ok: true, id: companyId });

    const after = await readCompany(companyId);
    expect(after).not.toBeNull();
    expect(after?.deleted_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(after).toMatchObject({
      updated_by: DELETER,
      updated_at: after?.deleted_at,
      version: before.version + 1,
      created_by: before.created_by,
      created_at: before.created_at,
    });
  });

  it("削除した会社は検索と詳細に出ない（AC-DEL-02）", async () => {
    const { companyId } = await setUp();
    expect((await search("テスト削除商事")).companies.map((h) => h.company.id)).toEqual([companyId]);

    await data.deleteCompany(companyId, 1, DELETER);

    expect((await search("テスト削除商事")).companies).toEqual([]);
    expect((await search("さくじょ")).companies).toEqual([]);
    expect(await data.getCompanyDetail(companyId)).toBeNull();
  });

  it("有効な担当者は会社と同じ削除日時で削除し、先に削除した担当者の削除日時は変えない（AC-DEL-04）", async () => {
    const { companyId, a, b, c } = await setUp();
    const bBefore = await readContact(b);

    await data.deleteCompany(companyId, 1, DELETER);

    const company = await readCompany(companyId);
    expect(company?.deleted_at).not.toBeNull();
    expect(await readContact(a)).toMatchObject({
      deleted_at: company?.deleted_at,
      updated_at: company?.deleted_at,
      updated_by: DELETER,
      version: 2,
    });
    expect(await readContact(b)).toEqual(bBefore);

    // 会社と同じ削除日時で、連動して削除された担当者を見分けられる（DB設計 6.3）
    const { results } = await env.DB.prepare(
      `SELECT ct.id FROM contacts ct JOIN companies co ON co.id = ct.company_id
       WHERE co.id = ?1 AND ct.deleted_at = co.deleted_at`,
    )
      .bind(companyId)
      .all<{ id: number }>();
    expect(results.map((r) => r.id).sort()).toEqual([a, c].sort());
  });

  it("取次設定の行は消さない（DB設計 3.2）", async () => {
    const { companyId } = await setUp();
    await data.deleteCompany(companyId, 1, DELETER);
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM company_transfer_settings WHERE company_id = ?")
      .bind(companyId)
      .first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("版が違えば、会社も担当者も変えず「競合」を返す（DB設計 7）", async () => {
    const { companyId, a } = await setUp();
    const companyBefore = await readCompany(companyId);
    const aBefore = await readContact(a);

    expect(await data.deleteCompany(companyId, 2, DELETER)).toEqual({ ok: false, reason: "conflict" });

    expect(await readCompany(companyId)).toEqual(companyBefore);
    expect(await readContact(a)).toEqual(aBefore);
  });

  it("削除済み・無い会社は「対象なし」", async () => {
    const { companyId } = await setUp();
    await data.deleteCompany(companyId, 1, DELETER);
    expect(await data.deleteCompany(companyId, 2, DELETER)).toEqual({ ok: false, reason: "notfound" });
    expect(await data.deleteCompany(999999, 1, DELETER)).toEqual({ ok: false, reason: "notfound" });
  });
});

describe("S-07 会社の削除（D1 版）", () => {
  it("会社名を入力して確定すると削除され、更新者がログインユーザーになる（AC-DEL-02）", async () => {
    const { companyId, a } = await setUp();
    const res = await post(`/companies/${companyId}/delete`, { version: "1", confirm_text: "テスト削除商事" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/?done=deleted");

    const company = await readCompany(companyId);
    expect(company).toMatchObject({ updated_by: DELETER });
    expect(company?.deleted_at).not.toBeNull();
    expect((await readContact(a))?.deleted_at).toBe(company?.deleted_at);
  });

  it("確認画面を開いた後に他の人が更新していたら、削除せず競合を表示する", async () => {
    const { companyId } = await setUp();
    await env.DB.prepare("UPDATE companies SET version = version + 1 WHERE id = ?").bind(companyId).run();

    const res = await post(`/companies/${companyId}/delete`, { version: "1", confirm_text: "テスト削除商事" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("他の人が先に更新しました");
    expect((await readCompany(companyId))?.deleted_at).toBeNull();
  });
});
