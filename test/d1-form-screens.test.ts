// S-04 会社・担当者の登録/編集の画面を、D1 版のアプリ（共通ダミーデータ入り）で確かめる（仕様書 5.2、5.8.2）
// 保存の振る舞いは test/d1-company-*.test.ts・d1-contact-*.test.ts・d1-duplicates.test.ts
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" };

beforeEach(() => seedCommonData());

const get = (path: string) => app.request(`${BASE}${path}`, {}, localEnv);
const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

async function pageHtml(path: string) {
  const res = await get(path);
  expect(res.status).toBe(200);
  return res.text();
}

type FormField = { id: string; label: string; required: boolean; hasInput: boolean };

/** 入力欄の見出し（label）と「必須」「任意」の表示、対応する入力欄（name 属性）を読む */
function formFields(html: string): FormField[] {
  const labels = html.matchAll(/<label for="([^"]+)"[^>]*>([^<]*)<span[^>]*>(必須|任意)<\/span><\/label>/g);
  return [...labels].map(([, id = "", label = "", mark]) => ({
    id,
    label,
    required: mark === "必須",
    hasInput: new RegExp(`<(input|textarea|select)[^>]*\\bname="${id}"`).test(html),
  }));
}

describe("S-04 登録画面の項目（D1 版）", () => {
  it("会社: 会社名・よみがな・電話番号・メモがあり、よみがなだけが必須（AC-UI-01）", async () => {
    const fields = formFields(await pageHtml("/companies/new"));
    expect(fields).toEqual([
      { id: "name", label: "会社名", required: false, hasInput: true },
      { id: "name_kana", label: "よみがな", required: true, hasInput: true },
      { id: "phone", label: "電話番号", required: false, hasInput: true },
      { id: "memo", label: "メモ", required: false, hasInput: true },
    ]);
  });

  it("担当者: 担当者名・よみがな・電話番号・メモがあり、よみがなと電話番号が必須（AC-UI-02）", async () => {
    const fields = formFields(await pageHtml("/contacts/new?company_id=1"));
    expect(fields.filter((f) => f.id !== "company_id")).toEqual([
      { id: "name", label: "担当者名", required: false, hasInput: true },
      { id: "name_kana", label: "よみがな", required: true, hasInput: true },
      { id: "phone", label: "電話番号", required: true, hasInput: true },
      { id: "memo", label: "メモ", required: false, hasInput: true },
    ]);
    // 所属会社は D1 の有効な会社から選ぶ
    expect(fields.find((f) => f.id === "company_id")).toMatchObject({ label: "所属会社", hasInput: true });
  });
});

describe("S-04 会社・担当者の登録/編集（D1 版）", () => {
  it("該当なしから来たら検索語を引き継ぐ", async () => {
    expect(await pageHtml(`/companies/new?q=${encodeURIComponent("ないない")}`)).toContain('value="ないない"');
    expect(await pageHtml("/contacts/new?q=0300000999")).toContain('value="0300000999"');
  });

  it("編集画面は D1 の今の値と版を出す", async () => {
    const company = await pageHtml("/companies/1/edit");
    expect(company).toContain('value="株式会社みらい求人"');
    expect(company).toContain('name="version" value="1"');
    const contact = await pageHtml("/contacts/1/edit");
    expect(contact).toContain('value="佐藤 美咲"');
    expect(contact).toContain('value="09000000001"');
  });

  it("所属会社を変えるときは変更前後の会社名を確認する", async () => {
    const html = await (
      await post("/contacts/1", {
        version: "1",
        company_id: "2",
        name: "佐藤 美咲",
        name_kana: "さとう みさき",
        phone: "09000000001",
      })
    ).text();
    expect(html).toContain("所属会社の変更を確認");
    expect(html).toContain("株式会社みらい求人");
    expect(html).toContain("株式会社ひかりキャリア");
  });

  it("編集画面を開いた後に他の人が更新していたら保存しない", async () => {
    // 版1の画面から送る前に、他の人が更新して版2になった
    await env.DB.prepare("UPDATE companies SET version = 2 WHERE id = 1").run();
    const res = await post("/companies/1", { version: "1", name_kana: "みらいきゅうじん" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("他の人が先に更新しました。画面を読み込み直してください");
  });

  it("削除済みの会社・担当者の編集画面は「対象が見つかりません」", async () => {
    for (const path of ["/companies/27/edit", "/contacts/47/edit"]) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).toContain("対象が見つかりません");
    }
  });
});
