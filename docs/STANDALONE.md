# 独立 Web 版の移植仕様

- v13 の編集・再生・UI・データ契約を維持する。Muse による保存・起動・ビルドを廃止。
- 初回は data/project-data.json を読み込み、その後はブラウザごとの localStorage に同じ project 構造を保存する。クラウド同期は対象外。
- 保存値破損時は自動初期化せず、読込失敗を表示する。保存失敗時は直前の保存値を保持する。
- React/TypeScript/Tailwind を Vite で事前ビルドし、静的成果物のみを GitHub Pages から配信する。相対パスを使用。
- Muse 版仕様・検証履歴は原記録として保持。移植後の受入証拠は Issue #3 と PR/CI に記録する。
