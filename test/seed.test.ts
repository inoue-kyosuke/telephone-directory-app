// テストごとのローカル D1 に共通ダミーデータを入れる仕組み（仕様書 8.1）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { fixtures } from "../src/data/fixtures.generated.ts";
import { seedCommonData } from "./seed.ts";

// fixtures.generated.ts は seed.sql と同じ CSV の行から作られる
const TABLES = [
  "transfer_targets",
  "companies",
  "contacts",
  "company_transfer_settings",
  "contact_transfer_settings",
  "call_memos",
] as const;

async function count(table: (typeof TABLES)[number]) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n;
}

describe("共通ダミーデータを入れたとき", () => {
  beforeEach(() => seedCommonData());

  it.each(TABLES)("%s に CSV と同じ件数の行が入る", async (table) => {
    expect(await count(table)).toBe(fixtures[table].length);
  });

  it("CSV の値がそのまま読める", async () => {
    const { results } = await env.DB.prepare("SELECT id, name, name_kana FROM companies ORDER BY id").all<{
      id: number;
      name: string | null;
      name_kana: string;
    }>();
    expect(results).toEqual(fixtures.companies.map(({ id, name, name_kana }) => ({ id, name, name_kana })));
  });

  it("改行を含む値も元の文字列のまま入る", async () => {
    const withNewline = fixtures.companies.find((c) => c.memo?.includes("\n"));
    expect(withNewline).toBeDefined();
    const row = await env.DB.prepare("SELECT memo FROM companies WHERE id = ?")
      .bind(withNewline?.id)
      .first<{ memo: string }>();
    expect(row?.memo).toBe(withNewline?.memo);
  });

  it("2回入れても同じ件数になる（入れ直し）", async () => {
    await seedCommonData();
    expect(await count("companies")).toBe(fixtures.companies.length);
  });
});
