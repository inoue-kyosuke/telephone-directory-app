// D1 版のアプリ: 取次先一覧（S-08）の項目と操作（仕様書 5.3、5.8、9.11）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" };

beforeEach(() => seedCommonData());

async function get(path: string) {
  const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, localEnv);
  expect(res.status).toBe(200);
  return res.text();
}

/** 表の行（tbody の tr） */
const rows = (html: string) => {
  const body = html.slice(html.indexOf("<tbody>"), html.indexOf("</tbody>"));
  return [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1] ?? "");
};

describe("取次先一覧（D1 版のアプリ）", () => {
  it("有効な取次先の表示名・メールアドレスと削除の操作があり、追加・編集の操作はない（AC-UI-07）", async () => {
    const html = await get("/targets");
    const { results: targets } = await env.DB.prepare(
      "SELECT id, display_name, email FROM transfer_targets WHERE deleted_at IS NULL ORDER BY sort_order, id",
    ).all<{ id: number; display_name: string; email: string | null }>();
    expect(targets.map((t) => t.display_name)).toEqual(["社長", "菊地", "益岡", "木村"]);

    const list = rows(html);
    expect(list).toHaveLength(targets.length);
    targets.forEach((t, i) => {
      const row = list[i] ?? "";
      expect(row).toContain(`>${t.display_name}</th>`);
      if (t.email) expect(row).toContain(`<td>${t.email}</td>`);
      else expect(row).toContain("（なし。自分宛ての件数は表示されません）");
      expect(row).toContain(`href="/targets/${t.id}/delete"`);
      expect(row).toContain("削除");
    });

    // 削除済みの取次先（佐野）は出ない
    expect(html).not.toContain("佐野");
    expect(html).not.toContain("sano@example.test");

    // 追加・編集の操作（リンク・フォーム）はない
    expect(html).not.toMatch(/href="\/targets\/new"/);
    expect(html).not.toMatch(/href="\/targets\/\d+\/edit"/);
    expect(html).not.toMatch(/<form[^>]*action="\/targets/);
    for (const label of ["追加", "編集", "新規"]) {
      expect(html.slice(html.indexOf("<main"))).not.toMatch(new RegExp(`<(a|button)[^>]*>[^<]*${label}`));
    }
  });

  it("追加・編集の画面は無い", async () => {
    for (const path of ["/targets/new", "/targets/1/edit"]) {
      const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, localEnv);
      expect(res.status).toBe(404);
    }
  });
});
