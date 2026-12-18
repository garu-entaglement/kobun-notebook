# 第3次 クラウド同期開発記録
対象は英語学習ノート 2.19.8、古文帖 2.14.8。設計 v0.2 と前回の試作を基準にした開発専用変更。main / News / 本番アプリには変更なし。独立した同期機能なので将来の公開時にはMINOR候補とする。

## 変更
- queue.mjs: アカウント・アプリ・世代・端末別のIndexedDB。単一トランザクションでintent、候補原文、送信待ち、確定応答、受信箱とカーソルを保全。トランザクション完了前には確定しない。strict durabilityを要求するが、端末・ブラウザの実装や削除によるデータ消失は別途検証。
- bridge.mjs: 英語の実際のcommitProtectedBatch(3キーの採点保存)と古文save(単一キー)への接続候補。既存の排他制御を保持し、完全に計算済みの前後データを受け取る。ジャーナルが残る場合は確定しない。前後どちらにも一致しない場合は原文候補を保留。NN.reviewの入力を固定した再生を試験する。
- transport.mjs: 1イベント送信。通信失敗・認証失敗・応答不一致では送信待ちを維持、409で競合保留。自動上書きなし。
- oidc.mjs: Web CryptoのRandom/PKCE/SHA256、RSA署名検証、kid/alg、iss/aud/azp/nonce/exp/iat、メール確認済み属性。JWKSは信頼済み供給元に限定する契約。Googleへの本物の通信、サーバー側state保存と原子的消費、コード交換、Cookie発行は未実装。
- settings-demo.html: 模擬利用者・教材切替、待機/確定/保留の件数、通信エラー、競合操作。外部通信なし。個人データを入力しないこと。
- browser-test.html: ブラウザでの実IndexedDB検証用。リポジトリ内prototype/cloud-sync/に配置した状態で、ローカルHTTPサーバーから ?app=english または ?app=kobun を使用する。試作ページは本番公開していない。

## 試験結果
Node v24。各アプリについて既存同期試験8、署名試験1、IDBモデル試験5、ブラウザハーネスを模擬IDB上で実行する統合試験1、計15/15。ハーネス内は各9チェック。Englishの実commitProtectedBatchで成功とロールバック、Kobunの実saveで成功、NN.reviewの単一入力再生一致を検証。IDBモデルはトランザクションの直列化とabortを模擬したもの。実ブラウザでのIDB試験はChromium本体が存在しないため未実行。既存回帰26/26通過。
実行例（各リポジトリのprototype/cloud-sync内）: NOTEBOOK_TEST_APP=english NOTEBOOK_TEST_ROOT=../.. node --test *.test.mjs
古文ではNOTEBOOK_TEST_APP=kobun。テストの秘密・アカウントは合成データのみ。

## 残課題
- 採点前に全計算を確定してから実関数へ渡すリファクタ、全採点経路の永続問題ID、既存Web Locks保持、復旧時の明示裁定。現状は独立試作でindex.html未接続。リプレイはNN単体のみ、日次・成長・集計・語義別の完全一致未確認。
- 受信箱はapply未実装で、保留があれば採点を止める。競合コピー保存と選択UI、世代変更、端末の同期復元、データ容量/保留履歴整理、実ブラウザと実D1でテスト。
- OIDCの本番設定と認証セッション発行、実D1、ログアウト、レート制限、脅威モデルと全入力検査。
- 端末側IndexedDBに同期待ちの本文が残る。ユーザー切替では送信しないが共有PCのOS/ブラウザプロファイル利用者への秘匿を保証しない。
- バックアップ移行は前回のpreviewのみ。元データは変更しない。

参考: https://developers.google.com/identity/openid-connect/openid-connect
https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/durability
