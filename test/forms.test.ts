// 入力チェック（受け入れ条件 9.2・9.3・9.6 の文言）

import { describe, expect, it } from "vitest";
import { parseJstInput } from "../src/domain/format.ts";
import {
  confirmMatches,
  parseSettingChanges,
  validateCompany,
  validateContact,
  validateMemo,
} from "../src/domain/forms.ts";

describe("会社の入力チェック", () => {
  it("よみがなが空なら保存しない（AC-CO-02）", () => {
    const r = validateCompany({ name: "テスト商事", name_kana: "" });
    expect(r).toEqual({ ok: false, errors: { name_kana: "よみがなを入力してください" } });
  });

  it("よみがなのカタカナはひらがなにする（AC-CO-05）。英字は不可（AC-CO-04）", () => {
    expect(validateCompany({ name_kana: "ミライ" })).toMatchObject({ ok: true, value: { name_kana: "みらい" } });
    expect(validateCompany({ name_kana: "abc" })).toMatchObject({
      ok: false,
      errors: { name_kana: "よみがなはひらがな・カタカナで入力してください" },
    });
  });

  it("会社名は100文字まで（AC-CO-03）。空なら NULL（AC-CO-08）", () => {
    expect(validateCompany({ name: "あ".repeat(101), name_kana: "てすと" })).toMatchObject({
      errors: { name: "会社名は100文字以内で入力してください" },
    });
    expect(validateCompany({ name: "  ", name_kana: "てすと", phone: "" })).toEqual({
      ok: true,
      value: { name: null, name_kana: "てすと", phone: null, memo: null },
    });
  });

  it("電話番号はハイフン・全角は不可、16桁は不可（AC-CO-10）", () => {
    for (const phone of ["03-0000-0010", "０３００００００１０"]) {
      expect(validateCompany({ name_kana: "てすと", phone })).toMatchObject({
        errors: { phone: "電話番号は半角数字のみ(ハイフンなし)で入力してください" },
      });
    }
    expect(validateCompany({ name_kana: "てすと", phone: "0".repeat(16) })).toMatchObject({
      errors: { phone: "電話番号は15桁以内で入力してください" },
    });
  });
});

describe("担当者の入力チェック", () => {
  const ok = { company_id: "1", name: "山田 太郎", name_kana: "やまだ たろう", phone: "0300000001" };

  it("先頭の0を保ったまま保存する（AC-CT-01）", () => {
    expect(validateContact(ok)).toMatchObject({ ok: true, value: { company_id: 1, phone: "0300000001" } });
  });

  it("電話番号は必須で、空白入り・英字入りは不可（AC-CT-04・AC-CT-06）", () => {
    expect(validateContact({ ...ok, phone: "" })).toMatchObject({ errors: { phone: "電話番号を入力してください" } });
    expect(validateContact({ ...ok, phone: "030000 0001" })).toMatchObject({
      errors: { phone: "電話番号は半角数字のみ(ハイフンなし)で入力してください" },
    });
  });

  it("所属会社を選ばなければ保存しない（AC-CT-08）", () => {
    expect(validateContact({ ...ok, company_id: "" })).toMatchObject({
      errors: { company_id: "所属会社を選択してください" },
    });
  });
});

describe("取次メモの入力チェック", () => {
  const now = new Date("2026-11-18T01:00:00Z"); // JST 2026-11-18 10:00
  const ok = {
    caller_company_name: "テスト商事",
    received_at: "2026-11-18 10:00",
    purpose: "notify",
    addressee_id: "2",
  };

  it("用件・宛先が無ければ保存しない（AC-MEMO-03・AC-MEMO-07）", () => {
    const r = validateMemo({ ...ok, purpose: "", addressee_id: "" }, now);
    expect(r).toMatchObject({
      errors: { purpose: "用件を選択してください", addressee_id: "宛先を選択してください" },
    });
  });

  it("宛先を2名送ったら保存しない（AC-MEMO-25）", () => {
    expect(validateMemo({ ...ok, addressee_id: ["2", "3"] }, now)).toMatchObject({
      errors: { addressee_id: "宛先を選択してください" },
    });
  });

  it("相手情報が全部空なら保存しない（AC-MEMO-06）", () => {
    expect(validateMemo({ ...ok, caller_company_name: "" }, now)).toMatchObject({
      errors: { caller: "相手の会社名・氏名・電話番号のいずれかを入力してください" },
    });
  });

  it("折り返し希望は電話番号が必須（AC-MEMO-26）。お伝え希望なら不要（AC-MEMO-27）", () => {
    expect(validateMemo({ ...ok, purpose: "callback" }, now)).toMatchObject({
      errors: { caller_phone: "折り返し希望のときは電話番号を入力してください" },
    });
    expect(validateMemo(ok, now)).toMatchObject({ ok: true });
  });

  it("伝言希望は伝言が必須（AC-MEMO-18）", () => {
    expect(validateMemo({ ...ok, purpose: "message" }, now)).toMatchObject({
      errors: { message: "伝言を入力してください" },
    });
  });

  it("受電日時は未来不可・不正な値は不可（AC-MEMO-30・AC-MEMO-32）", () => {
    expect(validateMemo({ ...ok, received_at: "2026-11-18 10:01" }, now)).toMatchObject({
      errors: { received_at: "受電日時に未来の日時は入力できません" },
    });
    expect(validateMemo({ ...ok, received_at: "2026-13-45 99:99" }, now)).toMatchObject({
      errors: { received_at: "受電日時を正しく入力してください" },
    });
    expect(validateMemo({ ...ok, received_at: "2026-11-05T09:30" }, now)).toMatchObject({
      ok: true,
      value: { received_at: "2026-11-05T00:30:00Z" },
    });
  });

  it("紐付けは担当者か会社のどちらか1つ", () => {
    const r = validateMemo({ ...ok, linked_contact_id: "1", linked_company_id: "1" }, now);
    expect(r).toMatchObject({ ok: true, value: { linked_contact_id: 1, linked_company_id: null } });
  });
});

describe("その他", () => {
  it("JST の入力を UTC にする", () => {
    expect(parseJstInput("2026-01-01 08:59")).toBe("2025-12-31T23:59:00Z");
    expect(parseJstInput("2026-02-30 10:00")).toBeNull();
  });

  it("取次設定の変更は、変わった取次先だけを返し、不正な値は弾く（AC-RULE-05・AC-RULE-06）", () => {
    const form = { before_1: "unset", after_1: "connect", before_2: "connect", after_2: "connect" };
    expect(parseSettingChanges(form, [1, 2])).toEqual([{ target_id: 1, before: "unset", after: "connect" }]);
    expect(parseSettingChanges({ ...form, after_2: "maybe" }, [1, 2])).toBeNull();
  });

  it("削除の確認は全角半角・空白の違いを許す（AC-DEL-10）", () => {
    expect(confirmMatches("山田太郎", "山田 太郎")).toBe(true);
    expect(confirmMatches("山田　太郎", "山田 太郎")).toBe(true);
    expect(confirmMatches("山田 次郎", "山田 太郎")).toBe(false);
    expect(confirmMatches("", "")).toBe(false);
  });
});
