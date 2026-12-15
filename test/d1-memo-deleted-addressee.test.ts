// D1 版のアプリ: 削除済みの取次先を宛先とする取次メモの編集（仕様書 5.3、5.6.1、9.6）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { formatJst } from "../src/domain/format.ts";
import type { CallMemo } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const USER = "uketsuke@example.test";
const KIKUCHI = "kikuchi@example.test";

beforeEach(() => seedCommonData());

const envFor = (user: string) => ({ ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user });

async function get(path: string, user = USER) {
  const res = await app.request(`${BASE}${path}`, { headers: { Origin: BASE } }, envFor(user));
  expect(res.status).toBe(200);
  return res.text();
}

const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    envFor(USER),
  );

const memoRow = (id: number) => env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(id).first<CallMemo>();

/** 宛先の選択肢（value と表示） */
const addresseeOptions = (html: string) =>
  [...html.matchAll(/name="addressee_id" value="(\d+)"[^>]*\/?>([^<]*)/g)].map((m) => `${m[1]}:${m[2]}`);

const checkedAddressee = (html: string) => html.match(/name="addressee_id" value="(\d+)" checked=""/)?.[1] ?? null;

/** 編集画面のフォームの値（保存済みの値のまま） */
function formOf(memo: CallMemo): Record<string, string> {
  const form: Record<string, string> = {
    version: String(memo.version),
    received_at: formatJst(memo.received_at),
    purpose: memo.purpose,
    addressee_id: String(memo.addressee_id),
  };
  for (const key of ["caller_company_name", "caller_name", "caller_phone", "message", "memo"] as const) {
    if (memo[key] !== null) form[key] = memo[key];
  }
  if (memo.linked_contact_id !== null) form.linked_contact_id = String(memo.linked_contact_id);
  if (memo.linked_company_id !== null) form.linked_company_id = String(memo.linked_company_id);
  return form;
}

const headerCount = (html: string) => {
  const m = html.match(/自分宛ての未対処<\/span>\s*<span[^>]*>(\d+)<\/span>/);
  return m ? Number(m[1]) : 0;
};

/** 取次先「木村」（4）を削除し、木村宛ての未対処メモを1件返す */
async function deleteKimura() {
  const res = await post("/targets/4/delete", { version: "1", confirm_text: "削除" });
  expect(res.status).toBe(303);
  const row = await env.DB.prepare(
    "SELECT * FROM call_memos WHERE addressee_id = 4 AND handled_at IS NULL AND deleted_at IS NULL ORDER BY id LIMIT 1",
  ).first<CallMemo>();
  if (!row) throw new Error("木村宛ての未対処メモがありません");
  return row;
}

describe("削除済みの取次先を宛先とする取次メモの編集（D1 版のアプリ）", () => {
  it("宛先を変えずに編集すると、削除済みの宛先のまま保存できる（AC-MEMO-37）", async () => {
    const memo = await deleteKimura();

    const edit = await get(`/memos/${memo.id}/edit`);
    expect(addresseeOptions(edit)).toEqual(["1:社長", "2:菊地", "3:益岡", "4:木村（削除済み）"]);
    expect(checkedAddressee(edit)).toBe("4");

    const res = await post(`/memos/${memo.id}`, { ...formOf(memo), memo: "宛先はそのまま" });
    expect(res.status).toBe(303);
    expect(await memoRow(memo.id)).toMatchObject({
      addressee_id: 4,
      memo: "宛先はそのまま",
      version: memo.version + 1,
    });
  });

  it("宛先を菊地に付け替えると、菊地の自分宛て件数に含まれ、選択肢から木村が消える（AC-MEMO-37）", async () => {
    const memo = await deleteKimura();
    const before = headerCount(await get("/memos", KIKUCHI));

    const res = await post(`/memos/${memo.id}`, { ...formOf(memo), addressee_id: "2" });
    expect(res.status).toBe(303);
    expect((await memoRow(memo.id))?.addressee_id).toBe(2);

    expect(headerCount(await get("/memos", KIKUCHI))).toBe(before + 1);

    const edit = await get(`/memos/${memo.id}/edit`);
    expect(addresseeOptions(edit)).toEqual(["1:社長", "2:菊地", "3:益岡"]);
    expect(checkedAddressee(edit)).toBe("2");
  });

  it("新しく選べる宛先に削除済みの取次先は出ず、送っても保存しない（AC-MEMO-37）", async () => {
    await deleteKimura();
    expect(addresseeOptions(await get("/memos/new"))).toEqual(["1:社長", "2:菊地", "3:益岡"]);

    // 菊地宛てのメモ1 を木村に付け替えようとしても保存しない
    const memo1 = await memoRow(1);
    if (!memo1) throw new Error("メモ1 がありません");
    const res = await post("/memos/1", { ...formOf(memo1), addressee_id: "4" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("対象が見つかりません");
    expect((await memoRow(1))?.addressee_id).toBe(2);
  });
});
