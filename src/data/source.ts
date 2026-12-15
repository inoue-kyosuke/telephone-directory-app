// ルートがデータを取り出す・書き込むための関数の型
// mock.ts（仮データ版）と d1.ts（D1 版）が実装する。どちらを使うかは src/app.tsx の
// createApp に渡して決める。ルートと画面は変えずに済む。
//
// 書き込みの約束（本実装で守ること。DB設計・CLAUDE.md）
// - user は JWT のメールアドレス。作成者・更新者・対処者に使う
// - 削除は論理削除。検索・一覧・件数には deleted_at IS NULL を付ける
// - 編集・削除・対処済みの切り替えは version、取次設定は変更前の値で競合を検知する
// - 新規登録は requestToken で二重送信を抑止する

import type { CompanyInput, ContactInput, MemoInput, SettingChange } from "../domain/forms.ts";
import type { SearchTerm } from "../domain/search.ts";
import type {
  Addressee,
  CallerCandidate,
  CallerPrefill,
  CompanyDetail,
  CompanyOption,
  ContactDetail,
  ContactDuplicates,
  HandledResult,
  HeaderData,
  MemoDetail,
  MemoFilter,
  MemoListPage,
  SearchResultPage,
  TargetSummary,
  WriteResult,
} from "../domain/types.ts";

export type DataSource = {
  // ---- S-00・S-01
  /** ログインユーザーに対応する取次先と、自分宛ての未対処件数（DB設計 6.2） */
  getHeader(userEmail: string): Promise<HeaderData>;
  /** 会社・担当者の検索（仕様書 5.5）。page は 1 始まり */
  searchParties(term: SearchTerm, page: number): Promise<SearchResultPage>;

  // ---- 会社（S-02・S-04・S-07）
  /** 有効な会社の詳細。削除済み・無いなら null */
  getCompanyDetail(id: number): Promise<CompanyDetail | null>;
  /** 有効な会社の選択肢（担当者の所属会社） */
  listCompanyOptions(): Promise<CompanyOption[]>;
  /** 重複の警告（仕様書 5.2.1）。excludeId は編集中の会社 */
  findCompanyDuplicates(input: CompanyInput, excludeId: number | null): Promise<string[]>;
  /** linkMemoId: 取次メモから登録に来たとき、そのメモ1件をこの会社に紐付ける（仕様書 5.6.1） */
  createCompany(
    input: CompanyInput,
    requestToken: string,
    linkMemoId: number | null,
    user: string,
  ): Promise<WriteResult>;
  updateCompany(id: number, version: number, input: CompanyInput, user: string): Promise<WriteResult>;
  /** 会社と、所属する有効な担当者を同じ削除日時で削除する（DB設計 6.3） */
  deleteCompany(id: number, version: number, user: string): Promise<WriteResult>;

  // ---- 担当者（S-03・S-04・S-07）
  getContactDetail(id: number): Promise<ContactDetail | null>;
  findContactDuplicates(input: ContactInput, excludeId: number | null): Promise<ContactDuplicates>;
  /** linkMemoId: 取次メモから登録に来たとき、そのメモ1件をこの担当者に紐付ける（仕様書 5.6.1） */
  createContact(
    input: ContactInput,
    requestToken: string,
    linkMemoId: number | null,
    user: string,
  ): Promise<WriteResult>;
  updateContact(id: number, version: number, input: ContactInput, user: string): Promise<WriteResult>;
  deleteContact(id: number, version: number, user: string): Promise<WriteResult>;

  // ---- 取次設定（S-02・S-03）
  /** 会社の取次設定を変えたとき「優先」の対象が変わる担当者の人数（その取次先が未設定の有効な担当者） */
  countPreferenceImpact(companyId: number, targetId: number): Promise<number>;
  /** 取次設定をまとめて変更する。変更前の値が今の値と違えば競合（DB設計 4.4） */
  changeTransferSettings(
    owner: { kind: "company" | "contact"; id: number },
    changes: SettingChange[],
    user: string,
  ): Promise<WriteResult>;

  // ---- 取次先（S-08）
  /** 有効な取次先と、宛先になっている未対処の取次メモの件数 */
  listTargets(): Promise<TargetSummary[]>;
  getTarget(id: number): Promise<TargetSummary | null>;
  deleteTarget(id: number, version: number, user: string): Promise<WriteResult>;

  // ---- 取次メモ（S-05・S-06・S-07）
  listMemos(filter: MemoFilter, page: number): Promise<MemoListPage>;
  /** 絞り込み・選択肢用の宛先。includeDeleted なら削除済みの取次先も含める */
  listAddressees(includeDeleted: boolean): Promise<Addressee[]>;
  getMemo(id: number): Promise<MemoDetail | null>;
  /** 相手の候補（仕様書 6.4: 電話番号の完全一致 → 氏名と会社名の完全一致 → 会社名の完全一致） */
  findCallerCandidates(input: {
    company_name: string | null;
    name: string | null;
    phone: string | null;
  }): Promise<CallerCandidate[]>;
  /** 登録済みの相手を選んだときの自動入力の値。有効でなければ null */
  getCallerPrefill(kind: "contact" | "company", id: number): Promise<CallerPrefill | null>;
  createMemo(input: MemoInput, requestToken: string, user: string): Promise<WriteResult>;
  updateMemo(id: number, version: number, input: MemoInput, user: string): Promise<WriteResult>;
  setMemoHandled(id: number, version: number, handled: boolean, user: string): Promise<HandledResult>;
  deleteMemo(id: number, version: number, user: string): Promise<WriteResult>;
};
