// D1 版データ源の会社・担当者の詳細とヘッダーの読み取り（Issue #14）を本物のローカル D1 で確かめる
// 取次先はマイグレーションの初期4名（社長・菊地・益岡・木村）を使う。
// D1 の中身はテストの間で消えないので、初期4名は変えない。削除済みの取次先・メモの宛先はテストの中で作る
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CompanyInput, ContactInput } from "../src/domain/forms.ts";
import type { TransferRow } from "../src/domain/types.ts";

const USER = "creator@example.test";
const ds = () => createD1DataSource(env.DB);

async function createCompany(fields: Partial<CompanyInput> = {}) {
  const input = { name: "架空商事", name_kana: "かくうしょうじ", phone: null, memo: null, ...fields };
  const result = await ds().createCompany(input, crypto.randomUUID(), null, USER);
  if (!result.ok) throw new Error("会社を登録できなかった");
  return result.id;
}

async function createContact(companyId: number, fields: Partial<ContactInput> = {}) {
  const input = {
    company_id: companyId,
    name: "架空 太郎",
    name_kana: "かくう たろう",
    phone: "0300000001",
    memo: null,
    ...fields,
  };
  const result = await ds().createContact(input, crypto.randomUUID(), null, USER);
  if (!result.ok) throw new Error("担当者を登録できなかった");
  return result.id;
}

async function targetId(displayName: string) {
  const id = await env.DB.prepare("SELECT id FROM transfer_targets WHERE display_name = ?")
    .bind(displayName)
    .first<number>("id");
  if (id === null) throw new Error(`取次先が無い: ${displayName}`);
  return id;
}

async function setCompanySetting(companyId: number, target: string, status: "connect" | "block", by = USER) {
  await env.DB.prepare(
    `INSERT INTO company_transfer_settings (company_id, target_id, status, created_by, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, '2026-12-01T00:00:00Z')`,
  )
    .bind(companyId, await targetId(target), status, by, by)
    .run();
}

async function setContactSetting(contactId: number, target: string, status: "connect" | "block", by = USER) {
  await env.DB.prepare(
    `INSERT INTO contact_transfer_settings (contact_id, target_id, status, created_by, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, '2026-12-02T00:00:00Z')`,
  )
    .bind(contactId, await targetId(target), status, by, by)
    .run();
}

/** テストで作った取次先。他のテストの取次設定の表に出ないよう、テストの後で削除済みにする */
const addedTargets: number[] = [];
afterEach(async () => {
  for (const id of addedTargets.splice(0)) {
    await env.DB.prepare("UPDATE transfer_targets SET deleted_at = '2026-12-01T00:00:00Z' WHERE id = ?").bind(id).run();
  }
});

/** テスト専用の取次先を作る。並び順 0 なので、有効なら初期4名より前に出る */
async function addTarget(fields: { deleted?: boolean } = {}) {
  const key = crypto.randomUUID();
  const display_name = `取次先-${key.slice(0, 8)}`;
  const email = `target-${key}@example.test`;
  const id = await env.DB.prepare(
    `INSERT INTO transfer_targets (display_name, email, sort_order, deleted_at, created_by, updated_by)
     VALUES (?, ?, 0, ?, 'system', 'system') RETURNING id`,
  )
    .bind(display_name, email, fields.deleted ? "2026-12-01T00:00:00Z" : null)
    .first<number>("id");
  if (id === null) throw new Error("取次先を作れなかった");
  addedTargets.push(id);
  return { id, display_name, email };
}

async function insertMemo(addresseeId: number, fields: { handled?: boolean; deleted?: boolean } = {}) {
  await env.DB.prepare(
    `INSERT INTO call_memos
       (caller_name, received_at, purpose, addressee_id, handled_at, handled_by, deleted_at, created_by, updated_by)
     VALUES ('架空 花子', '2026-12-01T00:00:00Z', 'notify', ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      addresseeId,
      fields.handled ? "2026-12-01T01:00:00Z" : null,
      fields.handled ? USER : null,
      fields.deleted ? "2026-12-01T02:00:00Z" : null,
      USER,
      USER,
    )
    .run();
}

const pick = (rows: TransferRow[]) =>
  rows.map(({ display_name, company_status, contact_status, preferred_side }) => ({
    display_name,
    company_status,
    contact_status,
    preferred_side,
  }));

describe("getHeader", () => {
  it("対応する取次先と、その宛先の有効な未対処の取次メモの件数を返す（メールアドレスの大文字小文字は区別しない）", async () => {
    const me = await addTarget();
    const other = await addTarget();
    await insertMemo(me.id);
    await insertMemo(me.id);
    await insertMemo(me.id, { handled: true });
    await insertMemo(me.id, { deleted: true });
    await insertMemo(other.id);

    const login = me.email.toUpperCase();
    expect(await ds().getHeader(login)).toEqual({
      userEmail: login,
      myTarget: { id: me.id, display_name: me.display_name },
      myUnhandledCount: 2,
    });
  });

  it("未対処が無ければ 0 件", async () => {
    const me = await addTarget();
    expect((await ds().getHeader(me.email)).myUnhandledCount).toBe(0);
  });

  it("対応する取次先が無い・削除済みなら myTarget と件数は null", async () => {
    expect(await ds().getHeader("uketsuke@example.test")).toEqual({
      userEmail: "uketsuke@example.test",
      myTarget: null,
      myUnhandledCount: null,
    });
    const deleted = await addTarget({ deleted: true });
    expect((await ds().getHeader(deleted.email)).myTarget).toBeNull();
  });
});

describe("getCompanyDetail", () => {
  it("会社・会社単位の取次設定（全取次先、行が無ければ未設定）・設定の最終更新を返す", async () => {
    const id = await createCompany();
    await setCompanySetting(id, "菊地", "connect", "setter@example.test");
    await setCompanySetting(id, "木村", "block");

    const detail = await ds().getCompanyDetail(id);
    expect(detail?.company).toMatchObject({ id, name: "架空商事", name_kana: "かくうしょうじ", deleted_at: null });
    expect(pick(detail?.transfer ?? [])).toEqual([
      { display_name: "社長", company_status: "unset", contact_status: "unset", preferred_side: null },
      { display_name: "菊地", company_status: "connect", contact_status: "unset", preferred_side: "company" },
      { display_name: "益岡", company_status: "unset", contact_status: "unset", preferred_side: null },
      { display_name: "木村", company_status: "block", contact_status: "unset", preferred_side: "company" },
    ]);
    expect(detail?.settingUpdates).toEqual([
      { target_id: await targetId("菊地"), updated_by: "setter@example.test", updated_at: "2026-12-01T00:00:00Z" },
      { target_id: await targetId("木村"), updated_by: USER, updated_at: "2026-12-01T00:00:00Z" },
    ]);
  });

  it("所属する有効な担当者をよみがな順に、担当者ごとの取次設定と「優先」付きで返す", async () => {
    const id = await createCompany();
    await setCompanySetting(id, "菊地", "connect");
    await setCompanySetting(id, "益岡", "block");
    const b = await createContact(id, { name: "架空 次郎", name_kana: "かくう じろう" });
    const a = await createContact(id, { name: "架空 一郎", name_kana: "かくう いちろう" });
    const gone = await createContact(id, { name_kana: "かくう さぶろう" });
    await ds().deleteContact(gone, 1, USER);
    await setContactSetting(a, "菊地", "block");
    await setContactSetting(a, "社長", "connect");

    const detail = await ds().getCompanyDetail(id);
    expect(detail?.contacts.map((c) => c.contact.id)).toEqual([a, b]);
    expect(pick(detail?.contacts[0]?.transfer ?? [])).toEqual([
      { display_name: "社長", company_status: "unset", contact_status: "connect", preferred_side: "contact" },
      { display_name: "菊地", company_status: "connect", contact_status: "block", preferred_side: "contact" },
      { display_name: "益岡", company_status: "block", contact_status: "unset", preferred_side: "company" },
      { display_name: "木村", company_status: "unset", contact_status: "unset", preferred_side: null },
    ]);
    expect(pick(detail?.contacts[1]?.transfer ?? []).map((r) => r.preferred_side)).toEqual([
      null,
      "company",
      "company",
      null,
    ]);
  });

  it("削除済みの取次先は取次設定の表にも最終更新にも出ない", async () => {
    const id = await createCompany();
    const deleted = await addTarget({ deleted: true });
    await setCompanySetting(id, deleted.display_name, "connect");

    const detail = await ds().getCompanyDetail(id);
    expect(detail?.transfer.map((r) => r.display_name)).toEqual(["社長", "菊地", "益岡", "木村"]);
    expect(detail?.settingUpdates).toEqual([]);
  });

  it("削除済み・存在しない会社は null", async () => {
    const id = await createCompany();
    await ds().deleteCompany(id, 1, USER);
    expect(await ds().getCompanyDetail(id)).toBeNull();
    expect(await ds().getCompanyDetail(999999)).toBeNull();
  });
});

describe("getContactDetail", () => {
  it("担当者・所属会社・会社設定と担当者設定・担当者単位の設定の最終更新を返す", async () => {
    const companyId = await createCompany();
    const id = await createContact(companyId);
    await setCompanySetting(companyId, "菊地", "connect");
    await setContactSetting(id, "益岡", "block", "setter@example.test");

    const detail = await ds().getContactDetail(id);
    expect(detail?.contact).toMatchObject({ id, company_id: companyId, name: "架空 太郎", phone: "0300000001" });
    expect(detail?.company).toMatchObject({ id: companyId, name: "架空商事" });
    expect(pick(detail?.transfer ?? [])).toEqual([
      { display_name: "社長", company_status: "unset", contact_status: "unset", preferred_side: null },
      { display_name: "菊地", company_status: "connect", contact_status: "unset", preferred_side: "company" },
      { display_name: "益岡", company_status: "unset", contact_status: "block", preferred_side: "contact" },
      { display_name: "木村", company_status: "unset", contact_status: "unset", preferred_side: null },
    ]);
    expect(detail?.settingUpdates).toEqual([
      { target_id: await targetId("益岡"), updated_by: "setter@example.test", updated_at: "2026-12-02T00:00:00Z" },
    ]);
  });

  it("削除済み・存在しない担当者は null", async () => {
    const companyId = await createCompany();
    const id = await createContact(companyId);
    await ds().deleteContact(id, 1, USER);
    expect(await ds().getContactDetail(id)).toBeNull();
    expect(await ds().getContactDetail(999999)).toBeNull();
  });
});

describe("listCompanyOptions", () => {
  it("有効な会社だけを、よみがな順に「会社名（よみがな）」で返す。会社名が無ければよみがなだけ", async () => {
    const b = await createCompany({ name: "架空物産", name_kana: "かくうぶっさん" });
    const a = await createCompany({ name: null, name_kana: "あいうえおしょうかい" });
    const gone = await createCompany({ name: "削除済み商事", name_kana: "さくじょずみしょうじ" });
    await ds().deleteCompany(gone, 1, USER);

    // 他のテストで登録した会社も入るので、このテストの会社だけを見る
    const options = (await ds().listCompanyOptions()).filter((o) => [a, b, gone].includes(o.id));
    expect(options).toEqual([
      { id: a, label: "あいうえおしょうかい" },
      { id: b, label: "架空物産（かくうぶっさん）" },
    ]);
  });
});
