// S-04 会社の登録/編集（仕様書 5.2.1）

import type { CompanyField, FieldErrors } from "../../domain/forms.ts";
import { Alert, BackLink, FormAlert, PageTitle, TextArea, TextField } from "../components/ui.tsx";

export type CompanyFormProps = {
  mode: "new" | "edit";
  companyId: number | null;
  values: Partial<Record<CompanyField, string | null>>;
  errors: FieldErrors<CompanyField>;
  /** 重複の警告。確認すれば保存できる */
  warnings: string[];
  conflict?: boolean;
  notFound?: boolean;
  version: number | null;
  requestToken: string | null;
  /** 取次メモから登録に来たとき、そのメモの ID（登録後に紐付ける） */
  fromMemo: number | null;
};

export function CompanyFormPage(p: CompanyFormProps) {
  const isNew = p.mode === "new";
  const action = isNew ? "/companies" : `/companies/${p.companyId}`;
  const errorCount = Object.keys(p.errors).length;
  return (
    <>
      <BackLink href={isNew ? "/" : `/companies/${p.companyId}`} label={isNew ? "検索へ戻る" : "会社詳細へ戻る"} />
      <PageTitle title={isNew ? "会社を登録" : "会社を編集"} />
      <form method="post" action={action} class="max-w-2xl rounded-md border border-base-300 bg-base-100 px-6 py-6">
        <FormAlert conflict={p.conflict} notFound={p.notFound} errorCount={errorCount} />
        {isNew && p.requestToken && <input type="hidden" name="request_token" value={p.requestToken} />}
        {!isNew && p.version !== null && <input type="hidden" name="version" value={String(p.version)} />}
        {p.fromMemo !== null && <input type="hidden" name="from_memo" value={String(p.fromMemo)} />}
        {p.fromMemo !== null && (
          <p class="mb-4 rounded-md bg-base-200 px-4 py-2 text-sm">
            取次メモの相手情報を引き継いでいます。登録すると、その取次メモをこの会社に紐付けます。
          </p>
        )}

        <TextField id="name" label="会社名" value={p.values.name} error={p.errors.name} maxlength={100} autofocus />
        <TextField
          id="name_kana"
          label="よみがな"
          required
          hint="ひらがな・カタカナで入力します（カタカナはひらがなにして保存します）"
          value={p.values.name_kana}
          error={p.errors.name_kana}
          maxlength={100}
        />
        <TextField
          id="phone"
          label="電話番号"
          hint="半角数字のみ・ハイフンなし・15桁以内（例: 0300000001）"
          value={p.values.phone}
          error={p.errors.phone}
          inputmode="numeric"
          maxlength={15}
          phone
        />
        <TextArea id="memo" label="メモ" value={p.values.memo} error={p.errors.memo} />

        {p.warnings.length > 0 && (
          <Alert kind="warning">
            <ul class="list-inside list-disc font-normal">
              {p.warnings.map((w) => (
                <li>{w}</li>
              ))}
            </ul>
            <label class="mt-3 flex items-center gap-2">
              <input type="checkbox" name="confirm_duplicate" value="1" class="checkbox" />
              別の会社として登録する
            </label>
          </Alert>
        )}

        <div class="flex gap-2">
          <button type="submit" class="btn btn-primary">
            {isNew ? "会社を登録" : "変更を保存"}
          </button>
          <a href={isNew ? "/" : `/companies/${p.companyId}`} class="btn btn-ghost">
            キャンセル
          </a>
        </div>
      </form>
    </>
  );
}
