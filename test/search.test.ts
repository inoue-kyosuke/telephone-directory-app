// S-01 検索と S-00 共通ヘッダー（画面モック: 仮データ = seed/common の共通ダミーデータ）

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp, useMockData } from "../src/app.tsx";
import { createMockDataSource } from "../src/data/mock.ts";
import { parseSearchTerm, type SearchTerm } from "../src/domain/search.ts";

// 仮データの内容に依存するので、仮データ版（画面モック）のアプリで確かめる
const app = createApp(useMockData);
const BASE = "http://localhost:8787";

function get(path: string, userEmail = "uketsuke@example.test") {
  return app.request(`${BASE}${path}`, {}, { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: userEmail });
}

function term(q: string): SearchTerm {
  const parsed = parseSearchTerm(q);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.term;
}

describe("仮データでの検索（仕様書 5.5）", () => {
  const data = createMockDataSource(null);

  it("会社がヒットしたら、その会社の有効な担当者を全員出す", async () => {
    const result = await data.searchParties(term("みらい"), 1);
    const hit = result.companies.find((h) => h.company.id === 1);
    expect(hit?.contacts.map((c) => c.contact.id)).toEqual([1]);
    expect(hit?.showingAllContacts).toBe(true);
  });

  it("担当者だけがヒットしたら、その担当者だけを出して「すべて表示」の導線を出す", async () => {
    const result = await data.searchParties(term("やまおか"), 1);
    expect(result.companies).toHaveLength(1);
    expect(result.companies[0]?.contacts.map((c) => c.contact.id)).toEqual([2]);
    expect(result.companies[0]?.showingAllContacts).toBe(false);
  });

  it("電話番号が完全一致した会社を先頭にする", async () => {
    const result = await data.searchParties(term("03-0000-0002"), 1);
    expect(result.companies[0]?.company.id).toBe(2);
    expect(result.companies[0]?.phoneMatched).toBe(true);
  });

  it("削除済みの会社・担当者は出さない", async () => {
    const result = await data.searchParties(term("たそがれ"), 1);
    expect(result.totalCompanies).toBe(0);
    const contactOnly = await data.searchParties(term("さいとう"), 1);
    expect(contactOnly.companies.flatMap((h) => h.contacts.map((c) => c.contact.id))).not.toContain(47);
  });

  it("取次先ごとに会社設定・担当者設定・優先を返す（会社: 菊地つながない × 担当者: 菊地つなぐ）", async () => {
    const result = await data.searchParties(term("みやもと"), 1);
    const kikuchi = result.companies[0]?.contacts[0]?.transfer.find((t) => t.display_name === "菊地");
    expect(kikuchi).toMatchObject({ company_status: "block", contact_status: "connect", preferred_side: "contact" });
    // 削除済みの取次先（佐野）は出さない
    expect(result.companies[0]?.contacts[0]?.transfer.map((t) => t.display_name)).toEqual([
      "社長",
      "菊地",
      "益岡",
      "木村",
    ]);
  });

  it("1ページは20社", async () => {
    const result = await data.searchParties(term("かぶしき"), 1);
    expect(result.companies.length).toBeLessThanOrEqual(20);
    const all = await data.searchParties(term("03000"), 1);
    expect(all.totalPages).toBe(Math.ceil(all.totalCompanies / 20));
  });
});

describe("S-01 検索画面", () => {
  it("初めて開いたときは検索欄だけを出す", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('name="q"');
    expect(html).not.toContain("社が見つかりました");
  });

  it("検索結果に取次可否と「優先」を出す", async () => {
    const html = await (await get("/?q=%E3%81%BF%E3%82%84%E3%82%82%E3%81%A8")).text(); // みやもと
    expect(html).toContain("宮本 健一");
    expect(html).toContain("優先");
    expect(html).toContain("つながない");
  });

  it("短すぎる検索語は、検索せずにメッセージを出す", async () => {
    const html = await (await get("/?q=%E3%81%BF")).text(); // み
    expect(html).toContain("検索語は2文字以上で入力してください");
  });

  it("該当なしなら、検索語を引き継いだ新規登録への導線を出す", async () => {
    const html = await (await get("/?q=%E3%81%AA%E3%81%84%E3%81%AA%E3%81%84")).text(); // ないない
    expect(html).toContain("該当する会社・担当者はありません");
    expect(html).toContain("/companies/new?q=%E3%81%AA%E3%81%84%E3%81%AA%E3%81%84");
  });

  it("?_mock=empty で0件の状態を表示できる", async () => {
    const html = await (await get("/?q=%E3%81%BF%E3%82%89%E3%81%84&_mock=empty")).text(); // みらい
    expect(html).toContain("該当する会社・担当者はありません");
  });

  it("名前に含まれる HTML タグ風の文字列は、そのまま文字として表示する", async () => {
    const html = await (await get("/?q=%E3%81%99%E3%81%8F%E3%82%8A%E3%81%B7%E3%81%A8")).text(); // すくりぷと
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;株式会社");
    expect(html).not.toContain("<script>alert(1)</script>");
  });
});

describe("S-00 共通ヘッダー", () => {
  it("取次先に対応するユーザーには、自分宛ての未対処の件数を出す", async () => {
    const html = await (await get("/", "KIKUCHI@example.test")).text();
    expect(html).toContain("自分宛ての未対処");
    expect(html).toContain("/memos?addressee=2&amp;handled=unhandled");
  });

  it("取次先に対応しないユーザーには件数を出さない", async () => {
    const html = await (await get("/", "uketsuke@example.test")).text();
    expect(html).not.toContain("自分宛ての未対処");
  });

  it("削除済みの取次先のメールアドレスでは件数を出さない", async () => {
    const html = await (await get("/", "sano@example.test")).text();
    expect(html).not.toContain("自分宛ての未対処");
  });
});
