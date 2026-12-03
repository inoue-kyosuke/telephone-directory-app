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
    // 業務データの取り出し口（今は仮データ。本実装で D1 版に差し替える）
    data: DataSource;
    // 画面モックの状態（本実装で消す）
    mockScenario: MockScenario | null;
  };
};
