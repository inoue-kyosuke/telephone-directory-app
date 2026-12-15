// 画面モック用の DataSource: 仮データ（fixtures.generated.ts）から答えを作る
// 本実装では D1 版に置き換える。ここにある処理は、DB設計 5章・6章の SQL の代わり。
//
// - 書き込み（登録・保存・削除・設定変更）は仮データを変えない。結果（成功・競合・対象なし）だけを返す。
//   版（version）が違えば競合、削除済み・無い対象なら「対象なし」を返すので、画面の分岐は本実装と同じになる。
// - 登録の結果の ID は、仮データの同じ種類の先頭の ID を返す（登録後の画面に進むため）。
// - モック専用の状態切り替え（mockDataSourceFor）:
//     empty     … 0件（検索結果・取次メモ一覧・自分宛て未対処）
//     conflict  … 書き込みがすべて競合になる
//     notfound  … 詳細・編集の対象が見つからない

import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { displayName } from "../domain/format.ts";
import type { ContactInput, SettingChange } from "../domain/forms.ts";
import { normalizeText, SEARCH_PAGE_SIZE, type SearchTerm } from "../domain/search.ts";
import { preferredSide } from "../domain/transfer.ts";
import type {
  Addressee,
  CallerCandidate,
  CallMemo,
  Company,
  Contact,
  LinkedParty,
  MemoListItem,
  SearchCompany,
  SettingState,
  SettingUpdate,
  Tables,
  TransferRow,
  TransferTarget,
  WriteResult,
} from "../domain/types.ts";
import type { AppEnv } from "../types.ts";
import { fixtures } from "./fixtures.generated.ts";
import type { DataSource } from "./source.ts";

export const MOCK_SCENARIOS = ["empty", "conflict", "notfound"] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

export const MOCK_SCENARIO_LABELS: Record<MockScenario, string> = {
  empty: "0件の状態",
  conflict: "保存すると競合になる状態",
  notfound: "対象が見つからない状態",
};

export function parseMockScenario(value: string | undefined): MockScenario | null {
  return MOCK_SCENARIOS.find((s) => s === value) ?? null;
}

/**
 * createApp に渡す、仮データ版のデータ源の作り方。
 * モックの状態: ?_mock=empty|conflict|notfound で切り替え、?_mock=off で戻す。フォームの送信にも効くよう Cookie に残す
 */
export function mockDataSourceFor(c: Context<AppEnv>): DataSource {
  const requested = c.req.query("_mock");
  if (requested !== undefined) {
    setCookie(c, "_mock", requested === "off" ? "" : requested, { path: "/", httpOnly: true, sameSite: "Lax" });
  }
  const scenario = parseMockScenario(requested ?? getCookie(c, "_mock"));
  c.set("mock", { scenario });
  return createMockDataSource(scenario);
}

const MEMO_PAGE_SIZE = 20;

const isActive = (row: { deleted_at: string | null }) => row.deleted_at === null;
const byKana = (a: { kana_norm: string }, b: { kana_norm: string }) => a.kana_norm.localeCompare(b.kana_norm, "ja");

export function createMockDataSource(scenario: MockScenario | null, tables: Tables = fixtures): DataSource {
  const activeTargets = tables.transfer_targets
    .filter(isActive)
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);

  const findCompany = (id: number) =>
    scenario === "notfound" ? undefined : tables.companies.find((c) => c.id === id && isActive(c));
  const findContact = (id: number) =>
    scenario === "notfound" ? undefined : tables.contacts.find((c) => c.id === id && isActive(c));
  const findMemo = (id: number) =>
    scenario === "notfound" ? undefined : tables.call_memos.find((m) => m.id === id && isActive(m));
  const findTarget = (id: number) => (scenario === "notfound" ? undefined : activeTargets.find((t) => t.id === id));
  const membersOf = (companyId: number) =>
    tables.contacts.filter((ct) => ct.company_id === companyId && isActive(ct)).sort(byKana);

  function companyStatus(companyId: number, targetId: number): SettingState {
    return (
      tables.company_transfer_settings.find((s) => s.company_id === companyId && s.target_id === targetId)?.status ??
      "unset"
    );
  }

  function contactStatus(contactId: number | null, targetId: number): SettingState {
    if (contactId === null) return "unset";
    return (
      tables.contact_transfer_settings.find((s) => s.contact_id === contactId && s.target_id === targetId)?.status ??
      "unset"
    );
  }

  // DB設計 6.1 の SELECT と同じ形
  function transferRows(companyId: number, contactId: number | null): TransferRow[] {
    return activeTargets.map((t) => {
      const company_status = companyStatus(companyId, t.id);
      const contact_status = contactStatus(contactId, t.id);
      return {
        target_id: t.id,
        display_name: t.display_name,
        company_status,
        contact_status,
        preferred_side: preferredSide(company_status, contact_status),
      };
    });
  }

  const activeTargetIds = new Set(activeTargets.map((t) => t.id));
  const settingUpdates = (rows: (SettingUpdate & { status: string })[]): SettingUpdate[] =>
    rows
      .filter((r) => activeTargetIds.has(r.target_id))
      .map(({ target_id, created_by, created_at, updated_by, updated_at }) => ({
        target_id,
        created_by,
        created_at,
        updated_by,
        updated_at,
      }));

  function addresseeOf(memo: CallMemo): Addressee {
    const t = tables.transfer_targets.find((x) => x.id === memo.addressee_id);
    return { id: memo.addressee_id, display_name: t?.display_name ?? "（不明）", deleted: !t || !isActive(t) };
  }

  function linkedOf(memo: CallMemo): LinkedParty | null {
    if (memo.linked_contact_id !== null) {
      const ct = tables.contacts.find((x) => x.id === memo.linked_contact_id);
      if (!ct) return null;
      const co = tables.companies.find((x) => x.id === ct.company_id);
      const label = co ? `${displayName(ct)}（${displayName(co)}）` : displayName(ct);
      return { kind: "contact", id: ct.id, label, deleted: !isActive(ct) };
    }
    if (memo.linked_company_id !== null) {
      const co = tables.companies.find((x) => x.id === memo.linked_company_id);
      if (!co) return null;
      return { kind: "company", id: co.id, label: displayName(co), deleted: !isActive(co) };
    }
    return null;
  }

  const unhandledFor = (targetId: number) =>
    scenario === "empty"
      ? 0
      : tables.call_memos.filter((m) => isActive(m) && m.addressee_id === targetId && m.handled_at === null).length;

  /** 書き込みの共通の判定: 対象が無ければ notfound、版が違う・競合の状態なら conflict */
  function write(row: { id: number; version: number } | undefined, version: number | null): WriteResult {
    if (!row) return { ok: false, reason: "notfound" };
    if (scenario === "conflict" || (version !== null && version !== row.version)) {
      return { ok: false, reason: "conflict" };
    }
    return { ok: true, id: row.id };
  }

  const firstId = (rows: { id: number; deleted_at: string | null }[]) => rows.find(isActive)?.id ?? 1;

  return {
    async getHeader(userEmail) {
      const me = activeTargets.find((t) => t.email !== null && t.email.toLowerCase() === userEmail.toLowerCase());
      if (!me) return { userEmail, myTarget: null, myUnhandledCount: null };
      return {
        userEmail,
        myTarget: { id: me.id, display_name: me.display_name },
        myUnhandledCount: unhandledFor(me.id),
      };
    },

    async searchParties(term, page) {
      const companies = scenario === "empty" ? [] : tables.companies.filter(isActive);
      const hits: SearchCompany[] = [];
      for (const company of companies) {
        const members = membersOf(company.id);
        const companyHit = matchesCompany(company, term);
        const contactHits = members.filter((ct) => matchesContact(ct, term));
        if (!companyHit && contactHits.length === 0) continue;

        // 会社がヒットしたら担当者を全員、担当者だけがヒットしたらその担当者だけを出す（仕様書 5.5）
        const shown = companyHit ? members : contactHits;
        const phoneMatched =
          term.kind === "digits" && (company.phone === term.digits || members.some((ct) => ct.phone === term.digits));
        hits.push({
          company,
          phoneMatched,
          companyTransfer: transferRows(company.id, null),
          contacts: shown.map((contact) => ({ contact, transfer: transferRows(company.id, contact.id) })),
          showingAllContacts: shown.length === members.length,
        });
      }

      // 電話番号が完全一致した会社を先頭に、同順位は会社のよみがな順（仕様書 5.5）
      hits.sort((a, b) => Number(b.phoneMatched) - Number(a.phoneMatched) || byKana(a.company, b.company));
      const totalPages = Math.max(1, Math.ceil(hits.length / SEARCH_PAGE_SIZE));
      const current = Math.min(Math.max(1, page), totalPages);
      return {
        companies: hits.slice((current - 1) * SEARCH_PAGE_SIZE, current * SEARCH_PAGE_SIZE),
        totalCompanies: hits.length,
        page: current,
        totalPages,
      };
    },

    // ---------------------------------------------------------------- 会社

    async getCompanyDetail(id) {
      const company = findCompany(id);
      if (!company) return null;
      return {
        company,
        transfer: transferRows(company.id, null),
        settingUpdates: settingUpdates(tables.company_transfer_settings.filter((s) => s.company_id === id)),
        contacts: membersOf(id).map((contact) => ({ contact, transfer: transferRows(id, contact.id) })),
      };
    },

    async listCompanyOptions() {
      return tables.companies
        .filter(isActive)
        .sort(byKana)
        .map((c) => ({ id: c.id, label: c.name ? `${c.name}（${c.name_kana}）` : c.name_kana }));
    },

    async findCompanyDuplicates(input, excludeId) {
      const nameNorm = input.name ? normalizeText(input.name) : null;
      const kanaNorm = normalizeText(input.name_kana);
      const warnings: string[] = [];
      for (const c of tables.companies.filter((x) => isActive(x) && x.id !== excludeId)) {
        if (nameNorm !== null && c.name_norm === nameNorm) {
          warnings.push(`同じ会社名の会社「${displayName(c)}」が登録されています`);
        } else if (c.kana_norm === kanaNorm) {
          warnings.push(`同じよみがなの会社「${displayName(c)}」が登録されています`);
        }
        if (input.phone !== null && c.phone === input.phone) {
          warnings.push(`同じ電話番号の会社「${displayName(c)}」が登録されています`);
        }
      }
      return warnings;
    },

    async createCompany() {
      return scenario === "conflict" ? { ok: false, reason: "conflict" } : { ok: true, id: firstId(tables.companies) };
    },

    async updateCompany(id, version) {
      return write(findCompany(id), version);
    },

    async deleteCompany(id, version) {
      return write(findCompany(id), version);
    },

    // ---------------------------------------------------------------- 担当者

    async getContactDetail(id) {
      const contact = findContact(id);
      const company = contact && tables.companies.find((c) => c.id === contact.company_id);
      if (!contact || !company) return null;
      return {
        contact,
        company,
        transfer: transferRows(company.id, contact.id),
        settingUpdates: settingUpdates(tables.contact_transfer_settings.filter((s) => s.contact_id === id)),
      };
    },

    async findContactDuplicates(input: ContactInput, excludeId) {
      const nameNorm = input.name ? normalizeText(input.name) : null;
      const kanaNorm = normalizeText(input.name_kana);
      const others = tables.contacts.filter((x) => isActive(x) && x.id !== excludeId);
      const blocked = others.some(
        (c) =>
          c.company_id === input.company_id &&
          c.phone === input.phone &&
          ((nameNorm !== null && c.name_norm === nameNorm) || c.kana_norm === kanaNorm),
      );
      const warnings = others
        .filter((c) => c.phone === input.phone)
        .map((c) => {
          const co = tables.companies.find((x) => x.id === c.company_id);
          return `同じ電話番号の担当者「${displayName(c)}${co ? `（${displayName(co)}）` : ""}」が登録されています`;
        });
      return { blocked: blocked ? "同じ会社に同じ氏名・電話番号の担当者が登録済みです" : null, warnings };
    },

    async createContact(input) {
      if (!findCompany(input.company_id)) return { ok: false, reason: "notfound" };
      return scenario === "conflict" ? { ok: false, reason: "conflict" } : { ok: true, id: firstId(tables.contacts) };
    },

    async updateContact(id, version, input) {
      if (!findCompany(input.company_id)) return { ok: false, reason: "notfound" };
      return write(findContact(id), version);
    },

    async deleteContact(id, version) {
      return write(findContact(id), version);
    },

    // ---------------------------------------------------------------- 取次設定

    async countPreferenceImpact(companyId, targetId) {
      return membersOf(companyId).filter((ct) => contactStatus(ct.id, targetId) === "unset").length;
    },

    async changeTransferSettings(owner, changes: SettingChange[]) {
      const row = owner.kind === "company" ? findCompany(owner.id) : findContact(owner.id);
      if (!row) return { ok: false, reason: "notfound" };
      for (const change of changes) {
        if (!activeTargetIds.has(change.target_id)) return { ok: false, reason: "notfound" };
        const current =
          owner.kind === "company"
            ? companyStatus(owner.id, change.target_id)
            : contactStatus(owner.id, change.target_id);
        if (scenario === "conflict" || current !== change.before) return { ok: false, reason: "conflict" };
      }
      return { ok: true, id: owner.id };
    },

    // ---------------------------------------------------------------- 取次先

    async listTargets() {
      return activeTargets.map((target) => ({ target, unhandledCount: unhandledFor(target.id) }));
    },

    async getTarget(id) {
      const target = findTarget(id);
      return target ? { target, unhandledCount: unhandledFor(id) } : null;
    },

    async deleteTarget(id, version) {
      return write(findTarget(id) as TransferTarget | undefined, version);
    },

    // ---------------------------------------------------------------- 取次メモ

    async listMemos(filter, page) {
      const keyword = filter.keyword.trim() === "" ? null : normalizeText(filter.keyword);
      const items = (scenario === "empty" ? [] : tables.call_memos)
        .filter(isActive)
        .filter((m) => filter.addressee === "all" || m.addressee_id === filter.addressee)
        .filter((m) => filter.handled === "all" || (filter.handled === "handled") === (m.handled_at !== null))
        .filter((m) => filter.purpose === null || m.purpose === filter.purpose)
        .filter(
          (m) =>
            keyword === null ||
            [m.caller_company_name, m.caller_name, m.caller_phone, m.message, m.memo].some(
              (v) => v !== null && normalizeText(v).includes(keyword),
            ),
        )
        .sort((a, b) => b.received_at.localeCompare(a.received_at) || b.id - a.id)
        .map((memo): MemoListItem => ({ memo, addressee: addresseeOf(memo) }));
      const totalPages = Math.max(1, Math.ceil(items.length / MEMO_PAGE_SIZE));
      const current = Math.min(Math.max(1, page), totalPages);
      return {
        items: items.slice((current - 1) * MEMO_PAGE_SIZE, current * MEMO_PAGE_SIZE),
        total: items.length,
        page: current,
        totalPages,
      };
    },

    async listAddressees(includeDeleted) {
      return tables.transfer_targets
        .filter((t) => includeDeleted || isActive(t))
        .sort((a, b) => Number(!isActive(a)) - Number(!isActive(b)) || a.sort_order - b.sort_order)
        .map((t) => ({ id: t.id, display_name: t.display_name, deleted: !isActive(t) }));
    },

    async getMemo(id) {
      const memo = findMemo(id);
      if (!memo) return null;
      return { memo, addressee: addresseeOf(memo), linked: linkedOf(memo) };
    },

    async findCallerCandidates({ company_name, name, phone }) {
      const candidates: CallerCandidate[] = [];
      const add = (c: CallerCandidate) => {
        if (!candidates.some((x) => x.kind === c.kind && x.id === c.id)) candidates.push(c);
      };
      const companies = tables.companies.filter(isActive);
      const companyLabel = (id: number) => {
        const co = companies.find((c) => c.id === id);
        return co ? displayName(co) : "";
      };
      const contacts = tables.contacts.filter(isActive);

      // 1. 電話番号の完全一致（担当者・会社）
      if (phone) {
        for (const ct of contacts.filter((c) => c.phone === phone)) {
          add(contactCandidate(ct, companyLabel(ct.company_id), "電話番号が一致"));
        }
        for (const co of companies.filter((c) => c.phone === phone)) add(companyCandidate(co, "電話番号が一致"));
      }
      const companyNorm = company_name ? normalizeText(company_name) : null;
      // 2. 氏名と会社名の完全一致
      if (name && companyNorm) {
        const nameNorm = normalizeText(name);
        for (const ct of contacts.filter((c) => c.name_norm === nameNorm || c.kana_norm === nameNorm)) {
          const co = companies.find((c) => c.id === ct.company_id);
          if (co && (co.name_norm === companyNorm || co.kana_norm === companyNorm)) {
            add(contactCandidate(ct, displayName(co), "会社名と氏名が一致"));
          }
        }
      }
      // 3. 会社名の完全一致
      if (companyNorm) {
        for (const co of companies.filter((c) => c.name_norm === companyNorm || c.kana_norm === companyNorm)) {
          add(companyCandidate(co, "会社名が一致"));
        }
      }
      return candidates;
    },

    async getCallerPrefill(kind, id) {
      if (kind === "contact") {
        const ct = findContact(id);
        const co = ct && findCompany(ct.company_id);
        if (!ct || !co) return null;
        return {
          linked: { kind, id, label: `${displayName(ct)}（${displayName(co)}）`, deleted: false },
          caller_company_name: displayName(co),
          caller_name: displayName(ct),
          caller_phone: ct.phone,
        };
      }
      const co = findCompany(id);
      if (!co) return null;
      return {
        linked: { kind, id, label: displayName(co), deleted: false },
        caller_company_name: displayName(co),
        caller_name: null,
        caller_phone: co.phone,
      };
    },

    async createMemo(input) {
      if (!findTarget(input.addressee_id)) return { ok: false, reason: "notfound" };
      if (input.linked_contact_id !== null && !findContact(input.linked_contact_id)) {
        return { ok: false, reason: "notfound" };
      }
      if (input.linked_company_id !== null && !findCompany(input.linked_company_id)) {
        return { ok: false, reason: "notfound" };
      }
      return scenario === "conflict" ? { ok: false, reason: "conflict" } : { ok: true, id: firstId(tables.call_memos) };
    },

    async updateMemo(id, version, input) {
      const memo = findMemo(id);
      // 宛先を変えない編集なら、削除済みの取次先のまま保存できる（仕様書 5.3）
      if (memo && input.addressee_id !== memo.addressee_id && !findTarget(input.addressee_id)) {
        return { ok: false, reason: "notfound" };
      }
      return write(memo, version);
    },

    async setMemoHandled(id, version, handled, user) {
      const memo = findMemo(id);
      if (!memo) return { ok: false, reason: "notfound", item: null };
      const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
      const result = write(memo, version);
      if (!result.ok) {
        // 競合: 他の人が先に切り替えたものとして、その最新の状態を返す（AC-CONC-04）
        const latest: CallMemo = {
          ...memo,
          version: memo.version + 1,
          handled_at: handled ? now : null,
          handled_by: handled ? "other-user@example.test" : null,
        };
        return { ok: false, reason: result.reason, item: { memo: latest, addressee: addresseeOf(memo) } };
      }
      // 仮データは変えず、切り替えた後の状態を返す
      const updated: CallMemo = {
        ...memo,
        version: memo.version + 1,
        handled_at: handled ? now : null,
        handled_by: handled ? user : null,
        updated_at: now,
        updated_by: user,
      };
      return { ok: true, item: { memo: updated, addressee: addresseeOf(memo) } };
    },

    async deleteMemo(id, version) {
      return write(findMemo(id), version);
    },
  };
}

function matchesCompany(company: Company, term: SearchTerm): boolean {
  if (term.kind === "digits") return company.phone?.includes(term.digits) ?? false;
  return (company.name_norm?.includes(term.text) ?? false) || company.kana_norm.includes(term.text);
}

function matchesContact(contact: Contact, term: SearchTerm): boolean {
  if (term.kind === "digits") return contact.phone.includes(term.digits);
  return (contact.name_norm?.includes(term.text) ?? false) || contact.kana_norm.includes(term.text);
}

function contactCandidate(ct: Contact, companyLabel: string, reason: string): CallerCandidate {
  return {
    kind: "contact",
    id: ct.id,
    company_label: companyLabel,
    name_label: displayName(ct),
    phone: ct.phone,
    reason,
  };
}

function companyCandidate(co: Company, reason: string): CallerCandidate {
  return { kind: "company", id: co.id, company_label: displayName(co), name_label: null, phone: co.phone, reason };
}
