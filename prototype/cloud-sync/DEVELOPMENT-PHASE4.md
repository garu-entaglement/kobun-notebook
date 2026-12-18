# 第4次 クラウド同期開発記録
2026-12-19。英語2.19.8・古文2.14.8、draft/cloud-sync-design-20261219。第3次試作からの変更。本番反映禁止。既存アプリのindex、SW、バージョン、Newsは変更なし。

## 認証
session.mjs と schema.sql にログインチャレンジ・セッション発行トランザクションを追加。stateはハッシュで保存、ブラウザに紐付く一回限りのCookie、PKCE、nonce、期限、実RSA署名、aud/iss検証。DBのDELETE RETURNINGでチャレンジを消費後にコード交換する。既に招待承認済みのGoogle subjectのみセッション発行、端末/stream作成とセッション記録はトリガーによって同時確定。認証CookieはSecure/HttpOnly/SameSite=Lax、CSRFは別値、DBにはハッシュ、期限1時間。認証失敗・失効・別アプリ拒否・ログアウトの試験を実行。HTTPルーティング、実Google設定、JWKSの取得・更新、初回招待からの接続、期限切れchallengeの整理、実D1確認は未完。外部公開なし。

## 移行
migration.mjs: JSONの型・サイズ・版・復旧用形式・危険なキーを検査し、既存の検査関数を信頼されたアダプタから受け取る。試験では英語のvalidStudyShapeと古文validBackup/supportedVersionを実ソースから実行。教材・中断記録の完全検証アダプタは未接続（試験は合成教材、中断なし）。初回は明示された原文ハッシュによりbaselineを確定。archiveは原文そのまま、再取得してSHA256を照合。JSONキー順や空白の差はsemantic digestで区別できるが、異なる原文は別候補として保存し、baselineは既存を維持。日次や成績の合算をしない。旧epoch拒否、ユーザー別認証、失効端末拒否、保存失敗時の再取得を確認。750,000バイト上限は試作用。大型データの分割・R2、実教材確認、2台目の比較UI、既存アプリへの復元は未実装。SQLは空の試作用DBを対象とし、稼働中DBへのスキーマ移行はしていない。

## 受信と復習互換性
transport.mjsのpullPageは取得ページのscope・digestを確認してから受信箱へ保存。projection.mjsは既存NNの状態を初期値として抽出し、固定版エンジン（両アプリ共通SHA256 9757f282aefdc8bfaec404a6a6cf3bd76d0c92b72f068f02ab4f1dee8f01db65）で受信順に再生。意味ごとのモード・比率・日・重要度を記録し、過去日順序逆転、二重問題、重複slot、改変、連番欠落は停止。メモ/別解/お気に入り/中断はrevision不一致を保留し削除印を保持。queue.integrateは計算後に元のDB状態を比較し、別の同期用状態と受信箱の消費を同一トランザクションで確定。途中失敗時に受信箱を保持、二重確定防止。既存画面やlocalStorageには書かない。同期用状態の作成後は既存データへ適用できるまで新規送信intentを停止。自端末送信を含む完全な投影再構築、学習中の画面への反映、集計・成長・タイマー・語義カウンタ・全採点経路の完全一致は未完。

## 試験
各アプリ Node v24: NOTEBOOK_TEST_APP=english（古文はkobun） NOTEBOOK_TEST_ROOT=../.. node --test *.test.mjs
21/21ずつ合格。既存回帰両アプリ計26/26。新規6件（セッション、移行、NNエンジンhash、120件再生、受信統合のabort/競合、pull整合性）。
120件ずつのNN再生が直接の順次NN.reviewと完全一致。署名は生成したRSA鍵で実行。DBはメモリSQLite、IndexedDBは直列化・abortの模擬モデル。実ブラウザ、実D1、実Googleは未検証。現行の実利用データ、認証情報、ユーザーメールは一切使っていない。

参考: https://developers.google.com/identity/openid-connect/openid-connect
https://developers.cloudflare.com/d1/sql-api/sql-statements/
https://developers.cloudflare.com/d1/platform/limits/

次は既存アプリのstate生成/復元の接続、完全な集計の再生と突合、認証ルートと招待・端末登録の統合、大小バックアップの復元、実環境の検収。
