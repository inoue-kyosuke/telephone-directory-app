// D1 版のデータ源がまだ対応していない画面（src/data/d1.ts の未実装のメソッドを使う画面）

export function NotImplementedPage() {
  return (
    <section class="rounded-md border border-base-300 bg-base-100 px-6 py-8">
      <h1 class="text-xl font-bold">この画面はまだ準備中です</h1>
      <p class="mt-2 text-secondary">
        本物のデータ（D1）での読み書きをまだ作っていません。会社・担当者の画面はお使いいただけます。
      </p>
      <a href="/" class="btn btn-primary mt-4">
        検索へ
      </a>
    </section>
  );
}
