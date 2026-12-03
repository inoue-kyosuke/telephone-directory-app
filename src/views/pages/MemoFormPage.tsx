// S-06 取次メモの登録/編集（仕様書 5.6.1、5.6.2）
// - 相手: 電話番号などを入れると登録済みの相手の候補を出し（htmx）、選ぶと自動入力して紐付ける
// - 用件: 紙の電話メモのように3つを縦に並べる
// - 宛先: 取次先が数名なので、プルダウンにせず1回で選べるボタンにする

import { formatJst, formatPhone } from "../../domain/format.ts";
import { type FieldErrors, type MemoField, PURPOSE_LABELS, PURPOSES } from "../../domain/forms.ts";
import type { Addressee, CallerCandidate, LinkedParty, MemoDetail } from "../../domain/types.ts";
import { AuditInfo, BackLink, describedBy, FormAlert, PageTitle, TextArea } from "../components/ui.tsx";

export type MemoValues = Partial<Record<Exclude<MemoField, "caller">, string | null>>;

export type MemoFormProps = {
  mode: "new" | "edit";
  values: MemoValues;
  linked: LinkedParty | null;
  candidates: CallerCandidate[];
  addressees: Addressee[];
  errors: FieldErrors<MemoField>;
  conflict?: boolean;
  notFound?: boolean;
  version: number | null;
  requestToken: string | null;
  /** 編集のとき: 保存済みの取次メモ（対処の状態・作成者などの表示に使う） */
  detail: MemoDetail | null;
  /** 受電日時の上限（今の日時。JST の入力欄の値） */
  maxReceivedAt: string;
};

export function MemoFormPage(p: MemoFormProps) {
  const isNew = p.mode === "new";
  const memoId = p.detail?.memo.id;
  const action = isNew ? "/memos" : `/memos/${memoId}`;
  return (
    <>
      <BackLink href="/memos" label="取次メモ一覧へ戻る" />
      <PageTitle title={isNew ? "取次メモを作成" : "取次メモを編集"} />
      <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <form method="post" action={action} class="rounded-md border border-base-300 bg-base-100 px-6 py-6">
          <FormAlert conflict={p.conflict} notFound={p.notFound} errorCount={Object.keys(p.errors).length} />
          {isNew && p.requestToken && <input type="hidden" name="request_token" value={p.requestToken} />}
          {!isNew && p.version !== null && <input type="hidden" name="version" value={String(p.version)} />}

          <CallerFields values={p.values} linked={p.linked} candidates={p.candidates} errors={p.errors} />

          <div class="mb-6 grid gap-6 md:grid-cols-2">
            <div>
              <label for="received_at" class="mb-1 flex items-baseline gap-2 font-bold">
                受電日時 <span class="text-sm font-normal text-error">必須</span>
              </label>
              <input
                id="received_at"
                name="received_at"
                type="datetime-local"
                step="60"
                max={p.maxReceivedAt}
                value={p.values.received_at ?? ""}
                class={`input phone w-full ${p.errors.received_at ? "input-error" : ""}`}
                {...describedBy("received_at", false, p.errors.received_at)}
              />
              {p.errors.received_at && (
                <p id="received_at-error" class="mt-1 text-sm font-bold text-error">
                  {p.errors.received_at}
                </p>
              )}
            </div>
            <AddresseePicker
              addressees={p.addressees}
              value={p.values.addressee_id ?? null}
              error={p.errors.addressee_id}
            />
          </div>

          <fieldset class="mb-6" {...describedBy("purpose", false, p.errors.purpose)}>
            <legend class="mb-2 flex items-baseline gap-2 font-bold">
              用件 <span class="text-sm font-normal text-error">必須</span>
            </legend>
            <div class="divide-y divide-dashed divide-base-300 rounded-md border border-base-300">
              {PURPOSES.map((purpose) => (
                <label class="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-base-200 has-checked:bg-slip">
                  <input
                    type="radio"
                    name="purpose"
                    value={purpose}
                    checked={p.values.purpose === purpose}
                    class="radio radio-sm"
                  />
                  <span class="text-lg">{PURPOSE_LABELS[purpose]}</span>
                </label>
              ))}
            </div>
            {p.errors.purpose && (
              <p id="purpose-error" class="mt-1 text-sm font-bold text-error">
                {p.errors.purpose}
              </p>
            )}
          </fieldset>

          <TextArea
            id="message"
            label="伝言"
            hint="用件が「伝言希望」のときは必須です"
            value={p.values.message}
            error={p.errors.message}
            rows={4}
          />
          <TextArea id="memo" label="メモ" hint="受電者の補足など" value={p.values.memo} error={p.errors.memo} />

          <div class="flex gap-2">
            <button type="submit" class="btn btn-primary">
              {isNew ? "取次メモを登録" : "変更を保存"}
            </button>
            <a href="/memos" class="btn btn-ghost">
              キャンセル
            </a>
          </div>
        </form>

        {p.detail && <MemoSide detail={p.detail} />}
      </div>
    </>
  );
}

/** 相手（会社名・氏名・電話番号）と紐付け。候補を選んだときは、この部分だけを htmx で差し替える */
export function CallerFields({
  values,
  linked,
  candidates,
  errors = {},
}: {
  values: MemoValues;
  linked: LinkedParty | null;
  candidates: CallerCandidate[];
  errors?: FieldErrors<MemoField>;
}) {
  return (
    <fieldset id="caller-fields" class="mb-6 rounded-md border border-base-300 px-4 pb-2 pt-1">
      <legend class="px-1 font-bold">
        相手 <span class="text-sm font-normal text-secondary">会社名・氏名・電話番号のいずれかは必須</span>
      </legend>
      {errors.caller && (
        <p role="alert" class="mb-2 text-sm font-bold text-error">
          {errors.caller}
        </p>
      )}
      {linked ? (
        <div class="mb-3 flex flex-wrap items-center gap-2 rounded-md bg-base-200 px-3 py-2 text-sm">
          <span>
            {linked.kind === "contact" ? "担当者" : "会社"}に紐付け:{" "}
            <a
              href={`/${linked.kind === "contact" ? "contacts" : "companies"}/${linked.id}`}
              class="font-bold text-primary hover:underline"
            >
              {linked.label}
            </a>
            {linked.deleted && <span class="text-secondary">（削除済み）</span>}
          </span>
          <input
            type="hidden"
            name={linked.kind === "contact" ? "linked_contact_id" : "linked_company_id"}
            value={String(linked.id)}
          />
          <button
            type="button"
            class="btn btn-xs btn-ghost ml-auto"
            hx-get="/memos/caller-fields?unlink=1"
            hx-include="#caller-fields"
            hx-target="#caller-fields"
            hx-swap="outerHTML"
          >
            紐付けを外す
          </button>
        </div>
      ) : null}
      <div class="grid gap-x-4 md:grid-cols-3">
        <CallerInput id="caller_phone" label="電話番号" value={values.caller_phone} error={errors.caller_phone} phone />
        <CallerInput
          id="caller_company_name"
          label="会社名"
          value={values.caller_company_name}
          error={errors.caller_company_name}
        />
        <CallerInput id="caller_name" label="氏名" value={values.caller_name} error={errors.caller_name} />
      </div>
      {!linked && (
        <div
          id="caller-candidates"
          hx-get="/memos/candidates"
          hx-trigger="input delay:400ms from:#caller-fields"
          hx-include="#caller-fields"
          hx-target="this"
          hx-swap="innerHTML"
          aria-live="polite"
        >
          <CallerCandidates candidates={candidates} />
        </div>
      )}
    </fieldset>
  );
}

function CallerInput(p: {
  id: string;
  label: string;
  value: string | null | undefined;
  error?: string;
  phone?: boolean;
}) {
  return (
    <div class="mb-3">
      <label for={p.id} class="mb-1 block text-sm font-bold">
        {p.label}
      </label>
      <input
        id={p.id}
        name={p.id}
        type="text"
        value={p.value ?? ""}
        inputmode={p.phone ? "numeric" : undefined}
        autocomplete="off"
        class={`input w-full ${p.phone ? "phone" : ""} ${p.error ? "input-error" : ""}`}
        {...describedBy(p.id, false, p.error)}
      />
      {p.error && (
        <p id={`${p.id}-error`} class="mt-1 text-sm font-bold text-error">
          {p.error}
        </p>
      )}
    </div>
  );
}

/** 登録済みの相手の候補。自動では選ばない（仕様書 6.4） */
export function CallerCandidates({ candidates }: { candidates: CallerCandidate[] }) {
  if (candidates.length === 0) return null;
  return (
    <div class="mb-3">
      <p class="mb-1 text-sm text-secondary">
        登録済みの相手の候補です。選ぶと自動入力して紐付けます。選ばなければ未登録の相手として保存します。
      </p>
      <ul class="divide-y divide-base-300 rounded-md border border-base-300">
        {candidates.map((c) => (
          <li class="flex flex-wrap items-center gap-x-3 px-3 py-2">
            <span class="font-bold">{c.name_label ?? c.company_label}</span>
            {c.name_label && <span class="text-sm">{c.company_label}</span>}
            {c.phone && <span class="phone text-sm">{formatPhone(c.phone)}</span>}
            <span class="text-xs text-secondary">{c.reason}</span>
            <button
              type="button"
              class="btn btn-xs btn-primary ml-auto"
              hx-get={`/memos/caller-fields?link=${c.kind}:${c.id}`}
              hx-target="#caller-fields"
              hx-swap="outerHTML"
            >
              この{c.kind === "contact" ? "担当者" : "会社"}を選ぶ
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddresseePicker({
  addressees,
  value,
  error,
}: {
  addressees: Addressee[];
  value: string | null;
  error?: string;
}) {
  return (
    <fieldset {...describedBy("addressee_id", false, error)}>
      <legend class="mb-1 flex items-baseline gap-2 font-bold">
        宛先 <span class="text-sm font-normal text-error">必須</span>
      </legend>
      <div class="flex flex-wrap gap-2">
        {addressees.map((a) => (
          <label class="btn has-checked:border-primary has-checked:bg-primary has-checked:text-primary-content">
            <input
              type="radio"
              name="addressee_id"
              value={String(a.id)}
              checked={value === String(a.id)}
              class="sr-only"
            />
            {a.display_name}
            {a.deleted && "（削除済み）"}
          </label>
        ))}
      </div>
      {error && (
        <p id="addressee_id-error" class="mt-1 text-sm font-bold text-error">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** 編集のときの横の欄: 対処の状態、受電者、未登録の相手の登録 */
function MemoSide({ detail }: { detail: MemoDetail }) {
  const { memo, linked } = detail;
  const handled = memo.handled_at !== null;
  return (
    <aside class="space-y-4">
      <section
        class={`rounded-md border-l-4 px-4 py-3 ${handled ? "border-base-300 bg-base-100" : "border-slip-edge bg-slip"}`}
      >
        <h2 class="font-bold">{handled ? "対処済み" : "未対処"}</h2>
        {handled && memo.handled_at && (
          <dl class="mt-1 text-sm">
            <dt class="text-secondary">対処日時</dt>
            <dd>{formatJst(memo.handled_at)}</dd>
            <dt class="mt-1 text-secondary">対処者</dt>
            <dd class="break-all">{memo.handled_by}</dd>
          </dl>
        )}
        <form method="post" action={`/memos/${memo.id}/handled`} class="mt-3">
          <input type="hidden" name="version" value={String(memo.version)} />
          <input type="hidden" name="handled" value={handled ? "0" : "1"} />
          <button type="submit" class={`btn btn-sm w-full ${handled ? "btn-outline" : "btn-neutral"}`}>
            {handled ? "未対処に戻す" : "対処済みにする"}
          </button>
        </form>
      </section>

      {!linked && (
        <section class="rounded-md border border-base-300 bg-base-100 px-4 py-3 text-sm">
          <h2 class="mb-1 font-bold">未登録の相手です</h2>
          <p class="mb-2 text-secondary">
            登録すると、次から検索で取次可否を確認できます。入力した相手情報を引き継ぎます。
          </p>
          <div class="flex flex-wrap gap-2">
            <a href={`/contacts/new?from_memo=${memo.id}`} class="btn btn-sm btn-outline">
              担当者として登録
            </a>
            <a href={`/companies/new?from_memo=${memo.id}`} class="btn btn-sm btn-outline">
              会社として登録
            </a>
          </div>
        </section>
      )}

      <section class="rounded-md border border-base-300 bg-base-100 px-4 py-3">
        <p class="mb-2 text-sm">受電者: {memo.created_by}</p>
        <AuditInfo row={memo} compact />
      </section>

      <p class="text-right">
        <a href={`/memos/${memo.id}/delete`} class="btn btn-sm btn-ghost text-error">
          この取次メモを削除
        </a>
      </p>
    </aside>
  );
}
