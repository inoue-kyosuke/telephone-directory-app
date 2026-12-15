// D1 版のアプリ: 未登録の相手の取次メモから会社・担当者を登録して紐付ける（仕様書 4.2、5.6.1）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CallMemo } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const USER = "uketsuke@example.test";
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

const inputValue = (html: string, name: string) =>
  html.match(new RegExp(`name="${name}"[^>]*value="([^"]*)"`))?.[1] ?? null;

/** 未登録の相手（架空の会社・氏名・電話番号）の取次メモを登録し、その ID を返す */
async function createUnregisteredMemo(token: string, receivedAt: string) {
  const res = await post("/memos", {
    caller_company_name: "テスト商事",
    caller_name: "山田 太郎",
    caller_phone: "09099990001",
    received_at: receivedAt,
    purpose: "callback",
    addressee_id: "2",
    request_token: token,
  });
  expect(res.status).toBe(303);
  const row = await env.DB.prepare("SELECT id FROM call_memos WHERE request_token = ?")
    .bind(token)
    .first<{ id: number }>();
  if (!row) throw new Error("取次メモが保存されていません");
  return row.id;
}

describe("未登録の相手の事後登録と紐付け（D1 版のアプリ）", () => {
  it("メモから会社・担当者を登録すると入力が引き継がれ、そのメモ1件だけが登録した担当者に紐付く（AC-MEMO-16）", async () => {
    const memoId = await createUnregisteredMemo("t-16", "2026-11-05 09:30");
    // 同じ電話番号の別のメモ
    const otherId = await createUnregisteredMemo("t-16-other", "2026-11-06 10:00");

    // 編集画面に「担当者として登録」「会社として登録」がある
    const edit = await get(`/memos/${memoId}/edit`);
    expect(edit).toContain("未登録の相手です");
    expect(edit).toContain(`href="/contacts/new?from_memo=${memoId}"`);
    expect(edit).toContain(`href="/companies/new?from_memo=${memoId}"`);

    // 会社の登録画面: 会社名・電話番号を引き継ぐ
    const companyForm = await get(`/companies/new?from_memo=${memoId}`);
    expect(inputValue(companyForm, "name")).toBe("テスト商事");
    expect(inputValue(companyForm, "phone")).toBe("09099990001");
    expect(inputValue(companyForm, "from_memo")).toBe(String(memoId));

    const companyRes = await post("/companies", {
      name: "テスト商事",
      name_kana: "てすとしょうじ",
      phone: "09099990001",
      from_memo: String(memoId),
      request_token: inputValue(companyForm, "request_token") ?? "t-16-co",
    });
    expect(companyRes.status).toBe(303);
    const companyId = Number(companyRes.headers.get("Location")?.match(/^\/companies\/(\d+)/)?.[1]);
    expect(companyId).toBeGreaterThan(0);
    // 会社だけを登録した時点では、メモは会社に紐付く
    expect(await memoRow(memoId)).toMatchObject({ linked_company_id: companyId, linked_contact_id: null });

    // 担当者の登録画面: 氏名・電話番号を引き継ぎ、会社名が一致する登録した会社を選んでおく
    const contactForm = await get(`/contacts/new?from_memo=${memoId}`);
    expect(inputValue(contactForm, "name")).toBe("山田 太郎");
    expect(inputValue(contactForm, "phone")).toBe("09099990001");
    expect(contactForm).toMatch(new RegExp(`<option value="${companyId}" selected="">テスト商事`));

    const contactRes = await post("/contacts", {
      company_id: String(companyId),
      name: "山田 太郎",
      name_kana: "やまだ たろう",
      phone: "09099990001",
      from_memo: String(memoId),
      request_token: inputValue(contactForm, "request_token") ?? "t-16-ct",
    });
    expect(contactRes.status).toBe(303);
    const contactId = Number(contactRes.headers.get("Location")?.match(/^\/contacts\/(\d+)/)?.[1]);
    expect(contactId).toBeGreaterThan(0);

    // そのメモは登録した担当者に紐付く（紐付けは担当者だけ）。相手情報は変わらない
    expect(await memoRow(memoId)).toMatchObject({
      linked_contact_id: contactId,
      linked_company_id: null,
      caller_company_name: "テスト商事",
      caller_name: "山田 太郎",
      caller_phone: "09099990001",
      updated_by: USER,
    });
    // 同じ電話番号の別のメモは紐付かない
    expect(await memoRow(otherId)).toMatchObject({ linked_contact_id: null, linked_company_id: null, version: 1 });

    // 紐付いたので、編集画面に未登録の相手の登録は出ない
    const linkedEdit = await get(`/memos/${memoId}/edit`);
    expect(linkedEdit).not.toContain("未登録の相手です");
    expect(linkedEdit).toContain(`name="linked_contact_id" value="${contactId}"`);
  });
});
