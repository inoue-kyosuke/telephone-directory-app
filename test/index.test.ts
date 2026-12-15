// src/index.tsx のアプリ: 画面のデータ源は D1 版（仕様書 2.3）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { fixtures } from "../src/data/fixtures.generated.ts";
import app from "../src/index.tsx";
import { seedCommonData } from "./seed.ts";

const BASE = "http://localhost:8787";
const get = (path: string, user: string) =>
  app.request(`${BASE}${path}`, {}, { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user });

beforeEach(() => seedCommonData());

describe("src/index.tsx のアプリ", () => {
  it("共通ダミーデータを入れた D1 から、全画面ヘッダーの自分宛て未対処件数を出す（DB設計 6.2）", async () => {
    const expected = fixtures.call_memos.filter(
      (m) => m.addressee_id === 2 && m.deleted_at === null && m.handled_at === null,
    ).length;
    const res = await get("/", "kikuchi@example.test");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('href="/memos?addressee=2&amp;handled=unhandled"');
    expect(html).toContain(`<span class="text-xl font-bold leading-none">${expected}</span>`);
    // 仮データ版ではないので、画面モックの帯は出さない
    expect(html).not.toContain("画面モック");
  });

  it("D1 の内容が変われば件数も変わる", async () => {
    await env.DB.prepare(
      "UPDATE call_memos SET handled_at = '2026-12-01T00:00:00Z', handled_by = 'kikuchi@example.test' WHERE addressee_id = 2",
    ).run();
    const html = await (await get("/", "kikuchi@example.test")).text();
    expect(html).toContain("自分宛ての未対処はありません");
  });
});
