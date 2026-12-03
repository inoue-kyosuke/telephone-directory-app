// 入力チェック（仕様書 5.2・5.6.1・6.3、受け入れ条件 9.2・9.3・9.6）
// フォームの値を調べ、保存する値（DB の列と同じ形）か、項目ごとのエラーを返す。
// DB を使わない処理なので、仮データでも本実装でもこのまま使う。

import { parseJstInput } from "./format.ts";
import type { Purpose, SettingState } from "./types.ts";

/** フォームから受け取った値。同じ名前が複数送られたときは配列になる */
export type RawForm = Record<string, string | string[] | File | (string | File)[] | undefined>;

export type FieldErrors<F extends string> = Partial<Record<F, string>>;
export type FormResult<F extends string, T> = { ok: true; value: T } | { ok: false; errors: FieldErrors<F> };

export const MESSAGES = {
  notFound: "対象が見つかりません",
  conflict: "他の人が先に更新しました。画面を読み込み直してください",
} as const;

// ---------------------------------------------------------------- 共通

/** 文字列として1つだけ受け取る。無い・複数・ファイルなら undefined */
export function one(raw: RawForm, key: string): string | undefined {
  const v = raw[key];
  return typeof v === "string" ? v : undefined;
}

/** 前後の空白を除き、空なら null（任意項目の未入力は NULL） */
function optionalText(raw: RawForm, key: string): string | null {
  const v = (one(raw, key) ?? "").trim();
  return v === "" ? null : v;
}

function tooLong(value: string | null, max: number): boolean {
  return value !== null && [...value].length > max;
}

/** 電話番号: 半角数字のみ・15桁以内。自動変換はしない（6.3） */
function checkPhone(value: string | null, required: boolean): string | undefined {
  if (value === null) return required ? "電話番号を入力してください" : undefined;
  if (!/^[0-9]+$/.test(value)) return "電話番号は半角数字のみ(ハイフンなし)で入力してください";
  if (value.length > 15) return "電話番号は15桁以内で入力してください";
  return undefined;
}

/** よみがな: ひらがな・カタカナ・長音・空白のみ。カタカナはひらがなにして保存する */
function checkKana(raw: string | null, max: number): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === null) return { ok: false, error: "よみがなを入力してください" };
  const value = raw
    .normalize("NFKC")
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/\s+/g, " ")
    .trim();
  if (!/^[ぁ-ゖー ]+$/.test(value)) return { ok: false, error: "よみがなはひらがな・カタカナで入力してください" };
  if ([...value].length > max) return { ok: false, error: `よみがなは${max}文字以内で入力してください` };
  return { ok: true, value };
}

function positiveInt(value: string | undefined): number | null {
  if (value === undefined || !/^[1-9][0-9]*$/.test(value)) return null;
  return Number(value);
}

// ---------------------------------------------------------------- 会社

export type CompanyField = "name" | "name_kana" | "phone" | "memo";
export type CompanyInput = { name: string | null; name_kana: string; phone: string | null; memo: string | null };

export function validateCompany(raw: RawForm): FormResult<CompanyField, CompanyInput> {
  const errors: FieldErrors<CompanyField> = {};
  const name = optionalText(raw, "name");
  if (tooLong(name, 100)) errors.name = "会社名は100文字以内で入力してください";
  const kana = checkKana(optionalText(raw, "name_kana"), 100);
  if (!kana.ok) errors.name_kana = kana.error;
  const phone = optionalText(raw, "phone");
  const phoneError = checkPhone(phone, false);
  if (phoneError) errors.phone = phoneError;
  const memo = optionalText(raw, "memo");
  if (tooLong(memo, 1000)) errors.memo = "メモは1000文字以内で入力してください";

  if (Object.keys(errors).length > 0 || !kana.ok) return { ok: false, errors };
  return { ok: true, value: { name, name_kana: kana.value, phone, memo } };
}

// ---------------------------------------------------------------- 担当者

export type ContactField = "company_id" | "name" | "name_kana" | "phone" | "memo";
export type ContactInput = {
  company_id: number;
  name: string | null;
  name_kana: string;
  phone: string;
  memo: string | null;
};

export function validateContact(raw: RawForm): FormResult<ContactField, ContactInput> {
  const errors: FieldErrors<ContactField> = {};
  const companyId = positiveInt(one(raw, "company_id"));
  if (companyId === null) errors.company_id = "所属会社を選択してください";
  const name = optionalText(raw, "name");
  if (tooLong(name, 50)) errors.name = "担当者名は50文字以内で入力してください";
  const kana = checkKana(optionalText(raw, "name_kana"), 50);
  if (!kana.ok) errors.name_kana = kana.error;
  const phone = optionalText(raw, "phone");
  const phoneError = checkPhone(phone, true);
  if (phoneError) errors.phone = phoneError;
  const memo = optionalText(raw, "memo");
  if (tooLong(memo, 1000)) errors.memo = "メモは1000文字以内で入力してください";

  if (Object.keys(errors).length > 0 || !kana.ok || companyId === null || phone === null) {
    return { ok: false, errors };
  }
  return { ok: true, value: { company_id: companyId, name, name_kana: kana.value, phone, memo } };
}

// ---------------------------------------------------------------- 取次メモ

export const PURPOSE_LABELS: Record<Purpose, string> = {
  callback: "折り返し希望",
  notify: "連絡があったことをお伝え希望",
  message: "伝言希望",
};

export const PURPOSES = Object.keys(PURPOSE_LABELS) as Purpose[];

export type MemoField =
  | "caller"
  | "caller_company_name"
  | "caller_name"
  | "caller_phone"
  | "received_at"
  | "purpose"
  | "message"
  | "memo"
  | "addressee_id";

export type MemoInput = {
  caller_company_name: string | null;
  caller_name: string | null;
  caller_phone: string | null;
  received_at: string;
  purpose: Purpose;
  message: string | null;
  memo: string | null;
  addressee_id: number;
  linked_contact_id: number | null;
  linked_company_id: number | null;
};

/**
 * 取次メモの入力チェック。now は「未来の日時」の判定に使う（分単位で比べる）。
 * 宛先・紐付け先が有効かどうかは DB を見ないと分からないので、保存時に DataSource で確かめる。
 */
export function validateMemo(raw: RawForm, now: Date): FormResult<MemoField, MemoInput> {
  const errors: FieldErrors<MemoField> = {};
  const companyName = optionalText(raw, "caller_company_name");
  const callerName = optionalText(raw, "caller_name");
  const phone = optionalText(raw, "caller_phone");
  if (tooLong(companyName, 100)) errors.caller_company_name = "相手の会社名は100文字以内で入力してください";
  if (tooLong(callerName, 50)) errors.caller_name = "相手の氏名は50文字以内で入力してください";
  const phoneError = checkPhone(phone, false);
  if (phoneError) errors.caller_phone = phoneError;
  if (companyName === null && callerName === null && phone === null) {
    errors.caller = "相手の会社名・氏名・電話番号のいずれかを入力してください";
  }

  const receivedAt = parseJstInput(one(raw, "received_at") ?? "");
  if (receivedAt === null) {
    errors.received_at = "受電日時を正しく入力してください";
  } else if (Date.parse(receivedAt) > Math.floor(now.getTime() / 60000) * 60000) {
    errors.received_at = "受電日時に未来の日時は入力できません";
  }

  const purposeRaw = one(raw, "purpose");
  const purpose = PURPOSES.find((p) => p === purposeRaw);
  if (!purpose) errors.purpose = "用件を選択してください";
  if (purpose === "callback" && phone === null && !errors.caller) {
    errors.caller_phone = "折り返し希望のときは電話番号を入力してください";
  }

  const message = optionalText(raw, "message");
  if (tooLong(message, 1000)) errors.message = "伝言は1000文字以内で入力してください";
  if (purpose === "message" && message === null) errors.message = "伝言を入力してください";
  const memo = optionalText(raw, "memo");
  if (tooLong(memo, 1000)) errors.memo = "メモは1000文字以内で入力してください";

  // 宛先は1名だけ（AC-MEMO-25）。2つ以上送られたらエラー
  const addresseeId = positiveInt(one(raw, "addressee_id"));
  if (addresseeId === null) errors.addressee_id = "宛先を選択してください";

  // 紐付けは担当者か会社のどちらか1つ（担当者を選んだら会社は持たない）
  const linkedContactId = positiveInt(one(raw, "linked_contact_id"));
  const linkedCompanyId = linkedContactId === null ? positiveInt(one(raw, "linked_company_id")) : null;

  if (Object.keys(errors).length > 0 || receivedAt === null || !purpose || addresseeId === null) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      caller_company_name: companyName,
      caller_name: callerName,
      caller_phone: phone,
      received_at: receivedAt,
      purpose,
      message,
      memo,
      addressee_id: addresseeId,
      linked_contact_id: linkedContactId,
      linked_company_id: linkedCompanyId,
    },
  };
}

// ---------------------------------------------------------------- 取次設定の変更

export type SettingChange = { target_id: number; before: SettingState; after: SettingState };

const SETTING_STATES: SettingState[] = ["connect", "block", "unset"];

/**
 * 取次設定の変更内容を読む。フォームは取次先ごとに before_<id>（変更前）と after_<id>（変更後）を送る。
 * 変更のない取次先は含めない。状態が3つ以外の値なら null（AC-RULE-06）。
 */
export function parseSettingChanges(raw: RawForm, targetIds: number[]): SettingChange[] | null {
  const changes: SettingChange[] = [];
  for (const id of targetIds) {
    const before = SETTING_STATES.find((s) => s === one(raw, `before_${id}`));
    const after = SETTING_STATES.find((s) => s === one(raw, `after_${id}`));
    if (!before || !after) return null;
    if (before !== after) changes.push({ target_id: id, before, after });
  }
  return changes;
}

// ---------------------------------------------------------------- 削除の確認

/** 削除の確認入力が対象名と一致するか。全角半角をそろえ、空白を除いて比べる（仕様書 5.3） */
export function confirmMatches(input: string, expected: string): boolean {
  const norm = (s: string) => s.normalize("NFKC").replace(/\s/g, "");
  return norm(input) !== "" && norm(input) === norm(expected);
}
