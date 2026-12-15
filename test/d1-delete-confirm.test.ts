// D1 版のアプリ: 削除の確認（入力の照合・人数・件数）（仕様書 5.3、9.7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "a@example.test" };

beforeEach(() => seedCommonData());

async function get(path: string) {
  const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, localEnv);
  expect(res.status).toBe(200);
  return res.text();
}

const post = (path: string, form: Record<string, string>, htmx = false) =>
  app.request(
    `${BASE}${path}`,
    {
      method: "POST",
      body: new URLSearchParams(form),
      headers: { Origin: BASE, ...(htmx ? { "HX-Request": "true" } : {}) },
    },
    localEnv,
  );

type Table = "companies" | "contacts" | "call_memos" | "transfer_targets";
const deletedAt = async (table: Table, id: number) =>
  (await env.DB.prepare(`SELECT deleted_at FROM ${table} WHERE id = ?`).bind(id).first<{ deleted_at: string | null }>())
    ?.deleted_at;

/** 登録して、リダイレクト先の ID を返す */
async function create(path: "/companies" | "/contacts" | "/memos", form: Record<string, string>) {
  const res = await post(path, form);
  expect(res.status).toBe(303);
  const id = (
    await env.DB.prepare(`SELECT id FROM ${path === "/memos" ? "call_memos" : path.slice(1)} WHERE request_token = ?`)
      .bind(form.request_token)
      .first<{ id: number }>()
  )?.id;
  if (!id) throw new Error(`${path} に登録できませんでした`);
  return id;
}

const createCompany = (name: string, name_kana: string, token: string) =>
  create("/companies", { name, name_kana, request_token: token });

const createContact = (company_id: number, name: string, phone: string, token: string) =>
  create("/contacts", {
    company_id: String(company_id),
    name,
    name_kana: "やまだ たろう",
    phone,
    request_token: token,
  });

/** 確定を送り、入力が一致しないとして保存しないことを確かめる */
async function expectMismatch(path: string, confirm_text: string, table: Table, id: number) {
  const res = await post(path, { version: "1", confirm_text });
  expect(res.status).toBe(422);
  expect(await res.text()).toContain("入力が一致しません");
  expect(await deletedAt(table, id)).toBeNull();
}

async function expectDeleted(path: string, confirm_text: string, table: Table, id: number) {
  const res = await post(path, { version: "1", confirm_text });
  expect(res.status).toBe(303);
  expect(await deletedAt(table, id)).not.toBeNull();
}

describe("削除の確認（D1 版のアプリ）", () => {
  it("会社の削除は会社名の入力を求め、一致するまで確定できない（AC-DEL-01）", async () => {
    const id = await createCompany("テスト商事", "てすとしょうじ", "t-del-01");
    const page = await get(`/companies/${id}/delete`);
    expect(page).toContain("確認のため、会社名「テスト商事」を入力してください");
    expect(page).toContain('name="confirm_text"');

    for (const wrong of ["", "テスト", "テスト商事株式会社"]) {
      await expectMismatch(`/companies/${id}/delete`, wrong, "companies", id);
    }
    await expectDeleted(`/companies/${id}/delete`, "テスト商事", "companies", id);
  });

  it("担当者名の照合は空白のゆれ（なし・全角）を許し、別の名前では確定できない（AC-DEL-10）", async () => {
    const noSpace = await createContact(1, "山田 太郎", "09099990001", "t-del-10-a");
    const fullWidth = await createContact(1, "山田 太郎", "09099990002", "t-del-10-b");
    expect(await get(`/contacts/${noSpace}/delete`)).toContain("確認のため、担当者名「山田 太郎」を入力してください");

    await expectMismatch(`/contacts/${noSpace}/delete`, "山田 次郎", "contacts", noSpace);
    await expectDeleted(`/contacts/${noSpace}/delete`, "山田太郎", "contacts", noSpace);

    await expectMismatch(`/contacts/${fullWidth}/delete`, "山田 次郎", "contacts", fullWidth);
    await expectDeleted(`/contacts/${fullWidth}/delete`, "山田　太郎", "contacts", fullWidth);
  });

  it("取次メモ・取次先は「削除」の入力を求め、それ以外では確定できない（AC-DEL-13）", async () => {
    expect(await get("/memos/1/delete")).toContain("「削除」");
    await expectMismatch("/memos/1/delete", "けす", "call_memos", 1);
    await expectMismatch("/memos/1/delete", "", "call_memos", 1);
    await expectDeleted("/memos/1/delete", "削除", "call_memos", 1);

    expect(await get("/targets/4/delete")).toContain("「削除」");
    await expectMismatch("/targets/4/delete", "けす", "transfer_targets", 4);
    await expectDeleted("/targets/4/delete", "削除", "transfer_targets", 4);
  });

  it("会社の削除確認に、有効な担当者の人数だけを出す（AC-DEL-14）", async () => {
    const id = await createCompany("テスト商事", "てすとしょうじ", "t-del-14");
    await createContact(id, "山田 太郎", "09099990001", "t-del-14-a");
    await createContact(id, "鈴木 花子", "09099990002", "t-del-14-b");
    const removed = await createContact(id, "田中 一郎", "09099990003", "t-del-14-c");
    await expectDeleted(`/contacts/${removed}/delete`, "田中 一郎", "contacts", removed);

    const page = await get(`/companies/${id}/delete`);
    expect(page).toContain("所属する担当者 2 名も削除されます");
  });

  it("取次先の削除確認に未対処の取次メモの件数を出し、「削除」と入力すれば削除できる（AC-DEL-15）", async () => {
    // 木村宛てのメモを、未対処3件・対処済み1件にする
    await env.DB.prepare("UPDATE call_memos SET deleted_at = '2026-12-01T00:00:00Z' WHERE addressee_id = 4").run();
    const ids: number[] = [];
    for (const n of [1, 2, 3, 4]) {
      ids.push(
        await create("/memos", {
          caller_company_name: "テスト商事",
          received_at: `2026-11-0${n} 09:00`,
          purpose: "notify",
          addressee_id: "4",
          request_token: `t-del-15-${n}`,
        }),
      );
    }
    const handled = await post(`/memos/${ids[0]}/handled`, { version: "1", handled: "1" }, true);
    expect(handled.status).toBe(200);

    const page = await get("/targets/4/delete");
    expect(page).toContain("未対処の取次メモが 3 件あります");
    await expectDeleted("/targets/4/delete", "削除", "transfer_targets", 4);
  });
});
