// D1 版データ源と画面: 担当者の削除（仕様書 5.3、DB設計 3.2）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { normalizeText } from "../src/domain/search.ts";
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

/** 会社「テスト削除商事」と担当者「削除 一郎」（取次設定つき） */
async function setUp() {
  const company = await env.DB.prepare(
    `INSERT INTO companies (name, name_kana, name_norm, kana_norm, created_by, updated_by)
     VALUES ('テスト削除商事', 'てすとさくじょしょうじ', ?1, ?2, ?3, ?3) RETURNING id`,
  )
    .bind(normalizeText("テスト削除商事"), normalizeText("てすとさくじょしょうじ"), CREATOR)
    .first<{ id: number }>();
  if (!company) throw new Error("会社を入れられませんでした");
  const contact = await env.DB.prepare(
    `INSERT INTO contacts (company_id, name, name_kana, phone, name_norm, kana_norm, created_by, updated_by)
     VALUES (?1, '削除 一郎', 'さくじょ いちろう', '0300009901', ?2, ?3, ?4, ?4) RETURNING id`,
  )
    .bind(company.id, normalizeText("削除 一郎"), normalizeText("さくじょ いちろう"), CREATOR)
    .first<{ id: number }>();
  if (!contact) throw new Error("担当者を入れられませんでした");
  await env.DB.prepare(
    `INSERT INTO contact_transfer_settings (contact_id, target_id, status, created_by, updated_by)
     SELECT ?1, MIN(id), 'connect', ?2, ?2 FROM transfer_targets WHERE deleted_at IS NULL`,
  )
    .bind(contact.id, CREATOR)
    .run();
  return { companyId: company.id, contactId: contact.id };
}

describe("deleteContact", () => {
  it("担当者を論理削除し、削除日時・更新日時を同じにし、更新者を削除した人にし、版を+1する（AC-DEL-08）", async () => {
    const { companyId, contactId } = await setUp();
    const before = await readContact(contactId);
    const companyBefore = await readCompany(companyId);
    if (!before) throw new Error("担当者がありません");

    expect(await data.deleteContact(contactId, before.version, DELETER)).toEqual({ ok: true, id: contactId });

    const after = await readContact(contactId);
    expect(after).not.toBeNull();
    expect(after?.deleted_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(after).toMatchObject({
      updated_by: DELETER,
      updated_at: after?.deleted_at,
      version: before.version + 1,
      created_by: before.created_by,
      created_at: before.created_at,
    });
    // 所属会社は変えない
    expect(await readCompany(companyId)).toEqual(companyBefore);
    expect(await data.getContactDetail(contactId)).toBeNull();
  });

  it("取次設定の行は消さない（DB設計 3.2）", async () => {
    const { contactId } = await setUp();
    await data.deleteContact(contactId, 1, DELETER);
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM contact_transfer_settings WHERE contact_id = ?")
      .bind(contactId)
      .first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("版が違えば削除せず「競合」を返す（DB設計 7）", async () => {
    const { contactId } = await setUp();
    const before = await readContact(contactId);
    expect(await data.deleteContact(contactId, 2, DELETER)).toEqual({ ok: false, reason: "conflict" });
    expect(await readContact(contactId)).toEqual(before);
  });

  it("削除済み・無い担当者は「対象なし」", async () => {
    const { contactId } = await setUp();
    await data.deleteContact(contactId, 1, DELETER);
    expect(await data.deleteContact(contactId, 2, DELETER)).toEqual({ ok: false, reason: "notfound" });
    expect(await data.deleteContact(999999, 1, DELETER)).toEqual({ ok: false, reason: "notfound" });
  });
});

describe("S-07 担当者の削除（D1 版）", () => {
  it("氏名を入力して確定すると削除され、更新者がログインユーザーになり、会社詳細に戻る（AC-DEL-08）", async () => {
    const { companyId, contactId } = await setUp();
    const res = await post(`/contacts/${contactId}/delete`, { version: "1", confirm_text: "削除 一郎" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(`/companies/${companyId}?done=deleted`);

    const after = await readContact(contactId);
    expect(after?.deleted_at).not.toBeNull();
    expect(after).toMatchObject({ updated_by: DELETER, updated_at: after?.deleted_at });
  });

  it("確認画面を開いた後に他の人が更新していたら、削除せず競合を表示する", async () => {
    const { contactId } = await setUp();
    await env.DB.prepare("UPDATE contacts SET version = version + 1 WHERE id = ?").bind(contactId).run();

    const res = await post(`/contacts/${contactId}/delete`, { version: "1", confirm_text: "削除 一郎" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("他の人が先に更新しました");
    expect((await readContact(contactId))?.deleted_at).toBeNull();
  });
});
