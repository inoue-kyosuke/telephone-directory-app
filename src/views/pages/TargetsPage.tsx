// S-08 取次先一覧: 表示名・メールアドレスと削除の操作。追加・編集はできない（仕様書 5.3）

import type { TargetSummary } from "../../domain/types.ts";
import { PageTitle } from "../components/ui.tsx";

export function TargetsPage({ targets }: { targets: TargetSummary[] }) {
  return (
    <>
      <PageTitle title="取次先" sub="電話をつなぐ先の社内の人です。追加・編集は管理者が DB で行います。" />
      <div class="overflow-x-auto rounded-md border border-base-300 bg-base-100">
        <table class="table">
          <thead>
            <tr>
              <th>表示名</th>
              <th>メールアドレス</th>
              <th>宛先になっている未対処の取次メモ</th>
              <th>
                <span class="sr-only">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {targets.map(({ target, unhandledCount }) => (
              <tr>
                <th class="text-lg font-bold">{target.display_name}</th>
                <td>{target.email ?? <span class="text-secondary">（なし。自分宛ての件数は表示されません）</span>}</td>
                <td>
                  <a
                    href={`/memos?addressee=${target.id}&handled=unhandled`}
                    class={`hover:underline ${unhandledCount > 0 ? "font-bold" : "text-secondary"}`}
                  >
                    {unhandledCount} 件
                  </a>
                </td>
                <td class="text-right">
                  <a href={`/targets/${target.id}/delete`} class="btn btn-sm btn-ghost text-error">
                    削除
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {targets.length === 0 && <p class="mt-4 text-secondary">有効な取次先はありません。</p>}
    </>
  );
}
