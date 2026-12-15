// 検索の「案」の AC（検索結果の構成）を、D1 版のアプリ（共通ダミーデータ入り）で確かめる（仕様書 5.5、9.5）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { normalizeText } from "../src/domain/search.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";

beforeEach(() => seedCommonData());

async function searchHtml(q: string, page?: number) {
  const params = new URLSearchParams({ q, ...(page ? { page: String(page) } : {}) });
  const res = await app.request(
    `${BASE}/?${params}`,
    {},
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" },
  );
  expect(res.status).toBe(200);
  return res.text();
}

/** 検索結果に出た会社の ID（出た順） */
const companyIds = (html: string) =>
  [...html.matchAll(/<h2 class="text-lg font-bold"><a href="\/companies\/(\d+)"/g)].map((m) => Number(m[1]));

/** 検索結果に出た担当者の ID（出た順） */
const contactIds = (html: string) => [...html.matchAll(/<a href="\/contacts\/(\d+)"/g)].map((m) => Number(m[1]));

const pageHref = (q: string, page: number) =>
  `href="/?${new URLSearchParams({ q, page: String(page) }).toString().replaceAll("&", "&amp;")}"`;

/** テストの中で会社を D1 に入れる（正規化カラムは保存時と同じ normalizeText で作る） */
async function insertCompany(name: string | null, nameKana: string, phone: string | null): Promise<number> {
  const row = await env.DB.prepare(
    `INSERT INTO companies (name, name_kana, phone, name_norm, kana_norm, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, 'test@example.test', 'test@example.test') RETURNING id`,
  )
    .bind(name, nameKana, phone, name === null ? null : normalizeText(name), normalizeText(nameKana))
    .first<{ id: number }>();
  if (!row) throw new Error("会社を入れられませんでした");
  return row.id;
}

describe("検索結果の構成（D1 版）", () => {
  it("該当なしなら、メッセージと、検索語を引き継いだ新規登録への導線を出す（AC-SRCH-07）", async () => {
    const html = await searchHtml("0399999999");
    expect(html).toContain("該当する会社・担当者はありません");
    expect(html).toContain('href="/companies/new?q=0399999999"');
    expect(html).toContain('href="/contacts/new?q=0399999999"');
    expect(companyIds(html)).toEqual([]);
  });

  it("21社以上なら1ページ20社で出し、次のページに続きを出す（AC-SRCH-10）", async () => {
    const first = await searchHtml("株式会社");
    const total = Number(first.match(/(\d+)<\/span> 社が見つかりました/)?.[1]);
    expect(total).toBeGreaterThan(20);
    expect(companyIds(first)).toHaveLength(20);
    expect(first).toContain(pageHref("株式会社", 2));

    const second = await searchHtml("株式会社", 2);
    const rest = companyIds(second);
    expect(rest).toHaveLength(Math.min(20, total - 20));
    expect(rest.some((id) => companyIds(first).includes(id))).toBe(false);
  });

  it("会社がヒットしたら、その会社の有効な担当者を全員出し、削除済みの担当者は出さない（AC-SRCH-14）", async () => {
    // 会社15（こだま運輸）: 有効な担当者 20〜31 の12名、削除済みの担当者48
    const html = await searchHtml("こだま運輸");
    expect(companyIds(html)).toEqual([15]);
    const shown = contactIds(html);
    expect(shown.toSorted((a, b) => a - b)).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31]);
    expect(shown).not.toContain(48);
    expect(html).not.toContain("この会社の担当者をすべて表示");
  });

  it("担当者だけがヒットしたら、その担当者だけを出し、「この会社の担当者をすべて表示」の導線を出す（AC-SRCH-15）", async () => {
    const html = await searchHtml("青山 拓也");
    expect(companyIds(html)).toEqual([15]);
    expect(contactIds(html)).toEqual([20]);
    expect(html).toContain("この会社の担当者をすべて表示");
  });

  it("電話番号が完全一致した会社を先頭にし、残りは会社名よみがなの昇順（AC-SRCH-16）", async () => {
    // 会社10（うえむらあーくこうぼう）の電話番号 0300000010 に部分一致する会社を足す
    const a = await insertCompany("テスト商事", "あいうえしょうじ", "03000000101");
    const z = await insertCompany("テスト物産", "わをんぶっさん", "03000000102");
    const k = await insertCompany("テスト工業", "かきくけこうぎょう", "103000000109");
    const html = await searchHtml("0300000010");
    expect(companyIds(html)).toEqual([10, a, k, z]);
    expect(html.match(/電話番号が一致/g)).toHaveLength(1);
  });

  it("会社名が空の会社は、よみがなを表示名にする（AC-SRCH-17）", async () => {
    // 会社14: 会社名なし、よみがな「やまだしょうてん」
    const html = await searchHtml("やまだしょうてん");
    expect(companyIds(html)).toContain(14);
    expect(html).toContain('<a href="/companies/14" class="hover:underline">やまだしょうてん</a>');
  });
});
