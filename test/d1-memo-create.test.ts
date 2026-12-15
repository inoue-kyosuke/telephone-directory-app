// D1 版データ源と画面: 取次メモの登録（仕様書 5.6.1、DB設計 4.5・4.7・7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { nowIsoMinute, toJstInputValue } from "../src/domain/format.ts";
import type { MemoInput } from "../src/domain/forms.ts";
import type { CallMemo } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const RECEPTIONIST = "a@example.test";

beforeEach(() => seedCommonData());

const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: RECEPTIONIST };

const get = (path: string) => app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, localEnv);

/** フォームの送信。同じ名前を複数送るときは配列で渡す */
function post(form: Record<string, string | string[]>) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(form)) {
    for (const v of Array.isArray(value) ? value : [value]) body.append(key, v);
  }
  return app.request(`${BASE}/memos`, { method: "POST", body, headers: { Origin: BASE } }, localEnv);
}

const memoByToken = (token: string) =>
  env.DB.prepare("SELECT * FROM call_memos WHERE request_token = ?").bind(token).first<CallMemo>();

const countMemos = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM call_memos").first<{ n: number }>())?.n ?? 0;

/** 未登録の相手を手入力した、保存できる送信内容（宛先=菊地） */
const valid = {
  caller_company_name: "テスト商事",
  caller_name: "山田 太郎",
  caller_phone: "0300000001",
  received_at: "2026-11-05 09:30",
  purpose: "callback",
  addressee_id: "2",
};

const input = (over: Partial<MemoInput> = {}): MemoInput => ({
  caller_company_name: "テスト商事",
  caller_name: null,
  caller_phone: null,
  received_at: "2026-11-05T00:30:00Z",
  purpose: "notify",
  message: null,
  memo: null,
  addressee_id: 2,
  linked_contact_id: null,
  linked_company_id: null,
  ...over,
});

describe("取次メモの登録（D1 版のアプリ）", () => {
  it("未登録の相手を手入力で保存すると、未対処で対処日時・対処者は空、受電者は JWT のメールアドレス（AC-MEMO-02）", async () => {
    const res = await post({ ...valid, request_token: "t-02" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/memos?done=created");

    expect(await memoByToken("t-02")).toMatchObject({
      caller_company_name: "テスト商事",
      caller_name: "山田 太郎",
      caller_phone: "0300000001",
      purpose: "callback",
      message: null,
      memo: null,
      addressee_id: 2,
      linked_contact_id: null,
      linked_company_id: null,
      handled_at: null,
      handled_by: null,
      created_by: RECEPTIONIST,
      updated_by: RECEPTIONIST,
      version: 1,
      deleted_at: null,
    });
  });

  it("候補から選んだ担当者に紐付けて保存する。紐付けは担当者だけで、会社は持たない（AC-MEMO-01、DB設計 4.5）", async () => {
    const res = await post({
      caller_company_name: "株式会社みらい求人",
      caller_name: "佐藤 美咲",
      caller_phone: "09000000001",
      received_at: "2026-11-05 09:30",
      purpose: "notify",
      addressee_id: "2",
      linked_contact_id: "1",
      linked_company_id: "1",
      request_token: "t-01",
    });
    expect(res.status).toBe(303);
    expect(await memoByToken("t-01")).toMatchObject({ linked_contact_id: 1, linked_company_id: null });
  });

  it("用件が未選択なら保存せず「用件を選択してください」（AC-MEMO-03）", async () => {
    const before = await countMemos();
    const { purpose: _, ...rest } = valid;
    const res = await post({ ...rest, request_token: "t-03" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("用件を選択してください");
    expect(await countMemos()).toBe(before);
  });

  it("登録画面の用件の選択肢は3つのみ（AC-MEMO-04）", async () => {
    const html = await (await get("/memos/new")).text();
    const values = [...html.matchAll(/name="purpose" value="([^"]+)"/g)].map((m) => m[1]);
    expect(values).toEqual(["callback", "notify", "message"]);
    for (const label of ["折り返し希望", "連絡があったことをお伝え希望", "伝言希望"]) expect(html).toContain(label);
  });

  it("ハイフン入りの電話番号は担当者と同じエラーで保存しない（AC-MEMO-05）", async () => {
    const before = await countMemos();
    const res = await post({ ...valid, caller_phone: "03-0000-0001", request_token: "t-05" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("電話番号は半角数字のみ(ハイフンなし)で入力してください");
    expect(await countMemos()).toBe(before);
  });

  it("宛先が未選択なら保存せず「宛先を選択してください」（AC-MEMO-07）", async () => {
    const before = await countMemos();
    const { addressee_id: _, ...rest } = valid;
    const res = await post({ ...rest, request_token: "t-07" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("宛先を選択してください");
    expect(await countMemos()).toBe(before);
  });

  it("宛先を2名以上送ると保存しない。画面の宛先は1名だけ選べる（AC-MEMO-25）", async () => {
    const before = await countMemos();
    const res = await post({ ...valid, addressee_id: ["2", "3"], request_token: "t-25" });
    expect(res.status).toBe(422);
    expect(await countMemos()).toBe(before);

    const html = await (await get("/memos/new")).text();
    expect(html).toMatch(/type="radio" name="addressee_id"/);
    expect(html).not.toMatch(/type="checkbox" name="addressee_id"/);
  });

  it("折り返し希望で電話番号が空なら保存せず「折り返し希望のときは電話番号を入力してください」（AC-MEMO-26）", async () => {
    const before = await countMemos();
    const res = await post({ ...valid, caller_phone: "", request_token: "t-26" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("折り返し希望のときは電話番号を入力してください");
    expect(await countMemos()).toBe(before);
  });

  it("連絡があったことをお伝え希望なら、電話番号が空でも保存する（AC-MEMO-27）", async () => {
    const res = await post({ ...valid, caller_phone: "", purpose: "notify", request_token: "t-27" });
    expect(res.status).toBe(303);
    expect(await memoByToken("t-27")).toMatchObject({ purpose: "notify", caller_phone: null });
  });

  it("登録画面の受電日時の初期値は、画面を開いた日時（JST、分まで）（AC-MEMO-28）", async () => {
    const before = toJstInputValue(nowIsoMinute());
    const html = await (await get("/memos/new")).text();
    const after = toJstInputValue(nowIsoMinute());
    const value = html.match(/name="received_at"[^>]*value="([^"]*)"/)?.[1];
    expect([before, after]).toContain(value);
  });

  it("受電日時を 2026-11-05 09:30 に変えて保存すると、その日時を UTC で保存する（AC-MEMO-29）", async () => {
    await post({ ...valid, received_at: "2026-11-05 09:30", request_token: "t-29" });
    expect((await memoByToken("t-29"))?.received_at).toBe("2026-11-05T00:30:00Z");
  });

  it("宛先が削除済みの取次先なら保存せず「対象が見つかりません」（DB設計 4.5・7）", async () => {
    const before = await countMemos();
    const res = await post({ ...valid, addressee_id: "5", request_token: "t-del" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("対象が見つかりません");
    expect(await countMemos()).toBe(before);
  });
});

describe("createMemo", () => {
  it("同じ request_token で2回送っても1件だけ保存し、1回目の ID を返す（DB設計 4.7）", async () => {
    const before = await countMemos();
    const first = await data.createMemo(input(), "t-dup", RECEPTIONIST);
    const second = await data.createMemo(input({ caller_company_name: "別の会社" }), "t-dup", RECEPTIONIST);
    expect(first.ok && second.ok && first.id === second.id).toBe(true);
    expect(await countMemos()).toBe(before + 1);
    expect((await memoByToken("t-dup"))?.caller_company_name).toBe("テスト商事");
  });

  it("紐付け先の担当者・会社が削除済み・無いなら保存しない（DB設計 7）", async () => {
    const before = await countMemos();
    // 担当者43・会社27 は削除済み
    for (const over of [{ linked_contact_id: 43 }, { linked_company_id: 27 }, { linked_contact_id: 9999 }]) {
      expect(await data.createMemo(input(over), `t-${JSON.stringify(over)}`, RECEPTIONIST)).toEqual({
        ok: false,
        reason: "notfound",
      });
    }
    expect(await countMemos()).toBe(before);
  });
});
