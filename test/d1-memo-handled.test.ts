// D1 版データ源と画面: 取次メモの対処済みの切り替え（仕様書 5.6.2、DB設計 4.6・7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CallMemo, MemoFilter } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const USER = "a@example.test";

beforeEach(() => seedCommonData());

const postHandled = (id: number, form: Record<string, string>, user = USER) =>
  app.request(
    `${BASE}/memos/${id}/handled`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE, "HX-Request": "true" } },
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user },
  );

const memoRow = (id: number) => env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(id).first<CallMemo>();

/** 宛先=菊地の一覧に、そのメモがあるか（全ページを見る） */
async function listed(id: number, handled: MemoFilter["handled"]) {
  const filter: MemoFilter = { addressee: 2, handled, purpose: null, keyword: "" };
  const first = await data.listMemos(filter, 1);
  const pages = [first];
  for (let p = 2; p <= first.totalPages; p++) pages.push(await data.listMemos(filter, p));
  return pages.some((page) => page.items.some((i) => i.memo.id === id));
}

describe("対処済みの切り替え（D1 版のアプリ）", () => {
  it("対処済みにすると対処日時・対処者を記録し、未対処のみの一覧から消え、すべて・対処済みのみでは出る（AC-MEMO-12）", async () => {
    // メモ1 は菊地宛ての未対処
    expect(await listed(1, "unhandled")).toBe(true);
    const before = Date.now();

    const res = await postHandled(1, { version: "1", handled: "1" });
    expect(res.status).toBe(200);
    const html = await res.text();
    // 一覧からはその行だけを返す
    expect(html).toContain('id="memo-1"');
    expect(html).toContain("未対処に戻す");
    expect(html).toContain(USER);

    const row = await memoRow(1);
    expect(row).toMatchObject({ handled_by: USER, updated_by: USER, version: 2 });
    const handledAt = Date.parse(row?.handled_at ?? "");
    expect(row?.handled_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(handledAt).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000);
    expect(handledAt).toBeLessThanOrEqual(Date.now());
    expect(row?.updated_at).toBe(row?.handled_at);

    expect(await listed(1, "unhandled")).toBe(false);
    expect(await listed(1, "handled")).toBe(true);
    expect(await listed(1, "all")).toBe(true);
  });

  it("切り替えが競合したら保存せず、最新の状態とメッセージを出す（DB設計 7）", async () => {
    // 他の人が先に対処済みにした
    expect((await data.setMemoHandled(1, 1, true, "other@example.test")).ok).toBe(true);

    const html = await (await postHandled(1, { version: "1", handled: "1" })).text();
    expect(html).toContain("他の人が先に更新しました");
    expect(html).toContain("未対処に戻す");
    expect(html).toContain("other@example.test");
    expect(await memoRow(1)).toMatchObject({ handled_by: "other@example.test", version: 2 });
  });

  it("編集画面から切り替えると、編集画面へ戻る", async () => {
    const res = await app.request(
      `${BASE}/memos/1/handled`,
      { method: "POST", body: new URLSearchParams({ version: "1", handled: "1" }), headers: { Origin: BASE } },
      { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: USER },
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/memos/1/edit?done=saved");
  });
});

describe("setMemoHandled", () => {
  it("未対処に戻すと対処日時・対処者を空にし、版を上げる（DB設計 4.6）", async () => {
    // メモ2 は対処済み（kikuchi@example.test）
    const result = await data.setMemoHandled(2, 1, false, USER);
    expect(result.ok).toBe(true);
    expect(result.item?.memo).toMatchObject({ id: 2, handled_at: null, handled_by: null, version: 2 });
    expect(await memoRow(2)).toMatchObject({ handled_at: null, handled_by: null, updated_by: USER, version: 2 });
  });

  it("版が違えば競合として、変えずに最新の状態を返す", async () => {
    const result = await data.setMemoHandled(2, 9, false, USER);
    expect(result).toMatchObject({ ok: false, reason: "conflict" });
    expect(result.item?.memo).toMatchObject({ id: 2, handled_by: "kikuchi@example.test", version: 1 });
    expect(result.item?.addressee).toEqual({ id: 2, display_name: "菊地", deleted: false });
  });

  it("削除済み・無い取次メモは「対象なし」（DB設計 3.2）", async () => {
    expect(await data.setMemoHandled(42, 1, true, USER)).toEqual({ ok: false, reason: "notfound", item: null });
    expect(await data.setMemoHandled(9999, 1, true, USER)).toEqual({ ok: false, reason: "notfound", item: null });
    expect((await memoRow(42))?.handled_at).toBeNull();
  });
});
