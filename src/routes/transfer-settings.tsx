// 取次設定の変更（S-02・S-03 の中。仕様書 5.4.2）
// 会社と担当者で同じ流れなので、ここでまとめて登録する。応答はすべて htmx 用の部分 HTML。
//   GET  /{companies|contacts}/:id/transfer-settings          表示
//   GET  /{companies|contacts}/:id/transfer-settings/edit     変更（今の値）
//   POST /{companies|contacts}/:id/transfer-settings/edit     変更（確認から戻ったときの選択）
//   POST /{companies|contacts}/:id/transfer-settings/confirm  確認
//   POST /{companies|contacts}/:id/transfer-settings          確定（保存）

import type { Context, Hono } from "hono";
import { displayName } from "../domain/format.ts";
import { MESSAGES, parseSettingChanges } from "../domain/forms.ts";
import type { SettingState, SettingUpdate, TransferRow } from "../domain/types.ts";
import type { AppEnv } from "../types.ts";
import {
  type PlannedChange,
  type SettingOwner,
  TransferSettingsConfirm,
  TransferSettingsEdit,
  TransferSettingsView,
} from "../views/components/TransferSettings.tsx";
import { Alert } from "../views/components/ui.tsx";
import { idParam, readForm } from "./render.tsx";

type Loaded = { owner: SettingOwner; rows: TransferRow[]; updates: SettingUpdate[] };

async function load(c: Context<AppEnv>, kind: "company" | "contact"): Promise<Loaded | null> {
  const id = idParam(c);
  if (id === null) return null;
  if (kind === "company") {
    const d = await c.var.data.getCompanyDetail(id);
    return d && { owner: { kind, id, name: displayName(d.company) }, rows: d.transfer, updates: d.settingUpdates };
  }
  const d = await c.var.data.getContactDetail(id);
  return (
    d && {
      owner: { kind, id, name: `${displayName(d.contact)}（${displayName(d.company)}）` },
      rows: d.transfer,
      updates: d.settingUpdates,
    }
  );
}

// htmx は 2xx 以外の応答を差し替えないので、エラーも 200 で部分 HTML を返す
const notFound = (c: Context<AppEnv>) =>
  c.html(
    <section id="transfer-settings">
      <Alert kind="error">{MESSAGES.notFound}</Alert>
    </section>,
  );

export function registerTransferSettingRoutes(app: Hono<AppEnv>, kind: "company" | "contact") {
  const base = `/${kind === "company" ? "companies" : "contacts"}/:id{[0-9]+}/transfer-settings`;

  app.get(base, async (c) => {
    const l = await load(c, kind);
    if (!l) return notFound(c);
    return c.html(<TransferSettingsView owner={l.owner} rows={l.rows} updates={l.updates} />);
  });

  app.get(`${base}/edit`, async (c) => {
    const l = await load(c, kind);
    if (!l) return notFound(c);
    return c.html(<TransferSettingsEdit owner={l.owner} rows={l.rows} />);
  });

  app.post(`${base}/edit`, async (c) => {
    const l = await load(c, kind);
    if (!l) return notFound(c);
    const raw = await readForm(c);
    const selected = new Map<number, SettingState>();
    for (const change of parseSettingChanges(
      raw,
      l.rows.map((r) => r.target_id),
    ) ?? []) {
      selected.set(change.target_id, change.after);
    }
    return c.html(<TransferSettingsEdit owner={l.owner} rows={l.rows} selected={selected} />);
  });

  app.post(`${base}/confirm`, async (c) => {
    const l = await load(c, kind);
    if (!l) return notFound(c);
    const changes = parseSettingChanges(
      await readForm(c),
      l.rows.map((r) => r.target_id),
    );
    if (changes === null) {
      return c.html(
        <TransferSettingsEdit owner={l.owner} rows={l.rows} error="選び直してください（不正な値が送られました）" />,
      );
    }
    if (changes.length === 0) {
      return c.html(<TransferSettingsEdit owner={l.owner} rows={l.rows} error="変更する取次先がありません" />);
    }
    const planned: PlannedChange[] = [];
    for (const change of changes) {
      const row = l.rows.find((r) => r.target_id === change.target_id);
      const impact = kind === "company" ? await c.var.data.countPreferenceImpact(l.owner.id, change.target_id) : null;
      planned.push({ ...change, display_name: row?.display_name ?? "", impact });
    }
    return c.html(<TransferSettingsConfirm owner={l.owner} rows={l.rows} changes={planned} />);
  });

  app.post(base, async (c) => {
    const l = await load(c, kind);
    if (!l) return notFound(c);
    const changes = parseSettingChanges(
      await readForm(c),
      l.rows.map((r) => r.target_id),
    );
    if (changes === null || changes.length === 0) {
      return c.html(<TransferSettingsEdit owner={l.owner} rows={l.rows} error="変更する取次先がありません" />);
    }
    const result = await c.var.data.changeTransferSettings({ kind, id: l.owner.id }, changes, c.var.userEmail);
    // 保存の後は、最新の値を読み直して表示する
    const latest = (await load(c, kind)) ?? l;
    const message = result.ok
      ? { kind: "done" as const, text: "取次設定を変更しました" }
      : { kind: "error" as const, text: result.reason === "conflict" ? MESSAGES.conflict : MESSAGES.notFound };
    return c.html(
      <TransferSettingsView owner={latest.owner} rows={latest.rows} updates={latest.updates} message={message} />,
    );
  });
}
