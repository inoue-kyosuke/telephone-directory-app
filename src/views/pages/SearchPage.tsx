// S-01 検索（トップ）
// 検索語は htmx で送り、結果の部分だけを差し替える（URL も更新するので、戻る・再読み込みでも同じ結果になる）。

import { displayName, formatPhone } from "../../domain/format.ts";
import type { Company, Contact, SearchCompany, SearchResultPage } from "../../domain/types.ts";
import { TransferKeys } from "../components/TransferKeys.tsx";

export type SearchPageProps = {
  /** 検索語。まだ検索していなければ null */
  q: string | null;
  /** 検索語の入力エラー（「検索語は2文字以上で…」など） */
  message: string | null;
  /** 検索結果。検索していない・入力エラーのときは null */
  result: SearchResultPage | null;
};

export function SearchPage({ q, message, result }: SearchPageProps) {
  return (
    <>
      <h1 class="sr-only">検索</h1>
      <search>
        <form
          method="get"
          action="/"
          hx-get="/"
          hx-target="#search-results"
          hx-select="#search-results"
          hx-swap="outerHTML"
          hx-push-url="true"
        >
          <label for="q" class="mb-1 block text-sm text-secondary">
            電話番号・会社名・氏名・よみがなで探す（電話番号はハイフンありでも探せます）
          </label>
          <div class="flex gap-2">
            <input
              id="q"
              name="q"
              type="search"
              value={q ?? ""}
              autofocus
              autocomplete="off"
              aria-describedby={message ? "q-message" : undefined}
              aria-invalid={message ? "true" : undefined}
              class={`input input-xl phone w-full text-2xl ${message ? "input-error" : ""}`}
              placeholder="例: 0300000001、みらい、佐藤"
            />
            <button type="submit" class="btn btn-primary btn-xl">
              検索
            </button>
          </div>
        </form>
      </search>

      <div id="search-results" class="mt-4">
        {message && (
          <p id="q-message" role="alert" class="mb-4 font-bold text-error">
            {message}
          </p>
        )}
        <Actions q={q} result={result} />
        {result && result.totalCompanies === 0 && <NoHit q={q ?? ""} />}
        {result && result.totalCompanies > 0 && <Results q={q ?? ""} result={result} />}
      </div>
    </>
  );
}

/** 結果の件数と、新規登録・取次メモ作成への導線 */
function Actions({ q, result }: { q: string | null; result: SearchResultPage | null }) {
  // 該当なしのときは、NoHit の中に同じ導線を出す
  if (result && result.totalCompanies === 0) return null;
  return (
    <div class="mb-4 flex flex-wrap items-center gap-2">
      {result && result.totalCompanies > 0 && (
        <p aria-live="polite">
          <span class="text-lg font-bold">{result.totalCompanies}</span> 社が見つかりました
          {result.totalPages > 1 && (
            <span class="text-secondary">
              （{result.page} / {result.totalPages} ページ）
            </span>
          )}
        </p>
      )}
      <div class="ml-auto flex gap-2">
        <a href={withQuery("/companies/new", q)} class="btn btn-sm btn-outline">
          会社・担当者を登録
        </a>
        <a href="/memos/new" class="btn btn-sm btn-outline">
          取次メモを作成
        </a>
      </div>
    </div>
  );
}

function NoHit({ q }: { q: string }) {
  return (
    <section class="rounded-md border border-base-300 bg-base-100 px-6 py-8" aria-live="polite">
      <h2 class="text-xl font-bold">該当する会社・担当者はありません</h2>
      <p class="mt-2 text-secondary">
        初めての相手なら、登録しておくと次から取次可否を確認できます。入力した「{q}」を引き継ぎます。
      </p>
      <div class="mt-4 flex flex-wrap gap-2">
        <a href={withQuery("/companies/new", q)} class="btn btn-primary">
          会社を登録
        </a>
        <a href={withQuery("/contacts/new", q)} class="btn btn-outline">
          担当者を登録
        </a>
        <a href="/memos/new" class="btn btn-outline">
          取次メモを作成
        </a>
      </div>
    </section>
  );
}

function Results({ q, result }: { q: string; result: SearchResultPage }) {
  return (
    <>
      <ol class="space-y-4">
        {result.companies.map((hit) => (
          <li>
            <CompanyBlock hit={hit} />
          </li>
        ))}
      </ol>
      {result.totalPages > 1 && <Pager q={q} page={result.page} totalPages={result.totalPages} />}
    </>
  );
}

function CompanyBlock({ hit }: { hit: SearchCompany }) {
  const { company } = hit;
  return (
    <article class="rounded-r-md border-l-4 border-primary bg-base-100" aria-label={displayName(company)}>
      <header class="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-base-300 px-4 py-3">
        <h2 class="text-lg font-bold">
          <a href={`/companies/${company.id}`} class="hover:underline">
            {displayName(company)}
          </a>
        </h2>
        <Kana row={company} />
        {company.phone && <span class="phone">{formatPhone(company.phone)}</span>}
        {hit.phoneMatched && (
          <span class="rounded-sm border border-primary px-1.5 text-sm text-primary">電話番号が一致</span>
        )}
        <a href={`/memos/new?company_id=${company.id}`} class="btn btn-sm btn-ghost ml-auto">
          会社あてに取次メモを作成
        </a>
      </header>

      {hit.contacts.length === 0 ? (
        <div class="px-4 py-3">
          <p class="mb-2 text-sm text-secondary">担当者は登録されていません。会社の設定で判断します。</p>
          <TransferKeys rows={hit.companyTransfer} companyOnly />
        </div>
      ) : (
        <ul>
          {hit.contacts.map(({ contact, transfer }) => (
            <li class="border-t border-base-300 px-4 py-3 first:border-t-0">
              <ContactLine contact={contact} />
              <TransferKeys rows={transfer} />
            </li>
          ))}
        </ul>
      )}

      {!hit.showingAllContacts && (
        <p class="border-t border-base-300 px-4 py-2 text-sm">
          <a href={`/companies/${company.id}`} class="text-primary hover:underline">
            この会社の担当者をすべて表示
          </a>
        </p>
      )}
    </article>
  );
}

function ContactLine({ contact }: { contact: Contact }) {
  return (
    <div class="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <h3 class="text-lg font-bold">
        <a href={`/contacts/${contact.id}`} class="hover:underline">
          {displayName(contact)}
        </a>
      </h3>
      <Kana row={contact} />
      <span class="phone">{formatPhone(contact.phone)}</span>
      <a href={`/memos/new?contact_id=${contact.id}`} class="btn btn-sm btn-primary ml-auto">
        取次メモを作成
      </a>
    </div>
  );
}

/** よみがな。名前が空のときは表示名がよみがななので出さない */
function Kana({ row }: { row: Pick<Company, "name" | "name_kana"> }) {
  if (row.name === null) return null;
  return <span class="text-sm text-secondary">{row.name_kana}</span>;
}

function Pager({ q, page, totalPages }: { q: string; page: number; totalPages: number }) {
  const href = (p: number) => `/?${new URLSearchParams({ q, page: String(p) })}`;
  return (
    <nav aria-label="ページ" class="mt-6 flex justify-center">
      <div class="join">
        {page > 1 && (
          <a href={href(page - 1)} class="btn join-item">
            前へ
          </a>
        )}
        {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
          <a
            href={href(p)}
            class={`btn join-item ${p === page ? "btn-primary" : ""}`}
            aria-current={p === page ? "page" : undefined}
          >
            {p}
          </a>
        ))}
        {page < totalPages && (
          <a href={href(page + 1)} class="btn join-item">
            次へ
          </a>
        )}
      </div>
    </nav>
  );
}

function withQuery(path: string, q: string | null): string {
  return q ? `${path}?${new URLSearchParams({ q })}` : path;
}
