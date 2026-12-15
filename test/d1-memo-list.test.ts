// D1 版データ源と画面: 取次メモ一覧（仕様書 5.6.2、DB設計 4.5・5）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { MemoFilter } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";

beforeEach(() => seedCommonData());

const envFor = (user: string) => ({ ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user });

async function get(path: string, user = "uketsuke@example.test") {
  const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, envFor(user));
  expect(res.status).toBe(200);
  return res.text();
}

const all: MemoFilter = { addressee: "all", handled: "all", purpose: null, keyword: "" };

/** 一覧に出た取次メモの ID（上から順に） */
const shownIds = (html: string) => [...html.matchAll(/id="memo-(\d+)"/g)].map((m) => Number(m[1]));

/** 有効な取次メモの ID を、受電日時の新しい順に */
async function activeIdsByReceived(where = "1 = 1") {
  const { results } = await env.DB.prepare(
    `SELECT id FROM call_memos WHERE deleted_at IS NULL AND ${where} ORDER BY received_at DESC, id DESC`,
  ).all<{ id: number }>();
  return results.map((r) => r.id);
}

describe("取次メモ一覧（D1 版のアプリ）", () => {
  it("未登録の相手を手入力で保存したメモが、一覧に未対処で出る（AC-MEMO-02）", async () => {
    const saved = await app.request(
      `${BASE}/memos`,
      {
        method: "POST",
        body: new URLSearchParams({
          caller_company_name: "テスト商事",
          caller_name: "山田 太郎",
          caller_phone: "0300000001",
          received_at: "2026-11-30 09:30",
          purpose: "callback",
          addressee_id: "2",
          request_token: "t-list",
        }),
        headers: { Origin: BASE },
      },
      envFor("uketsuke@example.test"),
    );
    expect(saved.status).toBe(303);
    const id = (
      await env.DB.prepare("SELECT id FROM call_memos WHERE request_token = 't-list'").first<{ id: number }>()
    )?.id;

    // 取次先に対応しないユーザーの初期表示は、宛先=すべて・未対処のみ（受電日時の新しい順で先頭）
    const html = await get("/memos");
    expect(shownIds(html)[0]).toBe(id);
    const row = html.slice(html.indexOf(`id="memo-${id}"`), html.indexOf("</li>", html.indexOf(`id="memo-${id}"`)));
    expect(row).toContain("テスト商事 山田 太郎");
    expect(row).toContain("折り返し希望");
    expect(row).toContain("菊地");
    expect(row).toContain("対処済みにする");
    expect(row).not.toContain("対処済み:");
  });

  it("取次先に対応するユーザーは、宛先=自分・未対処のみで開く（AC-MEMO-21 の画面）", async () => {
    const html = await get("/memos", "kikuchi@example.test");
    expect(html).toMatch(/<option value="2" selected="">菊地（自分）/);
    const mine = await activeIdsByReceived("addressee_id = 2 AND handled_at IS NULL");
    expect(shownIds(html)).toEqual(mine.slice(0, 20));
  });

  it("0件なら「未対処の取次メモはありません」", async () => {
    await env.DB.prepare("UPDATE call_memos SET deleted_at = '2026-11-30T00:00:00Z'").run();
    expect(await get("/memos")).toContain("未対処の取次メモはありません");
  });
});

describe("listMemos", () => {
  it("削除済みのメモは出さず、受電日時の新しい順に20件ずつ返す（仕様書 5.6.2、DB設計 3.2）", async () => {
    const expected = await activeIdsByReceived();
    expect(expected).not.toContain(42);

    const first = await data.listMemos(all, 1);
    expect(first.total).toBe(expected.length);
    expect(first.totalPages).toBe(Math.ceil(expected.length / 20));
    expect(first.items.map((i) => i.memo.id)).toEqual(expected.slice(0, 20));

    const second = await data.listMemos(all, 2);
    expect(second.page).toBe(2);
    expect(second.items.map((i) => i.memo.id)).toEqual(expected.slice(20, 40));

    // 範囲外のページは最後のページにする
    expect((await data.listMemos(all, 99)).page).toBe(first.totalPages);
  });

  it("宛先・対処・用件で絞り込む", async () => {
    const page = await data.listMemos({ addressee: 2, handled: "unhandled", purpose: "callback", keyword: "" }, 1);
    expect(page.items.map((i) => i.memo.id)).toEqual(
      await activeIdsByReceived("addressee_id = 2 AND handled_at IS NULL AND purpose = 'callback'"),
    );
    const handled = await data.listMemos({ ...all, handled: "handled" }, 1);
    expect(handled.items.map((i) => i.memo.id)).toEqual(await activeIdsByReceived("handled_at IS NOT NULL"));
  });

  it("キーワードは相手情報・伝言・メモから、表記ゆれ（全角・半角・カタカナ）をそろえて探す", async () => {
    // メモ19 の会社名は半角カナの「ｻﾝﾌﾟﾙﾌｰｽﾞ株式会社」
    expect((await data.listMemos({ ...all, keyword: "さんぷる" }, 1)).items.map((i) => i.memo.id)).toEqual([19]);
    // メモ9 の伝言
    expect((await data.listMemos({ ...all, keyword: "打ち合わせ" }, 1)).items.map((i) => i.memo.id)).toEqual([9]);
    // 電話番号
    expect((await data.listMemos({ ...all, keyword: "09000009001" }, 1)).items.map((i) => i.memo.id)).toEqual([3]);
  });

  it("宛先が削除済みの取次先なら、宛先を deleted: true で返す（AC-DEL-12）", async () => {
    const page = await data.listMemos({ ...all, addressee: 5 }, 1);
    expect(page.items.map((i) => i.memo.id)).toEqual([37, 36]);
    expect(page.items[0]?.addressee).toEqual({ id: 5, display_name: "佐野", deleted: true });
  });
});
