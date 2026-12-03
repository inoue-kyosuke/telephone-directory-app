// 共通ダミーデータ（CSV）を seed/common/ に生成する: npm run seed:csv
// パターンの対応（仕様書 8.2 の DP-xx）は seed/common/README.md を参照。
// 会社名・氏名・電話番号はすべて架空。電話番号は 030000000xx / 0900000xxxx の連番。

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Cell = string | number | null;
type Row = Record<string, Cell>;

const OUT_DIR = "seed/common";
// 同じ内容をファイル名だけ日本語にして出力する先（共有用）
const JA_DIR = "seed/common/ダミーデータ";

// ---------------------------------------------------------------- 取次先
const KIKUCHI = 2;
const transferTargets: Row[] = [
  { id: 1, display_name: "社長", email: null, sort_order: 1, deleted_at: null },
  { id: 2, display_name: "菊地", email: "kikuchi@example.test", sort_order: 2, deleted_at: null },
  { id: 3, display_name: "益岡", email: "masuoka@example.test", sort_order: 3, deleted_at: null },
  { id: 4, display_name: "木村", email: "kimura@example.test", sort_order: 4, deleted_at: null },
  // DP-22 削除済みの取次先
  { id: 5, display_name: "佐野", email: "sano@example.test", sort_order: 5, deleted_at: "2026-11-10T01:00:00Z" },
];
const targetEmail = new Map(transferTargets.map((t) => [t.id as number, t.email as string | null]));

// ---------------------------------------------------------------- 会社
const LONG_MEMO = fixedLength(
  "長文メモの確認用テキストです。上限ちょうどの1,000文字で表示崩れがないかを確認します。",
  1000,
);
const TRICKY_MEMO = [
  "1行目: 改行・記号・引用符を含むメモ \"ダブル\" 'シングル'",
  "2行目: <script>alert('xss')</script> <b>太字にならないこと</b>",
  "3行目: &amp; & < > , ; % _ \\ ／ ～ ①②③ 髙﨑",
].join("\n");

const DEL_C27 = "2026-11-15T03:00:00Z"; // 会社27の削除日時（配下担当者も同じ日時で連動削除）
const DEL_C28 = "2026-11-18T05:30:00Z";

function companyPhone(id: number) {
  return `03000000${String(id).padStart(2, "0")}`;
}

// [id, 会社名, よみがな, 電話番号あり?, メモ, 削除日時]
const companySpecs: [number, string | null, string, boolean, string | null, string | null][] = [
  [1, "株式会社みらい求人", "みらいきゅうじん", true, "DP-06 第3回の例（1社目）の構造", null],
  [2, "株式会社ひかりキャリア", "ひかりきゃりあ", true, "DP-06 第3回の例（2社目）の構造", null],
  [3, "株式会社あおば商事", "あおばしょうじ", true, null, null],
  [4, "株式会社つばさ工業", "つばさこうぎょう", false, null, null],
  [5, "株式会社さくら物産", "さくらぶっさん", true, null, null],
  [6, "株式会社かえでシステム", "かえでしすてむ", true, null, null],
  [7, "株式会社ほしぞら印刷", "ほしぞらいんさつ", false, null, null],
  [8, "株式会社日向ラボテック", "ひゅうがらぼてっく", true, "同名の別会社あり（読みが異なる）", null],
  [9, "株式会社日向ラボテック", "ひなたらぼてっく", true, "同名の別会社あり（読みが異なる）", null],
  [10, "株式会社上村アーク工房", "うえむらあーくこうぼう", true, null, null],
  [11, "株式会社上村アーク工房", "かみむらあーくこうぼう", true, null, null],
  [12, "ｻﾝﾌﾟﾙﾌｰｽﾞ株式会社", "さんぷるふーずかぶしきがいしゃ", true, "会社名が半角カナ", null],
  [13, "ＡＢＣトレーディング株式会社", "えーびーしーとれーでぃんぐかぶしきがいしゃ", true, "会社名が全角英字", null],
  [14, null, "やまだしょうてん", false, "会社名が空（よみがなのみ）", null],
  [15, "株式会社こだま運輸", "こだまうんゆ", true, "担当者が多い会社", null],
  [16, "株式会社みなと建設", "みなとけんせつ", true, "担当者のいない会社", null],
  [17, "株式会社いろは不動産", "いろはふどうさん", true, "担当者2名が同じ電話番号（代表番号）", null],
  [18, "株式会社しらかば医療", "しらかばいりょう", true, null, null],
  [19, "株式会社ゆうひ観光", "ゆうひかんこう", false, null, null],
  [20, "株式会社あさぎり製薬", "あさぎりせいやく", false, null, null],
  [21, "株式会社くろしお水産", "くろしおすいさん", true, null, null],
  [22, "株式会社なぎさ保険サービス", "なぎさほけんさーびす", true, LONG_MEMO, null],
  [23, "株式会社もみじ出版", "もみじしゅっぱん", true, TRICKY_MEMO, null],
  [24, "株式会社すずらん電子", "すずらんでんし", true, null, null],
  [25, "株式会社いずみ食品", "いずみしょくひん", true, null, null],
  [26, "株式会社わかば教育", "わかばきょういく", true, null, null],
  [27, "株式会社たそがれ商会", "たそがれしょうかい", true, "削除済みの会社", DEL_C27],
  [28, "株式会社おぼろ通信", "おぼろつうしん", true, "削除済みの会社", DEL_C28],
  [29, "株式会社ことのはデザイン", "ことのはでざいん", true, "会社: 菊地つながない × 担当者: 菊地つなぐ", null],
  [30, "株式会社あかね精機", "あかねせいき", true, "有効な担当者3名のうち1名だけ菊地つなぐ", null],
  [31, "<script>alert(1)</script>株式会社", "すくりぷとかぶしきがいしゃ", true, "会社名にHTMLタグ風の文字列", null],
];
const companies: Row[] = companySpecs.map(([id, name, kana, hasPhone, memo, deletedAt]) => ({
  id,
  name,
  name_kana: kana,
  phone: hasPhone ? companyPhone(id) : null,
  memo,
  deleted_at: deletedAt,
}));

// ---------------------------------------------------------------- 担当者
function contactPhone(id: number) {
  return `0900000${String(id).padStart(4, "0")}`;
}

const SHARED_PHONE = contactPhone(32); // DP-09 同一会社内・別会社間で共有する番号

// [id, 会社id, 氏名, よみがな, 電話番号（省略時は連番）, 削除日時, メモ]
const contactSpecs: [number, number, string | null, string, string?, string?, string?][] = [
  [1, 1, "佐藤 美咲", "さとう みさき"],
  [2, 2, "山岡 修", "やまおか おさむ", undefined, undefined, "DP-06 第3回の例（2社目の担当者）の構造"],
  [3, 2, "小林 直樹", "こばやし なおき"],
  [4, 3, "鈴木 健太", "すずき けんた"],
  [5, 3, "高橋 由美", "たかはし ゆみ"],
  [6, 4, "伊藤 翔", "いとう しょう"],
  [7, 4, "渡辺 さやか", "わたなべ さやか"],
  [8, 5, "中村 大輔", "なかむら だいすけ"],
  [9, 6, "加藤 恵", "かとう めぐみ"],
  [10, 7, "吉田 拓海", "よしだ たくみ"],
  [11, 7, "山本 彩", "やまもと あや"],
  [12, 8, "松本 誠", "まつもと まこと"],
  [13, 9, "井口 亮", "いぐち りょう"],
  [14, 10, "上村 和也", "うえむら かずや", undefined, undefined, "同じ漢字で読みが異なる氏名"],
  [15, 11, "上村 和也", "かみむら かずや", undefined, undefined, "同じ漢字で読みが異なる氏名"],
  [16, 12, "林 智子", "はやし ともこ"],
  [17, 13, "清水 隆", "しみず たかし"],
  [18, 14, null, "やまだ はなこ", undefined, undefined, "氏名が空（よみがなのみ）"],
  [19, 14, "山田 一郎", "やまだ いちろう"],
  // DP-20 担当者が多い会社（会社15に12名）
  [20, 15, "青山 拓也", "あおやま たくや"],
  [21, 15, "石井 美穂", "いしい みほ"],
  [22, 15, "上田 健", "うえだ けん"],
  [23, 15, "江口 里奈", "えぐち りな"],
  [24, 15, "大野 祐介", "おおの ゆうすけ"],
  [25, 15, "金子 香織", "かねこ かおり"],
  [26, 15, "菅原 陽介", "すがわら ようすけ"],
  [27, 15, "千葉 美紀", "ちば みき"],
  [28, 15, "西村 達也", "にしむら たつや"],
  [29, 15, "野村 沙織", "のむら さおり"],
  [30, 15, "原田 浩", "はらだ ひろし"],
  [31, 15, "福田 愛", "ふくだ あい"],
  // DP-09 同じ電話番号を複数の担当者が持つ
  [32, 17, "森 正樹", "もり まさき", SHARED_PHONE],
  [33, 17, "池田 理恵", "いけだ りえ", SHARED_PHONE],
  [34, 18, "橋本 剛", "はしもと つよし", SHARED_PHONE],
  // DP-12 氏名の空白ゆれ（空白なし / 半角空白 / 全角空白）
  [35, 19, "田中太郎", "たなかたろう"],
  [36, 20, "田中 太郎", "たなか たろう"],
  [37, 21, "田中　太郎", "たなか　たろう"],
  [38, 22, "石川 真由", "いしかわ まゆ"],
  [39, 23, "前田 浩二", "まえだ こうじ"],
  [40, 24, "藤田 奈々", "ふじた なな"],
  [41, 25, "岡田 悠斗", "おかだ ゆうと"],
  [42, 26, "長谷川 葵", "はせがわ あおい"],
  // DP-14 削除済み: 会社27・28に連動（会社と同じ削除日時）、45・47・48は個別に削除
  [43, 27, "村上 進", "むらかみ すすむ", undefined, DEL_C27],
  [44, 27, "近藤 舞", "こんどう まい", undefined, DEL_C27],
  [45, 27, "坂本 学", "さかもと まなぶ", undefined, "2026-11-12T02:00:00Z", "会社の削除より前に個別に削除"],
  [46, 28, "遠藤 千尋", "えんどう ちひろ", undefined, DEL_C28],
  [47, 3, "斎藤 光", "さいとう ひかる", undefined, "2026-11-14T06:00:00Z"],
  [48, 15, "青木 誠", "あおき まこと", undefined, "2026-11-19T00:30:00Z"],
  [49, 29, "宮本 健一", "みやもと けんいち"], // 会社29: 菊地つながない × 担当者49: 菊地つなぐ
  [50, 30, "内田 早紀", "うちだ さき"], // 会社30: 担当者50・51は菊地未設定、52だけ菊地つなぐ
  [51, 30, "小川 純", "おがわ じゅん"],
  [52, 30, "松田 翼", "まつだ つばさ"],
  [53, 31, "<b>太田</b> 次郎", "おおた じろう", undefined, undefined, "氏名にHTMLタグ風の文字列"],
];
const contacts: Row[] = contactSpecs.map(([id, companyId, name, kana, phone, deletedAt, memo]) => ({
  id,
  company_id: companyId,
  name,
  name_kana: kana,
  phone: phone ?? contactPhone(id),
  memo: memo ?? null,
  deleted_at: deletedAt ?? null,
}));
const contactById = new Map(contacts.map((c) => [c.id as number, c]));
const companyById = new Map(companies.map((c) => [c.id as number, c]));

// ---------------------------------------------------------------- 取次設定
// [会社id or 担当者id, 取次先id, 'connect' | 'block']
const companySettingSpecs: [number, number, "connect" | "block"][] = [
  [1, KIKUCHI, "block"], // DP-06 1社目: 菊地つながない / 社長つなぐ
  [1, 1, "connect"],
  [2, 1, "connect"], // DP-06 2社目: 菊地未設定 / 社長つなぐ
  [3, 3, "connect"], // DP-01 会社単位だけ設定（担当者4・5・47は未設定）
  [3, 4, "block"],
  [5, KIKUCHI, "connect"], // DP-03 両方設定・一致
  [6, KIKUCHI, "connect"], // DP-04 会社つなぐ×担当者つながない
  [6, 3, "block"], //         会社つながない×担当者つなぐ
  [15, 1, "connect"],
  [22, 5, "connect"], // DP-22 削除済みの取次先への設定（行は残る）
  [27, 1, "connect"], // 削除済みの会社の設定（行は残る）
  [29, KIKUCHI, "block"], // AC-RULE-10 会社つながない × 担当者つなぐ（菊地）
];
const contactSettingSpecs: [number, number, "connect" | "block"][] = [
  [2, KIKUCHI, "block"], // DP-06 2社目の担当者: 菊地つながない / 社長つなぐ
  [2, 1, "connect"],
  [6, KIKUCHI, "connect"], // DP-02 担当者単位だけ設定（会社4は未設定）
  [6, 4, "block"],
  [8, KIKUCHI, "connect"], // DP-03
  [9, KIKUCHI, "block"], // DP-04
  [9, 3, "connect"],
  [20, 3, "connect"],
  [43, 1, "block"], // 削除済みの担当者の設定（行は残る）
  [49, KIKUCHI, "connect"], // AC-RULE-10
  [52, KIKUCHI, "connect"], // AC-RULE-14 会社30の有効な担当者3名のうち1名だけ菊地つなぐ
];
const companySettings: Row[] = companySettingSpecs.map(([company_id, target_id, status]) => ({
  company_id,
  target_id,
  status,
}));
const contactSettings: Row[] = contactSettingSpecs.map(([contact_id, target_id, status]) => ({
  contact_id,
  target_id,
  status,
}));

// ---------------------------------------------------------------- 取次メモ
type Purpose = "callback" | "notify" | "message";
type Caller =
  | { contact: number } // 登録済みの担当者に紐付け（相手情報は担当者からコピー）
  | { company: number } // 登録済みの会社のみに紐付け
  | { companyName?: string; name?: string; phone?: string }; // 未登録の相手

type MemoSpec = {
  id: number;
  caller: Caller;
  receivedAt: string;
  purpose: Purpose;
  addressee: number;
  handledAfterMin?: number; // 対処済みなら受電から何分後に対処したか
  handledBy?: string;
  message?: string;
  memo?: string;
  createdBy?: string;
  deletedAt?: string;
};

const RECEPTION = "uketsuke@example.test"; // 取次先に対応しない利用者（電話を受ける側）
const NEWCOMER = "shinjin@example.test";

const memoSpecs: MemoSpec[] = [
  // DP-15 用件3種 × 対処済み/未対処 × 登録済み/未登録 の12通り
  { id: 1, caller: { contact: 1 }, receivedAt: "2026-11-02T00:15:00Z", purpose: "callback", addressee: KIKUCHI },
  {
    id: 2,
    caller: { contact: 8 },
    receivedAt: "2026-11-02T01:30:00Z",
    purpose: "callback",
    addressee: KIKUCHI,
    handledAfterMin: 45,
  },
  {
    id: 3,
    caller: { companyName: "株式会社ことり企画", name: "野口 進", phone: "09000009001" },
    receivedAt: "2026-11-04T02:00:00Z",
    purpose: "callback",
    addressee: 1,
  },
  {
    id: 4,
    caller: { name: "大塚 茂", phone: "09000009002" },
    receivedAt: "2026-11-04T05:10:00Z",
    purpose: "callback",
    addressee: 3,
    handledAfterMin: 120,
  },
  {
    id: 5,
    caller: { company: 16 },
    receivedAt: "2026-11-05T00:40:00Z",
    purpose: "notify",
    addressee: KIKUCHI,
    memo: "会社のみ特定（担当者未登録）",
  },
  {
    id: 6,
    caller: { contact: 4 },
    receivedAt: "2026-11-05T03:20:00Z",
    purpose: "notify",
    addressee: 4,
    handledAfterMin: 30,
  },
  {
    id: 7,
    caller: { name: "名乗らなかった男性" },
    receivedAt: "2026-11-06T01:05:00Z",
    purpose: "notify",
    addressee: 3,
  },
  {
    id: 8,
    caller: { companyName: "株式会社ほたる電設" },
    receivedAt: "2026-11-06T06:45:00Z",
    purpose: "notify",
    addressee: 1,
    handledAfterMin: 60,
  },
  {
    id: 9,
    caller: { contact: 2 },
    receivedAt: "2026-11-09T00:30:00Z",
    purpose: "message",
    addressee: KIKUCHI,
    message: "来週の打ち合わせを火曜に変更したいとのこと",
  },
  {
    id: 10,
    caller: { contact: 9 },
    receivedAt: "2026-11-09T04:00:00Z",
    purpose: "message",
    addressee: 3,
    handledAfterMin: 90,
    message: "見積書を再送してほしい",
  },
  {
    id: 11,
    caller: { companyName: "株式会社ことり企画", name: "野口 進" },
    receivedAt: "2026-11-10T02:25:00Z",
    purpose: "message",
    addressee: 4,
    message: "資料を受け取ったとのこと",
  },
  {
    id: 12,
    caller: { phone: "09000009003" },
    receivedAt: "2026-11-10T07:50:00Z",
    purpose: "message",
    addressee: KIKUCHI,
    handledAfterMin: 15,
    message: "番号のみ。折り返し不要、また掛けるとのこと",
  },
];

// DP-16 菊地宛ての未対処メモが20件を超える（ページング確認）
const pagingCallers: Caller[] = [
  { contact: 10 },
  { contact: 11 },
  { contact: 12 },
  { contact: 13 },
  { contact: 14 },
  { contact: 15 },
  { contact: 16 },
  { contact: 17 },
  { contact: 18 },
  { contact: 19 },
  { contact: 21 },
  { contact: 35 },
  { contact: 36 },
  { contact: 37 },
  { contact: 38 },
  { companyName: "株式会社かもめ通商", name: "小西 亜紀", phone: "09000009004" },
  { companyName: "株式会社ひばり精工" },
  { contact: 43 }, // 後で削除された担当者への紐付け（紐付けは残る）
  { company: 28 }, // 後で削除された会社への紐付け
];
const purposes: Purpose[] = ["callback", "notify", "message"];
pagingCallers.forEach((caller, i) => {
  const day = 11 + Math.floor(i / 2); // 11/11〜11/20
  const hour = (i * 3) % 9; // JST 9時〜17時台
  const minute = (i * 7) % 60;
  const purpose = purposes[i % 3] as Purpose;
  memoSpecs.push({
    id: 13 + i,
    caller,
    receivedAt: `2026-11-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`,
    purpose,
    addressee: KIKUCHI,
    message: purpose === "message" ? `伝言 ${13 + i}: 折り返しは不要とのこと` : undefined,
    createdBy: i % 2 === 0 ? RECEPTION : NEWCOMER,
  });
});

memoSpecs.push(
  // DP-21 受電日時のバリエーション（年末・月末・JSTで日付をまたぐ・同じ日時）
  {
    id: 32,
    caller: { contact: 39 },
    receivedAt: "2025-12-31T14:30:00Z",
    purpose: "notify",
    addressee: 1,
    memo: "JST 12/31 23:30",
  },
  {
    id: 33,
    caller: { contact: 40 },
    receivedAt: "2025-12-31T15:10:00Z",
    purpose: "notify",
    addressee: 3,
    memo: "JST 1/1 0:10（UTCでは12/31）",
  },
  {
    id: 34,
    caller: { contact: 41 },
    receivedAt: "2026-10-31T14:59:00Z",
    purpose: "callback",
    addressee: 4,
    memo: "JST 10/31 23:59",
  },
  {
    id: 35,
    caller: { contact: 42 },
    receivedAt: "2026-10-31T15:00:00Z",
    purpose: "notify",
    addressee: 1, // 木村宛てを「未対処3件・対処済み1件」にするため社長宛て（AC-DEL-15）
    handledAfterMin: 600,
    memo: "JST 11/1 0:00（UTCでは10/31）",
  },
  // DP-22 削除済みの取次先（佐野）宛て
  { id: 36, caller: { contact: 22 }, receivedAt: "2026-11-06T02:00:00Z", purpose: "callback", addressee: 5 },
  {
    id: 37,
    caller: { contact: 23 },
    receivedAt: "2026-11-07T03:00:00Z",
    purpose: "notify",
    addressee: 5,
    handledAfterMin: 30,
  },
  // DP-21 同じ日時の複数メモ
  { id: 38, caller: { contact: 24 }, receivedAt: "2026-11-20T01:00:00Z", purpose: "notify", addressee: 3 },
  { id: 39, caller: { contact: 25 }, receivedAt: "2026-11-20T01:00:00Z", purpose: "notify", addressee: 1 },
  // DP-13 伝言・メモが上限ちょうど（1,000文字）、改行・記号・HTMLタグ風・引用符
  {
    id: 40,
    caller: { contact: 38 },
    receivedAt: "2026-11-21T02:10:00Z",
    purpose: "message",
    addressee: KIKUCHI,
    handledAfterMin: 240,
    message: fixedLength("長文の伝言です。", 1000),
    memo: LONG_MEMO,
  },
  {
    id: 41,
    caller: { contact: 39 },
    receivedAt: "2026-11-24T00:20:00Z",
    purpose: "message",
    addressee: 4,
    message: TRICKY_MEMO,
  },
  // DP-14 削除済みの取次メモ
  {
    id: 42,
    caller: { contact: 26 },
    receivedAt: "2026-11-16T04:00:00Z",
    purpose: "notify",
    addressee: KIKUCHI,
    deletedAt: "2026-11-17T00:00:00Z",
    memo: "削除済み（未対処のまま削除）",
  },
  {
    id: 43,
    caller: { contact: 27 },
    receivedAt: "2026-11-17T05:00:00Z",
    purpose: "callback",
    addressee: 3,
    handledAfterMin: 20,
    deletedAt: "2026-11-18T00:00:00Z",
    memo: "削除済み（対処済み）",
  },
);

const callMemos: Row[] = memoSpecs.map((m) => {
  let companyName: string | null = null;
  let name: string | null = null;
  let phone: string | null = null;
  let linkedContact: number | null = null;
  let linkedCompany: number | null = null;
  if ("contact" in m.caller) {
    const ct = must(contactById.get(m.caller.contact));
    const co = must(companyById.get(ct.company_id as number));
    companyName = co.name as string | null;
    name = ct.name as string | null;
    phone = ct.phone as string;
    linkedContact = m.caller.contact;
  } else if ("company" in m.caller) {
    const co = must(companyById.get(m.caller.company));
    companyName = co.name as string | null;
    phone = co.phone as string | null;
    linkedCompany = m.caller.company;
  } else {
    companyName = m.caller.companyName ?? null;
    name = m.caller.name ?? null;
    phone = m.caller.phone ?? null;
  }
  const handledAt = m.handledAfterMin === undefined ? null : addMinutes(m.receivedAt, m.handledAfterMin);
  const handledBy = handledAt ? (m.handledBy ?? targetEmail.get(m.addressee) ?? RECEPTION) : null;
  return {
    id: m.id,
    caller_company_name: companyName,
    caller_name: name,
    caller_phone: phone,
    received_at: m.receivedAt,
    purpose: m.purpose,
    message: m.message ?? null,
    memo: m.memo ?? null,
    addressee_id: m.addressee,
    linked_contact_id: linkedContact,
    linked_company_id: linkedCompany,
    handled_at: handledAt,
    handled_by: handledBy,
    created_by: m.createdBy ?? RECEPTION,
    deleted_at: m.deletedAt ?? null,
  };
});

// ---------------------------------------------------------------- ログインユーザー（DP-19、DBには入れない）
const loginUsers: Row[] = [
  { email: "kikuchi@example.test", transfer_target_id: 2, note: "取次先「菊地」に対応" },
  { email: "masuoka@example.test", transfer_target_id: 3, note: "取次先「益岡」に対応" },
  { email: "kimura@example.test", transfer_target_id: 4, note: "取次先「木村」に対応" },
  {
    email: "sano@example.test",
    transfer_target_id: 5,
    note: "削除済みの取次先「佐野」のメールアドレス（自分宛ては表示されない）",
  },
  { email: "uketsuke@example.test", transfer_target_id: null, note: "取次先に対応しない（電話を受ける側）" },
  { email: "shinjin@example.test", transfer_target_id: null, note: "取次先に対応しない（電話を受ける側・新人）" },
];

// ---------------------------------------------------------------- 検証
validate();

// ---------------------------------------------------------------- 出力
mkdirSync(JA_DIR, { recursive: true });
// [英語のファイル名, 日本語のファイル名, データ]
const files: [string, string, Row[]][] = [
  ["transfer_targets.csv", "取次先.csv", transferTargets],
  ["companies.csv", "会社.csv", companies],
  ["contacts.csv", "担当者.csv", contacts],
  ["company_transfer_settings.csv", "取次設定_会社単位.csv", companySettings],
  ["contact_transfer_settings.csv", "取次設定_担当者単位.csv", contactSettings],
  ["call_memos.csv", "取次メモ.csv", callMemos],
  ["login_users.csv", "ログインユーザー.csv", loginUsers],
];
for (const [file, jaFile, rows] of files) {
  const csv = toCsv(rows);
  writeFileSync(join(OUT_DIR, file), csv);
  writeFileSync(join(JA_DIR, jaFile), csv);
  console.log(`${join(OUT_DIR, file)} / ${jaFile}: ${rows.length}件`);
}

// ---------------------------------------------------------------- 補助関数
function fixedLength(unit: string, length: number) {
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
}

function addMinutes(iso: string, minutes: number) {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("参照先が見つかりません");
  return value;
}

function toCsv(rows: Row[]) {
  const header = Object.keys(rows[0] ?? {});
  const lines = [header.join(","), ...rows.map((r) => header.map((h) => csvCell(r[h] ?? null)).join(","))];
  return `${lines.join("\r\n")}\r\n`;
}

function csvCell(value: Cell) {
  if (value === null) return ""; // 空欄 = 未入力（NULL）
  const s = String(value);
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function validate() {
  const errors: string[] = [];
  const check = (ok: boolean, msg: string) => ok || errors.push(msg);
  const phoneOk = (p: Cell) => p === null || /^[0-9]{1,15}$/.test(String(p));
  const active = (r: Row) => r.deleted_at === null;
  const now = "2026-11-25T00:00:00Z";

  check(companies.filter(active).length >= 20, "有効な会社が20件未満");
  check(contacts.length >= 40, "担当者が40件未満");
  check(callMemos.length >= 30, "取次メモが30件未満");
  check(companies.filter((r) => !active(r)).length >= 2, "削除済みの会社が2件未満");
  check(contacts.filter((r) => !active(r)).length >= 3, "削除済みの担当者が3件未満");
  check(callMemos.filter((r) => !active(r)).length >= 2, "削除済みの取次メモが2件未満");
  const kikuchiOpen = callMemos.filter((m) => m.addressee_id === KIKUCHI && m.handled_at === null && active(m));
  check(kikuchiOpen.length > 20, "菊地宛ての未対処メモが20件以下");

  // 受け入れ条件の前提に近いデータ（手動確認用）
  const kimura = callMemos.filter((m) => m.addressee_id === 4 && active(m));
  check(
    kimura.filter((m) => m.handled_at === null).length === 3 &&
      kimura.filter((m) => m.handled_at !== null).length === 1,
    "AC-DEL-15: 木村宛てが未対処3件・対処済み1件ではない",
  );
  const companyKikuchi = (companyId: Cell) =>
    companySettings.find((s) => s.company_id === companyId && s.target_id === KIKUCHI)?.status ?? "unset";
  const contactKikuchi = (contactId: Cell) =>
    contactSettings.find((s) => s.contact_id === contactId && s.target_id === KIKUCHI)?.status ?? "unset";
  check(
    contacts.some((c) => active(c) && companyKikuchi(c.company_id) === "block" && contactKikuchi(c.id) === "connect"),
    "AC-RULE-10: 会社 菊地つながない × 担当者 菊地つなぐ の組がない",
  );
  check(
    companies.some((co) => {
      const members = contacts.filter((c) => c.company_id === co.id && active(c));
      const connects = members.filter((c) => contactKikuchi(c.id) === "connect").length;
      return active(co) && members.length === 3 && connects === 1;
    }),
    "AC-RULE-14: 有効な担当者3名のうち1名だけ菊地つなぐ会社がない",
  );
  check(
    companies.some((c) => active(c) && String(c.name ?? "").includes("<script>")),
    "AC-NFR-02: 会社名にHTMLタグ風の文字列がない",
  );

  for (const c of companies) {
    check(phoneOk(c.phone), `会社${c.id}: 電話番号の形式`);
    check(String(c.name ?? "").length <= 100 && String(c.memo ?? "").length <= 1000, `会社${c.id}: 文字数`);
  }
  for (const c of contacts) {
    check(c.phone !== null && phoneOk(c.phone), `担当者${c.id}: 電話番号`);
    check(String(c.name ?? "").length <= 50, `担当者${c.id}: 文字数`);
    const co = must(companyById.get(c.company_id as number));
    // 連動削除: 削除済みの会社の担当者は、会社と同じ日時か、それより前に個別削除されている
    if (co.deleted_at)
      check(c.deleted_at !== null && String(c.deleted_at) <= String(co.deleted_at), `担当者${c.id}: 会社の削除`);
  }
  // 担当者の重複（登録不可）: 同じ会社・有効・(氏名またはよみがなが一致)かつ電話番号が一致
  const norm = (s: Cell) => (s === null ? null : String(s).normalize("NFKC").replace(/\s/g, ""));
  for (const a of contacts.filter(active)) {
    for (const b of contacts.filter(active)) {
      if ((a.id as number) >= (b.id as number) || a.company_id !== b.company_id || a.phone !== b.phone) continue;
      const nameHit = a.name !== null && norm(a.name) === norm(b.name);
      check(!(nameHit || norm(a.name_kana) === norm(b.name_kana)), `担当者${a.id}と${b.id}: 登録不可の重複`);
    }
  }
  for (const m of callMemos) {
    check(
      m.caller_company_name !== null || m.caller_name !== null || m.caller_phone !== null,
      `メモ${m.id}: 相手情報なし`,
    );
    check(m.purpose !== "callback" || m.caller_phone !== null, `メモ${m.id}: 折り返し希望で電話番号なし`);
    check(m.purpose !== "message" || m.message !== null, `メモ${m.id}: 伝言希望で伝言なし`);
    check(m.linked_contact_id === null || m.linked_company_id === null, `メモ${m.id}: 紐付けが2つ`);
    check(phoneOk(m.caller_phone), `メモ${m.id}: 電話番号の形式`);
    check(String(m.received_at) < now && /:00Z$/.test(String(m.received_at)), `メモ${m.id}: 受電日時`);
    check(String(m.message ?? "").length <= 1000 && String(m.memo ?? "").length <= 1000, `メモ${m.id}: 文字数`);
  }
  const ids = callMemos.map((m) => m.id);
  check(new Set(ids).size === ids.length, "取次メモのIDが重複");
  if (errors.length > 0) throw new Error(`ダミーデータの検証に失敗:\n${errors.join("\n")}`);
}
