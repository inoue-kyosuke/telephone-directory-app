# 開発ループ（Issue → 実装 → 検証 → PR）

Claude Code が Issue を1件ずつ片付けるときの手順。親 Issue の作り方は `issue-writing.md`。

## 全体の流れと人の役割

```
1. Claude が議事録を読み、仕様書・DB設計を直す PR を作る   → 人が確認して main にマージ   （issue-writing.md）
2. Claude が親 Issue を作る（needs-triage）                → 人が確認して ready-for-agent を付ける
3. 人が「親 Issue #N を進めて」と頼む
4. Claude が子 Issue を作り、子 Issue ごとに ブランチ → PR → CI が通ったら親ブランチへマージ を繰り返す（この文書）
5. Claude が親ブランチ → main の PR を作る                → 人が確認して main にマージ
```

人が判断するのは、**親 Issue に `ready-for-agent` を付けるとき**と、**`main` あての PR をマージするとき**の2か所。子 Issue・子ブランチ・子 PR は Claude に任せる。
Claude は `ready-for-agent` を付けられず、`main` あての PR をマージできない（`.claude/hooks/guard-gh.mjs` と `.claude/settings.json` で止めている）。

## 親 Issue と親ブランチ

いくつかの Issue をまとめて仕上げてから `main` に入れるときは、親 Issue と親ブランチを使う。1 Issue = 1 ブランチ = 1 PR の関係は親子どちらでも変えない。

```
main
 └─ epic/<短い英語名>          ← 親ブランチ（親 Issue に対応）
     ├─ feature/issue-<番号>-…  ← 子 Issue のブランチ → 親ブランチあてに PR → CI が通ったら Claude がマージ
     └─ …
 子 Issue が全部そろったら、親ブランチ → main の PR（親 Issue に対応）→ 人がマージ
```

| | 親 Issue | 子 Issue |
| --- | --- | --- |
| ブランチ | `epic/<短い英語名>`（`main` から切る） | `feature/issue-<番号>-<短い英語名>`（親ブランチから切る） |
| PR の向き先 | `main` | 親ブランチ |
| 作る人 | Claude（`needs-triage` で作り、人が確認する） | Claude（親が承認されてから） |
| PR をマージする人 | 人 | Claude（CI が通ってから） |
| `ready-for-agent` | 人が付ける。これが子 Issue も含めた着手の許可になる | 付けない |
| 本文に書くこと | `Branch: epic/<短い英語名>`、範囲、AC の対応表、子 Issue への分け方の予定、子 Issue のチェックリスト、未決事項 | 先頭に `Parent: #<親の番号>`（必要なら `Blocked by: #M` も） |

テンプレートは `.github/ISSUE_TEMPLATE/epic.md`（親）と `agent-task.md`（子）。

小さな単発の修正には親を作らない。`Parent:` の無い Issue は、人が `ready-for-agent` を付けたものだけを扱い、`main` から切って `main` に PR を出す。マージは人がする。

## 1周の流れ（Issue 1件）

1. **Issue を選ぶ**: 親 Issue を進めているときは、下の「親 Issue を進めるとき」の順で選ぶ。単発の Issue は `gh issue list --label ready-for-agent --state open` から選ぶ（番号を指定されたらそれを使う）。どちらも `Blocked by` が済んでいない Issue は選ばない（下の「`Blocked by` の読み方」）
2. **読む**: `gh issue view <番号> --json number,title,body,labels,comments`。Issue が参照する仕様書・DB設計の節と `GLOSSARY.md` も読む。本文に `Parent: #N` があれば親 Issue も読み、`Branch:` の行から**ベースブランチ**を決める。`Parent:` が無ければベースブランチは `main`
3. **ブランチを切る**: `git fetch origin` → `git switch -c feature/issue-<番号>-<短い英語名> origin/<ベースブランチ>`
4. **実装する**: `/tdd` の進め方で、受け入れ条件（AC）を1つずつテストにしてから実装する
5. **検証する**: `npm run check`。Stop hook（`.claude/hooks/check-on-stop.mjs`）も終了前に自動で実行し、失敗したら終了を止める
6. **自己レビュー**: `/code-review` で差分を見直し、指摘を直してもう一度 `npm run check`
7. **PR を作る**: `git push -u origin <ブランチ>` → `gh pr create --base <ベースブランチ>`。本文に満たした AC の一覧と、人に判断してほしい点を書く
   - ベースが `main` のとき: `Closes #<番号>` を書く
   - ベースが親ブランチのとき: `Part of #<親の番号>` と `Refs #<番号>` を書く（GitHub は `main` へのマージでしか Issue を閉じないため。閉じるのは最後の `main` あての PR）
8. **マージする（ベースが親ブランチのときだけ）**: `gh pr checks <PR番号> --watch` で CI を待つ。通ったら `gh pr merge <PR番号> --squash --delete-branch`。CI が落ちたら直して push し、もう一度待つ。ベースが `main` のときはマージせず、人に任せる
9. **報告する**: PR の URL と、やらなかったこと・迷ったことを短く伝える

## 親 Issue を進めるとき

「親 Issue #N を進めて」と頼まれたら、次のように進める。

1. **親 Issue を確かめる**: `ready-for-agent` が付いていなければ始めない（人がまだ承認していない）。範囲、AC の対応表、子 Issue への分け方の予定、未決事項を読み、参照している仕様書・DB設計の節も読む
2. **親ブランチを用意する**: `Branch:` の親ブランチが GitHub に無ければ作る: `git fetch origin` → `git switch -c epic/<短い英語名> origin/main` → `git push -u origin epic/<短い英語名>`
3. **子 Issue を作る**（まだ無いときだけ）: 「子 Issue への分け方の予定」どおりに、テンプレート `.github/ISSUE_TEMPLATE/agent-task.md` で作る
   - `gh issue create --title "…" --body-file <ファイル>`。ラベルは付けない。本文の先頭に `Parent: #<親>`、依存があれば `Blocked by: #<番号>`
   - **受け入れ条件は、親の AC の対応表で「扱う」とした AC から選ぶ。** 親に無い要件を足さない。対応表で扱う AC は、どれかの子 Issue に必ず入れる
   - 作ったら、親 Issue の「子 Issue」のチェックリストと AC の対応表に番号を書き込む（`gh issue edit <親> --body-file …`）
4. **子 Issue を1件ずつ片付ける**: チェックリストの上から順に、`Blocked by` が済んだものを1件選び、「1周の流れ」を回す。マージしたら、チェックリストのその行にチェックを入れる
5. **途中で止まるとき**: 「止まって人に聞くとき」に当たったら、そこで全体を止める（ほかの子 Issue に飛ばない）
6. **main あての PR を作る**: 子 Issue が全部マージ済みになったら、親ブランチ → `main` の PR を作る
   - `main` と競合していたら、`main` を親ブランチに取り込んで（`git merge origin/main`）直し、`npm run check` を通して push する
   - 本文に書くこと: `Closes #<親>, #<子>, …`、**AC の対応表**（AC ごとに、扱った子 PR と確かめたテスト）、子 PR の一覧、親 Issue の未決事項のうち残っているもの、人に判断してほしい点
   - **マージは人がする**。人が見るのはこの PR だけなので、親 Issue の内容どおりにできたかをこの本文で確かめられるようにする

## `Blocked by` の読み方

`Blocked by: #M` の #M が次のどちらかなら「済んだ」とみなして着手してよい。どちらでもなければ選ばない。

- #M が完了として閉じている（`not planned` で閉じたものは済んだとみなさない。`gh issue view <M> --json state,stateReason` で確かめる）
- #M に親 Issue があり、#M の PR が親ブランチにマージ済み（`gh pr list --base <親ブランチ> --state merged --search "Refs #M"` などで確かめる）

まだ済んでいない Issue の上に、ブランチや PR を重ねて先回りしない。

## 止まって人に聞くとき

次のどれかに当たったら、実装を進めずに Issue にコメント（`gh issue comment`）して終える。ラベルは `ready-for-agent` を外して `needs-info` に変える。子 Issue で止まったときは、親 Issue にもコメントし、親 Issue のラベルを変える（子 Issue にはラベルが無いため）。

- 仕様書・DB設計・議事録の内容が食い違っている（CLAUDE.md のルール）
- AC が「案」で、決まっていない内容に実装が左右される
- Issue の範囲を超える変更（マイグレーションの追加、技術の追加、他の画面の作り直し）が必要になる
- `npm run check` や CI が3回直しても通らない
- 子 Issue に分けてみて、親 Issue の予定と合わない（子 Issue が10件を超える、AC の対応表に無い作業が必要になる など）

## やってはいけないこと

- `main` への直接の push、`main` あての PR のマージ、デプロイ・削除（`.claude/settings.json` の deny と `guard-gh.mjs` でも止めている）
- `ready-for-agent` を付けること（付けるのは人）
- CI が通る前に親ブランチへマージすること
- テストを消す・`skip` する・期待値を実装に合わせて書き換えて check を通すこと
- 1つの PR に複数の Issue を混ぜること
- 頼まれていない Issue を作ること（Claude が作る Issue は、`issue-writing.md` の親 Issue と、承認された親 Issue の子 Issue だけ）
- 親 Issue の AC の対応表に無い要件を、子 Issue に足すこと

## `ready-for-agent` を付ける条件（人が確かめること）

**親 Issue**（テンプレート `.github/ISSUE_TEMPLATE/epic.md`）:

- **目的**と**範囲・範囲外**がある
- **AC の対応表**に、対象の節の AC が全部並び、扱うか扱わないか（理由）が書いてある。扱う AC は「決定」だけで、各行に根拠（AC の ID か節番号）がある
- **子 Issue への分け方の予定**が、実装する順に並び、子 Issue 1つが1つの PR で終わる大きさ（目安: 変更ファイル10個以内）で、10件以内
- **未決事項**に、案・保留が書いてある

**単発の Issue**（テンプレート `.github/ISSUE_TEMPLATE/agent-task.md`）:

- **目的**、**範囲・範囲外**、**受け入れ条件**（各行に根拠。「決定」の AC だけ）、**参照**がある
- 1つの PR で終わる大きさ。先に済ませる Issue があれば `Blocked by: #M` がある

## 初回の準備（人がやる）

ループは devcontainer の中で回す。`gh` と Claude Code はイメージに入っている（`Dockerfile`）。
ログイン情報はボリューム（`gh_config` / `claude_config`）に残るので、作り直しても1回でよい。

```sh
# devcontainer の中のターミナルで
gh auth login
claude          # 初回はログインを求められる
# トリアージ用ラベルを作る（docs/agents/triage-labels.md）
gh label create needs-triage    --color ededed --description "Maintainer needs to evaluate this issue"
gh label create needs-info      --color fbca04 --description "Waiting on reporter for more information"
gh label create ready-for-agent --color 0e8a16 --description "Fully specified, ready for an AFK agent"
gh label create ready-for-human --color 1d76db --description "Requires human implementation"
gh label create wontfix         --color ffffff --description "Will not be actioned"
```
