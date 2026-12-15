// 業務データの型
// - 「DB の行」は docs/db-design-step1.md 4章・migrations/0002 と同じ名前と形にする。
// - 「画面に渡すデータ」は views が受け取る形。views は DB を知らず、これを表示するだけにする。
// - 日時は UTC の ISO 8601 文字列のまま渡し、表示するときに JST へ変換する（format.ts）。

// ---------------------------------------------------------------- DB の行

/** 共通カラム（DB設計 3.1） */
export type Audit = {
  version: number;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
  /** 削除日時。有効なら null */
  deleted_at: string | null;
};

/** 会社（companies） */
export type Company = Audit & {
  id: number;
  name: string | null;
  name_kana: string;
  phone: string | null;
  memo: string | null;
  name_norm: string | null;
  kana_norm: string;
  request_token: string | null;
};

/** 担当者（contacts） */
export type Contact = Audit & {
  id: number;
  company_id: number;
  name: string | null;
  name_kana: string;
  phone: string;
  memo: string | null;
  name_norm: string | null;
  kana_norm: string;
  request_token: string | null;
};

/** 取次先（transfer_targets） */
export type TransferTarget = Audit & {
  id: number;
  display_name: string;
  email: string | null;
  sort_order: number;
};

/** 取次設定の行の状態。行が無い組は「未設定」 */
export type TransferStatus = "connect" | "block";

type SettingAudit = Pick<Audit, "created_by" | "created_at" | "updated_by" | "updated_at">;

/** 取次設定（会社単位: company_transfer_settings） */
export type CompanyTransferSetting = SettingAudit & { company_id: number; target_id: number; status: TransferStatus };

/** 取次設定（担当者単位: contact_transfer_settings） */
export type ContactTransferSetting = SettingAudit & { contact_id: number; target_id: number; status: TransferStatus };

/** 用件: 折り返し希望 / 連絡があったことをお伝え希望 / 伝言希望 */
export type Purpose = "callback" | "notify" | "message";

/** 取次メモ（call_memos）。created_by が受電者 */
export type CallMemo = Audit & {
  id: number;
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
  handled_at: string | null;
  handled_by: string | null;
  request_token: string | null;
};

/** 全テーブルの行（テストで使う共通ダミーデータ test/fixtures.generated.ts の入れ物） */
export type Tables = {
  transfer_targets: TransferTarget[];
  companies: Company[];
  contacts: Contact[];
  company_transfer_settings: CompanyTransferSetting[];
  contact_transfer_settings: ContactTransferSetting[];
  call_memos: CallMemo[];
};

// ---------------------------------------------------------------- 取次の判断

/** 画面で扱う取次設定の状態。「未設定」を含む */
export type SettingState = TransferStatus | "unset";

/** 取次先ごとの会社設定・担当者設定と「優先」（DB設計 6.1 の SELECT の結果と同じ形） */
export type TransferRow = {
  target_id: number;
  display_name: string;
  company_status: SettingState;
  /** 会社だけを特定したときは "unset" */
  contact_status: SettingState;
  /** 「優先」を付ける側。両方「未設定」なら null */
  preferred_side: "company" | "contact" | null;
};

// ---------------------------------------------------------------- 画面に渡すデータ

/** S-00 共通ヘッダー */
export type HeaderData = {
  userEmail: string;
  /** ログインユーザーに対応する有効な取次先。対応しない人は null（件数を出さない） */
  myTarget: { id: number; display_name: string } | null;
  /** 自分宛ての未対処の取次メモの件数。myTarget が null なら null */
  myUnhandledCount: number | null;
};

/** S-01 検索結果の担当者1人分 */
export type SearchContact = { contact: Contact; transfer: TransferRow[] };

/** S-01 検索結果の会社1社分 */
export type SearchCompany = {
  company: Company;
  /** 会社または担当者の電話番号が検索語と完全一致した */
  phoneMatched: boolean;
  /** 会社単位の取次設定（contact_status はすべて "unset"） */
  companyTransfer: TransferRow[];
  contacts: SearchContact[];
  /** false なら、ヒットした担当者だけを表示している（「この会社の担当者をすべて表示」を出す） */
  showingAllContacts: boolean;
};

/** S-01 検索結果（1ページ分）。会社を単位に数える */
export type SearchResultPage = {
  companies: SearchCompany[];
  totalCompanies: number;
  page: number;
  totalPages: number;
};

/** 取次設定の行の作成・最終更新（行がある＝つなぐ・つながないの取次先だけ。未設定に戻すと行ごと消える） */
export type SettingUpdate = {
  target_id: number;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
};

/** S-02 会社詳細 */
export type CompanyDetail = {
  company: Company;
  /** 会社単位の取次設定（contact_status はすべて "unset"） */
  transfer: TransferRow[];
  settingUpdates: SettingUpdate[];
  /** 所属する有効な担当者と、その担当者の取次設定 */
  contacts: SearchContact[];
};

/** S-03 担当者詳細 */
export type ContactDetail = {
  contact: Contact;
  company: Company;
  transfer: TransferRow[];
  /** 担当者単位の取次設定の最終更新 */
  settingUpdates: SettingUpdate[];
};

/** 所属会社の選択肢 */
export type CompanyOption = { id: number; label: string };

/** 取次メモの宛先（削除済みの取次先も表示のために含む） */
export type Addressee = { id: number; display_name: string; deleted: boolean };

/** S-08 取次先一覧の1行 */
export type TargetSummary = { target: TransferTarget; unhandledCount: number };

/** S-05 取次メモ一覧の絞り込み */
export type MemoFilter = {
  addressee: number | "all";
  handled: "unhandled" | "handled" | "all";
  purpose: Purpose | null;
  keyword: string;
};

/** S-05 取次メモ一覧の1行 */
export type MemoListItem = { memo: CallMemo; addressee: Addressee };

export type MemoListPage = { items: MemoListItem[]; total: number; page: number; totalPages: number };

/** 取次メモの紐付け先 */
export type LinkedParty = { kind: "contact" | "company"; id: number; label: string; deleted: boolean };

/** S-06 取次メモの編集 */
export type MemoDetail = { memo: CallMemo; addressee: Addressee; linked: LinkedParty | null };

/** 取次メモの相手の候補（仕様書 6.4） */
export type CallerCandidate = {
  kind: "contact" | "company";
  id: number;
  company_label: string;
  name_label: string | null;
  phone: string | null;
  /** 候補になった理由（「電話番号が一致」など） */
  reason: string;
};

/** 登録済みの相手を選んだときに自動入力する値 */
export type CallerPrefill = {
  linked: LinkedParty;
  caller_company_name: string | null;
  caller_name: string | null;
  caller_phone: string | null;
};

/** 保存・削除の結果。競合（version・変更前の値が違う）と、対象が無い（削除済みなど）を区別する */
export type WriteResult = { ok: true; id: number } | { ok: false; reason: "conflict" | "notfound" };

/** 対処済みの切り替えの結果。競合のときも最新の状態を返す（AC-CONC-04） */
export type HandledResult = { ok: boolean; reason?: "conflict" | "notfound"; item: MemoListItem | null };

/** 担当者の重複（仕様書 5.2.2）: 登録不可と、確認すれば保存できる警告 */
export type ContactDuplicates = { blocked: string | null; warnings: string[] };
