// D1 版データ源: 取次先ごとの会社設定・担当者設定と「優先」（DB設計 6.1、仕様書 5.4.3）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { readTransferRows } from "../src/data/d1.ts";
import { fixtures } from "../src/data/fixtures.generated.ts";
import { preferredSide } from "../src/domain/transfer.ts";
import type { SettingState } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

beforeEach(() => seedCommonData());

const ACTIVE_TARGETS = ["社長", "菊地", "益岡", "木村"];

/** 共通ダミーデータでの設定（行が無ければ「未設定」） */
const companySetting = (companyId: number, targetId: number): SettingState =>
  fixtures.company_transfer_settings.find((s) => s.company_id === companyId && s.target_id === targetId)?.status ??
  "unset";
const contactSetting = (contactId: number, targetId: number): SettingState =>
  fixtures.contact_transfer_settings.find((s) => s.contact_id === contactId && s.target_id === targetId)?.status ??
  "unset";

describe("readTransferRows", () => {
  it("会社だけを指定すると、会社設定を返し、担当者設定はすべて「未設定」（DB設計 6.1）", async () => {
    // 会社1: 社長=つなぐ、菊地=つながない（DP-06）
    const [rows] = await readTransferRows(env.DB, [{ companyId: 1, contactId: null }]);
    expect(rows).toEqual([
      {
        target_id: 1,
        display_name: "社長",
        company_status: "connect",
        contact_status: "unset",
        preferred_side: "company",
      },
      {
        target_id: 2,
        display_name: "菊地",
        company_status: "block",
        contact_status: "unset",
        preferred_side: "company",
      },
      { target_id: 3, display_name: "益岡", company_status: "unset", contact_status: "unset", preferred_side: null },
      { target_id: 4, display_name: "木村", company_status: "unset", contact_status: "unset", preferred_side: null },
    ]);
  });

  it("担当者を指定すると、会社設定と担当者設定の両方を返し、担当者設定があれば担当者側が「優先」", async () => {
    // 会社2: 社長=つなぐ、菊地=未設定。その担当者2: 社長=つなぐ、菊地=つながない（DP-06）
    const [rows] = await readTransferRows(env.DB, [{ companyId: 2, contactId: 2 }]);
    expect(rows?.slice(0, 2)).toEqual([
      {
        target_id: 1,
        display_name: "社長",
        company_status: "connect",
        contact_status: "connect",
        preferred_side: "contact",
      },
      {
        target_id: 2,
        display_name: "菊地",
        company_status: "unset",
        contact_status: "block",
        preferred_side: "contact",
      },
    ]);
  });

  it("削除済みの取次先は出さず、sort_order の順に並べる（DB設計 4.3）", async () => {
    // 会社22 は削除済みの取次先（佐野）にだけ設定がある
    const [rows] = await readTransferRows(env.DB, [{ companyId: 22, contactId: null }]);
    expect(rows?.map((r) => r.display_name)).toEqual(ACTIVE_TARGETS);
    expect(rows?.every((r) => r.company_status === "unset")).toBe(true);

    await env.DB.prepare("UPDATE transfer_targets SET sort_order = 0 WHERE id = 4").run();
    const [reordered] = await readTransferRows(env.DB, [{ companyId: 22, contactId: null }]);
    expect(reordered?.map((r) => r.display_name)).toEqual(["木村", "社長", "菊地", "益岡"]);
  });

  it("「未設定」に戻して行が消えた組は「未設定」になる（DB設計 4.4）", async () => {
    await env.DB.prepare("DELETE FROM company_transfer_settings WHERE company_id = 1 AND target_id = 2").run();
    const [rows] = await readTransferRows(env.DB, [{ companyId: 1, contactId: null }]);
    expect(rows?.find((r) => r.target_id === 2)).toMatchObject({ company_status: "unset", preferred_side: null });
  });

  it("複数の組をまとめて読み、指定した順に返す。すべての担当者で preferredSide と同じ「優先」になる", async () => {
    const owners = fixtures.contacts.map((ct) => ({ companyId: ct.company_id, contactId: ct.id as number | null }));
    owners.push({ companyId: 1, contactId: null });
    const result = await readTransferRows(env.DB, owners);
    expect(result).toHaveLength(owners.length);

    owners.forEach((owner, i) => {
      const rows = result[i] ?? [];
      expect(rows.map((r) => r.display_name)).toEqual(ACTIVE_TARGETS);
      for (const row of rows) {
        const company_status = companySetting(owner.companyId, row.target_id);
        const contact_status = owner.contactId === null ? "unset" : contactSetting(owner.contactId, row.target_id);
        expect(row).toEqual({
          target_id: row.target_id,
          display_name: row.display_name,
          company_status,
          contact_status,
          preferred_side: preferredSide(company_status, contact_status),
        });
      }
    });
  });

  it("組が無ければ問い合わせずに空を返す", async () => {
    expect(await readTransferRows(env.DB, [])).toEqual([]);
  });
});
