-- Migration number: 0003
-- テンプレートの CRUD サンプル（0001 で作った items テーブル）を削除する。
-- STEP1 の機能を実装し終えたので使わない（CLAUDE.md、DB設計 2.1）
DROP TABLE IF EXISTS items;
