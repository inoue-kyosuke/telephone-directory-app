// 画面を D1 版のデータ源で通しで動かす（Issue #17）。src/index.tsx のアプリ（D1 版）をそのまま使う
// D1 の中身はテストの間で消えないので、名前・電話番号はテストごとに別の値にする
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../src/index.tsx";

const BASE = "http://localhost:8787";
const USER = "uketsuke@example.test";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: USER };

const KANA = "あいうえおかきくけこさしすせそたちつてと";
const uniqueKana = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => KANA[n % KANA.length]).join("");
const uniquePhone = () => `7${Array.from(crypto.getRandomValues(new Uint8Array(9)), (n) => n % 10).join("")}`;

function get(path: string) {
  return app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, localEnv);
}

function post(path: string, form: Record<string, string>) {
  return app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );
}

/** 303 で戻った先の id（/companies/12?done=created → 12） */
function redirectedId(res: Response, kind: "companies" | "contacts"): number {
  expect(res.status).toBe(303);
  const match = res.headers.get("Location")?.match(new RegExp(`/${kind}/(\\d+)\\?done=`));
  if (!match?.[1]) throw new Error(`想定外のリダイレクト先: ${res.headers.get("Location")}`);
  return Number(match[1]);
}

describe("D1 版の画面: 会社・担当者", () => {
  it("会社の登録 → 詳細 → 編集 → 担当者の登録 → 詳細 → 検索 → 会社の削除が D1 に反映される", async () => {
    const key = uniqueKana();
    const companyKana = `かくう${key}`;
    const contactPhone = uniquePhone();

    // 会社を登録すると、会社詳細に移り、登録した内容が出る
    const created = await post("/companies", {
      name: "架空商事",
      name_kana: companyKana,
      phone: "",
      memo: "",
      request_token: crypto.randomUUID(),
    });
    const companyId = redirectedId(created, "companies");
    const detail = await (await get(`/companies/${companyId}?done=created`)).text();
    expect(detail).toContain("登録しました");
    expect(detail).toContain("架空商事");
    expect(detail).toContain(companyKana);
    // D1 版では画面モックの表示を出さない
    expect(detail).not.toContain("画面モック");

    // 会社を編集すると、詳細に新しい会社名が出る
    const saved = await post(`/companies/${companyId}`, {
      name: "新架空商事",
      name_kana: companyKana,
      phone: "",
      memo: "",
      version: "1",
    });
    expect(redirectedId(saved, "companies")).toBe(companyId);
    expect(await (await get(`/companies/${companyId}`)).text()).toContain("新架空商事");

    // 担当者の登録画面で、登録した会社を所属会社に選べる
    expect(await (await get(`/contacts/new?company_id=${companyId}`)).text()).toContain(`新架空商事（${companyKana}）`);

    // 担当者を登録すると、担当者詳細に移り、会社詳細にも出る
    const contactCreated = await post("/contacts", {
      company_id: String(companyId),
      name: "架空 太郎",
      name_kana: "かくう たろう",
      phone: contactPhone,
      memo: "",
      request_token: crypto.randomUUID(),
    });
    const contactId = redirectedId(contactCreated, "contacts");
    const contactDetail = await (await get(`/contacts/${contactId}`)).text();
    expect(contactDetail).toContain("架空 太郎");
    expect(contactDetail).toContain(contactPhone);
    expect(await (await get(`/companies/${companyId}`)).text()).toContain("架空 太郎");

    // 検索で、会社のよみがな・担当者の電話番号から見つかる
    expect(await (await get(`/?q=${encodeURIComponent(key)}`)).text()).toContain("新架空商事");
    expect(await (await get(`/?q=${contactPhone}`)).text()).toContain("架空 太郎");

    // 会社を削除すると、会社も担当者も見つからなくなる
    const deleted = await post(`/companies/${companyId}/delete`, { confirm_text: "新架空商事", version: "2" });
    expect(deleted.status).toBe(303);
    expect(deleted.headers.get("Location")).toBe("/?done=deleted");
    expect((await get(`/companies/${companyId}`)).status).toBe(404);
    expect((await get(`/contacts/${contactId}`)).status).toBe(404);
    expect(await (await get(`/?q=${encodeURIComponent(key)}`)).text()).not.toContain("新架空商事");
  });

  it("同じ requestToken で2回登録しても会社は1件で、同じ会社詳細に移る", async () => {
    // 2回目は1回目の会社が重複の警告にかかるので、警告を確認済みのフォームとして送る
    const form = {
      confirm_duplicate: "1",
      name: "",
      name_kana: `かくう${uniqueKana()}`,
      phone: "",
      memo: "",
      request_token: crypto.randomUUID(),
    };
    const first = redirectedId(await post("/companies", form), "companies");
    const second = redirectedId(await post("/companies", form), "companies");
    expect(second).toBe(first);
  });
});

describe("D1 版の画面: 未実装の画面", () => {
  it("D1 版が未実装の画面は「準備中」を 501 で出す（Internal Server Error にしない）", async () => {
    const res = await get("/targets");
    expect(res.status).toBe(501);
    const html = await res.text();
    expect(html).toContain("この画面はまだ準備中です");
    // 共通ヘッダーは出る
    expect(html).toContain(USER);
  });

  it("別オリジンからのフォーム送信は、今までどおり 403 で拒否する", async () => {
    const res = await app.request(
      `${BASE}/companies`,
      {
        method: "POST",
        body: new URLSearchParams({ name_kana: "かくう" }),
        headers: { Origin: "https://evil.example.test", "Content-Type": "application/x-www-form-urlencoded" },
      },
      localEnv,
    );
    expect(res.status).toBe(403);
  });
});
