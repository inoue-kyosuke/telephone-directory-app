import { createApp } from "./app.tsx";
import { mockDataSourceFor } from "./data/mock.ts";

// 画面モックの間は仮データを使う。D1 版への切り替えは src/data/d1.ts の実装が進んでから行う
export default createApp(mockDataSourceFor);
