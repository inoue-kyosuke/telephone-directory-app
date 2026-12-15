// D1 版データ源: 会社・担当者の検索（仕様書 5.5、DB設計 4.1・4.2）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import { normalizeText, parseSearchTerm, type SearchTerm } from "../src/domain/search.ts";
import type { SearchResultPage } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);

beforeEach(() => seedCommonData());

function term(q: string): SearchTerm {
  const parsed = parseSearchTerm(q);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.term;
}

const search = (q: string) => data.searchParties(term(q), 1);
const companyIds = (r: SearchResultPage) => r.companies.map((h) => h.company.id);

/** テストの中で会社を D1 に入れる（正規化カラムは保存時と同じ normalizeText で作る） */
async function insertCompany(name: string | null, nameKana: string, phone: string | null): Promise<number> {
  const row = await env.DB.prepare(
    `INSERT INTO companies (name, name_kana, phone, name_norm, kana_norm, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, 'test@example.test', 'test@example.test') RETURNING id`,
  )
    .bind(name, nameKana, phone, name === null ? null : normalizeText(name), normalizeText(nameKana))
    .first<{ id: number }>();
  if (!row) throw new Error("会社を入れられませんでした");
  return row.id;
}

async function insertContact(companyId: number, name: string | null, nameKana: string, phone: string) {
  const row = await env.DB.prepare(
    `INSERT INTO contacts (company_id, name, name_kana, phone, name_norm, kana_norm, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, 'test@example.test', 'test@example.test') RETURNING id`,
  )
    .bind(companyId, name, nameKana, phone, name === null ? null : normalizeText(name), normalizeText(nameKana))
    .first<{ id: number }>();
  if (!row) throw new Error("担当者を入れられませんでした");
  return row.id;
}

describe("searchParties", () => {
  it("登録済みの電話番号で検索すると、該当担当者と所属会社と、取次先ごとの設定・「優先」が出る（AC-SRCH-01）", async () => {
    const result = await search("0300000001");
    expect(companyIds(result)).toEqual([1]);
    const hit = result.companies[0];
    expect(hit?.company.name).toBe("株式会社みらい求人");
    expect(hit?.phoneMatched).toBe(true);
    expect(hit?.contacts.map((c) => c.contact.name)).toEqual(["佐藤 美咲"]);
    // 会社1: 社長=つなぐ、菊地=つながない。担当者は未設定なので会社側が「優先」
    expect(hit?.contacts[0]?.transfer.slice(0, 2)).toEqual([
      {
        target_id: 1,
        display_name: "社長",
        company_status: "connect",
        contact_status: "unset",
        preferred_side: "company",
      },
      {
        target_id: 2,
        display_name: "菊地",
        company_status: "block",
        contact_status: "unset",
        preferred_side: "company",
      },
    ]);
    expect(hit?.companyTransfer.map((t) => t.company_status)).toEqual(["connect", "block", "unset", "unset"]);
  });

  it("担当者の電話番号で検索すると、所属会社の下にその担当者が出る（AC-SRCH-01）", async () => {
    // 会社2（DP-06）の担当者2: 会社=社長つなぐ・菊地未設定、担当者=社長つなぐ・菊地つながない
    const result = await search("09000000002");
    expect(companyIds(result)).toEqual([2]);
    const hit = result.companies[0];
    expect(hit?.phoneMatched).toBe(true);
    expect(hit?.contacts.map((c) => c.contact.id)).toEqual([2]);
    expect(hit?.showingAllContacts).toBe(false);
    expect(hit?.contacts[0]?.transfer.find((t) => t.display_name === "菊地")).toMatchObject({
      company_status: "unset",
      contact_status: "block",
      preferred_side: "contact",
    });
  });

  it("会社名の部分一致で見つかる（AC-SRCH-03）", async () => {
    const id = await insertCompany("テスト商事", "てすとしょうじ", null);
    expect(companyIds(await search("商事"))).toContain(id);
  });

  it("よみがなはカタカナでもひらがなでも同じ会社が見つかる（AC-SRCH-04）", async () => {
    const id = await insertCompany("テスト商事", "てすとしょうじ", null);
    expect(companyIds(await search("テストショウジ"))).toEqual([id]);
    expect(companyIds(await search("てすとしょうじ"))).toEqual([id]);
  });

  it("氏名の空白のゆれ（なし・半角・全角）に関係なく担当者が見つかる（AC-SRCH-05）", async () => {
    const companyId = await insertCompany("テスト商事", "てすとしょうじ", null);
    const contactId = await insertContact(companyId, "山田 太郎", "やまだ たろう", "0300000099");
    for (const q of ["山田太郎", "山田 太郎", "山田　太郎"]) {
      const result = await search(q);
      expect(
        result.companies.flatMap((h) => h.contacts.map((c) => c.contact.id)),
        q,
      ).toEqual([contactId]);
    }
  });

  it("同名の別会社は別項目としてすべて出て、よみがな・電話番号・担当者で区別できる（AC-SRCH-06）", async () => {
    // DP-07: 「株式会社上村アーク工房」が2社（会社10・11）
    const result = await search("上村アーク工房");
    const hits = result.companies.filter((h) => h.company.name === "株式会社上村アーク工房");
    expect(hits.map((h) => h.company.id).sort()).toEqual([10, 11]);
    const [a, b] = hits;
    expect(a?.company.name_kana).not.toBe(b?.company.name_kana);
    expect(a?.company.phone).not.toBe(b?.company.phone);
    expect(a?.contacts.map((c) => c.contact.id)).not.toEqual(b?.contacts.map((c) => c.contact.id));
  });

  it("削除済みの会社は、その会社名で検索しても出ない（AC-SRCH-09）", async () => {
    // 会社27「株式会社たそがれ商会」は削除済み
    expect((await search("たそがれ商会")).totalCompanies).toBe(0);
    expect((await search("0300000027")).totalCompanies).toBe(0);
  });

  it("削除済みの担当者は出さない", async () => {
    // 担当者47（会社3、斎藤 光）は削除済み
    expect((await search("さいとう")).companies.flatMap((h) => h.contacts.map((c) => c.contact.id))).not.toContain(47);
    const all = await search("あおばしょうじ");
    expect(all.companies[0]?.contacts.map((c) => c.contact.id)).not.toContain(47);
  });

  it("会社の電話番号で検索すると、会社と配下の担当者が出る（AC-CT-15）", async () => {
    const id = await insertCompany("テスト商事", "てすとしょうじ", "0300000100");
    const a = await insertContact(id, "山田 太郎", "やまだ たろう", "09011112222");
    const b = await insertContact(id, "青木 花子", "あおき はなこ", "09033334444");
    const result = await search("0300000100");
    expect(companyIds(result)).toEqual([id]);
    expect(result.companies[0]?.contacts.map((c) => c.contact.id)).toEqual([b, a]);
    expect(result.companies[0]?.showingAllContacts).toBe(true);
  });

  it("検索語の % や _ はワイルドカードにしない", async () => {
    expect((await search("%%")).totalCompanies).toBe(0);
    expect((await search("__")).totalCompanies).toBe(0);
    const id = await insertCompany("100%商事", "ひゃくぱーせんとしょうじ", null);
    expect(companyIds(await search("0%商"))).toEqual([id]);
  });

  it("1ページ20社で、会社を単位にページを分ける（仕様書 5.5）", async () => {
    const first = await data.searchParties(term("株式会社"), 1);
    expect(first.totalCompanies).toBeGreaterThan(20);
    expect(first.companies).toHaveLength(20);
    expect(first.totalPages).toBe(Math.ceil(first.totalCompanies / 20));
    const second = await data.searchParties(term("株式会社"), 2);
    expect(second.page).toBe(2);
    expect(companyIds(second).some((id) => companyIds(first).includes(id))).toBe(false);
    // 範囲外のページは最後のページにする
    expect((await data.searchParties(term("株式会社"), 99)).page).toBe(first.totalPages);
  });
});
