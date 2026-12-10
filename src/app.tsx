// Hono アプリの組み立て。業務データの取り出し口（DataSource）だけを外から選べるようにする
// - 本番・ローカル（src/index.tsx）: D1 版（useD1Data）
// - 画面のテスト: 仮データ版（useMockData）。仮データの内容に依存するテストを今までどおり動かすため

import { Hono, type MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { createD1DataSource, NOT_IMPLEMENTED } from "./data/d1.ts";
import { createMockDataSource, parseMockScenario } from "./data/mock.ts";
import { accessAuth } from "./middleware/access.ts";
import { companies } from "./routes/companies.tsx";
import { contacts } from "./routes/contacts.tsx";
import { items } from "./routes/items.tsx";
import { memos } from "./routes/memos.tsx";
import { renderPage } from "./routes/render.tsx";
import { search } from "./routes/search.tsx";
import { targets } from "./routes/targets.tsx";
import type { AppEnv } from "./types.ts";
import { NotImplementedPage } from "./views/pages/NotImplementedPage.tsx";

/** c.var.data（と c.var.mock）を用意するミドルウェア */
export type DataMiddleware = MiddlewareHandler<AppEnv>;

/** D1 版。D1 版が未実装の画面（取次メモ・取次先・取次設定の変更）はエラーになる */
export const useD1Data: DataMiddleware = async (c, next) => {
  c.set("data", createD1DataSource(c.env.DB));
  c.set("mock", null);
  await next();
};

/** 仮データ版（画面モック）。?_mock=empty|conflict|notfound で状態を切り替え、?_mock=off で戻す */
export const useMockData: DataMiddleware = async (c, next) => {
  // フォームの送信にも効くよう Cookie に残す
  const requested = c.req.query("_mock");
  if (requested !== undefined) {
    setCookie(c, "_mock", requested === "off" ? "" : requested, { path: "/", httpOnly: true, sameSite: "Lax" });
  }
  const scenario = parseMockScenario(requested ?? getCookie(c, "_mock"));
  c.set("mock", { scenario });
  c.set("data", createMockDataSource(scenario));
  await next();
};

export function createApp(useData: DataMiddleware) {
  const app = new Hono<AppEnv>();

  app.use(logger());
  app.use(secureHeaders());
  // すべてのルートで Access の JWT を検証する
  app.use(accessAuth());
  // フォーム POST を同一オリジンからのものに限定する
  app.use(csrf());
  // 業務データの取り出し口
  app.use(useData);

  app.route("/", search);
  app.route("/", companies);
  app.route("/", contacts);
  app.route("/", memos);
  app.route("/", targets);
  app.route("/", items);

  // D1 版が未実装の画面は、エラーの代わりに「準備中」を出す
  app.onError((err, c) => {
    // ミドルウェア（csrf など）が返す HTTP エラーは、Hono の既定どおりそのまま返す
    if (err instanceof HTTPException) return err.getResponse();
    if (err.message === NOT_IMPLEMENTED) return renderPage(c, "準備中", null, <NotImplementedPage />, 501);
    console.error(err);
    return c.text("Internal Server Error", 500);
  });

  return app;
}
