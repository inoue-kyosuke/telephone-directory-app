import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { createMockDataSource, parseMockScenario } from "./data/mock.ts";
import { accessAuth } from "./middleware/access.ts";
import { companies } from "./routes/companies.tsx";
import { contacts } from "./routes/contacts.tsx";
import { items } from "./routes/items.tsx";
import { memos } from "./routes/memos.tsx";
import { search } from "./routes/search.tsx";
import { targets } from "./routes/targets.tsx";
import type { AppEnv } from "./types.ts";

const app = new Hono<AppEnv>();

app.use(logger());
app.use(secureHeaders());
// すべてのルートで Access の JWT を検証する
app.use(accessAuth());
// フォーム POST を同一オリジンからのものに限定する
app.use(csrf());
// 業務データの取り出し口。画面モックの間は仮データを使う
// 本実装では D1 版に差し替え、この中のモックの状態の処理は消す: c.set("data", createD1DataSource(c.env.DB))
app.use(async (c, next) => {
  // モックの状態: ?_mock=empty|conflict|notfound で切り替え、?_mock=off で戻す。フォームの送信にも効くよう Cookie に残す
  const requested = c.req.query("_mock");
  if (requested !== undefined) {
    setCookie(c, "_mock", requested === "off" ? "" : requested, { path: "/", httpOnly: true, sameSite: "Lax" });
  }
  const scenario = parseMockScenario(requested ?? getCookie(c, "_mock"));
  c.set("mockScenario", scenario);
  c.set("data", createMockDataSource(scenario));
  await next();
});

app.route("/", search);
app.route("/", companies);
app.route("/", contacts);
app.route("/", memos);
app.route("/", targets);
app.route("/", items);

export default app;
