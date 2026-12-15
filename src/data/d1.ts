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

export function createD1DataSource(_db: D1Database): DataSource {
  return {
    getHeader: notImplemented("getHeader"),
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
