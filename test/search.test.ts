// S-01 検索: 削除済みを出さないことと、取次先ごとの設定・「優先」を D1 版のデータ源で確かめる（仕様書 5.5）
// （仮データ版で確かめていたものを D1 版に移した）

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import { parseSearchTerm, type SearchTerm } from "../src/domain/search.ts";
import { seedCommonData } from "./seed.ts";

beforeEach(() => seedCommonData());

function term(q: string): SearchTerm {
  const parsed = parseSearchTerm(q);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.term;
}

// 会社ヒット時の展開・担当者のみヒット・完全一致を先頭・1ページ20社は test/d1-search-results.test.ts
describe("共通ダミーデータでの検索（D1 版）", () => {
  const data = createD1DataSource(env.DB);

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
