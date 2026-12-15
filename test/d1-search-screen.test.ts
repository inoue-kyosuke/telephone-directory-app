// S-01 検索と S-00 共通ヘッダーを、D1 版のアプリ（共通ダミーデータ入り）で確かめる（仕様書 5.4.3、5.5、5.8.2）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";
import { type ShownSetting, transferKeysAfter } from "./transfer-html.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";

beforeEach(() => seedCommonData());

function get(path: string, userEmail = "uketsuke@example.test") {
  return app.request(`${BASE}${path}`, {}, { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: userEmail });
}

async function searchHtml(q: string) {
  const res = await get(`/?${new URLSearchParams({ q })}`);
  expect(res.status).toBe(200);
  return res.text();
}

const TARGETS = ["社長", "菊地", "益岡", "木村"];
const byTarget = (rows: ShownSetting[], target: string) => rows.find((r) => r.target === target);

describe("S-01 検索画面（D1 版）", () => {
  it("初めて開いたときは検索欄だけを出す", async () => {
    const html = await (await get("/")).text();
    expect(html).toContain('name="q"');
    expect(html).not.toContain("社が見つかりました");
  });

  it("電話番号で検索すると、担当者と所属会社と、取次先ごとの会社設定・担当者設定・「優先」が出る（AC-SRCH-01）", async () => {
    const html = await searchHtml("0300000001");
    expect(html).toContain("株式会社みらい求人");
    expect(html).toContain("佐藤 美咲");
    // 会社1: 社長=つなぐ・菊地=つながない。担当者1 は未設定なので会社側が「優先」
    expect(transferKeysAfter(html, 'href="/contacts/1"')).toEqual([
      { target: "社長", contact: "未設定", company: "つなぐ", preferred: "company" },
      { target: "菊地", contact: "未設定", company: "つながない", preferred: "company" },
      { target: "益岡", contact: "未設定", company: "未設定", preferred: null },
      { target: "木村", contact: "未設定", company: "未設定", preferred: null },
    ]);
  });

  it("会社の菊地=未設定・担当者の菊地=つながない → 両方が出て、担当者側に「優先」（AC-RULE-08）", async () => {
    const rows = transferKeysAfter(await searchHtml("やまおか"), 'href="/contacts/2"');
    expect(byTarget(rows, "菊地")).toEqual({
      target: "菊地",
      contact: "つながない",
      company: "未設定",
      preferred: "contact",
    });
  });

  it("会社の菊地=つなぐ・担当者の菊地=つながない → 両方が出て、担当者側に「優先」（AC-RULE-09・AC-RULE-17）", async () => {
    // 会社6（かえでシステム）: 菊地=つなぐ。担当者9（加藤 恵）: 菊地=つながない
    const rows = transferKeysAfter(await searchHtml("加藤 恵"), 'href="/contacts/9"');
    expect(byTarget(rows, "菊地")).toEqual({
      target: "菊地",
      contact: "つながない",
      company: "つなぐ",
      preferred: "contact",
    });
  });

  it("会社の菊地=つながない・担当者の菊地=つなぐ → 両方が出て、担当者側に「優先」（AC-RULE-10・AC-RULE-17）", async () => {
    // 会社29（ことのはデザイン）: 菊地=つながない。担当者49（宮本 健一）: 菊地=つなぐ
    const rows = transferKeysAfter(await searchHtml("みやもと"), 'href="/contacts/49"');
    expect(byTarget(rows, "菊地")).toEqual({
      target: "菊地",
      contact: "つなぐ",
      company: "つながない",
      preferred: "contact",
    });
  });

  it("DP-06 のダミーデータで、第3回の例どおりの設定が出る（AC-RULE-12）", async () => {
    // 会社: 菊地つながない/社長つなぐ
    const first = transferKeysAfter(await searchHtml("みらいきゅうじん"), 'href="/contacts/1"');
    expect(byTarget(first, "菊地")?.company).toBe("つながない");
    expect(byTarget(first, "社長")?.company).toBe("つなぐ");

    // 別会社: 菊地未設定/社長つなぐ。その担当者: 菊地つながない/社長つなぐ
    const second = transferKeysAfter(await searchHtml("ひかりきゃりあ"), 'href="/contacts/2"');
    expect(byTarget(second, "菊地")).toMatchObject({ company: "未設定", contact: "つながない" });
    expect(byTarget(second, "社長")).toMatchObject({ company: "つなぐ", contact: "つなぐ" });
  });

  it("取次先は社長・菊地・益岡・木村の4名で、「工事士com営業チーム」は出ない（AC-RULE-13）", async () => {
    const html = await searchHtml("0300000001");
    expect(transferKeysAfter(html, 'href="/contacts/1"').map((r) => r.target)).toEqual(TARGETS);
    expect(html).not.toContain("工事士com営業チーム");
    // 削除済みの取次先（佐野）も出さない
    expect(html).not.toContain("佐野");
  });

  it("未設定の会社・担当者は、空欄や別の言葉ではなく「未設定」と出る（AC-RULE-18）", async () => {
    // 会社7（ほしぞら印刷）と担当者10・11 は、どの取次先も未設定
    const html = await searchHtml("ほしぞらいんさつ");
    for (const id of [10, 11]) {
      expect(transferKeysAfter(html, `href="/contacts/${id}"`)).toEqual(
        TARGETS.map((target) => ({ target, contact: "未設定", company: "未設定", preferred: null })),
      );
    }
  });

  it("担当者のいない会社は、会社設定だけを出す（仕様書 5.4.3）", async () => {
    // テストの中で担当者のいない会社を入れる（name_norm は normalizeText("テスト商事") と同じ値）
    await env.DB.prepare(
      `INSERT INTO companies (id, name, name_kana, name_norm, kana_norm, created_by, updated_by)
       VALUES (900, 'テスト商事', 'てすとしょうじ', 'てすと商事', 'てすとしょうじ', 't@example.test', 't@example.test')`,
    ).run();
    await env.DB.prepare(
      "INSERT INTO company_transfer_settings (company_id, target_id, status, created_by, updated_by) VALUES (900, 2, 'block', 't@example.test', 't@example.test')",
    ).run();
    const rows = transferKeysAfter(await searchHtml("テスト商事"), 'href="/companies/900"');
    expect(byTarget(rows, "菊地")).toEqual({
      target: "菊地",
      contact: null,
      company: "つながない",
      preferred: "company",
    });
    expect(byTarget(rows, "社長")).toEqual({ target: "社長", contact: null, company: "未設定", preferred: null });
  });

  it("取次設定を持つ担当者が、電話番号・会社名・担当者名・よみがなのいずれでも該当し、設定・「優先」・「未設定」が出る（AC-UI-04）", async () => {
    // 担当者9（加藤 恵、会社6 かえでシステム）: 菊地=つながない・益岡=つなぐ。社長・木村は会社・担当者とも未設定
    for (const q of ["09000000009", "かえでシステム", "加藤 恵", "かとう めぐみ"]) {
      const rows = transferKeysAfter(await searchHtml(q), 'href="/contacts/9"');
      expect(rows, q).toEqual([
        { target: "社長", contact: "未設定", company: "未設定", preferred: null },
        { target: "菊地", contact: "つながない", company: "つなぐ", preferred: "contact" },
        { target: "益岡", contact: "つなぐ", company: "つながない", preferred: "contact" },
        { target: "木村", contact: "未設定", company: "未設定", preferred: null },
      ]);
    }
  });

  it("短すぎる検索語は、検索せずにメッセージを出す", async () => {
    expect(await searchHtml("み")).toContain("検索語は2文字以上で入力してください");
  });

  it("該当なしなら、検索語を引き継いだ新規登録への導線を出す", async () => {
    const html = await searchHtml("ないない");
    expect(html).toContain("該当する会社・担当者はありません");
    expect(html).toContain(`/companies/new?q=${encodeURIComponent("ないない")}`);
  });

  it("名前に含まれる HTML タグ風の文字列は、そのまま文字として表示する", async () => {
    const html = await searchHtml("すくりぷと");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;株式会社");
    expect(html).not.toContain("<script>alert(1)</script>");
  });
});

describe("S-00 共通ヘッダー（D1 版）", () => {
  it("取次先に対応するユーザーには、自分宛ての未対処の件数を出す", async () => {
    const html = await (await get("/", "KIKUCHI@example.test")).text();
    expect(html).toContain("自分宛ての未対処");
    expect(html).toContain("/memos?addressee=2&amp;handled=unhandled");
  });

  it("取次先に対応しないユーザーには件数を出さない", async () => {
    expect(await (await get("/")).text()).not.toContain("自分宛ての未対処");
  });

  it("削除済みの取次先のメールアドレスでは件数を出さない", async () => {
    expect(await (await get("/", "sano@example.test")).text()).not.toContain("自分宛ての未対処");
  });
});
