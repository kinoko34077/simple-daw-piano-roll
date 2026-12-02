# 独立 Web 版の移植仕様

- v13 の編集・再生・UI・データ契約を維持する。Muse による保存・起動・ビルドを廃止。
- 初回は data/project-data.json を読み込み、その後はブラウザごとの localStorage に同じ project 構造を保存する。クラウド同期は対象外。
- 保存値破損時は自動初期化せず、読込失敗を表示する。保存失敗時は直前の保存値を保持する。
- React/TypeScript/Tailwind を Vite で事前ビルドし、静的成果物のみを GitHub Pages から配信する。相対パスを使用。
- Muse 版仕様・検証履歴は原記録として保持。移植後の受入証拠は Issue #3 と PR/CI に記録する。

## 独立版の修正・運用上の境界

- 一つの音符ゲインで再生計画内の相対音量を維持し、多声重複の最大数に応じて保守的に減衰する。高密度区間を含む計画では疎な区間も同倍率。スクラブの音量は同時発音数に応じて調整する。単音の従来音量・音価・発音位置は維持する。
- localStorage はオリジン単位。同じ GitHub Pages オリジンの別サイトのスクリプトから完全に隔離する仕組みではない。競合保存は既存値照合で防止するが、localStorage の比較と書き込みは原子的ではない。
- アイコンの配布時通知: [Lucide / Feather ライセンス](../source/client/public/licenses/lucide.txt)（上流 LICENSE blob 718bb3f0e44153809972abed31839375804bf652）。静的配布にも含める。
- 修正の検証対応: [監査検証表](AUDIT-VERIFICATION.md)。
