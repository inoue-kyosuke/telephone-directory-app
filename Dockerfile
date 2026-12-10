# workerd (wrangler dev / vitest) は glibc が必要なため、Alpine ではなく Debian 系を使う
FROM node:24-bookworm-slim

# gh: Claude Code が Issue を読み、PR を作るために使う（docs/agents/loop.md）
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git \
  && mkdir -p -m 755 /etc/apt/keyrings \
  && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
  && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends gh \
  && rm -rf /var/lib/apt/lists/*

# Claude Code: コンテナの中で開発ループを回す（docs/agents/loop.md）
# 更新はイメージの作り直しで行う（node ユーザーはグローバルの npm に書けないため自動更新は止める）
RUN npm install -g @anthropic-ai/claude-code \
  && npm cache clean --force

ENV WRANGLER_SEND_METRICS=false \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    DISABLE_AUTOUPDATER=1 \
    CLAUDE_CONFIG_DIR=/home/node/.claude

# 名前付きボリュームをマウントする場所を node ユーザー所有で作っておく
# （ボリュームの初回作成時に所有者が引き継がれる）
RUN mkdir -p /app/node_modules /app/.wrangler /home/node/.config/.wrangler /home/node/.config/gh /home/node/.claude \
  && chown -R node:node /app /home/node/.config /home/node/.claude

USER node
WORKDIR /app

EXPOSE 8787
