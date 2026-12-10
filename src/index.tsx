import { createApp, useD1Data } from "./app.tsx";

// 業務データは D1 から読み書きする。D1 版が未実装の画面（取次メモ・取次先・取次設定の変更）はエラーになる
export default createApp(useD1Data);
