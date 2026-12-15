// D1 版の DataSource: 会社の登録・編集・削除（Issue #24）
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CompanyInput } from "../src/domain/forms.ts";

const USER = "creator@example.test";
const OTHER = "editor@example.test";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

type CompanyRow = {
  id: number;
  name: string | null;
  name_kana: string;
  phone: string | null;
  memo: string | null;
  name_norm: string | null;
  kana_norm: string;
  request_token: string | null;
  version: number;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
  deleted_at: string | null;
};

type ContactRow = { id: number; deleted_at: string | null; updated_by: string; version: number };

const data = () => createD1DataSource(env.DB);

function input(fields: Partial<CompanyInput> = {}): CompanyInput {
  return { name: "テスト商事", name_kana: "てすとしょうじ", phone: "0300000010", memo: null, ...fields };
}

async function create(fields: Partial<CompanyInput> = {}, token = crypto.randomUUID()): Promise<number> {
  const result = await data().createCompany(input(fields), token, null, USER);
  if (!result.ok) throw new Error(`登録できなかった: ${result.reason}`);
  return result.id;
}

async function company(id: number): Promise<CompanyRow> {
  const row = await env.DB.prepare("SELECT * FROM companies WHERE id = ?").bind(id).first<CompanyRow>();
  if (!row) throw new Error(`会社 ${id} が無い`);
  return row;
}

async function contact(id: number): Promise<ContactRow> {
  const row = await env.DB.prepare("SELECT id, deleted_at, updated_by, version FROM contacts WHERE id = ?")
    .bind(id)
    .first<ContactRow>();
  if (!row) throw new Error(`担当者 ${id} が無い`);
  return row;
}

async function insertContact(companyId: number, deletedAt: string | null = null): Promise<number> {
  const result = await env.DB.prepare(
    `INSERT INTO contacts (company_id, name_kana, kana_norm, phone, created_by, updated_by, deleted_at)
     VALUES (?, 'てすと', 'てすと', '0300000001', ?, ?, ?)`,
  )
    .bind(companyId, USER, USER, deletedAt)
    .run();
  return result.meta.last_row_id;
}

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  const row = await env.DB.prepare(sql)
    .bind(...binds)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** 日時が秒単位なので、更新日時が変わったことを確かめる前に1秒進める */
const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1100));

describe("createCompany", () => {
  it("会社が保存され、作成者・更新者・日時・版が入る（AC-CO-01、仕様書 5.7）", async () => {
    const id = await create();
    const row = await company(id);
    expect(row).toMatchObject({
      name: "テスト商事",
      name_kana: "てすとしょうじ",
      phone: "0300000010",
      memo: null,
      version: 1,
      created_by: USER,
      updated_by: USER,
      deleted_at: null,
    });
    expect(row.created_at).toMatch(UTC);
    expect(row.updated_at).toBe(row.created_at);
  });

  it("新規登録で取次設定の行は作られない＝全取次先が未設定（AC-CO-01）", async () => {
    const id = await create();
    expect(await count("SELECT count(*) AS n FROM company_transfer_settings WHERE company_id = ?", id)).toBe(0);
  });

  it("kana_norm と name_norm は DB設計 4.1 の正規化で保存される", async () => {
    const id = await create({ name: "ＴＥＳＴ　商事 Ｂ", name_kana: "てすと しょうじ" });
    const row = await company(id);
    expect(row.name).toBe("ＴＥＳＴ　商事 Ｂ");
    expect(row.name_norm).toBe("test商事b");
    expect(row.name_kana).toBe("てすと しょうじ");
    expect(row.kana_norm).toBe("てすとしょうじ");
  });

  it("会社名が空なら name・name_norm が NULL で保存される（AC-CO-08）", async () => {
    const row = await company(await create({ name: null }));
    expect(row.name).toBeNull();
    expect(row.name_norm).toBeNull();
    expect(row.name_kana).toBe("てすとしょうじ");
  });

  it("電話番号・メモが空なら NULL で保存される（AC-CO-09）", async () => {
    const row = await company(await create({ phone: null, memo: null }));
    expect(row.phone).toBeNull();
    expect(row.memo).toBeNull();
  });

  it("同じ requestToken で2回登録しても1件だけで、2回目も同じ id を返す（AC-SUBMIT-01、DB設計 4.7）", async () => {
    const token = crypto.randomUUID();
    const first = await data().createCompany(input(), token, null, USER);
    const second = await data().createCompany(input(), token, null, USER);
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    expect(await count("SELECT count(*) AS n FROM companies WHERE request_token = ?", token)).toBe(1);
  });

  it("取次メモとの紐付け（linkMemoId）はまだ未実装", async () => {
    await expect(data().createCompany(input(), crypto.randomUUID(), 1, USER)).rejects.toThrow("未実装");
  });
});

describe("updateCompany", () => {
  it("内容・更新者・更新日時が変わり、版が1増える。作成者・作成日時は変わらない（AC-CO-07）", async () => {
    const id = await create();
    const before = await company(id);
    await nextSecond();
    const result = await data().updateCompany(id, 1, input({ name: "新テスト商事", memo: "メモを編集" }), OTHER);
    expect(result).toEqual({ ok: true, id });
    const after = await company(id);
    expect(after).toMatchObject({
      name: "新テスト商事",
      name_norm: "新てすと商事",
      memo: "メモを編集",
      version: 2,
      updated_by: OTHER,
      created_by: USER,
      created_at: before.created_at,
    });
    expect(after.updated_at).toMatch(UTC);
    expect(after.updated_at > before.updated_at).toBe(true);
  });

  it("任意項目を空にすると NULL になる", async () => {
    const id = await create({ memo: "あり" });
    await data().updateCompany(id, 1, input({ name: null, phone: null, memo: null }), USER);
    expect(await company(id)).toMatchObject({ name: null, name_norm: null, phone: null, memo: null });
  });

  it("古い版では保存されず conflict が返る（AC-CONC-01）", async () => {
    const id = await create();
    await data().updateCompany(id, 1, input({ memo: "Yの更新" }), OTHER);
    const before = await company(id);
    const result = await data().updateCompany(id, 1, input({ memo: "Xの更新" }), USER);
    expect(result).toEqual({ ok: false, reason: "conflict" });
    expect(await company(id)).toEqual(before);
  });

  it("削除済み・存在しない会社には notfound が返る（DB設計 3.2）", async () => {
    const id = await create();
    await data().deleteCompany(id, 1, USER);
    const before = await company(id);
    expect(await data().updateCompany(id, 2, input({ memo: "x" }), USER)).toEqual({ ok: false, reason: "notfound" });
    expect(await company(id)).toEqual(before);
    expect(await data().updateCompany(999999, 1, input(), USER)).toEqual({ ok: false, reason: "notfound" });
  });
});

describe("deleteCompany", () => {
  it("論理削除: 行は残り、削除日時＝更新日時、更新者が削除した人、版が1増える（AC-DEL-02、AC-DEL-08）", async () => {
    const id = await create();
    const result = await data().deleteCompany(id, 1, OTHER);
    expect(result).toEqual({ ok: true, id });
    const row = await company(id);
    expect(row.deleted_at).toMatch(UTC);
    expect(row.updated_at).toBe(row.deleted_at);
    expect(row.updated_by).toBe(OTHER);
    expect(row.version).toBe(2);
    expect(row.created_by).toBe(USER);
  });

  it("有効な担当者は会社と同じ削除日時で削除され、先に個別削除した担当者は変わらない（AC-DEL-04、DB設計 6.3）", async () => {
    const id = await create();
    const a = await insertContact(id);
    const b = await insertContact(id, "2026-01-01T00:00:00Z");
    const otherCompany = await create({ name: "別会社", name_kana: "べつがいしゃ" });
    const c = await insertContact(otherCompany);

    await data().deleteCompany(id, 1, OTHER);
    const deletedAt = (await company(id)).deleted_at;

    expect(await contact(a)).toMatchObject({ deleted_at: deletedAt, updated_by: OTHER, version: 2 });
    expect(await contact(b)).toMatchObject({ deleted_at: "2026-01-01T00:00:00Z", updated_by: USER, version: 1 });
    expect(await contact(c)).toMatchObject({ deleted_at: null, version: 1 });
    // DB設計 6.3 の「会社と一緒に削除された担当者」の SQL で A だけが見つかる
    const { results } = await env.DB.prepare(
      `SELECT ct.id FROM contacts ct JOIN companies co ON co.id = ct.company_id
       WHERE co.id = ? AND ct.deleted_at = co.deleted_at`,
    )
      .bind(id)
      .all<{ id: number }>();
    expect(results.map((r) => r.id)).toEqual([a]);
  });

  it("会社と担当者の取次設定の行は残る（AC-DEL-03）", async () => {
    const id = await create();
    const ct = await insertContact(id);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO company_transfer_settings (company_id, target_id, status, created_by, updated_by) VALUES (?, 2, 'block', ?, ?)",
      ).bind(id, USER, USER),
      env.DB.prepare(
        "INSERT INTO contact_transfer_settings (contact_id, target_id, status, created_by, updated_by) VALUES (?, 2, 'connect', ?, ?)",
      ).bind(ct, USER, USER),
    ]);
    await data().deleteCompany(id, 1, USER);
    expect(await count("SELECT count(*) AS n FROM company_transfer_settings WHERE company_id = ?", id)).toBe(1);
    expect(await count("SELECT count(*) AS n FROM contact_transfer_settings WHERE contact_id = ?", ct)).toBe(1);
  });

  it("古い版では削除されず conflict が返り、担当者も削除されない（AC-CONC-05）", async () => {
    const id = await create();
    const ct = await insertContact(id);
    await data().updateCompany(id, 1, input({ memo: "Yの更新" }), OTHER);
    const before = await company(id);
    expect(await data().deleteCompany(id, 1, USER)).toEqual({ ok: false, reason: "conflict" });
    expect(await company(id)).toEqual(before);
    expect((await contact(ct)).deleted_at).toBeNull();
  });

  it("削除済み・存在しない会社には notfound が返る（DB設計 3.2）", async () => {
    const id = await create();
    await data().deleteCompany(id, 1, USER);
    const before = await company(id);
    expect(await data().deleteCompany(id, 2, OTHER)).toEqual({ ok: false, reason: "notfound" });
    expect(await company(id)).toEqual(before);
    expect(await data().deleteCompany(999999, 1, USER)).toEqual({ ok: false, reason: "notfound" });
  });
});
