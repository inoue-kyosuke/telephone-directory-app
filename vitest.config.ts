import { readFileSync } from "node:fs";
import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  // テスト開始時にローカル D1 へ適用するマイグレーション
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
  // 共通ダミーデータ（npm run seed:build が作る）。テストから test/seed.ts の seedCommonData で入れる
  const seedSql = readFileSync(path.join(import.meta.dirname, "seed", "seed.sql"), "utf8");

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          // .dev.vars の内容に左右されないよう、テスト用の値をここで固定する
          bindings: {
            ENVIRONMENT: "test",
            ACCESS_TEAM_DOMAIN: "",
            ACCESS_AUD: "",
            TEST_MIGRATIONS: migrations,
            TEST_SEED_SQL: seedSql,
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/apply-migrations.ts"],
    },
  };
});
