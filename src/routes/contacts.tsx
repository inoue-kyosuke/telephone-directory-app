// 担当者: S-03 詳細、S-04 登録/編集（所属会社の変更の確認を含む）、S-07 削除の確認、取次設定の変更

import { type Context, Hono } from "hono";
import { displayName } from "../domain/format.ts";
import { type ContactField, confirmMatches, one, type RawForm, validateContact } from "../domain/forms.ts";
import { parseSearchTerm } from "../domain/search.ts";
import type { AppEnv } from "../types.ts";
import { ContactDetailPage } from "../views/pages/ContactDetailPage.tsx";
import { ContactCompanyChangePage, ContactFormPage, type ContactFormProps } from "../views/pages/ContactFormPage.tsx";
import { DeleteConfirmPage } from "../views/pages/DeleteConfirmPage.tsx";
import { idParam, newRequestToken, readForm, redirectDone, renderNotFound, renderPage, toInt } from "./render.tsx";
import { registerTransferSettingRoutes } from "./transfer-settings.tsx";

export const contacts = new Hono<AppEnv>();

const FIELDS: ContactField[] = ["company_id", "name", "name_kana", "phone", "memo"];

function echo(raw: RawForm): Partial<Record<ContactField, string>> {
  return Object.fromEntries(FIELDS.map((f) => [f, one(raw, f) ?? ""]));
}

type FormBase = Omit<ContactFormProps, "companies" | "errors" | "blocked" | "warnings">;

async function renderForm(
  c: Context<AppEnv>,
  props: FormBase & Partial<Pick<ContactFormProps, "errors" | "blocked" | "warnings">>,
  status: 200 | 409 | 422 = 200,
) {
  const companyOptions = await c.var.data.listCompanyOptions();
  return renderPage(
    c,
    props.mode === "new" ? "担当者を登録" : "担当者を編集",
    null,
    <ContactFormPage errors={{}} blocked={null} warnings={[]} {...props} companies={companyOptions} />,
    status,
  );
}

// ---------------------------------------------------------------- 登録

contacts.get("/contacts/new", async (c) => {
  const values: Partial<Record<ContactField, string | null>> = {};
  const companyId = c.req.query("company_id");
  if (companyId) values.company_id = companyId;
  // 検索の「該当なし」から: 数字なら電話番号、かなだけならよみがな、それ以外は担当者名
  const q = c.req.query("q");
  if (q) {
    const parsed = parseSearchTerm(q);
    if (parsed.ok && parsed.term.kind === "digits") values.phone = parsed.term.digits;
    else if (/^[ぁ-ゖァ-ヶー\s]+$/.test(q.trim())) values.name_kana = q.trim();
    else values.name = q.trim();
  }
  // 取次メモから: 相手の氏名・電話番号を引き継ぎ、会社名が登録済みの会社と一致すればその会社を選んでおく
  const fromMemo = toInt(c.req.query("from_memo"));
  if (fromMemo !== null) {
    const detail = await c.var.data.getMemo(fromMemo);
    if (detail) {
      values.name = detail.memo.caller_name;
      values.phone = detail.memo.caller_phone;
      const candidates = await c.var.data.findCallerCandidates({
        company_name: detail.memo.caller_company_name,
        name: null,
        phone: null,
      });
      const company = candidates.find((x) => x.kind === "company");
      if (company && !values.company_id) values.company_id = String(company.id);
    }
  }
  return renderForm(c, {
    mode: "new",
    contactId: null,
    values,
    version: null,
    requestToken: newRequestToken(),
    fromMemo,
  });
});

contacts.post("/contacts", async (c) => {
  const raw = await readForm(c);
  const requestToken = one(raw, "request_token") || newRequestToken();
  const fromMemo = toInt(one(raw, "from_memo"));
  const base: FormBase = { mode: "new", contactId: null, values: echo(raw), version: null, requestToken, fromMemo };

  const result = validateContact(raw);
  if (!result.ok) return renderForm(c, { ...base, errors: result.errors }, 422);

  // 同じ会社に同じ氏名・電話番号は登録不可。別の担当者と電話番号が同じなら、確認したときだけ保存する
  const dup = await c.var.data.findContactDuplicates(result.value, null);
  if (dup.blocked) return renderForm(c, { ...base, blocked: dup.blocked }, 422);
  if (dup.warnings.length > 0 && one(raw, "confirm_duplicate") !== "1") {
    return renderForm(c, { ...base, warnings: dup.warnings }, 422);
  }

  const saved = await c.var.data.createContact(result.value, requestToken, fromMemo, c.var.userEmail);
  if (!saved.ok) {
    return renderForm(
      c,
      { ...base, conflict: saved.reason === "conflict", notFound: saved.reason === "notfound" },
      409,
    );
  }
  return redirectDone(c, `/contacts/${saved.id}`, "created");
});

// ---------------------------------------------------------------- 詳細

contacts.get("/contacts/:id{[0-9]+}", async (c) => {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getContactDetail(id);
  if (!detail) return renderNotFound(c);
  return renderPage(c, displayName(detail.contact), null, <ContactDetailPage detail={detail} />);
});

// ---------------------------------------------------------------- 編集

contacts.get("/contacts/:id{[0-9]+}/edit", async (c) => {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getContactDetail(id);
  if (!detail) return renderNotFound(c);
  const { contact } = detail;
  return renderForm(c, {
    mode: "edit",
    contactId: contact.id,
    values: {
      company_id: String(contact.company_id),
      name: contact.name,
      name_kana: contact.name_kana,
      phone: contact.phone,
      memo: contact.memo,
    },
    version: contact.version,
    requestToken: null,
    fromMemo: null,
  });
});

contacts.post("/contacts/:id{[0-9]+}", async (c) => {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getContactDetail(id);
  if (id === null || !detail) return renderNotFound(c);
  const raw = await readForm(c);
  const version = toInt(one(raw, "version")) ?? 0;
  const base: FormBase = {
    mode: "edit",
    contactId: id,
    values: echo(raw),
    version,
    requestToken: null,
    fromMemo: null,
  };

  const result = validateContact(raw);
  if (!result.ok) return renderForm(c, { ...base, errors: result.errors }, 422);

  const dup = await c.var.data.findContactDuplicates(result.value, id);
  if (dup.blocked) return renderForm(c, { ...base, blocked: dup.blocked }, 422);
  if (dup.warnings.length > 0 && one(raw, "confirm_duplicate") !== "1") {
    return renderForm(c, { ...base, warnings: dup.warnings }, 422);
  }

  // 所属会社を変えるときは、変更前後の会社名を確認してから保存する（AC-CT-13）
  if (result.value.company_id !== detail.contact.company_id && one(raw, "confirm_company_change") !== "1") {
    const after = await c.var.data.getCompanyDetail(result.value.company_id);
    if (!after) return renderForm(c, { ...base, notFound: true }, 422);
    const hidden: Record<string, string> = { version: String(version) };
    for (const key of [...FIELDS, "confirm_duplicate"]) {
      const v = one(raw, key);
      if (v !== undefined) hidden[key] = v;
    }
    return renderPage(
      c,
      "所属会社の変更を確認",
      null,
      <ContactCompanyChangePage
        contactId={id}
        contactName={displayName(detail.contact)}
        before={displayName(detail.company)}
        after={displayName(after.company)}
        hidden={hidden}
      />,
    );
  }

  const saved = await c.var.data.updateContact(id, version, result.value, c.var.userEmail);
  if (!saved.ok) {
    return renderForm(
      c,
      { ...base, conflict: saved.reason === "conflict", notFound: saved.reason === "notfound" },
      409,
    );
  }
  return redirectDone(c, `/contacts/${id}`, "saved");
});

// ---------------------------------------------------------------- 削除

async function deletePage(c: Context<AppEnv>, opts: { inputValue?: string; mismatch?: boolean; conflict?: boolean }) {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getContactDetail(id);
  if (!detail) return renderNotFound(c);
  const name = displayName(detail.contact);
  return renderPage(
    c,
    "担当者を削除",
    null,
    <DeleteConfirmPage
      kindLabel="担当者"
      targetName={`${name}（${displayName(detail.company)}）`}
      expected={name}
      notes={[]}
      action={`/contacts/${detail.contact.id}/delete`}
      version={detail.contact.version}
      cancelHref={`/contacts/${detail.contact.id}`}
      {...opts}
    />,
    opts.mismatch || opts.conflict ? 422 : 200,
  );
}

contacts.get("/contacts/:id{[0-9]+}/delete", (c) => deletePage(c, {}));

contacts.post("/contacts/:id{[0-9]+}/delete", async (c) => {
  const id = idParam(c);
  const detail = id === null ? null : await c.var.data.getContactDetail(id);
  if (!detail) return renderNotFound(c);
  const raw = await readForm(c);
  const input = one(raw, "confirm_text") ?? "";
  if (!confirmMatches(input, displayName(detail.contact))) return deletePage(c, { inputValue: input, mismatch: true });

  const result = await c.var.data.deleteContact(detail.contact.id, toInt(one(raw, "version")) ?? 0, c.var.userEmail);
  if (!result.ok) {
    if (result.reason === "notfound") return renderNotFound(c);
    return deletePage(c, { inputValue: input, conflict: true });
  }
  return redirectDone(c, `/companies/${detail.company.id}`, "deleted");
});

// ---------------------------------------------------------------- 取次設定

registerTransferSettingRoutes(contacts, "contact");
