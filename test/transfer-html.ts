// 画面の HTML から、取次先ごとの取次可否の表示（src/views/components/TransferKeys.tsx）を読み取る
// 検索結果・詳細の画面のテストで、取次先ごとの会社設定・担当者設定・「優先」を確かめるために使う

const LABELS = ["つながない", "つなぐ", "未設定"] as const;
export type ShownLabel = (typeof LABELS)[number];

export type ShownSetting = {
  target: string;
  /** 担当者設定の表示。会社だけの表示なら null */
  contact: ShownLabel | null;
  company: ShownLabel;
  /** 「優先」が付いている側 */
  preferred: "contact" | "company" | null;
};

const KEYS_START = 'aria-label="取次先ごとの取次可否"';

/** marker（例: href="/contacts/9"）の後にある、最初の取次可否の表示を読む */
export function transferKeysAfter(html: string, marker: string): ShownSetting[] {
  const at = html.indexOf(marker);
  if (at < 0) throw new Error(`${marker} が画面にありません`);
  const start = html.indexOf(KEYS_START, at);
  if (start < 0) throw new Error(`${marker} の後に取次可否の表示がありません`);
  return parseKeys(html.slice(start, html.indexOf("</ul>", start)));
}

const stripTags = (s: string) => s.replace(/<[^>]*>/g, " ");

const labelOf = (text: string): ShownLabel => {
  const label = LABELS.find((l) => text.includes(l));
  if (!label) throw new Error(`状態の表示がありません: ${text}`);
  return label;
};

/**
 * 詳細画面（S-02・S-03）の取次設定の表（<section id="transfer-settings">）を読む。
 * 会社詳細は会社の設定だけ（contact は null）、担当者詳細は担当者の設定と会社の設定（参照）の両方
 */
export function detailSettings(html: string): ShownSetting[] {
  const start = html.indexOf('id="transfer-settings"');
  if (start < 0) throw new Error("取次設定の表がありません");
  const section = html.slice(start, html.indexOf("</section>", start));
  const isContact = section.includes("担当者の設定");
  const body = section.slice(section.indexOf("<tbody>"), section.indexOf("</tbody>"));
  return [...body.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, tr]) => {
    const target = stripTags(tr?.match(/<th[^>]*>(.*?)<\/th>/)?.[1] ?? "").trim();
    const cells = [...(tr ?? "").matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(([, td]) => stripTags(td ?? ""));
    // 担当者詳細: 判断・担当者の設定・会社の設定（参照）・作成・更新。会社詳細: 会社の設定・作成・更新
    const contactCell = isContact ? (cells[1] ?? "") : null;
    const companyCell = (isContact ? cells[2] : cells[0]) ?? "";
    return {
      target,
      contact: contactCell === null ? null : labelOf(contactCell),
      company: labelOf(companyCell),
      preferred: contactCell?.includes("優先") ? "contact" : companyCell.includes("優先") ? "company" : null,
    };
  });
}

function parseKeys(ul: string): ShownSetting[] {
  return ul
    .split('<li class="rounded-md border-2')
    .slice(1)
    .map((li) => {
      const target = li.match(/<span class="text-lg font-bold">(.*?)<\/span>/)?.[1] ?? "";
      const sides = new Map<string, { label: ShownLabel; preferred: boolean }>();
      for (const [, side, dd] of li.matchAll(/<dt[^>]*>(担当者|会社)<\/dt><dd[^>]*>(.*?)<\/dd>/g)) {
        const text = stripTags(dd ?? "");
        const label = LABELS.find((l) => text.includes(l));
        if (!label) throw new Error(`${target} の${side}の表示に状態がありません: ${text}`);
        sides.set(side ?? "", { label, preferred: text.includes("優先") });
      }
      const contact = sides.get("担当者") ?? null;
      const company = sides.get("会社");
      if (!company) throw new Error(`${target} に会社設定の表示がありません`);
      return {
        target,
        contact: contact?.label ?? null,
        company: company.label,
        preferred: contact?.preferred ? "contact" : company.preferred ? "company" : null,
      };
    });
}
