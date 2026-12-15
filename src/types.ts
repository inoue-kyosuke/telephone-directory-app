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
    // 業務データの取り出し口（仮データ版か D1 版。src/app.tsx の createApp に渡す）
    data: DataSource;
    // 仮データ版を使っているときの、画面モックの状態。D1 版なら null（仮データ版を消すときに消す）
    mock: { scenario: MockScenario | null } | null;
  };
};
