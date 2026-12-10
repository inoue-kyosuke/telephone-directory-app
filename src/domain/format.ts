// 画面に出すときの整形

/** 表示名: 名前が空ならよみがな（仕様書 5.2） */
export function displayName(row: { name: string | null; name_kana: string }): string {
  return row.name ?? row.name_kana;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, "0");

/** UTC の ISO 8601 文字列を JST の「yyyy-MM-dd HH:mm」で返す（AC-AUD-03） */
export function formatJst(iso: string): string {
  const d = new Date(Date.parse(iso) + JST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** 入力欄（datetime-local）に入れる JST の「yyyy-MM-ddTHH:mm」 */
export function toJstInputValue(iso: string): string {
  return formatJst(iso).replace(" ", "T");
}

/** 現在時刻を分単位に切り捨てた UTC の ISO 8601 文字列 */
export function nowIsoMinute(now: Date = new Date()): string {
  return `${now.toISOString().slice(0, 16)}:00Z`;
}

/**
 * JST の「yyyy-MM-dd HH:mm」（または「yyyy-MM-ddTHH:mm」）を UTC の ISO 8601 文字列にする。
 * 日付として正しくなければ null。
 */
export function parseJstInput(value: string): string | null {
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const utc = Date.UTC(y, mo - 1, d, h, mi) - JST_OFFSET_MS;
  const check = new Date(utc + JST_OFFSET_MS);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d ||
    check.getUTCHours() !== h ||
    check.getUTCMinutes() !== mi
  ) {
    return null;
  }
  return `${new Date(utc).toISOString().slice(0, 16)}:00Z`;
}

/**
 * 電話番号を読み上げやすいように区切る（表示だけ。保存値は数字のみ）。
 * 入力時のハイフンと混同しないよう、区切りには空白を使う。
 * 携帯など 0X0 で始まる11桁は 3-4-4、03・06 で始まる10桁は 2-4-4、それ以外はそのまま。
 */
export function formatPhone(digits: string): string {
  if (/^0[5789]0\d{8}$/.test(digits)) return `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7)}`;
  if (/^0[36]\d{8}$/.test(digits)) return `${digits.slice(0, 2)} ${digits.slice(2, 6)} ${digits.slice(6)}`;
  return digits;
}
