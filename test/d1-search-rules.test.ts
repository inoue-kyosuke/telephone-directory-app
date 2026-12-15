// 検索の「案」の AC（検索語の入力ルール）を、D1 版のアプリ（共通ダミーデータ入り）で確かめる（仕様書 5.5、9.5）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";
import { transferKeysAfter } from "./transfer-html.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";

beforeEach(() => seedCommonData());

async function searchHtml(q: string) {
  const res = await app.request(
    `${BASE}/?${new URLSearchParams({ q })}`,
    {},
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" },
  );
  expect(res.status).toBe(200);
  return res.text();
}

const SEARCHED = "社が見つかりました";
const NO_HIT = "該当する会社・担当者はありません";

/** 検索結果に出た会社・担当者のリンクを、出た順に並べる */
const shownLinks = (html: string) => [...html.matchAll(/href="\/(companies|contacts)\/(\d+)"/g)].map((m) => m[0]);

describe("検索語の入力ルール（D1 版）", () => {
  it("ハイフン入りの電話番号でも、ハイフンなしと同じ結果になる（AC-SRCH-02）", async () => {
    const plain = await searchHtml("0300000001");
    const hyphen = await searchHtml("03-0000-0001");
    expect(hyphen).toContain(SEARCHED);
    expect(shownLinks(hyphen)).toEqual(shownLinks(plain));
    expect(shownLinks(hyphen)).toContain('href="/contacts/1"');
    expect(transferKeysAfter(hyphen, 'href="/contacts/1"')).toEqual(transferKeysAfter(plain, 'href="/contacts/1"'));
  });

  it.each(["", "   ", "　"])(
    "検索語が空（%j）なら「検索語を入力してください」を出し、検索しない（AC-SRCH-08）",
    async (q) => {
      const html = await searchHtml(q);
      expect(html).toContain("検索語を入力してください");
      expect(html).not.toContain(SEARCHED);
      expect(html).not.toContain(NO_HIT);
    },
  );

  it("SQL 風の検索語でもエラーにならず0件になり、データは変わらない（AC-SRCH-11）", async () => {
    const snapshot = async () =>
      (
        await env.DB.batch([
          env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"),
          env.DB.prepare("SELECT COUNT(*) AS n FROM companies"),
          env.DB.prepare("SELECT COUNT(*) AS n FROM contacts"),
          env.DB.prepare("SELECT COUNT(*) AS n FROM call_memos"),
        ])
      ).map((r) => r.results);
    const before = await snapshot();

    const html = await searchHtml("'; DROP TABLE x; --");
    expect(html).toContain(NO_HIT);
    expect(await snapshot()).toEqual(before);
  });

  it.each(["0", "030"])("数字のみ %s は4桁未満なのでメッセージを出し、検索しない（AC-SRCH-12）", async (q) => {
    const html = await searchHtml(q);
    expect(html).toContain("数字のみの検索は4桁以上で入力してください");
    expect(html).not.toContain(SEARCHED);
    expect(html).not.toContain(NO_HIT);
  });

  it("数字のみ 0300 は4桁なので検索する（AC-SRCH-12）", async () => {
    const html = await searchHtml("0300");
    expect(html).not.toContain("数字のみの検索は4桁以上で入力してください");
    expect(html).toContain(SEARCHED);
  });

  it("文字を含む1文字「商」はメッセージを出し、検索しない（AC-SRCH-13）", async () => {
    const html = await searchHtml("商");
    expect(html).toContain("検索語は2文字以上で入力してください");
    expect(html).not.toContain(SEARCHED);
    expect(html).not.toContain(NO_HIT);
  });
});
