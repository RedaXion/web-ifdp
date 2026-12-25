const session = require('express-session');
const fs = require('fs');
const path = require('path');
const { pool, hasPostgres } = require('./pg');

const localSessionsPath = path.join(__dirname, 'local_sessions.json');

class IFDPSessionStore extends session.Store {
  constructor() {
    super();
    this.ready = false;
    // Prune expired sessions every 6 hours
    this._pruneTimer = setInterval(() => {
      this.prune().catch(() => {});
    }, 6 * 60 * 60 * 1000);
    if (this._pruneTimer.unref) this._pruneTimer.unref();
  }

  _loadLocal() {
    try {
      if (!fs.existsSync(localSessionsPath)) return {};
      return JSON.parse(fs.readFileSync(localSessionsPath, 'utf8'));
    } catch {
      return {};
    }
  }

  _saveLocal(data) {
    try {
      fs.writeFileSync(localSessionsPath, JSON.stringify(data));
    } catch (_) {}
  }

  _getExpireDate(sess) {
    if (sess && sess.cookie && sess.cookie.expires) {
      return new Date(sess.cookie.expires);
    }
    const maxAge = (sess && sess.cookie && sess.cookie.maxAge) || (45 * 24 * 60 * 60 * 1000);
    return new Date(Date.now() + maxAge);
  }

  async ensureTable() {
    if (!hasPostgres || this.ready) return;
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        sid VARCHAR(255) PRIMARY KEY,
        sess JSONB NOT NULL,
        expire TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_user_sessions_expire ON user_sessions (expire);
    `);
    this.ready = true;
  }

  async prune() {
    if (hasPostgres) {
      await this.ensureTable();
      await pool.query('DELETE FROM user_sessions WHERE expire < NOW()');
      return;
    }
    const all = this._loadLocal();
    const now = Date.now();
    let changed = false;
    for (const sid of Object.keys(all)) {
      if (!all[sid] || new Date(all[sid].expire).getTime() < now) {
        delete all[sid];
        changed = true;
      }
    }
    if (changed) this._saveLocal(all);
  }

  get(sid, cb) {
    (async () => {
      if (hasPostgres) {
        await this.ensureTable();
        const r = await pool.query(
          'SELECT sess FROM user_sessions WHERE sid = $1 AND expire > NOW()',
          [sid]
        );
        return r.rows.length ? r.rows[0].sess : null;
      }
      const all = this._loadLocal();
      const rec = all[sid];
      if (!rec) return null;
      if (new Date(rec.expire).getTime() < Date.now()) {
        delete all[sid];
        this._saveLocal(all);
        return null;
      }
      return rec.sess;
    })()
      .then(sess => cb(null, sess))
      .catch(err => cb(err));
  }

  set(sid, sess, cb) {
    (async () => {
      const expire = this._getExpireDate(sess);
      if (hasPostgres) {
        await this.ensureTable();
        await pool.query(
          `INSERT INTO user_sessions (sid, sess, expire)
           VALUES ($1, $2::jsonb, $3)
           ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`,
          [sid, JSON.stringify(sess), expire.toISOString()]
        );
        return;
      }
      const all = this._loadLocal();
      all[sid] = { sess, expire: expire.toISOString() };
      this._saveLocal(all);
    })()
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }

  touch(sid, sess, cb) {
    (async () => {
      const expire = this._getExpireDate(sess);
      if (hasPostgres) {
        await this.ensureTable();
        await pool.query(
          'UPDATE user_sessions SET expire = $2 WHERE sid = $1',
          [sid, expire.toISOString()]
        );
        return;
      }
      const all = this._loadLocal();
      if (all[sid]) {
        all[sid].expire = expire.toISOString();
        this._saveLocal(all);
      }
    })()
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }

  destroy(sid, cb) {
    (async () => {
      if (hasPostgres) {
        await this.ensureTable();
        await pool.query('DELETE FROM user_sessions WHERE sid = $1', [sid]);
        return;
      }
      const all = this._loadLocal();
      if (all[sid]) {
        delete all[sid];
        this._saveLocal(all);
      }
    })()
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }
}

module.exports = { IFDPSessionStore };
