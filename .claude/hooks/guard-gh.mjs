// PreToolUse hook（Bash）: gh の操作のうち、人の確認を飛ばせてしまうものを止める（docs/agents/loop.md）
//
// - gh pr merge: CI が成功していて、次のどちらかに当たる PR だけ許す。main あての PR は必ず人がマージする
//   - 向き先が親ブランチ（epic/*）: 子 Issue の PR
//   - 元が親ブランチ（epic/*）で、向き先がまとめ用ブランチ（step1 など）: 親 Issue に ready-for-agent と auto-merge が
//     両方付いているときだけ（親 Issue は PR 本文の Refs #<番号> と、親 Issue 本文の Branch: の行で確かめる）
// - ready-for-agent / auto-merge ラベルを付ける操作（gh issue create / gh issue edit）: 止める。付けるのは人
//
// 判断できないコマンド（PR が特定できない、gh が失敗する など）は止める側に倒す。

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PARENT_BRANCH_PREFIX = "epic/";
const AGENT_LABEL = "ready-for-agent";
const AUTO_MERGE_LABEL = "auto-merge";
const HUMAN_ONLY_LABELS = [AGENT_LABEL, AUTO_MERGE_LABEL];

function deny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    }),
  );
  process.exit(0);
}

/** シェルの単語に分ける（引用符だけを扱う簡易版。; && || | で区切った各コマンドを返す） */
function splitCommands(command) {
  const commands = [[]];
  let word = null;
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      else word = (word ?? "") + ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      word = word ?? "";
      continue;
    }
    if (/\s/.test(ch) || ch === ";" || ch === "|" || ch === "&") {
      if (word !== null) commands.at(-1).push(word);
      word = null;
      if (ch === ";" || ch === "|" || ch === "&") {
        if (commands.at(-1).length > 0) commands.push([]);
      }
      continue;
    }
    word = (word ?? "") + ch;
  }
  if (word !== null) commands.at(-1).push(word);
  return commands.filter((c) => c.length > 0);
}

function gh(...args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function checkMerge(args) {
  // gh pr merge [<番号> | <URL> | <ブランチ>] [flags]
  const valueFlags = new Set([
    "-t",
    "--subject",
    "-b",
    "--body",
    "-F",
    "--body-file",
    "-A",
    "--author-email",
    "--match-head-commit",
    "-R",
    "--repo",
  ]);
  if (args.includes("--admin")) deny("gh pr merge --admin は使えません。");
  let target = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (valueFlags.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith("-")) continue;
    target = a;
    break;
  }
  let pr;
  try {
    const viewArgs = [
      "pr",
      "view",
      ...(target ? [target] : []),
      "--json",
      "number,baseRefName,headRefName,body,statusCheckRollup",
    ];
    pr = JSON.parse(gh(...viewArgs));
  } catch {
    deny("マージする PR を特定できませんでした。gh pr merge <番号> の形で、PR の番号を指定してください。");
  }
  if (pr.baseRefName === "main") {
    deny(`PR #${pr.number} は main あてです。main あての PR は人がマージします。`);
  }
  if (!pr.baseRefName.startsWith(PARENT_BRANCH_PREFIX)) {
    if (!pr.headRefName.startsWith(PARENT_BRANCH_PREFIX) || !parentAllowsAutoMerge(pr)) {
      deny(
        `PR #${pr.number}（${pr.headRefName} → ${pr.baseRefName}）は人がマージします。Claude がマージできるのは、親ブランチ（${PARENT_BRANCH_PREFIX}*）あての PR と、親 Issue に ${AUTO_MERGE_LABEL} が付いた親ブランチの PR だけです。`,
      );
    }
  }
  const checks = pr.statusCheckRollup ?? [];
  const ok = (c) => ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(c.conclusion ?? c.state);
  if (checks.length === 0 || !checks.every(ok)) {
    deny(
      `PR #${pr.number} の CI がまだ成功していません。gh pr checks ${pr.number} --watch で終わるのを待ち、失敗していれば直してください。`,
    );
  }
}

/** PR 本文の Refs #<番号> のうち、Branch: が PR の元ブランチと一致し、ready-for-agent と auto-merge が付いた Issue があるか */
function parentAllowsAutoMerge(pr) {
  const numbers = [...(pr.body ?? "").matchAll(/Refs\s+#(\d+)/g)].map((m) => m[1]);
  for (const n of numbers) {
    let issue;
    try {
      issue = JSON.parse(gh("issue", "view", n, "--json", "labels,body"));
    } catch {
      continue;
    }
    const labels = issue.labels.map((l) => l.name);
    const branches = [...(issue.body ?? "").matchAll(/^Branch:\s*(\S+)/gm)].map((m) => m[1]);
    if (labels.includes(AGENT_LABEL) && labels.includes(AUTO_MERGE_LABEL) && branches.includes(pr.headRefName)) {
      return true;
    }
  }
  return false;
}

function checkLabel(args, flags) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    let value = null;
    for (const f of flags) {
      if (a === f) value = args[i + 1] ?? "";
      else if (a.startsWith(`${f}=`)) value = a.slice(f.length + 1);
    }
    const label = value?.split(",").find((l) => HUMAN_ONLY_LABELS.includes(l.trim()));
    if (label) {
      deny(
        `${label.trim()} は人が付けるラベルです。Claude が作る親 Issue・ロードマップ Issue には needs-triage を付けてください。`,
      );
    }
  }
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}
const command = input?.tool_input?.command;
if (typeof command !== "string" || !command.includes("gh")) process.exit(0);

for (const words of splitCommands(command)) {
  const at = words.indexOf("gh");
  if (at === -1) continue;
  const [group, action, ...args] = words.slice(at + 1);
  if (group === "pr" && action === "merge") checkMerge(args);
  if (group === "issue" && action === "create") checkLabel(args, ["-l", "--label"]);
  if (group === "issue" && action === "edit") checkLabel(args, ["--add-label"]);
}
process.exit(0);
