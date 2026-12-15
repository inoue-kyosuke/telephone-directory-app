// ロードマップ Issue の親 Issue ごとに、いま着手できるかを判定する（docs/agents/loop.md）
// GitHub への問い合わせは Lookup に任せ、ここは判定だけを行う（scripts/run-roadmap.ts から使い、test/roadmap.test.ts で確かめる）

export type IssueInfo = {
  number: number;
  state: "OPEN" | "CLOSED";
  /** CLOSED のときの理由（COMPLETED / NOT_PLANNED など） */
  stateReason: string | null;
  labels: string[];
  body: string;
};

export type PrInfo = { number: number; state: "OPEN" | "MERGED" | "CLOSED" };

export type Lookup = {
  issue(number: number): IssueInfo;
  /** 元ブランチ head → 向き先 base の PR（閉じたものも含む） */
  prs(head: string, base: string): PrInfo[];
};

export type ParentStatus =
  | { kind: "done" }
  | { kind: "not-planned" }
  | { kind: "invalid"; reason: string }
  | { kind: "awaiting-merge"; pr: number }
  | { kind: "needs-info" }
  | { kind: "unapproved" }
  | { kind: "blocked"; by: number[] }
  | { kind: "ready" };

export const AGENT_LABEL = "ready-for-agent";
export const NEEDS_INFO_LABEL = "needs-info";

/** ロードマップ Issue の「親 Issue の予定」の表から、「親 Issue」の列の番号を表の順に取り出す */
export function parseRoadmapParents(body: string): number[] {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+親 Issue の予定/.test(l));
  if (start === -1) return [];
  const numbers: number[] = [];
  let column = -1;
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    if (!line.trim().startsWith("|")) continue;
    const cells = line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim());
    if (column === -1) {
      column = cells.indexOf("親 Issue");
      if (column === -1) return [];
      continue;
    }
    const match = cells[column]?.match(/#(\d+)/);
    if (match) numbers.push(Number(match[1]));
  }
  return numbers;
}

/** 本文の `名前: 値` の行の値（最初の単語）。無ければ null */
export function parseField(body: string, name: string): string | null {
  const match = body.match(new RegExp(`^${name}:[ \\t]*(\\S+)`, "m"));
  return match?.[1] ?? null;
}

/** 本文の `Blocked by:` の行にある Issue 番号 */
export function parseBlockedBy(body: string): number[] {
  const numbers: number[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith("Blocked by:")) continue;
    for (const m of line.matchAll(/#(\d+)/g)) numbers.push(Number(m[1]));
  }
  return numbers;
}

/** Issue が「済んだ」か（loop.md の「Blocked by の読み方」） */
export function isIssueDone(lookup: Lookup, number: number): boolean {
  const issue = lookup.issue(number);
  if (issue.state === "CLOSED") return issue.stateReason === "COMPLETED";
  const branch = parseField(issue.body, "Branch");
  const base = parseField(issue.body, "Base");
  if (!branch || !base) return false;
  return lookup.prs(branch, base).some((pr) => pr.state === "MERGED");
}

/** 親 Issue の状態を判定する */
export function parentStatus(lookup: Lookup, number: number): ParentStatus {
  const issue = lookup.issue(number);
  if (issue.state === "CLOSED") {
    return issue.stateReason === "COMPLETED" ? { kind: "done" } : { kind: "not-planned" };
  }
  const branch = parseField(issue.body, "Branch");
  const base = parseField(issue.body, "Base");
  if (!branch || !base) return { kind: "invalid", reason: "本文に Branch: か Base: の行がありません" };

  const prs = lookup.prs(branch, base);
  if (prs.some((pr) => pr.state === "MERGED")) return { kind: "done" };
  const open = prs.find((pr) => pr.state === "OPEN");
  if (open) return { kind: "awaiting-merge", pr: open.number };

  if (issue.labels.includes(NEEDS_INFO_LABEL)) return { kind: "needs-info" };
  if (!issue.labels.includes(AGENT_LABEL)) return { kind: "unapproved" };

  const blockers = parseBlockedBy(issue.body).filter((n) => !isIssueDone(lookup, n));
  if (blockers.length > 0) return { kind: "blocked", by: blockers };
  return { kind: "ready" };
}

/** 状態の説明（表示用） */
export function describeStatus(status: ParentStatus): string {
  switch (status.kind) {
    case "done":
      return "完了";
    case "not-planned":
      return "やらない（not planned で閉じている）";
    case "invalid":
      return `本文の不備: ${status.reason}`;
    case "awaiting-merge":
      return `人のマージ待ち（PR #${status.pr}）`;
    case "needs-info":
      return "人の回答待ち（needs-info）";
    case "unapproved":
      return "未承認（ready-for-agent が無い）";
    case "blocked":
      return `待ち（${status.by.map((n) => `#${n}`).join(", ")} が済んでいない）`;
    case "ready":
      return "着手できる";
  }
}
