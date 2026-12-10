// S-07 削除の確認（仕様書 5.3）
// 会社・担当者は対象名、取次メモ・取次先は「削除」の入力を求め、一致したときだけ削除する。

import { MESSAGES } from "../../domain/forms.ts";
import { Alert, BackLink, PageTitle } from "../components/ui.tsx";

export type DeleteConfirmProps = {
  kindLabel: "会社" | "担当者" | "取次メモ" | "取次先";
  /** 画面に出す対象の名前 */
  targetName: string;
  /** 入力を求める文字列（対象名、または「削除」） */
  expected: string;
  /** 影響の説明（「所属する担当者 2 名も削除されます」など） */
  notes: string[];
  action: string;
  version: number;
  cancelHref: string;
  inputValue?: string;
  mismatch?: boolean;
  conflict?: boolean;
};

export function DeleteConfirmPage(p: DeleteConfirmProps) {
  const askName = p.expected !== "削除";
  return (
    <>
      <BackLink href={p.cancelHref} label="戻る" />
      <PageTitle title={`${p.kindLabel}を削除`} />
      <form method="post" action={p.action} class="max-w-2xl rounded-md border-2 border-error bg-base-100 px-6 py-6">
        {p.conflict && <Alert kind="error">{MESSAGES.conflict}</Alert>}
        <input type="hidden" name="version" value={String(p.version)} />
        <p class="text-lg">
          <span class="font-bold">{p.targetName}</span> を削除します。
        </p>
        {p.notes.length > 0 && (
          <ul class="mt-3 space-y-1">
            {p.notes.map((note) => (
              <li class="font-bold text-error">{note}</li>
            ))}
          </ul>
        )}
        <p class="mt-3 text-sm text-secondary">
          削除したデータは画面からは戻せません（復旧には管理者による DB の操作が必要です）。
        </p>

        <label for="confirm_text" class="mt-6 mb-1 block font-bold">
          {askName
            ? `確認のため、${p.kindLabel}名「${p.expected}」を入力してください`
            : "確認のため「削除」と入力してください"}
        </label>
        <input
          id="confirm_text"
          name="confirm_text"
          type="text"
          value={p.inputValue ?? ""}
          autocomplete="off"
          autofocus
          class={`input w-full ${p.mismatch ? "input-error" : ""}`}
          aria-describedby={p.mismatch ? "confirm_text-error" : undefined}
          aria-invalid={p.mismatch ? "true" : undefined}
        />
        {p.mismatch && (
          <p id="confirm_text-error" class="mt-1 text-sm font-bold text-error">
            入力が一致しません。{askName ? `${p.kindLabel}名` : "「削除」"}をそのまま入力してください
          </p>
        )}

        <div class="mt-6 flex gap-2">
          <button type="submit" class="btn btn-error">
            {p.kindLabel}を削除
          </button>
          <a href={p.cancelHref} class="btn btn-ghost">
            キャンセル
          </a>
        </div>
      </form>
    </>
  );
}
