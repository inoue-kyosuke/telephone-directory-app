// D1 版データ源と画面: 会社詳細（S-02）・担当者詳細（S-03）（仕様書 5.4.3、5.8.2、DB設計 6.1）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";
import { detailSettings } from "./transfer-html.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";

beforeEach(() => seedCommonData());

function get(path: string) {
  return app.request(`${BASE}${path}`, {}, { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" });
}

async function pageHtml(path: string) {
  const res = await get(path);
  expect(res.status).toBe(200);
  return res.text();
}

const TARGETS = ["社長", "菊地", "益岡", "木村"];

describe("getCompanyDetail", () => {
  it("会社と、会社単位の取次設定・その最終更新・所属する有効な担当者を返す", async () => {
    const detail = await data.getCompanyDetail(1);
    expect(detail?.company.name).toBe("株式会社みらい求人");
    expect(detail?.transfer.map((t) => [t.display_name, t.company_status, t.contact_status])).toEqual([
      ["社長", "connect", "unset"],
      ["菊地", "block", "unset"],
      ["益岡", "unset", "unset"],
      ["木村", "unset", "unset"],
    ]);
    expect(detail?.settingUpdates.map((u) => u.target_id)).toEqual([1, 2]);
    expect(detail?.contacts.map((c) => c.contact.id)).toEqual([1]);
  });

  it("所属する担当者は、削除済みを除いてよみがな順に並べ、それぞれの取次設定を付ける", async () => {
    // 会社3: 担当者4（すずき）・5（たかはし）、47（さいとう）は削除済み
    const detail = await data.getCompanyDetail(3);
    expect(detail?.contacts.map((c) => c.contact.id)).toEqual([4, 5]);
    expect(detail?.contacts[0]?.transfer.map((t) => t.display_name)).toEqual(TARGETS);
  });

  it("取次設定の最終更新は、有効な取次先の行だけ", async () => {
    // 会社22 は削除済みの取次先（佐野）にだけ設定がある
    expect((await data.getCompanyDetail(22))?.settingUpdates).toEqual([]);
  });

  it("削除済み・無い会社は null", async () => {
    expect(await data.getCompanyDetail(27)).toBeNull();
    expect(await data.getCompanyDetail(9999)).toBeNull();
  });
});

describe("getContactDetail", () => {
  it("担当者と所属会社と、会社設定・担当者設定・「優先」と担当者単位の最終更新を返す", async () => {
    const detail = await data.getContactDetail(9);
    expect(detail?.contact.name).toBe("加藤 恵");
    expect(detail?.company.id).toBe(6);
    expect(detail?.transfer.find((t) => t.display_name === "菊地")).toMatchObject({
      company_status: "connect",
      contact_status: "block",
      preferred_side: "contact",
    });
    expect(detail?.settingUpdates.map((u) => u.target_id)).toEqual([2, 3]);
  });

  it("削除済み・無い担当者は null", async () => {
    expect(await data.getContactDetail(47)).toBeNull();
    expect(await data.getContactDetail(9999)).toBeNull();
  });

  it("所属会社が削除済みなら null（会社の削除に連動しなかった担当者が残っていても出さない）", async () => {
    await env.DB.prepare("UPDATE companies SET deleted_at = '2026-12-01T00:00:00Z' WHERE id = 6").run();
    expect(await data.getContactDetail(9)).toBeNull();
  });
});

describe("S-02 会社詳細・S-03 担当者詳細（D1 版）", () => {
  it("会社詳細に会社単位の取次設定、担当者詳細に担当者単位の取次設定の項目がある（AC-UI-03）", async () => {
    const company = await pageHtml("/companies/29");
    expect(company).toContain("株式会社ことのはデザイン");
    expect(company).toContain("会社の取次設定");
    expect(detailSettings(company).map((r) => r.target)).toEqual(TARGETS);
    expect(detailSettings(company).every((r) => r.contact === null)).toBe(true);
    // 所属する担当者も出す
    expect(company).toContain("宮本 健一");
    // 表示の段階には状態を変えるコントロールがない（AC-RULE-04）
    expect(company).not.toContain('name="after_');

    const contact = await pageHtml("/contacts/49");
    expect(contact).toContain("担当者の取次設定");
    expect(contact).toContain("会社の設定（参照）");
    expect(detailSettings(contact).map((r) => r.target)).toEqual(TARGETS);
  });

  it("会社設定と担当者設定が異なる担当者の詳細に、両方の値が出る（AC-RULE-17）", async () => {
    // AC-RULE-09: 担当者9 の菊地（会社 つなぐ × 担当者 つながない）
    const rule09 = detailSettings(await pageHtml("/contacts/9")).find((r) => r.target === "菊地");
    expect(rule09).toEqual({ target: "菊地", contact: "つながない", company: "つなぐ", preferred: "contact" });
    // AC-RULE-10: 担当者49 の菊地（会社 つながない × 担当者 つなぐ）
    const rule10 = detailSettings(await pageHtml("/contacts/49")).find((r) => r.target === "菊地");
    expect(rule10).toEqual({ target: "菊地", contact: "つなぐ", company: "つながない", preferred: "contact" });
  });

  it("未設定の会社・担当者の詳細は、空欄や別の言葉ではなく「未設定」と出る（AC-RULE-18）", async () => {
    // 会社7（ほしぞら印刷）と担当者10 は、どの取次先も未設定
    expect(detailSettings(await pageHtml("/companies/7"))).toEqual(
      TARGETS.map((target) => ({ target, contact: null, company: "未設定", preferred: null })),
    );
    expect(detailSettings(await pageHtml("/contacts/10"))).toEqual(
      TARGETS.map((target) => ({ target, contact: "未設定", company: "未設定", preferred: null })),
    );
  });

  it("削除済みの会社・担当者は「対象が見つかりません」", async () => {
    for (const path of ["/companies/27", "/contacts/47"]) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).toContain("対象が見つかりません");
    }
  });
});
