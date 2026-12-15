// D1 版データ源と画面: 取次メモの編集（仕様書 5.6.2、5.7、DB設計 4.5・4.6・7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { formatJst } from "../src/domain/format.ts";
import type { MemoInput } from "../src/domain/forms.ts";
import type { CallMemo } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const EDITOR = "b@example.test";

beforeEach(() => seedCommonData());

const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: EDITOR };
const get = (path: string) => app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, localEnv);
const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const memoRow = (id: number) => env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(id).first<CallMemo>();

const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** メモ1（菊地宛て・担当者1 に紐付け・未対処）の編集フォームの値 */
const memo1Form = {
  version: "1",
  caller_company_name: "株式会社みらい求人",
  caller_name: "佐藤 美咲",
  caller_phone: "09000000001",
  received_at: "2026-11-02 09:15",
  purpose: "callback",
  addressee_id: "2",
  linked_contact_id: "1",
};

/** メモ1 をもとにした保存する値 */
const input = (over: Partial<MemoInput> = {}): MemoInput => ({
  caller_company_name: "株式会社みらい求人",
  caller_name: "佐藤 美咲",
  caller_phone: "09000000001",
  received_at: "2026-11-02T00:15:00Z",
  purpose: "callback",
  message: null,
  memo: null,
  addressee_id: 2,
  linked_contact_id: 1,
  linked_company_id: null,
  ...over,
});

describe("取次メモの編集（D1 版のアプリ）", () => {
  it("受電日時を 2026-11-05 09:30 に変えて保存すると、一覧・編集画面にその日時が出る（AC-MEMO-29）", async () => {
    const res = await post("/memos/1", { ...memo1Form, received_at: "2026-11-05 09:30" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/memos/1/edit?done=saved");
    expect((await memoRow(1))?.received_at).toBe("2026-11-05T00:30:00Z");

    const edit = await (await get("/memos/1/edit")).text();
    expect(edit).toMatch(/name="received_at"[^>]*value="2026-11-05T09:30"/);

    const list = await (await get("/memos?addressee=2&handled=all&keyword=佐藤")).text();
    const row = list.slice(list.indexOf('id="memo-1"'), list.indexOf("</li>", list.indexOf('id="memo-1"')));
    expect(row).toContain("2026-11-05 09:30");
  });

  it("編集画面に作成者・作成日時・更新者・更新日時が出て、編集すると更新者・更新日時が変わる（AC-AUD-01 の取次メモ）", async () => {
    const before = await memoRow(1);
    if (!before) throw new Error("メモ1 がありません");
    const page = text(await (await get("/memos/1/edit")).text());
    expect(page).toContain(`作成 ${formatJst(before.created_at)} ${before.created_by}`);
    expect(page).toContain(`更新 ${formatJst(before.updated_at)} ${before.updated_by}`);

    await post("/memos/1", { ...memo1Form, memo: "編集しました" });
    const after = await memoRow(1);
    expect(after).toMatchObject({ memo: "編集しました", updated_by: EDITOR, version: 2 });
    expect(after?.created_by).toBe(before.created_by);
    expect(after?.created_at).toBe(before.created_at);
    expect(after?.updated_at).not.toBe(before.updated_at);

    const edited = text(await (await get("/memos/1/edit")).text());
    expect(edited).toContain(`作成 ${formatJst(before.created_at)} ${before.created_by}`);
    expect(edited).toContain(`更新 ${formatJst(after?.updated_at ?? "")} ${EDITOR}`);
  });

  it("画面を開いた後に他の人が更新していたら、保存せず「他の人が先に更新しました」（DB設計 7）", async () => {
    await post("/memos/1", { ...memo1Form, memo: "先に保存" });
    const res = await post("/memos/1", { ...memo1Form, memo: "後から保存" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("他の人が先に更新しました");
    expect((await memoRow(1))?.memo).toBe("先に保存");
  });
});

describe("updateMemo", () => {
  it("対処済みのまま編集しても、対処日時・対処者は変えない（DB設計 4.6）", async () => {
    // メモ2 は対処済み（kikuchi@example.test）
    const before = await memoRow(2);
    const result = await data.updateMemo(
      2,
      1,
      input({
        caller_company_name: "株式会社さくら物産",
        caller_name: "中村 大輔",
        linked_contact_id: 8,
        memo: "追記",
      }),
      EDITOR,
    );
    expect(result).toEqual({ ok: true, id: 2 });
    expect(await memoRow(2)).toMatchObject({
      memo: "追記",
      handled_at: before?.handled_at,
      handled_by: "kikuchi@example.test",
      updated_by: EDITOR,
      version: 2,
    });
  });

  it("宛先を変えない編集なら、削除済みの取次先のまま保存できる。削除済みの取次先へは付け替えられない（DB設計 4.5）", async () => {
    // メモ36 は削除済みの取次先（佐野=5）宛て
    const memo36 = input({
      caller_company_name: "株式会社こだま運輸",
      caller_name: "上田 健",
      caller_phone: "09000000022",
      addressee_id: 5,
      linked_contact_id: 22,
    });
    expect(await data.updateMemo(36, 1, memo36, EDITOR)).toEqual({ ok: true, id: 36 });
    expect((await memoRow(36))?.addressee_id).toBe(5);

    expect(await data.updateMemo(1, 1, input({ addressee_id: 5 }), EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect((await memoRow(1))?.addressee_id).toBe(2);
  });

  it("紐付け先が削除済みでも、紐付けを変えなければ保存できる。削除済みの相手へは新たに紐付けられない（仕様書 5.6.1）", async () => {
    // メモ30 は削除済みの担当者43 に紐付いている
    const memo30 = input({
      caller_company_name: "株式会社たそがれ商会",
      caller_name: "村上 進",
      caller_phone: "09000000043",
      purpose: "message",
      message: "伝言を直しました",
      linked_contact_id: 43,
    });
    expect(await data.updateMemo(30, 1, memo30, EDITOR)).toEqual({ ok: true, id: 30 });
    expect(await memoRow(30)).toMatchObject({ linked_contact_id: 43, message: "伝言を直しました" });

    expect(await data.updateMemo(1, 1, input({ linked_contact_id: 43 }), EDITOR)).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect((await memoRow(1))?.linked_contact_id).toBe(1);
  });

  it("担当者を紐付けたら会社の紐付けは持たない（DB設計 4.5）", async () => {
    // メモ5 は会社16 に紐付いている。担当者1 に付け替える
    await data.updateMemo(
      5,
      1,
      input({ purpose: "notify", linked_contact_id: 1, linked_company_id: 16, memo: null }),
      EDITOR,
    );
    expect(await memoRow(5)).toMatchObject({ linked_contact_id: 1, linked_company_id: null });
  });

  it("削除済み・無い取次メモは「対象なし」、版が違えば「競合」", async () => {
    expect(await data.updateMemo(42, 1, input(), EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await data.updateMemo(9999, 1, input(), EDITOR)).toEqual({ ok: false, reason: "notfound" });
    expect(await data.updateMemo(1, 9, input(), EDITOR)).toEqual({ ok: false, reason: "conflict" });
  });
});
