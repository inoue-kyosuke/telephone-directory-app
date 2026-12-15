// D1 版データ源: 全画面ヘッダーの自分宛て未対処件数（DB設計 6.2、仕様書 5.6.2）
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createD1DataSource } from "../src/data/d1.ts";
import { fixtures } from "../src/data/fixtures.generated.ts";
import { seedCommonData } from "./seed.ts";

const data = createD1DataSource(env.DB);

/** 共通ダミーデータでの、宛先が targetId の未対処・削除されていない取次メモの件数 */
const expectedUnhandled = (targetId: number) =>
  fixtures.call_memos.filter((m) => m.addressee_id === targetId && m.deleted_at === null && m.handled_at === null)
    .length;

beforeEach(() => seedCommonData());

describe("getHeader", () => {
  it("取次先に対応するユーザーには、その取次先と自分宛ての未対処件数を返す", async () => {
    const header = await data.getHeader("kikuchi@example.test");
    expect(header).toEqual({
      userEmail: "kikuchi@example.test",
      myTarget: { id: 2, display_name: "菊地" },
      myUnhandledCount: expectedUnhandled(2),
    });
    expect(header.myUnhandledCount).toBeGreaterThan(0);
  });

  it("対処済み・削除済みの取次メモは数えない", async () => {
    const all = fixtures.call_memos.filter((m) => m.addressee_id === 2);
    expect(all.some((m) => m.handled_at !== null)).toBe(true);
    expect(all.some((m) => m.deleted_at !== null)).toBe(true);

    const before = (await data.getHeader("kikuchi@example.test")).myUnhandledCount ?? 0;
    const target = all.find((m) => m.handled_at === null && m.deleted_at === null);
    await env.DB.prepare("UPDATE call_memos SET handled_at = ?, handled_by = ? WHERE id = ?")
      .bind("2026-12-01T00:00:00Z", "kikuchi@example.test", target?.id)
      .run();
    expect((await data.getHeader("kikuchi@example.test")).myUnhandledCount).toBe(before - 1);
  });

  it("メールアドレスの大文字・小文字を区別しない", async () => {
    const header = await data.getHeader("Kikuchi@Example.TEST");
    expect(header.userEmail).toBe("Kikuchi@Example.TEST");
    expect(header.myTarget).toEqual({ id: 2, display_name: "菊地" });
  });

  it("取次先に対応しないユーザーには、取次先も件数も返さない", async () => {
    expect(await data.getHeader("uketsuke@example.test")).toEqual({
      userEmail: "uketsuke@example.test",
      myTarget: null,
      myUnhandledCount: null,
    });
  });

  it("削除済みの取次先に対応するユーザーは、対応しないユーザーとして扱う", async () => {
    const deleted = fixtures.transfer_targets.find((t) => t.deleted_at !== null && t.email !== null);
    expect(deleted).toBeDefined();
    const header = await data.getHeader(deleted?.email ?? "");
    expect(header.myTarget).toBeNull();
    expect(header.myUnhandledCount).toBeNull();
  });
});
