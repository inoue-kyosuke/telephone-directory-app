// D1 版データ源と画面: 会社の編集（仕様書 5.2.1、5.7、DB設計 3.1・4.1・7）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { formatJst } from "../src/domain/format.ts";
import type { CompanyInput } from "../src/domain/forms.ts";
import type { Company } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
// 重複の判定（findCompanyDuplicates）は #72 で D1 版にする。それまでは「重複なし」に差し替える
const app = createApp((c) => ({ ...createD1DataSource(c.env.DB), findCompanyDuplicates: async () => [] }));
const BASE = "http://localhost:8787";
const EDITOR = "a@example.test";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: EDITOR };

beforeEach(() => seedCommonData());

const get = (path: string) => app.request(`${BASE}${path}`, {}, localEnv);
const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const readCompany = (id: number) => env.DB.prepare("SELECT * FROM companies WHERE id = ?").bind(id).first<Company>();

const input = (company: Company, over: Partial<CompanyInput> = {}): CompanyInput => ({
  name: company.name,
  name_kana: company.name_kana,
  phone: company.phone,
  memo: company.memo,
  ...over,
});

describe("updateCompany", () => {
  it("入力どおりに更新し、正規化カラムを計算し直し、版を+1する（DB設計 3.1・4.1）", async () => {
    const before = await readCompany(1);
    if (!before) throw new Error("会社1がありません");
    const result = await data.updateCompany(
      1,
      before.version,
      input(before, { name: "ＴＥＳＴ　商事", name_kana: "てすと しょうじ", phone: null, memo: null }),
      EDITOR,
    );
    expect(result).toEqual({ ok: true, id: 1 });
    expect(await readCompany(1)).toMatchObject({
      name: "ＴＥＳＴ　商事",
      name_norm: "test商事",
      name_kana: "てすと しょうじ",
      kana_norm: "てすとしょうじ",
      phone: null,
      memo: null,
      version: before.version + 1,
      updated_by: EDITOR,
      created_by: before.created_by,
      created_at: before.created_at,
    });
  });

  it("会社名を空にすると、会社名と正規化カラムを NULL にする", async () => {
    const before = await readCompany(1);
    if (!before) throw new Error("会社1がありません");
    await data.updateCompany(1, before.version, input(before, { name: null }), EDITOR);
    expect(await readCompany(1)).toMatchObject({ name: null, name_norm: null });
  });

  it("版が違えば更新せず「競合」を返す（DB設計 7）", async () => {
    const before = await readCompany(1);
    if (!before) throw new Error("会社1がありません");
    const result = await data.updateCompany(1, before.version + 1, input(before, { memo: "x" }), EDITOR);
    expect(result).toEqual({ ok: false, reason: "conflict" });
    expect(await readCompany(1)).toEqual(before);
  });

  it("削除済み・無い会社は「対象なし」", async () => {
    const deleted = await readCompany(27);
    if (!deleted) throw new Error("会社27がありません");
    expect(await data.updateCompany(27, deleted.version, input(deleted), EDITOR)).toEqual({
      ok: false,
      reason: "notfound",
    });
    expect(await data.updateCompany(9999, 1, input(deleted), EDITOR)).toEqual({ ok: false, reason: "notfound" });
  });
});

describe("S-04 会社の編集（D1 版）", () => {
  it("メモを編集して保存すると、内容・更新者・更新日時が変わり、作成者・作成日時は変わらない（AC-CO-07）", async () => {
    const before = await readCompany(1);
    if (!before) throw new Error("会社1がありません");

    // 編集画面は今の値と版を出す
    const edit = await (await get("/companies/1/edit")).text();
    expect(edit).toContain(`name="version" value="${before.version}"`);

    const res = await post("/companies/1", {
      version: String(before.version),
      name: before.name ?? "",
      name_kana: before.name_kana,
      phone: before.phone ?? "",
      memo: "折り返しは午後に",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/companies/1?done=saved");

    const after = await readCompany(1);
    expect(after).toMatchObject({
      memo: "折り返しは午後に",
      updated_by: EDITOR,
      created_by: before.created_by,
      created_at: before.created_at,
      version: before.version + 1,
    });
    expect(after?.updated_at).not.toBe(before.updated_at);
    expect(Date.parse(after?.updated_at ?? "")).toBeGreaterThan(Date.parse(before.updated_at));
  });

  it("会社詳細に作成者・作成日時・更新者・更新日時が出る（AC-AUD-01 の会社）", async () => {
    const before = await readCompany(1);
    if (!before) throw new Error("会社1がありません");
    await data.updateCompany(1, before.version, input(before, { memo: "更新" }), EDITOR);
    const after = await readCompany(1);
    if (!after) throw new Error("会社1がありません");

    const html = await (await get("/companies/1")).text();
    expect(html).toContain(`${formatJst(after.created_at)} ${after.created_by}`);
    expect(html).toContain(`${formatJst(after.updated_at)} ${EDITOR}`);
  });
});
