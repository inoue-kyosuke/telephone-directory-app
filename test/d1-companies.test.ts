// D1 版データ源の会社の書き込み（Issue #10）を本物のローカル D1 で確かめる
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CompanyInput } from "../src/domain/forms.ts";

const USER = "creator@example.test";
const EDITOR = "editor@example.test";
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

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

type ContactRow = { id: number; updated_by: string; updated_at: string; deleted_at: string | null; version: number };

const input = (fields: Partial<CompanyInput> = {}): CompanyInput => ({
  name: "架空商事",
  name_kana: "かくうしょうじ",
  phone: "0312345678",
  memo: "テスト用のメモ",
  ...fields,
});

function getCompany(id: number) {
  return env.DB.prepare("SELECT * FROM companies WHERE id = ?").bind(id).first<CompanyRow>();
}

function getContact(id: number) {
  return env.DB.prepare("SELECT id, updated_by, updated_at, deleted_at, version FROM contacts WHERE id = ?")
    .bind(id)
    .first<ContactRow>();
}

async function create(fields: Partial<CompanyInput> = {}, token: string = crypto.randomUUID()) {
  const result = await createD1DataSource(env.DB).createCompany(input(fields), token, null, USER);
  if (!result.ok) throw new Error(`会社を登録できなかった: ${result.reason}`);
  return result.id;
}

async function insertContact(companyId: number, deletedAt: string | null = null) {
  const result = await env.DB.prepare(
    `INSERT INTO contacts (company_id, name_kana, phone, kana_norm, created_by, updated_by, deleted_at)
     VALUES (?, 'てすと', '0300000000', 'てすと', ?, ?, ?)`,
  )
    .bind(companyId, USER, USER, deletedAt)
    .run();
  return result.meta.last_row_id;
}

/** 日時を過去にずらして、更新後の値が変わったことを見分けられるようにする */
async function backdate(table: "companies" | "contacts", id: number) {
  await env.DB.prepare(
    `UPDATE ${table} SET created_at = '2026-01-01T00:00:00Z', updated_at = '2026-01-01T00:00:00Z' WHERE id = ?`,
  )
    .bind(id)
    .run();
}

describe("createCompany", () => {
  it("会社が保存され、作成者・更新者・日時・version が入る", async () => {
    const id = await create();
    const row = await getCompany(id);
    expect(row).toMatchObject({
      name: "架空商事",
      name_kana: "かくうしょうじ",
      phone: "0312345678",
      memo: "テスト用のメモ",
      created_by: USER,
      updated_by: USER,
      version: 1,
      deleted_at: null,
    });
    expect(row?.created_at).toMatch(ISO_UTC);
    expect(row?.updated_at).toBe(row?.created_at);
  });

  it("会社名・電話番号・メモが null なら NULL で保存され、name_norm も NULL になる", async () => {
    const id = await create({ name: null, phone: null, memo: null });
    const row = await getCompany(id);
    expect(row).toMatchObject({ name: null, phone: null, memo: null, name_norm: null, kana_norm: "かくうしょうじ" });
  });

  it("name_norm と kana_norm は NFKC・空白除去・英字小文字化・カタカナのひらがな化で保存される", async () => {
    const id = await create({ name: "ＡＢＣ　カクウ 商事", name_kana: "えーびーしー かくう しょうじ" });
    const row = await getCompany(id);
    expect(row?.name_norm).toBe("abcかくう商事");
    expect(row?.kana_norm).toBe("えーびーしーかくうしょうじ");
  });

  it("新規登録では取次設定の行を作らない（全取次先が未設定）", async () => {
    const id = await create();
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM company_transfer_settings WHERE company_id = ?")
      .bind(id)
      .first<number>("n");
    expect(count).toBe(0);
  });

  it("同じ requestToken で2回呼んでも会社は1件で、2回目も同じ id を返す", async () => {
    const ds = createD1DataSource(env.DB);
    const token = crypto.randomUUID();
    const first = await ds.createCompany(input(), token, null, USER);
    const second = await ds.createCompany(input({ name: "別の名前" }), token, null, USER);
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM companies WHERE request_token = ?")
      .bind(token)
      .first<number>("n");
    expect(count).toBe(1);
  });

  it("取次メモとの紐付け（linkMemoId）はまだ未実装", async () => {
    const ds = createD1DataSource(env.DB);
    await expect(ds.createCompany(input(), crypto.randomUUID(), 1, USER)).rejects.toThrow("未実装");
  });
});

describe("updateCompany", () => {
  it("内容・更新者・更新日時が変わり version が1増える。作成者・作成日時は変わらない", async () => {
    const id = await create();
    await backdate("companies", id);
    const result = await createD1DataSource(env.DB).updateCompany(
      id,
      1,
      { name: "新架空商事", name_kana: "しんかくうしょうじ", phone: null, memo: null },
      EDITOR,
    );
    expect(result).toEqual({ ok: true, id });
    const row = await getCompany(id);
    expect(row).toMatchObject({
      name: "新架空商事",
      name_kana: "しんかくうしょうじ",
      phone: null,
      memo: null,
      name_norm: "新架空商事",
      kana_norm: "しんかくうしょうじ",
      version: 2,
      created_by: USER,
      created_at: "2026-01-01T00:00:00Z",
      updated_by: EDITOR,
    });
    expect(row?.updated_at).toMatch(ISO_UTC);
    expect(row?.updated_at).not.toBe("2026-01-01T00:00:00Z");
  });

  it("古い version なら conflict を返し、DB は変わらない", async () => {
    const id = await create();
    const ds = createD1DataSource(env.DB);
    await ds.updateCompany(id, 1, input({ name: "1回目" }), EDITOR);
    const before = await getCompany(id);
    const result = await ds.updateCompany(id, 1, input({ name: "2回目" }), EDITOR);
    expect(result).toEqual({ ok: false, reason: "conflict" });
    expect(await getCompany(id)).toEqual(before);
  });

  it("削除済み・存在しない会社なら notfound を返す", async () => {
    const ds = createD1DataSource(env.DB);
    const id = await create();
    await ds.deleteCompany(id, 1, EDITOR);
    expect(await ds.updateCompany(id, 2, input(), EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await ds.updateCompany(999999, 1, input(), EDITOR)).toEqual({ ok: false, reason: "notfound" });
  });
});

describe("deleteCompany", () => {
  it("論理削除し、deleted_at と updated_at が同じ値、更新者が削除した人、version が1増える", async () => {
    const id = await create();
    const result = await createD1DataSource(env.DB).deleteCompany(id, 1, EDITOR);
    expect(result).toEqual({ ok: true, id });
    const row = await getCompany(id);
    expect(row?.deleted_at).toMatch(ISO_UTC);
    expect(row?.updated_at).toBe(row?.deleted_at);
    expect(row).toMatchObject({ updated_by: EDITOR, version: 2, created_by: USER });
  });

  it("有効な所属担当者に会社と同じ deleted_at が入り、先に個別削除された担当者は変わらない", async () => {
    const id = await create();
    const active = await insertContact(id);
    const earlier = await insertContact(id, "2026-01-01T00:00:00Z");
    const earlierBefore = await getContact(earlier);
    const otherCompany = await create();
    const unrelated = await insertContact(otherCompany);

    await createD1DataSource(env.DB).deleteCompany(id, 1, EDITOR);

    const company = await getCompany(id);
    expect(await getContact(active)).toMatchObject({
      deleted_at: company?.deleted_at,
      updated_at: company?.deleted_at,
      updated_by: EDITOR,
      version: 2,
    });
    expect(await getContact(earlier)).toEqual(earlierBefore);
    expect((await getContact(unrelated))?.deleted_at).toBeNull();
  });

  it("取次設定の行は消さない", async () => {
    const id = await create();
    await env.DB.prepare(
      "INSERT INTO company_transfer_settings (company_id, target_id, status, created_by, updated_by) VALUES (?, 1, 'connect', ?, ?)",
    )
      .bind(id, USER, USER)
      .run();
    await createD1DataSource(env.DB).deleteCompany(id, 1, EDITOR);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM company_transfer_settings WHERE company_id = ?")
      .bind(id)
      .first<number>("n");
    expect(count).toBe(1);
  });

  it("古い version なら conflict を返し、会社も担当者も変わらない", async () => {
    const id = await create();
    const contact = await insertContact(id);
    const ds = createD1DataSource(env.DB);
    await ds.updateCompany(id, 1, input({ name: "更新済み" }), EDITOR);
    const companyBefore = await getCompany(id);
    const contactBefore = await getContact(contact);

    expect(await ds.deleteCompany(id, 1, EDITOR)).toEqual({ ok: false, reason: "conflict" });
    expect(await getCompany(id)).toEqual(companyBefore);
    expect(await getContact(contact)).toEqual(contactBefore);
  });

  it("削除済み・存在しない会社なら notfound を返す", async () => {
    const ds = createD1DataSource(env.DB);
    const id = await create();
    await ds.deleteCompany(id, 1, EDITOR);
    const before = await getCompany(id);
    expect(await ds.deleteCompany(id, 2, EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await getCompany(id)).toEqual(before);
    expect(await ds.deleteCompany(999999, 1, EDITOR)).toEqual({ ok: false, reason: "notfound" });
  });
});
