// 全画面の枠と S-00 共通ヘッダー

import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { MOCK_SCENARIO_LABELS, type MockScenario } from "../data/mock.ts";
import type { HeaderData } from "../domain/types.ts";

export type NavKey = "search" | "memos" | "targets";

type Props = {
  title: string;
  header: HeaderData;
  current: NavKey | null;
  /** 保存・削除の後のお知らせ */
  notice?: string | null;
  /** 仮データ版のときの画面モックの状態。D1 版なら null（仮データ版を消すときに消す） */
  mock?: { scenario: MockScenario | null } | null;
  children: Child;
};

/** htmx の部分更新が 401 を返したときに出すメッセージ（仕様書 5.1、Q-24 の暫定案） */
export const SESSION_EXPIRED_MESSAGE = "ログインの有効期限が切れました。ページを再読み込みしてください";
const SESSION_EXPIRED_ID = "session-expired";
// htmx は 2xx 以外の応答を差し替えずに htmx:responseError を出す。body で受けて、401 ならメッセージを出す
const SHOW_SESSION_EXPIRED = `if (event.detail.xhr.status === 401) { const m = document.getElementById('${SESSION_EXPIRED_ID}'); m.hidden = false; m.scrollIntoView(); }`;

const NAV: { key: NavKey; href: string; label: string }[] = [
  { key: "search", href: "/", label: "検索" },
  { key: "memos", href: "/memos", label: "取次メモ" },
  { key: "targets", href: "/targets", label: "取次先" },
];

export function Layout({ title, header, current, notice = null, mock = null, children }: Props) {
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="ja" data-theme="denwa">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{`${title} | 電話取次`}</title>
          <link rel="stylesheet" href="/assets/app.css" />
          <script src="/assets/htmx.min.js" defer></script>
        </head>
        <body class="min-h-screen bg-base-200 text-base-content" hx-on--response-error={SHOW_SESSION_EXPIRED}>
          {mock && <MockBanner scenario={mock.scenario} />}
          <AppHeader header={header} current={current} />
          <main class="mx-auto max-w-6xl px-4 py-6 sm:px-6">
            <p
              id={SESSION_EXPIRED_ID}
              role="alert"
              hidden
              class="mb-4 rounded-md border border-error bg-base-100 px-4 py-2 font-bold text-error"
            >
              {SESSION_EXPIRED_MESSAGE}
            </p>
            {notice && (
              <p
                role="status"
                class="mb-4 rounded-md border border-success bg-connect-soft px-4 py-2 font-bold text-success"
              >
                {notice}
              </p>
            )}
            {children}
          </main>
        </body>
      </html>
    </>
  );
}

/** 画面モックであることの表示（本実装で消す） */
function MockBanner({ scenario }: { scenario: MockScenario | null }) {
  return (
    <div class="bg-neutral px-4 py-1 text-center text-xs text-neutral-content">
      画面モック: 共通ダミーデータを表示しています。保存・削除しても内容は変わりません。
      {scenario ? (
        <>
          {" "}
          いまは「{MOCK_SCENARIO_LABELS[scenario]}」です（
          <a href="?_mock=off" class="underline">
            元に戻す
          </a>
          ）
        </>
      ) : (
        " URL に ?_mock=empty・conflict・notfound を付けると状態を切り替えられます"
      )}
    </div>
  );
}

function AppHeader({ header, current }: { header: HeaderData; current: NavKey | null }) {
  return (
    <header class="border-b border-base-300 bg-base-100">
      <div class="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2 sm:px-6">
        <a href="/" class="text-lg font-bold tracking-wide">
          電話取次
        </a>
        <nav aria-label="メインメニュー" class="flex gap-1">
          {NAV.map((item) => (
            <a
              href={item.href}
              aria-current={item.key === current ? "page" : undefined}
              class={`border-b-2 px-3 py-2 ${
                item.key === current
                  ? "border-primary font-bold text-primary"
                  : "border-transparent hover:border-base-300"
              }`}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div class="ml-auto flex items-center gap-4">
          <MyUnhandled header={header} />
          <span class="hidden text-sm text-secondary sm:inline" title="ログイン中のユーザー">
            {header.userEmail}
          </span>
        </div>
      </div>
    </header>
  );
}

/** 自分宛ての未対処の件数。取次先に対応しないユーザーには出さない */
function MyUnhandled({ header }: { header: HeaderData }) {
  if (header.myTarget === null || header.myUnhandledCount === null) return null;
  const href = `/memos?addressee=${header.myTarget.id}&handled=unhandled`;
  const count = header.myUnhandledCount;
  if (count === 0) {
    return (
      <a href={href} class="text-sm text-secondary hover:underline">
        自分宛ての未対処はありません
      </a>
    );
  }
  return (
    <a
      href={href}
      class="flex items-baseline gap-2 whitespace-nowrap rounded-sm border-l-4 border-slip-edge bg-slip px-3 py-1 hover:brightness-95"
    >
      <span class="text-sm">自分宛ての未対処</span>
      <span class="text-xl font-bold leading-none">{count}</span>
      <span class="text-sm">件</span>
    </a>
  );
}
