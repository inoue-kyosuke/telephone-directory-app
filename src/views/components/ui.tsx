// 画面で共通に使う小さな部品

import type { Child } from "hono/jsx";
import { formatJst } from "../../domain/format.ts";
import { MESSAGES } from "../../domain/forms.ts";
import type { Audit } from "../../domain/types.ts";

/** 画面の見出しと、右側の操作 */
export function PageTitle({ title, sub, actions }: { title: string; sub?: Child; actions?: Child }) {
  return (
    <div class="mb-6 flex flex-wrap items-end gap-x-4 gap-y-2">
      <div>
        <h1 class="text-2xl font-bold">{title}</h1>
        {sub && <div class="mt-1 text-secondary">{sub}</div>}
      </div>
      {actions && <div class="ml-auto flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** 白い面の区切り。見出しは任意 */
export function Panel({ title, actions, children }: { title?: string; actions?: Child; children: Child }) {
  return (
    <section class="mb-6 rounded-md border border-base-300 bg-base-100">
      {(title || actions) && (
        <header class="flex flex-wrap items-center gap-2 border-b border-base-300 px-4 py-3">
          {title && <h2 class="text-lg font-bold">{title}</h2>}
          {actions && <div class="ml-auto flex gap-2">{actions}</div>}
        </header>
      )}
      <div class="px-4 py-4">{children}</div>
    </section>
  );
}

/** 項目の見出し・入力欄・エラーをまとめる。エラーは項目のすぐ下に出す（仕様書 5.0） */
export function Field({
  id,
  label,
  required = false,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: Child;
}) {
  return (
    <div class="mb-4">
      <label for={id} class="mb-1 flex items-baseline gap-2 font-bold">
        {label}
        {required ? (
          <span class="text-sm font-normal text-error">必須</span>
        ) : (
          <span class="text-sm font-normal text-secondary">任意</span>
        )}
      </label>
      {hint && (
        <p id={`${id}-hint`} class="mb-1 text-sm text-secondary">
          {hint}
        </p>
      )}
      {children}
      {error && (
        <p id={`${id}-error`} class="mt-1 text-sm font-bold text-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** 入力欄に付ける aria 属性（ヒント・エラーとのつながり） */
export function describedBy(id: string, hint: boolean, error: string | undefined) {
  const ids = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
  return { "aria-describedby": ids || undefined, "aria-invalid": error ? ("true" as const) : undefined };
}

/** 1行の文字入力 */
export function TextField(props: {
  id: string;
  name?: string;
  label: string;
  value: string | null | undefined;
  required?: boolean;
  hint?: string;
  error?: string;
  inputmode?: "numeric" | "text";
  maxlength?: number;
  autofocus?: boolean;
  phone?: boolean;
}) {
  const { id, name = id, label, value, required, hint, error, inputmode, maxlength, autofocus, phone } = props;
  return (
    <Field id={id} label={label} required={required} hint={hint} error={error}>
      <input
        id={id}
        name={name}
        type="text"
        value={value ?? ""}
        inputmode={inputmode}
        maxlength={maxlength}
        autofocus={autofocus}
        autocomplete="off"
        class={`input w-full ${phone ? "phone" : ""} ${error ? "input-error" : ""}`}
        {...describedBy(id, Boolean(hint), error)}
      />
    </Field>
  );
}

/** 複数行の文字入力 */
export function TextArea(props: {
  id: string;
  label: string;
  value: string | null | undefined;
  required?: boolean;
  hint?: string;
  error?: string;
  rows?: number;
}) {
  const { id, label, value, required, hint, error, rows = 3 } = props;
  return (
    <Field id={id} label={label} required={required} hint={hint} error={error}>
      <textarea
        id={id}
        name={id}
        rows={rows}
        class={`textarea w-full ${error ? "textarea-error" : ""}`}
        {...describedBy(id, Boolean(hint), error)}
      >
        {value ?? ""}
      </textarea>
    </Field>
  );
}

/** 保存できなかった理由（競合・対象なし・入力エラーの件数）を、フォームの上にまとめて出す */
export function FormAlert({
  conflict,
  notFound,
  errorCount,
}: {
  conflict?: boolean;
  notFound?: boolean;
  errorCount?: number;
}) {
  if (conflict) return <Alert kind="error">{MESSAGES.conflict}</Alert>;
  if (notFound) return <Alert kind="error">{MESSAGES.notFound}</Alert>;
  if (errorCount && errorCount > 0) {
    return <Alert kind="error">入力内容を確認してください（{errorCount}か所）。保存はされていません。</Alert>;
  }
  return null;
}

export function Alert({ kind, children }: { kind: "error" | "warning"; children: Child }) {
  const style =
    kind === "error" ? "border-error bg-block-soft text-error" : "border-slip-edge bg-slip text-base-content";
  return (
    <div role="alert" class={`mb-4 rounded-md border-l-4 px-4 py-3 font-bold ${style}`}>
      {children}
    </div>
  );
}

/** 作成者・作成日時・更新者・更新日時（仕様書 5.7、AC-AUD-01） */
export function AuditInfo({
  row,
  compact = false,
}: {
  row: Pick<Audit, "created_by" | "created_at" | "updated_by" | "updated_at">;
  /** 狭い欄に置くとき: 1列に並べる */
  compact?: boolean;
}) {
  return (
    <dl
      class={`grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 break-all text-sm text-secondary ${compact ? "" : "sm:grid-cols-[auto_1fr_auto_1fr]"}`}
    >
      <dt>作成</dt>
      <dd>
        {formatJst(row.created_at)} {row.created_by}
      </dd>
      <dt>更新</dt>
      <dd>
        {formatJst(row.updated_at)} {row.updated_by}
      </dd>
    </dl>
  );
}

/** 項目名と値の並び（詳細画面） */
export function InfoList({ items }: { items: { label: string; value: Child; phone?: boolean }[] }) {
  return (
    <dl class="grid grid-cols-[7rem_1fr] gap-x-4 gap-y-2">
      {items.map((item) => (
        <>
          <dt class="text-secondary">{item.label}</dt>
          <dd class={`whitespace-pre-wrap break-words ${item.phone ? "phone" : ""}`}>
            {item.value ?? <span class="text-secondary">（未入力）</span>}
          </dd>
        </>
      ))}
    </dl>
  );
}

/** 戻るリンク */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <p class="mb-2 text-sm">
      <a href={href} class="text-primary hover:underline">
        ‹ {label}
      </a>
    </p>
  );
}
