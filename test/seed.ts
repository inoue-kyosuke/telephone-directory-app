// テストごとのローカル D1 に共通ダミーデータ（seed/seed.sql）を入れる（仕様書 8.1）
// 使い方: beforeEach(() => seedCommonData())。毎回、業務データを消してから入れ直す。
// D1 はテストファイルごとに隔離されるので、ほかのファイルのテストには影響しない
// （同じファイルの中では書き込みが残るため、beforeAll ではなく beforeEach で入れ直す）
import { env } from "cloudflare:workers";

// seed.sql は scripts/build-seed.ts が1行1文で書き出す（改行は char(10) に置き換えてある）
const statements = env.TEST_SEED_SQL.split("\n")
  .map((line) => line.trim())
  .filter((line) => line !== "" && !line.startsWith("--"));

export async function seedCommonData(db: D1Database = env.DB): Promise<void> {
  // 1つのトランザクションで、既存の業務データを消してから入れ直す
  await db.batch(statements.map((sql) => db.prepare(sql)));
}
