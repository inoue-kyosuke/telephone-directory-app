// S-02・S-03 の取次設定（仕様書 5.4.2）
// 表示 → 「設定を変更する」で変更 → 確認（対象名・取次先・変更前→変更後）→ 確定、の流れ。
// 各段階は htmx で <section id="transfer-settings"> を丸ごと入れ替える。
// 表示の段階には状態を変えるコントロールを置かない（AC-RULE-04）。

import type { Child } from "hono/jsx";
import { formatJst } from "../../domain/format.ts";
import { effectiveStatus, SETTING_LABELS } from "../../domain/transfer.ts";
import type { SettingState, SettingUpdate, TransferRow } from "../../domain/types.ts";
import { SettingMark } from "./TransferKeys.tsx";
import { Alert } from "./ui.tsx";

export type SettingOwner = { kind: "company" | "contact"; id: number; name: string };

export type PlannedChange = {
  target_id: number;
  display_name: string;
  before: SettingState;
  after: SettingState;
  /** 会社の設定を変えたとき「優先」の対象が変わる担当者の人数（担当者の設定では null） */
  impact: number | null;
};

const basePath = (owner: SettingOwner) =>
  `/${owner.kind === "company" ? "companies" : "contacts"}/${owner.id}/transfer-settings`;

const ownState = (owner: SettingOwner, row: TransferRow) =>
  owner.kind === "company" ? row.company_status : row.contact_status;

const STATES: SettingState[] = ["connect", "block", "unset"];

const CHECKED_STYLE: Record<SettingState, string> = {
  connect: "checked:border-connect checked:bg-connect checked:text-white",
  block: "checked:border-block checked:bg-block checked:text-white",
  unset: "checked:border-unset checked:bg-unset checked:text-white",
};

function Frame({ owner, children, actions }: { owner: SettingOwner; children: Child; actions?: Child }) {
  return (
    <section id="transfer-settings" class="mb-6 rounded-md border border-base-300 bg-base-100" aria-live="polite">
      <header class="flex flex-wrap items-center gap-2 border-b border-base-300 px-4 py-3">
        <h2 class="text-lg font-bold">{owner.kind === "company" ? "会社の取次設定" : "担当者の取次設定"}</h2>
        {actions && <div class="ml-auto flex gap-2">{actions}</div>}
      </header>
      <div class="px-4 py-4">{children}</div>
    </section>
  );
}

/** 表示（変更できない状態） */
export function TransferSettingsView({
  owner,
  rows,
  updates,
  message,
}: {
  owner: SettingOwner;
  rows: TransferRow[];
  updates: SettingUpdate[];
  message?: { kind: "done" | "error"; text: string };
}) {
  const updateOf = (id: number) => updates.find((u) => u.target_id === id);
  return (
    <Frame
      owner={owner}
      actions={
        <button
          type="button"
          class="btn btn-sm btn-outline"
          hx-get={`${basePath(owner)}/edit`}
          hx-target="#transfer-settings"
          hx-swap="outerHTML"
        >
          設定を変更する
        </button>
      }
    >
      {message?.kind === "error" && <Alert kind="error">{message.text}</Alert>}
      {message?.kind === "done" && (
        <p role="status" class="mb-4 rounded-md border border-success bg-connect-soft px-4 py-2 font-bold text-success">
          {message.text}
        </p>
      )}
      <div class="overflow-x-auto">
        <table class="table">
          <thead>
            <tr>
              <th>取次先</th>
              {owner.kind === "contact" && <th>判断</th>}
              {owner.kind === "contact" && <th>担当者の設定</th>}
              <th>{owner.kind === "contact" ? "会社の設定（参照）" : "会社の設定"}</th>
              <th>最終更新</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const update = updateOf(row.target_id);
              return (
                <tr>
                  <th class="font-bold">{row.display_name}</th>
                  {owner.kind === "contact" && (
                    <td>
                      <span class="text-lg">
                        <SettingMark state={effectiveStatus(row)} />
                      </span>
                    </td>
                  )}
                  {owner.kind === "contact" && (
                    <td>
                      <SettingMark state={row.contact_status} /> {row.preferred_side === "contact" && <PreferredTag />}
                    </td>
                  )}
                  <td>
                    <SettingMark state={row.company_status} />{" "}
                    {owner.kind === "contact" && row.preferred_side === "company" && <PreferredTag />}
                  </td>
                  <td class="text-sm text-secondary">
                    {update ? `${formatJst(update.updated_at)} ${update.updated_by}` : "－"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {owner.kind === "contact" && (
        <p class="mt-2 text-sm text-secondary">担当者の設定が「未設定」の取次先は、会社の設定で判断します。</p>
      )}
    </Frame>
  );
}

/** 変更（取次先ごとに つなぐ / つながない / 未設定 を選ぶ） */
export function TransferSettingsEdit({
  owner,
  rows,
  selected,
  error,
}: {
  owner: SettingOwner;
  rows: TransferRow[];
  /** 確認から戻ったときの選択。無ければ今の値 */
  selected?: Map<number, SettingState>;
  error?: string;
}) {
  return (
    <Frame owner={owner}>
      <form hx-post={`${basePath(owner)}/confirm`} hx-target="#transfer-settings" hx-swap="outerHTML">
        {error && <Alert kind="error">{error}</Alert>}
        <p class="mb-3 text-sm text-secondary">
          変える取次先だけ選び直してください。次の画面で確認してから保存します。
        </p>
        <ul class="divide-y divide-base-300">
          {rows.map((row) => {
            const current = ownState(owner, row);
            const value = selected?.get(row.target_id) ?? current;
            return (
              <li class="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                <span class="w-16 font-bold">{row.display_name}</span>
                <input type="hidden" name={`before_${row.target_id}`} value={current} />
                <fieldset class="join" aria-label={`${row.display_name}の設定`}>
                  {STATES.map((state) => (
                    <input
                      type="radio"
                      name={`after_${row.target_id}`}
                      value={state}
                      checked={value === state}
                      aria-label={SETTING_LABELS[state]}
                      class={`btn btn-sm join-item ${CHECKED_STYLE[state]}`}
                    />
                  ))}
                </fieldset>
                {owner.kind === "contact" && (
                  <span class="text-sm text-secondary">
                    会社の設定: <SettingMark state={row.company_status} />
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <div class="mt-4 flex gap-2">
          <button type="submit" class="btn btn-primary">
            変更内容を確認
          </button>
          <button
            type="button"
            class="btn btn-ghost"
            hx-get={basePath(owner)}
            hx-target="#transfer-settings"
            hx-swap="outerHTML"
          >
            キャンセル
          </button>
        </div>
      </form>
    </Frame>
  );
}

/** 確認（確定したときだけ保存する） */
export function TransferSettingsConfirm({
  owner,
  rows,
  changes,
}: {
  owner: SettingOwner;
  rows: TransferRow[];
  changes: PlannedChange[];
}) {
  const afterOf = (row: TransferRow) =>
    changes.find((c) => c.target_id === row.target_id)?.after ?? ownState(owner, row);
  return (
    <Frame owner={owner}>
      <form hx-post={basePath(owner)} hx-target="#transfer-settings" hx-swap="outerHTML">
        <div class="rounded-md border-2 border-primary px-4 py-3">
          <h3 class="font-bold">次のとおり変更します。よろしいですか？</h3>
          <p class="mt-1">
            対象: <span class="font-bold">{owner.name}</span>
            {owner.kind === "company" ? "（会社）" : "（担当者）"}
          </p>
          <ul class="mt-3 space-y-2">
            {changes.map((c) => (
              <li>
                <span class="mr-3 font-bold">{c.display_name}</span>
                <SettingMark state={c.before} />
                <span class="mx-2" aria-hidden="true">
                  →
                </span>
                <span class="sr-only">から</span>
                <span class="text-lg">
                  <SettingMark state={c.after} />
                </span>
                {c.impact !== null && (
                  <p class="text-sm text-secondary">この変更で「優先」の対象が変わる担当者: {c.impact}人</p>
                )}
              </li>
            ))}
          </ul>
        </div>
        {rows.map((row) => (
          <>
            <input type="hidden" name={`before_${row.target_id}`} value={ownState(owner, row)} />
            <input type="hidden" name={`after_${row.target_id}`} value={afterOf(row)} />
          </>
        ))}
        <div class="mt-4 flex gap-2">
          <button type="submit" class="btn btn-primary">
            変更を確定
          </button>
          <button
            type="button"
            class="btn btn-outline"
            hx-post={`${basePath(owner)}/edit`}
            hx-target="#transfer-settings"
            hx-swap="outerHTML"
          >
            選び直す
          </button>
          <button
            type="button"
            class="btn btn-ghost"
            hx-get={basePath(owner)}
            hx-target="#transfer-settings"
            hx-swap="outerHTML"
          >
            キャンセル
          </button>
        </div>
      </form>
    </Frame>
  );
}

function PreferredTag() {
  return (
    <span class="whitespace-nowrap rounded-sm bg-neutral px-1.5 text-xs leading-5 text-neutral-content">優先</span>
  );
}
