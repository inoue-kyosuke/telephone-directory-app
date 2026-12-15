// D1 版のアプリ: 取次設定の変更（S-02・S-03 の中）の「設定を変更する → 確認 → 確定」（仕様書 5.4.2、5.7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { formatJst } from "../src/domain/format.ts";
import { seedCommonData } from "./seed.ts";
import { detailSettings } from "./transfer-html.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const EDITOR = "a@example.test";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: EDITOR };
const headers = { Origin: BASE, "HX-Request": "true" };

beforeEach(() => seedCommonData());

async function get(path: string) {
  const res = await app.request(`${BASE}${path}`, { headers }, localEnv);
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

const allRows = async () => {
  const [company, contact] = (await env.DB.batch([
    env.DB.prepare("SELECT * FROM company_transfer_settings ORDER BY company_id, target_id"),
    env.DB.prepare("SELECT * FROM contact_transfer_settings ORDER BY contact_id, target_id"),
  ])) as D1Result<Record<string, unknown>>[];
  return { company: company?.results, contact: contact?.results };
};

const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** 取次設定の section だけを取り出す */
const section = (html: string) => {
  const start = html.indexOf('id="transfer-settings"');
  if (start < 0) throw new Error("取次設定の表がありません");
  return html.slice(start, html.indexOf("</section>", start));
};

/** 表示の表で、その取次先の行 */
const rowOf = (html: string, target: string) =>
  [...section(html).matchAll(/<tr>(.*?)<\/tr>/g)].map(([, tr]) => tr ?? "").find((tr) => tr.includes(target)) ?? "";

describe("取次設定の変更（D1 版のアプリ）", () => {
  it("変更 → 確認 → 確定の順に進み、確認に対象名・取次先・変更前→変更後を出し、確定で保存する（AC-RULE-02）", async () => {
    // 会社7（ほしぞら印刷）の菊地は未設定
    const edit = await get("/companies/7/transfer-settings/edit");
    expect(edit).toContain('name="after_2"');

    const form = settingForm({ 2: ["unset", "block"] });
    const confirm = await post("/companies/7/transfer-settings/confirm", form);
    expect(confirm).toContain("次のとおり変更します");
    expect(text(confirm)).toContain("対象: 株式会社ほしぞら印刷 （会社）");
    expect(text(confirm)).toMatch(/菊地 \S+ 未設定 → から \S+ つながない/);
    // 確認を表示しただけでは保存しない
    expect((await allRows()).company?.filter((r) => r.company_id === 7)).toEqual([]);

    const saved = await post("/companies/7/transfer-settings", form);
    expect(saved).toContain("取次設定を変更しました");
    expect(detailSettings(saved).find((r) => r.target === "菊地")?.company).toBe("つながない");
    expect(detailSettings(await get("/companies/7")).find((r) => r.target === "菊地")?.company).toBe("つながない");
  });

  it("確認でキャンセルすると、設定も更新者・更新日時も変わらない（AC-RULE-03）", async () => {
    // 担当者9（加藤 恵）: 菊地=つながない、益岡=つなぐ
    const before = await allRows();
    const confirm = await post(
      "/contacts/9/transfer-settings/confirm",
      settingForm({ 2: ["block", "connect"], 3: ["connect", "connect"] }),
    );
    // キャンセルは表示の段階を読み直すだけ
    expect(confirm).toContain('hx-get="/contacts/9/transfer-settings"');
    const view = await get("/contacts/9/transfer-settings");
    expect(detailSettings(view).find((r) => r.target === "菊地")?.contact).toBe("つながない");
    expect(await allRows()).toEqual(before);
  });

  it("詳細画面には「設定を変更する」を押すまで状態を変えるコントロールが無い（AC-RULE-04）", async () => {
    for (const path of ["/companies/7", "/contacts/9"]) {
      const settings = section(await get(path));
      expect(settings).toContain("設定を変更する");
      expect(settings).not.toContain('type="radio"');
      expect(settings).not.toContain("<form");
      expect(settings).not.toContain("hx-post");
    }
    // 「設定を変更する」で開く変更の段階でも、まだ保存しない
    const before = await allRows();
    await get("/companies/7/transfer-settings/edit");
    expect(await allRows()).toEqual(before);
  });

  it("会社詳細から会社単位、担当者詳細から担当者単位の取次設定を変更できる（AC-RULE-19）", async () => {
    expect(section(await get("/companies/7"))).toContain('hx-get="/companies/7/transfer-settings/edit"');
    expect(section(await get("/contacts/10"))).toContain('hx-get="/contacts/10/transfer-settings/edit"');

    await post("/companies/7/transfer-settings", settingForm({ 1: ["unset", "connect"] }));
    await post("/contacts/10/transfer-settings", settingForm({ 1: ["unset", "block"] }));

    // 担当者10 は会社7 の担当者。会社の設定は会社単位、担当者の設定は担当者単位に入る
    const shown = detailSettings(await get("/contacts/10")).find((r) => r.target === "社長");
    expect(shown).toEqual({ target: "社長", contact: "つながない", company: "つなぐ", preferred: "contact" });
    expect(detailSettings(await get("/companies/7")).find((r) => r.target === "社長")?.company).toBe("つなぐ");
  });

  it("つなぐ・つながないの設定には作成者・作成日時・更新者・更新日時が出て、未設定には出ない（AC-AUD-01 の設定）", async () => {
    await post("/companies/7/transfer-settings", settingForm({ 2: ["unset", "block"] }));
    const row = await env.DB.prepare(
      "SELECT created_at, updated_at FROM company_transfer_settings WHERE company_id = 7 AND target_id = 2",
    ).first<{ created_at: string; updated_at: string }>();
    if (!row) throw new Error("設定が保存されていません");

    const page = await get("/companies/7");
    const kikuchi = text(rowOf(page, "菊地"));
    expect(kikuchi).toContain(`作成 ${formatJst(row.created_at)} ${EDITOR}`);
    expect(kikuchi).toContain(`更新 ${formatJst(row.updated_at)} ${EDITOR}`);
    for (const target of ["社長", "益岡", "木村"]) {
      const unset = text(rowOf(page, target));
      expect(unset).not.toContain("作成");
      expect(unset).not.toContain("更新");
    }
  });

  it("変更がなければ確認に進まない", async () => {
    const html = await post("/contacts/1/transfer-settings/confirm", settingForm({}));
    expect(html).toContain("変更する取次先がありません");
  });
});
