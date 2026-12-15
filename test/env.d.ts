// テスト専用のバインディング（vitest.config.ts で追加している）
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    /** seed/seed.sql の中身（共通ダミーデータ） */
    TEST_SEED_SQL: string;
    /** seed/common/*.csv（ファイル名 → 中身） */
    TEST_SEED_CSV: Record<string, string>;
  }
}
