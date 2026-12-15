// 認証の共通AC を、D1 版のアプリ（共通ダミーデータ入り）の画面・htmx 部分更新で確かめる（仕様書 5.1、9.1）
import { env } from "cloudflare:workers";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { mockDataSourceFor } from "../src/data/mock.ts";
import { ACCESS_JWT_HEADER, type AccessOptions, UNAUTHORIZED_BODY } from "../src/middleware/access.ts";
import { seedCommonData } from "./seed.ts";

const TEAM_DOMAIN = "example-team.cloudflareaccess.com";
const AUD = "test-aud-tag";
const KID = "test-key";
const BASE = "https://call-memo-book.example.test";
const USER = "kikuchi@example.test";

// 本番と同じく Access の検証を行う設定
const productionEnv = { ...env, ENVIRONMENT: "production", ACCESS_TEAM_DOMAIN: TEAM_DOMAIN, ACCESS_AUD: AUD };

let access: AccessOptions;
let signingKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256" }] });
  access = { getKey: () => jwks };
});

beforeEach(() => seedCommonData());

function validJwt(email = USER) {
  return new SignJWT({ email })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(`https://${TEAM_DOMAIN}`)
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(signingKey);
}

const d1App = () => createApp((c) => createD1DataSource(c.env.DB), { access });
// D1 版でまだ実装していない画面（#33〜#37）は、同じ画面を仮データ版で確かめる
const mockApp = () => createApp(mockDataSourceFor, { access });

type Req = { method?: "GET" | "POST"; htmx?: boolean; token?: string; body?: Record<string, string> };

function request(app: ReturnType<typeof createApp>, path: string, { method = "GET", htmx, token, body }: Req = {}) {
  const headers: Record<string, string> = { Origin: BASE };
  if (htmx) headers["HX-Request"] = "true";
  if (token) headers[ACCESS_JWT_HEADER] = token;
  return app.request(
    `${BASE}${path}`,
    { method, headers, body: body ? new URLSearchParams(body) : undefined },
    productionEnv,
  );
}

describe("有効な JWT", () => {
  it("検索画面が 200 で表示される（AC-AUTH-01）", async () => {
    const res = await request(d1App(), "/", { token: await validJwt() });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>検索 | 電話取次</title>");
    // JWT のメールアドレスがログインユーザーになり、D1 の自分宛て件数が出る
    expect(html).toContain(USER);
    expect(html).toContain('href="/memos?addressee=2&amp;handled=unhandled"');
  });
});

describe("Cf-Access-Jwt-Assertion ヘッダなし（AC-AUTH-02）", () => {
  // 画面・htmx の部分更新・状態を変える送信。どれもルートまで進まない
  const cases: [string, string, Req][] = [
    ["画面（検索）", "/", {}],
    ["画面（検索結果）", `/?q=${encodeURIComponent("みらい")}`, {}],
    ["画面（会社詳細）", "/companies/1", {}],
    ["画面（取次メモ一覧）", "/memos", {}],
    ["htmx の部分更新（検索）", `/?q=${encodeURIComponent("みらい")}`, { htmx: true }],
    ["htmx の部分更新（取次メモの相手の候補）", "/memos/candidates?caller_phone=0300000001", { htmx: true }],
    [
      "htmx の部分更新（対処済みの切り替え）",
      "/memos/1/handled",
      { method: "POST", htmx: true, body: { version: "1" } },
    ],
    ["フォームの送信（会社の登録）", "/companies", { method: "POST", body: { name_kana: "てすと" } }],
  ];

  it.each(cases)("%s は 401 で、業務データも画面本文も含まない", async (_, path, req) => {
    const res = await request(d1App(), path, req);
    expect(res.status).toBe(401);
    const body = await res.text();
    expect(body).toBe(UNAUTHORIZED_BODY);
    expect(body).not.toContain("<html");
    expect(body).not.toContain("株式会社みらい求人");
  });

  it("ヘッダなし・不正な JWT で送った会社の登録は 401 で、D1 に届かない（AC-AUTH-06）", async () => {
    const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM companies").first<{ n: number }>())?.n;
    const before = await count();
    const body = { name_kana: "てすと", request_token: "t" };
    const otherKey = (await generateKeyPair("RS256")).privateKey;
    const forged = await new SignJWT({ email: USER })
      .setProtectedHeader({ alg: "RS256", kid: KID })
      .setIssuer(`https://${TEAM_DOMAIN}`)
      .setAudience(AUD)
      .setExpirationTime("5m")
      .sign(otherKey);
    for (const token of [undefined, "not-a-jwt", forged]) {
      const res = await request(d1App(), "/companies", { method: "POST", body, token });
      expect(res.status, String(token)).toBe(401);
    }
    expect(await count()).toBe(before);
  });
});

describe("email クレームの無い有効な JWT（AC-AUTH-10）", () => {
  const noEmailJwt = () =>
    new SignJWT({ common_name: "service-token" })
      .setProtectedHeader({ alg: "RS256", kid: KID })
      .setIssuer(`https://${TEAM_DOMAIN}`)
      .setAudience(AUD)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(signingKey);

  const cases: [string, string, Req][] = [
    ["画面（検索）", "/", {}],
    ["htmx の部分更新（取次メモの相手の候補）", "/memos/candidates?caller_phone=0300000001", { htmx: true }],
    [
      "フォームの送信（会社の登録）",
      "/companies",
      { method: "POST", body: { name_kana: "てすと", request_token: "t" } },
    ],
  ];

  it.each(cases)("%s は 401 で、業務データも画面本文も含まない", async (_, path, req) => {
    const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM companies").first<{ n: number }>())?.n;
    const before = await count();
    const res = await request(d1App(), path, { ...req, token: await noEmailJwt() });
    expect(res.status).toBe(401);
    expect(await res.text()).toBe(UNAUTHORIZED_BODY);
    expect(await count()).toBe(before);
  });
});

describe("htmx の部分更新が 401 のときの表示（AC-AUTH-12）", () => {
  // htmx は 2xx 以外の応答で htmx:responseError を出す。全画面の枠（body）でそれを受け、
  // 401 なら隠しておいたメッセージを出す。検索画面から htmx を使う取次メモ一覧・登録まで同じ枠を使う
  it.each(["/", `/?q=${encodeURIComponent("みらい")}`, "/memos", "/memos/new", "/companies/1"])(
    "%s の枠に、401 のときに出すメッセージと、それを出す htmx のハンドラがある",
    async (path) => {
      const res = await request(d1App(), path, { token: await validJwt() });
      expect(res.status).toBe(200);
      const html = await res.text();
      const body = html.match(/<body[^>]*>/)?.[0] ?? "";
      const handler = body.match(/hx-on--response-error="([^"]*)"/)?.[1]?.replaceAll("&#39;", "'") ?? "";
      expect(handler).toContain("event.detail.xhr.status === 401");
      expect(handler).toContain("getElementById('session-expired')");
      expect(handler).toContain("hidden = false");
      // メッセージは最初は隠れている
      expect(html).toMatch(
        /<p id="session-expired" role="alert" hidden="" [^>]*>ログインの有効期限が切れました。ページを再読み込みしてください<\/p>/,
      );
    },
  );

  it("htmx の部分更新が JWT の期限切れで 401 を返す（メッセージを出すきっかけ）", async () => {
    const expired = await new SignJWT({ email: USER })
      .setProtectedHeader({ alg: "RS256", kid: KID })
      .setIssuer(`https://${TEAM_DOMAIN}`)
      .setAudience(AUD)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(signingKey);
    const res = await request(d1App(), "/memos/candidates?caller_phone=0300000001", { htmx: true, token: expired });
    expect(res.status).toBe(401);
  });
});

describe("画面を経由しない送信元（AC-AUTH-13）", () => {
  const countMemos = async () =>
    (await env.DB.prepare("SELECT COUNT(*) AS n FROM call_memos").first<{ n: number }>())?.n ?? 0;
  const memo = {
    caller_company_name: "テスト商事",
    caller_name: "山田 太郎",
    caller_phone: "0300000001",
    received_at: "2026-11-05 09:30",
    purpose: "callback",
    addressee_id: "2",
  };

  async function postMemo(headers: Record<string, string>, token: string) {
    return d1App().request(
      `${BASE}/memos`,
      {
        method: "POST",
        headers: { ...headers, [ACCESS_JWT_HEADER]: await validJwt() },
        body: new URLSearchParams({ ...memo, request_token: token }),
      },
      productionEnv,
    );
  }

  const cases: [string, Record<string, string>][] = [
    ["別オリジンの Origin", { Origin: "https://evil.example.test" }],
    ["Sec-Fetch-Site が cross-site", { "Sec-Fetch-Site": "cross-site" }],
    ["Origin なし", {}],
  ];

  it.each(cases)("有効な JWT でも、%s の取次メモ登録の POST は 403 で、取次メモが増えない", async (_, headers) => {
    const before = await countMemos();
    const res = await postMemo(headers, "t-csrf");
    expect(res.status).toBe(403);
    expect(await countMemos()).toBe(before);
  });

  it("アプリの画面からの送信（同じオリジン）なら保存される", async () => {
    const before = await countMemos();
    const res = await postMemo({ Origin: BASE, "Sec-Fetch-Site": "same-origin" }, "t-same-origin");
    expect(res.status).toBe(303);
    expect(await countMemos()).toBe(before + 1);
  });
});

describe("作成者・更新者は JWT のメールアドレス", () => {
  async function registerCompany(body: Record<string, string>) {
    const res = await request(d1App(), "/companies", {
      method: "POST",
      token: await validJwt("a@example.test"),
      body: { name: "テスト商事", name_kana: "てすとしょうじ", request_token: "t-auth", ...body },
    });
    expect(res.status).toBe(303);
    const id = Number(res.headers.get("Location")?.match(/^\/companies\/(\d+)/)?.[1]);
    return env.DB.prepare("SELECT created_by, updated_by FROM companies WHERE id = ?")
      .bind(id)
      .first<{ created_by: string; updated_by: string }>();
  }

  it("会社を登録すると、作成者・更新者が JWT のメールアドレスで記録される（AC-AUTH-08）", async () => {
    expect(await registerCompany({})).toEqual({ created_by: "a@example.test", updated_by: "a@example.test" });
  });

  it("本文に更新者を含めても無視される（AC-AUTH-09）", async () => {
    const row = await registerCompany({ updated_by: "b@example.test", created_by: "b@example.test" });
    expect(row).toEqual({ created_by: "a@example.test", updated_by: "a@example.test" });
  });
});

describe("ID/パスワードの入力フォームが無い（AC-AUTH-11）", () => {
  // アプリにログイン UI を持たない（仕様書 2.3、5.1）。全画面の HTML を有効な JWT で取得して確かめる
  // D1 版で表示できる画面
  const D1_SCREENS = [
    "/",
    `/?q=${encodeURIComponent("みらい")}`,
    "/companies/1",
    "/contacts/1",
    "/companies/new",
    "/companies/1/edit",
    "/contacts/new?company_id=1",
    "/contacts/1/edit",
  ];
  // D1 版でまだ実装していない画面は、仮データ版で確かめる
  const SCREENS = [
    "/companies/1/delete",
    "/contacts/1/delete",
    "/memos",
    "/memos/new",
    "/memos/1/edit",
    "/memos/1/delete",
    "/targets",
    "/targets/4/delete",
  ];

  const hasLoginForm = (html: string) =>
    /type="password"/i.test(html) || /name="(password|passwd|login_?id|user_?id|username)"/i.test(html);

  it.each(D1_SCREENS)("%s（D1 版）", async (path) => {
    const res = await request(d1App(), path, { token: await validJwt() });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<html");
    expect(hasLoginForm(html)).toBe(false);
  });

  it.each(SCREENS)("%s（仮データ版）", async (path) => {
    const res = await request(mockApp(), path, { token: await validJwt() });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<html");
    expect(hasLoginForm(html)).toBe(false);
  });
});
