// D1 版データ源の重複の判定（Issue #15）を本物のローカル D1 で確かめる。判定と文言はモック版と同じ。
// D1 の中身はテストの間で消えないので、会社名・よみがな・電話番号はテストごとに別の値にする
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CompanyInput, ContactInput } from "../src/domain/forms.ts";

const USER = "creator@example.test";
const ds = () => createD1DataSource(env.DB);

const KANA = "あいうえおかきくけこさしすせそたちつてと";
/** テストごとに別のよみがな（ひらがな8文字） */
const uniqueKana = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => KANA[n % KANA.length]).join("");
/** テストごとに別の電話番号（数字11桁） */
const uniquePhone = () => `0${Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => n % 10).join("")}`;

async function createCompany(fields: Partial<CompanyInput> = {}) {
  const input = { name: null, name_kana: uniqueKana(), phone: null, memo: null, ...fields };
  const result = await ds().createCompany(input, crypto.randomUUID(), null, USER);
  if (!result.ok) throw new Error("会社を登録できなかった");
  return result.id;
}

async function createContact(companyId: number, fields: Partial<ContactInput> = {}) {
  const input = { company_id: companyId, name: null, name_kana: uniqueKana(), phone: uniquePhone(), memo: null };
  const result = await ds().createContact({ ...input, ...fields }, crypto.randomUUID(), null, USER);
  if (!result.ok) throw new Error("担当者を登録できなかった");
  return result.id;
}

const companyInput = (fields: Partial<CompanyInput>): CompanyInput => ({
  name: null,
  name_kana: uniqueKana(),
  phone: null,
  memo: null,
  ...fields,
});

const contactInput = (companyId: number, fields: Partial<ContactInput>): ContactInput => ({
  company_id: companyId,
  name: null,
  name_kana: uniqueKana(),
  phone: uniquePhone(),
  memo: null,
  ...fields,
});

describe("findCompanyDuplicates", () => {
  it("会社名が正規化して一致すれば「同じ会社名」、そうでなくよみがなが一致すれば「同じよみがな」", async () => {
    const name = `架空商事${uniqueKana()}`;
    const kana = uniqueKana();
    await createCompany({ name, name_kana: uniqueKana() });
    await createCompany({ name: `別の会社${uniqueKana()}`, name_kana: kana });

    // 全角スペース・カタカナを含めても正規化して比べる
    const warnings = await ds().findCompanyDuplicates(
      companyInput({ name: `　${name.replace("商事", " 商事")}`, name_kana: kana }),
      null,
    );
    expect(warnings).toEqual([
      `同じ会社名の会社「${name}」が登録されています`,
      expect.stringMatching(/^同じよみがなの会社「別の会社.+」が登録されています$/),
    ]);
  });

  it("会社名とよみがなの両方が一致する会社は「同じ会社名」の1件だけにする", async () => {
    const name = `架空商事${uniqueKana()}`;
    const kana = uniqueKana();
    await createCompany({ name, name_kana: kana });
    expect(await ds().findCompanyDuplicates(companyInput({ name, name_kana: kana }), null)).toEqual([
      `同じ会社名の会社「${name}」が登録されています`,
    ]);
  });

  it("電話番号が一致すれば「同じ電話番号」。会社名が無い会社はよみがなで表示する", async () => {
    const phone = uniquePhone();
    const kana = uniqueKana();
    await createCompany({ name_kana: kana, phone });
    expect(await ds().findCompanyDuplicates(companyInput({ phone }), null)).toEqual([
      `同じ電話番号の会社「${kana}」が登録されています`,
    ]);
  });

  it("会社名・電話番号が null の入力では、その項目では一致とみなさない", async () => {
    await createCompany({ name: null, phone: null });
    expect(await ds().findCompanyDuplicates(companyInput({ name: null, phone: null }), null)).toEqual([]);
  });

  it("削除済みの会社と、編集中の会社（excludeId）は判定に入らない", async () => {
    const phone = uniquePhone();
    const deleted = await createCompany({ phone });
    await ds().deleteCompany(deleted, 1, USER);
    const editing = await createCompany({ phone });

    expect(await ds().findCompanyDuplicates(companyInput({ phone }), editing)).toEqual([]);
  });
});

describe("findContactDuplicates", () => {
  it("同じ会社で（氏名 または よみがな）と電話番号が一致すれば登録不可", async () => {
    const companyId = await createCompany();
    const phone = uniquePhone();
    const name = `架空${uniqueKana()}`;
    const kana = uniqueKana();
    await createContact(companyId, { name, phone });
    await createContact(companyId, { name_kana: kana, phone });

    const blockedMessage = "同じ会社に同じ氏名・電話番号の担当者が登録済みです";
    // 氏名（正規化して比べる）と電話番号の一致
    expect((await ds().findContactDuplicates(contactInput(companyId, { name: ` ${name}`, phone }), null)).blocked).toBe(
      blockedMessage,
    );
    // よみがなと電話番号の一致
    expect((await ds().findContactDuplicates(contactInput(companyId, { name_kana: kana, phone }), null)).blocked).toBe(
      blockedMessage,
    );
  });

  it("氏名・よみがなが一致しても電話番号が違えば、また別の会社なら登録不可にしない", async () => {
    const companyId = await createCompany();
    const otherCompany = await createCompany();
    const phone = uniquePhone();
    const kana = uniqueKana();
    await createContact(companyId, { name_kana: kana, phone });

    expect(
      (await ds().findContactDuplicates(contactInput(companyId, { name_kana: kana, phone: uniquePhone() }), null))
        .blocked,
    ).toBeNull();
    expect(
      (await ds().findContactDuplicates(contactInput(otherCompany, { name_kana: kana, phone }), null)).blocked,
    ).toBeNull();
  });

  it("他の担当者（別会社を含む）と電話番号が一致すれば警告に「氏名（会社名）」を出す", async () => {
    const companyKana = uniqueKana();
    const companyId = await createCompany({ name: "架空商事", name_kana: companyKana });
    const otherCompany = await createCompany();
    const phone = uniquePhone();
    const kana = uniqueKana();
    await createContact(companyId, { name: "架空 太郎", phone });
    await createContact(otherCompany, { name_kana: kana, phone });

    const result = await ds().findContactDuplicates(contactInput(otherCompany, { phone }), null);
    expect(result.blocked).toBeNull();
    expect(result.warnings).toEqual([
      "同じ電話番号の担当者「架空 太郎（架空商事）」が登録されています",
      expect.stringMatching(new RegExp(`^同じ電話番号の担当者「${kana}（.+）」が登録されています$`)),
    ]);
  });

  it("削除済みの担当者と、編集中の担当者（excludeId）は判定に入らない", async () => {
    const companyId = await createCompany();
    const phone = uniquePhone();
    const kana = uniqueKana();
    const deleted = await createContact(companyId, { name_kana: kana, phone });
    await ds().deleteContact(deleted, 1, USER);
    const editing = await createContact(companyId, { name_kana: kana, phone });

    expect(await ds().findContactDuplicates(contactInput(companyId, { name_kana: kana, phone }), editing)).toEqual({
      blocked: null,
      warnings: [],
    });
  });
});
