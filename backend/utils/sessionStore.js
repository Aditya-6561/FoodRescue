const { Store } = require('express-session');
const { getDb } = require('../../database/database');

function expiration(session) {
  const value = Date.parse(session.cookie?.expires);
  return Number.isFinite(value) ? value : Date.now() + 86400000;
}

// Single-instance SQLite session storage. Session IDs are signed by Express;
// the database holds only server-side session data and expiry times.
class SQLiteSessionStore extends Store {
  get(sid, callback) {
    try {
      const conn = getDb();
      const row = conn.prepare('SELECT data FROM web_session WHERE sid=? AND expires_at>?').get(sid,Date.now());
      callback(null,row ? JSON.parse(row.data) : null);
    } catch (err) {callback(err);}
  }
  set(sid, session, callback = () => {}) {
    try {
      const conn=getDb();
      conn.prepare('DELETE FROM web_session WHERE expires_at<=?').run(Date.now());
      conn.prepare('INSERT INTO web_session (sid,data,expires_at) VALUES (?,?,?) ON CONFLICT(sid) DO UPDATE SET data=excluded.data,expires_at=excluded.expires_at').run(sid,JSON.stringify(session),expiration(session));
      callback(null);
    } catch (err) {callback(err);}
  }
  touch(sid, session, callback = () => {}) {
    try {
      getDb().prepare('UPDATE web_session SET expires_at=? WHERE sid=? AND expires_at>?').run(expiration(session),sid,Date.now());
      callback(null);
    } catch (err) {callback(err);}
  }
  destroy(sid, callback = () => {}) {
    try {getDb().prepare('DELETE FROM web_session WHERE sid=?').run(sid);callback(null);}
    catch (err) {callback(err);}
  }
}
module.exports = SQLiteSessionStore;
