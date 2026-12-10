// S-04 担当者の登録/編集（仕様書 5.2.2）と、所属会社を変えるときの確認

import type { ContactField, FieldErrors } from "../../domain/forms.ts";
import type { CompanyOption } from "../../domain/types.ts";
import { Alert, BackLink, describedBy, Field, FormAlert, PageTitle, TextArea, TextField } from "../components/ui.tsx";

export type ContactFormProps = {
  mode: "new" | "edit";
  contactId: number | null;
  values: Partial<Record<ContactField, string | null>>;
  errors: FieldErrors<ContactField>;
  companies: CompanyOption[];
  /** 登録できない重複（同じ会社に同じ氏名・電話番号） */
  blocked: string | null;
  /** 確認すれば保存できる重複の警告 */
  warnings: string[];
  conflict?: boolean;
  notFound?: boolean;
  version: number | null;
  requestToken: string | null;
  fromMemo: number | null;
};

export function ContactFormPage(p: ContactFormProps) {
  const isNew = p.mode === "new";
  const action = isNew ? "/contacts" : `/contacts/${p.contactId}`;
  const back = isNew ? (p.values.company_id ? `/companies/${p.values.company_id}` : "/") : `/contacts/${p.contactId}`;
  return (
    <>
      <BackLink href={back} label="戻る" />
      <PageTitle title={isNew ? "担当者を登録" : "担当者を編集"} />
      <form method="post" action={action} class="max-w-2xl rounded-md border border-base-300 bg-base-100 px-6 py-6">
        <FormAlert conflict={p.conflict} notFound={p.notFound} errorCount={Object.keys(p.errors).length} />
        {p.blocked && <Alert kind="error">{p.blocked}</Alert>}
        {isNew && p.requestToken && <input type="hidden" name="request_token" value={p.requestToken} />}
        {!isNew && p.version !== null && <input type="hidden" name="version" value={String(p.version)} />}
        {p.fromMemo !== null && <input type="hidden" name="from_memo" value={String(p.fromMemo)} />}
        {p.fromMemo !== null && (
          <p class="mb-4 rounded-md bg-base-200 px-4 py-2 text-sm">
            取次メモの相手情報を引き継いでいます。登録すると、その取次メモをこの担当者に紐付けます。
            所属会社が未登録なら、先に
            <a href={`/companies/new?from_memo=${p.fromMemo}`} class="text-primary underline">
              会社を登録
            </a>
            してください。
          </p>
        )}

        <Field id="company_id" label="所属会社" required error={p.errors.company_id}>
          <select
            id="company_id"
            name="company_id"
            class={`select w-full ${p.errors.company_id ? "select-error" : ""}`}
            {...describedBy("company_id", false, p.errors.company_id)}
          >
            <option value="">選択してください</option>
            {p.companies.map((c) => (
              <option value={String(c.id)} selected={p.values.company_id === String(c.id)}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <TextField id="name" label="担当者名" value={p.values.name} error={p.errors.name} maxlength={50} autofocus />
        <TextField
          id="name_kana"
          label="よみがな"
          required
          hint="ひらがな・カタカナで入力します（カタカナはひらがなにして保存します）"
          value={p.values.name_kana}
          error={p.errors.name_kana}
          maxlength={50}
        />
        <TextField
          id="phone"
          label="電話番号"
          required
          hint="半角数字のみ・ハイフンなし・15桁以内（例: 09000000001）"
          value={p.values.phone}
          error={p.errors.phone}
          inputmode="numeric"
          maxlength={15}
          phone
        />
        <TextArea id="memo" label="メモ" value={p.values.memo} error={p.errors.memo} />

        {!p.blocked && p.warnings.length > 0 && (
          <Alert kind="warning">
            <ul class="list-inside list-disc font-normal">
              {p.warnings.map((w) => (
                <li>{w}</li>
              ))}
            </ul>
            <label class="mt-3 flex items-center gap-2">
              <input type="checkbox" name="confirm_duplicate" value="1" class="checkbox" />
              確認したうえで登録する
            </label>
          </Alert>
        )}

        <div class="flex gap-2">
          <button type="submit" class="btn btn-primary">
            {isNew ? "担当者を登録" : "変更を保存"}
          </button>
          <a href={back} class="btn btn-ghost">
            キャンセル
          </a>
        </div>
      </form>
    </>
  );
}

/** 所属会社を変えるときの確認（仕様書 5.2.2、AC-CT-13） */
export function ContactCompanyChangePage({
  contactId,
  contactName,
  before,
  after,
  hidden,
}: {
  contactId: number;
  contactName: string;
  before: string;
  after: string;
  /** 編集フォームの値をそのまま送り直す */
  hidden: Record<string, string>;
}) {
  return (
    <>
      <PageTitle title="所属会社の変更を確認" />
      <form
        method="post"
        action={`/contacts/${contactId}`}
        class="max-w-2xl rounded-md border-2 border-primary bg-base-100 px-6 py-6"
      >
        {Object.entries(hidden).map(([name, value]) => (
          <input type="hidden" name={name} value={value} />
        ))}
        <input type="hidden" name="confirm_company_change" value="1" />
        <p class="mb-3">
          <span class="font-bold">{contactName}</span> の所属会社を変更します。
        </p>
        <p class="mb-4 text-lg">
          <span>{before}</span>
          <span class="mx-3" aria-hidden="true">
            →
          </span>
          <span class="sr-only">から</span>
          <span class="font-bold">{after}</span>
        </p>
        <p class="mb-4 text-sm text-secondary">
          担当者の取次設定はそのまま引き継ぎます。「優先」の判断には変更後の会社の設定を使います。
        </p>
        <div class="flex gap-2">
          <button type="submit" class="btn btn-primary">
            変更を確定
          </button>
          <a href={`/contacts/${contactId}/edit`} class="btn btn-ghost">
            キャンセル
          </a>
        </div>
      </form>
    </>
  );
}
