# 引き継ぎメモ: 開発ループの整備（2026-12-09）

WSL 側の Claude Code セッションから、devcontainer 内のセッションへの引き継ぎ。
残りの作業が終わったらこのファイルは削除してよい。

## 目的

最小構成のハーネスを整え、`ready-for-agent` の Issue を Claude が1件ずつ実装して PR を作るループ（`docs/agents/loop.md`）を回せるようにする。

## 決めたこと

- ループは **devcontainer の中で** 回す。`gh` と Claude Code は `Dockerfile` でイメージに入れる
- ログイン情報はボリュームに残す（`gh_config` → `/home/node/.config/gh`、`claude_config` → `/home/node/.claude`）
- Claude Code の自動更新は止める（`DISABLE_AUTOUPDATER=1`）。更新したいときはイメージを作り直す
- 最初の Issue は「D1 版データ源の書き込み」だけの小さな範囲にする。画面はモックのままにし、`src/index.tsx` の切り替えは別の Issue にする
- 受け入れ条件には、仕様書で「決定」の AC と DB設計のルールだけを入れる。「案」の AC は範囲外にする

## 作ったもの（コミット済み）

| ファイル | 内容 |
| --- | --- |
| `.claude/settings.json` | 許可リストと拒否リスト（デプロイ・削除・本番 D1・force push・`main` への push・`gh pr merge`・`.env`/`.dev.vars` の読み取りを禁止）、Stop hook の登録 |
| `.claude/hooks/check-on-stop.mjs` | 終了前に `npm run check` を実行し、失敗したら終了を止める。前回から変更がなければ実行しない。3回続けて失敗したら人に任せる。状態は `.claude/.check-state.json`（gitignore 済み） |
| `Dockerfile` / `compose.yaml` | `gh`・Claude Code の追加と、ログイン情報を残すボリューム |
| `docs/agents/loop.md` | ループの手順、作業を止めて人に聞く条件、禁止事項、Issue の書き方、初回の準備 |
| `docs/agents/issue-drafts/01-d1-company-write.md` | Issue 下書き: 会社の登録・編集・削除を D1 に保存する |
| `docs/agents/issue-drafts/02-d1-contact-write.md` | Issue 下書き: 担当者の登録・編集・削除を D1 に保存する（01 が終わってから着手） |
| `CLAUDE.md` | 「開発ループ」の節を追加 |

## 確かめたこと

- `npm run check` が通る（テスト107件すべて成功、約10秒）
- Stop hook を手で動かし、通るとき・実行を省くとき・失敗して止めるときの3通りで期待どおり動いた
- 新しいイメージの中で `gh` と `claude` が起動する

## 残りの作業（この順で）

1. **`gh auth status` でログインを確かめる。** 未ログインなら人に `gh auth login` を頼む
2. **ハーネスの変更を `main` に入れる。** 今は `feature/loop-try` ブランチにある（未 push のコミットあり）。ループは `main` からブランチを切るので、`main` にないと hook も手順書も使えない。PR を作るか、どう入れるかを人に確認する
3. **ラベルを作る。** コマンドは `docs/agents/loop.md` の「初回の準備」にある。GitHub に書き込む操作なので、実行の前に人に確認する
4. **Issue を登録する。** `docs/agents/issue-drafts/` の2件を見直してから登録する。登録用のコマンドは各ファイルの先頭のコメントにある。02 の `Blocked by: #<01 の Issue 番号>` は、01 の実際の番号に置き換える。これも実行の前に人に確認する。登録したら下書きのフォルダは削除してよい
5. **試運転する。** Issue 01 を `docs/agents/loop.md` の手順で1周回す。Stop hook が Claude Code から実際に呼ばれて動くかは、まだ確かめていない
6. 試運転で分かったこと（手順の抜け、許可リストの不足、hook の誤動作）を `loop.md`・`settings.json` に反映する

## 気をつけること

- 許可リストにないコマンドで、毎回許可の確認が出るものがあれば、`settings.json` に足すかどうかを人に提案する
- 仕様書・DB設計・議事録が食い違っていたら、作業を止めて人に聞く（CLAUDE.md）
