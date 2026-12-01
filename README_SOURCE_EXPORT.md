# 簡易DAW ピアノロール — ソースコード同梱パッケージ (v2)

GPTへ: これは先の仕様ZIP (simple-daw-piano-roll_current_2026-12-02.zip) の
差し替え版です。アプリ本体のソースコードそのものを同梱しています。
再実装ではなく、このソースをベースにリポジトリへ移してください。

## 同梱物

### source/ — アプリ本体のソース (Muse artifact の実ファイルのコピー)

元の配置 (~/workspace/ts-spaces/jian-yi-daw-pianororu/) のパス構造を
そのまま保持しています。コピー後に sha256 で原本と一致を確認済みの
ファイル: App.tsx / icons.tsx / api.ts / actions.ts / schema.ts /
package.json / bun.lock。

| パス | 内容 |
|---|---|
| source/client/src/App.tsx | 本体。約166KB の単一ファイルにUI・再生・編集・ジェスチャのほぼ全ロジックが入っている |
| source/client/src/icons.tsx | Lucide 系SVGアイコンの集約 |
| source/client/src/api.ts | サーバーアクション呼び出しのラッパー |
| source/client/src/main.tsx / globals.d.ts / theme.css | エントリ、型、テーマCSS |
| source/client/index.html / build.mjs / tsconfig.json | クライアントの土台とビルド |
| source/server/src/actions.ts | getproject / saveproject アクション |
| source/server/src/schema.ts | DBスキーマ (drizzle) |
| source/drizzle/*.sql | マイグレーション |
| source/package.json / bun.lock / bunfig.toml / tsconfig.base.json | Bun + React 19 + TypeScript。scripts は typecheck / build |
| source/space.json / AGENTS.md / DATA-PLAN.md / icon.webp | Muse artifact 用のメタ情報 (リポでは不要。経緯資料として同梱) |

### docs/ — 仕様・履歴・検証状態 (先のZIPと同内容)

SPEC.md (統合仕様)、CHANGELOG_REQUESTS.md (依頼原文 v1〜v13)、
VERIFICATION_STATUS.md (検証済み/未検証、v13 は検証 FAILED)、
UI_PRINCIPLES.md (設計原則)。

### data/project-data.json

保存プロジェクトの実データ (BPM 70、ノート24件、テキストメモ1件)。
2026-12-02 に getproject アクションで取得。

## リポジトリ化で必ず手を入れる点 (1点だけ)

- package.json の依存 `@hatch/space-sdk` は
  `file:/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz` という
  Muse 内部パスを指しています。これは artifact の保存層
  (app.db への読み書き) のためのSDKで、リポジトリでは使えません。
- 保存は server/src/actions.ts の getproject / saveproject の2アクション
  経由のみで、形式は data/project-data.json と同じ
  「プロジェクト全体を読み書き」です。
- 移行先では、この保存層だけを差し替えてください
  (例: localStorage、または自前の小さなAPI+DB)。
  App.tsx 側のロジックは api.ts の向こう側の差し替えで完結する
  設計になっています。
- それ以外 (React 19、drizzle-orm、zod、@tanstack/react-query、
  tailwindcss 4 等) は通常のパッケージです。

## 入っていないもの (意図的に除外)

- node_modules/ (約27MB、bun install で再生成可能)
- client/dist, client/dist-cvm, server/dist, .space-build/
  (ビルド成果物、bun run build で再生成可能)
- .bun-cache/, .harness/, audits/ (Muse 側のビルド/監査の作業記録)
- app.db (artifact 内部DB。保存データは data/project-data.json として
  正式に書き出し済みなので不要)
- 秘密情報: ソース内に .env や APIキー・パスワード類が無いことは
  検索で確認済みです。

## バージョンについて

ソースは最新版 v13 (2026-11-22 ビルド) の実ファイルです。
ただし v13 の最終検証は FAILED (ページ読込確認が通らなかった) ため、
「動く保証のある完成品」ではなく「現状の実コード」として扱い、
VERIFICATION_STATUS.md の未検証項目を移行後に実機確認してください。
