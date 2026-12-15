// 非機能: 表示のエスケープ（AC-NFR-02）と、ログに個人情報を出さないこと（AC-NFR-03）を D1 版のアプリで確かめる
// （仕様書 7.1、9.10）
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "a@example.test" };

beforeEach(() => seedCommonData());

const get = (path: string) => app.request(`${BASE}${path}`, {}, localEnv);
const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const SCRIPT = "<script>alert(1)</script>";
const ESCAPED = "&lt;script&gt;alert(1)&lt;/script&gt;";

describe("HTML タグ風の文字列をそのまま表示する（AC-NFR-02）", () => {
  it("会社名に <script>alert(1)</script> を登録すると、検索結果・詳細で文字列として表示され、スクリプトにならない", async () => {
    const res = await post("/companies", { name: SCRIPT, name_kana: "すくりぷとしょうじ", request_token: "t-nfr-02" });
    expect(res.status).toBe(303);
    const detailPath = res.headers.get("Location") ?? "";

    for (const path of [`/?q=${encodeURIComponent("すくりぷとしょうじ")}`, detailPath]) {
      const html = await (await get(path)).text();
      expect(html, path).toContain(ESCAPED);
      expect(html, path).not.toContain(SCRIPT);
    }
  });

  it("取次メモの相手の会社名・伝言に入れても、一覧で文字列として表示され、スクリプトにならない", async () => {
    const res = await post("/memos", {
      caller_company_name: SCRIPT,
      caller_phone: "0300009902",
      // 一覧の先頭に出るよう、共通ダミーデータより新しい受電日時にする
      received_at: "2026-12-15 09:00",
      purpose: "message",
      message: `伝言 ${SCRIPT}`,
      addressee_id: "2",
      request_token: "t-nfr-02-memo",
    });
    expect(res.status).toBe(303);

    const html = await (await get("/memos?handled=all")).text();
    expect(html).toContain(ESCAPED);
    expect(html).not.toContain(SCRIPT);
  });
});

describe("ログに氏名・電話番号・メモの内容を出さない（AC-NFR-03）", () => {
  const logged: string[] = [];

  beforeEach(() => {
    logged.length = 0;
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    }
  });
  afterEach(() => vi.restoreAllMocks());

  it("氏名「山田 太郎」・電話 0300000001 を登録・検索し、取次メモを登録しても、ログに出ない", async () => {
    const NAME = "山田 太郎";
    const PHONE = "0300000001";
    const MEMO = "ログ確認用のメモの内容";
    const MESSAGE = "ログ確認用の伝言の内容";

    const contact = await post("/contacts", {
      company_id: "2",
      name: NAME,
      name_kana: "やまだ たろう",
      phone: PHONE,
      memo: MEMO,
      request_token: "t-nfr-03",
      confirm_duplicate: "1",
    });
    expect(contact.status).toBe(303);
    for (const q of [PHONE, NAME, "山田太郎"]) {
      expect((await get(`/?q=${encodeURIComponent(q)}`)).status).toBe(200);
    }
    expect((await get(`/memos/candidates?caller_phone=${PHONE}`)).status).toBe(200);
    const memo = await post("/memos", {
      caller_name: NAME,
      caller_phone: PHONE,
      received_at: "2026-11-05 09:30",
      purpose: "message",
      message: MESSAGE,
      memo: MEMO,
      addressee_id: "2",
      request_token: "t-nfr-03-memo",
    });
    expect(memo.status).toBe(303);
    expect((await get(`/memos?keyword=${encodeURIComponent(NAME)}`)).status).toBe(200);

    // ログは出ている（リクエストのログ）が、個人情報は含まない
    expect(logged.length).toBeGreaterThan(0);
    const all = logged.join("\n");
    for (const secret of [
      NAME,
      "山田",
      "太郎",
      PHONE,
      MEMO,
      MESSAGE,
      encodeURIComponent("山田"),
      encodeURIComponent(NAME),
      encodeURIComponent(MEMO),
    ]) {
      expect(all, secret).not.toContain(secret);
    }
  });
});
