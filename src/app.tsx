// アプリ本体: データ源（仮データ版・D1 版）を外から渡して作る
// - src/index.tsx は本番・ローカルで使うデータ源を渡す
// - テストは仮データ版も D1 版も渡せる

import type { Context } from "hono";
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import type { DataSource } from "./data/source.ts";
import { type AccessOptions, accessAuth } from "./middleware/access.ts";
import { companies } from "./routes/companies.tsx";
import { contacts } from "./routes/contacts.tsx";
import { items } from "./routes/items.tsx";
import { memos } from "./routes/memos.tsx";
import { search } from "./routes/search.tsx";
import { targets } from "./routes/targets.tsx";
import type { AppEnv } from "./types.ts";

/** リクエストごとに、ルートが使うデータ源を作る */
export type MakeDataSource = (c: Context<AppEnv>) => DataSource;

export type AppOptions = {
  /** Access の JWT の検証の設定（テストで公開鍵の取得方法を差し替える） */
  access?: AccessOptions;
};

/** ログの1行から、URL のクエリ文字列（? から空白まで）を除く */
export function withoutQuery(message: string): string {
  return message.replace(/\?\S*/g, "");
}

export function createApp(makeDataSource: MakeDataSource, options: AppOptions = {}) {
  const app = new Hono<AppEnv>();

  // リクエストのログは、クエリ文字列（検索語・電話番号など）を除いて出す（仕様書 7.1、AC-NFR-03）
  app.use(logger((message, ...rest) => console.log(withoutQuery(message), ...rest)));
  app.use(secureHeaders());
  // すべてのルートで Access の JWT を検証する
  app.use(accessAuth(options.access));
  // フォーム POST を同一オリジンからのものに限定する
  app.use(csrf());
  // 業務データの取り出し口
  app.use(async (c, next) => {
    c.set("mock", null);
    c.set("data", makeDataSource(c));
    await next();
  });

  app.route("/", search);
  app.route("/", companies);
  app.route("/", contacts);
  app.route("/", memos);
  app.route("/", targets);
  app.route("/", items);

  return app;
}
