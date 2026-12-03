// S-02 会社詳細: 会社情報、会社単位の取次設定、所属する担当者の一覧

import { displayName, formatPhone } from "../../domain/format.ts";
import { effectiveStatus } from "../../domain/transfer.ts";
import type { CompanyDetail } from "../../domain/types.ts";
import { SettingMark } from "../components/TransferKeys.tsx";
import { TransferSettingsView } from "../components/TransferSettings.tsx";
import { AuditInfo, InfoList, PageTitle, Panel } from "../components/ui.tsx";

export function CompanyDetailPage({ detail }: { detail: CompanyDetail }) {
  const { company, contacts } = detail;
  const name = displayName(company);
  return (
    <>
      <PageTitle
        title={name}
        sub={company.name ? company.name_kana : "会社名が未登録のため、よみがなを表示しています"}
        actions={
          <>
            <a href={`/memos/new?company_id=${company.id}`} class="btn btn-primary">
              会社あてに取次メモを作成
            </a>
            <a href={`/companies/${company.id}/edit`} class="btn btn-outline">
              会社を編集
            </a>
          </>
        }
      />

      <Panel title="会社情報">
        <InfoList
          items={[
            { label: "会社名", value: company.name },
            { label: "よみがな", value: company.name_kana },
            { label: "電話番号", value: company.phone && formatPhone(company.phone), phone: true },
            { label: "メモ", value: company.memo },
          ]}
        />
        <div class="mt-4 border-t border-base-300 pt-3">
          <AuditInfo row={company} />
        </div>
      </Panel>

      <TransferSettingsView
        owner={{ kind: "company", id: company.id, name }}
        rows={detail.transfer}
        updates={detail.settingUpdates}
      />

      <Panel
        title={`所属する担当者（${contacts.length}名）`}
        actions={
          <a href={`/contacts/new?company_id=${company.id}`} class="btn btn-sm btn-outline">
            担当者を追加
          </a>
        }
      >
        {contacts.length === 0 ? (
          <p class="text-secondary">担当者は登録されていません。電話の取次は会社の設定で判断します。</p>
        ) : (
          <div class="overflow-x-auto">
            <table class="table">
              <thead>
                <tr>
                  <th>担当者名</th>
                  <th>電話番号</th>
                  {detail.transfer.map((t) => (
                    <th>{t.display_name}</th>
                  ))}
                  <th>
                    <span class="sr-only">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {contacts.map(({ contact, transfer }) => (
                  <tr>
                    <td>
                      <a href={`/contacts/${contact.id}`} class="font-bold hover:underline">
                        {displayName(contact)}
                      </a>
                      {contact.name && <div class="text-sm text-secondary">{contact.name_kana}</div>}
                    </td>
                    <td class="phone">{formatPhone(contact.phone)}</td>
                    {transfer.map((row) => (
                      <td>
                        <SettingMark state={effectiveStatus(row)} />
                        {row.preferred_side === "contact" && (
                          <span class="block text-xs text-secondary">担当者の設定</span>
                        )}
                      </td>
                    ))}
                    <td>
                      <a href={`/memos/new?contact_id=${contact.id}`} class="btn btn-xs btn-ghost">
                        取次メモを作成
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {contacts.length > 0 && (
          <p class="mt-2 text-sm text-secondary">
            取次先の列は取次の判断（担当者の設定が未設定なら会社の設定）です。「担当者の設定」とあるものは担当者ごとに決めています。
          </p>
        )}
      </Panel>

      <p class="text-right">
        <a href={`/companies/${company.id}/delete`} class="btn btn-sm btn-ghost text-error">
          この会社を削除
        </a>
      </p>
    </>
  );
}
