// S-02〜S-08 の画面モック（仮データ = seed/common の共通ダミーデータ）

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { mockDataSourceFor } from "../src/data/mock.ts";

// 画面のデータ源は D1 版に切り替えたが、D1 版で未実装の画面は仮データ版で確かめる
const app = createApp(mockDataSourceFor);

const BASE = "http://localhost:8787";
const localEnv = (user: string) => ({ ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user });

type Opts = { user?: string; mock?: string; htmx?: boolean };

function headers({ mock, htmx }: Opts): Record<string, string> {
  return {
    Origin: BASE,
    ...(mock ? { Cookie: `_mock=${mock}` } : {}),
    ...(htmx ? { "HX-Request": "true" } : {}),
  };
}

function get(path: string, opts: Opts = {}) {
  return app.request(`${BASE}${path}`, { headers: headers(opts) }, localEnv(opts.user ?? "uketsuke@example.test"));
}

function post(path: string, form: Record<string, string>, opts: Opts = {}) {
  return app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: headers(opts) },
    localEnv(opts.user ?? "uketsuke@example.test"),
  );
}

// S-02 会社詳細・S-03 担当者詳細の表示は D1 版のアプリで確かめる（test/d1-detail.test.ts）

// 取次設定の変更の流れは D1 版のアプリで確かめる（test/d1-transfer-screens.test.ts）。
// 影響人数（AC-RULE-14）は test/d1-preference-rules.test.ts。競合（AC-CONC-03）は test/d1-conflict-settings.test.ts

// S-04 会社・担当者の登録/編集は D1 版のアプリで確かめる（test/d1-form-screens.test.ts ほか）

// S-05 取次メモ一覧の表示と対処済みの切り替えは D1 版のアプリで確かめる
// （test/d1-memo-list.test.ts・test/d1-memo-handled.test.ts）

// S-06 取次メモの登録/編集は D1 版のアプリで確かめる（test/d1-memo-*.test.ts）。
// 相手の候補（AC-MEMO-09）は test/d1-memo-link.test.ts、
// 削除済みの取次先が宛先のメモ（AC-MEMO-37）は test/d1-memo-deleted-addressee.test.ts

// S-07 削除の確認（AC-DEL-01・10・13〜15）は D1 版のアプリで確かめる（test/d1-delete-confirm.test.ts）

// S-08 取次先一覧（AC-UI-07）は D1 版のアプリで確かめる（test/d1-targets-list.test.ts）

describe("モックの状態の切り替え", () => {
  it("?_mock=notfound で「対象が見つかりません」になり、Cookie に残る", async () => {
    const res = await get("/companies/1?_mock=notfound");
    expect(res.status).toBe(404);
    expect(res.headers.get("Set-Cookie")).toContain("_mock=notfound");
  });
});
