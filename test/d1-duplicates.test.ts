// D1 版データ源: 会社・担当者の重複の判定（仕様書 5.2.1・5.2.2 の暫定案、DB設計 4.1・4.2）
// 「案」の AC（AC-CO-06・11、AC-CT-09・10）としてのテストは #38。ここではデータ源の振る舞いを確かめる
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { createMockDataSource } from "../src/data/mock.ts";
import type { CompanyInput, ContactInput } from "../src/domain/forms.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
// 仮データ版は同じ共通ダミーデータから答えを作るので、同じ入力なら同じ結果になる
const mock = createMockDataSource(null);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const USER = "uketsuke@example.test";

beforeEach(() => seedCommonData());

const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: USER },
  );

const company = (over: Partial<CompanyInput> = {}): CompanyInput => ({
  name: "テスト商事",
  name_kana: "てすとしょうじ",
  phone: null,
  memo: null,
  ...over,
});

const contact = (over: Partial<ContactInput> = {}): ContactInput => ({
  company_id: 1,
  name: "山田 太郎",
  name_kana: "やまだ たろう",
  phone: "0300000999",
  memo: null,
  ...over,
});

describe("findCompanyDuplicates", () => {
  it("重複が無ければ警告しない", async () => {
    expect(await data.findCompanyDuplicates(company(), null)).toEqual([]);
  });

  it("会社名が同じ（全角半角・空白・英字の大小の違いを含む）有効な会社があると警告する", async () => {
    // 会社1: 株式会社みらい求人
    for (const name of ["株式会社みらい求人", "株式会社 みらい求人", "株式会社　みらい求人"]) {
      expect(await data.findCompanyDuplicates(company({ name }), null), name).toEqual([
        "同じ会社名の会社「株式会社みらい求人」が登録されています",
      ]);
    }
    await data.createCompany(company({ name: "ABC商事", name_kana: "えーびーしー" }), "t-abc", null, USER);
    expect(await data.findCompanyDuplicates(company({ name: "ａｂｃ 商事" }), null)).toEqual([
      "同じ会社名の会社「ABC商事」が登録されています",
    ]);
  });

  it("よみがなが同じ有効な会社があると警告する", async () => {
    expect(await data.findCompanyDuplicates(company({ name: null, name_kana: "みらい きゅうじん" }), null)).toEqual([
      "同じよみがなの会社「株式会社みらい求人」が登録されています",
    ]);
  });

  it("電話番号が同じ有効な会社があると警告し、電話番号が空なら比べない", async () => {
    expect(await data.findCompanyDuplicates(company({ phone: "0300000001" }), null)).toEqual([
      "同じ電話番号の会社「株式会社みらい求人」が登録されています",
    ]);
    // 電話番号が空の会社は共通ダミーデータにもある
    const { n } = (await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM companies WHERE phone IS NULL AND deleted_at IS NULL",
    ).first<{ n: number }>()) ?? { n: 0 };
    expect(n).toBeGreaterThan(0);
    expect(await data.findCompanyDuplicates(company({ phone: null }), null)).toEqual([]);
  });

  it("削除済みの会社・編集中の会社とは比べない", async () => {
    const deleted = await env.DB.prepare("SELECT name, name_kana, phone FROM companies WHERE id = 27").first<
      CompanyInput & { phone: string | null }
    >();
    if (!deleted) throw new Error("会社27がありません");
    expect(await data.findCompanyDuplicates(company({ ...deleted, memo: null }), null)).toEqual([]);
    expect(
      await data.findCompanyDuplicates(
        company({ name: "株式会社みらい求人", name_kana: "みらいきゅうじん", phone: "0300000001" }),
        1,
      ),
    ).toEqual([]);
  });

  it.each([
    ["株式会社みらい求人", "みらいきゅうじん", "0300000001", null],
    [null, "みらいきゅうじん", null, 1],
    ["テスト商事", "てすとしょうじ", "0300000010", null],
  ] as const)("仮データ版と同じ警告を返す（%s / %s / %s）", async (name, name_kana, phone, excludeId) => {
    const input = company({ name, name_kana, phone });
    expect(await data.findCompanyDuplicates(input, excludeId)).toEqual(
      await mock.findCompanyDuplicates(input, excludeId),
    );
  });
});

describe("findContactDuplicates", () => {
  it("重複が無ければ登録不可にも警告にもしない", async () => {
    expect(await data.findContactDuplicates(contact(), null)).toEqual({ blocked: null, warnings: [] });
  });

  it("同じ会社に（氏名かよみがなが同じ）かつ電話番号が同じ有効な担当者がいると登録不可", async () => {
    // 担当者1: 会社1・佐藤 美咲（さとう みさき）・09000000001
    const blocked = "同じ会社に同じ氏名・電話番号の担当者が登録済みです";
    const byName = await data.findContactDuplicates(
      contact({ name: "佐藤美咲", name_kana: "べつ", phone: "09000000001" }),
      null,
    );
    expect(byName.blocked).toBe(blocked);
    const byKana = await data.findContactDuplicates(
      contact({ name: null, name_kana: "サトウ ミサキ", phone: "09000000001" }),
      null,
    );
    expect(byKana.blocked).toBe(blocked);
    // 電話番号が違えば登録不可にしない
    expect((await data.findContactDuplicates(contact({ name: "佐藤美咲", phone: "09000009999" }), null)).blocked).toBe(
      null,
    );
    // 編集中の担当者自身とは比べない
    expect(
      await data.findContactDuplicates(
        contact({ name: "佐藤 美咲", name_kana: "さとう みさき", phone: "09000000001" }),
        1,
      ),
    ).toEqual({ blocked: null, warnings: [] });
  });

  it("別の会社に電話番号が同じ有効な担当者がいれば、登録不可にせず警告する", async () => {
    const result = await data.findContactDuplicates(
      contact({ company_id: 2, name: "佐藤 美咲", name_kana: "さとう みさき", phone: "09000000001" }),
      null,
    );
    expect(result).toEqual({
      blocked: null,
      warnings: ["同じ電話番号の担当者「佐藤 美咲（株式会社みらい求人）」が登録されています"],
    });
  });

  it("削除済みの担当者とは比べない", async () => {
    const deleted = await env.DB.prepare("SELECT company_id, name, name_kana, phone FROM contacts WHERE id = 47").first<
      Omit<ContactInput, "memo">
    >();
    if (!deleted) throw new Error("担当者47がありません");
    expect(await data.findContactDuplicates({ ...deleted, memo: null }, null)).toEqual({
      blocked: null,
      warnings: [],
    });
  });

  it.each([
    [1, "佐藤美咲", "さとう みさき", "09000000001", null],
    [2, null, "べつ", "09000000001", null],
    [1, "佐藤 美咲", "さとう みさき", "09000000001", 1],
  ] as const)("仮データ版と同じ結果を返す（会社%s / %s / %s / %s）", async (company_id, name, name_kana, phone, ex) => {
    const input = contact({ company_id, name, name_kana, phone });
    expect(await data.findContactDuplicates(input, ex)).toEqual(await mock.findContactDuplicates(input, ex));
  });
});

describe("S-04 の重複の確認（D1 版）", () => {
  it("会社: 警告を出して保存せず、「別の会社として登録する」を確認したら保存する", async () => {
    const form = { name: "株式会社みらい求人", name_kana: "みらいきゅうじん", request_token: "t-dup" };
    const warned = await post("/companies", form);
    expect(warned.status).toBe(422);
    expect(await warned.text()).toContain("別の会社として登録する");
    const saved = await post("/companies", { ...form, confirm_duplicate: "1" });
    expect(saved.status).toBe(303);
  });

  it("担当者: 同じ会社に同じ氏名・電話番号の担当者は登録しない", async () => {
    const res = await post("/contacts", {
      company_id: "1",
      name: "佐藤美咲",
      name_kana: "さとう みさき",
      phone: "09000000001",
      request_token: "t-dup-ct",
    });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("同じ会社に同じ氏名・電話番号の担当者が登録済みです");
  });
});
