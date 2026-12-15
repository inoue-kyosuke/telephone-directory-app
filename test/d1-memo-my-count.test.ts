// D1 版のアプリ: 自分宛て件数と対処済みの記録（仕様書 5.6.2、9.6）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CallMemo } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const KIKUCHI = "kikuchi@example.test";
const MASUOKA = "masuoka@example.test";
const RECEPTIONIST = "uketsuke@example.test";

beforeEach(() => seedCommonData());

const envFor = (user: string) => ({ ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user });

async function get(path: string, user = RECEPTIONIST) {
  const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, envFor(user));
  expect(res.status).toBe(200);
  return res.text();
}

const post = (path: string, form: Record<string, string>, user: string, htmx = false) =>
  app.request(
    `${BASE}${path}`,
    {
      method: "POST",
      body: new URLSearchParams(form),
      headers: { Origin: BASE, ...(htmx ? { "HX-Request": "true" } : {}) },
    },
    envFor(user),
  );

const memoRow = (id: number) => env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(id).first<CallMemo>();

/** 一覧に出た取次メモの ID（上から順に） */
const shownIds = (html: string) => [...html.matchAll(/id="memo-(\d+)"/g)].map((m) => Number(m[1]));

/** 共通ヘッダーの自分宛ての未対処の件数。出ていなければ null */
const headerCount = (html: string) => {
  const m = html.match(/自分宛ての未対処<\/span>\s*<span[^>]*>(\d+)<\/span>/);
  return m ? Number(m[1]) : null;
};

/** 共通ヘッダーの件数のリンク先 */
const headerHref = (html: string) =>
  html
    .match(/<a href="([^"]*)"[^>]*>\s*<span class="text-sm">自分宛ての未対処<\/span>/)?.[1]
    ?.replaceAll("&amp;", "&") ?? null;

/** 一覧のすべてのページに出る ID */
async function allShownIds(query: string, user: string) {
  const ids = new Set<number>();
  for (let page = 1; page <= 10; page++) {
    for (const id of shownIds(await get(`/memos?${query}&page=${page}`, user))) ids.add(id);
  }
  return ids;
}

/** 宛先 targetId の未対処・有効な取次メモの ID */
async function unhandledIds(targetId: number) {
  const { results } = await env.DB.prepare(
    "SELECT id FROM call_memos WHERE addressee_id = ? AND handled_at IS NULL AND deleted_at IS NULL ORDER BY id",
  )
    .bind(targetId)
    .all<{ id: number }>();
  return results.map((r) => r.id);
}

describe("自分宛て件数と対処済みの記録（D1 版のアプリ）", () => {
  it("対処済みのメモを未対処に戻すと、未対処のみの一覧に再び出て、対処日時・対処者は空になる（AC-MEMO-13）", async () => {
    // メモ2 は菊地宛ての対処済み（kikuchi@example.test）
    expect(await memoRow(2)).toMatchObject({ handled_by: KIKUCHI });
    expect((await memoRow(2))?.handled_at).not.toBeNull();
    expect(await allShownIds("addressee=2&handled=unhandled", KIKUCHI)).not.toContain(2);

    const res = await post("/memos/2/handled", { version: "1", handled: "0" }, "a@example.test", true);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("対処済みにする");

    expect(await memoRow(2)).toMatchObject({ handled_at: null, handled_by: null, updated_by: "a@example.test" });
    expect(await allShownIds("addressee=2&handled=unhandled", KIKUCHI)).toContain(2);
    const edit = await get("/memos/2/edit");
    expect(edit).toContain("未対処");
    expect(edit).not.toContain("対処日時");
  });

  it("共通ヘッダーに自分宛ての未対処の件数が出て、押すと宛先=自分・未対処のみの一覧へ進む。対応しないユーザーには出ない（AC-MEMO-22）", async () => {
    // 菊地宛ての未対処を2件だけ残す
    const [first, second, ...rest] = await unhandledIds(2);
    expect(rest.length).toBeGreaterThan(0);
    await env.DB.prepare(
      `UPDATE call_memos SET handled_at = '2026-12-01T00:00:00Z', handled_by = 'a@example.test'
       WHERE id IN (${rest.join(",")})`,
    ).run();

    for (const path of ["/", "/memos", "/companies/1"]) {
      const html = await get(path, KIKUCHI);
      expect(headerCount(html)).toBe(2);
      expect(headerHref(html)).toBe("/memos?addressee=2&handled=unhandled");
    }

    const list = await get("/memos?addressee=2&handled=unhandled", KIKUCHI);
    expect(shownIds(list).sort((a, b) => a - b)).toEqual([first, second]);

    for (const path of ["/", "/memos", "/companies/1"]) {
      expect(await get(path, RECEPTIONIST)).not.toContain("自分宛ての未対処");
    }
  });

  it("菊地宛てのメモを対処済みにすると菊地の件数が1減り、益岡宛てのメモと件数は変わらない（AC-MEMO-23）", async () => {
    const kikuchiBefore = headerCount(await get("/memos", KIKUCHI));
    const masuokaBefore = headerCount(await get("/memos", MASUOKA));
    expect(kikuchiBefore).toBe((await unhandledIds(2)).length);
    expect(masuokaBefore).toBe((await unhandledIds(3)).length);
    const masuokaMemos = await unhandledIds(3);
    expect(masuokaMemos.length).toBeGreaterThan(0);
    const masuokaRows = await Promise.all(masuokaMemos.map(memoRow));

    const [target] = await unhandledIds(2);
    const res = await post(`/memos/${target}/handled`, { version: "1", handled: "1" }, KIKUCHI, true);
    expect(res.status).toBe(200);

    expect(headerCount(await get("/memos", KIKUCHI))).toBe((kikuchiBefore ?? 0) - 1);
    expect(headerCount(await get("/memos", MASUOKA))).toBe(masuokaBefore);
    expect(await Promise.all(masuokaMemos.map(memoRow))).toEqual(masuokaRows);
  });

  it("対処済みのメモを別のユーザーが編集しても、対処済みのまま対処日時・対処者は変わらず、更新者は編集したユーザー（AC-MEMO-35）", async () => {
    // メモ1（菊地宛て・未対処）を a@example.test が対処済みにする
    expect((await post("/memos/1/handled", { version: "1", handled: "1" }, "a@example.test", true)).status).toBe(200);
    const handled = await memoRow(1);
    expect(handled).toMatchObject({ handled_by: "a@example.test", version: 2 });
    expect(handled?.handled_at).not.toBeNull();

    // b@example.test が伝言を編集して保存する
    const res = await post(
      "/memos/1",
      {
        version: "2",
        caller_company_name: "株式会社みらい求人",
        caller_name: "佐藤 美咲",
        caller_phone: "09000000001",
        received_at: "2026-11-02 09:15",
        purpose: "callback",
        message: "伝言を追記しました",
        addressee_id: "2",
        linked_contact_id: "1",
      },
      "b@example.test",
    );
    expect(res.status).toBe(303);

    expect(await memoRow(1)).toMatchObject({
      message: "伝言を追記しました",
      handled_at: handled?.handled_at,
      handled_by: "a@example.test",
      updated_by: "b@example.test",
      version: 3,
    });
    const edit = await get("/memos/1/edit", "b@example.test");
    expect(edit).toContain("未対処に戻す");
    expect(edit).toContain("a@example.test");
  });
});
