// 対象が見つからない（削除済み・存在しない）ときの画面

import { MESSAGES } from "../../domain/forms.ts";

export function NotFoundPage() {
  return (
    <section class="rounded-md border border-base-300 bg-base-100 px-6 py-8">
      <h1 class="text-xl font-bold">{MESSAGES.notFound}</h1>
      <p class="mt-2 text-secondary">
        削除されたか、URL が間違っている可能性があります。検索からもう一度探してください。
      </p>
      <a href="/" class="btn btn-primary mt-4">
        検索へ
      </a>
    </section>
  );
}
