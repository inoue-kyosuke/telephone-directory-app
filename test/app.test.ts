// createApp: データ源を外から渡してアプリを作る（仕様書 2.3 の土台）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { DataSource } from "../src/data/source.ts";
import { seedCommonData } from "./seed.ts";

const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "tester@example.test" };

beforeEach(() => seedCommonData());

describe("createApp", () => {
  it("渡したデータ源から画面のデータを読む", async () => {
    const data: DataSource = {
      ...createD1DataSource(env.DB),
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
});

describe("テンプレートの CRUD サンプル（items）を消した", () => {
  const app = createApp((c) => createD1DataSource(c.env.DB));

  it.each([
    ["GET", "/items"],
    ["POST", "/items"],
    ["POST", "/items/1/delete"],
  ])("%s %s は 404", async (method, path) => {
    const res = await app.request(
      `${BASE}${path}`,
      { method, headers: { Origin: BASE }, body: method === "POST" ? new URLSearchParams({ title: "x" }) : undefined },
      localEnv,
    );
    expect(res.status).toBe(404);
  });
});

describe("仮データ版（画面モック）を消した（仕様書 9.0）", () => {
  const app = createApp((c) => createD1DataSource(c.env.DB));
  const get = (path: string, headers: Record<string, string> = {}) =>
    app.request(`${BASE}${path}`, { headers }, localEnv);
  const q = `q=${encodeURIComponent("みらい")}`;

  it("画面モックの帯を出さない", async () => {
    expect(await (await get("/")).text()).not.toContain("画面モック");
  });

  it.each(["empty", "conflict", "notfound"])(
    "?_mock=%s を付けても画面の内容は変わらず、Cookie も残さない",
    async (s) => {
      for (const [path, withMock] of [
        [`/?${q}`, `/?${q}&_mock=${s}`],
        ["/companies/1", `/companies/1?_mock=${s}`],
      ] as const) {
        const plain = await get(path);
        const mocked = await get(withMock);
        expect(mocked.status, withMock).toBe(plain.status);
        expect(mocked.headers.get("Set-Cookie"), withMock).toBeNull();
        expect(await mocked.text(), withMock).toBe(await plain.text());
      }
      // Cookie の _mock も見ない
      const byCookie = await get("/companies/1", { Cookie: `_mock=${s}` });
      expect(await byCookie.text()).toBe(await (await get("/companies/1")).text());
    },
  );
});
