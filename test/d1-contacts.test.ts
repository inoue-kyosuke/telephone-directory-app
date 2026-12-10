// D1 版データ源の担当者の書き込み（Issue #11）を本物のローカル D1 で確かめる
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import type { ContactInput } from "../src/domain/forms.ts";

const USER = "creator@example.test";
const EDITOR = "editor@example.test";
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

type ContactRow = {
  id: number;
  company_id: number;
  name: string | null;
  name_kana: string;
  phone: string;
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

const ds = () => createD1DataSource(env.DB);

async function createCompany() {
  const result = await ds().createCompany(
    { name: "架空商事", name_kana: "かくうしょうじ", phone: null, memo: null },
    crypto.randomUUID(),
    null,
    USER,
  );
  if (!result.ok) throw new Error(`会社を登録できなかった: ${result.reason}`);
  return result.id;
}

const input = (companyId: number, fields: Partial<ContactInput> = {}): ContactInput => ({
  company_id: companyId,
  name: "架空 太郎",
  name_kana: "かくう たろう",
  phone: "0300000001",
  memo: "テスト用のメモ",
  ...fields,
});

async function create(companyId: number, fields: Partial<ContactInput> = {}) {
  const result = await ds().createContact(input(companyId, fields), crypto.randomUUID(), null, USER);
  if (!result.ok) throw new Error(`担当者を登録できなかった: ${result.reason}`);
  return result.id;
}

function getContact(id: number) {
  return env.DB.prepare("SELECT * FROM contacts WHERE id = ?").bind(id).first<ContactRow>();
}

function countContacts() {
  return env.DB.prepare("SELECT COUNT(*) AS n FROM contacts").first<number>("n");
}

describe("createContact", () => {
  it("担当者が保存され、電話番号は先頭の0を含めたまま、作成者・更新者・日時・version が入る", async () => {
    const companyId = await createCompany();
    const id = await create(companyId);
    const row = await getContact(id);
    expect(row).toMatchObject({
      company_id: companyId,
      name: "架空 太郎",
      name_kana: "かくう たろう",
      phone: "0300000001",
      memo: "テスト用のメモ",
      name_norm: "架空太郎",
      kana_norm: "かくうたろう",
      created_by: USER,
      updated_by: USER,
      version: 1,
      deleted_at: null,
    });
    expect(row?.created_at).toMatch(ISO_UTC);
    expect(row?.updated_at).toBe(row?.created_at);
  });

  it("氏名・メモが null なら NULL で保存され、name_norm も NULL になる", async () => {
    const companyId = await createCompany();
    const id = await create(companyId, { name: null, memo: null });
    expect(await getContact(id)).toMatchObject({ name: null, memo: null, name_norm: null, kana_norm: "かくうたろう" });
  });

  it("同じ requestToken で2回呼んでも担当者は1件で、2回目も同じ id を返す", async () => {
    const companyId = await createCompany();
    const token = crypto.randomUUID();
    const first = await ds().createContact(input(companyId), token, null, USER);
    const second = await ds().createContact(input(companyId, { name: "別の名前" }), token, null, USER);
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM contacts WHERE request_token = ?")
      .bind(token)
      .first<number>("n");
    expect(count).toBe(1);
  });

  it("所属会社が削除済み・存在しないときは保存せず notfound を返す", async () => {
    const deleted = await createCompany();
    await ds().deleteCompany(deleted, 1, EDITOR);
    const before = await countContacts();

    expect(await ds().createContact(input(deleted), crypto.randomUUID(), null, USER)).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(await ds().createContact(input(999999), crypto.randomUUID(), null, USER)).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(await countContacts()).toBe(before);
  });

  it("取次メモとの紐付け（linkMemoId）はまだ未実装", async () => {
    const companyId = await createCompany();
    await expect(ds().createContact(input(companyId), crypto.randomUUID(), 1, USER)).rejects.toThrow("未実装");
  });
});

describe("updateContact", () => {
  it("内容・更新者・更新日時が変わり version が1増える。作成者・作成日時は変わらない", async () => {
    const companyId = await createCompany();
    const id = await create(companyId);
    await env.DB.prepare(
      "UPDATE contacts SET created_at = '2026-01-01T00:00:00Z', updated_at = '2026-01-01T00:00:00Z' WHERE id = ?",
    )
      .bind(id)
      .run();

    const result = await ds().updateContact(
      id,
      1,
      input(companyId, { name: null, name_kana: "かくう じろう", phone: "0900000002", memo: null }),
      EDITOR,
    );
    expect(result).toEqual({ ok: true, id });
    const row = await getContact(id);
    expect(row).toMatchObject({
      name: null,
      name_norm: null,
      name_kana: "かくう じろう",
      kana_norm: "かくうじろう",
      phone: "0900000002",
      memo: null,
      version: 2,
      created_by: USER,
      created_at: "2026-01-01T00:00:00Z",
      updated_by: EDITOR,
    });
    expect(row?.updated_at).toMatch(ISO_UTC);
    expect(row?.updated_at).not.toBe("2026-01-01T00:00:00Z");
  });

  it("所属会社を変えても、担当者の取次設定の行はそのまま残る", async () => {
    const from = await createCompany();
    const to = await createCompany();
    const id = await create(from);
    await env.DB.prepare(
      "INSERT INTO contact_transfer_settings (contact_id, target_id, status, created_by, updated_by) VALUES (?, 2, 'block', ?, ?)",
    )
      .bind(id, USER, USER)
      .run();

    expect(await ds().updateContact(id, 1, input(to), EDITOR)).toEqual({ ok: true, id });
    expect((await getContact(id))?.company_id).toBe(to);
    const { results } = await env.DB.prepare(
      "SELECT target_id, status FROM contact_transfer_settings WHERE contact_id = ?",
    )
      .bind(id)
      .all();
    expect(results).toEqual([{ target_id: 2, status: "block" }]);
  });

  it("変更先の所属会社が削除済み・存在しないときは notfound を返し、DB は変わらない", async () => {
    const companyId = await createCompany();
    const deleted = await createCompany();
    await ds().deleteCompany(deleted, 1, EDITOR);
    const id = await create(companyId);
    const before = await getContact(id);

    expect(await ds().updateContact(id, 1, input(deleted), EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await ds().updateContact(id, 1, input(999999), EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await getContact(id)).toEqual(before);
  });

  it("古い version なら conflict を返し、DB は変わらない", async () => {
    const companyId = await createCompany();
    const id = await create(companyId);
    await ds().updateContact(id, 1, input(companyId, { name: "1回目" }), EDITOR);
    const before = await getContact(id);

    expect(await ds().updateContact(id, 1, input(companyId, { name: "2回目" }), EDITOR)).toEqual({
      ok: false,
      reason: "conflict",
    });
    expect(await getContact(id)).toEqual(before);
  });

  it("削除済み・存在しない担当者なら notfound を返し、DB は変わらない", async () => {
    const companyId = await createCompany();
    const id = await create(companyId);
    await ds().deleteContact(id, 1, EDITOR);
    const before = await getContact(id);

    expect(await ds().updateContact(id, 2, input(companyId), EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await ds().updateContact(999999, 1, input(companyId), EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await getContact(id)).toEqual(before);
  });
});

describe("deleteContact", () => {
  it("論理削除し、deleted_at と updated_at が同じ値、更新者が削除した人、version が1増える", async () => {
    const companyId = await createCompany();
    const id = await create(companyId);

    expect(await ds().deleteContact(id, 1, EDITOR)).toEqual({ ok: true, id });
    const row = await getContact(id);
    expect(row?.deleted_at).toMatch(ISO_UTC);
    expect(row?.updated_at).toBe(row?.deleted_at);
    expect(row).toMatchObject({ updated_by: EDITOR, version: 2, created_by: USER });
  });

  it("所属会社は削除されない", async () => {
    const companyId = await createCompany();
    const id = await create(companyId);
    await ds().deleteContact(id, 1, EDITOR);
    const company = await env.DB.prepare("SELECT deleted_at, version FROM companies WHERE id = ?")
      .bind(companyId)
      .first();
    expect(company).toEqual({ deleted_at: null, version: 1 });
  });

  it("古い version なら conflict を返し、DB は変わらない", async () => {
    const companyId = await createCompany();
    const id = await create(companyId);
    await ds().updateContact(id, 1, input(companyId, { name: "更新済み" }), EDITOR);
    const before = await getContact(id);

    expect(await ds().deleteContact(id, 1, EDITOR)).toEqual({ ok: false, reason: "conflict" });
    expect(await getContact(id)).toEqual(before);
  });

  it("削除済み・存在しない担当者なら notfound を返し、DB は変わらない", async () => {
    const companyId = await createCompany();
    const id = await create(companyId);
    await ds().deleteContact(id, 1, EDITOR);
    const before = await getContact(id);

    expect(await ds().deleteContact(id, 2, EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await ds().deleteContact(999999, 1, EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await getContact(id)).toEqual(before);
  });
});
