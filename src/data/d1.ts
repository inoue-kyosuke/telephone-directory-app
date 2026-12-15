// D1 版の DataSource: DB設計（docs/db-design-step1.md）の SQL で D1 を読み書きする
// まだ実装していないメソッドは「未実装」のエラーを投げる（親 Issue ごとに実装していく）

import type { DataSource } from "./source.ts";

export class NotImplementedError extends Error {
  constructor(method: string) {
    super(`D1 版のデータ源の ${method} は未実装です`);
    this.name = "NotImplementedError";
  }
}

function notImplemented(method: keyof DataSource) {
  return async (): Promise<never> => {
    throw new NotImplementedError(method);
  };
}

export function createD1DataSource(db: D1Database): DataSource {
  return {
    // DB設計 6.2。自分宛ての判定は email の大文字・小文字を区別せず、削除済みの取次先は除く（4.3）
    async getHeader(userEmail) {
      const me = await db
        .prepare("SELECT id, display_name FROM transfer_targets WHERE email = ? COLLATE NOCASE AND deleted_at IS NULL")
        .bind(userEmail)
        .first<{ id: number; display_name: string }>();
      if (!me) return { userEmail, myTarget: null, myUnhandledCount: null };

      const row = await db
        .prepare(
          "SELECT COUNT(*) AS n FROM call_memos WHERE addressee_id = ? AND deleted_at IS NULL AND handled_at IS NULL",
        )
        .bind(me.id)
        .first<{ n: number }>();
      return {
        userEmail,
        myTarget: { id: me.id, display_name: me.display_name },
        myUnhandledCount: row?.n ?? 0,
      };
    },
    searchParties: notImplemented("searchParties"),
    getCompanyDetail: notImplemented("getCompanyDetail"),
    listCompanyOptions: notImplemented("listCompanyOptions"),
    findCompanyDuplicates: notImplemented("findCompanyDuplicates"),
    createCompany: notImplemented("createCompany"),
    updateCompany: notImplemented("updateCompany"),
    deleteCompany: notImplemented("deleteCompany"),
    getContactDetail: notImplemented("getContactDetail"),
    findContactDuplicates: notImplemented("findContactDuplicates"),
    createContact: notImplemented("createContact"),
    updateContact: notImplemented("updateContact"),
    deleteContact: notImplemented("deleteContact"),
    countPreferenceImpact: notImplemented("countPreferenceImpact"),
    changeTransferSettings: notImplemented("changeTransferSettings"),
    listTargets: notImplemented("listTargets"),
    getTarget: notImplemented("getTarget"),
    deleteTarget: notImplemented("deleteTarget"),
    listMemos: notImplemented("listMemos"),
    listAddressees: notImplemented("listAddressees"),
    getMemo: notImplemented("getMemo"),
    findCallerCandidates: notImplemented("findCallerCandidates"),
    getCallerPrefill: notImplemented("getCallerPrefill"),
    createMemo: notImplemented("createMemo"),
    updateMemo: notImplemented("updateMemo"),
    setMemoHandled: notImplemented("setMemoHandled"),
    deleteMemo: notImplemented("deleteMemo"),
  };
}
