// 画面の共通の返し方
// - renderPage: 共通ヘッダー（S-00）のデータを取り、Layout で包んで返す。?done=… のお知らせも出す
// - 保存・削除の後は redirectDone で詳細・一覧へ戻し、そこでお知らせを出す（再読み込みで二重に送られないように）

import type { Context } from "hono";
import type { Child } from "hono/jsx";
import type { RawForm } from "../domain/forms.ts";
import type { AppEnv } from "../types.ts";
import { Layout, type NavKey } from "../views/Layout.tsx";
import { NotFoundPage } from "../views/pages/NotFoundPage.tsx";

const DONE_MESSAGES = {
  created: "登録しました",
  saved: "保存しました",
  deleted: "削除しました",
} as const;

export type Done = keyof typeof DONE_MESSAGES;

export async function renderPage(
  c: Context<AppEnv>,
  title: string,
  current: NavKey | null,
  body: Child,
  status: 200 | 404 | 409 | 422 = 200,
) {
  const header = await c.var.data.getHeader(c.var.userEmail);
  const done = c.req.query("done");
  const notice = done && done in DONE_MESSAGES ? DONE_MESSAGES[done as Done] : null;
  return c.html(
    <Layout title={title} header={header} current={current} notice={notice} mockScenario={c.var.mockScenario}>
      {body}
    </Layout>,
    status,
  );
}

/** 対象が見つからない（削除済み・存在しない）ときの画面 */
export function renderNotFound(c: Context<AppEnv>, current: NavKey | null = null) {
  return renderPage(c, "見つかりません", current, <NotFoundPage />, 404);
}

/** 保存・削除の後に、お知らせ付きで移動する */
export function redirectDone(c: Context<AppEnv>, path: string, done: Done) {
  const sep = path.includes("?") ? "&" : "?";
  return c.redirect(`${path}${sep}done=${done}`, 303);
}

/** htmx からのリクエストか（部分だけを返すときに使う） */
export function isHtmx(c: Context<AppEnv>): boolean {
  return c.req.header("HX-Request") === "true";
}

/** フォームの値。同じ名前が複数あれば配列で受け取る（宛先の2名指定などを弾くため） */
export async function readForm(c: Context<AppEnv>): Promise<RawForm> {
  return (await c.req.parseBody({ all: true })) as RawForm;
}

/** URL の :id を正の整数として読む。数字でなければ null */
export function idParam(c: Context<AppEnv>, name = "id"): number | null {
  const v = c.req.param(name);
  return v && /^[1-9][0-9]*$/.test(v) ? Number(v) : null;
}

/** 文字列を正の整数として読む */
export function toInt(value: string | undefined | null): number | null {
  return value && /^[1-9][0-9]*$/.test(value) ? Number(value) : null;
}

/** 二重送信抑止用のトークン（DB設計 4.7） */
export function newRequestToken(): string {
  return crypto.randomUUID();
}
