CREATE TABLE invitations(token_hash TEXT PRIMARY KEY NOT NULL,email TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER);
CREATE TABLE users(id TEXT PRIMARY KEY NOT NULL,issuer TEXT NOT NULL,subject TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),role TEXT DEFAULT 'member' CHECK(role IN('member','admin')),UNIQUE(issuer,subject));
CREATE TRIGGER capacity BEFORE INSERT ON users WHEN (SELECT count(*) FROM users)>=10 BEGIN SELECT RAISE(ABORT,'full'); END;
CREATE TABLE devices(uid TEXT REFERENCES users(id), device TEXT, revoked INTEGER, PRIMARY KEY(uid,device)) WITHOUT ROWID;
CREATE TABLE auth_sessions(token_hash TEXT PRIMARY KEY NOT NULL,uid TEXT NOT NULL,device TEXT NOT NULL,app TEXT NOT NULL CHECK(app IN('english','kobun')),csrf_hash TEXT NOT NULL,expires INTEGER NOT NULL,FOREIGN KEY(uid,device) REFERENCES devices(uid,device));
CREATE TABLE streams(uid TEXT REFERENCES users(id),app TEXT CHECK(app IN('english','kobun')),epoch INTEGER NOT NULL DEFAULT 1,head INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(uid,app)) WITHOUT ROWID;
CREATE TABLE study_events(uid TEXT,app TEXT,epoch INTEGER NOT NULL,seq INTEGER NOT NULL,id TEXT,device TEXT NOT NULL,device_seq INTEGER NOT NULL,kind TEXT NOT NULL CHECK(kind IN('grade','note','alias','favorite','round')),entity TEXT NOT NULL,rev INTEGER NOT NULL,body TEXT NOT NULL CHECK(json_valid(body)),digest TEXT NOT NULL,
 PRIMARY KEY(uid,app,id),UNIQUE(uid,app,epoch,seq),UNIQUE(uid,app,epoch,device,device_seq),UNIQUE(uid,app,epoch,kind,entity,rev),
 FOREIGN KEY(uid,app) REFERENCES streams(uid,app),FOREIGN KEY(uid,device) REFERENCES devices(uid,device)) WITHOUT ROWID;
CREATE INDEX revisions ON study_events(uid,app,epoch,kind,entity,rev DESC);
CREATE TRIGGER guard BEFORE INSERT ON study_events BEGIN
 SELECT RAISE(ABORT,'conflict') WHERE NOT EXISTS(SELECT 1 FROM streams WHERE uid=NEW.uid AND app=NEW.app AND epoch=NEW.epoch AND head=NEW.seq-1)
 OR NEW.rev<>1+coalesce((SELECT max(rev) FROM study_events WHERE uid=NEW.uid AND app=NEW.app AND epoch=NEW.epoch AND kind=NEW.kind AND entity=NEW.entity),0)
 OR (NEW.kind='grade' AND NEW.rev<>1);
END;
CREATE TRIGGER advance AFTER INSERT ON study_events BEGIN
 UPDATE streams SET head=NEW.seq WHERE uid=NEW.uid AND app=NEW.app;
END;
CREATE TABLE snapshots(uid TEXT,app TEXT,epoch INTEGER,seq INTEGER,digest TEXT NOT NULL,object_ref TEXT NOT NULL,PRIMARY KEY(uid,app,epoch,seq),FOREIGN KEY(uid,app) REFERENCES streams(uid,app)) WITHOUT ROWID;
CREATE TABLE sync_log(at INTEGER NOT NULL,status INTEGER NOT NULL,event_count INTEGER NOT NULL);
CREATE VIEW redeem AS SELECT NULL AS uid,NULL AS subject,NULL AS email,NULL AS token_hash WHERE 0;
CREATE TRIGGER accept_invitation INSTEAD OF INSERT ON redeem BEGIN
 UPDATE invitations SET used=unixepoch() WHERE token_hash=NEW.token_hash AND email=NEW.email AND used IS NULL AND expires>unixepoch();
 SELECT RAISE(ABORT,'invite') WHERE changes()<>1;
 INSERT INTO users(id,issuer,subject) VALUES(NEW.uid,'https://accounts.google.com',NEW.subject);
END;

-- Phase 4: server-side OAuth state and durable legacy baseline archive.
CREATE TABLE login_challenges(state_hash TEXT PRIMARY KEY NOT NULL,browser_hash TEXT NOT NULL,app TEXT NOT NULL CHECK(app IN('english','kobun')),nonce TEXT NOT NULL,verifier TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE VIEW start_session AS SELECT NULL AS uid,NULL AS device,NULL AS app,NULL AS token_hash,NULL AS csrf_hash,NULL AS expires WHERE 0;
CREATE TRIGGER start_session_insert INSTEAD OF INSERT ON start_session BEGIN
 SELECT RAISE(ABORT,'inactive') WHERE NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.uid AND active=1);
 INSERT INTO devices(uid,device) VALUES(NEW.uid,NEW.device) ON CONFLICT(uid,device) DO NOTHING;
 SELECT RAISE(ABORT,'revoked') WHERE EXISTS(SELECT 1 FROM devices WHERE uid=NEW.uid AND device=NEW.device AND revoked IS NOT NULL);
 INSERT INTO streams(uid,app) VALUES(NEW.uid,NEW.app) ON CONFLICT(uid,app) DO NOTHING;
 INSERT INTO auth_sessions(token_hash,uid,device,app,csrf_hash,expires) VALUES(NEW.token_hash,NEW.uid,NEW.device,NEW.app,NEW.csrf_hash,NEW.expires);
END;
CREATE TABLE legacy_archives(uid TEXT,app TEXT,epoch INTEGER,digest TEXT NOT NULL,raw TEXT NOT NULL CHECK(json_valid(raw)),semantic_digest TEXT NOT NULL,created INTEGER NOT NULL DEFAULT(unixepoch()),PRIMARY KEY(uid,app,epoch,digest),FOREIGN KEY(uid,app) REFERENCES streams(uid,app)) WITHOUT ROWID;
CREATE TABLE legacy_baselines(uid TEXT,app TEXT,epoch INTEGER,digest TEXT NOT NULL,PRIMARY KEY(uid,app,epoch),FOREIGN KEY(uid,app,epoch,digest) REFERENCES legacy_archives(uid,app,epoch,digest)) WITHOUT ROWID;
CREATE TRIGGER baseline_guard BEFORE INSERT ON legacy_baselines BEGIN
 SELECT RAISE(ABORT,'baseline conflict') WHERE NOT EXISTS(SELECT 1 FROM streams WHERE uid=NEW.uid AND app=NEW.app AND epoch=NEW.epoch AND head=0);
END;

CREATE TABLE reports(uid TEXT,app TEXT,epoch INTEGER,rev INTEGER NOT NULL,body TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(uid,app,epoch),FOREIGN KEY(uid,app) REFERENCES streams(uid,app)) WITHOUT ROWID;
CREATE VIEW enroll AS SELECT NULL AS uid,NULL AS subject,NULL AS email,NULL AS invite,NULL AS device,NULL AS app,NULL AS token_hash,NULL AS csrf_hash,NULL AS expires WHERE 0;
CREATE TRIGGER enroll_insert INSTEAD OF INSERT ON enroll BEGIN
 INSERT INTO redeem VALUES(NEW.uid,NEW.subject,NEW.email,NEW.invite);
 INSERT INTO start_session VALUES(NEW.uid,NEW.device,NEW.app,NEW.token_hash,NEW.csrf_hash,NEW.expires);
END;

-- Immutable snapshots, one writer wins at each revision.
CREATE TABLE transfers(uid TEXT,app TEXT,epoch INTEGER,rev INTEGER CHECK(rev>0),raw TEXT NOT NULL CHECK(json_valid(raw)),digest TEXT NOT NULL,created INTEGER NOT NULL DEFAULT(unixepoch()),PRIMARY KEY(uid,app,epoch,rev),FOREIGN KEY(uid,app) REFERENCES streams(uid,app)) WITHOUT ROWID;
-- Apply once to a phase 8 staging DB before enabling the new Worker.
CREATE TABLE IF NOT EXISTS device_bases(
 uid TEXT, app TEXT, epoch INTEGER, device TEXT,
 rev INTEGER NOT NULL CHECK(rev>0),
 digest TEXT NOT NULL CHECK(length(digest)=64),
 confirmed INTEGER NOT NULL,
 PRIMARY KEY(uid,app,epoch,device),
 FOREIGN KEY(uid,device) REFERENCES devices(uid,device),
 FOREIGN KEY(uid,app,epoch,rev) REFERENCES transfers(uid,app,epoch,rev)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS request_windows(
 app TEXT, action TEXT, subject TEXT, minute INTEGER, hits INTEGER NOT NULL,
 PRIMARY KEY(app,action,subject,minute)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS window_age ON request_windows(minute);
CREATE INDEX IF NOT EXISTS challenge_age ON login_challenges(expires);
CREATE INDEX IF NOT EXISTS session_age ON auth_sessions(expires);
CREATE TABLE IF NOT EXISTS transfer_usage(
 uid TEXT,app TEXT, bytes INTEGER NOT NULL CHECK(bytes>=0), versions INTEGER NOT NULL CHECK(versions>=0),
 PRIMARY KEY(uid,app), FOREIGN KEY(uid,app) REFERENCES streams(uid,app)
) WITHOUT ROWID;
INSERT INTO transfer_usage(uid,app,bytes,versions)
 SELECT uid,app,sum(length(CAST(raw AS BLOB))),count(*) FROM transfers GROUP BY uid,app
 ON CONFLICT(uid,app) DO UPDATE SET bytes=excluded.bytes,versions=excluded.versions;
CREATE TRIGGER IF NOT EXISTS transfer_account AFTER INSERT ON transfers BEGIN
 INSERT INTO transfer_usage VALUES(NEW.uid,NEW.app,length(CAST(NEW.raw AS BLOB)),1)
 ON CONFLICT(uid,app) DO UPDATE SET bytes=bytes+excluded.bytes,versions=versions+1;
END;
