// 担当者の所属会社の変更の「案」の AC を、D1 版のアプリ（共通ダミーデータ入り）で確かめる（仕様書 5.2.2、9.3）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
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

const readContact = (id: number) =>
  env.DB.prepare("SELECT company_id, version FROM contacts WHERE id = ?")
    .bind(id)
    .first<{ company_id: number; version: number }>();

const contactSettings = (id: number) =>
  env.DB.prepare("SELECT target_id, status FROM contact_transfer_settings WHERE contact_id = ? ORDER BY target_id")
    .bind(id)
    .all()
    .then((r) => r.results);

// 担当者2（山岡 修）: 会社2（株式会社ひかりキャリア）の所属。社長=つなぐ・菊地=つながない
const editForm = (company_id: string) => ({
  company_id,
  name: "山岡 修",
  name_kana: "やまおか おさむ",
  phone: "09000000002",
  memo: "DP-06 第3回の例（2社目の担当者）の構造",
  version: "1",
});

describe("担当者の所属会社の変更（D1 版）", () => {
  it("確認画面に変更前後の会社名を出し、確定すると会社B の配下になり、担当者の設定を維持する（AC-CT-13）", async () => {
    const settingsBefore = await contactSettings(2);
    expect(settingsBefore).toContainEqual({ target_id: 2, status: "block" });

    // 会社1（株式会社みらい求人）に変える
    const confirm = await post("/contacts/2", editForm("1"));
    expect(confirm.status).toBe(200);
    const html = await confirm.text();
    expect(html).toContain("所属会社の変更を確認");
    expect(html).toContain("株式会社ひかりキャリア");
    expect(html).toContain("株式会社みらい求人");
    expect(html).toContain('name="confirm_company_change" value="1"');
    // 確認を表示しただけでは変わらない
    expect((await readContact(2))?.company_id).toBe(2);

    const done = await post("/contacts/2", { ...editForm("1"), confirm_company_change: "1" });
    expect(done.status).toBe(303);
    expect(done.headers.get("Location")).toBe("/contacts/2?done=saved");
    expect(await readContact(2)).toEqual({ company_id: 1, version: 2 });
    expect(await contactSettings(2)).toEqual(settingsBefore);

    // 会社1 の詳細に担当者として出る
    const company = await (
      await app.request(`${BASE}/companies/1`, {}, { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: USER })
    ).text();
    expect(company).toContain("山岡 修");
  });

  it.each([
    ["確認の前", {}],
    ["確認を経たことにして直接送る", { confirm_company_change: "1" }],
  ])("削除済みの会社には変更せず「対象が見つかりません」を出す（AC-CT-14・%s）", async (_, extra) => {
    // 会社27（株式会社たそがれ商会）は削除済み
    const res = await post("/contacts/2", { ...editForm("27"), ...extra });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await res.text()).toContain("対象が見つかりません");
    expect(await readContact(2)).toEqual({ company_id: 2, version: 1 });
  });
});
