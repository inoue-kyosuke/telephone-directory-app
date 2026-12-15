// D1 版データ源と画面: 取次設定の変更（仕様書 5.4.1、5.4.2、5.7、DB設計 4.4・7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { SettingChange } from "../src/domain/forms.ts";
import { seedCommonData } from "./seed.ts";
import { detailSettings } from "./transfer-html.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const EDITOR = "a@example.test";

beforeEach(() => seedCommonData());

const post = (path: string, form: Record<string, string>, user = EDITOR) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE, "HX-Request": "true" } },
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user },
  );

type SettingRow = {
  target_id: number;
  status: string;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
};

const companyRows = async (id: number) =>
  (
    await env.DB.prepare("SELECT * FROM company_transfer_settings WHERE company_id = ? ORDER BY target_id")
      .bind(id)
      .all<SettingRow>()
  ).results;

const contactRows = async (id: number) =>
  (
    await env.DB.prepare("SELECT * FROM contact_transfer_settings WHERE contact_id = ? ORDER BY target_id")
      .bind(id)
      .all<SettingRow>()
  ).results;

/** 取次先ごとの状態（行の無い取次先は出さない） */
const statuses = (rows: SettingRow[]) => Object.fromEntries(rows.map((r) => [r.target_id, r.status]));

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

const change = (target_id: number, before: SettingChange["before"], after: SettingChange["after"]) => ({
  target_id,
  before,
  after,
});

describe("changeTransferSettings", () => {
  it("未設定 → つながない で行を作り、作成者・更新者は JWT のメールアドレス、日時を記録する（AC-RULE-02）", async () => {
    // 会社7（ほしぞら印刷）はどの取次先も未設定
    const result = await data.changeTransferSettings({ kind: "company", id: 7 }, [change(2, "unset", "block")], EDITOR);
    expect(result).toEqual({ ok: true, id: 7 });
    const [row] = await companyRows(7);
    expect(row).toMatchObject({ target_id: 2, status: "block", created_by: EDITOR, updated_by: EDITOR });
    expect(row?.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(row?.created_at).toBe(row?.updated_at);
  });

  it("つなぐ ⇔ つながない は行を書き換え、更新者・更新日時を変え、作成者・作成日時は変えない", async () => {
    await env.DB.prepare(
      `UPDATE company_transfer_settings SET created_by = 'x@example.test', created_at = '2026-01-01T00:00:00Z',
         updated_by = 'x@example.test', updated_at = '2026-01-01T00:00:00Z'
       WHERE company_id = 1 AND target_id = 2`,
    ).run();
    const result = await data.changeTransferSettings(
      { kind: "company", id: 1 },
      [change(2, "block", "connect")],
      EDITOR,
    );
    expect(result).toEqual({ ok: true, id: 1 });
    const row = (await companyRows(1)).find((r) => r.target_id === 2);
    expect(row).toMatchObject({
      status: "connect",
      created_by: "x@example.test",
      created_at: "2026-01-01T00:00:00Z",
      updated_by: EDITOR,
    });
    expect(row?.updated_at).not.toBe("2026-01-01T00:00:00Z");
  });

  it("社長だけを変えると社長のみ変わり、ほかの取次先は変わらない（AC-RULE-05）", async () => {
    // 担当者8: 社長=未設定、菊地=つなぐ
    const before = await contactRows(8);
    expect(statuses(before)).toEqual({ 2: "connect" });

    const result = await data.changeTransferSettings(
      { kind: "contact", id: 8 },
      [change(1, "unset", "connect")],
      EDITOR,
    );
    expect(result).toEqual({ ok: true, id: 8 });
    const after = await contactRows(8);
    expect(statuses(after)).toEqual({ 1: "connect", 2: "connect" });
    expect(after.find((r) => r.target_id === 2)).toEqual(before.find((r) => r.target_id === 2));
  });

  it("「未設定」に戻すと、その組の行を物理削除する（AC-RULE-20）", async () => {
    // 担当者2: 菊地=つながない（a@example.test が設定）→ b@example.test が未設定に戻す
    await env.DB.prepare(
      "UPDATE contact_transfer_settings SET updated_by = 'a@example.test' WHERE contact_id = 2 AND target_id = 2",
    ).run();
    const result = await data.changeTransferSettings(
      { kind: "contact", id: 2 },
      [change(2, "block", "unset")],
      "b@example.test",
    );
    expect(result).toEqual({ ok: true, id: 2 });
    expect(statuses(await contactRows(2))).toEqual({ 1: "connect" });
  });

  it("複数の取次先をまとめて変更できる", async () => {
    // 担当者6: 菊地=つなぐ、木村=つながない
    const result = await data.changeTransferSettings(
      { kind: "contact", id: 6 },
      [change(1, "unset", "block"), change(2, "connect", "block"), change(4, "block", "unset")],
      EDITOR,
    );
    expect(result).toEqual({ ok: true, id: 6 });
    expect(statuses(await contactRows(6))).toEqual({ 1: "block", 2: "block" });
  });

  it("存在しない取次先・削除済みの取次先を指定すると「対象なし」で、何も保存しない（AC-RULE-15）", async () => {
    for (const targetId of [9999, 5]) {
      const result = await data.changeTransferSettings(
        { kind: "company", id: 7 },
        [change(1, "unset", "connect"), change(targetId, "unset", "connect")],
        EDITOR,
      );
      expect(result).toEqual({ ok: false, reason: "notfound" });
      expect(await companyRows(7)).toEqual([]);
    }
  });

  it("削除済み・無い会社・担当者、所属会社が削除済みの担当者は「対象なし」で、何も保存しない（DB設計 4.4・7）", async () => {
    // 会社27 は削除済み、担当者47 は削除済み
    expect(
      await data.changeTransferSettings({ kind: "company", id: 27 }, [change(1, "unset", "connect")], EDITOR),
    ).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(
      await data.changeTransferSettings({ kind: "company", id: 9999 }, [change(1, "unset", "connect")], EDITOR),
    ).toEqual({ ok: false, reason: "notfound" });
    expect(
      await data.changeTransferSettings({ kind: "contact", id: 47 }, [change(1, "unset", "connect")], EDITOR),
    ).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(await contactRows(47)).toEqual([]);

    await env.DB.prepare("UPDATE companies SET deleted_at = '2026-12-01T00:00:00Z' WHERE id = 6").run();
    expect(
      await data.changeTransferSettings({ kind: "contact", id: 9 }, [change(1, "unset", "connect")], EDITOR),
    ).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(statuses(await contactRows(9))).toEqual({ 2: "block", 3: "connect" });
  });

  it("変更前の値が今の値と違えば「競合」で、ほかの取次先の変更も保存しない（DB設計 4.4）", async () => {
    // 担当者6: 菊地=つなぐ、木村=つながない。社長は正しいが、菊地の変更前が違う
    const before = await contactRows(6);
    const result = await data.changeTransferSettings(
      { kind: "contact", id: 6 },
      [change(1, "unset", "connect"), change(2, "block", "unset"), change(4, "block", "connect")],
      EDITOR,
    );
    expect(result).toEqual({ ok: false, reason: "conflict" });
    expect(await contactRows(6)).toEqual(before);

    // 未設定 → つなぐ のとき、もう行があれば競合（他の人が先に設定した）
    const already = await data.changeTransferSettings(
      { kind: "contact", id: 6 },
      [change(2, "unset", "block")],
      EDITOR,
    );
    expect(already).toEqual({ ok: false, reason: "conflict" });
    expect(await contactRows(6)).toEqual(before);
  });
});

describe("取次設定の変更の確定（D1 版のアプリ）", () => {
  it("確定すると保存され、変更した取次先だけが変わる（AC-RULE-02・AC-RULE-05）", async () => {
    const res = await post(
      "/contacts/8/transfer-settings",
      settingForm({ 1: ["unset", "connect"], 2: ["connect", "connect"] }),
    );
    expect(await res.text()).toContain("取次設定を変更しました");
    expect(statuses(await contactRows(8))).toEqual({ 1: "connect", 2: "connect" });
  });

  it("状態に3つ以外の値を送るとエラーになり、保存しない（AC-RULE-06）", async () => {
    const form = settingForm({ 1: ["unset", "connect"], 2: ["unset", "maybe"] });
    const confirm = await (await post("/companies/7/transfer-settings/confirm", form)).text();
    expect(confirm).toContain("選び直してください");
    const saved = await (await post("/companies/7/transfer-settings", form)).text();
    expect(saved).not.toContain("取次設定を変更しました");
    expect(await companyRows(7)).toEqual([]);
  });

  it("存在しない取次先・削除済みの取次先を送っても保存しない（AC-RULE-15）", async () => {
    for (const id of [5, 9999]) {
      const form = { ...settingForm({}), [`before_${id}`]: "unset", [`after_${id}`]: "connect" };
      const html = await (await post("/companies/7/transfer-settings", form)).text();
      expect(html).toContain("変更する取次先がありません");
      expect(await companyRows(7)).toEqual([]);
    }
  });

  it("別の人が「未設定」に戻すと「未設定」と表示され、その組の行が残らない（AC-RULE-20）", async () => {
    // 担当者2 の菊地を a@example.test が「つながない」にした状態から
    await env.DB.prepare(
      "UPDATE contact_transfer_settings SET updated_by = 'a@example.test' WHERE contact_id = 2 AND target_id = 2",
    ).run();
    const html = await (
      await post(
        "/contacts/2/transfer-settings",
        settingForm({ 1: ["connect", "connect"], 2: ["block", "unset"] }),
        "b@example.test",
      )
    ).text();
    expect(html).toContain("取次設定を変更しました");
    expect(detailSettings(html).find((r) => r.target === "菊地")?.contact).toBe("未設定");
    expect((await contactRows(2)).find((r) => r.target_id === 2)).toBeUndefined();
    expect(html).not.toContain("b@example.test");
  });
});
