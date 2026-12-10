// S-05 取次メモ一覧: 絞り込み、対処済みの切り替え（仕様書 5.6.2）
// 未対処のメモは紙の電話メモの黄色で目立たせ、対処済みにすると白に戻る。
// 対処済みの切り替えは htmx でその行だけを差し替える（確認は挟まない）。

import { formatJst, formatPhone } from "../../domain/format.ts";
import { MESSAGES, PURPOSE_LABELS, PURPOSES } from "../../domain/forms.ts";
import type { Addressee, MemoFilter, MemoListItem, MemoListPage as MemoPage } from "../../domain/types.ts";
import { PageTitle } from "../components/ui.tsx";

export type MemoListProps = {
  filter: MemoFilter;
  addressees: Addressee[];
  /** ログインユーザーに対応する取次先（「自分」の選択肢に使う） */
  me: { id: number; display_name: string } | null;
  page: MemoPage;
};

export function MemoListPage({ filter, addressees, me, page }: MemoListProps) {
  return (
    <>
      <PageTitle
        title="取次メモ"
        actions={
          <a href="/memos/new" class="btn btn-primary">
            取次メモを作成
          </a>
        }
      />
      <search>
        <form
          method="get"
          action="/memos"
          class="mb-4 flex flex-wrap items-end gap-3 rounded-md border border-base-300 bg-base-100 px-4 py-3"
          hx-get="/memos"
          hx-target="#memo-list"
          hx-select="#memo-list"
          hx-swap="outerHTML"
          hx-push-url="true"
        >
          <label class="flex flex-col gap-1 text-sm">
            宛先
            <select name="addressee" class="select select-sm">
              <option value="all" selected={filter.addressee === "all"}>
                すべての宛先
              </option>
              {addressees.map((a) => (
                <option value={String(a.id)} selected={filter.addressee === a.id}>
                  {a.display_name}
                  {me?.id === a.id ? "（自分）" : ""}
                  {a.deleted ? "（削除済み）" : ""}
                </option>
              ))}
            </select>
          </label>
          <label class="flex flex-col gap-1 text-sm">
            対処
            <select name="handled" class="select select-sm">
              <option value="unhandled" selected={filter.handled === "unhandled"}>
                未対処のみ
              </option>
              <option value="handled" selected={filter.handled === "handled"}>
                対処済みのみ
              </option>
              <option value="all" selected={filter.handled === "all"}>
                すべて
              </option>
            </select>
          </label>
          <label class="flex flex-col gap-1 text-sm">
            用件
            <select name="purpose" class="select select-sm">
              <option value="" selected={filter.purpose === null}>
                すべての用件
              </option>
              {PURPOSES.map((p) => (
                <option value={p} selected={filter.purpose === p}>
                  {PURPOSE_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
          <label class="flex grow flex-col gap-1 text-sm">
            キーワード（相手・伝言・メモ）
            <input type="search" name="keyword" value={filter.keyword} class="input input-sm w-full" />
          </label>
          <button type="submit" class="btn btn-sm btn-primary">
            絞り込む
          </button>
        </form>
      </search>

      <div id="memo-list">
        <p class="mb-2" aria-live="polite">
          <span class="text-lg font-bold">{page.total}</span> 件
          {page.totalPages > 1 && (
            <span class="text-secondary">
              （{page.page} / {page.totalPages} ページ）
            </span>
          )}
        </p>
        {page.total === 0 ? (
          <p class="rounded-md border border-base-300 bg-base-100 px-6 py-8 text-lg">
            {filter.handled === "unhandled" ? "未対処の取次メモはありません" : "取次メモはありません"}
          </p>
        ) : (
          <ul class="space-y-2">
            {page.items.map((item) => (
              <MemoRow item={item} />
            ))}
          </ul>
        )}
        {page.totalPages > 1 && <Pager filter={filter} page={page.page} totalPages={page.totalPages} />}
      </div>
    </>
  );
}

/** 一覧の1行。対処済みの切り替えの応答でもこれを返す */
export function MemoRow({ item, message }: { item: MemoListItem; message?: "conflict" | "notfound" }) {
  const { memo, addressee } = item;
  const handled = memo.handled_at !== null;
  return (
    <li
      id={`memo-${memo.id}`}
      class={`rounded-r-md border-l-4 px-4 py-3 ${handled ? "border-base-300 bg-base-100" : "border-slip-edge bg-slip"}`}
    >
      {message && (
        <p role="alert" class="mb-2 text-sm font-bold text-error">
          {message === "conflict" ? `${MESSAGES.conflict}（最新の状態を表示しています）` : MESSAGES.notFound}
        </p>
      )}
      <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span class="phone font-bold">{formatJst(memo.received_at)}</span>
        <span class="font-bold">{PURPOSE_LABELS[memo.purpose]}</span>
        <span>
          宛先: <span class="font-bold">{addressee.display_name}</span>
          {addressee.deleted && <span class="text-sm text-secondary">（削除済み）</span>}
        </span>
        <form
          method="post"
          action={`/memos/${memo.id}/handled`}
          class="ml-auto"
          hx-post={`/memos/${memo.id}/handled`}
          hx-target={`#memo-${memo.id}`}
          hx-swap="outerHTML"
        >
          <input type="hidden" name="version" value={String(memo.version)} />
          <input type="hidden" name="handled" value={handled ? "0" : "1"} />
          <button type="submit" class={`btn btn-sm ${handled ? "btn-ghost" : "btn-neutral"}`}>
            {handled ? "未対処に戻す" : "対処済みにする"}
          </button>
        </form>
      </div>
      <p class="mt-1">
        {[memo.caller_company_name, memo.caller_name].filter(Boolean).join(" ")}
        {memo.caller_phone && <span class="phone ml-3">{formatPhone(memo.caller_phone)}</span>}
      </p>
      {memo.message && <p class="mt-1 whitespace-pre-wrap break-words">伝言: {memo.message}</p>}
      {memo.memo && <p class="mt-1 whitespace-pre-wrap break-words text-sm text-secondary">メモ: {memo.memo}</p>}
      <div class="mt-2 flex flex-wrap items-center gap-x-4 text-sm text-secondary">
        <span>受電: {memo.created_by}</span>
        {handled && memo.handled_at && (
          <span>
            対処済み: {formatJst(memo.handled_at)} {memo.handled_by}
          </span>
        )}
        <a href={`/memos/${memo.id}/edit`} class="ml-auto text-primary hover:underline">
          開く・編集
        </a>
      </div>
    </li>
  );
}

function Pager({ filter, page, totalPages }: { filter: MemoFilter; page: number; totalPages: number }) {
  const href = (p: number) =>
    `/memos?${new URLSearchParams({
      addressee: String(filter.addressee),
      handled: filter.handled,
      purpose: filter.purpose ?? "",
      keyword: filter.keyword,
      page: String(p),
    })}`;
  return (
    <nav aria-label="ページ" class="mt-6 flex justify-center">
      <div class="join">
        {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
          <a
            href={href(p)}
            class={`btn join-item ${p === page ? "btn-primary" : ""}`}
            aria-current={p === page ? "page" : undefined}
          >
            {p}
          </a>
        ))}
      </div>
    </nav>
  );
}
