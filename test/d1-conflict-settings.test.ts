// 取次設定の変更と対処済みの切り替えの競合（仕様書 5.0、5.4.2、9.4 AC-RULE-21、9.9 AC-CONC-03・04、DB設計 4.4・4.7）を
// D1 版のアプリで確かめる。利用者 X が確認画面・一覧を表示し、その後に利用者 Y が変更し、最後に X が確定・切り替える
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CallMemo } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const X = "x@example.test";
const Y = "y@example.test";
const KIKUCHI = 2;
const CONFLICT = "他の人が先に更新しました。画面を読み込み直してください";

beforeEach(() => seedCommonData());

const envFor = (user: string) => ({ ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user });

async function request(user: string, path: string, form?: Record<string, string>) {
  const res = await app.request(
    `${BASE}${path}`,
    form
      ? { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE, "HX-Request": "true" } }
      : { headers: { "HX-Request": "true" } },
    envFor(user),
  );
  expect(res.status, path).toBe(200);
  return res.text();
}

/** 部分 HTML の hidden の before_N / after_N を読む */
function hiddenSettings(html: string): Record<string, string> {
  const form: Record<string, string> = {};
  for (const [, name = "", value = ""] of html.matchAll(
    /<input type="hidden" name="((?:before|after)_\d+)" value="([^"]*)"/g,
  )) {
    form[name] = value;
  }
  return form;
}

/**
 * 「設定を変更する」→ 取次先1人を変えて「確認」まで進め、確認画面に出たフォーム（確定で送る値）を返す。
 * 確認画面のフォームには、確認を表示した時点の変更前の値が入っている
 */
async function showConfirm(user: string, owner: string, targetId: number, after: string) {
  const edit = hiddenSettings(await request(user, `${owner}/transfer-settings/edit`));
  const form: Record<string, string> = {};
  for (const [name, value] of Object.entries(edit)) {
    if (!name.startsWith("before_")) continue;
    const id = name.slice("before_".length);
    form[name] = value;
    form[`after_${id}`] = Number(id) === targetId ? after : value;
  }
  const confirm = await request(user, `${owner}/transfer-settings/confirm`, form);
  expect(confirm).toContain("変更を確定");
  return hiddenSettings(confirm);
}

const confirmChange = (user: string, owner: string, form: Record<string, string>) =>
  request(user, `${owner}/transfer-settings`, form);

/** 菊地の設定の記録（未設定なら null） */
const kikuchiSetting = (table: "company_transfer_settings" | "contact_transfer_settings", column: string, id: number) =>
  env.DB.prepare(`SELECT status, updated_by FROM ${table} WHERE ${column} = ? AND target_id = ?`)
    .bind(id, KIKUCHI)
    .first<{ status: string; updated_by: string }>();

/** 菊地が未設定（一度も設定していない）の有効な会社・担当者 */
async function unsetOwner(table: "companies" | "contacts") {
  const settings = table === "companies" ? "company_transfer_settings" : "contact_transfer_settings";
  const column = table === "companies" ? "company_id" : "contact_id";
  const row = await env.DB.prepare(
    `SELECT id FROM ${table} o WHERE deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM ${settings} s WHERE s.${column} = o.id AND s.target_id = ?)
     ORDER BY id LIMIT 1`,
  )
    .bind(KIKUCHI)
    .first<{ id: number }>();
  if (!row) throw new Error(`菊地が未設定の ${table} がありません`);
  return row.id;
}

describe("取次設定の変更の競合（AC-CONC-03）", () => {
  it("X が菊地=未設定の確認を表示した後に Y が「つなぐ」にすると、X の「つながない」の確定は保存されない", async () => {
    const id = await unsetOwner("companies");
    const owner = `/companies/${id}`;

    const xForm = await showConfirm(X, owner, KIKUCHI, "block");
    expect(xForm[`before_${KIKUCHI}`]).toBe("unset");
    const yForm = await showConfirm(Y, owner, KIKUCHI, "connect");
    expect(await confirmChange(Y, owner, yForm)).toContain("取次設定を変更しました");

    const html = await confirmChange(X, owner, xForm);
    expect(html).toContain(CONFLICT);
    expect(html).not.toContain("取次設定を変更しました");
    expect(await kikuchiSetting("company_transfer_settings", "company_id", id)).toEqual({
      status: "connect",
      updated_by: Y,
    });
  });
});

describe("一度も設定していない取次設定の競合（AC-RULE-21）", () => {
  it("X が担当者の菊地=未設定を「つなぐ」にする確認を表示した後に Y が「つながない」に確定すると、X の確定は保存されない", async () => {
    const id = await unsetOwner("contacts");
    const owner = `/contacts/${id}`;
    expect(await kikuchiSetting("contact_transfer_settings", "contact_id", id)).toBeNull();

    const xForm = await showConfirm(X, owner, KIKUCHI, "connect");
    expect(xForm[`before_${KIKUCHI}`]).toBe("unset");
    const yForm = await showConfirm(Y, owner, KIKUCHI, "block");
    expect(await confirmChange(Y, owner, yForm)).toContain("取次設定を変更しました");

    const html = await confirmChange(X, owner, xForm);
    expect(html).toContain(CONFLICT);
    expect(await kikuchiSetting("contact_transfer_settings", "contact_id", id)).toEqual({
      status: "block",
      updated_by: Y,
    });
  });
});

describe("対処済みの切り替えの競合（AC-CONC-04）", () => {
  const memoRow = (id: number) => env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(id).first<CallMemo>();

  /** 未対処のみの一覧（宛先=菊地）の先頭のメモと、その切り替えのフォームの値 */
  async function firstToggleOnList(user: string) {
    const res = await app.request(`${BASE}/memos?addressee=${KIKUCHI}&handled=unhandled`, {}, envFor(user));
    const form = (await res.text()).match(
      /action="\/memos\/(\d+)\/handled"[\s\S]*?name="version" value="(\d+)"[\s\S]*?name="handled" value="([01])"/,
    );
    expect(form, "未対処のメモが一覧にありません").not.toBeNull();
    return { id: Number(form?.[1]), form: { version: form?.[2] ?? "", handled: form?.[3] ?? "" } };
  }

  it("X が一覧で未対処のメモを表示した後に Y が対処済みにすると、X の切り替えは更新されず最新の状態が出る", async () => {
    const x = await firstToggleOnList(X);
    expect(x.form.handled).toBe("1");
    const y = await firstToggleOnList(Y);
    expect(y.id).toBe(x.id);
    const id = x.id;
    expect(await request(Y, `/memos/${id}/handled`, y.form)).toContain("未対処に戻す");
    const afterY = await memoRow(id);
    expect(afterY).toMatchObject({ handled_by: Y });

    const html = await request(X, `/memos/${id}/handled`, x.form);
    expect(html).toContain(CONFLICT);
    // 最新の状態（対処済み、Y が対処）を出す
    expect(html).toContain("未対処に戻す");
    expect(html).toContain(Y);
    // Y の対処日時・対処者が維持される
    const afterX = await memoRow(id);
    expect(afterX).toMatchObject({
      handled_at: afterY?.handled_at,
      handled_by: Y,
      updated_by: Y,
      version: afterY?.version,
    });
  });
});
