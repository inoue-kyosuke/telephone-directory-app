// D1 版の DataSource: 担当者の登録・編集・削除（Issue #25）
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import type { ContactInput } from "../src/domain/forms.ts";

const USER = "creator@example.test";
const OTHER = "editor@example.test";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

type ContactRow = {
  id: number;
  company_id: number;
  name: string | null;
  name_kana: string;
  phone: string;
  memo: string | null;
  name_norm: string | null;
  kana_norm: string;
  version: number;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
  deleted_at: string | null;
};

const data = () => createD1DataSource(env.DB);

async function newCompany(kana = "てすとしょうじ"): Promise<number> {
  const result = await data().createCompany(
    { name: null, name_kana: kana, phone: null, memo: null },
    crypto.randomUUID(),
    null,
    USER,
  );
  if (!result.ok) throw new Error("会社を登録できなかった");
  return result.id;
}

function input(companyId: number, fields: Partial<ContactInput> = {}): ContactInput {
  return {
    company_id: companyId,
    name: "山田 太郎",
    name_kana: "やまだ たろう",
    phone: "0300000001",
    memo: null,
    ...fields,
  };
}

async function create(companyId: number, fields: Partial<ContactInput> = {}): Promise<number> {
  const result = await data().createContact(input(companyId, fields), crypto.randomUUID(), null, USER);
  if (!result.ok) throw new Error(`登録できなかった: ${result.reason}`);
  return result.id;
}

async function contact(id: number): Promise<ContactRow> {
  const row = await env.DB.prepare("SELECT * FROM contacts WHERE id = ?").bind(id).first<ContactRow>();
  if (!row) throw new Error(`担当者 ${id} が無い`);
  return row;
}

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  const row = await env.DB.prepare(sql)
    .bind(...binds)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** 日時が秒単位なので、更新日時が変わったことを確かめる前に1秒進める */
const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1100));

describe("createContact", () => {
  it("担当者が保存され、電話番号は先頭の0を含めたまま保存される（AC-CT-01）", async () => {
    const co = await newCompany();
    const row = await contact(await create(co));
    expect(row).toMatchObject({
      company_id: co,
      name: "山田 太郎",
      name_kana: "やまだ たろう",
      phone: "0300000001",
      deleted_at: null,
    });
  });

  it("作成者・更新者・日時・版・正規化は会社と同じ決まり（仕様書 5.7、DB設計 3.1・4.2）", async () => {
    const row = await contact(await create(await newCompany(), { name: "ＹＡＭＡＤＡ　タロウ" }));
    expect(row).toMatchObject({
      version: 1,
      created_by: USER,
      updated_by: USER,
      name_norm: "yamadaたろう",
      kana_norm: "やまだたろう",
    });
    expect(row.created_at).toMatch(UTC);
    expect(row.updated_at).toBe(row.created_at);
  });

  it("氏名・メモが空なら NULL で保存され、name_norm も NULL（AC-CT-16）", async () => {
    const row = await contact(await create(await newCompany(), { name: null, memo: null }));
    expect(row.name).toBeNull();
    expect(row.name_norm).toBeNull();
    expect(row.memo).toBeNull();
    expect(row.name_kana).toBe("やまだ たろう");
  });

  it("同じ requestToken で2回登録しても1件だけで、2回目も同じ id を返す（DB設計 4.7）", async () => {
    const co = await newCompany();
    const token = crypto.randomUUID();
    const first = await data().createContact(input(co), token, null, USER);
    const second = await data().createContact(input(co), token, null, USER);
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    expect(await count("SELECT count(*) AS n FROM contacts WHERE request_token = ?", token)).toBe(1);
  });

  it("所属会社が削除済み・存在しないときは保存されず notfound（AC-CT-14、DB設計 4.2）", async () => {
    const co = await newCompany();
    await data().deleteCompany(co, 1, USER);
    expect(await data().createContact(input(co), crypto.randomUUID(), null, USER)).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(await data().createContact(input(999999), crypto.randomUUID(), null, USER)).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(await count("SELECT count(*) AS n FROM contacts WHERE company_id IN (?, 999999)", co)).toBe(0);
  });

  it("同じ requestToken の再送は、所属会社が後から削除されていても既存の id を返す（DB設計 4.7）", async () => {
    const co = await newCompany();
    const token = crypto.randomUUID();
    const first = await data().createContact(input(co), token, null, USER);
    await data().deleteCompany(co, 1, USER);
    expect(await data().createContact(input(co), token, null, USER)).toEqual(first);
  });

  it("取次メモとの紐付け（linkMemoId）はまだ未実装", async () => {
    const co = await newCompany();
    await expect(data().createContact(input(co), crypto.randomUUID(), 1, USER)).rejects.toThrow("未実装");
  });
});

describe("updateContact", () => {
  it("更新者・更新日時・版が変わり、作成者・作成日時は変わらない（仕様書 5.7）", async () => {
    const co = await newCompany();
    const id = await create(co);
    const before = await contact(id);
    await nextSecond();
    const result = await data().updateContact(id, 1, input(co, { memo: "編集した", name: null }), OTHER);
    expect(result).toEqual({ ok: true, id });
    const after = await contact(id);
    expect(after).toMatchObject({
      memo: "編集した",
      name: null,
      name_norm: null,
      version: 2,
      updated_by: OTHER,
      created_by: USER,
      created_at: before.created_at,
    });
    expect(after.updated_at > before.updated_at).toBe(true);
  });

  it("所属会社を変えると company_id が変わり、担当者の取次設定の行は残る（AC-CT-13、DB設計 4.2）", async () => {
    const a = await newCompany("がいしゃえー");
    const b = await newCompany("がいしゃびー");
    const id = await create(a);
    await env.DB.prepare(
      "INSERT INTO contact_transfer_settings (contact_id, target_id, status, created_by, updated_by) VALUES (?, 2, 'block', ?, ?)",
    )
      .bind(id, USER, USER)
      .run();
    expect(await data().updateContact(id, 1, input(b), OTHER)).toEqual({ ok: true, id });
    expect((await contact(id)).company_id).toBe(b);
    const setting = await env.DB.prepare(
      "SELECT status FROM contact_transfer_settings WHERE contact_id = ? AND target_id = 2",
    )
      .bind(id)
      .first<{ status: string }>();
    expect(setting?.status).toBe("block");
  });

  it("削除済み・存在しない会社には所属を変えられず notfound（AC-CT-14）", async () => {
    const a = await newCompany("がいしゃえー");
    const deleted = await newCompany("さくじょずみ");
    await data().deleteCompany(deleted, 1, USER);
    const id = await create(a);
    const before = await contact(id);
    expect(await data().updateContact(id, 1, input(deleted), OTHER)).toEqual({ ok: false, reason: "notfound" });
    expect(await data().updateContact(id, 1, input(999999), OTHER)).toEqual({ ok: false, reason: "notfound" });
    expect(await contact(id)).toEqual(before);
  });

  it("所属会社のままなら、会社が削除済みでも紐付けを維持して編集できる（DB設計 4.2・7章）", async () => {
    const co = await newCompany();
    const id = await create(co);
    // 連動削除を通さずに会社だけを削除済みにする（DB を直接操作した場合など）
    await env.DB.prepare("UPDATE companies SET deleted_at = '2026-01-01T00:00:00Z' WHERE id = ?").bind(co).run();
    expect(await data().updateContact(id, 1, input(co, { memo: "編集した" }), OTHER)).toEqual({ ok: true, id });
    expect(await contact(id)).toMatchObject({ company_id: co, memo: "編集した", version: 2 });
  });

  it("古い版なら、変更先の会社が削除済みでも競合を返す（AC-CONC-02）", async () => {
    const a = await newCompany("がいしゃえー");
    const deleted = await newCompany("さくじょずみ");
    await data().deleteCompany(deleted, 1, USER);
    const id = await create(a);
    await data().updateContact(id, 1, input(a, { memo: "Yの更新" }), OTHER);
    expect(await data().updateContact(id, 1, input(deleted), USER)).toEqual({ ok: false, reason: "conflict" });
  });

  it("古い版では保存されず conflict が返る（AC-CONC-02）", async () => {
    const co = await newCompany();
    const id = await create(co);
    await data().updateContact(id, 1, input(co, { memo: "Yの更新" }), OTHER);
    const before = await contact(id);
    expect(await data().updateContact(id, 1, input(co, { memo: "Xの更新" }), USER)).toEqual({
      ok: false,
      reason: "conflict",
    });
    expect(await contact(id)).toEqual(before);
  });

  it("削除済み・存在しない担当者には notfound が返る（DB設計 3.2）", async () => {
    const co = await newCompany();
    const id = await create(co);
    await data().deleteContact(id, 1, USER);
    const before = await contact(id);
    expect(await data().updateContact(id, 2, input(co), OTHER)).toEqual({ ok: false, reason: "notfound" });
    expect(await contact(id)).toEqual(before);
    expect(await data().updateContact(999999, 1, input(co), OTHER)).toEqual({ ok: false, reason: "notfound" });
  });
});

describe("deleteContact", () => {
  it("論理削除: 行は残り、削除日時＝更新日時、更新者が削除した人、版が1増える（AC-DEL-08、DB設計 3.2）", async () => {
    const id = await create(await newCompany());
    expect(await data().deleteContact(id, 1, OTHER)).toEqual({ ok: true, id });
    const row = await contact(id);
    expect(row.deleted_at).toMatch(UTC);
    expect(row.updated_at).toBe(row.deleted_at);
    expect(row.updated_by).toBe(OTHER);
    expect(row.version).toBe(2);
    expect(row.created_by).toBe(USER);
  });

  it("担当者だけ削除しても所属会社は削除されない（AC-DEL-05）", async () => {
    const co = await newCompany();
    const id = await create(co);
    await data().deleteContact(id, 1, USER);
    const company = await env.DB.prepare("SELECT deleted_at, version FROM companies WHERE id = ?")
      .bind(co)
      .first<{ deleted_at: string | null; version: number }>();
    expect(company).toEqual({ deleted_at: null, version: 1 });
  });

  it("古い版では conflict、削除済み・存在しない担当者は notfound で、DB は変わらない（AC-CONC-02、DB設計 7章）", async () => {
    const co = await newCompany();
    const id = await create(co);
    await data().updateContact(id, 1, input(co, { memo: "Yの更新" }), OTHER);
    const before = await contact(id);
    expect(await data().deleteContact(id, 1, USER)).toEqual({ ok: false, reason: "conflict" });
    expect(await contact(id)).toEqual(before);

    await data().deleteContact(id, 2, USER);
    const deleted = await contact(id);
    expect(await data().deleteContact(id, 3, OTHER)).toEqual({ ok: false, reason: "notfound" });
    expect(await contact(id)).toEqual(deleted);
    expect(await data().deleteContact(999999, 1, USER)).toEqual({ ok: false, reason: "notfound" });
  });
});
