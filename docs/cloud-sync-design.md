# 共通クラウド同期 詳細設計 v0.2 (2026-12-19)
状態: 設計のみ。本番反映禁止。最大10人の招待制。既存アプリ版番号・News変更なし。
## 調査基準
English index blob d89273247294a894dacb33c1b477738f847f59d3: bookKey は URL pathname 依存、record/submitGrade/saveSenses/storeData/commitProtectedBatch、study/round/added/教材別 marks/history、English-Notebook/2、lexVersion<=28、round version 8。Kobun index blob 8265b0ffa1098d351aae39b38ada2cf4ddb1110f: save/grade/gradeMeaning/restore/validBackup/validRound、単一 db、schema<=2、固定 card/sids、revision 2.14.8。両方 NN.review は順序依存。既存保存処理を置換しない。
## 認証
Google OIDC候補。Authorization Code + PKCE、state/nonce、issuer/audience/expiry検証、subで識別。メール確認済み招待を一度だけ消費、DBトランザクションで10人上限。共通認証サービスとアプリ別セッション、短命一回限りの交換コード、HttpOnly Secure SameSite Cookie、CSRF検証、厳密なorigin allowlist。トークンをlocalStorageに保存しない。管理者は招待・失効のみ、学習本文閲覧権限なし。ログアウト時未送信記録を保全、別ユーザーに送信禁止。ゲスト領域とユーザー領域を分離。認証サービスの契約・実装は未確認。
## D1論理スキーマ
users(id PK, issuer, subject, status, role, UNIQUE(issuer,subject)); invitations(id PK, email, token_hash, expires_at, consumed_at); devices(user_id,device_id,revoked_at, PK(user_id,device_id)); auth_sessions(token_hash PK,user_id,expires_at); streams(user_id,app_id,epoch,head_seq, PK(user_id,app_id)); study_events(user_id,app_id,event_id,epoch,server_seq,device_id,device_seq,kind,payload,algorithm_version,occurred_at,study_day, PK(user_id,app_id,event_id), UNIQUE(user_id,app_id,epoch,server_seq)); progress(user_id,app_id,entity_id,revision,payload, PK(user_id,app_id,entity_id)); personal_data(user_id,app_id,entity_id,revision,payload,tombstone, PK(user_id,app_id,entity_id)); study_sessions(user_id,app_id,session_id,revision,payload, PK(user_id,app_id,session_id)); snapshots(user_id,app_id,epoch,seq,hash,payload_or_object_ref, PK(user_id,app_id,epoch,seq)); sync_log(metadata only, no answers/tokens). FK/ CHECK app_id allowlist. D1 row size/quotas要確認、大型snapshotは分割または非公開R2候補。SQLはprepared statements、user_idは認証から取得。
## API
GET /v1/sync/pull?app=&cursor= ; POST /v1/sync/push {app,epoch,baseCursor,events}; POST /v1/import/preview, /commit; GET /v1/snapshots; POST /v1/restore; POST /v1/devices/revoke。全て認証、入力サイズ・型・レート制限、no-store、SWキャッシュ対象外。pushはイベントIDとpayload hashで冪等、同ID異内容は409。DB原子的batchでhead更新とイベント挿入、競合時再取得。応答喪失時同ID再送。cursorは連続適用済みまで進める。
## クライアント
IndexedDBにアカウント別outbox、inbox、checkpoint。既存localStorageとIDBは原子的に更新できないため、採点前に永続intentを作成、既存保存成功を照合しcommit markerを記録、クラッシュ後はintentと保存状態を照合、曖昧なら停止・復元提示。英語はrecord/submitGradeとjournalの成功境界、古文はgrade/saveの成功境界を統合候補とする。実装前に全書込経路を棚卸し。既存Web Locksと同期適用を協調。同期中に学習中の画面を上書きしない。端末内テーマは同期しない。
## 競合
採点イベントはUUIDと永続session/question ID、同一問題の二重採点を検出。サーバー確定順序で再生し、端末時計のずれは学習日と順序を分離、過去日イベントの扱いはNNの検証後に確定。イベントに語義ID、教材版、モード、判定、時間、当時の計算入力とアルゴリズム版を記録。NNの再生が一致するまで自動統合を有効化しない。メモはrevision付き競合コピー、別解・お気に入りは項目別追加削除とtombstone、同時変更は明示的解決。中断セッションは別IDで保全、同一セッションの分岐は選択画面、採点済み問題を再採点しない。復元は新epoch、旧端末の送信は隔離。
## 初回移行
既存バックアップを読み取り検証、元データとhashを保全、英語のpathnameを論理教材IDに変換（自作教材衝突は隔離）、語義文字列の対応表、古文固定IDを保持。過去の個別解答は復元できない場合があるので捏造せずbaselineとして保存。最初の端末を明示選択、2台目の既存記録は差分比較し同一なら重複排除、不明なら別snapshotとして保全し手動裁定。集計値の単純加算禁止。dry-runで件数・到達度・グラフ・メモ・中断状態比較、本人確認後にcommit、再取得照合後も旧記録を保持。
## 検収
同一端末の旧版/候補版採点一致、全保存経路、クラッシュ各境界、再送、同時解答、時刻ずれ、削除競合、旧epoch、別ユーザー越境、招待上限、ログアウト、オフライン、容量超過、PWA更新、バックアップ復元、10人負荷。実装・試験未実施。料金/認証設定/実端末未確認。公開前に本人承認。
