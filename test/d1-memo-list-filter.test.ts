// D1 版のアプリ: 取次メモ一覧の初期表示と絞り込み（仕様書 5.6.2、9.6）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const RECEPTIONIST = "uketsuke@example.test";
const KIKUCHI = "kikuchi@example.test";

beforeEach(() => seedCommonData());

const envFor = (user: string) => ({ ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user });

async function get(path: string, user = RECEPTIONIST) {
  const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, envFor(user));
  expect(res.status).toBe(200);
  return res.text();
}

/** 一覧に出た取次メモの ID（上から順に） */
const shownIds = (html: string) => [...html.matchAll(/id="memo-(\d+)"/g)].map((m) => Number(m[1]));

/** 有効な取次メモの ID を、受電日時の新しい順に（1ページ目の20件） */
async function expectedIds(where: string, ...binds: (string | number)[]) {
  const { results } = await env.DB.prepare(
    `SELECT id FROM call_memos WHERE deleted_at IS NULL AND ${where} ORDER BY received_at DESC, id DESC LIMIT 20`,
  )
    .bind(...binds)
    .all<{ id: number }>();
  return results.map((r) => r.id);
}

/** 選ばれている絞り込みの値 */
const selected = (html: string, name: string) => {
  const select = html.slice(
    html.indexOf(`<select name="${name}"`),
    html.indexOf("</select>", html.indexOf(`<select name="${name}"`)),
  );
  return select.match(/<option value="([^"]*)" selected="">/)?.[1] ?? null;
};

describe("取次メモ一覧の初期表示と絞り込み（D1 版のアプリ）", () => {
  it("取次先に対応しないユーザーは、宛先=すべて・未対処のみ・受電日時の新しい順で開く（AC-MEMO-11）", async () => {
    const html = await get("/memos");
    expect(selected(html, "addressee")).toBe("all");
    expect(selected(html, "handled")).toBe("unhandled");

    const expected = await expectedIds("handled_at IS NULL");
    expect(expected.length).toBeGreaterThan(1);
    // 宛先が複数にまたがる
    const { results } = await env.DB.prepare(
      `SELECT DISTINCT addressee_id FROM call_memos WHERE id IN (${expected.join(",")})`,
    ).all();
    expect(results.length).toBeGreaterThan(1);
    expect(shownIds(html)).toEqual(expected);
  });

  it("用件・宛先・キーワードで絞り込む（AC-MEMO-14）", async () => {
    // 用件=折り返し希望
    const callback = await get("/memos?addressee=all&handled=all&purpose=callback");
    expect(selected(callback, "purpose")).toBe("callback");
    const callbackIds = await expectedIds("purpose = 'callback'");
    expect(callbackIds.length).toBeGreaterThan(0);
    expect(shownIds(callback)).toEqual(callbackIds);
    const { results: purposes } = await env.DB.prepare(
      `SELECT DISTINCT purpose FROM call_memos WHERE id IN (${shownIds(callback).join(",")})`,
    ).all<{ purpose: string }>();
    expect(purposes.map((p) => p.purpose)).toEqual(["callback"]);

    // 宛先=益岡
    const masuoka = await get("/memos?addressee=3&handled=all");
    expect(selected(masuoka, "addressee")).toBe("3");
    const masuokaIds = await expectedIds("addressee_id = 3");
    expect(masuokaIds.length).toBeGreaterThan(0);
    expect(shownIds(masuoka)).toEqual(masuokaIds);

    // キーワード（メモ9 の伝言）
    const keyword = await get(`/memos?addressee=all&handled=all&keyword=${encodeURIComponent("打ち合わせ")}`);
    expect(shownIds(keyword)).toEqual([9]);
  });

  it("取次先「菊地」に対応するユーザーは、宛先=菊地・未対処のみで開き、益岡宛ては出ない。すべての宛先にすると出る（AC-MEMO-21）", async () => {
    // 益岡宛ての未対処メモを、一番新しい受電日時で入れる
    const saved = await app.request(
      `${BASE}/memos`,
      {
        method: "POST",
        body: new URLSearchParams({
          caller_company_name: "テスト商事",
          received_at: "2026-12-01 09:00",
          purpose: "notify",
          addressee_id: "3",
          request_token: "t-21",
        }),
        headers: { Origin: BASE },
      },
      envFor(RECEPTIONIST),
    );
    expect(saved.status).toBe(303);
    const masuokaId = (
      await env.DB.prepare("SELECT id FROM call_memos WHERE request_token = 't-21'").first<{ id: number }>()
    )?.id;

    const mine = await get("/memos", KIKUCHI);
    expect(selected(mine, "addressee")).toBe("2");
    expect(selected(mine, "handled")).toBe("unhandled");
    expect(shownIds(mine)).toEqual(await expectedIds("addressee_id = 2 AND handled_at IS NULL"));
    expect(shownIds(mine)).not.toContain(masuokaId);

    const all = await get("/memos?addressee=all&handled=unhandled", KIKUCHI);
    expect(selected(all, "addressee")).toBe("all");
    expect(shownIds(all)[0]).toBe(masuokaId);
  });

  it("JWT のメールアドレスが Kikuchi@Example.test でも、菊地に対応するユーザーとして開く（AC-MEMO-36）", async () => {
    const lower = await get("/memos", KIKUCHI);
    const mixed = await get("/memos", "Kikuchi@Example.test");
    expect(selected(mixed, "addressee")).toBe("2");
    expect(mixed).toContain("菊地（自分）");
    expect(selected(mixed, "handled")).toBe("unhandled");
    expect(shownIds(mixed)).toEqual(shownIds(lower));
    expect(shownIds(mixed)).toEqual(await expectedIds("addressee_id = 2 AND handled_at IS NULL"));
  });
});
