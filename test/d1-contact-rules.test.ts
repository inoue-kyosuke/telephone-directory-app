// 担当者の「案」の AC（所属会社・重複・所属会社の変更）を、D1 版のアプリ（共通ダミーデータ入り）で確かめる
// （仕様書 5.2.2、9.3）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { Contact } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const USER = "uketsuke@example.test";

beforeEach(() => seedCommonData());

function post(path: string, form: Record<string, string>) {
  return app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: USER },
  );
}

const contactCount = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM contacts").first<{ n: number }>())?.n;

const readContact = (id: number) => env.DB.prepare("SELECT * FROM contacts WHERE id = ?").bind(id).first<Contact>();

/** 保存した担当者の ID を、リダイレクト先（/contacts/:id?done=created）から読む */
function savedId(res: Response): number {
  expect(res.status).toBe(303);
  const match = res.headers.get("Location")?.match(/^\/contacts\/(\d+)\?done=created$/);
  expect(match).not.toBeNull();
  return Number(match?.[1]);
}

describe("担当者の所属会社と重複の判定（D1 版）", () => {
  it("所属会社を選ばなければ保存せず、エラーを出す（AC-CT-08）", async () => {
    const before = await contactCount();
    const res = await post("/contacts", {
      company_id: "",
      name: "山田 太郎",
      name_kana: "やまだ たろう",
      phone: "0300000001",
      request_token: "t-ct-08",
    });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("所属会社を選択してください");
    expect(await contactCount()).toBe(before);
  });

  it("同じ会社に同じ氏名（空白違い）・電話番号の担当者は登録しない（AC-CT-09）", async () => {
    savedId(
      await post("/contacts", {
        company_id: "1",
        name: "山田 太郎",
        name_kana: "やまだ たろう",
        phone: "0300000001",
        request_token: "t-first",
      }),
    );
    const before = await contactCount();

    const form = {
      company_id: "1",
      name: "山田太郎",
      name_kana: "やまだ たろう",
      phone: "0300000001",
      request_token: "t-ct-09",
    };
    const res = await post("/contacts", form);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("同じ会社に同じ氏名・電話番号の担当者が登録済みです");
    // 確認しても登録できない
    const confirmed = await post("/contacts", { ...form, confirm_duplicate: "1" });
    expect(confirmed.status).toBe(422);
    expect(await contactCount()).toBe(before);
  });

  it("別の会社に同じ電話番号の担当者がいれば警告し、確認したときだけ保存する（AC-CT-10）", async () => {
    savedId(
      await post("/contacts", {
        company_id: "1",
        name: "山田 太郎",
        name_kana: "やまだ たろう",
        phone: "0300000001",
        request_token: "t-first",
      }),
    );
    const before = await contactCount();

    const form = {
      company_id: "2",
      name: "鈴木 一郎",
      name_kana: "すずき いちろう",
      phone: "0300000001",
      request_token: "t-ct-10",
    };
    const warned = await post("/contacts", form);
    expect(warned.status).toBe(422);
    const html = await warned.text();
    expect(html).toContain("同じ電話番号の担当者「山田 太郎");
    expect(html).toContain("確認したうえで登録する");
    expect(await contactCount()).toBe(before);

    const id = savedId(await post("/contacts", { ...form, confirm_duplicate: "1" }));
    expect(await readContact(id)).toMatchObject({ company_id: 2, phone: "0300000001" });
  });
});
