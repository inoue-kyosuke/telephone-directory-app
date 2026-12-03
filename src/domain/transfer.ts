// 取次の判断（仕様書 5.4.3）
// 本実装では DB設計 6.1 の SELECT が同じ結果を返す。仮データと画面の表示はこの関数を使う。

import type { SettingState, TransferRow } from "./types.ts";

/**
 * 「優先」を付ける側を決める。
 * 担当者設定が「未設定」でなければ担当者、「未設定」なら会社。両方「未設定」なら優先なし。
 */
export function preferredSide(companyStatus: SettingState, contactStatus: SettingState): TransferRow["preferred_side"] {
  if (contactStatus !== "unset") return "contact";
  if (companyStatus !== "unset") return "company";
  return null;
}

/** 取次の判断に使う状態（優先される側の状態。優先なしなら「未設定」） */
export function effectiveStatus(row: TransferRow): SettingState {
  if (row.preferred_side === "contact") return row.contact_status;
  if (row.preferred_side === "company") return row.company_status;
  return "unset";
}

export const SETTING_LABELS: Record<SettingState, string> = {
  connect: "つなぐ",
  block: "つながない",
  unset: "未設定",
};

/** 色だけに頼らないための記号 */
export const SETTING_MARKS: Record<SettingState, string> = {
  connect: "○",
  block: "×",
  unset: "－",
};
