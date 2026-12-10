// Hono アプリ全体で使う型定義

import type { MockScenario } from "./data/mock.ts";
import type { DataSource } from "./data/source.ts";

export type AppEnv = {
  // wrangler.jsonc から渡される値（型は `wrangler types` が生成する Env）
  // DEV_USER_EMAIL はローカル専用で .dev.vars にのみ書くため、ここで追加する
  Bindings: Env & { DEV_USER_EMAIL?: string };
  Variables: {
    // Access で認証されたユーザーのメールアドレス
    userEmail: string;
    // 業務データの取り出し口（src/app.tsx の useD1Data / useMockData が用意する）
    data: DataSource;
    // 仮データ版（画面モック）を使っているときだけ、その状態。D1 版なら null
    mock: { scenario: MockScenario | null } | null;
  };
};
