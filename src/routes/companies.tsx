// 会社: S-02 詳細、S-04 登録/編集、S-07 削除の確認、取次設定の変更

import { type Context, Hono } from "hono";
import { displayName } from "../domain/format.ts";
import { type CompanyField, confirmMatches, one, type RawForm, validateCompany } from "../domain/forms.ts";
import { parseSearchTerm } from "../domain/search.ts";
import type { AppEnv } from "../types.ts";
import { CompanyDetailPage } from "../views/pages/CompanyDetailPage.tsx";
import { CompanyFormPage, type CompanyFormProps } from "../views/pages/CompanyFormPage.tsx";
import { DeleteConfirmPage } from "../views/pages/DeleteConfirmPage.tsx";
import { idParam, newRequestToken, readForm, redirectDone, renderNotFound, renderPage, toInt } from "./render.tsx";
import { registerTransferSettingRoutes } from "./transfer-settings.tsx";

export const companies = new Hono<AppEnv>();

const FIELDS: CompanyField[] = ["name", "name_kana", "phone", "memo"];

/** 入力し直すときに、送られた値をそのまま戻す */
function echo(raw: RawForm): Partial<Record<CompanyField, string>> {
  return Object.fromEntries(FIELDS.map((f) => [f, one(raw, f) ?? ""]));
}

function renderForm(c: Context<AppEnv>, props: CompanyFormProps, status: 200 | 409 | 422 = 200) {
  return renderPage(
    c,
    props.mode === "new" ? "会社を登録" : "会社を編集",
    null,
    <CompanyFormPage {...props} />,
    status,
  );
}

// ---------------------------------------------------------------- 登録

companies.get("/companies/new", async (c) => {
  const values: Partial<Record<CompanyField, string | null>> = {};
  // 検索の「該当なし」から: 検索語を引き継ぐ（数字なら電話番号、かなだけならよみがな、それ以外は会社名）
  const q = c.req.query("q");
  if (q) {
    const parsed = parseSearchTerm(q);
    if (parsed.ok && parsed.term.kind === "digits") values.phone = parsed.term.digits;
    else if (/^[ぁ-ゖァ-ヶー\s]+$/.test(q.trim())) values.name_kana = q.trim();
    else values.name = q.trim();
  }
  // 取次メモから: 相手の会社名・電話番号を引き継ぐ
  const fromMemo = toInt(c.req.query("from_memo"));
  if (fromMemo !== null) {
    const memo = await c.var.data.getMemo(fromMemo);
    if (memo) {
      values.name = memo.memo.caller_company_name;
      values.phone = memo.memo.caller_phone;
    }
  }
  return renderForm(c, {
    mode: "new",
    companyId: null,
    values,
    errors: {},
    warnings: [],
    version: null,
    requestToken: newRequestToken(),
    fromMemo,
  });
});

companies.post("/companies", async (c) => {
  const raw = await readForm(c);
  const requestToken = one(raw, "request_token") || newRequestToken();
  const fromMemo = toInt(one(raw, "from_memo"));
  const base = { mode: "new" as const, companyId: null, values: echo(raw), version: null, requestToken, fromMemo };

  const result = validateCompany(raw);
  if (!result.ok) return renderForm(c, { ...base, errors: result.errors, warnings: [] }, 422);

  // 重複は警告し、「別の会社として登録する」を確認したときだけ保存する（AC-CO-06・AC-CO-11）
  const warnings = await c.var.data.findCompanyDuplicates(result.value, null);
  if (warnings.length > 0 && one(raw, "confirm_duplicate") !== "1") {
    return renderForm(c, { ...base, errors: {}, warnings }, 422);
  }

  const saved = await c.var.data.createCompany(result.value, requestToken, fromMemo, c.var.userEmail);
  if (!saved.ok) {
    return renderForm(
      c,
      { ...base, errors: {}, warnings, conflict: saved.reason === "conflict", notFound: saved.reason === "notfound" },
      409,
    );
  }
  return redirectDone(c, `/companies/${saved.id}`, "created");
});

// ---------------------------------------------------------------- 詳細

companies.get("/companies/:id{[0-9]+}", async (c) => {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getCompanyDetail(id);
  if (!detail) return renderNotFound(c);
  return renderPage(c, displayName(detail.company), null, <CompanyDetailPage detail={detail} />);
});

// ---------------------------------------------------------------- 編集

companies.get("/companies/:id{[0-9]+}/edit", async (c) => {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getCompanyDetail(id);
  if (!detail) return renderNotFound(c);
  const { company } = detail;
  return renderForm(c, {
    mode: "edit",
    companyId: company.id,
    values: { name: company.name, name_kana: company.name_kana, phone: company.phone, memo: company.memo },
    errors: {},
    warnings: [],
    version: company.version,
    requestToken: null,
    fromMemo: null,
  });
});

companies.post("/companies/:id{[0-9]+}", async (c) => {
  const id = idParam(c);
  if (id === null) return renderNotFound(c);
  const raw = await readForm(c);
  const version = toInt(one(raw, "version")) ?? 0;
  const base = { mode: "edit" as const, companyId: id, values: echo(raw), version, requestToken: null, fromMemo: null };

  const result = validateCompany(raw);
  if (!result.ok) return renderForm(c, { ...base, errors: result.errors, warnings: [] }, 422);

  const warnings = await c.var.data.findCompanyDuplicates(result.value, id);
  if (warnings.length > 0 && one(raw, "confirm_duplicate") !== "1") {
    return renderForm(c, { ...base, errors: {}, warnings }, 422);
  }

  const saved = await c.var.data.updateCompany(id, version, result.value, c.var.userEmail);
  if (!saved.ok) {
    return renderForm(
      c,
      {
        ...base,
        errors: {},
        warnings: [],
        conflict: saved.reason === "conflict",
        notFound: saved.reason === "notfound",
      },
      409,
    );
  }
  return redirectDone(c, `/companies/${id}`, "saved");
});

// ---------------------------------------------------------------- 削除

async function deletePage(c: Context<AppEnv>, opts: { inputValue?: string; mismatch?: boolean; conflict?: boolean }) {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getCompanyDetail(id);
  if (!detail) return renderNotFound(c);
  const name = displayName(detail.company);
  const count = detail.contacts.length;
  return renderPage(
    c,
    "会社を削除",
    null,
    <DeleteConfirmPage
      kindLabel="会社"
      targetName={name}
      expected={name}
      notes={count > 0 ? [`所属する担当者 ${count} 名も削除されます`] : []}
      action={`/companies/${detail.company.id}/delete`}
      version={detail.company.version}
      cancelHref={`/companies/${detail.company.id}`}
      {...opts}
    />,
    opts.mismatch || opts.conflict ? 422 : 200,
  );
}

companies.get("/companies/:id{[0-9]+}/delete", (c) => deletePage(c, {}));

companies.post("/companies/:id{[0-9]+}/delete", async (c) => {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getCompanyDetail(id);
  if (!detail) return renderNotFound(c);
  const raw = await readForm(c);
  const input = one(raw, "confirm_text") ?? "";
  if (!confirmMatches(input, displayName(detail.company))) return deletePage(c, { inputValue: input, mismatch: true });

  const result = await c.var.data.deleteCompany(detail.company.id, toInt(one(raw, "version")) ?? 0, c.var.userEmail);
  if (!result.ok) {
    if (result.reason === "notfound") return renderNotFound(c);
    return deletePage(c, { inputValue: input, conflict: true });
  }
  return redirectDone(c, "/", "deleted");
});

// ---------------------------------------------------------------- 取次設定

registerTransferSettingRoutes(companies, "company");
