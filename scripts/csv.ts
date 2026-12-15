// 共通ダミーデータ（seed/common/*.csv）の読み方。scripts/build-seed.ts とテスト（test/seed-csv.test.ts）で使う
// Node の API を使わない（テストは Workers の中で動くため）

export type CsvRow = Record<string, string | null>;

/** CSV の文字列を、1行目を列名とした行の配列にする。空欄は未入力（null）、空行は飛ばす */
export function csvRows(text: string): CsvRow[] {
  const records = parseCsv(text.replace(/^﻿/, ""));
  const header = records.shift() ?? [];
  return records
    .filter((rec) => rec.some((cell) => cell !== ""))
    .map((rec) => Object.fromEntries(header.map((h, i) => [h, rec[i] === "" || rec[i] === undefined ? null : rec[i]])));
}

/** RFC 4180 の CSV（ダブルクォート内のカンマ・改行・"" に対応）を、セルの配列の配列にする */
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      record.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      record.push(cell);
      records.push(record);
      record = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || record.length > 0) {
    record.push(cell);
    records.push(record);
  }
  return records;
}
