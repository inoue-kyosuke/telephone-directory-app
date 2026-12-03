// S-03 担当者詳細: 担当者情報、担当者単位の取次設定（会社の設定と両方を表示）

import { displayName, formatPhone } from "../../domain/format.ts";
import type { ContactDetail } from "../../domain/types.ts";
import { TransferKeys } from "../components/TransferKeys.tsx";
import { TransferSettingsView } from "../components/TransferSettings.tsx";
import { AuditInfo, InfoList, PageTitle, Panel } from "../components/ui.tsx";

export function ContactDetailPage({ detail }: { detail: ContactDetail }) {
  const { contact, company } = detail;
  const name = displayName(contact);
  return (
    <>
      <PageTitle
        title={name}
        sub={
          <>
            {contact.name && <span class="mr-3">{contact.name_kana}</span>}
            <a href={`/companies/${company.id}`} class="text-primary hover:underline">
              {displayName(company)}
            </a>
          </>
        }
        actions={
          <>
            <a href={`/memos/new?contact_id=${contact.id}`} class="btn btn-primary">
              取次メモを作成
            </a>
            <a href={`/contacts/${contact.id}/edit`} class="btn btn-outline">
              担当者を編集
            </a>
          </>
        }
      />

      <section class="mb-6" aria-label="取次可否">
        <TransferKeys rows={detail.transfer} />
      </section>

      <Panel title="担当者情報">
        <InfoList
          items={[
            { label: "担当者名", value: contact.name },
            { label: "よみがな", value: contact.name_kana },
            { label: "電話番号", value: formatPhone(contact.phone), phone: true },
            {
              label: "所属会社",
              value: (
                <a href={`/companies/${company.id}`} class="text-primary hover:underline">
                  {displayName(company)}
                </a>
              ),
            },
            { label: "メモ", value: contact.memo },
          ]}
        />
        <div class="mt-4 border-t border-base-300 pt-3">
          <AuditInfo row={contact} />
        </div>
      </Panel>

      <TransferSettingsView
        owner={{ kind: "contact", id: contact.id, name: `${name}（${displayName(company)}）` }}
        rows={detail.transfer}
        updates={detail.settingUpdates}
      />

      <p class="text-right">
        <a href={`/contacts/${contact.id}/delete`} class="btn btn-sm btn-ghost text-error">
          この担当者を削除
        </a>
      </p>
    </>
  );
}
