// 共通ダミーデータ（seed/common/*.csv）から、このアプリのDB用の seed/seed.sql を作る: npm run seed:build
// CSV は全員共通の形式。CSV にない列（検索用の正規化カラム・作成者・更新者など）はここで補う。
// 同じ行から、画面モック用の仮データ src/data/fixtures.generated.ts も作る（DB と同じ値で画面を確認するため）。

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Value = string | number | null;
type Row = Record<string, string | null>;

const CSV_DIR = "seed/common";
const OUT = "seed/seed.sql";
const FIXTURES_OUT = "src/data/fixtures.generated.ts";
const SEED_USER = "seed@example.test";
const BASE_TIME = "2026-11-01T00:00:00Z";

const tables: Record<string, Record<string, Value>[]> = {};

const out: string[] = [
  "-- このファイルは scripts/build-seed.ts が seed/common/*.csv から生成する。直接編集しない",
  "-- 投入: npm run db:seed:local（既存の業務データを消してから入れ直す）",
  "",
  // 子テーブルから消す（外部キー）
  "DELETE FROM call_memos;",
  "DELETE FROM contact_transfer_settings;",
  "DELETE FROM company_transfer_settings;",
  "DELETE FROM contacts;",
  "DELETE FROM companies;",
  "DELETE FROM transfer_targets;",
  "",
];

for (const r of readCsv("transfer_targets.csv")) {
  insert("transfer_targets", {
    id: int(r.id),
    display_name: r.display_name,
    email: r.email,
    sort_order: int(r.sort_order),
    ...audit(r.deleted_at),
    deleted_at: r.deleted_at,
  });
}

for (const r of readCsv("companies.csv")) {
  insert("companies", {
    id: int(r.id),
    name: r.name,
    name_kana: r.name_kana,
    phone: r.phone,
    memo: r.memo,
    name_norm: normalize(r.name),
    kana_norm: normalize(r.name_kana),
    ...audit(r.deleted_at),
    deleted_at: r.deleted_at,
  });
}

for (const r of readCsv("contacts.csv")) {
  insert("contacts", {
    id: int(r.id),
    company_id: int(r.company_id),
    name: r.name,
    name_kana: r.name_kana,
    phone: r.phone,
    memo: r.memo,
    name_norm: normalize(r.name),
    kana_norm: normalize(r.name_kana),
    ...audit(r.deleted_at),
    deleted_at: r.deleted_at,
  });
}

for (const r of readCsv("company_transfer_settings.csv")) {
  insert("company_transfer_settings", {
    company_id: int(r.company_id),
    target_id: int(r.target_id),
    status: r.status,
    created_by: SEED_USER,
    created_at: BASE_TIME,
    updated_by: SEED_USER,
    updated_at: BASE_TIME,
  });
}

for (const r of readCsv("contact_transfer_settings.csv")) {
  insert("contact_transfer_settings", {
    contact_id: int(r.contact_id),
    target_id: int(r.target_id),
    status: r.status,
    created_by: SEED_USER,
    created_at: BASE_TIME,
    updated_by: SEED_USER,
    updated_at: BASE_TIME,
  });
}

for (const r of readCsv("call_memos.csv")) {
  const createdBy = r.created_by ?? SEED_USER;
  insert("call_memos", {
    id: int(r.id),
    caller_company_name: r.caller_company_name,
    caller_name: r.caller_name,
    caller_phone: r.caller_phone,
    received_at: r.received_at,
    purpose: r.purpose,
    message: r.message,
    memo: r.memo,
    addressee_id: int(r.addressee_id),
    linked_contact_id: int(r.linked_contact_id),
    linked_company_id: int(r.linked_company_id),
    handled_at: r.handled_at,
    handled_by: r.handled_by,
    created_by: createdBy,
    created_at: r.received_at,
    // 最後の操作（削除 → 対処 → 登録の順に新しい）を更新者・更新日時にする
    updated_by: r.deleted_at ? createdBy : (r.handled_by ?? createdBy),
    updated_at: r.deleted_at ?? r.handled_at ?? r.received_at,
    deleted_at: r.deleted_at,
  });
}

writeFileSync(OUT, `${out.join("\n")}\n`);
console.log(`${OUT} を生成しました`);

writeFileSync(FIXTURES_OUT, fixturesSource());
console.log(`${FIXTURES_OUT} を生成しました`);

// ---------------------------------------------------------------- 補助関数

function insert(table: string, row: Record<string, Value>) {
  tables[table] = [...(tables[table] ?? []), row];
  const cols = Object.keys(row);
  out.push(
    `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((c) => sqlValue(row[c] ?? null)).join(", ")});`,
  );
}

// 仮データ: DB に入る行を、DB の既定値（version・request_token）を補って TypeScript の値として書き出す
function fixturesSource() {
  const withDefaults = (rows: Record<string, Value>[], extra: Record<string, Value>) =>
    rows.map((row) => ({ ...row, ...extra }));
  const data = {
    transfer_targets: withDefaults(tables.transfer_targets ?? [], { version: 1 }),
    companies: withDefaults(tables.companies ?? [], { version: 1, request_token: null }),
    contacts: withDefaults(tables.contacts ?? [], { version: 1, request_token: null }),
    company_transfer_settings: tables.company_transfer_settings ?? [],
    contact_transfer_settings: tables.contact_transfer_settings ?? [],
    call_memos: withDefaults(tables.call_memos ?? [], { version: 1, request_token: null }),
  };
  return [
    "// このファイルは scripts/build-seed.ts が seed/common/*.csv から生成する。直接編集しない（npm run seed:build）",
    'import type { Tables } from "../domain/types.ts";',
    "",
    `export const fixtures: Tables = ${JSON.stringify(data, null, 2)};`,
    "",
  ].join("\n");
}

// 削除済みの行は、削除した操作を最後の更新として扱う（DB設計 3.2）
function audit(deletedAt: string | null) {
  return { created_by: SEED_USER, created_at: BASE_TIME, updated_by: SEED_USER, updated_at: deletedAt ?? BASE_TIME };
}

function int(s: string | null) {
  return s === null ? null : Number.parseInt(s, 10);
}

// 検索・重複判定用の正規化（DB設計 4.1）: NFKC → 空白除去 → 英字小文字化 → カタカナをひらがなに
function normalize(s: string | null) {
  if (s === null) return null;
  return s
    .normalize("NFKC")
    .replace(/\s/g, "")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

function sqlValue(v: Value) {
  if (v === null) return "NULL";
  if (typeof v === "number") return String(v);
  // 改行は char(10) に分けて、1行1文で読めるようにする
  return `'${v.replaceAll("'", "''").replaceAll("\r\n", "\n").split("\n").join("' || char(10) || '")}'`;
}

function readCsv(file: string): Row[] {
  const text = readFileSync(join(CSV_DIR, file), "utf8").replace(/^﻿/, "");
  const records = parseCsv(text);
  const header = records.shift() ?? [];
  return records
    .filter((rec) => rec.some((cell) => cell !== ""))
    .map((rec) => Object.fromEntries(header.map((h, i) => [h, rec[i] === "" || rec[i] === undefined ? null : rec[i]])));
}

// RFC 4180 の CSV（ダブルクォート内のカンマ・改行・"" に対応）。空欄は未入力（NULL）として扱う
function parseCsv(text: string): string[][] {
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
