// D1 版データ源と画面: 会社の登録（仕様書 5.2.1、5.6.1、5.7、DB設計 4.1・4.5・4.7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CompanyInput } from "../src/domain/forms.ts";
import { parseSearchTerm } from "../src/domain/search.ts";
import type { Company } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const USER = "uketsuke@example.test";

beforeEach(() => seedCommonData());

function post(path: string, form: Record<string, string>) {
  return app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: USER },
  );
}

function get(path: string) {
  return app.request(`${BASE}${path}`, {}, { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: USER });
}

const companyCount = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM companies").first<{ n: number }>())?.n;

const readCompany = (id: number) => env.DB.prepare("SELECT * FROM companies WHERE id = ?").bind(id).first<Company>();

const input = (over: Partial<CompanyInput> = {}): CompanyInput => ({
  name: "テスト商事",
  name_kana: "てすとしょうじ",
  phone: "0300000010",
  memo: null,
  ...over,
});

/** 保存した会社の ID を、リダイレクト先（/companies/:id?done=created）から読む */
function savedId(res: Response): number {
  expect(res.status).toBe(303);
  const match = res.headers.get("Location")?.match(/^\/companies\/(\d+)\?done=created$/);
  expect(match).not.toBeNull();
  return Number(match?.[1]);
}

describe("createCompany", () => {
  it("入力どおりに保存し、正規化カラム・作成者・更新者・日時・版を書く（DB設計 3.1・4.1）", async () => {
    const result = await data.createCompany(
      input({ name: " ＴＥＳＴ　商事", memo: "メモ" }),
      "token-1",
      null,
      "a@example.test",
    );
    expect(result.ok).toBe(true);
    const row = await readCompany(result.ok ? result.id : 0);
    expect(row).toMatchObject({
      name: " ＴＥＳＴ　商事",
      name_kana: "てすとしょうじ",
      phone: "0300000010",
      memo: "メモ",
      name_norm: "test商事",
      kana_norm: "てすとしょうじ",
      request_token: "token-1",
      version: 1,
      created_by: "a@example.test",
      updated_by: "a@example.test",
      deleted_at: null,
    });
    expect(row?.created_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(row?.updated_at).toBe(row?.created_at);
  });

  it("会社名・電話番号・メモが空なら NULL で保存する", async () => {
    const result = await data.createCompany(input({ name: null, phone: null }), "token-2", null, USER);
    const row = await readCompany(result.ok ? result.id : 0);
    expect(row).toMatchObject({ name: null, phone: null, memo: null, name_norm: null });
  });

  it("同じ request_token で2回登録しても1件だけ作り、同じ会社を返す（DB設計 4.7）", async () => {
    const before = await companyCount();
    const first = await data.createCompany(input(), "token-3", null, USER);
    const second = await data.createCompany(input(), "token-3", null, USER);
    expect(second).toEqual(first);
    expect(await companyCount()).toBe((before ?? 0) + 1);
  });

  it("取次メモから登録すると、そのメモ1件だけを会社に紐付ける（仕様書 5.6.1）", async () => {
    // 未登録の相手の取次メモを2件（同じ電話番号）
    const memo = (id: number) =>
      env.DB.prepare(
        `INSERT INTO call_memos (id, caller_company_name, caller_phone, received_at, purpose, addressee_id,
           created_by, updated_by) VALUES (?, 'テスト商事', '0300000010', '2026-12-01T00:00:00Z', 'callback', 2, ?, ?)`,
      ).bind(id, USER, USER);
    await env.DB.batch([memo(901), memo(902)]);

    const result = await data.createCompany(input(), "token-4", 901, "a@example.test");
    const id = result.ok ? result.id : 0;
    const linked = await env.DB.prepare(
      "SELECT id, linked_company_id, linked_contact_id, version, updated_by FROM call_memos WHERE id IN (901, 902) ORDER BY id",
    ).all();
    expect(linked.results).toEqual([
      { id: 901, linked_company_id: id, linked_contact_id: null, version: 2, updated_by: "a@example.test" },
      { id: 902, linked_company_id: null, linked_contact_id: null, version: 1, updated_by: USER },
    ]);

    // 二重送信の2回目ではメモを書き換えない
    await data.createCompany(input(), "token-4", 901, "b@example.test");
    const again = await env.DB.prepare("SELECT version, updated_by FROM call_memos WHERE id = 901").first();
    expect(again).toEqual({ version: 2, updated_by: "a@example.test" });
  });
});

describe("S-04 会社の登録（D1 版）", () => {
  it("登録すると保存され、検索に出て、全取次先が「未設定」（AC-CO-01・AC-RULE-01）", async () => {
    // 共通ダミーデータの会社10 が AC の電話番号 0300000010 を持ち、同じ電話番号の警告（AC-CO-11、#38）が出るため、
    // 重なっていない番号で登録する（test/d1-search.test.ts の AC-CT-15 と同じ）
    const id = savedId(
      await post("/companies", {
        name: "テスト商事",
        name_kana: "てすとしょうじ",
        phone: "0300000100",
        request_token: "t-co-01",
      }),
    );
    const parsed = parseSearchTerm("テスト商事");
    if (!parsed.ok) throw new Error(parsed.message);
    const found = (await data.searchParties(parsed.term, 1)).companies.find((c) => c.company.id === id);
    expect(found?.company.phone).toBe("0300000100");
    expect(found?.companyTransfer.map((t) => t.company_status)).toEqual(["unset", "unset", "unset", "unset"]);

    const detail = await data.getCompanyDetail(id);
    expect(detail?.transfer.every((t) => t.company_status === "unset")).toBe(true);
    expect(detail?.settingUpdates).toEqual([]);
  });

  it("よみがなが空なら保存せず、エラーを出し、ほかの入力値を保持する（AC-CO-02）", async () => {
    const before = await companyCount();
    const res = await post("/companies", {
      name: "テスト商事",
      name_kana: "",
      phone: "0300000010",
      request_token: "t-co-02",
    });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain("よみがなを入力してください");
    expect(html).toContain('value="テスト商事"');
    expect(html).toContain('value="0300000010"');
    expect(await companyCount()).toBe(before);
  });

  it("会社名が空でも保存でき、よみがなが表示名になる（AC-CO-08）", async () => {
    const id = savedId(await post("/companies", { name: "", name_kana: "てすとしょうじ", request_token: "t-co-08" }));
    expect((await readCompany(id))?.name).toBeNull();
    const html = await (await get(`/companies/${id}`)).text();
    expect(html).toContain("<title>てすとしょうじ | 電話取次</title>");
  });

  it("電話番号が空でも保存できる（AC-CO-09）", async () => {
    const id = savedId(
      await post("/companies", {
        name: "テスト商事",
        name_kana: "てすとしょうじ",
        phone: "",
        request_token: "t-co-09",
      }),
    );
    expect((await readCompany(id))?.phone).toBeNull();
  });

  it.each([
    ["03-0000-0010", "電話番号は半角数字のみ(ハイフンなし)で入力してください"],
    ["０３０００００００１０", "電話番号は半角数字のみ(ハイフンなし)で入力してください"],
    ["0300000000000010", "電話番号は15桁以内で入力してください"],
  ])("電話番号 %s は保存しない（AC-CO-10）", async (phone, message) => {
    const before = await companyCount();
    const res = await post("/companies", {
      name: "テスト商事",
      name_kana: "てすとしょうじ",
      phone,
      request_token: `t-co-10-${phone}`,
    });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain(message);
    expect(await companyCount()).toBe(before);
  });
});
