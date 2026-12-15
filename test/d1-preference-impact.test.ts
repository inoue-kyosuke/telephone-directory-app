// D1 版データ源: 会社設定の変更で「優先」の対象が変わる担当者の人数（仕様書 5.4.2、DB設計 4.4・6.1）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);

beforeEach(() => seedCommonData());

const setContact = (contactId: number, targetId: number, status: "connect" | "block") =>
  env.DB.prepare(
    `INSERT INTO contact_transfer_settings (contact_id, target_id, status, created_by, updated_by)
     VALUES (?, ?, ?, 'x@example.test', 'x@example.test')`,
  )
    .bind(contactId, targetId, status)
    .run();

describe("countPreferenceImpact", () => {
  it("会社の有効な担当者のうち、その取次先が未設定の担当者だけを数える（仕様書 5.4.2）", async () => {
    // 会社3: 有効な担当者4・5、削除済みの担当者47。どの担当者も取次設定は未設定
    await setContact(4, 2, "connect");
    await setContact(5, 3, "block");
    await setContact(47, 1, "connect");

    // 社長: 4・5 とも未設定（削除済みの47 は数えない）
    expect(await data.countPreferenceImpact(3, 1)).toBe(2);
    // 菊地: 4 は「つなぐ」なので数えない
    expect(await data.countPreferenceImpact(3, 2)).toBe(1);
    // 益岡: 5 は「つながない」なので数えない
    expect(await data.countPreferenceImpact(3, 3)).toBe(1);
    // 木村: 2人とも未設定
    expect(await data.countPreferenceImpact(3, 4)).toBe(2);
  });

  it("削除済みの担当者だけ未設定でも数えない。担当者のいない会社は0", async () => {
    await setContact(4, 1, "block");
    await setContact(5, 1, "connect");
    expect(await data.countPreferenceImpact(3, 1)).toBe(0);
    expect(await data.countPreferenceImpact(9999, 1)).toBe(0);
  });
});
