import { describe, expect, it } from "vitest";
import {
  type IssueInfo,
  type Lookup,
  type PrInfo,
  parentStatus,
  parseBlockedBy,
  parseField,
  parseRoadmapParents,
} from "../scripts/roadmap.ts";

const roadmapBody = `Branch: step1

## 目的

STEP1 を作る

## 親 Issue の予定

| 順 | 親 Issue のタイトル | 扱う仕様書の節 | 依存 | auto-merge の見立て | 親 Issue | 親ブランチの PR |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | データ源 | 5.2 | なし | 可 | #31 | #40 |
| 2 | 会社の画面 | 5.3 | 1 の後 | 不可 | #32 | |
| 3 | まだ作っていない | 5.4 | 2 の後 | | # | |

## 仕様書の節の割り当て

| 節 | 内容 | 扱う親 Issue |
| --- | --- | --- |
| 5.2 | | #99 |
`;

function parentBody(lines: string[]): string {
  return [...lines, "", "## 目的", "", "テスト用"].join("\n");
}

/** Issue と PR を手で並べた Lookup */
function fakeLookup(issues: Partial<IssueInfo>[], prs: Record<string, PrInfo[]> = {}): Lookup {
  return {
    issue(number) {
      const found = issues.find((i) => i.number === number);
      if (!found) throw new Error(`Issue #${number} がありません`);
      return { state: "OPEN", stateReason: null, labels: [], body: "", ...found } as IssueInfo;
    },
    prs(head, base) {
      return prs[`${head}->${base}`] ?? [];
    },
  };
}

describe("ロードマップ Issue の読み取り", () => {
  it("「親 Issue の予定」の表から、「親 Issue」の列の番号を表の順に取り出す（番号の無い行とほかの表は無視する）", () => {
    expect(parseRoadmapParents(roadmapBody)).toEqual([31, 32]);
  });

  it("「親 Issue の予定」の節や「親 Issue」の列が無ければ空", () => {
    expect(parseRoadmapParents("## 目的\n\nなし")).toEqual([]);
    expect(parseRoadmapParents("## 親 Issue の予定\n\n| 順 | タイトル |\n| --- | --- |\n| 1 | #3 |")).toEqual([]);
  });

  it("本文の Branch: / Base: / Blocked by: の行を読む", () => {
    const body = parentBody([
      "Roadmap: #30",
      "Base: step1",
      "Branch: epic/companies",
      "Blocked by: #31, #33（前の親）",
    ]);
    expect(parseField(body, "Branch")).toBe("epic/companies");
    expect(parseField(body, "Base")).toBe("step1");
    expect(parseField(body, "Parent")).toBeNull();
    expect(parseBlockedBy(body)).toEqual([31, 33]);
  });
});

describe("親 Issue の状態の判定（loop.md）", () => {
  const branchLines = ["Base: step1", "Branch: epic/a"];
  const approved = { labels: ["ready-for-agent"] };

  it("ready-for-agent が付いていて、Blocked by が無ければ着手できる", () => {
    const lookup = fakeLookup([{ number: 31, body: parentBody(branchLines), ...approved }]);
    expect(parentStatus(lookup, 31)).toEqual({ kind: "ready" });
  });

  it("ready-for-agent が無ければ未承認、needs-info なら人の回答待ち", () => {
    const lookup = fakeLookup([
      { number: 31, body: parentBody(branchLines) },
      { number: 32, body: parentBody(branchLines), labels: ["needs-info"] },
    ]);
    expect(parentStatus(lookup, 31)).toEqual({ kind: "unapproved" });
    expect(parentStatus(lookup, 32)).toEqual({ kind: "needs-info" });
  });

  it("親ブランチの PR がマージ済みなら完了、開いていれば人のマージ待ち", () => {
    const issues = [{ number: 31, body: parentBody(branchLines), ...approved }];
    expect(parentStatus(fakeLookup(issues, { "epic/a->step1": [{ number: 40, state: "MERGED" }] }), 31)).toEqual({
      kind: "done",
    });
    expect(parentStatus(fakeLookup(issues, { "epic/a->step1": [{ number: 40, state: "OPEN" }] }), 31)).toEqual({
      kind: "awaiting-merge",
      pr: 40,
    });
    // 閉じただけの PR は数えない
    expect(parentStatus(fakeLookup(issues, { "epic/a->step1": [{ number: 40, state: "CLOSED" }] }), 31)).toEqual({
      kind: "ready",
    });
  });

  it("閉じた Issue は、完了なら完了、not planned ならやらない", () => {
    const lookup = fakeLookup([
      { number: 31, state: "CLOSED", stateReason: "COMPLETED" },
      { number: 32, state: "CLOSED", stateReason: "NOT_PLANNED" },
    ]);
    expect(parentStatus(lookup, 31)).toEqual({ kind: "done" });
    expect(parentStatus(lookup, 32)).toEqual({ kind: "not-planned" });
  });

  it("Branch: か Base: が無ければ本文の不備", () => {
    const lookup = fakeLookup([{ number: 31, body: parentBody(["Branch: epic/a"]), ...approved }]);
    expect(parentStatus(lookup, 31)).toMatchObject({ kind: "invalid" });
  });

  describe("Blocked by", () => {
    const blocked = { number: 32, body: parentBody(["Base: step1", "Branch: epic/b", "Blocked by: #31"]), ...approved };

    it("前の親 Issue の親ブランチの PR が、まだマージされていなければ待ち", () => {
      const lookup = fakeLookup([{ number: 31, body: parentBody(branchLines), ...approved }, blocked], {
        "epic/a->step1": [{ number: 40, state: "OPEN" }],
      });
      expect(parentStatus(lookup, 32)).toEqual({ kind: "blocked", by: [31] });
    });

    it("前の親 Issue の親ブランチの PR が、Base にマージ済みなら着手できる（Issue が開いたままでも）", () => {
      const lookup = fakeLookup([{ number: 31, body: parentBody(branchLines), ...approved }, blocked], {
        "epic/a->step1": [{ number: 40, state: "MERGED" }],
      });
      expect(parentStatus(lookup, 32)).toEqual({ kind: "ready" });
    });

    it("完了として閉じた Issue は済んだとみなし、not planned で閉じた Issue は済んだとみなさない", () => {
      const done = fakeLookup([{ number: 31, state: "CLOSED", stateReason: "COMPLETED" }, blocked]);
      const dropped = fakeLookup([{ number: 31, state: "CLOSED", stateReason: "NOT_PLANNED" }, blocked]);
      expect(parentStatus(done, 32)).toEqual({ kind: "ready" });
      expect(parentStatus(dropped, 32)).toEqual({ kind: "blocked", by: [31] });
    });
  });
});
