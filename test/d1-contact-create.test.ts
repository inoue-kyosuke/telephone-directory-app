// D1 版データ源と画面: 担当者の登録（仕様書 5.2.2、5.6.1、6.3、DB設計 4.2・4.5・4.7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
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
const USER = "uketsuke@example.test";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: USER };

const get = (path: string) => app.request(`${BASE}${path}`, {}, localEnv);
const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const contactCount = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM contacts").first<{ n: number }>())?.n;
const readContact = (id: number) => env.DB.prepare("SELECT * FROM contacts WHERE id = ?").bind(id).first<Contact>();

/** 会社「テスト商事」（AC-CT-01〜07 の前提） */
let companyId: number;

beforeEach(async () => {
  await seedCommonData();
  const created = await data.createCompany(
    { name: "テスト商事", name_kana: "てすとしょうじ", phone: "0300000010", memo: null },
    "t-company",
    null,
    USER,
  );
  if (!created.ok) throw new Error("会社を登録できませんでした");
  companyId = created.id;
});

const input = (over: Partial<ContactInput> = {}): ContactInput => ({
  company_id: companyId,
  name: "山田 太郎",
  name_kana: "やまだ たろう",
  phone: "0300000001",
  memo: null,
  ...over,
});

const form = (over: Record<string, string> = {}) => ({
  company_id: String(companyId),
  name: "山田 太郎",
  name_kana: "やまだ たろう",
  phone: "0300000001",
  request_token: `t-${Math.random()}`,
  ...over,
});

/** 保存した担当者の ID を、リダイレクト先（/contacts/:id?done=created）から読む */
function savedId(res: Response): number {
  expect(res.status).toBe(303);
  const match = res.headers.get("Location")?.match(/^\/contacts\/(\d+)\?done=created$/);
  expect(match).not.toBeNull();
  return Number(match?.[1]);
}

describe("listCompanyOptions", () => {
  it("有効な会社だけを、よみがな順に「会社名（よみがな）」で返す", async () => {
    const options = await data.listCompanyOptions();
    expect(options.find((o) => o.id === companyId)?.label).toBe("テスト商事（てすとしょうじ）");
    expect(options.some((o) => o.id === 27)).toBe(false); // 会社27 は削除済み
    const { results } = await env.DB.prepare(
      "SELECT id FROM companies WHERE deleted_at IS NULL ORDER BY kana_norm, id",
    ).all<{ id: number }>();
    expect(options.map((o) => o.id)).toEqual(results.map((r) => r.id));
  });

  it("会社名が空の会社は、よみがなだけを出す", async () => {
    const created = await data.createCompany(
      { name: null, name_kana: "なまえなし", phone: null, memo: null },
      "t-noname",
      null,
      USER,
    );
    const options = await data.listCompanyOptions();
    expect(options.find((o) => o.id === (created.ok ? created.id : 0))?.label).toBe("なまえなし");
  });
});

describe("createContact", () => {
  it("入力どおりに保存し、正規化カラム・作成者・更新者・日時・版を書く（DB設計 3.1・4.2）", async () => {
    const result = await data.createContact(input({ memo: "メモ" }), "token-1", null, "a@example.test");
    const row = await readContact(result.ok ? result.id : 0);
    expect(row).toMatchObject({
      company_id: companyId,
      name: "山田 太郎",
      name_norm: "山田太郎",
      name_kana: "やまだ たろう",
      kana_norm: "やまだたろう",
      phone: "0300000001",
      memo: "メモ",
      request_token: "token-1",
      version: 1,
      created_by: "a@example.test",
      updated_by: "a@example.test",
      deleted_at: null,
    });
    expect(row?.created_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(row?.updated_at).toBe(row?.created_at);
  });

  it("同じ request_token で2回登録しても1件だけ作り、同じ担当者を返す（DB設計 4.7）", async () => {
    const before = await contactCount();
    const first = await data.createContact(input(), "token-2", null, USER);
    expect(await data.createContact(input(), "token-2", null, USER)).toEqual(first);
    expect(await contactCount()).toBe((before ?? 0) + 1);
  });

  it("所属会社が削除済み・無いなら保存せず「対象なし」（DB設計 4.2）", async () => {
    const before = await contactCount();
    expect(await data.createContact(input({ company_id: 27 }), "token-3", null, USER)).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(await data.createContact(input({ company_id: 9999 }), "token-4", null, USER)).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(await contactCount()).toBe(before);
  });

  it("取次メモから登録すると、そのメモ1件だけを担当者に紐付け、会社の紐付けは外す（仕様書 5.6.1）", async () => {
    const memo = (id: number, linkedCompany: number | null) =>
      env.DB.prepare(
        `INSERT INTO call_memos (id, caller_name, caller_phone, received_at, purpose, addressee_id, linked_company_id,
           created_by, updated_by) VALUES (?, '山田 太郎', '0300000001', '2026-12-01T00:00:00Z', 'callback', 2, ?, ?, ?)`,
      ).bind(id, linkedCompany, USER, USER);
    await env.DB.batch([memo(901, companyId), memo(902, null)]);

    const result = await data.createContact(input(), "token-5", 901, "a@example.test");
    const { results } = await env.DB.prepare(
      "SELECT id, linked_contact_id, linked_company_id, version, updated_by FROM call_memos WHERE id IN (901, 902) ORDER BY id",
    ).all();
    expect(results).toEqual([
      {
        id: 901,
        linked_contact_id: result.ok ? result.id : -1,
        linked_company_id: null,
        version: 2,
        updated_by: "a@example.test",
      },
      { id: 902, linked_contact_id: null, linked_company_id: null, version: 1, updated_by: USER },
    ]);
  });

  it("所属会社が無くて登録しなかったときは、メモを紐付けない", async () => {
    await env.DB.prepare(
      `INSERT INTO call_memos (id, caller_phone, received_at, purpose, addressee_id, created_by, updated_by)
       VALUES (903, '0300000001', '2026-12-01T00:00:00Z', 'callback', 2, ?, ?)`,
    )
      .bind(USER, USER)
      .run();
    await data.createContact(input({ company_id: 27 }), "token-6", 903, USER);
    expect(await env.DB.prepare("SELECT linked_contact_id, version FROM call_memos WHERE id = 903").first()).toEqual({
      linked_contact_id: null,
      version: 1,
    });
  });
});

describe("S-04 担当者の登録（D1 版）", () => {
  it("登録すると保存され、電話番号が先頭の0を含めて表示される（AC-CT-01）", async () => {
    const id = savedId(await post("/contacts", form()));
    expect((await readContact(id))?.phone).toBe("0300000001");
    // 詳細は読み上げやすいよう空白で区切って出す（formatPhone）。区切りを除くと先頭の0を含めて同じ数字
    const html = await (await get(`/contacts/${id}`)).text();
    expect(html).toContain("山田 太郎");
    const shown = html.match(/<dd class="[^"]*\bphone\b[^"]*">([^<]*)<\/dd>/)?.[1];
    expect(shown?.replace(/ /g, "")).toBe("0300000001");
    // 編集画面には保存値がそのまま入る
    expect(await (await get(`/contacts/${id}/edit`)).text()).toContain('value="0300000001"');
  });

  it.each([
    ["03-0000-0001", "電話番号は半角数字のみ(ハイフンなし)で入力してください", "AC-CT-02"],
    ["０３０００００００１", "電話番号は半角数字のみ(ハイフンなし)で入力してください", "AC-CT-03"],
    ["0300000001a", "電話番号は半角数字のみ(ハイフンなし)で入力してください", "AC-CT-04"],
    ["030000 0001", "電話番号は半角数字のみ(ハイフンなし)で入力してください", "AC-CT-04"],
    ["0300000000000001", "電話番号は15桁以内で入力してください", "AC-CT-05"],
    ["", "電話番号を入力してください", "AC-CT-06"],
  ])("電話番号「%s」は保存せず「%s」を出し、入力値を保持する（%s）", async (phone, message) => {
    const before = await contactCount();
    const res = await post("/contacts", form({ phone }));
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain(message);
    expect(html).toContain('value="山田 太郎"');
    if (phone !== "") expect(html).toContain(`value="${phone}"`);
    expect(await contactCount()).toBe(before);
  });

  it("15桁の電話番号は保存する（AC-CT-05）", async () => {
    const id = savedId(await post("/contacts", form({ phone: "030000000000001" })));
    expect((await readContact(id))?.phone).toBe("030000000000001");
  });

  it("よみがなが空なら保存しない（AC-CT-07）", async () => {
    const before = await contactCount();
    const res = await post("/contacts", form({ name_kana: "" }));
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("よみがなを入力してください");
    expect(await contactCount()).toBe(before);
  });

  it("氏名が空でも保存でき、よみがなが表示名になる（AC-CT-16）", async () => {
    const id = savedId(await post("/contacts", form({ name: "" })));
    expect((await readContact(id))?.name).toBeNull();
    const html = await (await get(`/contacts/${id}`)).text();
    expect(html).toContain("<title>やまだ たろう | 電話取次</title>");
  });

  it("新規登録した担当者は、全取次先が「未設定」（AC-RULE-01 の担当者）", async () => {
    const id = savedId(await post("/contacts", form()));
    const detail = await data.getContactDetail(id);
    expect(detail?.transfer.map((t) => t.contact_status)).toEqual(["unset", "unset", "unset", "unset"]);
    expect(detail?.settingUpdates).toEqual([]);
  });

  it("登録画面の所属会社の選択肢は D1 の有効な会社", async () => {
    const html = await (await get(`/contacts/new?company_id=${companyId}`)).text();
    expect(html).toContain("テスト商事（てすとしょうじ）");
  });
});
