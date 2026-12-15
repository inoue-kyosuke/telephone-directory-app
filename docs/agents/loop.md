# 開発ループ（Issue → 実装 → 検証 → PR）

Claude Code が Issue を1件ずつ片付けるときの手順。親 Issue の作り方は `issue-writing.md`。

## 全体の流れと人の役割

```
1. Claude が議事録を読み、仕様書・DB設計を直す PR を作る     → 人が確認して main にマージ           （issue-writing.md）
2. Claude がロードマップ Issue を作る（needs-triage）        → 人が確認する                         （issue-writing.md）
3. Claude がロードマップの親 Issue を全部作る（needs-triage）→ 人が確認して ready-for-agent を付ける  （issue-writing.md）
                                                               任せてよければ auto-merge も付ける
4. 人が「親 Issue #N を進めて」と頼む（または `npm run loop:roadmap -- <ロードマップの番号>` で、着手できる親 Issue を順に自動で進める）
5. Claude が子 Issue を作り、子 Issue ごとに ブランチ → PR → CI が通ったら親ブランチへマージ を繰り返す
6. Claude が親ブランチ → step1 の PR を作る                  → 人が確認してマージ（auto-merge なら CI が通ったら Claude がマージ）
7. 4〜6 をロードマップの親 Issue の数だけ、順番に繰り返す
8. Claude が step1 → main の PR を作る                       → 人が確認して main にマージ
```

人が判断するのは次の4つ。子 Issue・子ブランチ・子 PR は Claude に任せる。

- 仕様書を直す PR と、ロードマップ Issue を確認する
- 親 Issue に `ready-for-agent` を付ける（任せてよければ `auto-merge` も付ける）
- `auto-merge` の無い親ブランチの PR をマージする
- `main` あての PR をマージする

Claude は `ready-for-agent`・`auto-merge` を付けられず、`main` あての PR と `auto-merge` の無い親ブランチの PR をマージできない（`.claude/hooks/guard-gh.mjs` で止めている）。

ロードマップを作らず、親 Issue を1つだけ進めることもできる。そのときは親 Issue の `Base:` を `main` にし、手順6の PR は `main` あてになる（必ず人がマージ）。

## ブランチと Issue の対応

```
main
 └─ step1                        ← まとめ用ブランチ（ロードマップ Issue に対応。人が最初に作る）
     ├─ epic/<短い英語名>          ← 親ブランチ（親 Issue に対応）
     │   ├─ feature/issue-<番号>-…  ← 子 Issue のブランチ → 親ブランチあてに PR → CI が通ったら Claude がマージ
     │   └─ …
     │   親ブランチ → step1 の PR → 人がマージ（auto-merge なら Claude）
     └─ …
 step1 → main の PR → 人がマージ
```

| | ロードマップ Issue | 親 Issue | 子 Issue |
| --- | --- | --- | --- |
| ブランチ | `step1` | `epic/<短い英語名>`（`Base:` から切る） | `feature/issue-<番号>-<短い英語名>`（親ブランチから切る） |
| PR の向き先 | `main` | `Base:`（`step1` か `main`） | 親ブランチ |
| 作る人 | Claude（`needs-triage`、人が確認する） | Claude（`needs-triage`、人が確認する） | Claude（親が承認されてから） |
| PR をマージする人 | 人 | 人。`Base:` が `main` 以外で `auto-merge` があれば Claude（CI が通ってから） | Claude（CI が通ってから） |
| ラベル | 付けない | 人が `ready-for-agent`（子 Issue も含めた着手の許可）、任せるなら `auto-merge` | 付けない |
| 本文に書くこと | `Branch: step1`、親 Issue の予定（順番・範囲・依存）、仕様書の節の割り当て、未決事項 | `Roadmap: #<番号>`、`Base:`、`Branch:`、範囲、AC の対応表、子 Issue への分け方の予定、子 Issue のチェックリスト、未決事項 | 先頭に `Parent: #<親の番号>`（必要なら `Blocked by: #M` も） |

テンプレートは `.github/ISSUE_TEMPLATE/roadmap.md`・`epic.md`・`agent-task.md`。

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
   - `Closes` は1つの Issue ごとに1行ずつ書く（`Closes #1, #2` と書くと #2 は閉じない）
8. **マージする（ベースが親ブランチのときだけ）**: `gh pr checks <PR番号> --watch` で CI を待つ。通ったら `gh pr merge <PR番号> --squash --delete-branch`。CI が落ちたら直して push し、もう一度待つ。ベースが `main` のときはマージせず、人に任せる
9. **報告する**: PR の URL と、やらなかったこと・迷ったことを短く伝える

## 親 Issue を進めるとき

「親 Issue #N を進めて」と頼まれたら、次のように進める。

1. **親 Issue を確かめる**: `ready-for-agent` が付いていなければ始めない（人がまだ承認していない）。範囲、AC の対応表、子 Issue への分け方の予定、未決事項を読み、参照している仕様書・DB設計の節も読む
2. **親ブランチを用意する**: `Branch:` の親ブランチが GitHub に無ければ、`Base:` から作る: `git fetch origin` → `git switch -c epic/<短い英語名> origin/<Base>` → `git push -u origin epic/<短い英語名>`。`Base:` のブランチ（`step1` など）が無ければ止まって人に聞く
3. **子 Issue を作る**（まだ無いときだけ）: 「子 Issue への分け方の予定」どおりに、テンプレート `.github/ISSUE_TEMPLATE/agent-task.md` で作る
   - `gh issue create --title "…" --body-file <ファイル>`。ラベルは付けない。本文の先頭に `Parent: #<親>`、依存があれば `Blocked by: #<番号>`
   - **受け入れ条件は、親の AC の対応表で「扱う」とした AC から選ぶ。** 親に無い要件を足さない。対応表で扱う AC は、どれかの子 Issue に必ず入れる
   - 作ったら、親 Issue の「子 Issue」のチェックリストと AC の対応表に番号を書き込む（`gh issue edit <親> --body-file …`）
4. **子 Issue を1件ずつ片付ける**: チェックリストの上から順に、`Blocked by` が済んだものを1件選び、「1周の流れ」を回す。マージしたら、チェックリストのその行にチェックを入れる
5. **途中で止まるとき**: 「止まって人に聞くとき」に当たったら、そこで全体を止める（ほかの子 Issue に飛ばない）
6. **親ブランチの PR を作る**: 子 Issue が全部マージ済みになったら、親ブランチ → `Base:` の PR を作る
   - `Base:` と競合していたら、`Base:` を親ブランチに取り込んで（`git merge origin/<Base>`）直し、`npm run check` を通して push する
   - 本文に書くこと: `Refs #<親>`（`Base:` が `main` なら、親と子それぞれに `Closes #<番号>` を1行ずつ）、**AC の対応表**（AC ごとに、扱った子 PR と確かめたテスト）、子 PR の一覧、親 Issue の未決事項のうち残っているもの、人に判断してほしい点
   - 人が見るのはこの PR だけなので、親 Issue の内容どおりにできたかをこの本文で確かめられるようにする
7. **マージする（`auto-merge` のときだけ）**: 親 Issue に `auto-merge` が付いていて、`Base:` が `main` でなければ、`gh pr checks <PR番号> --watch` で CI を待ち、通ったら `gh pr merge <PR番号> --merge` でマージする（子 PR ごとのコミットを残すため squash しない）。それ以外は人に任せる
8. **ロードマップを更新する**: `Roadmap:` があれば、ロードマップ Issue の親 Issue の一覧のその行に、PR の番号と状態（人の確認待ち / マージ済み）を書き込む

## ロードマップをまとめて進める（scripts/run-roadmap.ts）

人が devcontainer のターミナルで起動する。Claude のセッションの中からは起動しない（`.claude/settings.json` で止めている）。

```sh
npm run loop:roadmap -- <ロードマップ Issue の番号> --dry-run   # 親 Issue ごとの状態を表示するだけ
npm run loop:roadmap -- <ロードマップ Issue の番号>             # 着手できる親 Issue を1件ずつ進める
```

- ロードマップの「親 Issue の予定」の表の順に、親 Issue の状態（完了・人のマージ待ち・人の回答待ち・未承認・待ち・着手できる）を判定する（`scripts/roadmap.ts`）
- 「着手できる」親 Issue を1件選び、新しいセッション（`claude -p --permission-mode acceptEdits`）で「親 Issue を進めるとき」を回す。親 Issue ごとに会話がまっさらになる
- 終わったら判定し直して、次の親 Issue に進む。着手できる親 Issue が無くなったら、状態を表示して終わる。人がマージしたり Issue に答えたりしたら、もう一度起動すれば続きから進む
- 次のときは止まる: 作業ツリーに未コミットの変更がある、セッションが失敗した、進めたはずの親 Issue がまだ「着手できる」のまま
- セッションの出力は `.claude/loop-logs/` にも残る

同じ `/app` で、ほかの Claude Code のセッションを同時に動かさない（Stop hook がほかのセッションの作業までチェックしてしまうため）。

## 人が見ていない実行のとき

`scripts/run-roadmap.ts` から起動されたとき（`claude -p`）は、その場で人に質問できない。次を守る。

- **止まるときは Issue に書く**: 「止まって人に聞くとき」に当たったら、親 Issue（子 Issue で止まったときは子 Issue にも）にコメントし、親 Issue のラベルを `ready-for-agent` から `needs-info` に変えて終える。スクリプトはこのラベルを見て、その親 Issue を「人の回答待ち」として飛ばす
- **許可されていないコマンドは失敗する**: 確認の画面は出ない。読むだけなら Read・Grep・Glob ツールを使い、`cat`・`ls`・`grep` などのシェルのコマンドに頼らない。どうしても許可されていないコマンドが要るときは、止まって、何のコマンドが要るかを親 Issue にコメントする
- **作業用のファイルは `.claude/tmp/` に置く**: Issue・PR の本文の下書きなど（git の対象外）
- **作業ツリーをきれいにして終える**: 未コミットの変更を残さない。残っているとスクリプトが止まる
- **最後に1行で結果を書く**: 「親ブランチの PR #M を作った（人のマージ待ち / マージ済み）」「#N で止まった（理由）」など

## まとめ用ブランチ（step1）を main に入れるとき

ロードマップの親 Issue が全部 `step1` にマージ済みになり、人に頼まれたら、`step1` → `main` の PR を作る。

- `main` と競合していたら、止まって人に聞く（`step1` への push は許可していない）
- 本文に書くこと: ロードマップ・親・子の Issue それぞれに `Closes #<番号>` を1行ずつ、親ブランチの PR の一覧と、そのうち `auto-merge` で Claude がマージしたもの（人がまだ見ていないので、重点的に確認してもらう）、ロードマップの未決事項のうち残っているもの
- **マージは人がする**

## `Blocked by` の読み方

`Blocked by: #M` の #M が次のどちらかなら「済んだ」とみなして着手してよい。どちらでもなければ選ばない。

- #M が完了として閉じている（`not planned` で閉じたものは済んだとみなさない。`gh issue view <M> --json state,stateReason` で確かめる）
- #M の PR が、#M のベースブランチ（子 Issue なら親ブランチ、親 Issue なら `Base:` のブランチ）にマージ済み（`gh pr list --base <ベースブランチ> --state merged --search "Refs #M"` などで確かめる）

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
- `ready-for-agent`・`auto-merge` を付けること（付けるのは人）
- CI が通る前に親ブランチへマージすること
- テストを消す・`skip` する・期待値を実装に合わせて書き換えて check を通すこと
- 1つの PR に複数の Issue を混ぜること
- 承認済みの親 Issue の本文を書き換えること（チェックリストと番号・PR の書き込みは除く）。前の親 Issue の実装で、後ろの親 Issue を直した方がよいと分かったら、親ブランチの PR の本文と後ろの親 Issue へのコメントで人に知らせる
- Claude のセッションの中から `npm run loop:roadmap` や `claude` を起動すること
- 頼まれていない Issue を作ること（Claude が作る Issue は、`issue-writing.md` のロードマップ Issue・親 Issue と、承認された親 Issue の子 Issue だけ）
- 親 Issue の AC の対応表に無い要件を、子 Issue に足すこと

## `ready-for-agent` を付ける条件（人が確かめること）

**親 Issue**（テンプレート `.github/ISSUE_TEMPLATE/epic.md`）:

- **`Base:`**（`step1` か `main`）と **`Branch:`** がある。ロードマップから作ったものは `Roadmap:` がある
- **目的**と**範囲・範囲外**がある
- **AC の対応表**に、対象の節の AC が全部並び、扱うか扱わないか（理由）が書いてある。扱う AC は「決定」だけで、各行に根拠（AC の ID か節番号）がある
- **子 Issue への分け方の予定**が、実装する順に並び、子 Issue 1つが1つの PR で終わる大きさ（目安: 変更ファイル10個以内）で、10件以内
- **未決事項**に、案・保留が書いてある

**`auto-merge` も付けるか**: 付けると、親ブランチ → `step1` の PR を人が見ずに Claude がマージし、人の目に触れるのは最後の `step1` → `main` の PR になる。仕様がはっきりしていて、ほかへの影響が小さい親 Issue に限って付ける。迷ったら付けない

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
# 親ブランチの PR を Claude に任せるときに、人が親 Issue に付けるラベル
gh label create auto-merge      --color 5319e7 --description "Claude may merge the epic PR into the integration branch after CI"
```

まとめ用ブランチは、ロードマップを始める前に人が作る（例: `git push origin origin/main:refs/heads/step1`）。
