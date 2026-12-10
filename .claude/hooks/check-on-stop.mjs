// Stop hook: Claude が作業を終える前に `npm run check` を通す（CLAUDE.md「作業のルール」を仕組みで守らせる）
//
// - 前回 check が通ったときから作業ツリーが変わっていなければ何もしない（質問だけのターンで毎回走らせない）
// - 失敗したら decision: "block" で終了を止め、出力の末尾を Claude に返して直させる
// - 同じ流れで MAX_RETRIES 回続けて失敗したら止めるのをやめ、人に任せる（無限ループ防止）

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const MAX_RETRIES = 3;
const TAIL_LINES = 80;

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const statePath = path.join(root, ".claude", ".check-state.json");

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

/** HEAD・変更内容・未追跡ファイルから、作業ツリーの状態を表すハッシュを作る */
function fingerprint() {
  const hash = createHash("sha256");
  hash.update(git("rev-parse", "HEAD"));
  hash.update(git("diff", "HEAD"));
  for (const file of git("ls-files", "--others", "--exclude-standard").split("\n").filter(Boolean)) {
    const stat = statSync(path.join(root, file), { throwIfNoEntry: false });
    hash.update(`${file}:${stat?.size ?? "-"}:${stat?.mtimeMs ?? "-"}\n`);
  }
  return hash.digest("hex");
}

function loadState() {
  if (!existsSync(statePath)) return { passed: null, failures: 0 };
  try {
    return JSON.parse(readFileSync(statePath, "utf8"));
  } catch {
    return { passed: null, failures: 0 };
  }
}

function saveState(state) {
  writeFileSync(statePath, `${JSON.stringify(state)}\n`);
}

const state = loadState();
const before = fingerprint();
if (state.passed === before) {
  // 失敗のあと、通ったときの状態に戻った場合は数え直す
  if (state.failures) saveState({ passed: state.passed, failures: 0 });
  process.exit(0);
}

const result = spawnSync("npm", ["run", "check"], {
  cwd: root,
  encoding: "utf8",
  env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0", CI: "1" },
  maxBuffer: 64 * 1024 * 1024,
});

if (result.status === 0) {
  // check の途中でファイルが変わることはないが、念のため実行後の状態を記録する
  saveState({ passed: fingerprint(), failures: 0 });
  process.exit(0);
}

const failures = (state.failures ?? 0) + 1;
if (failures > MAX_RETRIES) {
  saveState({ passed: state.passed, failures: 0 });
  process.stderr.write(
    `npm run check が ${MAX_RETRIES} 回続けて失敗したため、終了を止めずに人に任せます。失敗したまま終えたことを報告してください。\n`,
  );
  process.exit(0);
}
saveState({ passed: state.passed, failures });

const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.split("\n").slice(-TAIL_LINES).join("\n");
process.stdout.write(
  JSON.stringify({
    decision: "block",
    reason: [
      `npm run check が失敗しました（${failures}/${MAX_RETRIES} 回目）。原因を直してから終えてください。`,
      "Format の崩れは npm run format で直せます。テストを消したり skip したりして通すのは禁止です。",
      "",
      "--- 出力の末尾 ---",
      output,
    ].join("\n"),
  }),
);
process.exit(0);
