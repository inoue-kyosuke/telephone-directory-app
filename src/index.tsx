import { createApp } from "./app.tsx";
import { createD1DataSource } from "./data/d1.ts";

// 画面のデータ源は D1 版（src/data/d1.ts）
export default createApp((c) => createD1DataSource(c.env.DB));
