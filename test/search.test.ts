// S-01 検索の仮データ版（画面モック: 仮データ = seed/common の共通ダミーデータ）

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createMockDataSource, mockDataSourceFor } from "../src/data/mock.ts";
import { parseSearchTerm, type SearchTerm } from "../src/domain/search.ts";

// 画面モックの状態の切り替え（?_mock=）は仮データ版にしかないので、仮データ版で確かめる
const app = createApp(mockDataSourceFor);

const BASE = "http://localhost:8787";

function get(path: string) {
  return app.request(`${BASE}${path}`, {}, { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" });
}

function term(q: string): SearchTerm {
  const parsed = parseSearchTerm(q);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.term;
}

// 会社ヒット時の展開・担当者のみヒット・完全一致を先頭・1ページ20社は D1 版で確かめる（test/d1-search-results.test.ts）
describe("仮データでの検索（仕様書 5.5）", () => {
  const data = createMockDataSource(null);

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
});

// 検索画面・共通ヘッダーの表示は D1 版のアプリで確かめる（test/d1-search-screen.test.ts）
describe("S-01 検索画面（仮データ版のモックの状態）", () => {
  it("?_mock=empty で0件の状態を表示できる", async () => {
    const html = await (await get("/?q=%E3%81%BF%E3%82%89%E3%81%84&_mock=empty")).text(); // みらい
    expect(html).toContain("該当する会社・担当者はありません");
  });
});
