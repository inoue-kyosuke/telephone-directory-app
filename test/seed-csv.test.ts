// 共通ダミーデータ（seed/common/*.csv）が仕様書 8.2 の要件を満たす（AC-DATA-02・AC-DATA-05）
// DP の中身は seed/common/README.md の「含めたパターン」（確定したパターン）に合わせる。
// ID を決め打ちせず、データの条件で確かめる（CSV を作り直しても同じテストで確かめられるように）
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { type CsvRow, csvRows, parseCsv } from "../scripts/csv.ts";

const CSV = env.TEST_SEED_CSV;
const read = (file: string): CsvRow[] => csvRows(CSV[file] ?? "");

const targets = read("transfer_targets.csv");
const companies = read("companies.csv");
const contacts = read("contacts.csv");
const companySettings = read("company_transfer_settings.csv");
const contactSettings = read("contact_transfer_settings.csv");
const memos = read("call_memos.csv");
const loginUsers = read("login_users.csv");

/** CSV のセルの値（空欄は null。列名で引くので型の上では undefined もありうる） */
type Cell = string | null | undefined;
const isText = (v: Cell): v is string => typeof v === "string";

const active = (r: CsvRow) => r.deleted_at === null;
const activeCompanies = companies.filter(active);
const activeContacts = contacts.filter(active);
const activeMemos = memos.filter(active);
const membersOf = (companyId: Cell) => activeContacts.filter((c) => c.company_id === companyId);
const targetId = (displayName: string) => targets.find((t) => t.display_name === displayName)?.id ?? null;

type Status = "connect" | "block" | "unset";
const companyStatus = (companyId: Cell, target: Cell): Status =>
  (companySettings.find((s) => s.company_id === companyId && s.target_id === target)?.status as Status) ?? "unset";
const contactStatus = (contactId: Cell, target: Cell): Status =>
  (contactSettings.find((s) => s.contact_id === contactId && s.target_id === target)?.status as Status) ?? "unset";
const hasCompanySetting = (companyId: Cell) => companySettings.some((s) => s.company_id === companyId);
const hasContactSetting = (contactId: Cell) => contactSettings.some((s) => s.contact_id === contactId);

/** 受電日時（UTC）を JST の日付（YYYY-MM-DD）にする */
const jstDate = (iso: string) => new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
const isLastDayOfMonth = (ymd: string) => {
  const next = new Date(`${ymd}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCDate() === 1;
};

describe("CSV 形式・必須・形式（AC-DATA-05）", () => {
  const FILES = [
    "transfer_targets.csv",
    "companies.csv",
    "contacts.csv",
    "company_transfer_settings.csv",
    "contact_transfer_settings.csv",
    "call_memos.csv",
    "login_users.csv",
  ];

  it.each(FILES)("%s は CSV 形式で、すべての行の列数が1行目（列名）と同じ", (file) => {
    const text = CSV[file];
    expect(text, `${file} が無い`).toBeDefined();
    const records = parseCsv(text ?? "").filter((rec) => rec.some((cell) => cell !== ""));
    const [header, ...rows] = records;
    expect(header?.length).toBeGreaterThan(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveLength(header?.length ?? 0);
  });

  it("すべての会社・担当者でよみがなが空でない", () => {
    for (const r of [...companies, ...contacts]) expect(r.name_kana, `id=${r.id}`).not.toBeNull();
  });

  it("すべての担当者で電話番号が空でない", () => {
    for (const r of contacts) expect(r.phone, `担当者${r.id}`).not.toBeNull();
  });

  it("電話番号は空でなければ半角数字のみ15桁以内", () => {
    const phones = [
      ...companies.map((r) => r.phone),
      ...contacts.map((r) => r.phone),
      ...memos.map((r) => r.caller_phone),
    ].filter(isText);
    expect(phones.length).toBeGreaterThan(0);
    for (const p of phones) expect(p).toMatch(/^[0-9]{1,15}$/);
  });

  it("折り返し希望の取次メモはすべて電話番号が空でない", () => {
    const callbacks = memos.filter((m) => m.purpose === "callback");
    expect(callbacks.length).toBeGreaterThan(0);
    for (const m of callbacks) expect(m.caller_phone, `取次メモ${m.id}`).not.toBeNull();
  });

  it("すべての取次メモの宛先は1名（取次先の ID が1つ）", () => {
    const ids = new Set(targets.map((t) => t.id));
    for (const m of memos) {
      expect(m.addressee_id, `取次メモ${m.id}`).toMatch(/^[0-9]+$/);
      expect(ids.has(m.addressee_id), `取次メモ${m.id}`).toBe(true);
    }
  });

  it("対処済みの取次メモは対処日時・対処者が空でない", () => {
    const handled = memos.filter((m) => m.handled_at !== null || m.handled_by !== null);
    expect(handled.length).toBeGreaterThan(0);
    for (const m of handled) {
      expect(m.handled_at, `取次メモ${m.id}`).not.toBeNull();
      expect(m.handled_by, `取次メモ${m.id}`).not.toBeNull();
    }
  });
});

describe("DP-01〜DP-22 のそれぞれに該当するデータがある（AC-DATA-02）", () => {
  it("DP-01 会社単位だけ設定（その会社の担当者は全て未設定）", () => {
    const hit = activeCompanies.filter(
      (co) =>
        hasCompanySetting(co.id) &&
        membersOf(co.id).length > 0 &&
        membersOf(co.id).every((ct) => !hasContactSetting(ct.id)),
    );
    expect(hit.length).toBeGreaterThan(0);
  });

  it("DP-02 担当者単位だけ設定（会社は全取次先未設定）", () => {
    const hit = activeContacts.filter((ct) => hasContactSetting(ct.id) && !hasCompanySetting(ct.company_id));
    expect(hit.length).toBeGreaterThan(0);
  });

  const pairs = activeContacts.flatMap((ct) =>
    targets.filter(active).map((t) => ({
      company: companyStatus(ct.company_id, t.id),
      contact: contactStatus(ct.id, t.id),
    })),
  );

  it("DP-03 会社・担当者の両方を設定し、内容が一致", () => {
    expect(pairs.some((p) => p.company !== "unset" && p.company === p.contact)).toBe(true);
  });

  it("DP-04 両方を設定し食い違い（両方向）", () => {
    expect(pairs.some((p) => p.company === "connect" && p.contact === "block")).toBe(true);
    expect(pairs.some((p) => p.company === "block" && p.contact === "connect")).toBe(true);
  });

  it("DP-05 全取次先が未設定の会社・担当者", () => {
    const hit = activeCompanies.filter(
      (co) => !hasCompanySetting(co.id) && membersOf(co.id).some((ct) => !hasContactSetting(ct.id)),
    );
    expect(hit.length).toBeGreaterThan(0);
  });

  it("DP-06 第3回の例の構造（会社: 菊地つながない/社長つなぐ。別会社: 菊地未設定/社長つなぐ＋その担当者: 菊地つながない/社長つなぐ）", () => {
    const kikuchi = targetId("菊地");
    const president = targetId("社長");
    const first = activeCompanies.some(
      (co) => companyStatus(co.id, kikuchi) === "block" && companyStatus(co.id, president) === "connect",
    );
    const second = activeCompanies.some(
      (co) =>
        companyStatus(co.id, kikuchi) === "unset" &&
        companyStatus(co.id, president) === "connect" &&
        membersOf(co.id).some(
          (ct) => contactStatus(ct.id, kikuchi) === "block" && contactStatus(ct.id, president) === "connect",
        ),
    );
    expect(first).toBe(true);
    expect(second).toBe(true);
  });

  it("DP-07 同名の別会社（よみがな・電話番号が異なる）を2組以上", () => {
    const groups = new Map<string, CsvRow[]>();
    for (const co of activeCompanies) {
      if (!isText(co.name)) continue;
      groups.set(co.name, [...(groups.get(co.name) ?? []), co]);
    }
    const hit = [...groups.values()].filter(
      (g) =>
        g.length >= 2 &&
        new Set(g.map((c) => c.name_kana)).size === g.length &&
        new Set(g.map((c) => c.phone)).size === g.length,
    );
    expect(hit.length).toBeGreaterThanOrEqual(2);
  });

  it("DP-08 表記違い（半角カナ・全角英字）と、同じ漢字で読みが異なる氏名", () => {
    expect(companies.some((co) => /[ｦ-ﾟ]/.test(co.name ?? ""))).toBe(true);
    expect(companies.some((co) => /[Ａ-Ｚａ-ｚ]/.test(co.name ?? ""))).toBe(true);
    const sameNameOtherKana = activeContacts.some((a) =>
      activeContacts.some((b) => a.id !== b.id && a.name !== null && a.name === b.name && a.name_kana !== b.name_kana),
    );
    expect(sameNameOtherKana).toBe(true);
  });

  it("DP-09 同じ電話番号を複数の担当者が持つ（同一会社内・別会社間の両方）", () => {
    const sharing = (same: boolean) =>
      activeContacts.some((a) =>
        activeContacts.some((b) => a.id !== b.id && a.phone === b.phone && (a.company_id === b.company_id) === same),
      );
    expect(sharing(true)).toBe(true);
    expect(sharing(false)).toBe(true);
  });

  it("DP-10 担当者のいない会社", () => {
    expect(activeCompanies.some((co) => membersOf(co.id).length === 0)).toBe(true);
  });

  it("DP-11 会社名または氏名が空で、よみがなのみの会社・担当者", () => {
    expect(activeCompanies.some((co) => co.name === null && co.name_kana !== null)).toBe(true);
    expect(activeContacts.some((ct) => ct.name === null && ct.name_kana !== null)).toBe(true);
  });

  it("DP-12 氏名の空白ゆれ（空白なし・半角空白・全角空白）", () => {
    const names = activeContacts.map((ct) => ct.name).filter(isText);
    const groups = new Map<string, string[]>();
    for (const n of names) {
      const key = n.replace(/[ 　]/g, "");
      groups.set(key, [...(groups.get(key) ?? []), n]);
    }
    const hit = [...groups.values()].some(
      (g) => g.some((n) => !/[ 　]/.test(n)) && g.some((n) => n.includes(" ")) && g.some((n) => n.includes("　")),
    );
    expect(hit).toBe(true);
  });

  it("DP-13 長文（上限ちょうど）・改行・記号・HTMLタグ風の文字列・引用符を含むメモ", () => {
    const texts = [
      ...companies.map((r) => r.memo),
      ...contacts.map((r) => r.memo),
      ...memos.flatMap((r) => [r.message, r.memo]),
    ].filter(isText);
    expect(texts.some((t) => [...t].length === 1000)).toBe(true);
    expect(texts.some((t) => t.includes("\n"))).toBe(true);
    expect(texts.some((t) => /<[a-z]+[^>]*>/i.test(t))).toBe(true);
    expect(texts.some((t) => t.includes('"') && t.includes("'"))).toBe(true);
    expect(texts.some((t) => /[&%_\\,;]/.test(t))).toBe(true);
  });

  it("DP-14 削除済みの会社（配下担当者を含む）、削除済みの担当者単独、削除済みの取次メモ", () => {
    const deletedCompanies = companies.filter((co) => !active(co));
    expect(
      deletedCompanies.some((co) => contacts.some((ct) => ct.company_id === co.id && ct.deleted_at === co.deleted_at)),
    ).toBe(true);
    expect(contacts.some((ct) => !active(ct) && activeCompanies.some((co) => co.id === ct.company_id))).toBe(true);
    expect(memos.some((m) => !active(m))).toBe(true);
  });

  it("DP-15 取次メモ: 用件3種 × 対処済み/未対処 × 登録済み相手/未登録相手 の12通り", () => {
    const combos = new Set(
      activeMemos.map((m) =>
        [
          m.purpose,
          m.handled_at !== null ? "handled" : "unhandled",
          m.linked_contact_id !== null || m.linked_company_id !== null ? "linked" : "unlinked",
        ].join("/"),
      ),
    );
    for (const purpose of ["callback", "notify", "message"]) {
      for (const handled of ["handled", "unhandled"]) {
        for (const linked of ["linked", "unlinked"]) {
          expect(combos.has(`${purpose}/${handled}/${linked}`), `${purpose}/${handled}/${linked}`).toBe(true);
        }
      }
    }
  });

  it("DP-16 取次メモが20件を超える。会社が20社を超える検索結果", () => {
    // 一覧の初期表示（宛先=自分・未対処）で20件を超える取次先がいる
    const unhandledByAddressee = new Map<Cell, number>();
    for (const m of activeMemos.filter((m) => m.handled_at === null)) {
      unhandledByAddressee.set(m.addressee_id, (unhandledByAddressee.get(m.addressee_id) ?? 0) + 1);
    }
    expect(Math.max(...unhandledByAddressee.values())).toBeGreaterThan(20);
    // 同じ検索語（「株式会社」）に一致する有効な会社が20社を超える
    expect(activeCompanies.filter((co) => co.name?.includes("株式会社")).length).toBeGreaterThan(20);
  });

  it("DP-17 宛先が取次先4名それぞれのメモ", () => {
    const valid = targets.filter(active);
    expect(valid).toHaveLength(4);
    for (const t of valid)
      expect(
        activeMemos.some((m) => m.addressee_id === t.id),
        t.display_name ?? "",
      ).toBe(true);
  });

  it("DP-18 会社の電話番号を持つ会社（担当者の電話番号と異なる）、会社の電話番号が空の会社", () => {
    expect(
      activeCompanies.some(
        (co) =>
          co.phone !== null && membersOf(co.id).length > 0 && membersOf(co.id).every((ct) => ct.phone !== co.phone),
      ),
    ).toBe(true);
    expect(activeCompanies.some((co) => co.phone === null)).toBe(true);
  });

  it("DP-19 ログインユーザー: 取次先に対応するメールアドレスと、対応しないメールアドレス", () => {
    // README の確定パターン: メールアドレスを持つ有効な取次先（菊地・益岡・木村）すべてに対応するユーザーがいる。
    // 社長はメールアドレスを持たない（DB設計 4.3）ため、仕様書 8.2 の参考案「4名分」ではなく3名分
    const withEmail = targets.filter((t) => active(t) && t.email !== null);
    expect(withEmail.length).toBeGreaterThan(0);
    for (const t of withEmail) {
      expect(
        loginUsers.some((u) => u.transfer_target_id === t.id && u.email?.toLowerCase() === t.email?.toLowerCase()),
        t.display_name ?? "",
      ).toBe(true);
    }
    expect(loginUsers.some((u) => u.transfer_target_id === null)).toBe(true);
  });

  it("DP-20 担当者が多い会社（10人以上）", () => {
    expect(activeCompanies.some((co) => membersOf(co.id).length >= 10)).toBe(true);
  });

  it("DP-21 受電日時のバリエーション（日付をまたぐ、月末・年末、同じ日時の複数メモ）", () => {
    const times = memos.map((m) => m.received_at ?? "");
    // UTC と JST で日付が変わる
    expect(times.some((t) => t.slice(0, 10) !== jstDate(t))).toBe(true);
    // JST で月末・年末
    expect(times.some((t) => isLastDayOfMonth(jstDate(t)) && !jstDate(t).endsWith("-12-31"))).toBe(true);
    expect(times.some((t) => jstDate(t).endsWith("-12-31"))).toBe(true);
    // 同じ日時の複数メモ
    expect(new Set(times).size).toBeLessThan(times.length);
  });

  it("DP-22 削除済みの取次先（その取次先を宛先とする既存の取次メモを含む）", () => {
    const deleted = targets.filter((t) => !active(t));
    expect(deleted.some((t) => memos.some((m) => m.addressee_id === t.id))).toBe(true);
  });
});

describe("件数の目安（AC-DATA-01）", () => {
  it("会社20件以上、担当者40件以上、取次メモ30件以上", () => {
    expect(activeCompanies.length).toBeGreaterThanOrEqual(20);
    expect(activeContacts.length).toBeGreaterThanOrEqual(40);
    expect(activeMemos.length).toBeGreaterThanOrEqual(30);
  });

  it("削除済みの会社2件以上・担当者3件以上・取次メモ2件以上", () => {
    expect(companies.filter((r) => !active(r)).length).toBeGreaterThanOrEqual(2);
    expect(contacts.filter((r) => !active(r)).length).toBeGreaterThanOrEqual(3);
    expect(memos.filter((r) => !active(r)).length).toBeGreaterThanOrEqual(2);
  });

  it("取次先4名（社長・菊地・益岡・木村）が有効な取次先として存在する", () => {
    const names = targets.filter(active).map((t) => t.display_name);
    expect(names).toEqual(expect.arrayContaining(["社長", "菊地", "益岡", "木村"]));
  });
});

describe("電話番号・メールアドレスの形式（AC-DATA-03）", () => {
  const allFiles = Object.keys(CSV).filter((f) => f.endsWith(".csv"));
  const cells = allFiles.flatMap((f) => read(f).flatMap((r) => Object.values(r))).filter(isText);

  it("電話番号はすべて実在しない連番の形式（0 と1桁の後に 0 が4つ以上続き、末尾が4桁以内の番号）", () => {
    const phones = [
      ...companies.map((r) => r.phone),
      ...contacts.map((r) => r.phone),
      ...memos.map((r) => r.caller_phone),
    ].filter(isText);
    expect(phones.length).toBeGreaterThan(0);
    const notSequential = phones.filter((p) => !/^0[1-9]0{4,}\d{1,4}$/.test(p) || !/^\d{10,11}$/.test(p));
    expect(notSequential).toEqual([]);
  });

  it("メールアドレスはすべて @example.test", () => {
    const emails = cells.flatMap((v) => v.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g) ?? []);
    expect(emails.length).toBeGreaterThan(0);
    expect(emails.filter((e) => !e.toLowerCase().endsWith("@example.test"))).toEqual([]);
  });
});
