// PreToolUse hook（Bash）: gh の操作のうち、人の確認を飛ばせてしまうものを止める（docs/agents/loop.md）
//
// - gh pr merge: 向き先が親ブランチ（epic/*）で、CI が成功している PR だけ許す。main あての PR は人がマージする
// - ready-for-agent ラベルを付ける操作（gh issue create / gh issue edit）: 止める。付けるのは人
//
// 判断できないコマンド（PR が特定できない、gh が失敗する など）は止める側に倒す。

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PARENT_BRANCH_PREFIX = "epic/";
const AGENT_LABEL = "ready-for-agent";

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
    const viewArgs = ["pr", "view", ...(target ? [target] : []), "--json", "number,baseRefName,statusCheckRollup"];
    pr = JSON.parse(gh(...viewArgs));
  } catch {
    deny("マージする PR を特定できませんでした。gh pr merge <番号> の形で、PR の番号を指定してください。");
  }
  if (!pr.baseRefName.startsWith(PARENT_BRANCH_PREFIX)) {
    deny(
      `PR #${pr.number} の向き先は ${pr.baseRefName} です。Claude がマージできるのは親ブランチ（${PARENT_BRANCH_PREFIX}*）あての PR だけです。main あての PR は人がマージします。`,
    );
  }
  const checks = pr.statusCheckRollup ?? [];
  const ok = (c) => ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(c.conclusion ?? c.state);
  if (checks.length === 0 || !checks.every(ok)) {
    deny(
      `PR #${pr.number} の CI がまだ成功していません。gh pr checks ${pr.number} --watch で終わるのを待ち、失敗していれば直してください。`,
    );
  }
}

function checkLabel(args, flags) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    let value = null;
    for (const f of flags) {
      if (a === f) value = args[i + 1] ?? "";
      else if (a.startsWith(`${f}=`)) value = a.slice(f.length + 1);
    }
    if (value?.split(",").some((l) => l.trim() === AGENT_LABEL)) {
      deny(`${AGENT_LABEL} は人が付けるラベルです。Claude が作る Issue には needs-triage を付けてください。`);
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
