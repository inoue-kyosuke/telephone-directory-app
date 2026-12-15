// S-02〜S-08 の画面モック（仮データ = seed/common の共通ダミーデータ）

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.tsx";
import { mockDataSourceFor } from "../src/data/mock.ts";

// 画面のデータ源は D1 版に切り替えたが、D1 版で未実装の画面は仮データ版で確かめる
const app = createApp(mockDataSourceFor);

const BASE = "http://localhost:8787";
const localEnv = (user: string) => ({ ...env, ENVIRONMENT: "local", DEV_USER_EMAIL: user });

type Opts = { user?: string; mock?: string; htmx?: boolean };

function headers({ mock, htmx }: Opts): Record<string, string> {
  return {
    Origin: BASE,
    ...(mock ? { Cookie: `_mock=${mock}` } : {}),
    ...(htmx ? { "HX-Request": "true" } : {}),
  };
}

function get(path: string, opts: Opts = {}) {
  return app.request(`${BASE}${path}`, { headers: headers(opts) }, localEnv(opts.user ?? "uketsuke@example.test"));
}

function post(path: string, form: Record<string, string>, opts: Opts = {}) {
  return app.request(
    `${BASE}${path}`,
    { method: "POST", body: new URLSearchParams(form), headers: headers(opts) },
    localEnv(opts.user ?? "uketsuke@example.test"),
  );
}

describe("S-02 会社詳細・S-03 担当者詳細", () => {
  it("会社詳細に会社情報・会社の取次設定・所属する担当者を出す", async () => {
    const res = await get("/companies/29");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("株式会社ことのはデザイン");
    expect(html).toContain("会社の取次設定");
    expect(html).toContain("宮本 健一");
    // 表示の段階には状態を変えるコントロールがない（AC-RULE-04）
    expect(html).not.toContain('name="after_');
  });

  it("担当者詳細に担当者の設定と会社の設定（参照）の両方を出す（AC-RULE-17）", async () => {
    const html = await (await get("/contacts/49")).text();
    expect(html).toContain("担当者の取次設定");
    expect(html).toContain("会社の設定（参照）");
    expect(html).toContain("優先");
  });

  it("削除済みの会社は「対象が見つかりません」", async () => {
    const res = await get("/companies/27");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("対象が見つかりません");
  });
});

describe("取次設定の変更（S-02・S-03 の中）", () => {
  it("変更 → 確認 → 確定の順に進み、確認に変更前→変更後と影響人数を出す（AC-RULE-02・AC-RULE-14）", async () => {
    const edit = await (await get("/companies/30/transfer-settings/edit", { htmx: true })).text();
    expect(edit).toContain('name="after_2"');

    const form = {
      before_1: "unset",
      after_1: "unset",
      before_2: "unset",
      after_2: "block",
      before_3: "unset",
      after_3: "unset",
      before_4: "unset",
      after_4: "unset",
    };
    const confirm = await (await post("/companies/30/transfer-settings/confirm", form, { htmx: true })).text();
    expect(confirm).toContain("次のとおり変更します");
    expect(confirm).toContain("この変更で「優先」の対象が変わる担当者: 2人");

    const saved = await (await post("/companies/30/transfer-settings", form, { htmx: true })).text();
    expect(saved).toContain("取次設定を変更しました");
  });

  it("確認を表示した後に他の人が変えていたら保存しない（AC-CONC-03）", async () => {
    // 会社1の菊地は「つながない」なので、変更前を「未設定」として送ると競合
    const form = { before_1: "connect", after_1: "connect", before_2: "unset", after_2: "connect" };
    const html = await (
      await post(
        "/companies/1/transfer-settings",
        { ...form, before_3: "unset", after_3: "unset", before_4: "unset", after_4: "unset" },
        { htmx: true },
      )
    ).text();
    expect(html).toContain("他の人が先に更新しました");
  });

  it("変更がなければ確認に進まない", async () => {
    const same = { before_1: "unset", after_1: "unset", before_2: "unset", after_2: "unset" };
    const unchanged = { ...same, before_3: "unset", after_3: "unset", before_4: "unset", after_4: "unset" };
    const html = await (await post("/contacts/1/transfer-settings/confirm", unchanged, { htmx: true })).text();
    expect(html).toContain("変更する取次先がありません");
  });
});

describe("S-04 会社・担当者の登録/編集", () => {
  it("該当なしから来たら検索語を引き継ぐ", async () => {
    const html = await (await get(`/companies/new?q=${encodeURIComponent("ないない")}`)).text();
    expect(html).toContain('value="ないない"');
  });

  it("入力エラーは項目の近くに出し、入力値を保持する（AC-CO-02）", async () => {
    const res = await post("/companies", { name: "テスト商事", name_kana: "", request_token: "t1" });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain("よみがなを入力してください");
    expect(html).toContain('value="テスト商事"');
  });

  it("重複は警告し、「別の会社として登録する」を確認したら保存する（AC-CO-06）", async () => {
    const form = { name: "株式会社みらい求人", name_kana: "みらいきゅうじん", request_token: "t2" };
    const warned = await post("/companies", form);
    expect(await warned.text()).toContain("別の会社として登録する");
    const saved = await post("/companies", { ...form, confirm_duplicate: "1" });
    expect(saved.status).toBe(303);
    expect(saved.headers.get("Location")).toMatch(/^\/companies\/\d+\?done=created$/);
  });

  it("同じ会社に同じ氏名・電話番号の担当者は登録しない（AC-CT-09）", async () => {
    const html = await (
      await post("/contacts", { company_id: "1", name: "佐藤美咲", name_kana: "さとう みさき", phone: "09000000001" })
    ).text();
    expect(html).toContain("同じ会社に同じ氏名・電話番号の担当者が登録済みです");
  });

  it("所属会社を変えるときは変更前後の会社名を確認する（AC-CT-13）", async () => {
    const html = await (
      await post("/contacts/1", {
        version: "1",
        company_id: "2",
        name: "佐藤 美咲",
        name_kana: "さとう みさき",
        phone: "09000000001",
      })
    ).text();
    expect(html).toContain("所属会社の変更を確認");
    expect(html).toContain("株式会社みらい求人");
    expect(html).toContain("株式会社ひかりキャリア");
  });

  it("編集画面を開いた後に他の人が更新していたら保存しない（AC-CONC-01）", async () => {
    const res = await post("/companies/1", { version: "1", name_kana: "みらいきゅうじん" }, { mock: "conflict" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("他の人が先に更新しました。画面を読み込み直してください");
  });
});

describe("S-05 取次メモ一覧", () => {
  it("取次先に対応するユーザーは、宛先=自分・未対処のみで開く（AC-MEMO-21）", async () => {
    const html = await (await get("/memos", { user: "kikuchi@example.test" })).text();
    expect(html).toMatch(/<option value="2" selected="">菊地（自分）/);
    expect(html).not.toContain('宛先: <span class="font-bold">益岡');
  });

  it("0件なら「未対処の取次メモはありません」", async () => {
    const html = await (await get("/memos", { mock: "empty" })).text();
    expect(html).toContain("未対処の取次メモはありません");
  });

  it("対処済みの切り替えは、その行だけを返す（AC-MEMO-12）", async () => {
    const html = await (
      await post("/memos/1/handled", { version: "1", handled: "1" }, { user: "kikuchi@example.test", htmx: true })
    ).text();
    expect(html).toContain('id="memo-1"');
    expect(html).toContain("未対処に戻す");
    expect(html).toContain("kikuchi@example.test");
  });

  it("切り替えが競合したら、最新の状態とメッセージを出す（AC-CONC-04）", async () => {
    const html = await (
      await post("/memos/1/handled", { version: "1", handled: "1" }, { htmx: true, mock: "conflict" })
    ).text();
    expect(html).toContain("他の人が先に更新しました");
    expect(html).toContain("未対処に戻す");
  });
});

describe("S-06 取次メモの登録/編集", () => {
  it("担当者から作成すると、相手を自動入力して紐付ける", async () => {
    const html = await (await get("/memos/new?contact_id=1")).text();
    expect(html).toContain('value="佐藤 美咲"');
    expect(html).toContain('name="linked_contact_id" value="1"');
    // 用件は3つだけ（AC-MEMO-04）
    expect(html.match(/name="purpose"/g)).toHaveLength(3);
  });

  it("電話番号が複数の担当者に一致したら、すべて候補に出す（AC-MEMO-09）", async () => {
    const html = await (await get("/memos/candidates?caller_phone=090-0000-0032", { htmx: true })).text();
    expect(html).toContain("森 正樹");
    expect(html).toContain("池田 理恵");
  });

  it("候補を選ぶと相手の欄を自動入力に差し替える", async () => {
    const html = await (await get("/memos/caller-fields?link=contact:32", { htmx: true })).text();
    expect(html).toContain('value="森 正樹"');
    expect(html).toContain("紐付けを外す");
  });

  it("入力エラーなら保存せず、エラーを出す", async () => {
    const res = await post("/memos", { caller_company_name: "テスト商事", received_at: "2026-11-01 10:00" });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain("用件を選択してください");
    expect(html).toContain("宛先を選択してください");
  });

  it("保存したら一覧へ戻る", async () => {
    const res = await post("/memos", {
      caller_company_name: "テスト商事",
      received_at: "2026-11-01 10:00",
      purpose: "notify",
      addressee_id: "2",
      request_token: "t3",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/memos?done=created");
  });

  it("削除済みの取次先が宛先のメモは、その宛先も選択肢に残す（AC-MEMO-37）", async () => {
    const list = await (await get("/memos?addressee=5&handled=all")).text();
    const id = list.match(/id="memo-(\d+)"/)?.[1];
    expect(id).toBeDefined();
    const html = await (await get(`/memos/${id}/edit`)).text();
    expect(html).toContain("佐野（削除済み）");
  });
});

describe("S-07 削除の確認", () => {
  it("会社の削除は、所属する担当者の人数を出し、会社名の入力を求める（AC-DEL-01・AC-DEL-14）", async () => {
    const page = await (await get("/companies/30/delete")).text();
    expect(page).toContain("所属する担当者 3 名も削除されます");

    const wrong = await post("/companies/30/delete", { version: "1", confirm_text: "株式会社" });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain("入力が一致しません");

    const ok = await post("/companies/30/delete", { version: "1", confirm_text: "株式会社あかね精機" });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("Location")).toBe("/?done=deleted");
  });

  it("取次メモ・取次先は「削除」の入力を求める（AC-DEL-13）", async () => {
    const wrong = await post("/memos/1/delete", { version: "1", confirm_text: "けす" });
    expect(await wrong.text()).toContain("入力が一致しません");
    const ok = await post("/memos/1/delete", { version: "1", confirm_text: "削除" });
    expect(ok.headers.get("Location")).toBe("/memos?done=deleted");
  });
});

describe("S-08 取次先一覧", () => {
  it("有効な取次先だけを出す", async () => {
    const html = await (await get("/targets")).text();
    for (const name of ["社長", "菊地", "益岡", "木村"]) expect(html).toContain(name);
    expect(html).not.toContain("佐野");
  });

  it("取次先の削除確認に、未対処の取次メモの件数を出す（AC-DEL-15）", async () => {
    const html = await (await get("/targets/4/delete")).text();
    expect(html).toMatch(/未対処の取次メモが \d+ 件あります/);
  });
});

describe("モックの状態の切り替え", () => {
  it("?_mock=notfound で「対象が見つかりません」になり、Cookie に残る", async () => {
    const res = await get("/companies/1?_mock=notfound");
    expect(res.status).toBe(404);
    expect(res.headers.get("Set-Cookie")).toContain("_mock=notfound");
  });
});
