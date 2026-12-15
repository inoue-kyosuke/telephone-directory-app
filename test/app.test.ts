// createApp: データ源を外から渡してアプリを作る（仕様書 2.3 の土台）
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource, NotImplementedError } from "../src/data/d1.ts";
import { createMockDataSource } from "../src/data/mock.ts";
import type { DataSource } from "../src/data/source.ts";

const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "tester@example.test" };

describe("createApp", () => {
  it("渡したデータ源から画面のデータを読む", async () => {
    const data: DataSource = {
      ...createMockDataSource(null),
      getHeader: async (userEmail) => ({
        userEmail,
        myTarget: { id: 99, display_name: "テスト取次先" },
        myUnhandledCount: 7,
      }),
    };
    const app = createApp(() => data);
    const res = await app.request(`${BASE}/`, {}, localEnv);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("tester@example.test");
    expect(html).toContain('href="/memos?addressee=99&amp;handled=unhandled"');
    expect(html).toMatch(/>7<\/span>/);
  });

  it("D1 版のデータ源を渡したときは画面モックの表示を出さない", async () => {
    const data: DataSource = {
      ...createD1DataSource(env.DB),
      getHeader: async (userEmail) => ({ userEmail, myTarget: null, myUnhandledCount: null }),
    };
    const html = await (await createApp(() => data).request(`${BASE}/`, {}, localEnv)).text();
    expect(html).not.toContain("画面モック");
  });
});

describe("D1 版のデータ源", () => {
  it("未実装のメソッドは「未実装」のエラーを投げる", async () => {
    const data = createD1DataSource(env.DB);
    await expect(data.searchParties({ raw: "あ" } as never, 1)).rejects.toThrow(NotImplementedError);
    await expect(data.listTargets()).rejects.toThrow(/未実装/);
  });
});
