// D1 版のアプリ: 取次メモの相手の候補と紐付け（仕様書 5.6.1、6.4、9.6）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CallMemo } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" };

beforeEach(() => seedCommonData());

const get = (path: string) =>
  app.request(`${BASE}${path}`, { headers: { Origin: BASE, "HX-Request": "true" } }, localEnv);

const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const memoByToken = (token: string) =>
  env.DB.prepare("SELECT * FROM call_memos WHERE request_token = ?").bind(token).first<CallMemo>();

const countMemos = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM call_memos").first<{ n: number }>())?.n ?? 0;

/** 保存できる送信内容（用件=連絡があったことをお伝え希望、宛先=菊地） */
const base = { received_at: "2026-11-05 09:30", purpose: "notify", addressee_id: "2" };

describe("相手の候補と紐付け（D1 版のアプリ）", () => {
  it("電話番号が複数の会社・担当者に一致したら、すべて候補に出し、自動選択しない（AC-MEMO-09）", async () => {
    // DP-09: 担当者32・33（会社17）と担当者34（会社18）が 09000000032。会社19 にも同じ番号を入れる
    await env.DB.prepare("UPDATE companies SET phone = '09000000032' WHERE id = 19").run();

    const res = await get("/memos/candidates?caller_phone=090-0000-0032");
    expect(res.status).toBe(200);
    const html = await res.text();
    for (const link of ["contact:32", "contact:33", "contact:34", "company:19"]) {
      expect(html).toContain(`hx-get="/memos/caller-fields?link=${link}"`);
    }
    for (const name of ["森 正樹", "池田 理恵", "橋本 剛"]) expect(html).toContain(name);
    // 候補を出すだけで、紐付けの値は入れない
    expect(html).not.toContain("linked_contact_id");
    expect(html).not.toContain("linked_company_id");
  });

  it("候補を選ばずに手入力のまま保存すると、未登録の相手として保存する（AC-MEMO-10）", async () => {
    const candidates = await (await get("/memos/candidates?caller_phone=09000000032")).text();
    expect(candidates).toContain("森 正樹");

    const res = await post("/memos", {
      ...base,
      caller_company_name: "株式会社テスト",
      caller_name: "森 正樹",
      caller_phone: "09000000032",
      request_token: "t-10",
    });
    expect(res.status).toBe(303);
    expect(await memoByToken("t-10")).toMatchObject({
      caller_name: "森 正樹",
      caller_phone: "09000000032",
      linked_contact_id: null,
      linked_company_id: null,
    });
  });

  it("削除済みの担当者を相手とする登録リクエストは「対象が見つかりません」で保存しない（AC-MEMO-24）", async () => {
    // 担当者43 は削除済み
    const before = await countMemos();
    const res = await post("/memos", {
      ...base,
      caller_company_name: "株式会社たそがれ商会",
      caller_name: "村上 進",
      caller_phone: "09000000043",
      linked_contact_id: "43",
      request_token: "t-24",
    });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("対象が見つかりません");
    expect(await countMemos()).toBe(before);
    expect(await memoByToken("t-24")).toBeNull();
  });

  it("担当者を候補から選んだ後に電話番号を書き換えても、紐付けは維持する（AC-MEMO-33）", async () => {
    // 担当者1 の電話番号を 0300000001 にして、候補から選ぶ
    await env.DB.prepare("UPDATE contacts SET phone = '0300000001' WHERE id = 1").run();
    const fields = await (await get("/memos/caller-fields?link=contact:1")).text();
    expect(fields).toContain('value="0300000001"');
    expect(fields).toContain('name="linked_contact_id" value="1"');

    // 登録: 電話番号を書き換えて保存
    const created = await post("/memos", {
      ...base,
      caller_company_name: "株式会社みらい求人",
      caller_name: "佐藤 美咲",
      caller_phone: "09000000001",
      linked_contact_id: "1",
      request_token: "t-33",
    });
    expect(created.status).toBe(303);
    const memo = await memoByToken("t-33");
    expect(memo).toMatchObject({ caller_phone: "09000000001", linked_contact_id: 1, linked_company_id: null });
    if (!memo) throw new Error("メモが保存されていません");

    // 編集: もう一度電話番号を書き換えても、紐付けはそのまま
    const edited = await post(`/memos/${memo.id}`, {
      ...base,
      version: String(memo.version),
      caller_company_name: "株式会社みらい求人",
      caller_name: "佐藤 美咲",
      caller_phone: "0300000099",
      linked_contact_id: "1",
    });
    expect(edited.status).toBe(303);
    expect(await env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(memo.id).first<CallMemo>()).toMatchObject(
      { caller_phone: "0300000099", linked_contact_id: 1 },
    );
    // 編集画面にも紐付けが残っている
    const page = await (await get(`/memos/${memo.id}/edit`)).text();
    expect(page).toContain('name="linked_contact_id" value="1"');
  });
});
