// 二重送信の抑止（仕様書 5.0、9.9 AC-SUBMIT-01、DB設計 4.7）を D1 版のアプリで確かめる
// 登録画面のフォームに出た request_token をそのまま使い、同じ内容を連続して2回送る
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "a@example.test" };

beforeEach(() => seedCommonData());

const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const countCompanies = async (where = "1 = 1", ...binds: string[]) =>
  (
    await env.DB.prepare(`SELECT COUNT(*) AS n FROM companies WHERE ${where}`)
      .bind(...binds)
      .first<{ n: number }>()
  )?.n ?? 0;

describe("登録の二重送信（AC-SUBMIT-01）", () => {
  it("入力済みの会社の登録フォームから同じ内容を連続して2回送ると、会社が1件のみ作成される", async () => {
    const page = await (await app.request(`${BASE}/companies/new`, {}, localEnv)).text();
    const requestToken = page.match(/name="request_token" value="([^"]+)"/)?.[1];
    expect(requestToken).toBeTruthy();

    const form = {
      name: "二重送信テスト商事",
      name_kana: "にじゅうそうしんてすとしょうじ",
      phone: "0300009901",
      memo: "",
      request_token: requestToken ?? "",
    };
    const before = await countCompanies();

    // 連続して2回（1回目の応答を待たずに）送る
    const [first, second] = await Promise.all([post("/companies", form), post("/companies", form)]);
    expect(first.status).toBe(303);
    expect(second.status).toBe(303);
    // どちらも同じ会社の詳細へ進む
    expect(second.headers.get("Location")).toBe(first.headers.get("Location"));

    expect(await countCompanies()).toBe(before + 1);
    expect(await countCompanies("name = ?", form.name)).toBe(1);
  });

  it("続けてもう1回送っても（応答の後の再送信）、会社は増えない", async () => {
    const page = await (await app.request(`${BASE}/companies/new`, {}, localEnv)).text();
    const requestToken = page.match(/name="request_token" value="([^"]+)"/)?.[1] ?? "";
    const form = { name: "再送信テスト商事", name_kana: "さいそうしんてすとしょうじ", request_token: requestToken };

    expect((await post("/companies", form)).status).toBe(303);
    // 2回目は同名の会社があるので重複の警告を出す。警告を確認して送っても、同じ request_token なので増えない
    await post("/companies", form);
    await post("/companies", { ...form, confirm_duplicate: "1" });
    expect(await countCompanies("name = ?", form.name)).toBe(1);
  });
});
