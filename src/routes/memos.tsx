// 取次メモ: S-05 一覧、S-06 登録/編集、S-07 削除の確認、対処済みの切り替え、相手の候補（htmx）

import { type Context, Hono } from "hono";
import { nowIsoMinute, toJstInputValue } from "../domain/format.ts";
import { confirmMatches, type MemoField, one, PURPOSES, type RawForm, validateMemo } from "../domain/forms.ts";
import type { Addressee, LinkedParty, MemoDetail, MemoFilter } from "../domain/types.ts";
import type { AppEnv } from "../types.ts";
import { DeleteConfirmPage } from "../views/pages/DeleteConfirmPage.tsx";
import {
  CallerCandidates,
  CallerFields,
  MemoFormPage,
  type MemoFormProps,
  type MemoValues,
} from "../views/pages/MemoFormPage.tsx";
import { MemoListPage, MemoRow } from "../views/pages/MemoListPage.tsx";
import {
  idParam,
  isHtmx,
  newRequestToken,
  readForm,
  redirectDone,
  renderNotFound,
  renderPage,
  toInt,
} from "./render.tsx";

export const memos = new Hono<AppEnv>();

const VALUE_FIELDS: (keyof MemoValues)[] = [
  "caller_company_name",
  "caller_name",
  "caller_phone",
  "received_at",
  "purpose",
  "message",
  "memo",
  "addressee_id",
];

function echo(raw: Record<string, unknown>): MemoValues {
  return Object.fromEntries(
    VALUE_FIELDS.map((f) => [f, typeof raw[f] === "string" ? (raw[f] as string) : ""]),
  ) as MemoValues;
}

/** 宛先の選択肢: 有効な取次先。編集中のメモの宛先が削除済みなら、それも残す（宛先を変えずに保存できる） */
async function addresseeOptions(c: Context<AppEnv>, current: Addressee | null): Promise<Addressee[]> {
  const active = await c.var.data.listAddressees(false);
  return current?.deleted ? [...active, current] : active;
}

type FormBase = Omit<MemoFormProps, "addressees" | "errors" | "candidates" | "maxReceivedAt">;

async function renderForm(
  c: Context<AppEnv>,
  props: FormBase & Partial<Pick<MemoFormProps, "errors" | "candidates">>,
  status: 200 | 409 | 422 = 200,
) {
  const addressees = await addresseeOptions(c, props.detail?.addressee ?? null);
  return renderPage(
    c,
    props.mode === "new" ? "取次メモを作成" : "取次メモを編集",
    "memos",
    <MemoFormPage
      errors={{}}
      candidates={[]}
      {...props}
      addressees={addressees}
      maxReceivedAt={toJstInputValue(nowIsoMinute())}
    />,
    status,
  );
}

/** フォームで送られた紐付けを、表示用の紐付け先に戻す */
async function linkedFromForm(c: Context<AppEnv>, raw: RawForm): Promise<LinkedParty | null> {
  const contactId = toInt(one(raw, "linked_contact_id"));
  if (contactId !== null) return (await c.var.data.getCallerPrefill("contact", contactId))?.linked ?? null;
  const companyId = toInt(one(raw, "linked_company_id"));
  if (companyId !== null) return (await c.var.data.getCallerPrefill("company", companyId))?.linked ?? null;
  return null;
}

// ---------------------------------------------------------------- 一覧

memos.get("/memos", async (c) => {
  const header = await c.var.data.getHeader(c.var.userEmail);
  const addresseeParam = c.req.query("addressee");
  const handledParam = c.req.query("handled");
  const purposeParam = c.req.query("purpose");
  // 初期表示: 取次先に対応するユーザーは宛先=自分、それ以外はすべて。未対処のみ（仕様書 5.6.2）
  const filter: MemoFilter = {
    addressee:
      addresseeParam === "all"
        ? "all"
        : (toInt(addresseeParam) ?? (addresseeParam ? "all" : (header.myTarget?.id ?? "all"))),
    handled: handledParam === "handled" || handledParam === "all" ? handledParam : "unhandled",
    purpose: PURPOSES.find((p) => p === purposeParam) ?? null,
    keyword: c.req.query("keyword") ?? "",
  };
  const page = await c.var.data.listMemos(filter, toInt(c.req.query("page")) ?? 1);
  const addressees = await c.var.data.listAddressees(true);
  return renderPage(
    c,
    "取次メモ",
    "memos",
    <MemoListPage filter={filter} addressees={addressees} me={header.myTarget} page={page} />,
  );
});

// ---------------------------------------------------------------- 対処済みの切り替え

memos.post("/memos/:id{[0-9]+}/handled", async (c) => {
  const id = idParam(c);
  if (id === null) return renderNotFound(c, "memos");
  const raw = await readForm(c);
  const result = await c.var.data.setMemoHandled(
    id,
    toInt(one(raw, "version")) ?? 0,
    one(raw, "handled") === "1",
    c.var.userEmail,
  );
  // 一覧から（htmx）: その行だけを返す。競合のときは最新の状態とメッセージを出す（AC-CONC-04）
  if (isHtmx(c)) {
    if (!result.item)
      return c.html(
        <li id={`memo-${id}`} class="text-error">
          対象が見つかりません
        </li>,
      );
    return c.html(<MemoRow item={result.item} message={result.ok ? undefined : result.reason} />);
  }
  // 編集画面から: 編集画面へ戻る
  if (!result.ok && result.reason === "notfound") return renderNotFound(c, "memos");
  return c.redirect(`/memos/${id}/edit?done=saved`, 303);
});

// ---------------------------------------------------------------- 相手の候補・自動入力（htmx の部分 HTML）

memos.get("/memos/candidates", async (c) => {
  const q = c.req.query();
  const phone = (q.caller_phone ?? "").normalize("NFKC").replace(/[\s\-‐－]/g, "");
  const candidates = await c.var.data.findCallerCandidates({
    company_name: q.caller_company_name?.trim() || null,
    name: q.caller_name?.trim() || null,
    phone: /^[0-9]+$/.test(phone) ? phone : null,
  });
  return c.html(<CallerCandidates candidates={candidates} />);
});

memos.get("/memos/caller-fields", async (c) => {
  const q = c.req.query();
  const link = q.link?.match(/^(contact|company):([1-9][0-9]*)$/);
  if (link) {
    const prefill = await c.var.data.getCallerPrefill(link[1] as "contact" | "company", Number(link[2]));
    if (prefill) {
      return c.html(<CallerFields values={prefill} linked={prefill.linked} candidates={[]} />);
    }
  }
  // 紐付けを外す（入力済みの相手情報はそのまま残す）
  return c.html(<CallerFields values={echo(q)} linked={null} candidates={[]} />);
});

// ---------------------------------------------------------------- 登録

memos.get("/memos/new", async (c) => {
  const values: MemoValues = { received_at: toJstInputValue(nowIsoMinute()) };
  let linked: LinkedParty | null = null;
  // 検索結果・詳細から「取次メモを作成」: その相手を自動入力して紐付ける
  const contactId = toInt(c.req.query("contact_id"));
  const companyId = toInt(c.req.query("company_id"));
  const prefill =
    contactId !== null
      ? await c.var.data.getCallerPrefill("contact", contactId)
      : companyId !== null
        ? await c.var.data.getCallerPrefill("company", companyId)
        : null;
  if (prefill) {
    values.caller_company_name = prefill.caller_company_name;
    values.caller_name = prefill.caller_name;
    values.caller_phone = prefill.caller_phone;
    linked = prefill.linked;
  }
  return renderForm(c, { mode: "new", values, linked, version: null, requestToken: newRequestToken(), detail: null });
});

memos.post("/memos", async (c) => {
  const raw = await readForm(c);
  const requestToken = one(raw, "request_token") || newRequestToken();
  const base: FormBase = {
    mode: "new",
    values: echo(raw),
    linked: await linkedFromForm(c, raw),
    version: null,
    requestToken,
    detail: null,
  };
  const result = validateMemo(raw, new Date());
  if (!result.ok) return renderForm(c, { ...base, errors: result.errors }, 422);

  const saved = await c.var.data.createMemo(result.value, requestToken, c.var.userEmail);
  if (!saved.ok) {
    return renderForm(
      c,
      { ...base, conflict: saved.reason === "conflict", notFound: saved.reason === "notfound" },
      409,
    );
  }
  return redirectDone(c, "/memos", "created");
});

// ---------------------------------------------------------------- 編集

function valuesOf(detail: MemoDetail): MemoValues {
  const { memo } = detail;
  return {
    caller_company_name: memo.caller_company_name,
    caller_name: memo.caller_name,
    caller_phone: memo.caller_phone,
    received_at: toJstInputValue(memo.received_at),
    purpose: memo.purpose,
    message: memo.message,
    memo: memo.memo,
    addressee_id: String(memo.addressee_id),
  };
}

memos.get("/memos/:id{[0-9]+}/edit", async (c) => {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getMemo(id);
  if (!detail) return renderNotFound(c, "memos");
  return renderForm(c, {
    mode: "edit",
    values: valuesOf(detail),
    linked: detail.linked,
    version: detail.memo.version,
    requestToken: null,
    detail,
  });
});

memos.post("/memos/:id{[0-9]+}", async (c) => {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getMemo(id);
  if (id === null || !detail) return renderNotFound(c, "memos");
  const raw = await readForm(c);
  const version = toInt(one(raw, "version")) ?? 0;
  const base: FormBase = {
    mode: "edit",
    values: echo(raw),
    // 紐付け先が削除済みでも、紐付けはそのまま残す（AC-MEMO-34）
    linked: (await linkedFromForm(c, raw)) ?? (sameLink(raw, detail.linked) ? detail.linked : null),
    version,
    requestToken: null,
    detail,
  };
  const result = validateMemo(raw, new Date());
  if (!result.ok) return renderForm(c, { ...base, errors: result.errors as Partial<Record<MemoField, string>> }, 422);

  const saved = await c.var.data.updateMemo(id, version, result.value, c.var.userEmail);
  if (!saved.ok) {
    return renderForm(
      c,
      { ...base, conflict: saved.reason === "conflict", notFound: saved.reason === "notfound" },
      409,
    );
  }
  return redirectDone(c, `/memos/${id}/edit`, "saved");
});

function sameLink(raw: RawForm, linked: LinkedParty | null): boolean {
  if (!linked) return false;
  const key = linked.kind === "contact" ? "linked_contact_id" : "linked_company_id";
  return one(raw, key) === String(linked.id);
}

// ---------------------------------------------------------------- 削除

async function deletePage(c: Context<AppEnv>, opts: { inputValue?: string; mismatch?: boolean; conflict?: boolean }) {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getMemo(id);
  if (!detail) return renderNotFound(c, "memos");
  const { memo } = detail;
  const caller = [memo.caller_company_name, memo.caller_name].filter(Boolean).join(" ") || memo.caller_phone || "";
  return renderPage(
    c,
    "取次メモを削除",
    "memos",
    <DeleteConfirmPage
      kindLabel="取次メモ"
      targetName={`${caller} からの取次メモ（宛先: ${detail.addressee.display_name}）`}
      expected="削除"
      notes={memo.handled_at === null ? ["この取次メモはまだ未対処です"] : []}
      action={`/memos/${memo.id}/delete`}
      version={memo.version}
      cancelHref={`/memos/${memo.id}/edit`}
      {...opts}
    />,
    opts.mismatch || opts.conflict ? 422 : 200,
  );
}

memos.get("/memos/:id{[0-9]+}/delete", (c) => deletePage(c, {}));

memos.post("/memos/:id{[0-9]+}/delete", async (c) => {
  const id = idParam(c);
  if (id === null) return renderNotFound(c, "memos");
  const raw = await readForm(c);
  const input = one(raw, "confirm_text") ?? "";
  if (!confirmMatches(input, "削除")) return deletePage(c, { inputValue: input, mismatch: true });

  const result = await c.var.data.deleteMemo(id, toInt(one(raw, "version")) ?? 0, c.var.userEmail);
  if (!result.ok) {
    if (result.reason === "notfound") return renderNotFound(c, "memos");
    return deletePage(c, { inputValue: input, conflict: true });
  }
  return redirectDone(c, "/memos", "deleted");
});
