// 取次設定の「方針」「案」の AC（「優先」の方針・影響人数・削除済みの会社）を、D1 版のアプリで確かめる
// （仕様書 5.4.2、5.4.3、9.4）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";
import { transferKeysAfter } from "./transfer-html.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "a@example.test" };
const headers = { Origin: BASE, "HX-Request": "true" };

beforeEach(() => seedCommonData());

async function get(path: string) {
  const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, localEnv);
  expect(res.status).toBe(200);
  return res.text();
}

async function post(path: string, form: Record<string, string>) {
  const res = await app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers },
    localEnv,
  );
  expect(res.status).toBe(200);
  return res.text();
}

/** 有効な取次先（社長=1・菊地=2・益岡=3・木村=4）の変更フォーム。指定しない取次先は変更前・変更後とも未設定 */
function settingForm(changes: Record<number, [string, string]>): Record<string, string> {
  const form: Record<string, string> = {};
  for (const id of [1, 2, 3, 4]) {
    const [before, after] = changes[id] ?? ["unset", "unset"];
    form[`before_${id}`] = before;
    form[`after_${id}`] = after;
  }
  return form;
}

const settingRows = async () => {
  const [company, contact] = (await env.DB.batch([
    env.DB.prepare("SELECT * FROM company_transfer_settings ORDER BY company_id, target_id"),
    env.DB.prepare("SELECT * FROM contact_transfer_settings ORDER BY contact_id, target_id"),
  ])) as D1Result<Record<string, unknown>>[];
  return { company: company?.results, contact: contact?.results };
};

describe("「優先」の方針（D1 版の検索結果）", () => {
  it("会社の菊地=つながない・担当者の菊地=未設定 → 両方が出て、会社側に「優先」（AC-RULE-07）", async () => {
    // 会社1（みらい求人）: 菊地=つながない。担当者1（佐藤 美咲）: 取次設定なし
    const rows = transferKeysAfter(await get("/?q=0300000001"), 'href="/contacts/1"');
    expect(rows.find((r) => r.target === "菊地")).toEqual({
      target: "菊地",
      contact: "未設定",
      company: "つながない",
      preferred: "company",
    });
  });

  it("会社・担当者ともに菊地=未設定 → 両方「未設定」で、どちらにも「優先」を付けない（AC-RULE-11）", async () => {
    // 会社30（あかね精機）: 取次設定なし。担当者50（内田 早紀）: 取次設定なし
    const rows = transferKeysAfter(await get(`/?${new URLSearchParams({ q: "内田 早紀" })}`), 'href="/contacts/50"');
    expect(rows.find((r) => r.target === "菊地")).toEqual({
      target: "菊地",
      contact: "未設定",
      company: "未設定",
      preferred: null,
    });
  });
});

describe("会社設定の変更（D1 版のアプリ）", () => {
  it("会社の菊地を「つながない」にする確認に、「優先」の対象が変わる担当者の人数を出す（AC-RULE-14）", async () => {
    // 会社30: 有効な担当者 50・51（菊地=未設定）、52（菊地=つなぐ）
    const confirm = await post("/companies/30/transfer-settings/confirm", settingForm({ 2: ["unset", "block"] }));
    expect(confirm).toContain("次のとおり変更します");
    expect(confirm).toContain("この変更で「優先」の対象が変わる担当者: 2人");
  });

  it("削除済みの会社の設定は変えず「対象が見つかりません」を出す（AC-RULE-16）", async () => {
    // 会社27（たそがれ商会）は削除済み。社長=つなぐの記録がある
    const before = await settingRows();
    for (const path of ["/companies/27/transfer-settings/confirm", "/companies/27/transfer-settings"]) {
      const html = await post(path, settingForm({ 1: ["connect", "block"], 2: ["unset", "block"] }));
      expect(html, path).toContain("対象が見つかりません");
    }
    expect(await settingRows()).toEqual(before);
  });
});
