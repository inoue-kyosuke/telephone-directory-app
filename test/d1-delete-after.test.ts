// D1 版のアプリ: 削除した後に残るデータ（取次設定・所属会社）（仕様書 5.3、9.7、DB設計 4.3・4.6）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "a@example.test" };

beforeEach(() => seedCommonData());

async function get(path: string) {
  const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, localEnv);
  expect(res.status).toBe(200);
  return res.text();
}

const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

type SettingRow = { id: number; target_id: number; status: string; updated_by: string; updated_at: string };

const companySettings = (companyId: number) =>
  env.DB.prepare(
    `SELECT company_id AS id, target_id, status, updated_by, updated_at FROM company_transfer_settings
     WHERE company_id = ? ORDER BY target_id`,
  )
    .bind(companyId)
    .all<SettingRow>()
    .then((r) => r.results);

const contactSettingsOfCompany = (companyId: number) =>
  env.DB.prepare(
    `SELECT s.contact_id AS id, s.target_id, s.status, s.updated_by, s.updated_at FROM contact_transfer_settings s
     JOIN contacts c ON c.id = s.contact_id WHERE c.company_id = ? ORDER BY s.contact_id, s.target_id`,
  )
    .bind(companyId)
    .all<SettingRow>()
    .then((r) => r.results);

describe("削除した後のデータ（D1 版のアプリ）", () => {
  it("設定（菊地=つながない）を持つ会社を削除しても、取次設定は消えずに残る（AC-DEL-03）", async () => {
    // 会社1（株式会社みらい求人）は 菊地=つながない（DP-06）
    const before = await companySettings(1);
    expect(before).toContainEqual(expect.objectContaining({ target_id: 2, status: "block" }));
    // 所属する担当者1 にも設定（菊地=つなぐ）を入れておく
    await env.DB.prepare(
      `INSERT INTO contact_transfer_settings (contact_id, target_id, status, created_by, updated_by)
       VALUES (1, 2, 'connect', 'a@example.test', 'a@example.test')`,
    ).run();
    const contactBefore = await contactSettingsOfCompany(1);
    expect(contactBefore).toContainEqual(expect.objectContaining({ id: 1, target_id: 2, status: "connect" }));

    const res = await post("/companies/1/delete", { version: "1", confirm_text: "株式会社みらい求人" });
    expect(res.status).toBe(303);
    expect(
      (await env.DB.prepare("SELECT deleted_at FROM companies WHERE id = 1").first<{ deleted_at: string | null }>())
        ?.deleted_at,
    ).not.toBeNull();

    // 会社の設定も、連動して削除された担当者の設定も、そのまま残る
    expect(await companySettings(1)).toEqual(before);
    expect(await contactSettingsOfCompany(1)).toEqual(contactBefore);
  });

  it("担当者だけを削除すると、検索に担当者は出ず、所属会社は出る（AC-DEL-05）", async () => {
    // 担当者1（佐藤 美咲、09000000001）は会社1（株式会社みらい求人、0300000001）の所属
    const before = await get(`/?q=${encodeURIComponent("株式会社みらい求人")}`);
    expect(before).toContain("佐藤 美咲");

    const res = await post("/contacts/1/delete", { version: "1", confirm_text: "佐藤 美咲" });
    expect(res.status).toBe(303);

    for (const q of ["株式会社みらい求人", "0300000001"]) {
      const html = await get(`/?q=${encodeURIComponent(q)}`);
      expect(html).toContain("株式会社みらい求人");
      expect(html).toContain('href="/companies/1"');
      expect(html).not.toContain("佐藤 美咲");
      expect(html).not.toContain('href="/contacts/1"');
    }
    // 担当者の氏名・電話番号で探しても出ない（入力した検索語は画面に残る）
    for (const q of ["佐藤 美咲", "09000000001"]) {
      const html = await get(`/?q=${encodeURIComponent(q)}`);
      expect(html).toContain("該当する会社・担当者はありません");
      expect(html).not.toContain('href="/contacts/1"');
    }
  });
});
