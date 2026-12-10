// D1 版データ源の会社・担当者の検索（Issue #16）を本物のローカル D1 で確かめる。結果はモック版と同じ。
// D1 の中身はテストの間で消えないので、検索語にかかる名前・よみがな・電話番号はテストごとに別の値にする
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CompanyInput, ContactInput } from "../src/domain/forms.ts";
import { parseSearchTerm, SEARCH_PAGE_SIZE, type SearchTerm } from "../src/domain/search.ts";

const USER = "creator@example.test";
const ds = () => createD1DataSource(env.DB);

const KANA = "あいうえおかきくけこさしすせそたちつてと";
/** テストごとに別のよみがな（ひらがな8文字）。検索語にも使う */
const uniqueKana = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => KANA[n % KANA.length]).join("");
/** テストごとに別の電話番号の先頭（数字9桁）。他のテストの電話番号（0始まり）と重ならないよう 8 で始める */
const uniqueDigits = () => `8${Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => n % 10).join("")}`;

function term(raw: string): SearchTerm {
  const parsed = parseSearchTerm(raw);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.term;
}

async function createCompany(fields: Partial<CompanyInput> = {}) {
  const input = { name: null, name_kana: uniqueKana(), phone: null, memo: null, ...fields };
  const result = await ds().createCompany(input, crypto.randomUUID(), null, USER);
  if (!result.ok) throw new Error("会社を登録できなかった");
  return result.id;
}

async function createContact(companyId: number, fields: Partial<ContactInput> = {}) {
  const input = { company_id: companyId, name: null, name_kana: uniqueKana(), phone: "0300000000", memo: null };
  const result = await ds().createContact({ ...input, ...fields }, crypto.randomUUID(), null, USER);
  if (!result.ok) throw new Error("担当者を登録できなかった");
  return result.id;
}

describe("searchParties: 文字の検索語", () => {
  it("会社名・会社のよみがなの部分一致で会社がヒットし、所属する有効な担当者を全員（よみがな順）出す", async () => {
    const key = uniqueKana();
    const byName = await createCompany({ name: `架空${key}商事`, name_kana: `あ${uniqueKana()}` });
    const byKana = await createCompany({ name_kana: `い${key}しょうじ` });
    const b = await createContact(byName, { name_kana: "かくう じろう" });
    const a = await createContact(byName, { name_kana: "かくう いちろう" });
    const gone = await createContact(byName);
    await ds().deleteContact(gone, 1, USER);

    // 検索語はカタカナ・全角スペースを含めても正規化して比べる
    const katakana = key.replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
    const result = await ds().searchParties(term(`　${katakana}`), 1);
    expect(result.totalCompanies).toBe(2);
    expect(result.companies.map((c) => c.company.id)).toEqual([byName, byKana]);
    const [first] = result.companies;
    expect(first?.contacts.map((c) => c.contact.id)).toEqual([a, b]);
    expect(first?.showingAllContacts).toBe(true);
    expect(first?.phoneMatched).toBe(false);
  });

  it("担当者の氏名・よみがなだけがヒットしたら、その担当者だけを出し showingAllContacts は false", async () => {
    const key = uniqueKana();
    const companyId = await createCompany();
    const byName = await createContact(companyId, { name: `架空${key}` });
    const byKana = await createContact(companyId, { name_kana: `う${key}` });
    await createContact(companyId);

    const result = await ds().searchParties(term(key), 1);
    expect(result.companies).toHaveLength(1);
    const [hit] = result.companies;
    expect(hit?.company.id).toBe(companyId);
    expect(hit?.contacts.map((c) => c.contact.id).sort()).toEqual([byName, byKana].sort());
    expect(hit?.showingAllContacts).toBe(false);
  });

  it("会社と担当者の取次設定と「優先」を付ける", async () => {
    const key = uniqueKana();
    const companyId = await createCompany({ name_kana: key });
    const contactId = await createContact(companyId);
    const kikuchi = await env.DB.prepare("SELECT id FROM transfer_targets WHERE display_name = '菊地'").first<number>(
      "id",
    );
    await env.DB.prepare(
      "INSERT INTO company_transfer_settings (company_id, target_id, status, created_by, updated_by) VALUES (?, ?, 'connect', ?, ?)",
    )
      .bind(companyId, kikuchi, USER, USER)
      .run();
    await env.DB.prepare(
      "INSERT INTO contact_transfer_settings (contact_id, target_id, status, created_by, updated_by) VALUES (?, ?, 'block', ?, ?)",
    )
      .bind(contactId, kikuchi, USER, USER)
      .run();

    const [hit] = (await ds().searchParties(term(key), 1)).companies;
    const companyRow = hit?.companyTransfer.find((r) => r.target_id === kikuchi);
    expect(companyRow).toMatchObject({ company_status: "connect", contact_status: "unset", preferred_side: "company" });
    const contactRow = hit?.contacts[0]?.transfer.find((r) => r.target_id === kikuchi);
    expect(contactRow).toMatchObject({ company_status: "connect", contact_status: "block", preferred_side: "contact" });
    expect(hit?.companyTransfer.map((r) => r.display_name)).toEqual(
      expect.arrayContaining(["社長", "菊地", "益岡", "木村"]),
    );
  });

  it("検索語の % と _ は文字として扱う（どんな文字にも一致する記号にしない）", async () => {
    const key = uniqueKana();
    const companyId = await createCompany({ name: `架空${key}` });

    expect((await ds().searchParties(term(`空${key}`), 1)).companies.map((c) => c.company.id)).toEqual([companyId]);
    expect((await ds().searchParties(term(`_${key}`), 1)).totalCompanies).toBe(0);
    expect((await ds().searchParties(term(`%${key}`), 1)).totalCompanies).toBe(0);
  });

  it("削除済みの会社・担当者は出ない", async () => {
    const key = uniqueKana();
    const deletedCompany = await createCompany({ name_kana: key });
    await ds().deleteCompany(deletedCompany, 1, USER);
    const companyId = await createCompany();
    const deletedContact = await createContact(companyId, { name_kana: key });
    await ds().deleteContact(deletedContact, 1, USER);

    expect(await ds().searchParties(term(key), 1)).toEqual({
      companies: [],
      totalCompanies: 0,
      page: 1,
      totalPages: 1,
    });
  });
});

describe("searchParties: 数字の検索語", () => {
  it("会社・担当者の電話番号の部分一致。完全一致した会社を先頭に、同順位はよみがな順", async () => {
    const digits = uniqueDigits();
    const partialA = await createCompany({ name_kana: "あ", phone: `${digits}1111` });
    const partialB = await createCompany({ name_kana: "い", phone: `9${digits}2222` });
    const exactByContact = await createCompany({ name_kana: "う" });
    await createContact(exactByContact, { phone: digits });
    const exactByCompany = await createCompany({ name_kana: "え", phone: digits });

    const result = await ds().searchParties(term(digits), 1);
    expect(result.companies.map((c) => [c.company.id, c.phoneMatched])).toEqual([
      [exactByContact, true],
      [exactByCompany, true],
      [partialA, false],
      [partialB, false],
    ]);
  });

  it("担当者の電話番号だけがヒットした会社は、その担当者だけを出す", async () => {
    const digits = uniqueDigits();
    const companyId = await createCompany();
    const hit = await createContact(companyId, { phone: `${digits}99` });
    await createContact(companyId);

    const [company] = (await ds().searchParties(term(digits), 1)).companies;
    expect(company?.contacts.map((c) => c.contact.id)).toEqual([hit]);
    expect(company?.showingAllContacts).toBe(false);
    expect(company?.phoneMatched).toBe(false);
  });
});

describe("searchParties: ページ分け", () => {
  it(`1ページ ${SEARCH_PAGE_SIZE} 社。範囲外のページは最初・最後に丸める`, async () => {
    const key = uniqueKana();
    const ids: number[] = [];
    for (let i = 0; i < SEARCH_PAGE_SIZE + 1; i++) {
      // よみがな順 = 作った順になるよう、末尾に順番の文字を付ける
      ids.push(await createCompany({ name_kana: `${key}${KANA[Math.floor(i / 10)]}${KANA[i % 10]}` }));
    }

    const page1 = await ds().searchParties(term(key), 1);
    expect(page1.totalCompanies).toBe(SEARCH_PAGE_SIZE + 1);
    expect(page1.totalPages).toBe(2);
    expect(page1.companies.map((c) => c.company.id)).toEqual(ids.slice(0, SEARCH_PAGE_SIZE));

    const page2 = await ds().searchParties(term(key), 2);
    expect(page2.page).toBe(2);
    expect(page2.companies.map((c) => c.company.id)).toEqual(ids.slice(SEARCH_PAGE_SIZE));

    expect((await ds().searchParties(term(key), 99)).page).toBe(2);
    expect((await ds().searchParties(term(key), 0)).page).toBe(1);
  });
});
