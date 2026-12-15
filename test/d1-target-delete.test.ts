// D1 版データ源と画面: 取次先一覧（S-08）と取次先の削除（仕様書 5.3、DB設計 3.2・4.3）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { createD1DataSource } from "../src/data/d1.ts";
import type { CallMemo, TransferTarget } from "../src/domain/types.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);
const app = createApp((c) => createD1DataSource(c.env.DB));
const BASE = "http://localhost:8787";
const DELETER = "deleter@example.test";
const localEnv = { ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: DELETER };
/** 共通ダミーデータの取次先「木村」 */
const KIMURA = 4;

beforeEach(() => seedCommonData());

const get = (path: string) => app.request(`${BASE}${path}`, {}, localEnv);
const post = (path: string, form: Record<string, string>) =>
  app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: { Origin: BASE } },
    localEnv,
  );

const readTarget = (id: number) =>
  env.DB.prepare("SELECT * FROM transfer_targets WHERE id = ?").bind(id).first<TransferTarget>();

/** 木村宛ての有効な取次メモを1件作る（未対処） */
async function insertKimuraMemo(): Promise<number> {
  const row = await env.DB.prepare(
    `INSERT INTO call_memos (caller_name, caller_phone, received_at, purpose, addressee_id, created_by, updated_by)
     VALUES ('削除 確認', '0300009901', '2026-12-01T00:00:00Z', 'callback', ?1, ?2, ?2) RETURNING id`,
  )
    .bind(KIMURA, DELETER)
    .first<{ id: number }>();
  if (!row) throw new Error("取次メモを入れられませんでした");
  return row.id;
}

/** 有効で未対処の、その取次先宛ての取次メモの件数を DB から数える */
async function countUnhandled(targetId: number): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM call_memos WHERE addressee_id = ? AND deleted_at IS NULL AND handled_at IS NULL",
  )
    .bind(targetId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

describe("listTargets・getTarget", () => {
  it("有効な取次先を表示順に、宛先になっている有効で未対処の取次メモの件数と一緒に返す", async () => {
    const { results } = await env.DB.prepare(
      "SELECT id FROM transfer_targets WHERE deleted_at IS NULL ORDER BY sort_order, id",
    ).all<{ id: number }>();
    const list = await data.listTargets();
    expect(list.map((s) => s.target.id)).toEqual(results.map((r) => r.id));
    for (const s of list) expect(s.unhandledCount).toBe(await countUnhandled(s.target.id));
  });

  it("削除済みの取次先は一覧に出ず、getTarget は null を返す", async () => {
    const deleted = await env.DB.prepare("SELECT id FROM transfer_targets WHERE deleted_at IS NOT NULL").first<{
      id: number;
    }>();
    if (!deleted) throw new Error("削除済みの取次先がありません");
    expect((await data.listTargets()).map((s) => s.target.id)).not.toContain(deleted.id);
    expect(await data.getTarget(deleted.id)).toBeNull();
    expect(await data.getTarget(999999)).toBeNull();
  });

  it("getTarget は1件の取次先と件数を返す", async () => {
    const summary = await data.getTarget(KIMURA);
    expect(summary?.target).toMatchObject({ id: KIMURA, display_name: "木村" });
    expect(summary?.unhandledCount).toBe(await countUnhandled(KIMURA));
  });
});

describe("deleteTarget", () => {
  it("木村を削除すると、宛先の選択肢と取次設定の表示から消え、既存の取次メモは宛先「木村」のまま残る（AC-DEL-12）", async () => {
    const memoId = await insertKimuraMemo();
    const before = await readTarget(KIMURA);
    if (!before) throw new Error("木村がありません");
    const memoBefore = await env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(memoId).first<CallMemo>();

    expect(await data.deleteTarget(KIMURA, before.version, DELETER)).toEqual({ ok: true, id: KIMURA });

    // 論理削除（更新日時 = 削除日時、更新者 = 削除した人）
    const after = await readTarget(KIMURA);
    expect(after?.deleted_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(after).toMatchObject({ updated_by: DELETER, updated_at: after?.deleted_at, version: before.version + 1 });

    // 宛先の選択肢・取次設定の表示・取次先一覧から消える
    expect((await data.listAddressees(false)).map((a) => a.id)).not.toContain(KIMURA);
    const company = await data.getCompanyDetail(1);
    expect(company?.transfer.map((r) => r.target_id)).not.toContain(KIMURA);
    expect((await data.listTargets()).map((s) => s.target.id)).not.toContain(KIMURA);

    // 既存の取次メモは削除されず、宛先「木村」を保持して表示する
    expect(await env.DB.prepare("SELECT * FROM call_memos WHERE id = ?").bind(memoId).first<CallMemo>()).toEqual(
      memoBefore,
    );
    expect((await data.getMemo(memoId))?.addressee).toEqual({ id: KIMURA, display_name: "木村", deleted: true });
  });

  it("版が違えば削除せず「競合」を返す（DB設計 7）", async () => {
    const before = await readTarget(KIMURA);
    if (!before) throw new Error("木村がありません");
    expect(await data.deleteTarget(KIMURA, before.version + 1, DELETER)).toEqual({ ok: false, reason: "conflict" });
    expect(await readTarget(KIMURA)).toEqual(before);
  });

  it("削除済み・無い取次先は「対象なし」", async () => {
    await data.deleteTarget(KIMURA, 1, DELETER);
    expect(await data.deleteTarget(KIMURA, 2, DELETER)).toEqual({ ok: false, reason: "notfound" });
    expect(await data.deleteTarget(999999, 1, DELETER)).toEqual({ ok: false, reason: "notfound" });
  });
});

describe("S-08 取次先一覧・S-07 取次先の削除（D1 版）", () => {
  it("取次先一覧に有効な取次先と削除の操作を出す", async () => {
    const html = await (await get("/targets")).text();
    for (const s of await data.listTargets()) {
      expect(html).toContain(s.target.display_name);
      expect(html).toContain(`href="/targets/${s.target.id}/delete"`);
    }
  });

  it("「削除」と入力して確定すると、木村が一覧から消え、木村宛ての取次メモは宛先「木村」のまま表示される（AC-DEL-12）", async () => {
    const memoId = await insertKimuraMemo();
    const confirm = await get(`/targets/${KIMURA}/delete`);
    expect(confirm.status).toBe(200);
    expect(await confirm.text()).toContain('name="version" value="1"');

    const res = await post(`/targets/${KIMURA}/delete`, { version: "1", confirm_text: "削除" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/targets?done=deleted");
    expect((await readTarget(KIMURA))?.updated_by).toBe(DELETER);

    expect(await (await get("/targets")).text()).not.toContain(`href="/targets/${KIMURA}/delete"`);
    expect((await get(`/targets/${KIMURA}/delete`)).status).toBe(404);
    expect(await (await get(`/memos/${memoId}/edit`)).text()).toContain("木村");
  });

  it("確認画面を開いた後に他の人が更新していたら、削除せず競合を表示する", async () => {
    await env.DB.prepare("UPDATE transfer_targets SET version = version + 1 WHERE id = ?").bind(KIMURA).run();
    const res = await post(`/targets/${KIMURA}/delete`, { version: "1", confirm_text: "削除" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("他の人が先に更新しました");
    expect((await readTarget(KIMURA))?.deleted_at).toBeNull();
  });
});
