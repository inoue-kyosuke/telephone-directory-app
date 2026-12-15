// D1 版データ源と画面: 宛先の選択肢と取次メモの詳細（仕様書 5.6.2、5.8.2 S-06、DB設計 4.3・4.5・4.6）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { formatJst } from "../src/domain/format.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";

beforeEach(() => seedCommonData());

const get = (path: string) =>
  app.request(
    `${BASE}${path}`,
    { headers: { Origin: BASE } },
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" },
  );

const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** 編集画面の横の欄（対処の状態） */
const side = (html: string) => {
  const start = html.indexOf("<aside");
  if (start < 0) throw new Error("横の欄がありません");
  return html.slice(start, html.indexOf("</aside>", start));
};

describe("listAddressees", () => {
  it("有効な取次先だけを表示順で返す（仕様書 5.6.1）", async () => {
    const list = await data.listAddressees(false);
    expect(list).toEqual([
      { id: 1, display_name: "社長", deleted: false },
      { id: 2, display_name: "菊地", deleted: false },
      { id: 3, display_name: "益岡", deleted: false },
      { id: 4, display_name: "木村", deleted: false },
    ]);
  });

  it("includeDeleted なら削除済みの取次先も、有効な取次先の後ろに deleted: true で返す（仕様書 5.6.2）", async () => {
    const list = await data.listAddressees(true);
    expect(list.map((a) => a.id)).toEqual([1, 2, 3, 4, 5]);
    expect(list.at(-1)).toEqual({ id: 5, display_name: "佐野", deleted: true });
  });
});

describe("getMemo", () => {
  it("対処済みのメモは対処日時・対処者を返す（AC-MEMO-31）", async () => {
    const detail = await data.getMemo(2);
    expect(detail?.memo).toMatchObject({
      id: 2,
      handled_at: "2026-11-02T02:15:00Z",
      handled_by: "kikuchi@example.test",
      addressee_id: 2,
    });
    expect(detail?.addressee).toEqual({ id: 2, display_name: "菊地", deleted: false });
  });

  it("担当者に紐付いたメモは、担当者（所属会社）を紐付け先として返す（DB設計 4.5）", async () => {
    const detail = await data.getMemo(1);
    expect(detail?.linked).toEqual({
      kind: "contact",
      id: 1,
      label: "佐藤 美咲（株式会社みらい求人）",
      deleted: false,
    });
  });

  it("会社に紐付いたメモは、会社を紐付け先として返す。紐付けの無いメモは null", async () => {
    expect((await data.getMemo(5))?.linked).toEqual({
      kind: "company",
      id: 16,
      label: "株式会社みなと建設",
      deleted: false,
    });
    expect((await data.getMemo(3))?.linked).toBeNull();
  });

  it("紐付け先が削除済みでも、紐付けを deleted: true で返す（仕様書 5.6.1）", async () => {
    await env.DB.prepare("UPDATE contacts SET deleted_at = '2026-11-30T00:00:00Z' WHERE id = 1").run();
    expect((await data.getMemo(1))?.linked).toMatchObject({ kind: "contact", id: 1, deleted: true });
  });

  it("宛先が削除済みの取次先なら、宛先を deleted: true で返す（AC-DEL-12）", async () => {
    expect((await data.getMemo(36))?.addressee).toEqual({ id: 5, display_name: "佐野", deleted: true });
  });

  it("削除済み・無い取次メモは null（DB設計 3.2）", async () => {
    expect(await data.getMemo(42)).toBeNull();
    expect(await data.getMemo(9999)).toBeNull();
  });
});

describe("取次メモの編集画面（D1 版のアプリ）", () => {
  it("対処済みのメモは対処日時と対処者を出し、未対処のメモでは出さない（AC-MEMO-31）", async () => {
    const handledRes = await get("/memos/2/edit");
    expect(handledRes.status).toBe(200);
    const handled = text(side(await handledRes.text()));
    expect(handled).toContain("対処済み");
    expect(handled).toContain(`対処日時 ${formatJst("2026-11-02T02:15:00Z")}`);
    expect(handled).toContain("対処者 kikuchi@example.test");

    const unhandledRes = await get("/memos/1/edit");
    expect(unhandledRes.status).toBe(200);
    const unhandled = text(side(await unhandledRes.text()));
    expect(unhandled).toContain("未対処");
    expect(unhandled).not.toContain("対処日時");
    expect(unhandled).not.toContain("対処者");
  });

  it("宛先の選択肢は有効な取次先で、宛先が削除済みのメモはその宛先も残す（仕様書 5.6.1・DB設計 4.5）", async () => {
    const active = await (await get("/memos/1/edit")).text();
    for (const name of ["社長", "菊地", "益岡", "木村"]) expect(active).toContain(name);
    expect(active).not.toContain("佐野");

    const deleted = await (await get("/memos/36/edit")).text();
    expect(deleted).toContain("佐野（削除済み）");
  });

  it("削除済みの取次メモの編集画面は「対象が見つかりません」", async () => {
    const res = await get("/memos/42/edit");
    expect(res.status).toBe(404);
  });
});
