// D1 版データ源と画面: 担当者の編集（仕様書 5.2.2、5.7、DB設計 3.1・4.2・7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { formatJst } from "../src/domain/format.ts";
import type { ContactInput } from "../src/domain/forms.ts";
import type { Contact } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
// 重複の判定（findContactDuplicates）は #72 で D1 版にする。それまでは「重複なし」に差し替える
const app = createApp((c) => ({
  ...createD1DataSource(c.env.DB),
  findContactDuplicates: async () => ({ blocked: null, warnings: [] }),
}));
const BASE = "http://localhost:8787";
const EDITOR = "a@example.test";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: EDITOR };

beforeEach(() => seedCommonData());

const get = (path: string) => app.request(`${BASE}${path}`, {}, localEnv);
const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const readContact = (id: number) => env.DB.prepare("SELECT * FROM contacts WHERE id = ?").bind(id).first<Contact>();

async function contact(id: number): Promise<Contact> {
  const row = await readContact(id);
  if (!row) throw new Error(`担当者${id}がありません`);
  return row;
}

const input = (ct: Contact, over: Partial<ContactInput> = {}): ContactInput => ({
  company_id: ct.company_id,
  name: ct.name,
  name_kana: ct.name_kana,
  phone: ct.phone,
  memo: ct.memo,
  ...over,
});

const form = (ct: Contact, over: Record<string, string> = {}) => ({
  version: String(ct.version),
  company_id: String(ct.company_id),
  name: ct.name ?? "",
  name_kana: ct.name_kana,
  phone: ct.phone,
  memo: ct.memo ?? "",
  ...over,
});

describe("updateContact", () => {
  it("入力どおりに更新し、正規化カラムを計算し直し、版を+1する。作成者・作成日時は変えない", async () => {
    const before = await contact(1);
    const result = await data.updateContact(
      1,
      before.version,
      input(before, { name: null, name_kana: "サトウ ミサキ", phone: "0300000099", memo: "メモ" }),
      EDITOR,
    );
    expect(result).toEqual({ ok: true, id: 1 });
    const after = await contact(1);
    expect(after).toMatchObject({
      name: null,
      name_norm: null,
      name_kana: "サトウ ミサキ",
      kana_norm: "さとうみさき",
      phone: "0300000099",
      memo: "メモ",
      version: before.version + 1,
      updated_by: EDITOR,
      created_by: before.created_by,
      created_at: before.created_at,
    });
    expect(Date.parse(after.updated_at)).toBeGreaterThan(Date.parse(before.updated_at));
  });

  it("版が違えば更新せず「競合」を返す（DB設計 7）", async () => {
    const before = await contact(1);
    expect(await data.updateContact(1, before.version + 1, input(before, { memo: "x" }), EDITOR)).toEqual({
      ok: false,
      reason: "conflict",
    });
    expect(await contact(1)).toEqual(before);
  });

  it("削除済み・無い担当者は「対象なし」", async () => {
    const deleted = await contact(47);
    expect(await data.updateContact(47, deleted.version, input(deleted), EDITOR)).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(await data.updateContact(9999, 1, input(deleted), EDITOR)).toEqual({ ok: false, reason: "notfound" });
  });

  it("所属会社が削除済み・無いなら更新せず「対象なし」（DB設計 4.2）", async () => {
    const before = await contact(1);
    for (const companyId of [27, 9999]) {
      expect(await data.updateContact(1, before.version, input(before, { company_id: companyId }), EDITOR)).toEqual({
        ok: false,
        reason: "notfound",
      });
    }
    expect(await contact(1)).toEqual(before);
  });
});

describe("S-04 担当者の編集（D1 版）", () => {
  it("電話番号を 03-0000-0002 に編集すると保存せず、エラーを出し、元の値が維持される（AC-CT-11）", async () => {
    const before = await contact(1);
    const res = await post("/contacts/1", form(before, { phone: "03-0000-0002" }));
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain("電話番号は半角数字のみ(ハイフンなし)で入力してください");
    expect(html).toContain('value="03-0000-0002"');
    expect(await contact(1)).toEqual(before);
  });

  it("編集して保存すると、担当者詳細の更新者・更新日時が変わる（AC-AUD-01 の担当者）", async () => {
    const before = await contact(1);
    const page = await (await get("/contacts/1")).text();
    expect(page).toContain(`${formatJst(before.created_at)} ${before.created_by}`);
    expect(page).toContain(`${formatJst(before.updated_at)} ${before.updated_by}`);

    const res = await post("/contacts/1", form(before, { memo: "午後は不在" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/contacts/1?done=saved");

    const after = await contact(1);
    expect(after).toMatchObject({ memo: "午後は不在", updated_by: EDITOR, created_by: before.created_by });
    const html = await (await get("/contacts/1")).text();
    expect(html).toContain(`${formatJst(after.created_at)} ${before.created_by}`);
    expect(html).toContain(`${formatJst(after.updated_at)} ${EDITOR}`);
  });
});
