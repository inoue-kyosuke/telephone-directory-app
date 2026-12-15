// D1 版のアプリ: 紐付け先が削除されたときの取次メモ（仕様書 5.3、5.6.1、DB設計 4.5）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CallMemo } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const USER = "b@example.test";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: USER };

beforeEach(() => seedCommonData());

async function get(path: string) {
  const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, localEnv);
  expect(res.status).toBe(200);
  return res.text();
}

const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const memoRow = (id: number) => env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(id).first<CallMemo>();

/** 一覧のそのメモの行 */
function listRow(html: string, id: number) {
  const start = html.indexOf(`id="memo-${id}"`);
  expect(start).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf("</li>", start));
}

/** 編集画面の相手情報の入力値 */
const callerValues = (html: string) =>
  ["caller_company_name", "caller_name", "caller_phone"].map(
    (name) => html.match(new RegExp(`name="${name}"[^>]*value="([^"]*)"`))?.[1] ?? "",
  );

describe("紐付け先が削除されたときの取次メモ（D1 版のアプリ）", () => {
  it("紐付け先の会社を削除しても、メモの相手情報の表示は変わらない（AC-MEMO-15）", async () => {
    // メモ5 は会社16（株式会社みなと建設）に紐付いている
    const listPath = "/memos?addressee=all&handled=all&keyword=みなと建設";
    const rowBefore = listRow(await get(listPath), 5);
    const editPageBefore = await get("/memos/5/edit");
    expect(editPageBefore).not.toContain("（削除済み）");
    const editBefore = callerValues(editPageBefore);
    expect(rowBefore).toContain("株式会社みなと建設");
    expect(editBefore).toEqual(["株式会社みなと建設", "", "0300000016"]);

    const deleted = await post("/companies/16/delete", { version: "1", confirm_text: "株式会社みなと建設" });
    expect(deleted.status).toBe(303);
    expect(
      (await env.DB.prepare("SELECT deleted_at FROM companies WHERE id = 16").first<{ deleted_at: string }>())
        ?.deleted_at,
    ).not.toBeNull();

    expect(listRow(await get(listPath), 5)).toBe(rowBefore);
    const edit = await get("/memos/5/edit");
    expect(callerValues(edit)).toEqual(editBefore);
    // 紐付けは残り、削除済みと分かる
    expect(edit).toContain('name="linked_company_id" value="16"');
    expect(edit).toContain("（削除済み）");
    expect(await memoRow(5)).toMatchObject({
      caller_company_name: "株式会社みなと建設",
      caller_phone: "0300000016",
      linked_company_id: 16,
    });
  });

  it("紐付け先の担当者を削除しても伝言を編集して保存でき、紐付けと相手情報の表示は変わらない（AC-MEMO-34）", async () => {
    // メモ1 は担当者1（佐藤 美咲）に紐付いている
    const deleted = await post("/contacts/1/delete", { version: "1", confirm_text: "佐藤 美咲" });
    expect(deleted.status).toBe(303);

    const editBefore = await get("/memos/1/edit");
    expect(editBefore).toContain('name="linked_contact_id" value="1"');
    expect(editBefore).toContain("（削除済み）");
    const valuesBefore = callerValues(editBefore);
    expect(valuesBefore).toEqual(["株式会社みらい求人", "佐藤 美咲", "09000000001"]);

    // 編集画面のフォームのまま、伝言だけ変えて保存する
    const res = await post("/memos/1", {
      version: "1",
      caller_company_name: "株式会社みらい求人",
      caller_name: "佐藤 美咲",
      caller_phone: "09000000001",
      received_at: "2026-11-02 09:15",
      purpose: "callback",
      message: "折り返しは午後に",
      addressee_id: "2",
      linked_contact_id: "1",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/memos/1/edit?done=saved");

    expect(await memoRow(1)).toMatchObject({
      message: "折り返しは午後に",
      linked_contact_id: 1,
      linked_company_id: null,
      caller_company_name: "株式会社みらい求人",
      caller_name: "佐藤 美咲",
      caller_phone: "09000000001",
      updated_by: USER,
      version: 2,
    });
    const editAfter = await get("/memos/1/edit");
    expect(callerValues(editAfter)).toEqual(valuesBefore);
    expect(editAfter).toContain('name="linked_contact_id" value="1"');
  });
});
