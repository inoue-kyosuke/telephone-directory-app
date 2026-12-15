// 会社の「案」の AC（入力ルール・重複の警告）を、D1 版のアプリ（共通ダミーデータ入り）で確かめる（仕様書 5.2.1、9.2）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { Company } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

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

/** 保存した会社の ID を、リダイレクト先（/companies/:id?done=created）から読む */
function savedId(res: Response): number {
  expect(res.status).toBe(303);
  const match = res.headers.get("Location")?.match(/^\/companies\/(\d+)\?done=created$/);
  expect(match).not.toBeNull();
  return Number(match?.[1]);
}

describe("会社の入力ルール（D1 版）", () => {
  it("会社名が101文字なら保存せず、エラーを出す（AC-CO-03）", async () => {
    const before = await companyCount();
    const res = await post("/companies", {
      name: "あ".repeat(101),
      name_kana: "てすとしょうじ",
      request_token: "t-co-03",
    });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("会社名は100文字以内で入力してください");
    expect(await companyCount()).toBe(before);
  });

  it("会社名が100文字なら保存する（AC-CO-03 の境界）", async () => {
    const id = savedId(
      await post("/companies", { name: "あ".repeat(100), name_kana: "てすとしょうじ", request_token: "t-co-03b" }),
    );
    expect((await readCompany(id))?.name).toBe("あ".repeat(100));
  });

  it("よみがなに英字があれば保存せず、エラーを出す（AC-CO-04）", async () => {
    const before = await companyCount();
    const res = await post("/companies", { name: "テスト商事", name_kana: "abc", request_token: "t-co-04" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("よみがなはひらがな・カタカナで入力してください");
    expect(await companyCount()).toBe(before);
  });

  it("カタカナのよみがなは、ひらがなにして保存し、表示する（AC-CO-05）", async () => {
    const id = savedId(await post("/companies", { name: "テスト商事", name_kana: "ミライ", request_token: "t-co-05" }));
    expect((await readCompany(id))?.name_kana).toBe("みらい");
    const html = await (await get(`/companies/${id}`)).text();
    expect(html).toContain("みらい");
    expect(html).not.toContain("ミライ");
  });
});

describe("会社の重複の警告（D1 版）", () => {
  const WARNED = "別の会社として登録する";

  /** 「テスト商事」（てすとしょうじ）を登録しておく */
  const registerTestShoji = async () =>
    savedId(await post("/companies", { name: "テスト商事", name_kana: "てすとしょうじ", request_token: "t-first" }));

  it.each([
    ["同じよみがな", { name: "テスト物産", name_kana: "てすとしょうじ" }],
    ["同名", { name: "テスト商事", name_kana: "べつのよみ" }],
    ["同名（全角半角・空白違い）", { name: "テスト　商事", name_kana: "べつのよみ" }],
    ["同名（半角カナ）", { name: "ﾃｽﾄ商事", name_kana: "べつのよみ" }],
  ])("%s なら警告し、確認しない限り保存しない。確認すれば2件目を保存する（AC-CO-06）", async (_, form) => {
    await registerTestShoji();
    const before = await companyCount();

    const warned = await post("/companies", { ...form, request_token: "t-second" });
    expect(warned.status).toBe(422);
    expect(await warned.text()).toContain(WARNED);
    expect(await companyCount()).toBe(before);

    const id = savedId(await post("/companies", { ...form, request_token: "t-second", confirm_duplicate: "1" }));
    expect(await companyCount()).toBe((before ?? 0) + 1);
    expect((await readCompany(id))?.name_kana).toBe(form.name_kana);
  });

  it("同じ電話番号の会社があれば警告し、確認したときだけ保存する（AC-CO-11）", async () => {
    // 共通ダミーデータの会社10 が電話番号 0300000010 を持つ
    const form = { name: "テスト商事", name_kana: "てすとしょうじ", phone: "0300000010", request_token: "t-co-11" };
    const before = await companyCount();

    const warned = await post("/companies", form);
    expect(warned.status).toBe(422);
    const html = await warned.text();
    expect(html).toContain("同じ電話番号の会社");
    expect(html).toContain(WARNED);
    expect(await companyCount()).toBe(before);

    const id = savedId(await post("/companies", { ...form, confirm_duplicate: "1" }));
    expect((await readCompany(id))?.phone).toBe("0300000010");
  });

  it("電話番号が空の会社どうしでは警告しない（AC-CO-11）", async () => {
    // 共通ダミーデータにも電話番号が空の有効な会社がある
    const { n } = (await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM companies WHERE phone IS NULL AND deleted_at IS NULL",
    ).first<{ n: number }>()) ?? { n: 0 };
    expect(n).toBeGreaterThan(0);

    savedId(await post("/companies", { name: "テスト商事", name_kana: "てすとしょうじ", request_token: "t-a" }));
    savedId(await post("/companies", { name: "べつの会社", name_kana: "べつのかいしゃ", request_token: "t-b" }));
  });
});
