// D1 版のアプリ: 削除の操作の置き場所と、削除済みの一覧・復元が無いこと（仕様書 5.3、9.7、9.11）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import { seedCommonData } from "./seed.ts";

const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: "uketsuke@example.test" };

beforeEach(() => seedCommonData());

const get = (path: string) => app.request(`${BASE}${path}`, {}, localEnv);

/** 有効な会社・担当者（所属会社も有効）・取次メモ・取次先の ID を1つずつ */
async function activeIds() {
  const first = async (sql: string) => {
    const row = await env.DB.prepare(sql).first<{ id: number }>();
    if (!row) throw new Error(`見つかりません: ${sql}`);
    return row.id;
  };
  return {
    company: await first("SELECT id FROM companies WHERE deleted_at IS NULL ORDER BY id"),
    contact: await first(
      `SELECT ct.id FROM contacts ct JOIN companies co ON co.id = ct.company_id
       WHERE ct.deleted_at IS NULL AND co.deleted_at IS NULL ORDER BY ct.id`,
    ),
    memo: await first("SELECT id FROM call_memos WHERE deleted_at IS NULL ORDER BY id"),
    target: await first("SELECT id FROM transfer_targets WHERE deleted_at IS NULL ORDER BY sort_order, id"),
  };
}

describe("削除の操作（D1 版）", () => {
  it("会社詳細・担当者詳細・取次メモの編集・取次先一覧に削除の操作があり、削除の確認画面を開ける（AC-UI-06）", async () => {
    const ids = await activeIds();
    const places = [
      { page: `/companies/${ids.company}`, confirm: `/companies/${ids.company}/delete` },
      { page: `/contacts/${ids.contact}`, confirm: `/contacts/${ids.contact}/delete` },
      { page: `/memos/${ids.memo}/edit`, confirm: `/memos/${ids.memo}/delete` },
      { page: "/targets", confirm: `/targets/${ids.target}/delete` },
    ];
    for (const { page, confirm } of places) {
      const res = await get(page);
      expect(res.status, page).toBe(200);
      expect(await res.text(), page).toContain(`href="${confirm}"`);

      const confirmRes = await get(confirm);
      expect(confirmRes.status, confirm).toBe(200);
      const html = await confirmRes.text();
      expect(html, confirm).toContain(`action="${confirm}"`);
      expect(html, confirm).toContain('name="confirm_text"');
    }
  });

  it("どの画面にも、削除済みの一覧への導線と復元の操作が無い（AC-DEL-06）", async () => {
    const ids = await activeIds();
    const pages = [
      "/",
      "/?q=%E3%81%82",
      "/companies/new",
      `/companies/${ids.company}`,
      `/companies/${ids.company}/edit`,
      `/companies/${ids.company}/delete`,
      "/contacts/new",
      `/contacts/${ids.contact}`,
      `/contacts/${ids.contact}/edit`,
      `/contacts/${ids.contact}/delete`,
      "/memos",
      "/memos?handled=all",
      "/memos/new",
      `/memos/${ids.memo}/edit`,
      `/memos/${ids.memo}/delete`,
      "/targets",
      `/targets/${ids.target}/delete`,
    ];
    for (const path of pages) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      const html = await res.text();
      expect(html, path).not.toContain("復元");
      expect(html, path).not.toMatch(/削除済みの一覧|削除済み一覧|ゴミ箱/);
      expect(html, path).not.toMatch(/href="[^"]*(restore|trash|deleted=)[^"]*"/);
    }
  });
});
