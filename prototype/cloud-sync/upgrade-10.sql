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
