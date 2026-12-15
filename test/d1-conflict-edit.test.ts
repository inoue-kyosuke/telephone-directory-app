// 編集と削除の競合（仕様書 5.0、9.9 AC-CONC-01・02・05、DB設計 4.7）を D1 版のアプリで確かめる
// 利用者 X が画面を開き（画面の版を読む）、その後に利用者 Y が同じ対象を保存し、最後に X が保存・確定する
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const X = "x@example.test";
const Y = "y@example.test";
const CONFLICT = "他の人が先に更新しました。画面を読み込み直してください";

beforeEach(() => seedCommonData());

const envFor = (user: string) => ({ ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user });

async function open(user: string, path: string) {
  const res = await app.request(`${BASE}${path}`, {}, envFor(user));
  expect(res.status, path).toBe(200);
  return res.text();
}

/** 画面のフォームに出ている版 */
async function versionOnScreen(user: string, path: string) {
  const version = (await open(user, path)).match(/name="version" value="(\d+)"/)?.[1];
  expect(version, path).toBeDefined();
  return version ?? "";
}

const post = (user: string, path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    envFor(user),
  );

const row = <T>(table: string, id: number) => env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first<T>();

type Row = { name: string | null; name_kana: string; phone: string | null; memo: string | null; version: number };

describe("会社の編集の競合（AC-CONC-01）", () => {
  it("X が編集画面を開いた後に Y が更新すると、X の保存は保存されず競合メッセージが出る", async () => {
    const company = await row<Row>("companies", 1);
    if (!company) throw new Error("会社1がありません");
    const form = { name: company.name ?? "", name_kana: company.name_kana, phone: company.phone ?? "" };

    const xVersion = await versionOnScreen(X, "/companies/1/edit");
    const yVersion = await versionOnScreen(Y, "/companies/1/edit");
    expect((await post(Y, "/companies/1", { ...form, version: yVersion, memo: "Y が保存" })).status).toBe(303);

    const res = await post(X, "/companies/1", { ...form, version: xVersion, memo: "X が保存" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain(CONFLICT);
    expect(await row<Row & { updated_by: string }>("companies", 1)).toMatchObject({
      memo: "Y が保存",
      updated_by: Y,
      version: company.version + 1,
    });
  });
});

describe("担当者・取次メモの編集の競合（AC-CONC-02）", () => {
  it("担当者: X が編集画面を開いた後に Y が更新すると、X の保存は保存されず競合メッセージが出る", async () => {
    const contact = await row<Row & { company_id: number }>("contacts", 1);
    if (!contact) throw new Error("担当者1がありません");
    const form = {
      company_id: String(contact.company_id),
      name: contact.name ?? "",
      name_kana: contact.name_kana,
      phone: contact.phone ?? "",
    };

    const xVersion = await versionOnScreen(X, "/contacts/1/edit");
    const yVersion = await versionOnScreen(Y, "/contacts/1/edit");
    expect((await post(Y, "/contacts/1", { ...form, version: yVersion, memo: "Y が保存" })).status).toBe(303);

    const res = await post(X, "/contacts/1", { ...form, version: xVersion, memo: "X が保存" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain(CONFLICT);
    expect(await row<Row & { updated_by: string }>("contacts", 1)).toMatchObject({
      memo: "Y が保存",
      updated_by: Y,
      version: contact.version + 1,
    });
  });

  it("取次メモ: X が編集画面を開いた後に Y が更新すると、X の保存は保存されず競合メッセージが出る", async () => {
    // メモ1（菊地宛て・担当者1 に紐付け・未対処）
    const form = {
      caller_company_name: "株式会社みらい求人",
      caller_name: "佐藤 美咲",
      caller_phone: "09000000001",
      received_at: "2026-11-02 09:15",
      purpose: "callback",
      addressee_id: "2",
      linked_contact_id: "1",
    };

    const xVersion = await versionOnScreen(X, "/memos/1/edit");
    const yVersion = await versionOnScreen(Y, "/memos/1/edit");
    expect((await post(Y, "/memos/1", { ...form, version: yVersion, memo: "Y が保存" })).status).toBe(303);

    const res = await post(X, "/memos/1", { ...form, version: xVersion, memo: "X が保存" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain(CONFLICT);
    expect(await row<{ memo: string; updated_by: string }>("call_memos", 1)).toMatchObject({
      memo: "Y が保存",
      updated_by: Y,
    });
  });
});

describe("削除の競合（AC-CONC-05）", () => {
  it("X が会社の削除確認画面を開いた後に Y が更新すると、X の削除の確定は削除されず競合メッセージが出る", async () => {
    const company = await row<Row & { deleted_at: string | null }>("companies", 1);
    if (!company?.name) throw new Error("会社1がありません");
    const activeContacts = async () =>
      (
        await env.DB.prepare("SELECT COUNT(*) AS n FROM contacts WHERE company_id = 1 AND deleted_at IS NULL").first<{
          n: number;
        }>()
      )?.n;
    const activeBefore = await activeContacts();
    expect(activeBefore).toBeGreaterThan(0);

    const xVersion = await versionOnScreen(X, "/companies/1/delete");
    const yVersion = await versionOnScreen(Y, "/companies/1/edit");
    const yForm = { name: company.name, name_kana: company.name_kana, phone: company.phone ?? "" };
    expect((await post(Y, "/companies/1", { ...yForm, version: yVersion, memo: "Y が保存" })).status).toBe(303);

    const res = await post(X, "/companies/1/delete", { version: xVersion, confirm_text: company.name });
    expect(res.status).not.toBe(303);
    expect(await res.text()).toContain(CONFLICT);
    expect(await row<Row & { deleted_at: string | null }>("companies", 1)).toMatchObject({
      deleted_at: null,
      memo: "Y が保存",
    });
    // 所属する担当者も削除されていない
    expect(await activeContacts()).toBe(activeBefore);
  });
});
