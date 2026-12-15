// D1 版データ源と画面: 取次メモの相手の候補と自動入力（仕様書 5.6.1、6.4、DB設計 4.1・4.2）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";

beforeEach(() => seedCommonData());

async function get(path: string) {
  const res = await app.request(
    `${BASE}${path}`,
    { headers: { Origin: BASE, "HX-Request": "true" } },
    { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" },
  );
  expect(res.status).toBe(200);
  return res.text();
}

const noInput = { company_name: null, name: null, phone: null };
const keys = (list: { kind: string; id: number }[]) => list.map((c) => `${c.kind}:${c.id}`);

describe("findCallerCandidates", () => {
  it("電話番号が完全一致した担当者を候補に出す（AC-MEMO-01）", async () => {
    const list = await data.findCallerCandidates({ ...noInput, phone: "09000000001" });
    expect(list).toEqual([
      {
        kind: "contact",
        id: 1,
        company_label: "株式会社みらい求人",
        name_label: "佐藤 美咲",
        phone: "09000000001",
        reason: "電話番号が一致",
      },
    ]);
  });

  it("電話番号が完全一致した会社を候補に出す。部分一致は出さない（仕様書 6.4）", async () => {
    expect(keys(await data.findCallerCandidates({ ...noInput, phone: "0300000016" }))).toEqual(["company:16"]);
    expect(await data.findCallerCandidates({ ...noInput, phone: "030000001" })).toEqual([]);
  });

  it("電話番号 → 氏名と会社名 → 会社名の順に、重複なく出す（仕様書 6.4）", async () => {
    const list = await data.findCallerCandidates({
      company_name: "株式会社みらい求人",
      name: "佐藤 美咲",
      phone: "09000000001",
    });
    expect(keys(list)).toEqual(["contact:1", "company:1"]);
    expect(list.map((c) => c.reason)).toEqual(["電話番号が一致", "会社名が一致"]);

    // 電話番号が無ければ、氏名と会社名の一致が先
    const byName = await data.findCallerCandidates({
      ...noInput,
      company_name: "みらいきゅうじん",
      name: "さとう みさき",
    });
    expect(keys(byName)).toEqual(["contact:1", "company:1"]);
    expect(byName[0]?.reason).toBe("会社名と氏名が一致");
  });

  it("会社名は表記ゆれ（全角・半角）をそろえて比べる（仕様書 6.4、DB設計 4.1）", async () => {
    expect(keys(await data.findCallerCandidates({ ...noInput, company_name: "サンプルフーズ株式会社" }))).toEqual([
      "company:12",
    ]);
  });

  it("削除済みの担当者・会社は候補に出さない（DB設計 3.2）", async () => {
    // 担当者43 は削除済み、会社27 も削除済み
    expect(await data.findCallerCandidates({ ...noInput, phone: "09000000043" })).toEqual([]);
    expect(await data.findCallerCandidates({ ...noInput, phone: "0300000027" })).toEqual([]);
    expect(await data.findCallerCandidates({ ...noInput, company_name: "株式会社たそがれ商会" })).toEqual([]);
  });
});

describe("getCallerPrefill", () => {
  it("担当者を選ぶと会社名・氏名・電話番号を返し、担当者に紐付ける（AC-MEMO-01）", async () => {
    expect(await data.getCallerPrefill("contact", 1)).toEqual({
      linked: { kind: "contact", id: 1, label: "佐藤 美咲（株式会社みらい求人）", deleted: false },
      caller_company_name: "株式会社みらい求人",
      caller_name: "佐藤 美咲",
      caller_phone: "09000000001",
    });
  });

  it("会社を選ぶと会社名・会社の電話番号を返し、会社に紐付ける（仕様書 5.6.1）", async () => {
    expect(await data.getCallerPrefill("company", 16)).toEqual({
      linked: { kind: "company", id: 16, label: "株式会社みなと建設", deleted: false },
      caller_company_name: "株式会社みなと建設",
      caller_name: null,
      caller_phone: "0300000016",
    });
    expect((await data.getCallerPrefill("company", 4))?.caller_phone).toBeNull();
  });

  it("氏名・会社名が空なら、よみがなを入れる（仕様書 5.2）", async () => {
    const prefill = await data.getCallerPrefill("contact", 18);
    expect(prefill?.caller_name).toBe("やまだ はなこ");
    expect(prefill?.caller_company_name).toBe("やまだしょうてん");
  });

  it("削除済み・無い担当者・会社は null（DB設計 3.2）", async () => {
    expect(await data.getCallerPrefill("contact", 43)).toBeNull();
    expect(await data.getCallerPrefill("company", 27)).toBeNull();
    expect(await data.getCallerPrefill("contact", 9999)).toBeNull();
    // 所属会社が削除済みの担当者も選べない
    await env.DB.prepare("UPDATE companies SET deleted_at = '2026-11-30T00:00:00Z' WHERE id = 1").run();
    expect(await data.getCallerPrefill("contact", 1)).toBeNull();
  });
});

describe("相手の候補と自動入力（D1 版のアプリ）", () => {
  it("電話番号を入力すると候補が出て、選ぶと会社名・氏名・電話番号を自動入力して紐付ける（AC-MEMO-01）", async () => {
    const candidates = await get("/memos/candidates?caller_phone=09000000001");
    expect(candidates).toContain("佐藤 美咲");
    expect(candidates).toContain('hx-get="/memos/caller-fields?link=contact:1"');

    const fields = await get("/memos/caller-fields?link=contact:1");
    expect(fields).toContain('value="株式会社みらい求人"');
    expect(fields).toContain('value="佐藤 美咲"');
    expect(fields).toContain('value="09000000001"');
    expect(fields).toContain('name="linked_contact_id" value="1"');
    expect(fields).toContain("紐付けを外す");
  });

  it("担当者の詳細から作成すると、相手を自動入力して紐付ける", async () => {
    const html = await get("/memos/new?contact_id=1");
    expect(html).toContain('value="佐藤 美咲"');
    expect(html).toContain('name="linked_contact_id" value="1"');
  });
});
