// 共通ダミーデータを入れないテストファイルには、ほかのファイルで入れたデータが見えない（仕様書 8.1）
// D1 はテストファイルごとに隔離される。seed.test.ts と同時に動いても空のまま
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

async function count(table: string) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n;
}

describe("共通ダミーデータを入れないとき", () => {
  it("業務データは空で、取次先はマイグレーションの初期4名だけ", async () => {
    expect(await count("companies")).toBe(0);
    expect(await count("contacts")).toBe(0);
    expect(await count("call_memos")).toBe(0);
    expect(await count("transfer_targets")).toBe(4);
  });
});
