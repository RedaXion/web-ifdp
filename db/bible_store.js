const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pool, hasPostgres } = require('./pg');

const DATA_DIR = path.join(__dirname, '..', 'data', 'biblia');
const localDbPath = path.join(__dirname, 'local_dev.json');

let metaCache = null;
const versionCache = new Map();

function loadMeta() {
  if (!metaCache) {
    const p = path.join(DATA_DIR, 'meta.json');
    metaCache = JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return metaCache;
}

function getDefaultVersionCode() {
  const m = loadMeta();
  const def = (m.versions || []).find(v => v.default);
  return def ? def.code : 'rv1960';
}

function loadVersionData(code) {
  const meta = loadMeta();
  const valid = (meta.versions || []).some(v => v.code === code);
  const safeCode = valid ? code : getDefaultVersionCode();
  if (!versionCache.has(safeCode)) {
    const gzPath = path.join(DATA_DIR, `${safeCode}.json.gz`);
    const raw = zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8');
    versionCache.set(safeCode, JSON.parse(raw));
  }
  return { code: safeCode, data: versionCache.get(safeCode) };
}

function stripAccents(str) {
  return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function getChapter(versionCode, bookNum, chapterNum) {
  const meta = loadMeta();
  const b = Math.max(1, Math.min(66, parseInt(bookNum, 10) || 43));
  const bookMeta = meta.books.find(x => x.id === b) || meta.books[0];
  const c = Math.max(1, Math.min(bookMeta.chapters || 1, parseInt(chapterNum, 10) || 1));
  const { code, data } = loadVersionData(versionCode);
  const verses = (data[String(b)] && data[String(b)][String(c)]) || [];
  return {
    version: code,
    book: b,
    bookMeta,
    chapter: c,
    totalChapters: bookMeta.chapters,
    verses
  };
}

function searchBible(versionCode, query, limit = 40) {
  const cleanQ = stripAccents(query).trim();
  if (cleanQ.length < 2) return [];
  const meta = loadMeta();
  const { code, data } = loadVersionData(versionCode);
  const results = [];
  for (let b = 1; b <= 66; b++) {
    const bData = data[String(b)];
    if (!bData) continue;
    const bMeta = meta.books[b - 1];
    for (const [sc, verses] of Object.entries(bData)) {
      for (const v of verses) {
        if (stripAccents(v.t).includes(cleanQ)) {
          results.push({
            version: code,
            book: b,
            bookName: bMeta.name,
            bookAbbr: bMeta.abbr,
            chapter: Number(sc),
            verse: v.v,
            text: v.t
          });
          if (results.length >= limit) return results;
        }
      }
    }
  }
  return results;
}

// ==========================================================================
// PERSISTENCIA POR USUARIO (Resaltados, Notas y Progreso)
// ==========================================================================
function loadLocal() {
  if (!fs.existsSync(localDbPath)) return { bible_highlights: [], bible_progress: [] };
  const db = JSON.parse(fs.readFileSync(localDbPath, 'utf8'));
  if (!db.bible_highlights) db.bible_highlights = [];
  if (!db.bible_progress) db.bible_progress = [];
  return db;
}

function saveLocal(db) {
  fs.writeFileSync(localDbPath, JSON.stringify(db, null, 2));
}

function mapHighlight(r) {
  return {
    id: r.id,
    versionCode: r.version_code || 'rv1960',
    book: Number(r.book),
    chapter: Number(r.chapter),
    verse: Number(r.verse),
    color: r.color || 'amarillo',
    nota: r.nota || '',
    textoSnapshot: r.texto_snapshot || '',
    createdAt: r.created_at
  };
}

async function getUserHighlights(userId, filter = {}) {
  const meta = loadMeta();
  let rows = [];
  if (hasPostgres) {
    if (filter.book && filter.chapter) {
      rows = (await pool.query(
        'SELECT * FROM bible_highlights WHERE user_id = $1 AND book = $2 AND chapter = $3 ORDER BY verse ASC',
        [userId, Number(filter.book), Number(filter.chapter)]
      )).rows;
    } else {
      rows = (await pool.query(
        'SELECT * FROM bible_highlights WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200',
        [userId]
      )).rows;
    }
  } else {
    const db = loadLocal();
    rows = db.bible_highlights.filter(h => h.user_id === userId);
    if (filter.book && filter.chapter) {
      rows = rows.filter(h => Number(h.book) === Number(filter.book) && Number(h.chapter) === Number(filter.chapter))
        .sort((a, b) => Number(a.verse) - Number(b.verse));
    } else {
      rows = rows.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    }
  }
  return rows.map(r => {
    const m = mapHighlight(r);
    const bm = meta.books[m.book - 1];
    return { ...m, bookName: bm ? bm.name : `Libro ${m.book}`, bookAbbr: bm ? bm.abbr : '' };
  });
}

async function upsertUserHighlight(userId, data) {
  const id = `bh_${userId}_${Number(data.book)}_${Number(data.chapter)}_${Number(data.verse)}`;
  const validColors = ['amarillo', 'azul', 'verde', 'rosado', 'morado', 'naranjo'];
  const row = {
    id,
    user_id: userId,
    version_code: data.versionCode || getDefaultVersionCode(),
    book: Number(data.book),
    chapter: Number(data.chapter),
    verse: Number(data.verse),
    color: validColors.includes(data.color) ? data.color : 'amarillo',
    nota: (data.nota || '').trim(),
    texto_snapshot: (data.textoSnapshot || '').slice(0, 600),
    created_at: new Date().toISOString()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO bible_highlights (id, user_id, version_code, book, chapter, verse, color, nota, texto_snapshot)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (user_id, book, chapter, verse)
       DO UPDATE SET color = EXCLUDED.color, nota = EXCLUDED.nota, version_code = EXCLUDED.version_code, texto_snapshot = EXCLUDED.texto_snapshot, created_at = CURRENT_TIMESTAMP`,
      [row.id, row.user_id, row.version_code, row.book, row.chapter, row.verse, row.color, row.nota, row.texto_snapshot]
    );
  } else {
    const db = loadLocal();
    const ex = db.bible_highlights.find(h => h.user_id === userId && Number(h.book) === row.book && Number(h.chapter) === row.chapter && Number(h.verse) === row.verse);
    if (ex) Object.assign(ex, row);
    else db.bible_highlights.push(row);
    saveLocal(db);
  }
  return mapHighlight(row);
}

async function deleteUserHighlight(userId, book, chapter, verse) {
  if (hasPostgres) {
    await pool.query(
      'DELETE FROM bible_highlights WHERE user_id = $1 AND book = $2 AND chapter = $3 AND verse = $4',
      [userId, Number(book), Number(chapter), Number(verse)]
    );
  } else {
    const db = loadLocal();
    db.bible_highlights = db.bible_highlights.filter(h => !(h.user_id === userId && Number(h.book) === Number(book) && Number(h.chapter) === Number(chapter) && Number(h.verse) === Number(verse)));
    saveLocal(db);
  }
}

async function getUserProgress(userId) {
  const def = { versionCode: getDefaultVersionCode(), book: 43, chapter: 1, fontSize: 19, theme: 'claro' };
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM bible_progress WHERE user_id = $1', [userId]);
    if (!r.rows.length) return def;
    const p = r.rows[0];
    return {
      versionCode: p.version_code || def.versionCode,
      book: Number(p.book) || 43,
      chapter: Number(p.chapter) || 1,
      fontSize: Number(p.font_size) || 19,
      theme: p.theme || 'claro'
    };
  }
  const db = loadLocal();
  const p = db.bible_progress.find(x => x.user_id === userId);
  if (!p) return def;
  return {
    versionCode: p.version_code || def.versionCode,
    book: Number(p.book) || 43,
    chapter: Number(p.chapter) || 1,
    fontSize: Number(p.font_size) || 19,
    theme: p.theme || 'claro'
  };
}

async function saveUserProgress(userId, data) {
  const row = {
    user_id: userId,
    version_code: data.versionCode || getDefaultVersionCode(),
    book: Math.max(1, Math.min(66, parseInt(data.book, 10) || 43)),
    chapter: Math.max(1, parseInt(data.chapter, 10) || 1),
    font_size: Math.max(14, Math.min(30, parseInt(data.fontSize, 10) || 19)),
    theme: ['claro', 'sepia', 'oscuro'].includes(data.theme) ? data.theme : 'claro',
    updated_at: new Date().toISOString()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO bible_progress (user_id, version_code, book, chapter, font_size, theme, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,CURRENT_TIMESTAMP)
       ON CONFLICT (user_id)
       DO UPDATE SET version_code = EXCLUDED.version_code, book = EXCLUDED.book, chapter = EXCLUDED.chapter, font_size = EXCLUDED.font_size, theme = EXCLUDED.theme, updated_at = CURRENT_TIMESTAMP`,
      [row.user_id, row.version_code, row.book, row.chapter, row.font_size, row.theme]
    );
  } else {
    const db = loadLocal();
    const ex = db.bible_progress.find(x => x.user_id === userId);
    if (ex) Object.assign(ex, row);
    else db.bible_progress.push(row);
    saveLocal(db);
  }
  return {
    versionCode: row.version_code,
    book: row.book,
    chapter: row.chapter,
    fontSize: row.font_size,
    theme: row.theme
  };
}

const commentaryCache = new Map();
const COMMENTARY_NAMES = {
  plenitud: 'Biblia Plenitud',
  diariovivir: 'Biblia del Diario Vivir',
  matthewhenry: 'Comentario Matthew Henry'
};

function getCommentary(sourceCode, bookNum, chapterNum) {
  const code = COMMENTARY_NAMES[sourceCode] ? sourceCode : 'plenitud';
  if (!commentaryCache.has(code)) {
    const p = path.join(DATA_DIR, `${code}.json.gz`);
    if (!fs.existsSync(p)) return { source: COMMENTARY_NAMES[code], code, bookIntro: '', chapterIntro: '', entries: [] };
    const raw = zlib.gunzipSync(fs.readFileSync(p)).toString('utf8');
    commentaryCache.set(code, JSON.parse(raw));
  }
  const cache = commentaryCache.get(code);
  const b = String(parseInt(bookNum, 10) || 43);
  const c = String(parseInt(chapterNum, 10) || 1);
  const key = `${b}:${c}`;
  return {
    source: COMMENTARY_NAMES[code],
    code,
    book: Number(b),
    chapter: Number(c),
    bookIntro: (cache.books && cache.books[b]) || '',
    chapterIntro: (cache.chapters && cache.chapters[key]) || '',
    entries: (cache.verses && cache.verses[key]) || []
  };
}

function getPlenitudCommentary(bookNum, chapterNum) {
  return getCommentary('plenitud', bookNum, chapterNum);
}

module.exports = {
  loadMeta,
  getChapter,
  searchBible,
  getCommentary,
  getPlenitudCommentary,
  getUserHighlights,
  upsertUserHighlight,
  deleteUserHighlight,
  getUserProgress,
  saveUserProgress
};
