// 取次可否を、ビジネスフォンの内線ボタンのように取次先ごとに並べて見せる部品
// - 大きなランプと文字: 取次の判断に使う状態（優先される側の状態）
// - 下の2行: 担当者設定・会社設定の両方と、優先される側の「優先」（仕様書 5.4.3）
// 状態は色だけでなく、文字（つなぐ／つながない／未設定）と記号（○／×／－）でも示す。

import { effectiveStatus, SETTING_LABELS, SETTING_MARKS } from "../../domain/transfer.ts";
import type { SettingState, TransferRow } from "../../domain/types.ts";

const KEY_STYLE: Record<SettingState, string> = {
  connect: "border-connect bg-connect-soft",
  block: "border-block bg-block-soft",
  unset: "border-dashed border-base-300 bg-base-100",
};

const LAMP_STYLE: Record<SettingState, string> = {
  connect: "bg-connect",
  block: "bg-block",
  unset: "border-2 border-unset bg-base-100",
};

const TEXT_STYLE: Record<SettingState, string> = {
  connect: "text-connect",
  block: "text-block",
  unset: "text-unset",
};

type Props = {
  rows: TransferRow[];
  /** 会社だけを特定したとき（担当者の行を出さない） */
  companyOnly?: boolean;
};

export function TransferKeys({ rows, companyOnly = false }: Props) {
  return (
    <ul class="grid grid-cols-2 gap-2 md:grid-cols-4" aria-label="取次先ごとの取次可否">
      {rows.map((row) => {
        const status = effectiveStatus(row);
        return (
          <li class={`rounded-md border-2 px-3 py-2 ${KEY_STYLE[status]}`}>
            <div class="flex items-center justify-between gap-2">
              <span class="text-lg font-bold">{row.display_name}</span>
              <span class={`size-3.5 shrink-0 rounded-full ${LAMP_STYLE[status]}`} aria-hidden="true"></span>
            </div>
            <p class={`text-xl font-bold ${TEXT_STYLE[status]}`}>
              {SETTING_LABELS[status]}
              {row.preferred_side === null && <span class="sr-only">（会社・担当者とも未設定）</span>}
            </p>
            <dl class="mt-1 space-y-0.5 text-sm">
              {!companyOnly && (
                <SideLine label="担当者" state={row.contact_status} preferred={row.preferred_side === "contact"} />
              )}
              <SideLine label="会社" state={row.company_status} preferred={row.preferred_side === "company"} />
            </dl>
          </li>
        );
      })}
    </ul>
  );
}

function SideLine({ label, state, preferred }: { label: string; state: SettingState; preferred: boolean }) {
  return (
    <div class={`flex items-center gap-2 ${preferred ? "" : "text-secondary"}`}>
      <dt class="w-11 shrink-0">{label}</dt>
      <dd class="flex flex-wrap items-center gap-x-2">
        <SettingMark state={state} />
        {preferred && (
          <span class="whitespace-nowrap rounded-sm bg-neutral px-1.5 text-xs leading-5 text-neutral-content">
            優先
          </span>
        )}
      </dd>
    </div>
  );
}

/** 「○ つなぐ」のような小さな表示。表の中でも使う */
export function SettingMark({ state }: { state: SettingState }) {
  return (
    <span class={`whitespace-nowrap ${state === "unset" ? "text-unset" : `font-bold ${TEXT_STYLE[state]}`}`}>
      {SETTING_MARKS[state]} {SETTING_LABELS[state]}
    </span>
  );
}
