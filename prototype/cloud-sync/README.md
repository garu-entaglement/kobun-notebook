# 同期試作 2026-12-19
docs/cloud-sync-design.md v0.2 を基準に、既存採点処理を変えずに重複と上書きを検出するための独立試作。開発専用。公開禁止。版番号とNewsは維持。
Node 24 で node --test sync.test.mjs を実行。合成データ・メモリSQLite・D1風アダプタ。新規8件、既存両アプリ計26件通過。実環境の保証なし。

- schema.sql は空DB用。招待消費と上限、イベントとheadを各1文のトリガーで同時確定。上限は停止者込み。端末とstreamは事前登録。投影テーブルはNN再生一致まで保留。
- api.mjs の handle は同一オリジン用。POST /v1/sync/push は owner,device,app,epoch,baseCursor,events[1] を要求。所有者と端末はセッション由来。再送は同一端末・同一イベントJSONの同じキー順。409は保留して再取得、503は同じ内容で再試行。GET /v1/sync/pull は app,epoch,cursor を指定。最大50件。採点entityは永続セッションと問題IDの組を想定。
- common.mjs の receive は受信箱用。永続化前にカーソルを確定しない。reconcile は裁定候補のみ。preview は原文ハッシュと集計の読み取り専用比較。原文は端末に残す。既存の完全な復元検査、教材ID対応、別解・日付・中断の意味検証、実データ移行は未接続。
- 要検証事項は実D1でのトリガー・例外・同時実行、OIDC署名検証とstate/PKCE、Cookie発行と失効、レート制限、payload別検証、IndexedDB送信待ち、復元、端末間試験。redeem に未検証の外部入力を渡さない。デプロイ設定なし。
