// 日時の表示（仕様書 5.7、9.8 AC-AUD-03、DB設計 1）を D1 版のアプリで確かめる
// 保存は UTC の ISO 8601。画面ではすべて JST の「yyyy-MM-dd HH:mm」で表示する
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "a@example.test" };

// UTC → JST で日付・年をまたぐ値と、分の端数のある値
const CREATED = { utc: "2026-12-31T15:05:00Z", jst: "2027-01-01 00:05" };
const UPDATED = { utc: "2026-11-30T23:59:59Z", jst: "2026-12-01 08:59" };
const RECEIVED = { utc: "2026-12-31T16:30:00Z", jst: "2027-01-01 01:30" };
const HANDLED = { utc: "2027-01-01T00:07:00Z", jst: "2027-01-01 09:07" };

beforeEach(async () => {
  await seedCommonData();
  await env.DB.batch([
    env.DB.prepare("UPDATE companies SET created_at = ?, updated_at = ? WHERE id = 1").bind(CREATED.utc, UPDATED.utc),
    env.DB.prepare("UPDATE contacts SET created_at = ?, updated_at = ? WHERE id = 1").bind(CREATED.utc, UPDATED.utc),
    env.DB.prepare("UPDATE company_transfer_settings SET created_at = ?, updated_at = ? WHERE company_id = 1").bind(
      CREATED.utc,
      UPDATED.utc,
    ),
    // メモ1 を対処済みにし、受電日時をいちばん新しくする（一覧の先頭に出す）
    env.DB.prepare(
      `UPDATE call_memos SET created_at = ?, updated_at = ?, received_at = ?, handled_at = ?, handled_by = 'b@example.test'
        WHERE id = 1`,
    ).bind(CREATED.utc, UPDATED.utc, RECEIVED.utc, HANDLED.utc),
  ]);
});

async function page(path: string) {
  const res = await app.request(`${BASE}${path}`, { headers: { "HX-Request": "false" } }, localEnv);
  expect(res.status, path).toBe(200);
  return res.text();
}

/** 保存形式（UTC の ISO 8601）のまま画面に出ていない */
const expectNoIso = (html: string) => expect(html).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z/);

describe("日時の表示は JST の yyyy-MM-dd HH:mm（AC-AUD-03）", () => {
  it("会社詳細: 作成日時・更新日時と、取次設定の作成日時・更新日時", async () => {
    const html = await page("/companies/1");
    expect(html).toContain(CREATED.jst);
    expect(html).toContain(UPDATED.jst);
    expectNoIso(html);
    // 取次設定の表は htmx の部分 HTML
    const settings = await page("/companies/1/transfer-settings");
    expect(settings).toContain(CREATED.jst);
    expect(settings).toContain(UPDATED.jst);
    expectNoIso(settings);
  });

  it("担当者詳細: 作成日時・更新日時", async () => {
    const html = await page("/contacts/1");
    expect(html).toContain(CREATED.jst);
    expect(html).toContain(UPDATED.jst);
    expectNoIso(html);
  });

  it("取次メモ一覧: 受電日時・対処日時", async () => {
    const html = await page("/memos?handled=all");
    expect(html).toContain(RECEIVED.jst);
    expect(html).toContain(HANDLED.jst);
    expectNoIso(html);
  });

  it("取次メモの編集: 受電日時・対処日時・作成日時・更新日時", async () => {
    const html = await page("/memos/1/edit");
    // 受電日時は入力欄（datetime-local）。値は HTML の決まりで「yyyy-MM-ddTHH:mm」だが、JST の日時で入る
    expect(html).toContain(`name="received_at" type="datetime-local" step="60"`);
    expect(html).toContain(`value="${RECEIVED.jst.replace(" ", "T")}"`);
    expect(html).toContain(HANDLED.jst);
    expect(html).toContain(CREATED.jst);
    expect(html).toContain(UPDATED.jst);
    expectNoIso(html);
  });
});
