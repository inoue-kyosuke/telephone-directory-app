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
  /** 画面モックの状態（本実装で消す） */
  /** 仮データ版（画面モック）を使っているときだけ渡す。D1 版なら null */
  mock?: { scenario: MockScenario | null } | null;
  children: Child;
};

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
        <body class="min-h-screen bg-base-200 text-base-content">
          {mock && <MockBanner scenario={mock.scenario} />}
          <AppHeader header={header} current={current} />
          <main class="mx-auto max-w-6xl px-4 py-6 sm:px-6">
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

/** 画面モック（仮データ版）であることの表示 */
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
