import { createApp } from "./app.tsx";
import { createD1DataSource } from "./data/d1.ts";

// 画面のデータ源は D1 版。まだ実装していないメソッドを使う画面はエラーになる（src/data/d1.ts）
// 仮データ版（src/data/mock.ts の mockDataSourceFor）はテストで使う
export default createApp((c) => createD1DataSource(c.env.DB));
