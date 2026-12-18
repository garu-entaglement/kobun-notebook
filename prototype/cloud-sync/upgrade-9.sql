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
