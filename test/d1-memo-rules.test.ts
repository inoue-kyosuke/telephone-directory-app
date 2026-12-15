// D1 版のアプリ: 取次メモの入力ルール（相手情報・文字数・伝言・受電日時）（仕様書 5.6.1、9.6）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { formatJst, nowIsoMinute } from "../src/domain/format.ts";
import type { CallMemo } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "a@example.test" };

beforeEach(() => seedCommonData());

function post(form: Record<string, string>) {
  return app.request(
    `${BASE}/memos`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );
}

const memoByToken = (token: string) =>
  env.DB.prepare("SELECT * FROM call_memos WHERE request_token = ?").bind(token).first<CallMemo>();

const countMemos = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM call_memos").first<{ n: number }>())?.n ?? 0;

/** 保存できる送信内容（未登録の相手、用件=連絡があったことをお伝え希望、宛先=菊地） */
const valid = {
  caller_company_name: "テスト商事",
  caller_name: "山田 太郎",
  caller_phone: "0300000001",
  received_at: "2026-11-05 09:30",
  purpose: "notify",
  addressee_id: "2",
};

/** 保存されず、エラー文言が画面に出ることを確かめる */
async function expectRejected(form: Record<string, string>, message: string) {
  const before = await countMemos();
  const res = await post(form);
  expect(res.status).toBe(422);
  expect(await res.text()).toContain(message);
  expect(await countMemos()).toBe(before);
}

/**
 * 現在と1分後の受電日時（JST の「yyyy-MM-dd HH:mm」）を渡して fn を実行する。
 * 途中で分が切り替わったら、結果を捨ててやり直す
 */
async function withinSameMinute<T>(fn: (nowJst: string, nextJst: string) => Promise<T>): Promise<T> {
  for (;;) {
    const start = nowIsoMinute();
    const next = nowIsoMinute(new Date(Date.parse(start) + 60_000));
    const result = await fn(formatJst(start), formatJst(next));
    if (nowIsoMinute() === start) return result;
  }
}

describe("取次メモの入力ルール（D1 版のアプリ）", () => {
  it("相手の会社名・氏名・電話番号がすべて空なら保存せず、いずれかの入力を求める（AC-MEMO-06）", async () => {
    await expectRejected(
      { ...valid, caller_company_name: "", caller_name: "", caller_phone: "", request_token: "t-06" },
      "相手の会社名・氏名・電話番号のいずれかを入力してください",
    );
  });

  it("伝言が1,001文字なら保存しない。1,000文字なら保存する（AC-MEMO-08）", async () => {
    await expectRejected(
      { ...valid, message: "あ".repeat(1001), request_token: "t-08" },
      "伝言は1000文字以内で入力してください",
    );
    const res = await post({ ...valid, message: "あ".repeat(1000), request_token: "t-08-ok" });
    expect(res.status).toBe(303);
    expect((await memoByToken("t-08-ok"))?.message).toHaveLength(1000);
  });

  it("伝言希望で伝言が空なら保存しない。折り返し希望なら伝言が空でも保存する（AC-MEMO-18）", async () => {
    await expectRejected(
      { ...valid, purpose: "message", message: "", request_token: "t-18" },
      "伝言を入力してください",
    );

    const res = await post({ ...valid, purpose: "callback", message: "", request_token: "t-18-ok" });
    expect(res.status).toBe(303);
    expect(await memoByToken("t-18-ok")).toMatchObject({ purpose: "callback", message: null });
  });

  it("相手の会社名が101文字、または氏名が51文字なら保存しない（AC-MEMO-19）", async () => {
    await expectRejected(
      { ...valid, caller_company_name: "あ".repeat(101), request_token: "t-19-co" },
      "相手の会社名は100文字以内で入力してください",
    );
    await expectRejected(
      { ...valid, caller_name: "あ".repeat(51), request_token: "t-19-name" },
      "相手の氏名は50文字以内で入力してください",
    );

    const res = await post({
      ...valid,
      caller_company_name: "あ".repeat(100),
      caller_name: "あ".repeat(50),
      request_token: "t-19-ok",
    });
    expect(res.status).toBe(303);
  });

  it("受電日時が空、または 2026-13-45 99:99 なら保存しない（AC-MEMO-30）", async () => {
    for (const received_at of ["", "2026-13-45 99:99"]) {
      await expectRejected(
        { ...valid, received_at, request_token: `t-30-${received_at}` },
        "受電日時を正しく入力してください",
      );
    }
  });

  it("受電日時が現在より1分未来なら保存しない。現在（分単位）なら保存する（AC-MEMO-32）", async () => {
    const before = await countMemos();
    const { future, now } = await withinSameMinute(async (nowJst, nextJst) => {
      await env.DB.prepare("DELETE FROM call_memos WHERE request_token LIKE 't-32-%'").run();
      const futureRes = await post({ ...valid, received_at: nextJst, request_token: "t-32-future" });
      const nowRes = await post({ ...valid, received_at: nowJst, request_token: "t-32-now" });
      return { future: { status: futureRes.status, html: await futureRes.text() }, now: nowRes.status };
    });
    expect(future.status).toBe(422);
    expect(future.html).toContain("受電日時に未来の日時は入力できません");
    expect(await memoByToken("t-32-future")).toBeNull();
    expect(now).toBe(303);
    expect(await countMemos()).toBe(before + 1);
  });
});
