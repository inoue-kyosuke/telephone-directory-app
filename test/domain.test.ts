import { describe, expect, it } from "vitest";
import { displayName, formatJst, formatPhone } from "../src/domain/format.ts";
import { normalizeText, parseSearchTerm, SEARCH_MESSAGES } from "../src/domain/search.ts";
import { effectiveStatus, preferredSide } from "../src/domain/transfer.ts";

describe("検索語のチェック（仕様書 5.5）", () => {
  it("空の検索語は検索しない", () => {
    expect(parseSearchTerm("  ")).toEqual({ ok: false, message: SEARCH_MESSAGES.empty });
  });

  it("数字のみの検索語は、ハイフン・全角数字・空白を除いて4桁以上を求める", () => {
    expect(parseSearchTerm("03-0")).toEqual({ ok: false, message: SEARCH_MESSAGES.digitsTooShort });
    expect(parseSearchTerm("０３－００ ００")).toEqual({ ok: true, term: { kind: "digits", digits: "030000" } });
  });

  it("文字を含む検索語は、正規化して2文字以上を求める", () => {
    expect(parseSearchTerm("み")).toEqual({ ok: false, message: SEARCH_MESSAGES.textTooShort });
    expect(parseSearchTerm("ミライ")).toEqual({ ok: true, term: { kind: "text", text: "みらい" } });
  });

  it("正規化は全角半角・空白・英字の大小・カタカナとひらがなをそろえる", () => {
    expect(normalizeText("ＡＢＣ　ﾄﾚｰﾃﾞｨﾝｸﾞ")).toBe("abcとれーでぃんぐ");
  });
});

describe("「優先」の判定（仕様書 5.4.3）", () => {
  it.each([
    ["connect", "block", "contact"],
    ["block", "connect", "contact"],
    ["unset", "block", "contact"],
    ["connect", "unset", "company"],
    ["unset", "unset", null],
  ] as const)("会社=%s・担当者=%s なら %s が優先", (company, contact, expected) => {
    expect(preferredSide(company, contact)).toBe(expected);
  });

  it("取次の判断には優先される側の状態を使い、優先なしなら「未設定」", () => {
    const row = { target_id: 1, display_name: "社長" };
    expect(
      effectiveStatus({ ...row, company_status: "connect", contact_status: "block", preferred_side: "contact" }),
    ).toBe("block");
    expect(
      effectiveStatus({ ...row, company_status: "connect", contact_status: "unset", preferred_side: "company" }),
    ).toBe("connect");
    expect(effectiveStatus({ ...row, company_status: "unset", contact_status: "unset", preferred_side: null })).toBe(
      "unset",
    );
  });
});

describe("表示の整形", () => {
  it("UTC の日時を JST で表示する", () => {
    expect(formatJst("2026-11-02T15:05:00Z")).toBe("2026-11-03 00:05");
  });

  it("電話番号を空白で区切る（保存値は数字のみのまま）", () => {
    expect(formatPhone("09000000001")).toBe("090 0000 0001");
    expect(formatPhone("0300000001")).toBe("03 0000 0001");
    expect(formatPhone("0451234567")).toBe("0451234567");
  });

  it("名前が空ならよみがなを表示名にする", () => {
    expect(displayName({ name: null, name_kana: "やまだしょうてん" })).toBe("やまだしょうてん");
    expect(displayName({ name: "株式会社みらい求人", name_kana: "みらいきゅうじん" })).toBe("株式会社みらい求人");
  });
});
