// ロードマップの親 Issue を、着手できるものから1件ずつ、新しい Claude Code のセッション（claude -p）で進める
//
//   npm run loop:roadmap -- <ロードマップ Issue の番号>            # 進める
//   npm run loop:roadmap -- <ロードマップ Issue の番号> --dry-run  # 状態を表示するだけ
//
// 着手できる親 Issue が無くなったら（人のマージ待ち・未承認・全部完了など）、状態を表示して終わる。
// 人がマージしたら、もう一度起動すれば続きから進む。手順は docs/agents/loop.md の「人が見ていない実行のとき」。

import { execFileSync, spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import path from "node:path";
import {
  describeStatus,
  type IssueInfo,
  type Lookup,
  type PrInfo,
  parentStatus,
  parseRoadmapParents,
} from "./roadmap.ts";

const LOG_DIR = path.join(".claude", "loop-logs");

function gh(...args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function fail(message: string): never {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

/** gh で GitHub に問い合わせる Lookup（1回の判定の間は結果を使い回す） */
function githubLookup(): Lookup {
  const issues = new Map<number, IssueInfo>();
  const prs = new Map<string, PrInfo[]>();
  return {
    issue(number) {
      const cached = issues.get(number);
      if (cached) return cached;
      const raw = JSON.parse(gh("issue", "view", String(number), "--json", "number,state,stateReason,labels,body")) as {
        number: number;
        state: "OPEN" | "CLOSED";
        stateReason: string | null;
        labels: { name: string }[];
        body: string;
      };
      const issue: IssueInfo = { ...raw, labels: raw.labels.map((l) => l.name) };
      issues.set(number, issue);
      return issue;
    },
    prs(head, base) {
      const key = `${head}->${base}`;
      const cached = prs.get(key);
      if (cached) return cached;
      const list = JSON.parse(
        gh("pr", "list", "--head", head, "--base", base, "--state", "all", "--json", "number,state"),
      ) as PrInfo[];
      prs.set(key, list);
      return list;
    },
  };
}

/** 親 Issue ごとの状態を表示し、最初の「着手できる」親 Issue の番号を返す */
function report(roadmap: number): number | null {
  const lookup = githubLookup();
  const parents = parseRoadmapParents(lookup.issue(roadmap).body);
  if (parents.length === 0) {
    fail(`ロードマップ Issue #${roadmap} の「親 Issue の予定」の表に、親 Issue の番号がありません。`);
  }
  console.log(`\nロードマップ #${roadmap} の親 Issue:`);
  let next: number | null = null;
  for (const [i, number] of parents.entries()) {
    const status = parentStatus(lookup, number);
    console.log(`  ${i + 1}. #${number}  ${describeStatus(status)}`);
    if (next === null && status.kind === "ready") next = number;
  }
  return next;
}

function ensureCleanTree(when: string): void {
  const dirty = git("status", "--porcelain").trim();
  if (dirty) {
    fail(`${when}、作業ツリーに未コミットの変更があります。片付けてから起動し直してください。\n${dirty}`);
  }
}

/** 親 Issue を1件、新しいセッションで進める。出力は画面とログファイルの両方に出す */
function runSession(roadmap: number, parent: number): Promise<number> {
  mkdirSync(LOG_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const logPath = path.join(LOG_DIR, `${stamp}-roadmap${roadmap}-issue${parent}.log`);
  const log = createWriteStream(logPath);
  const prompt = [
    `docs/agents/loop.md の手順で親 Issue #${parent} を進めて。`,
    "これは scripts/run-roadmap.ts から起動された、人が見ていない実行です。loop.md の「人が見ていない実行のとき」に従ってください。",
  ].join("\n");
  console.log(`\n▶ 親 Issue #${parent} を進めます（ログ: ${logPath}）\n`);
  return new Promise((resolve) => {
    const child = spawn("claude", ["-p", prompt, "--permission-mode", "acceptEdits"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk: Buffer) => {
        process.stdout.write(chunk);
        log.write(chunk);
      });
    }
    child.on("error", (error) => {
      log.end();
      fail(`claude を起動できませんでした: ${error.message}`);
    });
    child.on("close", (code) => {
      log.end();
      resolve(code ?? 1);
    });
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const roadmapArg = args.find((a) => /^\d+$/.test(a));
  if (!roadmapArg) fail("使い方: npm run loop:roadmap -- <ロードマップ Issue の番号> [--dry-run]");
  const roadmap = Number(roadmapArg);

  if (dryRun) {
    report(roadmap);
    return;
  }

  ensureCleanTree("始める前に");
  const done = new Set<number>();
  for (;;) {
    git("fetch", "--quiet", "origin");
    const next = report(roadmap);
    if (next === null) {
      console.log("\n着手できる親 Issue はありません。人のマージ待ち・回答待ちが済んだら、もう一度起動してください。");
      return;
    }
    if (done.has(next)) {
      fail(
        `親 Issue #${next} は、このあいだのセッションで進めたのに、まだ「着手できる」のままです。ログと親 Issue のコメントを確かめてください。`,
      );
    }
    done.add(next);
    const code = await runSession(roadmap, next);
    if (code !== 0) fail(`親 Issue #${next} のセッションが終了コード ${code} で終わりました。ログを確かめてください。`);
    ensureCleanTree(`親 Issue #${next} のセッションのあと`);
  }
}

await main();
