# 監査修正の検証対応

基準: Issue #5 の A01–A30、元要件 #6–#12。修正前の必要性・簡素化判定および各段階の CI は Issue #5 に記録。Playwright は Chromium（390/320 等の表示条件）と純粋関数の試験。全59要件を物理端末で検証したという意味ではない。

| 監査ID | 主な検証ファイル（source/tests） | 確認内容 |
|---|---|---|
| A01 | midi.spec.mjs | SMF bytes、RPN、異なるベンド、同音重複、15ch超過 |
| A02–05 | playback.spec.mjs | 途中・ループ・短音・更新と予約時刻 |
| A06–08 | edit.spec.mjs | 範囲、集合移動、自由配置 |
| A09–12 | storage.spec.mjs, project-state.spec.mjs | 検証、復元、取消・Undo/Redo、保存競合・排他・中断退避・同一タブ再読込復元 |
| A13–17 | gesture.spec.mjs, app.spec.mjs | 取消、二指、残指、ダブルタップ、スクロール、メモ |
| A18–20 | view-gesture.spec.mjs | 試聴停止、長押し、全体表示、リセット |
| A21–25 | ui.spec.mjs | 狭幅・メニュー・フォーカス・数値取消 |
| A26–27 | performance.spec.mjs, 全回帰 | 依存削減・計画分離・集合処理、1500音のフレーム分布 |
| A28 | audio.spec.mjs, playback.spec.mjs | 同時数のgain、代表PCM、resume拒否 |
| A29 | 本表、全CI | 対応と検証証跡 |
| A30 | Pages workflow, docs/STANDALONE.md | 参照SHA・配布通知、同一オリジンの境界 |

未検証・制約: 実機タッチ・実DAW取込・聴感、あらゆる入力でのPCMピーク、Web Locks非対応・排他非参加の書込み、旧UI非到達の無効データの編集復元、ブランチ保護のrequired-check詳細。性能結果は実測環境に依存し、別ランナー間の差を改善率として断定しない。
