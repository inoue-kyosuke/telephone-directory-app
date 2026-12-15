// 検索結果に出す項目の「方針」の AC を、D1 版のアプリ（共通ダミーデータ入り）で確かめる（仕様書 5.5、5.8.2、9.11）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { formatPhone } from "../src/domain/format.ts";
import { seedCommonData } from "./seed.ts";
import { transferKeysAfter } from "./transfer-html.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const CREATOR = "creator@example.test";
const EDITOR = "editor@example.test";

beforeEach(() => seedCommonData());

async function get(path: string) {
  const res = await app.request(
    `${BASE}${path}`,
    {},
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" },
  );
  expect(res.status).toBe(200);
  return res.text();
}

describe("検索結果に出す項目（D1 版）", () => {
  it("表示名・よみがな・電話番号と取次設定の表を出し、作成者・更新者は出さない。詳細画面には出す（AC-UI-08）", async () => {
    // 会社1 と担当者1（佐藤 美咲）の作成者・更新者を、ほかに出てこないメールアドレスにする
    await env.DB.batch([
      env.DB.prepare("UPDATE companies SET created_by = ?, updated_by = ? WHERE id = 1").bind(CREATOR, EDITOR),
      env.DB.prepare("UPDATE contacts SET created_by = ?, updated_by = ? WHERE id = 1").bind(CREATOR, EDITOR),
    ]);

    const html = await get("/?q=0300000001");
    expect(html).toContain("株式会社みらい求人");
    expect(html).toContain("佐藤 美咲");
    expect(html).toContain("さとう みさき");
    expect(html).toContain(formatPhone("09000000001"));
    expect(transferKeysAfter(html, 'href="/contacts/1"').map((r) => r.target)).toEqual([
      "社長",
      "菊地",
      "益岡",
      "木村",
    ]);
    expect(html).not.toContain(CREATOR);
    expect(html).not.toContain(EDITOR);
    expect(html).not.toContain("<dt>作成</dt>");
    expect(html).not.toContain("<dt>更新</dt>");

    for (const path of ["/companies/1", "/contacts/1"]) {
      const detail = await get(path);
      expect(detail, path).toContain(CREATOR);
      expect(detail, path).toContain(EDITOR);
    }
  });
});
