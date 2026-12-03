// S-01 検索（トップ）: GET /?q=…&page=…

import { Hono } from "hono";
import { parseSearchTerm } from "../domain/search.ts";
import type { AppEnv } from "../types.ts";
import { SearchPage } from "../views/pages/SearchPage.tsx";
import { renderPage } from "./render.tsx";

export const search = new Hono<AppEnv>();

search.get("/", async (c) => {
  const q = c.req.query("q");
  // まだ検索していない（初めて開いた）
  if (q === undefined) {
    return renderPage(c, "検索", "search", <SearchPage q={null} message={null} result={null} />);
  }

  const parsed = parseSearchTerm(q);
  if (!parsed.ok) {
    return renderPage(c, "検索", "search", <SearchPage q={q} message={parsed.message} result={null} />);
  }

  const page = Number.parseInt(c.req.query("page") ?? "1", 10) || 1;
  const result = await c.var.data.searchParties(parsed.term, page);
  return renderPage(c, `「${q}」の検索結果`, "search", <SearchPage q={q} message={null} result={result} />);
});
