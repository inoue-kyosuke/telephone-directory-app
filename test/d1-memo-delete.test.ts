// D1 版データ源と画面: 取次メモの削除（仕様書 5.3、DB設計 3.2・6.2）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CallMemo, MemoFilter } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const DELETER = "deleter@example.test";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: DELETER };

beforeEach(() => seedCommonData());

const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const memoRow = (id: number) => env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(id).first<CallMemo>();

/** 宛先が addressee の一覧（すべて）に、そのメモがあるか（全ページを見る） */
async function listed(id: number, addressee: number) {
  const filter: MemoFilter = { addressee, handled: "all", purpose: null, keyword: "" };
  const first = await data.listMemos(filter, 1);
  const pages = [first];
  for (let p = 2; p <= first.totalPages; p++) pages.push(await data.listMemos(filter, p));
  return pages.some((page) => page.items.some((i) => i.memo.id === id));
}

/** 有効な取次先（メールアドレスあり）宛ての、有効で未対処の取次メモ1件と、その取次先のメールアドレス */
async function myUnhandledMemo() {
  const row = await env.DB.prepare(
    `SELECT m.id, m.version, m.addressee_id, t.email FROM call_memos m JOIN transfer_targets t ON t.id = m.addressee_id
     WHERE m.deleted_at IS NULL AND m.handled_at IS NULL AND t.deleted_at IS NULL AND t.email IS NOT NULL
     ORDER BY m.id LIMIT 1`,
  ).first<{ id: number; version: number; addressee_id: number; email: string }>();
  if (!row) throw new Error("自分宛ての未対処の取次メモがありません");
  return row;
}

describe("deleteMemo", () => {
  it("自分宛ての未対処の取次メモを削除すると、一覧と自分宛て未対処件数から消え、行は残る（AC-DEL-11）", async () => {
    const memo = await myUnhandledMemo();
    const before = await memoRow(memo.id);
    const countBefore = (await data.getHeader(memo.email)).myUnhandledCount ?? 0;
    expect(await listed(memo.id, memo.addressee_id)).toBe(true);

    expect(await data.deleteMemo(memo.id, memo.version, DELETER)).toEqual({ ok: true, id: memo.id });

    expect(await listed(memo.id, memo.addressee_id)).toBe(false);
    expect((await data.getHeader(memo.email)).myUnhandledCount).toBe(countBefore - 1);
    expect(await data.getMemo(memo.id)).toBeNull();

    const after = await memoRow(memo.id);
    expect(after).not.toBeNull();
    expect(after?.deleted_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(after).toMatchObject({
      updated_by: DELETER,
      updated_at: after?.deleted_at,
      version: memo.version + 1,
      created_by: before?.created_by,
      created_at: before?.created_at,
      handled_at: null,
    });
  });

  it("版が違えば削除せず「競合」を返す（DB設計 7）", async () => {
    const memo = await myUnhandledMemo();
    const before = await memoRow(memo.id);
    expect(await data.deleteMemo(memo.id, memo.version + 1, DELETER)).toEqual({ ok: false, reason: "conflict" });
    expect(await memoRow(memo.id)).toEqual(before);
  });

  it("削除済み・無い取次メモは「対象なし」", async () => {
    const memo = await myUnhandledMemo();
    await data.deleteMemo(memo.id, memo.version, DELETER);
    expect(await data.deleteMemo(memo.id, memo.version + 1, DELETER)).toEqual({ ok: false, reason: "notfound" });
    expect(await data.deleteMemo(999999, 1, DELETER)).toEqual({ ok: false, reason: "notfound" });
  });
});

describe("S-07 取次メモの削除（D1 版）", () => {
  it("「削除」と入力して確定すると削除され、更新者がログインユーザーになり、一覧に戻る（AC-DEL-11）", async () => {
    const memo = await myUnhandledMemo();
    const res = await post(`/memos/${memo.id}/delete`, { version: String(memo.version), confirm_text: "削除" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/memos?done=deleted");

    const after = await memoRow(memo.id);
    expect(after?.deleted_at).not.toBeNull();
    expect(after?.updated_by).toBe(DELETER);
  });

  it("確認画面を開いた後に他の人が更新していたら、削除せず競合を表示する", async () => {
    const memo = await myUnhandledMemo();
    await env.DB.prepare("UPDATE call_memos SET version = version + 1 WHERE id = ?").bind(memo.id).run();

    const res = await post(`/memos/${memo.id}/delete`, { version: String(memo.version), confirm_text: "削除" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("他の人が先に更新しました");
    expect((await memoRow(memo.id))?.deleted_at).toBeNull();
  });
});
