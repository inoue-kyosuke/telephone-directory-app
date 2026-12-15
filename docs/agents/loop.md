# 開発ループ（Issue → 実装 → 検証 → PR）

Claude Code が `ready-for-agent` の Issue を1件ずつ片付けるときの手順。人が確認するのは PR だけにする。

## 1周の流れ

1. **Issue を選ぶ**: `gh issue list --label ready-for-agent --state open`。番号を指定されたらそれを使う。本文に `Blocked by: #M` がある Issue は、#M が済むまで選ばない（「済む」の判断は下の「`Blocked by` の読み方」）
2. **読む**: `gh issue view <番号> --json number,title,body,labels,comments`。Issue が参照する仕様書・DB設計の節と `GLOSSARY.md` も読む。本文に `Parent: #N` があれば親 Issue も読み、`Branch:` の行から**ベースブランチ**を決める。`Parent:` が無ければベースブランチは `main`
3. **ブランチを切る**: `git fetch origin` → `git switch -c feature/issue-<番号>-<短い英語名> origin/<ベースブランチ>`
4. **実装する**: `/tdd` の進め方で、受け入れ条件（AC）を1つずつテストにしてから実装する
5. **検証する**: `npm run check`。Stop hook（`.claude/hooks/check-on-stop.mjs`）も終了前に自動で実行し、失敗したら終了を止める
6. **自己レビュー**: `/code-review` で差分を見直し、指摘を直してもう一度 `npm run check`
7. **PR を作る**: `git push -u origin <ブランチ>` → `gh pr create --base <ベースブランチ>`。本文に満たした AC の一覧と、人に判断してほしい点を書く。Issue の書き方は、ベースが `main` なら `Closes #<番号>`、親ブランチなら `Part of #<親の番号>` と `Refs #<番号>`（親ブランチへのマージでは Issue は閉じないため。閉じるのは最後の `main` あての PR）
8. **報告する**: PR の URL と、やらなかったこと・迷ったことを短く伝えて終える

## 止まって人に聞くとき

次のどれかに当たったら、実装を進めずに Issue にコメント（`gh issue comment`）して終える。ラベルは `needs-info` に変える。

- 仕様書・DB設計・議事録の内容が食い違っている（CLAUDE.md のルール）
- AC が「案」で、決まっていない内容に実装が左右される
- Issue の範囲を超える変更（マイグレーションの追加、技術の追加、他の画面の作り直し）が必要になる
- `npm run check` が3回直しても通らない

## やってはいけないこと

- `main` への直接の push、`gh pr merge`、デプロイ・削除（`.claude/settings.json` の deny でも止めている）
- テストを消す・`skip` する・期待値を実装に合わせて書き換えて check を通すこと
- 1つの PR に複数の Issue を混ぜること

## `Blocked by` の読み方

`Blocked by: #M` の #M が次のどちらかなら「済んだ」とみなして着手してよい。どちらでもなければ選ばない。

- #M が閉じている
- #M に親 Issue があり、#M の PR が親ブランチにマージ済み（`gh pr list --base <親ブランチ> --state merged --search "Refs #M"` などで確かめる）

まだ済んでいない Issue の上に、ブランチやPRを重ねて先回りしない。

## 親 Issue と親ブランチ（まとめてから `main` に入れるとき）

いくつかの Issue をまとめて仕上げてから `main` に入れたいときは、親 Issue と親ブランチを使う。1 Issue = 1 ブランチ = 1 PR の関係は親子どちらでも変えない。

```
main
 └─ epic/<短い英語名>          ← 親ブランチ（親 Issue に対応。人が切る）
     ├─ feature/issue-<番号>-…  ← 子 Issue のブランチ（Claude が切る）→ 親ブランチあてに PR → 人がマージ
     └─ …
 子 Issue が全部そろったら、親ブランチ → main の PR（親 Issue に対応）
```

| | 親 Issue | 子 Issue |
| --- | --- | --- |
| ブランチ | `epic/<短い英語名>`（人が `main` から切って push する） | `feature/issue-<番号>-<短い英語名>`（Claude が親ブランチから切る） |
| PR の向き先 | `main` | 親ブランチ |
| `ready-for-agent` | 付けない（Claude には実装させない） | 付ける |
| 本文に書くこと | 目的、`Branch: epic/<短い英語名>`、子 Issue のチェックリスト（`- [ ] #10` など） | 先頭に `Parent: #<親の番号>`（必要なら `Blocked by: #M` も） |

- **最後の PR**: 親ブランチ → `main` の PR は、人が作るか、人に頼まれたときに Claude が作る。本文に `Closes #<親>, #<子>, …` と書き、マージで親子の Issue をまとめて閉じる
- **親ブランチを `main` に追いつかせる**: 作業が長引いたら、人がときどき `main` を親ブランチに取り込む
- 小さな単発の修正には親を作らない。`Parent:` の無い Issue は今までどおり `main` から切って `main` に PR を出す

## Issue の書き方（`ready-for-agent` にする条件）

人が `ready-for-agent` を付ける前に、次がそろっているか確かめる。例は Issue #10・#11 を参照。

- **目的**: 何のための変更か（1〜2行）
- **範囲**: 触ってよいファイル・作るもの。**範囲外**も書く
- **受け入れ条件**: 仕様書の AC の ID（`AC-CO-01` など）か、テストで確かめられる文。「決定」の AC だけを入れ、「案」は範囲外にする
- **参照**: 仕様書・DB設計の節番号
- **大きさ**: 1つの PR で終わる（目安: 変更ファイル10個以内）
- **つながり**（あれば本文の先頭に書く）: 親 Issue があれば `Parent: #N`、先に済ませる Issue があれば `Blocked by: #M`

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
