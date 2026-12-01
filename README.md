# Simple DAW Piano Roll

ブラウザで動く単一ピアノロール。Muse 版 v13 のソースを基盤とし、静的 Web アプリに移植。

- [公開サイト](https://kinoko34077.github.io/simple-daw-piano-roll/)
- [元の仕様](docs/SPEC.md)
- [元の検証履歴](docs/VERIFICATION_STATUS.md)

## 実行

利用者は公開サイトを開くだけ。開発時は Node.js と npm を使用する。

```sh
cd source
npm ci
npm run dev
npm run typecheck
npm run build
npm test
```

保存先はブラウザの localStorage（端末・ブラウザごと）。初回は ZIP の書き出しデータを復元する。サーバーやクラウド同期は使用しない。ブラウザのサイトデータを消去すると編集内容も消える。旧 Muse 専用実装は PR #2 の履歴で参照可能。
