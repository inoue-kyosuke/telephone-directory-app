// 検索語のチェックと正規化（仕様書 5.5、DB設計 4.1）
// DB に問い合わせる前の処理なので、仮データでも本実装でもこのまま使う。

/** 検索・重複判定用の正規化: NFKC → 空白除去 → 英字小文字化 → カタカナをひらがなに（scripts/build-seed.ts と同じ） */
export function normalizeText(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/\s/g, "")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

/** 検索語の種類。数字だけなら電話番号として、それ以外は名前・よみがなとして照合する */
export type SearchTerm = { kind: "digits"; digits: string } | { kind: "text"; text: string };

export type ParsedSearch = { ok: true; term: SearchTerm } | { ok: false; message: string };

export const SEARCH_MESSAGES = {
  empty: "検索語を入力してください",
  digitsTooShort: "数字のみの検索は4桁以上で入力してください",
  textTooShort: "検索語は2文字以上で入力してください",
} as const;

/**
 * 検索語を調べる。
 * - ハイフン・全角数字・空白を許容し、数字だけの検索語は半角数字にそろえて4桁以上を求める
 * - 文字を含む検索語は正規化して2文字以上を求める
 */
export function parseSearchTerm(raw: string): ParsedSearch {
  const nfkc = raw.normalize("NFKC").trim();
  if (nfkc === "") return { ok: false, message: SEARCH_MESSAGES.empty };

  const withoutSeparators = nfkc.replace(/[\s\-‐－ー―]/g, "");
  if (/^[0-9]+$/.test(withoutSeparators)) {
    if (withoutSeparators.length < 4) return { ok: false, message: SEARCH_MESSAGES.digitsTooShort };
    return { ok: true, term: { kind: "digits", digits: withoutSeparators } };
  }

  const text = normalizeText(nfkc);
  if ([...text].length < 2) return { ok: false, message: SEARCH_MESSAGES.textTooShort };
  return { ok: true, term: { kind: "text", text } };
}

/** 検索結果の1ページの会社数（仕様書 5.5） */
export const SEARCH_PAGE_SIZE = 20;
