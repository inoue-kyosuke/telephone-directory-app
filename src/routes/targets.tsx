// 取次先: S-08 一覧、S-07 削除の確認

import { type Context, Hono } from "hono";
import { confirmMatches, one } from "../domain/forms.ts";
import type { AppEnv } from "../types.ts";
import { DeleteConfirmPage } from "../views/pages/DeleteConfirmPage.tsx";
import { TargetsPage } from "../views/pages/TargetsPage.tsx";
import { idParam, readForm, redirectDone, renderNotFound, renderPage, toInt } from "./render.tsx";

export const targets = new Hono<AppEnv>();

targets.get("/targets", async (c) => {
  const list = await c.var.data.listTargets();
  return renderPage(c, "取次先", "targets", <TargetsPage targets={list} />);
});

async function deletePage(c: Context<AppEnv>, opts: { inputValue?: string; mismatch?: boolean; conflict?: boolean }) {
  const id = idParam(c);
  const summary = id === null ? null : await c.var.data.getTarget(id);
  if (!summary) return renderNotFound(c, "targets");
  const { target, unhandledCount } = summary;
  return renderPage(
    c,
    "取次先を削除",
    "targets",
    <DeleteConfirmPage
      kindLabel="取次先"
      targetName={target.display_name}
      expected="削除"
      notes={[
        ...(unhandledCount > 0 ? [`未対処の取次メモが ${unhandledCount} 件あります`] : []),
        "宛先の選択肢と取次設定の表示から消えます。この取次先が宛先の取次メモは削除されず、宛先名もそのまま表示されます。",
      ]}
      action={`/targets/${target.id}/delete`}
      version={target.version}
      cancelHref="/targets"
      {...opts}
    />,
    opts.mismatch || opts.conflict ? 422 : 200,
  );
}

targets.get("/targets/:id{[0-9]+}/delete", (c) => deletePage(c, {}));

targets.post("/targets/:id{[0-9]+}/delete", async (c) => {
  const id = idParam(c);
  if (id === null) return renderNotFound(c, "targets");
  const raw = await readForm(c);
  const input = one(raw, "confirm_text") ?? "";
  if (!confirmMatches(input, "削除")) return deletePage(c, { inputValue: input, mismatch: true });

  const result = await c.var.data.deleteTarget(id, toInt(one(raw, "version")) ?? 0, c.var.userEmail);
  if (!result.ok) {
    if (result.reason === "notfound") return renderNotFound(c, "targets");
    return deletePage(c, { inputValue: input, conflict: true });
  }
  return redirectDone(c, "/targets", "deleted");
});
