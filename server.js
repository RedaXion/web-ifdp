const express = require('express');
const session = require('express-session');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const zlib = require('zlib');
const bcrypt = require('bcryptjs');
const multer = require('multer'); // added for file uploads
const fs = require('fs'); // file system utilities
const { pool, initDB } = require('./db/pg');
const worshipStore = require('./db/worship_store');
const churchStore = require('./db/church_store');
const extraStore = require('./db/ministries_extra_store');
const bibleStore = require('./db/bible_store');
const { IFDPSessionStore } = require('./db/session_store');
const { runDiscipuladoMigration2026 } = require('./db/discipulado_migration_2026');

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Limitador de tasa reutilizable por IP (en memoria, sin dependencias extra)
function createRateLimiter({ windowMs, max, message }) {
  const buckets = new Map();
  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [k, rec] of buckets.entries()) {
      if (rec.ts < cutoff) buckets.delete(k);
    }
  }, Math.max(60 * 1000, Math.min(windowMs, 10 * 60 * 1000)));
  if (timer.unref) timer.unref();
  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const rec = buckets.get(key);
    if (rec && (now - rec.ts) < windowMs) {
      if (rec.count >= max) {
        return res.status(429).json({ error: message || 'Demasiadas solicitudes. Intenta nuevamente en unos minutos.' });
      }
      rec.count += 1;
      return next();
    }
    buckets.set(key, { count: 1, ts: now });
    next();
  };
}

// Validación estricta de imágenes base64 (bloquea SVG/HTML para evitar XSS)
function isSafeRasterDataUrl(str) {
  return typeof str === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(str);
}

// Neutralizar fórmulas en exportación CSV (Excel/Sheets Formula Injection)
function csvCell(val) {
  let s = String(val === null || val === undefined ? '' : val);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

// Cabeceras de seguridad HTTP globales
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Content-Security-Policy', "base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'");
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// CORS restringido a orígenes propios de IFDP
const ALLOWED_ORIGINS = new Set([
  'https://ifdp.cl',
  'https://www.ifdp.cl',
  'http://localhost:3000',
  'http://localhost:8080',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:8080'
]);
app.use(cors({
  origin(origin, cb) {
    if (!origin || ALLOWED_ORIGINS.has(origin)) return cb(null, true);
    return cb(null, false);
  },
  credentials: true
}));
app.use('/api/', createRateLimiter({
  windowMs: 60 * 1000,
  max: 300,
  message: 'Límite temporal de solicitudes excedido. Espera un momento.'
}));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

const FORTY_FIVE_DAYS_MS = 45 * 24 * 60 * 60 * 1000;
const sessionStore = new IFDPSessionStore();
const SESSION_SECRET = process.env.SESSION_SECRET || (() => {
  console.warn('⚠️ SESSION_SECRET no está definido; usando clave aleatoria temporal (configura SESSION_SECRET en Railway).');
  return crypto.randomBytes(48).toString('hex');
})();

app.use(session({
  store: sessionStore,
  name: 'ifdp.sid',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  proxy: true,
  cookie: {
    maxAge: FORTY_FIVE_DAYS_MS, // 45 días (> 1 mes), se renueva en cada visita
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' ? 'auto' : false,
    sameSite: 'lax'
  }
}));

// Persistent upload directory (Railway) and hardened Multer config
const uploadDir = path.join(__dirname, 'persistent', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
const ALLOWED_UPLOAD_EXTS = new Set(['.pdf', '.ppt', '.pptx', '.doc', '.docx', '.xls', '.xlsx', '.jpg', '.jpeg', '.png', '.webp', '.gif']);
const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/jpeg', 'image/png', 'image/webp', 'image/gif'
]);
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = ALLOWED_UPLOAD_EXTS.has(ext) ? ext : '';
      cb(null, `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${safeExt}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_UPLOAD_EXTS.has(ext) || !ALLOWED_UPLOAD_MIMES.has(file.mimetype)) {
      return cb(new Error('Tipo de archivo no permitido. Solo PDF, Office o imágenes (JPG/PNG/WEBP/GIF).'));
    }
    cb(null, true);
  }
});
// Serve uploaded files via /uploads URL with safe download headers (nunca ejecutar HTML/SVG/JS)
app.use('/uploads', (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!/\.(jpg|jpeg|png|webp|gif|pdf)$/i.test(req.path || '')) {
    res.setHeader('Content-Disposition', 'attachment');
  }
  next();
}, express.static(uploadDir, { dotfiles: 'deny', index: false }));

// Super admin email constant
const SUPERADMIN_EMAIL = 'chris.rodval@gmail.com';

// --- Visit & Active User Tracking (BEFORE static) ---
const activeSessions = new Map();

app.use((req, res, next) => {
  // Solo contar usuarios autenticados como "activos"
  if (req.session?.user?.id) {
    activeSessions.set(req.session.user.id, Date.now());
  }
  // Contar visita solo cuando carga una página HTML
  if (req.path.endsWith('.html') || req.path === '/') {
    const sid = req.session?.id || req.ip;
    pool.query('INSERT INTO page_visits (session_id) VALUES ($1)', [sid]).catch(() => {});
  }
  next();
});

// Limpiar sesiones inactivas > 5 min cada 30s
setInterval(() => {
  const cutoff = Date.now() - 5 * 60 * 1000;
  for (const [sid, ts] of activeSessions.entries()) {
    if (ts < cutoff) activeSessions.delete(sid);
  }
}, 30000);

// Bloquear exposición directa de código fuente, bases de datos, seeds, biblias y archivos ocultos
app.use((req, res, next) => {
  const p = decodeURIComponent(req.path || '/').replace(/\\/g, '/').toLowerCase();
  const blockedPrefixes = ['/db/', '/data/', '/persistent/', '/node_modules/', '/scripts/', '/.git', '/.env'];
  if (p.startsWith('/.') || blockedPrefixes.some(pre => p === pre.replace(/\/$/, '') || p.startsWith(pre))) {
    return res.status(403).send('Acceso denegado');
  }
  // Permitir JS solo en /js/ y /sw.js; JSON solo en /manifest.json
  if (p.endsWith('.js') && !p.startsWith('/js/') && p !== '/sw.js') {
    return res.status(403).send('Acceso denegado');
  }
  if (p.endsWith('.json') && p !== '/manifest.json') {
    return res.status(403).send('Acceso denegado');
  }
  if (/\.(md|sql|sh|py|log|xlsx|xls|csv|bak|env|gz|bbli|cmt|cmti|sqlite|db)$/i.test(p)) {
    return res.status(403).send('Acceso denegado');
  }
  next();
});

// Servir la web principal de la iglesia (solo archivos públicos)
app.use(express.static(path.join(__dirname)));

app.get('/api/admin/stats', authRole(['admin']), async (req, res) => {
  try {
    const total = await pool.query('SELECT COUNT(*) FROM page_visits');
    const firstVisitRes = await pool.query('SELECT MIN(visited_at) as first_at FROM page_visits').catch(() => ({ rows: [{}] }));
    const today = await pool.query("SELECT COUNT(*) FROM page_visits WHERE visited_at >= CURRENT_DATE");
    const week = await pool.query("SELECT COUNT(*) FROM page_visits WHERE visited_at >= date_trunc('week', CURRENT_DATE)");
    const students = await pool.query("SELECT COUNT(*) FROM users WHERE role = 'student' AND nivel IS NOT NULL AND TRIM(nivel) <> ''");
    let servingCount = 0;
    try {
      const svRes = await pool.query(`
        SELECT COUNT(DISTINCT uid) as cnt FROM (
          SELECT mm.user_id as uid FROM ministry_members mm
          JOIN ministries m ON m.id = mm.ministry_id
          WHERE m.id <> 'min_dir' AND m.slug <> 'direccion'
          UNION
          SELECT m.director_user_id as uid FROM ministries m
          WHERE m.director_user_id IS NOT NULL AND m.id <> 'min_dir' AND m.slug <> 'direccion'
        ) t
      `);
      servingCount = parseInt(svRes.rows[0].cnt, 10) || 0;
    } catch (_) {}
    let songsCount = 0;
    let servicesCount = 0;
    let prayerCount = 0;
    try {
      const songs = await worshipStore.listSongs();
      const services = await worshipStore.listServices();
      songsCount = songs.length;
      servicesCount = services.length;
    } catch (_) {}
    try {
      const pr = await pool.query('SELECT COUNT(*) FROM prayer_requests');
      prayerCount = parseInt(pr.rows[0].count, 10) || 0;
    } catch (_) {}
    let hermandadCount = 0;
    let pushSubscribers = 0;
    try {
      const hm = await churchStore.listHermandad();
      hermandadCount = hm.length;
    } catch (_) {}
    try {
      const ns = await churchStore.getNotificationStats();
      pushSubscribers = ns.subscribers || 0;
    } catch (_) {}
    const firstAt = firstVisitRes.rows[0] && firstVisitRes.rows[0].first_at
      ? new Date(firstVisitRes.rows[0].first_at).toISOString().slice(0, 10)
      : null;
    res.json({
      totalVisits: parseInt(total.rows[0].count),
      firstVisitDate: firstAt,
      todayVisits: parseInt(today.rows[0].count),
      weekVisits: parseInt(week.rows[0].count),
      activeNow: activeSessions.size,
      studentCount: parseInt(students.rows[0].count),
      servingCount,
      songsCount,
      servicesCount,
      prayerCount,
      hermandadCount,
      pushSubscribers
    });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error' });
  }
});

// Helper helper para extract youtube ID
function getYoutubeId(url) {
  if (!url) return '';
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
  const match = url.match(regExp);
  return (match && match[2].length === 11) ? match[2] : url;
}

// --------------------------------------------------------------------------
// PREDICACIONES AUTOMÁTICAS DESDE YOUTUBE (@iglesiafamiliasdepaz)
// Filtra automáticamente SOLO predicaciones (excluye En Vivo, Podcasts y Shorts)
// --------------------------------------------------------------------------
const YT_CHANNEL_ID = process.env.YOUTUBE_CHANNEL_ID || 'UCcgpamwj34bvCGeYdbRsHMw';
const YT_PLAYLIST_ID = process.env.YOUTUBE_PREDICACIONES_PLAYLIST_ID || 'PLEG4s6HcHwsX-75dvyfti24gml4Dq9y3O';
let ytSermonsCache = { ts: 0, items: [] };

const FALLBACK_SERMONS = [
  {
    videoId: 'ftdDltX8JvM',
    titulo: 'Más Allá de las Apariencias',
    predicador: 'Pastor Christopher Rodríguez',
    numero: '120',
    fecha: '2026-12-21',
    thumbnail: 'https://i.ytimg.com/vi/ftdDltX8JvM/hqdefault.jpg',
    thumbnailHd: 'https://i.ytimg.com/vi/ftdDltX8JvM/maxresdefault.jpg',
    url: 'https://www.youtube.com/watch?v=ftdDltX8JvM'
  },
  {
    videoId: 'z7Od9oO_A7U',
    titulo: 'La Lucha',
    predicador: 'Apóstol Billy Bunster',
    numero: '119',
    fecha: '2026-12-20',
    thumbnail: 'https://i.ytimg.com/vi/z7Od9oO_A7U/hqdefault.jpg',
    thumbnailHd: 'https://i.ytimg.com/vi/z7Od9oO_A7U/maxresdefault.jpg',
    url: 'https://www.youtube.com/watch?v=z7Od9oO_A7U'
  },
  {
    videoId: 'SJEXdrOG85Y',
    titulo: 'Flancos Abiertos',
    predicador: 'Pastor Christopher Rodríguez',
    numero: '118',
    fecha: '2026-12-14',
    thumbnail: 'https://i.ytimg.com/vi/SJEXdrOG85Y/hqdefault.jpg',
    thumbnailHd: 'https://i.ytimg.com/vi/SJEXdrOG85Y/maxresdefault.jpg',
    url: 'https://www.youtube.com/watch?v=SJEXdrOG85Y'
  }
];

function decodeXmlEntities(str) {
  return (str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function isPredicacionEntry(title, link) {
  const t = title.toLowerCase();
  // Excluir Shorts, Podcasts, Transmisiones en Vivo y otros eventos
  if (link && link.includes('/shorts/')) return false;
  if (title.includes('#')) return false;
  const excluded = [
    'podcast',
    'familias con propósito',
    'familias con proposito',
    'reunión domingo',
    'reunion domingo',
    'reunión miércoles',
    'reunion miercoles',
    'en vivo',
    'transmisión',
    'transmision',
    'licenciatura',
    'orden de batalla',
    'invitación',
    'invitacion',
    'visita apostólica | iglesia',
    'visita apostolica | iglesia'
  ];
  if (excluded.some(k => t.includes(k))) return false;

  // Patrón oficial de predicaciones del canal: termina en "| 120" o menciona predicador
  if (/\|\s*\d+\s*$/.test(title)) return true;
  if (/(pastor|pastora|apóstol|apostol|maestro|profeta|evangelista)/i.test(title)) return true;
  return false;
}

function parseSermonMeta(rawTitle) {
  const parts = rawTitle.split('|').map(p => p.trim()).filter(Boolean);
  let numero = '';
  if (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) {
    numero = parts.pop();
  }
  const titulo = parts[0] || rawTitle;
  const predicador = parts.length > 1 ? parts[1] : 'Iglesia Familias de Paz';
  return { titulo, predicador, numero };
}

app.get('/api/youtube/predicaciones', async (req, res) => {
  const now = Date.now();
  if (ytSermonsCache.items.length > 0 && (now - ytSermonsCache.ts) < 30 * 60 * 1000) {
    return res.json({ source: 'cache', items: ytSermonsCache.items });
  }

  const feedUrl = YT_PLAYLIST_ID
    ? `https://www.youtube.com/feeds/videos.xml?playlist_id=${YT_PLAYLIST_ID}`
    : `https://www.youtube.com/feeds/videos.xml?channel_id=${YT_CHANNEL_ID}`;

  try {
    const response = await fetch(feedUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const xml = await response.text();
    const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
    const sermons = [];
    let match;

    while ((match = entryRegex.exec(xml)) !== null) {
      const block = match[1];
      const vidMatch = block.match(/<yt:videoId>(.*?)<\/yt:videoId>/);
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const pubMatch = block.match(/<published>(.*?)<\/published>/);
      const linkMatch = block.match(/<link[^>]+href="([^"]+)"/);
      if (!vidMatch || !titleMatch) continue;

      const videoId = vidMatch[1].trim();
      const rawTitle = decodeXmlEntities(titleMatch[1].trim());
      const link = linkMatch ? linkMatch[1] : `https://www.youtube.com/watch?v=${videoId}`;
      const fecha = pubMatch ? pubMatch[1].slice(0, 10) : '';

      if (YT_PLAYLIST_ID || isPredicacionEntry(rawTitle, link)) {
        const { titulo, predicador, numero } = parseSermonMeta(rawTitle);
        sermons.push({
          videoId,
          titulo,
          predicador,
          numero,
          fecha,
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          thumbnailHd: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${videoId}`
        });
      }
      if (sermons.length >= 12) break;
    }

    const finalItems = sermons.length > 0 ? sermons : FALLBACK_SERMONS;
    ytSermonsCache = { ts: now, items: finalItems };
    res.json({ source: YT_PLAYLIST_ID ? 'playlist' : 'rss-filtered', items: finalItems });
  } catch (err) {
    console.warn('YouTube RSS fallback:', err.message);
    res.json({ source: 'fallback', items: ytSermonsCache.items.length ? ytSermonsCache.items : FALLBACK_SERMONS });
  }
});

// --------------------------------------------------------------------------
// RUTAS DE AUTENTICACIÓN (con protección anti fuerza bruta por IP)
// --------------------------------------------------------------------------
const loginLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: 'Demasiados intentos. Espera unos minutos e intenta nuevamente.'
});
const scoreLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 30,
  message: 'Espera un momento antes de guardar otro puntaje.'
});
const publicFormLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 12,
  message: 'Has enviado varias solicitudes seguidas. Espera unos minutos.'
});

app.post('/api/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Usuario y contraseña requeridos.' });
  }
  const cleanUsername = username.trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!cleanUsername || !password || password.length > 200) {
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
  }
  try {
    const userRes = await pool.query(
      "SELECT * FROM users WHERE LOWER(TRIM(username)) = LOWER($1) OR LOWER(TRIM(COALESCE(email, ''))) = LOWER($1) OR LOWER(TRIM(nombre)) = LOWER($1)",
      [cleanUsername]
    );
    if (userRes.rows.length === 0) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    }
    const user = userRes.rows[0];

    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    }

    const mapped = churchStore.mapUser(user);
    const isSuper = Boolean(mapped.email && mapped.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase());
    req.session.user = { ...mapped, isSuperAdmin: isSuper, hasCounselingAccess: churchStore.hasCounselingAccess({ ...mapped, isSuperAdmin: isSuper }) };

    res.json({ success: true, user: req.session.user });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/me', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ authenticated: false });
  }
  const hasCounsel = churchStore.hasCounselingAccess(req.session.user);
  req.session.user.hasCounselingAccess = hasCounsel;
  res.json({ authenticated: true, user: req.session.user });
});

// Auto-actualización de perfil básico del hermano/usuario autenticado
app.put('/api/me/profile', async (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ error: 'No autorizado. Debe iniciar sesión.' });
  }
  const { nombre, email, rut, direccion, edad, sexo, telefono, fotoUrl, contactoEmergenciaNombre, contactoEmergenciaTelefono } = req.body;
  if (fotoUrl && !isSafeRasterDataUrl(fotoUrl)) {
    return res.status(400).json({ error: 'Formato de imagen inválido. Usa JPG, PNG, WEBP o GIF.' });
  }
  if (fotoUrl && fotoUrl.length > 3 * 1024 * 1024) {
    return res.status(400).json({ error: 'La imagen es demasiado grande.' });
  }
  try {
    const updated = await churchStore.updateHermano(req.session.user.id, {
      nombre, email, rut, direccion, edad, sexo, telefono, fotoUrl, contactoEmergenciaNombre, contactoEmergenciaTelefono
    }, true);
    if (!updated) return res.status(404).json({ error: 'Usuario no encontrado' });
    const isSuper = Boolean(updated.email && updated.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase());
    req.session.user = { ...updated, isSuperAdmin: isSuper };
    res.json({ success: true, user: req.session.user });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar el perfil' });
  }
});

// Middleware de protección por rol
function authRole(roles = []) {
  return (req, res, next) => {
    if (!req.session.user) {
      return res.status(401).json({ error: 'No autorizado. Debe iniciar sesión.' });
    }
    // Super‑admin bypass
    const isSuper = req.session.user.email && req.session.user.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase();
    if (isSuper) {
      req.session.user.isSuperAdmin = true;
      return next();
    }
    if (roles.length && !roles.includes(req.session.user.role)) {
      return res.status(403).json({ error: 'Acceso denegado. Rol insuficiente.' });
    }
    next();
  };
}

function authFinance(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'No autorizado. Debe iniciar sesión.' });
  }
  const u = req.session.user;
  const isSuper = u.email && u.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase();
  if (isSuper || u.role === 'admin' || u.permisoFinanzas) {
    return next();
  }
  return res.status(403).json({ error: 'Acceso denegado. Se requiere permiso de Finanzas.' });
}

function authDanzaLeader(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'No autorizado. Debe iniciar sesión.' });
  }
  const u = req.session.user;
  const isSuper = u.email && u.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase();
  if (isSuper || u.role === 'admin' || u.permisoDanzaLider) {
    return next();
  }
  return res.status(403).json({ error: 'Acceso denegado. Se requiere permiso de Líder de Danza Ruaj.' });
}

function authCunaLeader(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'No autorizado. Debe iniciar sesión.' });
  }
  const u = req.session.user;
  const isSuper = u.email && u.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase();
  if (isSuper || u.role === 'admin' || u.permisoCunaLider) {
    return next();
  }
  return res.status(403).json({ error: 'Acceso denegado. Se requiere permiso de Cuna Profética.' });
}

function authEvangelismoLeader(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'No autorizado. Debe iniciar sesión.' });
  }
  const u = req.session.user;
  const isSuper = u.email && u.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase();
  if (isSuper || u.role === 'admin' || u.permisoEvangelismoLider) {
    return next();
  }
  return res.status(403).json({ error: 'Acceso denegado. Se requiere permiso de Ministerio de Evangelismo.' });
}

function authSeguridadLeader(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'No autorizado. Debe iniciar sesión.' });
  }
  const u = req.session.user;
  const isSuper = u.email && u.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase();
  if (isSuper || u.role === 'admin' || u.permisoSeguridadLider) {
    return next();
  }
  return res.status(403).json({ error: 'Acceso denegado. Se requiere permiso de Área de Seguridad.' });
}

function authCafeteriaPOS(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'No autorizado. Debe iniciar sesión.' });
  }
  const u = req.session.user;
  const isSuper = u.email && u.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase();
  if (isSuper || u.role === 'admin' || u.permisoFinanzas || u.permisoCafeteriaLider) {
    return next();
  }
  return res.status(403).json({ error: 'Acceso reservado para encargadas de Cafetería Dulce Paz.' });
}

function authCounselingAccess(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'No autorizado. Debe iniciar sesión.' });
  }
  if (churchStore.hasCounselingAccess(req.session.user)) {
    return next();
  }
  return res.status(403).json({ error: 'Acceso confidencial reservado solo para pastores y administración.' });
}

// --------------------------------------------------------------------------
// RUTAS API - ESTUDIANTES (/discipulado)
// --------------------------------------------------------------------------
app.get('/api/student/dashboard', authRole(['student', 'paidagogo', 'admin']), async (req, res) => {
  const caller = req.session.user;
  const isAdminOrSuper = caller.role === 'admin' || (caller.email && caller.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase());
  // Prevención IDOR: un estudiante SOLO puede consultar su propio dashboard
  const userId = (caller.role === 'student' && !isAdminOrSuper) ? caller.id : (req.query.studentId || caller.id);
  try {
    const studentRes = await pool.query('SELECT id, nombre, nivel, foto_url as "fotoUrl" FROM users WHERE id = $1', [userId]);
    if (caller.role === 'paidagogo' && !isAdminOrSuper && req.query.studentId && studentRes.rows[0]?.nivel !== caller.nivel) {
      return res.status(403).json({ error: 'Acceso denegado. Solo puedes ver estudiantes de tu propio nivel.' });
    }
    // Para paidagogos: filtrar por su propio nivel, no por el del estudiante buscado
    const callerNivel = caller.nivel;
    const studentNivel = (caller.role === 'paidagogo' && !isAdminOrSuper) ? callerNivel : studentRes.rows[0]?.nivel;

    let classesQuery = 'SELECT id, titulo, nivel, numero_clase as "numeroClase", youtube_id as "youtubeId", ppt_url as "pptUrl", apunte_url as "apunteUrl", descripcion, anexos_youtube as "anexosYoutube", visible, archived, archive_year as "archiveYear" FROM classes WHERE nivel = $1 AND (archived IS NULL OR archived = false)';
    let classesParams = [studentNivel];

    if (req.session.user.role === 'student') {
      classesQuery += ' AND (visible = true OR visible IS NULL)';
    }
    classesQuery += ' ORDER BY COALESCE(numero_clase, 0) DESC, created_at DESC';

    const classesRes = await pool.query(classesQuery, classesParams);
    const evalRes = await pool.query('SELECT id, titulo, nivel, puntaje_total as "puntajeTotal", descripcion, preguntas_json as "preguntasJson" FROM evaluations WHERE nivel = $1 AND (archived IS NULL OR archived = false) ORDER BY created_at ASC', [studentNivel]);
    const subRes = await pool.query('SELECT evaluation_id as "evaluationId", puntaje_obtenido as "puntajeObtenido", puntaje_total as "puntajeTotal", nota, estado, created_at as "createdAt" FROM evaluation_submissions WHERE student_id = $1', [userId]).catch(() => ({ rows: [] }));
    const subMap = new Map(subRes.rows.map(s => [s.evaluationId, { ...s, nota: parseFloat(s.nota) }]));
    const sanitizedEvals = evalRes.rows.map(e => {
      let preguntas = [];
      try {
        const parsed = e.preguntasJson ? JSON.parse(e.preguntasJson) : [];
        if (Array.isArray(parsed)) {
          preguntas = parsed.map(q => ({
            id: q.id,
            tipo: q.tipo,
            pregunta: q.pregunta,
            puntos: Number(q.puntos) || 1,
            opciones: Array.isArray(q.opciones) ? q.opciones : []
          }));
        }
      } catch (_) {}
      return {
        id: e.id,
        titulo: e.titulo,
        nivel: e.nivel,
        puntajeTotal: e.puntajeTotal,
        descripcion: e.descripcion || '',
        preguntas,
        mySubmission: subMap.get(e.id) || null
      };
    });
    const gradesRes = await pool.query(`
      SELECT g.id, g.student_id as "studentId", g.evaluation_id as "evaluationId", g.unidad, g.puntaje_obtenido as "puntajeObtenido", g.puntaje_total as "puntajeTotal", g.nota, g.porcentaje, g.observaciones
      FROM grades g
      LEFT JOIN evaluations e ON e.id = g.evaluation_id
      WHERE g.student_id = $1 AND (
        (e.id IS NOT NULL AND (e.archived IS NULL OR e.archived = false))
        OR (g.evaluation_id IS NULL AND g.unidad IN (SELECT titulo FROM evaluations WHERE (archived IS NULL OR archived = false)))
      )
    `, [userId]);
    const attRes = await pool.query(`
      SELECT a.id, a.class_id as "classId", a.student_id as "studentId", a.status
      FROM attendance a
      JOIN classes c ON c.id = a.class_id
      WHERE a.student_id = $1 AND (c.archived IS NULL OR c.archived = false)
    `, [userId]);

    res.json({
      student: studentRes.rows.length > 0 ? studentRes.rows[0] : null,
      classes: classesRes.rows,
      evaluations: sanitizedEvals,
      grades: gradesRes.rows.map(g => ({...g, nota: parseFloat(g.nota)})),
      attendance: attRes.rows
    });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// Foto de perfil opcional del estudiante
app.post('/api/student/photo', authRole(['student', 'paidagogo', 'admin']), async (req, res) => {
  const { fotoUrl } = req.body;
  if (fotoUrl && !isSafeRasterDataUrl(fotoUrl)) {
    return res.status(400).json({ error: 'Formato de imagen inválido. Usa JPG, PNG, WEBP o GIF.' });
  }
  if (fotoUrl && fotoUrl.length > 3 * 1024 * 1024) {
    return res.status(400).json({ error: 'La imagen es demasiado grande. Intenta con una más liviana.' });
  }
  try {
    await pool.query('UPDATE users SET foto_url = $1 WHERE id = $2', [fotoUrl || null, req.session.user.id]);
    req.session.user.fotoUrl = fotoUrl || null;
    res.json({ success: true, fotoUrl: fotoUrl || null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar la foto de perfil' });
  }
});

app.delete('/api/student/photo', authRole(['student', 'paidagogo', 'admin']), async (req, res) => {
  try {
    await pool.query('UPDATE users SET foto_url = $1 WHERE id = $2', [null, req.session.user.id]);
    req.session.user.fotoUrl = null;
    res.json({ success: true, fotoUrl: null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar la foto de perfil' });
  }
});

// Función auxiliar para calcular el promedio de un estudiante
// Donde no se haya subido nota para una evaluación de su nivel, por defecto cuenta como 1.0
function calculateStudentAvg(student, evaluations, grades) {
  if (!student || student.role !== 'student') return 'N/A';
  const studentEvals = (evaluations || []).filter(e => e.nivel === student.nivel);
  const uGrades = (grades || []).filter(g => g.studentId === student.id);

  if (studentEvals.length > 0) {
    let sum = 0;
    studentEvals.forEach(e => {
      const gr = uGrades.find(g => (g.evaluationId && g.evaluationId === e.id) || g.unidad === e.titulo);
      if (gr && gr.nota !== undefined && gr.nota !== null && !isNaN(gr.nota)) {
        sum += parseFloat(gr.nota);
      } else {
        sum += 1.0; // donde no subió nota, por defecto tiene que ir un 1
      }
    });
    return (sum / studentEvals.length).toFixed(1);
  }

  if (uGrades.length > 0) {
    const valid = uGrades.filter(g => !isNaN(g.nota));
    if (valid.length > 0) {
      return (valid.reduce((acc, g) => acc + parseFloat(g.nota), 0) / valid.length).toFixed(1);
    }
  }

  return 'N/A';
}

// --------------------------------------------------------------------------
// RUTAS API - PAIDAGOGOS (/discipulado/paidagogos)
// --------------------------------------------------------------------------
app.get('/api/paidagogo/students', authRole(['paidagogo', 'admin']), async (req, res) => {
  try {
    // Filtrar por nivel del paidagogo (admin ve todo)
    const isSuper = req.session.user.email && req.session.user.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase();
    const isAdmin = req.session.user.role === 'admin' || isSuper;
    const userNivel = req.session.user.nivel;

    let studentsQuery, queryParams;
    if (isAdmin) {
      studentsQuery = 'SELECT id, nombre, username, email, role, nivel FROM users WHERE role = $1 ORDER BY nivel, nombre';
      queryParams = ['student'];
    } else {
      studentsQuery = 'SELECT id, nombre, username, email, role, nivel FROM users WHERE role = $1 AND nivel = $2 ORDER BY nombre';
      queryParams = ['student', userNivel];
    }

    const studentsRes = await pool.query(studentsQuery, queryParams);
    const gradesRes = await pool.query(`
      SELECT g.id, g.student_id as "studentId", g.evaluation_id as "evaluationId", g.unidad, g.puntaje_obtenido as "puntajeObtenido", g.puntaje_total as "puntajeTotal", g.nota, g.porcentaje, g.observaciones 
      FROM grades g
      LEFT JOIN evaluations e ON e.id = g.evaluation_id
      WHERE (e.id IS NOT NULL AND (e.archived IS NULL OR e.archived = false))
         OR (g.evaluation_id IS NULL AND g.unidad IN (SELECT titulo FROM evaluations WHERE (archived IS NULL OR archived = false)))
    `);
    const attRes = await pool.query(`
      SELECT a.class_id as "classId", a.student_id as "studentId", a.status
      FROM attendance a
      JOIN classes c ON c.id = a.class_id
      WHERE (c.archived IS NULL OR c.archived = false)
    `);
    const evalRes = await pool.query('SELECT id, titulo, nivel FROM evaluations WHERE (archived IS NULL OR archived = false)');
    const evaluations = evalRes.rows;

    const studentsWithGrades = studentsRes.rows.map(s => {
      const sGrades = gradesRes.rows.filter(g => g.studentId === s.id).map(g => ({...g, nota: parseFloat(g.nota)}));
      return {
        ...s,
        avgGrade: calculateStudentAvg(s, evaluations, sGrades),
        grades: sGrades,
        attendance: attRes.rows.filter(a => a.studentId === s.id)
      };
    });

    res.json(studentsWithGrades);
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});


app.post('/api/paidagogo/grades', authRole(['paidagogo', 'admin']), async (req, res) => {
  const { studentId, evaluacionId, evaluationId, unidad, nota: directNota, puntajeObtenido, puntajeTotal, observaciones } = req.body;
  const evalId = evaluacionId || evaluationId || null;
  const caller = req.session.user;
  const isAdminOrSuper = caller.role === 'admin' || (caller.email && caller.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase());
  if (caller.role === 'paidagogo' && !isAdminOrSuper) {
    const checkSt = await pool.query('SELECT nivel FROM users WHERE id = $1', [studentId]).catch(() => ({ rows: [] }));
    if (!checkSt.rows.length || checkSt.rows[0].nivel !== caller.nivel) {
      return res.status(403).json({ error: 'Solo puedes calificar estudiantes de tu propio nivel.' });
    }
  }

  let nota = null;
  let pTotal = 7.0;
  let pObtenido = null;
  let porcentaje = 0;

  if (directNota !== undefined && directNota !== null && directNota !== '') {
    nota = parseFloat(String(directNota).replace(',', '.'));
    if (isNaN(nota)) nota = 1.0;
    nota = Math.round(nota * 10) / 10;
    if (nota < 1.0) nota = 1.0;
    if (nota > 7.0) nota = 7.0;
    pObtenido = nota;
    pTotal = 7.0;
    porcentaje = Math.round((nota / 7.0) * 100);
  } else {
    pTotal = parseFloat(puntajeTotal) || 7.0;
    pObtenido = parseFloat(puntajeObtenido) || 0;
    const exigencia = pTotal * 0.6;
    if (pObtenido < exigencia) {
      nota = (pObtenido / exigencia) * 3 + 1;
    } else {
      nota = ((pObtenido - exigencia) / (pTotal * 0.4)) * 3 + 4;
    }
    nota = Math.round(nota * 10) / 10;
    if(nota < 1.0) nota = 1.0;
    if(nota > 7.0) nota = 7.0;
    porcentaje = Math.round((pObtenido / pTotal) * 100);
  }

  const newId = 'g_' + Date.now();

  try {
    await pool.query(
      'INSERT INTO grades (id, student_id, evaluation_id, unidad, puntaje_obtenido, puntaje_total, nota, porcentaje, observaciones) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [newId, studentId, evalId, unidad, pObtenido, pTotal, nota, porcentaje, observaciones || '']
    );

    res.json({ success: true, grade: { id: newId, studentId, evaluationId: evalId, unidad, puntajeObtenido: pObtenido, puntajeTotal: pTotal, nota, porcentaje, observaciones } });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar nota' });
  }
});

app.put('/api/paidagogo/grades/:id', authRole(['paidagogo', 'admin']), async (req, res) => {
  const gradeId = req.params.id;
  const { unidad, nota: directNota, puntajeObtenido, puntajeTotal, observaciones, evaluacionId, evaluationId } = req.body;

  try {
    const existing = await pool.query('SELECT * FROM grades WHERE id = $1', [gradeId]);
    if(existing.rows.length === 0) return res.status(404).json({ error: 'Calificación no encontrada' });
    const g = existing.rows[0];
    const caller = req.session.user;
    const isAdminOrSuper = caller.role === 'admin' || (caller.email && caller.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase());
    if (caller.role === 'paidagogo' && !isAdminOrSuper) {
      const checkSt = await pool.query('SELECT nivel FROM users WHERE id = $1', [g.student_id]).catch(() => ({ rows: [] }));
      if (!checkSt.rows.length || checkSt.rows[0].nivel !== caller.nivel) {
        return res.status(403).json({ error: 'Solo puedes editar notas de estudiantes de tu propio nivel.' });
      }
    }

    let nota = null;
    let pTotal = puntajeTotal !== undefined ? parseFloat(puntajeTotal) : parseFloat(g.puntaje_total);
    let pObtenido = puntajeObtenido !== undefined ? parseFloat(puntajeObtenido) : parseFloat(g.puntaje_obtenido);
    let porcentaje = g.porcentaje;

    if (directNota !== undefined && directNota !== null && directNota !== '') {
      nota = parseFloat(String(directNota).replace(',', '.'));
      if (isNaN(nota)) nota = 1.0;
      nota = Math.round(nota * 10) / 10;
      if (nota < 1.0) nota = 1.0;
      if (nota > 7.0) nota = 7.0;
      pObtenido = nota;
      pTotal = 7.0;
      porcentaje = Math.round((nota / 7.0) * 100);
    } else if (puntajeObtenido !== undefined || puntajeTotal !== undefined) {
      const exigencia = pTotal * 0.6;
      if (pObtenido < exigencia) {
        nota = (pObtenido / exigencia) * 3 + 1;
      } else {
        nota = ((pObtenido - exigencia) / (pTotal * 0.4)) * 3 + 4;
      }
      nota = Math.round(nota * 10) / 10;
      if(nota < 1.0) nota = 1.0;
      if(nota > 7.0) nota = 7.0;
      porcentaje = Math.round((pObtenido / pTotal) * 100);
    } else {
      nota = parseFloat(g.nota);
    }

    const newUnidad = unidad || g.unidad;
    const newObs = observaciones !== undefined ? observaciones : g.observaciones;
    const newEvalId = evaluacionId || evaluationId || g.evaluation_id || null;

    await pool.query(
      'UPDATE grades SET evaluation_id = $1, unidad = $2, puntaje_obtenido = $3, puntaje_total = $4, nota = $5, porcentaje = $6, observaciones = $7 WHERE id = $8',
      [newEvalId, newUnidad, pObtenido, pTotal, nota, porcentaje, newObs, gradeId]
    );

    res.json({ success: true });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.post('/api/paidagogo/attendance', authRole(['paidagogo', 'admin']), async (req, res) => {
  const { classId, absentStudentIds } = req.body;
  try {
    const caller = req.session.user;
    const isAdminOrSuper = caller.role === 'admin' || (caller.email && caller.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase());
    const classRes = await pool.query('SELECT nivel FROM classes WHERE id = $1', [classId]);
    if (!classRes.rows.length) return res.status(404).json({ error: 'Clase no encontrada' });
    if (caller.role === 'paidagogo' && !isAdminOrSuper && classRes.rows[0].nivel !== caller.nivel) {
      return res.status(403).json({ error: 'Solo puedes registrar asistencia para clases de tu propio nivel.' });
    }
    // Limpiar previa
    await pool.query('DELETE FROM attendance WHERE class_id = $1', [classId]);
    
    // Obtener estudiantes del mismo nivel que la clase
    const nivelId = classRes.rows[0].nivel; 
    const studentsRes = await pool.query(
      "SELECT id FROM users WHERE role = 'student' AND nivel = $1",
      [nivelId]
    );
    const students = studentsRes.rows;

    for (let student of students) {
      const status = absentStudentIds && absentStudentIds.includes(student.id) ? 'ausente' : 'presente';
      const attId = 'a_' + Date.now() + '_' + student.id;
      await pool.query(
        'INSERT INTO attendance (id, class_id, student_id, status) VALUES ($1, $2, $3, $4)',
        [attId, classId, student.id, status]
      );
    }
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - ADMIN (/discipulado/admin)
// --------------------------------------------------------------------------
app.get('/api/admin/overview', authRole(['admin']), async (req, res) => {
  try {
    const usersRes = await pool.query('SELECT id, username, nombre, email, role, nivel FROM users');
    const gradesRes = await pool.query(`
      SELECT g.id, g.student_id as "studentId", g.evaluation_id as "evaluationId", g.unidad, g.puntaje_obtenido as "puntajeObtenido", g.puntaje_total as "puntajeTotal", g.nota, g.porcentaje, g.observaciones 
      FROM grades g
      LEFT JOIN evaluations e ON e.id = g.evaluation_id
      WHERE (e.id IS NOT NULL AND (e.archived IS NULL OR e.archived = false))
         OR (g.evaluation_id IS NULL AND g.unidad IN (SELECT titulo FROM evaluations WHERE (archived IS NULL OR archived = false)))
    `);
    const attRes = await pool.query(`
      SELECT a.id, a.class_id as "classId", a.student_id as "studentId", a.status
      FROM attendance a
      JOIN classes c ON c.id = a.class_id
      WHERE (c.archived IS NULL OR c.archived = false)
    `);
    const classesRes = await pool.query('SELECT id, titulo, nivel, numero_clase as "numeroClase", youtube_id as "youtubeId", ppt_url as "pptUrl", apunte_url as "apunteUrl", descripcion, anexos_youtube as "anexosYoutube", visible, archived, archive_year as "archiveYear" FROM classes ORDER BY COALESCE(numero_clase, 0) DESC, created_at DESC');
    const evalRes = await pool.query('SELECT id, titulo, nivel, puntaje_total as "puntajeTotal", descripcion, preguntas_json as "preguntasJson", archived, archive_year as "archiveYear" FROM evaluations ORDER BY created_at ASC');
    let promotionsLog = [];
    try {
      const prRes = await pool.query('SELECT id, year, user_id as "userId", nombre, from_nivel as "fromNivel", to_nivel as "toNivel", status, nota, asistencia_pct as "asistenciaPct", condicion FROM discipulado_promotions_log ORDER BY year DESC, nombre ASC');
      promotionsLog = prRes.rows;
    } catch (_) {}
    const noaRes = await pool.query('SELECT id, pedagogo_id as "pedagogoId", evaluacion_id as "evaluacionId", archivo_url as "archivoUrl", fecha_subida as "fechaSubida" FROM nota_noa');
    const prayerRes = await pool.query('SELECT id, nombre, motivo, fecha FROM prayer_requests ORDER BY fecha DESC');

    const grades = gradesRes.rows.map(g => ({...g, nota: parseFloat(g.nota)}));
    const attendance = attRes.rows;
    const noas = noaRes.rows;
    const evaluations = evalRes.rows;
    const activeEvaluations = evaluations.filter(e => !e.archived);
    const prayerRequests = prayerRes.rows;

    const usersWithStats = usersRes.rows.map(u => {
      let avgGrade = calculateStudentAvg(u, activeEvaluations, grades);
      let uAtt = attendance.filter(a => a.studentId === u.id);
      let avgAtt = uAtt.length > 0 ? (uAtt.filter(a => a.status === 'presente').length / uAtt.length * 100).toFixed(0) + '%' : 'N/A';

      return { ...u, avgGrade, avgAttendance: avgAtt };
    });

    const enrolledStudents = usersWithStats.filter(u => u.role === 'student' && u.nivel && String(u.nivel).trim() !== '');
    const onlyHermandad = usersWithStats.filter(u => u.role !== 'student' || !u.nivel || String(u.nivel).trim() === '');
    const discipuladoSummary = {
      enrolledCount: enrolledStudents.length,
      onlyHermandadCount: onlyHermandad.length,
      promotedCount: promotionsLog.filter(p => String(p.status || '').toLowerCase().includes('promov') || String(p.status || '').toLowerCase().includes('gradu')).length,
      stayedCount: promotionsLog.filter(p => String(p.status || '').toLowerCase().includes('mantiene') || String(p.status || '').toLowerCase().includes('reprob')).length,
      byLevel: enrolledStudents.reduce((acc, s) => { acc[s.nivel] = (acc[s.nivel] || 0) + 1; return acc; }, {})
    };

    res.json({
      users: usersWithStats,
      classes: classesRes.rows,
      evaluations,
      grades,
      attendance,
      noas,
      prayerRequests,
      promotionsLog,
      discipuladoSummary
    });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.get('/api/admin/export', authRole(['admin']), async (req, res) => {
  try {
    const nivel = req.query.nivel;
    let usersQuery = 'SELECT id, username, nombre, email, role, nivel FROM users';
    let usersParams = [];
    if (nivel) {
      const nivelStr = nivel === '1' ? 'Nivel 1: Corderitos'
        : nivel === '2' ? 'Nivel 2: Tekníon'
        : nivel === '3' ? 'Nivel 3: Neaniskos'
        : 'Nivel 4: Érgates';
      usersQuery += ' WHERE nivel = $1';
      usersParams.push(nivelStr);
    }
    const usersRes = await pool.query(usersQuery, usersParams);
    const users = usersRes.rows;

    const gradesRes = await pool.query(`
      SELECT g.student_id as "studentId", g.evaluation_id as "evaluationId", g.unidad, g.nota
      FROM grades g
      LEFT JOIN evaluations e ON e.id = g.evaluation_id
      WHERE (e.id IS NOT NULL AND (e.archived IS NULL OR e.archived = false))
         OR (g.evaluation_id IS NULL AND g.unidad IN (SELECT titulo FROM evaluations WHERE (archived IS NULL OR archived = false)))
    `);
    const attRes = await pool.query(`
      SELECT a.student_id as "studentId", a.status
      FROM attendance a
      JOIN classes c ON c.id = a.class_id
      WHERE (c.archived IS NULL OR c.archived = false)
    `);
    const evalsRes = await pool.query('SELECT id, titulo, nivel FROM evaluations WHERE (archived IS NULL OR archived = false)');
    const evaluations = evalsRes.rows;

    let csv = 'ID,Nombre,Username,Email,Rol,Nivel,Promedio General,Asistencia (%)\n';
    users.forEach(u => {
      const uGrades = gradesRes.rows.filter(g => g.studentId === u.id);
      const avgGrade = calculateStudentAvg(u, evaluations, uGrades);
      
      const uAtt = attRes.rows.filter(a => a.studentId === u.id);
      const totalAtt = uAtt.length;
      const presentAtt = uAtt.filter(a => a.status === 'presente').length;
      const avgAtt = totalAtt > 0 ? Math.round((presentAtt/totalAtt)*100) + '%' : 'N/A';

      csv += [u.id, u.nombre, u.username, u.email, u.role, u.nivel, avgGrade, avgAtt].map(csvCell).join(',') + '\n';
    });

    res.header('Content-Type', 'text/csv; charset=utf-8');
    res.attachment('exportacion_ifdp.csv');
    res.send('\uFEFF' + csv); // Agrega BOM para Excel
  } catch(err) {
    console.error(err);
    res.status(500).send('Error');
  }
});

app.post('/api/paidagogo/noa', authRole(['paidagogo', 'admin']), upload.single('archivo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No se subió archivo' });
    const { evaluacionId } = req.body;
    const url = '/uploads/' + req.file.filename;
    await pool.query(
      'INSERT INTO nota_noa (pedagogo_id, evaluacion_id, archivo_url) VALUES ($1, $2, $3)',
      [req.session.user.id, evaluacionId || null, url]
    );
    res.json({ success: true, url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error' });
  }
});

app.post('/api/paidagogo/grades/batch', authRole(['paidagogo', 'admin']), upload.single('archivoNoa'), async (req, res) => {
  try {
    const { evaluacionId, evaluationId, unidad, gradesData } = req.body;
    const evalId = evaluacionId || evaluationId || null;

    let parsedGrades = gradesData;
    if (typeof gradesData === 'string') {
      try {
        parsedGrades = JSON.parse(gradesData);
      } catch (e) {
        parsedGrades = {};
      }
    }

    if (!parsedGrades || typeof parsedGrades !== 'object') {
      return res.status(400).json({ error: 'Datos de notas inválidos' });
    }

    // Resolver título de la evaluación si no viene explícito
    let evalTitulo = unidad;
    if (evalId && !evalTitulo) {
      const evalCheck = await pool.query('SELECT titulo FROM evaluations WHERE id = $1', [evalId]);
      if (evalCheck.rows.length > 0) {
        evalTitulo = evalCheck.rows[0].titulo;
      }
    }
    if (!evalTitulo) evalTitulo = 'Evaluación';

    for (const [studentId, rawVal] of Object.entries(parsedGrades)) {
      if (rawVal === '' || rawVal === null || rawVal === undefined) continue;

      const cleanStr = String(rawVal).replace(',', '.').trim();
      let nota = parseFloat(cleanStr);
      if (isNaN(nota)) continue;

      nota = Math.round(nota * 10) / 10;
      if (nota < 1.0) nota = 1.0;
      if (nota > 7.0) nota = 7.0;

      const pTotal = 7.0;
      const pObtenido = nota;
      const porcentaje = Math.round((nota / 7.0) * 100);

      // Buscar si el estudiante ya tiene registro para esta evaluación/unidad
      let existing = null;
      if (evalId) {
        existing = await pool.query(
          'SELECT id FROM grades WHERE student_id = $1 AND (evaluation_id = $2 OR unidad = $3)',
          [studentId, evalId, evalTitulo]
        );
      } else {
        existing = await pool.query(
          'SELECT id FROM grades WHERE student_id = $1 AND unidad = $2',
          [studentId, evalTitulo]
        );
      }

      if (existing && existing.rows.length > 0) {
        const gradeId = existing.rows[0].id;
        await pool.query(
          'UPDATE grades SET evaluation_id = $1, unidad = $2, puntaje_obtenido = $3, puntaje_total = $4, nota = $5, porcentaje = $6 WHERE id = $7',
          [evalId, evalTitulo, pObtenido, pTotal, nota, porcentaje, gradeId]
        );
      } else {
        const newId = 'g_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        await pool.query(
          'INSERT INTO grades (id, student_id, evaluation_id, unidad, puntaje_obtenido, puntaje_total, nota, porcentaje, observaciones) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
          [newId, studentId, evalId, evalTitulo, pObtenido, pTotal, nota, porcentaje, '']
        );
      }
    }

    if (req.file) {
      const url = '/uploads/' + req.file.filename;
      await pool.query(
        'INSERT INTO nota_noa (pedagogo_id, evaluacion_id, archivo_url) VALUES ($1, $2, $3)',
        [req.session.user.id, evalId, url]
      );
    }

    res.json({ success: true });
  } catch(err) {
    console.error('Error al guardar notas batch:', err);
    res.status(500).json({ error: 'Error del servidor al guardar las notas' });
  }
});

// Crear evaluación (manual o formulario interactivo con autocalificación)
app.post('/api/admin/evaluations', authRole(['admin', 'paidagogo']), async (req, res) => {
  const { titulo, nivel, puntajeTotal, descripcion, preguntas } = req.body;
  const caller = req.session.user;
  const isAdminOrSuper = caller.role === 'admin' || (caller.email && caller.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase());
  const targetNivel = (caller.role === 'paidagogo' && !isAdminOrSuper) ? caller.nivel : nivel;
  const newId = 'e_' + Date.now();
  const qArr = Array.isArray(preguntas) ? preguntas.filter(q => q && String(q.pregunta || '').trim()) : [];
  const totalFromQs = qArr.reduce((acc, q) => acc + (Number(q.puntos) || 1), 0);
  const pTotal = qArr.length > 0 ? totalFromQs : (parseFloat(puntajeTotal) || 7.0);
  const preguntasJson = qArr.length > 0 ? JSON.stringify(qArr) : null;
  try {
    await pool.query(
      'INSERT INTO evaluations (id, titulo, nivel, puntaje_total, descripcion, preguntas_json) VALUES ($1, $2, $3, $4, $5, $6)',
      [newId, titulo, targetNivel, pTotal, descripcion || '', preguntasJson]
    );
    res.json({ success: true, id: newId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear la evaluación' });
  }
});

// Enviar respuestas de estudiante a una prueba interactiva (autocalifica alternativa y múltiple)
app.post('/api/student/evaluations/:id/submit', authRole(['student', 'paidagogo', 'admin']), async (req, res) => {
  const evalId = req.params.id;
  const studentId = req.session.user.id;
  const respuestas = req.body.respuestas || {};
  try {
    const existingSub = await pool.query('SELECT id, nota FROM evaluation_submissions WHERE evaluation_id = $1 AND student_id = $2', [evalId, studentId]);
    if (existingSub.rows.length > 0) {
      return res.status(409).json({ error: `Ya enviaste esta evaluación (nota ${existingSub.rows[0].nota}). No se permiten reintentos.` });
    }
    const eRes = await pool.query('SELECT * FROM evaluations WHERE id = $1', [evalId]);
    if (!eRes.rows.length) return res.status(404).json({ error: 'Evaluación no encontrada' });
    const ev = eRes.rows[0];
    const preguntas = ev.preguntas_json ? JSON.parse(ev.preguntas_json) : [];
    if (!preguntas.length) return res.status(400).json({ error: 'Esta evaluación no tiene preguntas interactivas.' });

    let puntajeObtenido = 0;
    let puntajeTotal = 0;
    let tieneDesarrollo = false;

    for (const q of preguntas) {
      const pts = Number(q.puntos) || 1;
      puntajeTotal += pts;
      const ans = respuestas[q.id];
      if (q.tipo === 'alternativa') {
        const correct = Array.isArray(q.correctas) ? Number(q.correctas[0]) : -1;
        if (ans !== undefined && ans !== null && ans !== '' && Number(ans) === correct) {
          puntajeObtenido += pts;
        }
      } else if (q.tipo === 'multiple') {
        const expected = (Array.isArray(q.correctas) ? q.correctas.map(Number) : []).sort((a, b) => a - b);
        const given = (Array.isArray(ans) ? ans.map(Number) : []).sort((a, b) => a - b);
        if (expected.length > 0 && expected.length === given.length && expected.every((v, i) => v === given[i])) {
          puntajeObtenido += pts;
        }
      } else if (q.tipo === 'desarrollo') {
        tieneDesarrollo = true;
      }
    }

    // Escala chilena 1.0 a 7.0 (60% exigencia)
    const p60 = puntajeTotal * 0.6;
    let nota = 1.0;
    if (puntajeTotal > 0) {
      if (puntajeObtenido >= p60) {
        nota = 4.0 + 3.0 * ((puntajeObtenido - p60) / (puntajeTotal - p60 || 1));
      } else {
        nota = 1.0 + 3.0 * (puntajeObtenido / (p60 || 1));
      }
    }
    nota = Math.max(1.0, Math.min(7.0, Math.round(nota * 10) / 10));
    const pct = puntajeTotal > 0 ? Math.round((puntajeObtenido / puntajeTotal) * 100) : 0;
    const estado = tieneDesarrollo ? 'pendiente_revision' : 'calificada';
    const subId = 'sub_' + Date.now();

    await pool.query(
      `INSERT INTO evaluation_submissions (id, evaluation_id, student_id, respuestas_json, puntaje_obtenido, puntaje_total, nota, estado)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (evaluation_id, student_id)
       DO UPDATE SET respuestas_json=EXCLUDED.respuestas_json, puntaje_obtenido=EXCLUDED.puntaje_obtenido, puntaje_total=EXCLUDED.puntaje_total, nota=EXCLUDED.nota, estado=EXCLUDED.estado, created_at=CURRENT_TIMESTAMP`,
      [subId, evalId, studentId, JSON.stringify(respuestas), puntajeObtenido, puntajeTotal, nota, estado]
    );

    const gradeId = 'g_auto_' + evalId + '_' + studentId;
    const obs = tieneDesarrollo ? 'Prueba enviada (incluye desarrollo por revisar)' : `Autocalificada (${puntajeObtenido}/${puntajeTotal} pts)`;
    await pool.query('DELETE FROM grades WHERE student_id = $1 AND evaluation_id = $2', [studentId, evalId]);
    await pool.query(
      'INSERT INTO grades (id, student_id, evaluation_id, unidad, puntaje_obtenido, puntaje_total, nota, porcentaje, observaciones) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [gradeId, studentId, evalId, ev.titulo, puntajeObtenido, puntajeTotal, nota, pct, obs]
    );

    res.json({ success: true, puntajeObtenido, puntajeTotal, nota, porcentaje: pct, estado });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al enviar respuestas' });
  }
});

// Revisar entregas de una prueba (admin / paidagogo) — incluye preguntas legibles
app.get('/api/admin/evaluations/:id/submissions', authRole(['admin', 'paidagogo']), async (req, res) => {
  try {
    const [eRes, r] = await Promise.all([
      pool.query('SELECT id, titulo, nivel, descripcion, preguntas_json as "preguntasJson" FROM evaluations WHERE id = $1', [req.params.id]),
      pool.query(`
        SELECT s.id, s.student_id as "studentId", u.nombre as "studentNombre", s.respuestas_json as "respuestasJson",
               s.puntaje_obtenido as "puntajeObtenido", s.puntaje_total as "puntajeTotal", s.nota, s.estado, s.created_at as "createdAt"
        FROM evaluation_submissions s
        JOIN users u ON u.id = s.student_id
        WHERE s.evaluation_id = $1
        ORDER BY s.created_at DESC
      `, [req.params.id])
    ]);
    const ev = eRes.rows[0] || null;
    const preguntas = ev && ev.preguntasJson ? JSON.parse(ev.preguntasJson) : [];
    res.json({
      evaluation: ev ? { id: ev.id, titulo: ev.titulo, nivel: ev.nivel, preguntas } : null,
      submissions: r.rows.map(x => ({ ...x, nota: parseFloat(x.nota), respuestas: JSON.parse(x.respuestasJson || '{}') }))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar entregas' });
  }
});

// Juego escondido IFDP Runner: Ranking y puntajes
app.get('/api/game/leaderboard', async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT player_name as "playerName", MAX(score) as score, MAX(created_at) as "playedAt"
      FROM game_scores
      GROUP BY player_name
      ORDER BY score DESC
      LIMIT 10
    `);
    res.json({ scores: r.rows });
  } catch (err) {
    console.error(err);
    res.json({ scores: [] });
  }
});

app.post('/api/game/score', scoreLimiter, async (req, res) => {
  const score = Math.max(0, Math.min(999999, parseInt(req.body.score, 10) || 0));
  if (score <= 0) return res.json({ success: false });
  const user = req.session && req.session.user;
  const name = (user ? user.nombre : String(req.body.playerName || 'Anónimo')).trim().slice(0, 80) || 'Anónimo';
  try {
    await pool.query(
      'INSERT INTO game_scores (id, user_id, player_name, score) VALUES ($1,$2,$3,$4)',
      ['gs_' + Date.now() + '_' + Math.floor(Math.random() * 1000), user ? user.id : null, name, score]
    );
    res.json({ success: true, playerName: name, score });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'No se pudo guardar el puntaje' });
  }
});

// Crear usuario
app.post('/api/admin/users', authRole(['admin']), async (req, res) => {
  const { username, password, nombre, email, role, nivel } = req.body;
  try {
    const check = await pool.query('SELECT id FROM users WHERE LOWER(username) = LOWER($1)', [username]);
    if(check.rows.length > 0) return res.status(400).json({ error: 'El nombre de usuario ya existe' });

    const newId = 'u_' + Date.now();
    const hash = bcrypt.hashSync(password || '123456', 10);
    const uRole = role || 'student';
    const uNivel = nivel || 'Nivel 1: Corderitos';

    await pool.query(
      'INSERT INTO users (id, username, password_hash, nombre, email, role, nivel) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [newId, username, hash, nombre, email || '', uRole, uNivel]
    );

    res.json({ success: true, user: { id: newId, username, role: uRole } });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// Eliminar usuario
app.put('/api/admin/users/:id', authRole(['admin']), async (req, res) => {
  const { nombre, username, email, role, nivel, password } = req.body;
  try {
    if (password && password.trim() !== '') {
      const hash = bcrypt.hashSync(password, 10);
      await pool.query(
        'UPDATE users SET nombre = $1, username = $2, email = $3, role = $4, nivel = $5, password_hash = $6 WHERE id = $7',
        [nombre, username, email, role, nivel, hash, req.params.id]
      );
    } else {
      await pool.query(
        'UPDATE users SET nombre = $1, username = $2, email = $3, role = $4, nivel = $5 WHERE id = $6',
        [nombre, username, email, role, nivel, req.params.id]
      );
    }
    res.json({ success: true });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.delete('/api/admin/users/:id', authRole(['admin']), async (req, res) => {
  try {
    // ON DELETE CASCADE en grades y attendance lo manejará si está configurado
    await pool.query('DELETE FROM users WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// Editar/Crear Asistencia
app.put('/api/admin/attendance/:id', authRole(['admin']), async (req, res) => {
  const { status, classId, studentId } = req.body;
  const { id } = req.params;
  try {
    if (id && id !== 'undefined' && id !== 'null' && id !== 'new' && id !== '') {
      await pool.query('UPDATE attendance SET status = $1 WHERE id = $2', [status, id]);
    } else if (classId && studentId) {
      const existing = await pool.query('SELECT id FROM attendance WHERE class_id = $1 AND student_id = $2', [classId, studentId]);
      if (existing.rows.length > 0) {
        await pool.query('UPDATE attendance SET status = $1 WHERE id = $2', [status, existing.rows[0].id]);
      } else {
        const attId = 'a_' + Date.now() + '_' + studentId;
        await pool.query('INSERT INTO attendance (id, class_id, student_id, status) VALUES ($1, $2, $3, $4)', [attId, classId, studentId, status]);
      }
    }
    res.json({ success: true });
  } catch(err) {
    console.error('Error al guardar asistencia:', err);
    res.status(500).json({ error: 'Error del servidor al guardar asistencia' });
  }
});

app.post('/api/admin/attendance', authRole(['admin']), async (req, res) => {
  const { id, classId, studentId, status } = req.body;
  try {
    if (id && id !== 'undefined' && id !== 'null' && id !== 'new' && id !== '') {
      await pool.query('UPDATE attendance SET status = $1 WHERE id = $2', [status, id]);
    } else if (classId && studentId) {
      const existing = await pool.query('SELECT id FROM attendance WHERE class_id = $1 AND student_id = $2', [classId, studentId]);
      if (existing.rows.length > 0) {
        await pool.query('UPDATE attendance SET status = $1 WHERE id = $2', [status, existing.rows[0].id]);
      } else {
        const attId = 'a_' + Date.now() + '_' + studentId;
        await pool.query('INSERT INTO attendance (id, class_id, student_id, status) VALUES ($1, $2, $3, $4)', [attId, classId, studentId, status]);
      }
    } else {
      return res.status(400).json({ error: 'Faltan datos de la clase o estudiante' });
    }
    res.json({ success: true });
  } catch(err) {
    console.error('Error al guardar asistencia:', err);
    res.status(500).json({ error: 'Error del servidor al guardar asistencia' });
  }
});

// Crear/Subir clase con PPT y Youtube
app.post('/api/admin/classes', authRole(['admin']), async (req, res) => {
  const { titulo, nivel, numeroClase, youtubeUrl, pptUrl, apunteUrl, descripcion, anexos_youtube, visible } = req.body;
  const newId = 'c_' + Date.now();
  const yId = getYoutubeId(youtubeUrl);
  const isVisible = visible === true || visible === 'true';
  const parsedNum = (numeroClase !== undefined && numeroClase !== null && numeroClase !== '') ? parseInt(numeroClase, 10) : null;
  
  try {
    await pool.query(
      'INSERT INTO classes (id, titulo, nivel, numero_clase, youtube_id, ppt_url, apunte_url, descripcion, anexos_youtube, visible) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
      [newId, titulo, nivel || 'Nivel 1: Corderitos', isNaN(parsedNum) ? null : parsedNum, yId, pptUrl || '', apunteUrl || '', descripcion || '', anexos_youtube || '', isVisible]
    );
    res.json({ success: true, id: newId });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.put('/api/admin/classes/:id/toggle-visibility', authRole(['admin']), async (req, res) => {
  try {
    const classRes = await pool.query('SELECT visible FROM classes WHERE id = $1', [req.params.id]);
    if (classRes.rows.length === 0) {
      return res.status(404).json({ error: 'Clase no encontrada' });
    }
    const currentVisible = classRes.rows[0].visible !== false; // true if true or null
    const newVisible = !currentVisible;
    await pool.query('UPDATE classes SET visible = $1 WHERE id = $2', [newVisible, req.params.id]);
    res.json({ success: true, visible: newVisible });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.put('/api/admin/classes/:id', authRole(['admin']), async (req, res) => {
  const { titulo, nivel, numeroClase, youtubeUrl, pptUrl, apunteUrl, descripcion, anexos_youtube, visible } = req.body;
  const yId = getYoutubeId(youtubeUrl);
  const parsedNum = (numeroClase !== undefined && numeroClase !== null && numeroClase !== '') ? parseInt(numeroClase, 10) : null;
  const cleanNum = isNaN(parsedNum) ? null : parsedNum;
  
  try {
    if (visible !== undefined) {
      const isVisible = visible === true || visible === 'true';
      await pool.query(
        'UPDATE classes SET titulo = $1, nivel = $2, numero_clase = $3, youtube_id = $4, ppt_url = $5, apunte_url = $6, descripcion = $7, anexos_youtube = $8, visible = $9 WHERE id = $10',
        [titulo, nivel, cleanNum, yId, pptUrl || '', apunteUrl || '', descripcion || '', anexos_youtube || '', isVisible, req.params.id]
      );
    } else {
      await pool.query(
        'UPDATE classes SET titulo = $1, nivel = $2, numero_clase = $3, youtube_id = $4, ppt_url = $5, apunte_url = $6, descripcion = $7, anexos_youtube = $8 WHERE id = $9',
        [titulo, nivel, cleanNum, yId, pptUrl || '', apunteUrl || '', descripcion || '', anexos_youtube || '', req.params.id]
      );
    }
    res.json({ success: true });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.delete('/api/admin/classes/:id', authRole(['admin']), async (req, res) => {
  try {
    await pool.query('DELETE FROM classes WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// Archivar / desarchivar clase
app.post('/api/admin/classes/:id/archive', authRole(['admin']), async (req, res) => {
  try {
    const archived = req.body.archived !== false;
    const year = archived ? (parseInt(req.body.year, 10) || 2026) : null;
    await pool.query('UPDATE classes SET archived = $1, archive_year = $2 WHERE id = $3', [archived, year, req.params.id]);
    res.json({ success: true, archived, year });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al archivar clase' });
  }
});

// Reutilizar (clonar) clase archivada hacia el año activo 2027
app.post('/api/admin/classes/:id/clone-to-2027', authRole(['admin']), async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM classes WHERE id = $1', [req.params.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Clase no encontrada' });
    const c = r.rows[0];
    const newId = 'c_' + Date.now() + '_' + Math.floor(Math.random() * 100);
    await pool.query(
      'INSERT INTO classes (id, titulo, nivel, numero_clase, youtube_id, ppt_url, apunte_url, descripcion, anexos_youtube, visible) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [newId, c.titulo, c.nivel, c.numero_clase, c.youtube_id, c.ppt_url || '', c.apunte_url || '', c.descripcion || '', c.anexos_youtube || '', false]
    );
    res.json({ success: true, id: newId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al reutilizar clase en 2027' });
  }
});

app.post('/api/admin/evaluations/:id/clone-to-2027', authRole(['admin']), async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM evaluations WHERE id = $1', [req.params.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Evaluación no encontrada' });
    const e = r.rows[0];
    const newId = 'e_' + Date.now() + '_' + Math.floor(Math.random() * 100);
    await pool.query(
      'INSERT INTO evaluations (id, titulo, nivel, puntaje_total) VALUES ($1,$2,$3,$4)',
      [newId, e.titulo, e.nivel, e.puntaje_total]
    );
    res.json({ success: true, id: newId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al reutilizar evaluación en 2027' });
  }
});

app.delete('/api/admin/evaluations/:id', authRole(['admin']), async (req, res) => {
  try {
    await pool.query('DELETE FROM evaluations WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// Motivos de oración
app.post('/api/prayer-requests', publicFormLimiter, async (req, res) => {
  const { nombre, motivo } = req.body;
  if (!motivo) {
    return res.status(400).json({ error: 'El motivo de oración es requerido' });
  }
  try {
    await pool.query(
      'INSERT INTO prayer_requests (nombre, motivo) VALUES ($1, $2)',
      [nombre || 'Anónimo', motivo]
    );
    res.json({ success: true });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.delete('/api/admin/prayer-requests/:id', authRole(['admin']), async (req, res) => {
  try {
    await pool.query('DELETE FROM prayer_requests WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch(err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - ÁREA DE ADORACIÓN Y ÁREA DE DANZA Y COROS
// --------------------------------------------------------------------------
const ANY_MEMBER_ROLES = ['adoracion', 'danza', 'miembro', 'student', 'paidagogo', 'admin'];

// Lectura para hermanos (Adoración y Danza)
app.get('/api/worship/programacion', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const services = await worshipStore.listServices({ month: req.query.month });
    res.json({ services });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar la programación' });
  }
});

app.get('/api/worship/songs', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const songs = await worshipStore.listSongs();
    res.json({ songs });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar el repertorio' });
  }
});

// Administración exclusiva (Pastor Christopher / Director Admin)
app.get('/api/admin/worship/songs', authRole(['admin']), async (req, res) => {
  try {
    const songs = await worshipStore.listSongs();
    res.json({ songs });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.post('/api/admin/worship/songs', authRole(['admin']), async (req, res) => {
  if (!req.body.nombre || !req.body.nombre.trim()) {
    return res.status(400).json({ error: 'El nombre de la alabanza es obligatorio' });
  }
  try {
    const song = await worshipStore.createSong(req.body);
    res.json({ success: true, song });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear la alabanza' });
  }
});

app.put('/api/admin/worship/songs/:id', authRole(['admin']), async (req, res) => {
  try {
    const song = await worshipStore.updateSong(req.params.id, req.body);
    res.json({ success: true, song });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar la alabanza' });
  }
});

app.delete('/api/admin/worship/songs/:id', authRole(['admin']), async (req, res) => {
  try {
    await worshipStore.deleteSong(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar la alabanza' });
  }
});

app.get('/api/admin/worship/services', authRole(['admin']), async (req, res) => {
  try {
    const services = await worshipStore.listServices({ month: req.query.month });
    res.json({ services });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.post('/api/admin/worship/services', authRole(['admin']), async (req, res) => {
  if (!req.body.fecha) {
    return res.status(400).json({ error: 'La fecha de la reunión es obligatoria' });
  }
  try {
    const service = await worshipStore.createService(req.body);
    res.json({ success: true, service });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear la programación' });
  }
});

app.put('/api/admin/worship/services/:id', authRole(['admin']), async (req, res) => {
  try {
    const service = await worshipStore.updateService(req.params.id, req.body);
    if (!service) return res.status(404).json({ error: 'Reunión no encontrada' });
    res.json({ success: true, service });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar la programación' });
  }
});

app.delete('/api/admin/worship/services/:id', authRole(['admin']), async (req, res) => {
  try {
    await worshipStore.deleteService(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar la programación' });
  }
});

app.post('/api/admin/worship/services/:id/duplicate', authRole(['admin']), async (req, res) => {
  if (!req.body.fecha) {
    return res.status(400).json({ error: 'Debes indicar la nueva fecha' });
  }
  try {
    const service = await worshipStore.duplicateService(req.params.id, req.body.fecha, req.body.tipoReunion);
    if (!service) return res.status(404).json({ error: 'Reunión origen no encontrada' });
    res.json({ success: true, service });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al duplicar la programación' });
  }
});

app.post('/api/admin/worship/services/:id/items', authRole(['admin']), async (req, res) => {
  if (!req.body.nombre || !req.body.nombre.trim()) {
    return res.status(400).json({ error: 'El nombre de la alabanza es obligatorio' });
  }
  try {
    const item = await worshipStore.addServiceItem(req.params.id, req.body);
    res.json({ success: true, item });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al agregar alabanza' });
  }
});

app.put('/api/admin/worship/items/:itemId', authRole(['admin']), async (req, res) => {
  try {
    const item = await worshipStore.updateServiceItem(req.params.itemId, req.body);
    if (!item) return res.status(404).json({ error: 'Alabanza no encontrada' });
    res.json({ success: true, item });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar alabanza' });
  }
});

app.delete('/api/admin/worship/items/:itemId', authRole(['admin']), async (req, res) => {
  try {
    await worshipStore.deleteServiceItem(req.params.itemId);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al quitar alabanza' });
  }
});

// Asistencia presencial por reunión (conectada a las fechas de Adoración y Danza)
app.put('/api/admin/worship/services/:id/attendance', authRole(['admin']), async (req, res) => {
  try {
    const service = await worshipStore.updateService(req.params.id, {
      asistentesPresenciales: req.body.asistentesPresenciales,
      notasAsistencia: req.body.notasAsistencia
    });
    if (!service) return res.status(404).json({ error: 'Reunión no encontrada' });
    res.json({ success: true, service });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar la asistencia de la reunión' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - LÍDERES DANZA RUAJ (Solo turno, notas, libre/coreografía, YT danza)
// --------------------------------------------------------------------------
app.put('/api/danza/services/:id', authDanzaLeader, async (req, res) => {
  try {
    const patch = {
      turnoDanza: req.body.turnoDanza,
      notasDanza: req.body.notasDanza
    };
    if (req.body.colorSemanal !== undefined) patch.colorSemanal = req.body.colorSemanal;
    if (req.body.colorHex !== undefined) patch.colorHex = req.body.colorHex;
    const service = await worshipStore.updateService(req.params.id, patch);
    if (!service) return res.status(404).json({ error: 'Reunión no encontrada' });
    res.json({ success: true, service });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar datos de Danza Ruahj' });
  }
});

// Área de Seguridad (turnos de guardia por reunión, conectado a las mismas reuniones de Adoración)
app.get('/api/seguridad/overview', authSeguridadLeader, async (req, res) => {
  try {
    const [services, members] = await Promise.all([
      worshipStore.listServices(),
      churchStore.listHermandad()
    ]);
    res.json({
      services,
      members: members.map(m => ({ id: m.id, nombre: m.nombre, telefono: m.telefono, contactoEmergenciaNombre: m.contactoEmergenciaNombre, contactoEmergenciaTelefono: m.contactoEmergenciaTelefono, ministerios: m.ministerios }))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar Área de Seguridad' });
  }
});

app.put('/api/seguridad/services/:id', authSeguridadLeader, async (req, res) => {
  try {
    const service = await worshipStore.updateService(req.params.id, {
      seguridadTurnos: req.body.seguridadTurnos,
      seguridadNotas: req.body.seguridadNotas
    });
    if (!service) return res.status(404).json({ error: 'Reunión no encontrada' });
    res.json({ success: true, service });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar turnos de Seguridad' });
  }
});

app.put('/api/danza/items/:itemId', authDanzaLeader, async (req, res) => {
  try {
    const item = await worshipStore.updateServiceItem(req.params.itemId, {
      modoDanza: req.body.modoDanza === 'coreografia' ? 'coreografia' : 'libre',
      notaDanza: req.body.notaDanza,
      youtubeDanzaUrl: req.body.youtubeDanzaUrl
    });
    if (!item) return res.status(404).json({ error: 'Alabanza no encontrada' });
    res.json({ success: true, item });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar la indicación de danza' });
  }
});

// Lista estricta de integrantes de Danza Ruahj para selectores de turno
app.get('/api/danza/members', authDanzaLeader, async (req, res) => {
  try {
    const members = await churchStore.getMinistryMembersBySlug('danza-ruaj');
    res.json({ members });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar integrantes de Danza Ruahj' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - ENSAYOS SEMANALES SEPARADOS (Adoración / Danza Ruahj / Corros IFDP)
// --------------------------------------------------------------------------
app.get('/api/worship/rehearsals', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const data = await churchStore.getWeeklyRehearsals(req.query.weekDate, req.query.ministry || 'adoracion');
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar los ensayos de la semana' });
  }
});

app.post('/api/worship/rehearsals', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const ministry = req.body.ministry || 'adoracion';
    const members = await churchStore.getMinistryMembersBySlug(ministry);
    const u = req.session.user;
    const isAdminOrSuper = u.role === 'admin' || (u.email || '').toLowerCase() === SUPERADMIN_EMAIL;
    const isLeader = (ministry === 'adoracion' && u.permisoAdoracionLider) || ((ministry === 'danza-ruaj' || ministry === 'coros-ifdp') && u.permisoDanzaLider);
    const isMember = members.some(m => m.id === u.id);
    if (!isAdminOrSuper && !isLeader && !isMember) {
      return res.status(403).json({ error: 'Solo los integrantes de este ministerio pueden registrar ensayo aquí.' });
    }
    const rec = await churchStore.logRehearsal(u.id, req.body.fecha, req.body.nota, ministry);
    res.json({ success: true, rehearsal: rec });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar ensayo' });
  }
});

// Programación de fechas de ensayo (con avisos automáticos 24h y 2h antes)
function canManageRehearsalSchedule(user, slug) {
  if (!user) return false;
  if (user.role === 'admin' || (user.email || '').toLowerCase() === SUPERADMIN_EMAIL.toLowerCase()) return true;
  if (slug === 'adoracion') return Boolean(user.permisoAdoracionLider);
  if (slug === 'danza-ruaj' || slug === 'coros-ifdp') return Boolean(user.permisoDanzaLider);
  return false;
}

app.get('/api/rehearsal-schedules', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const slug = req.query.ministry || undefined;
    const includePast = req.query.includePast === '1' || req.query.includePast === 'true';
    const schedules = await churchStore.listRehearsalSchedules({ ministrySlug: slug, includePast });
    const u = req.session.user;
    res.json({
      schedules,
      canManageAdoracion: canManageRehearsalSchedule(u, 'adoracion'),
      canManageDanza: canManageRehearsalSchedule(u, 'danza-ruaj')
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar fechas de ensayo' });
  }
});

app.post('/api/rehearsal-schedules', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  const slug = req.body.ministrySlug || req.body.ministry || 'adoracion';
  if (!canManageRehearsalSchedule(req.session.user, slug)) {
    return res.status(403).json({ error: 'Solo los líderes o administradores pueden programar ensayos de esta área.' });
  }
  try {
    const schedule = await churchStore.createRehearsalSchedule(req.body, req.session.user.id);
    res.json({ success: true, schedule });
  } catch (err) {
    res.status(400).json({ error: err.message || 'No se pudo programar el ensayo' });
  }
});

app.delete('/api/rehearsal-schedules/:id', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const existing = await churchStore.getRehearsalScheduleById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Ensayo no encontrado' });
    if (!canManageRehearsalSchedule(req.session.user, existing.ministrySlug)) {
      return res.status(403).json({ error: 'Solo los líderes o administradores pueden eliminar ensayos de esta área.' });
    }
    await churchStore.deleteRehearsalSchedule(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar ensayo' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - REGISTRO DE HERMANDAD (Base de datos centralizada)
// --------------------------------------------------------------------------
app.get('/api/admin/hermandad', authRole(['admin']), async (req, res) => {
  try {
    const members = await churchStore.listHermandad();
    res.json({ members });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar registro de hermandad' });
  }
});

app.post('/api/admin/hermandad/:id/relationships', authRole(['admin']), async (req, res) => {
  try {
    const rel = await churchStore.addMemberRelationship(req.params.id, req.body.relatedUserId, req.body.relacion);
    res.json({ success: true, relationship: rel });
  } catch (err) {
    res.status(400).json({ error: err.message || 'No se pudo agregar relación familiar' });
  }
});

app.delete('/api/admin/relationships/:relId', authRole(['admin']), async (req, res) => {
  try {
    await churchStore.deleteMemberRelationship(req.params.relId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar relación familiar' });
  }
});

app.post('/api/admin/hermandad', authRole(['admin']), async (req, res) => {
  if (!req.body.nombre || !req.body.username) {
    return res.status(400).json({ error: 'Nombre y usuario son obligatorios' });
  }
  try {
    const member = await churchStore.createHermano(req.body);
    res.json({ success: true, member });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar hermano (verifica que el usuario no exista)' });
  }
});

app.put('/api/admin/hermandad/:id', authRole(['admin']), async (req, res) => {
  try {
    const member = await churchStore.updateHermano(req.params.id, req.body, false);
    if (!member) return res.status(404).json({ error: 'Hermano no encontrado' });
    res.json({ success: true, member });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar datos del hermano' });
  }
});

app.delete('/api/admin/hermandad/:id', authRole(['admin']), async (req, res) => {
  try {
    await churchStore.deleteHermano(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar registro' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - FINANZAS (Seguridad estricta: solo Admin / permiso_finanzas)
// --------------------------------------------------------------------------
app.get('/api/finance/overview', authFinance, async (req, res) => {
  try {
    const data = await churchStore.getFinanceOverview();
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar finanzas' });
  }
});

app.get('/api/finance/members', authFinance, async (req, res) => {
  try {
    const all = await churchStore.listHermandad();
    res.json({ members: all.map(m => ({ id: m.id, nombre: m.nombre, rut: m.rut || '' })) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar listado de miembros' });
  }
});

app.get('/api/finance/services', authFinance, async (req, res) => {
  try {
    const services = await worshipStore.listServices();
    res.json({
      services: services.map(s => ({ id: s.id, fecha: s.fecha, tipoReunion: s.tipoReunion, titulo: s.titulo }))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar reuniones' });
  }
});

app.post('/api/finance/transactions', authFinance, async (req, res) => {
  if (!req.body.monto || Number(req.body.monto) <= 0) {
    return res.status(400).json({ error: 'Debes ingresar un monto mayor a 0' });
  }
  try {
    const tx = await churchStore.createFinanceTransaction(req.body, req.session.user.id);
    res.json({ success: true, transaction: tx });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar movimiento financiero' });
  }
});

app.delete('/api/finance/transactions/:id', authFinance, async (req, res) => {
  try {
    await churchStore.deleteFinanceTransaction(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar movimiento' });
  }
});

app.post('/api/finance/projects', authFinance, async (req, res) => {
  if (!req.body.nombre || !req.body.nombre.trim()) {
    return res.status(400).json({ error: 'El nombre del proyecto es obligatorio' });
  }
  try {
    const project = await churchStore.createFinanceProject(req.body);
    res.json({ success: true, project });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear proyecto' });
  }
});

app.delete('/api/finance/projects/:id', authFinance, async (req, res) => {
  try {
    await churchStore.deleteFinanceProject(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar proyecto' });
  }
});

// ---- CAFETERÍA DULCE PAZ (Dentro de Finanzas · authFinance estricto) ----
app.get('/api/finance/cafeteria/overview', authFinance, async (req, res) => {
  try {
    const data = await churchStore.getCafeteriaOverview();
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar Cafetería Dulce Paz' });
  }
});

app.post('/api/finance/cafeteria/sales', authFinance, async (req, res) => {
  if (!req.body.producto || !req.body.cantidad) {
    return res.status(400).json({ error: 'Producto y cantidad son obligatorios' });
  }
  try {
    const sale = await churchStore.addCafeteriaSale(req.body, req.session.user.id);
    res.json({ success: true, sale });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar venta' });
  }
});

app.delete('/api/finance/cafeteria/sales/:id', authFinance, async (req, res) => {
  try {
    await churchStore.deleteCafeteriaSale(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar venta' });
  }
});

app.post('/api/finance/cafeteria/purchases', authFinance, async (req, res) => {
  if (!req.body.producto) {
    return res.status(400).json({ error: 'Producto es obligatorio' });
  }
  try {
    const purchase = await churchStore.addCafeteriaPurchase(req.body, req.session.user.id);
    res.json({ success: true, purchase });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar compra' });
  }
});

app.delete('/api/finance/cafeteria/purchases/:id', authFinance, async (req, res) => {
  try {
    await churchStore.deleteCafeteriaPurchase(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar compra' });
  }
});

app.post('/api/finance/cafeteria/extras', authFinance, async (req, res) => {
  if (!req.body.concepto || !req.body.monto) {
    return res.status(400).json({ error: 'Concepto y monto son obligatorios' });
  }
  try {
    const extra = await churchStore.addCafeteriaExtra(req.body, req.session.user.id);
    res.json({ success: true, extra });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar movimiento extra' });
  }
});

app.delete('/api/finance/cafeteria/extras/:id', authFinance, async (req, res) => {
  try {
    await churchStore.deleteCafeteriaExtra(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar movimiento extra' });
  }
});

app.post('/api/finance/cafeteria/products', authFinance, async (req, res) => {
  if (!req.body.nombre) {
    return res.status(400).json({ error: 'Nombre del producto requerido' });
  }
  try {
    const product = await churchStore.upsertCafeteriaProduct(req.body);
    res.json({ success: true, product });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar producto' });
  }
});

app.delete('/api/finance/cafeteria/products/:id', authFinance, async (req, res) => {
  try {
    await churchStore.deleteCafeteriaProduct(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar producto' });
  }
});

// ---- PORTAL CAFETERÍA DULCE PAZ (SOLO STOCK Y PUNTO DE VENTA — SIN TOTALES FINANCIEROS) ----
app.get('/api/cafeteria/pos/overview', authCafeteriaPOS, async (req, res) => {
  try {
    const data = await churchStore.getCafeteriaPosOverview();
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar Cafetería Dulce Paz' });
  }
});

app.post('/api/cafeteria/pos/sales', authCafeteriaPOS, async (req, res) => {
  if (!req.body.producto || !req.body.cantidad) {
    return res.status(400).json({ error: 'Producto y cantidad son obligatorios' });
  }
  try {
    const sale = await churchStore.addCafeteriaSale({ ...req.body, syncFinanzas: false }, req.session.user.id);
    res.json({ success: true, sale });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar venta' });
  }
});

app.delete('/api/cafeteria/pos/sales/:id', authCafeteriaPOS, async (req, res) => {
  try {
    await churchStore.deleteCafeteriaSale(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar venta' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - ORGANIGRAMA VISUAL DE MINISTERIOS
// --------------------------------------------------------------------------
app.get('/api/admin/orgchart', authRole(['admin']), async (req, res) => {
  try {
    const [ministries, members] = await Promise.all([
      churchStore.getOrgChart(),
      churchStore.listHermandad()
    ]);
    res.json({
      ministries,
      members: members.map(m => ({ id: m.id, nombre: m.nombre, username: m.username, sexo: m.sexo, fotoUrl: m.fotoUrl }))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar organigrama' });
  }
});

app.post('/api/admin/ministries', authRole(['admin']), async (req, res) => {
  if (!req.body.nombre || !req.body.nombre.trim()) return res.status(400).json({ error: 'El nombre del ministerio es obligatorio' });
  try {
    const ministry = await churchStore.createMinistry(req.body);
    res.json({ success: true, ministry });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear ministerio' });
  }
});

app.delete('/api/admin/ministries/:id', authRole(['admin']), async (req, res) => {
  try {
    await churchStore.deleteMinistry(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Error al eliminar ministerio' });
  }
});

app.put('/api/admin/ministries/:id/director', authRole(['admin']), async (req, res) => {
  try {
    await churchStore.setMinistryDirector(req.params.id, req.body.directorUserId || null);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al asignar director' });
  }
});

app.put('/api/admin/ministries/:id/position', authRole(['admin']), async (req, res) => {
  try {
    await churchStore.updateMinistryPosition(req.params.id, req.body.posX, req.body.posY);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar posición' });
  }
});

app.post('/api/admin/ministries/:id/members', authRole(['admin']), async (req, res) => {
  if (!req.body.userId) return res.status(400).json({ error: 'Debes seleccionar un hermano' });
  try {
    await churchStore.addMinistryMember(req.params.id, req.body.userId, req.body.funcion, req.body.esLider);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al asignar hermano al ministerio' });
  }
});

app.delete('/api/admin/ministries/:id/members/:userId', authRole(['admin']), async (req, res) => {
  try {
    await churchStore.removeMinistryMember(req.params.id, req.params.userId);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al quitar hermano del ministerio' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - CHAT DE LÍDERES -> HERMANOS (Solo líderes pueden publicar)
// --------------------------------------------------------------------------
app.get('/api/ministries/:slugOrId/messages', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const data = await churchStore.getMinistryMessages(req.params.slugOrId);
    const canSend = await churchStore.canSendToMinistry(req.session.user, req.params.slugOrId);
    res.json({ ...data, canSend });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar mensajes del ministerio' });
  }
});

app.post('/api/ministries/:slugOrId/messages', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  const mensaje = (req.body.mensaje || '').trim();
  if (!mensaje) return res.status(400).json({ error: 'El mensaje no puede estar vacío' });
  try {
    const allowed = await churchStore.canSendToMinistry(req.session.user, req.params.slugOrId);
    if (!allowed) {
      return res.status(403).json({ error: 'Solo los líderes autorizados pueden enviar mensajes en este canal.' });
    }
    const created = await churchStore.postMinistryMessage(req.params.slugOrId, req.session.user.id, mensaje);
    if (!created) return res.status(404).json({ error: 'Ministerio no encontrado' });
    res.json({ success: true, message: { ...created, senderNombre: req.session.user.nombre } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al publicar el mensaje' });
  }
});

// Respuestas en hilo estilo Google Classroom (hermanos comentan en un aviso)
app.post('/api/ministries/messages/:messageId/replies', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  const mensaje = (req.body.mensaje || '').trim();
  if (!mensaje) return res.status(400).json({ error: 'El comentario no puede estar vacío' });
  try {
    const rep = await churchStore.addMinistryMessageReply(req.params.messageId, req.session.user.id, mensaje);
    res.json({ success: true, reply: { ...rep, senderNombre: req.session.user.nombre } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al publicar comentario' });
  }
});

// Chats y Notificaciones (Solo líderes y administradores pueden iniciar chats)
app.get('/api/private/inbox', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const [contacts, notifications] = await Promise.all([
      churchStore.getPrivateContactsForUser(req.session.user),
      churchStore.listMyNotifications(req.session.user.id)
    ]);
    res.json({
      canStartChat: churchStore.isLeaderOrAdmin(req.session.user),
      contacts,
      notifications
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar bandeja' });
  }
});

app.get('/api/private/contacts', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    res.json({
      canStartChat: churchStore.isLeaderOrAdmin(req.session.user),
      contacts: await churchStore.getPrivateContactsForUser(req.session.user)
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar contactos' });
  }
});

app.get('/api/private/messages/:otherUserId', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const [messages, closed] = await Promise.all([
      churchStore.getPrivateMessages(req.session.user.id, req.params.otherUserId),
      churchStore.isChatThreadClosed(req.session.user.id, req.params.otherUserId)
    ]);
    res.json({ messages, closed, canClose: churchStore.isLeaderOrAdmin(req.session.user) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar mensajes privados' });
  }
});

app.post('/api/private/threads/:otherUserId/close', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  if (!churchStore.isLeaderOrAdmin(req.session.user)) {
    return res.status(403).json({ error: 'Solo los líderes y administradores pueden cerrar una conversación.' });
  }
  try {
    const result = await churchStore.closeChatThread(req.session.user.id, req.params.otherUserId, req.session.user.id);
    res.json({ success: true, ...result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cerrar la conversación' });
  }
});

app.post('/api/private/messages/:otherUserId', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  const mensaje = (req.body.mensaje || '').trim();
  if (!mensaje) return res.status(400).json({ error: 'Mensaje vacío' });
  try {
    const msg = await churchStore.sendPrivateMessage(req.session.user.id, req.params.otherUserId, mensaje, req.session.user);
    res.json({ success: true, message: { ...msg, senderNombre: req.session.user.nombre } });
  } catch (err) {
    if (err.statusCode === 403) return res.status(403).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Error al enviar mensaje privado' });
  }
});

// Automatizaciones editables y creables
app.get('/api/admin/automations', authRole(['admin']), async (req, res) => {
  try {
    res.json({ automations: await churchStore.listAutomations() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al listar automatizaciones' });
  }
});

app.post('/api/admin/automations', authRole(['admin']), async (req, res) => {
  if (!req.body.mensaje) return res.status(400).json({ error: 'El mensaje es obligatorio' });
  try {
    res.json({ success: true, automation: await churchStore.upsertAutomation(req.body) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear automatización' });
  }
});

app.put('/api/admin/automations/:id', authRole(['admin']), async (req, res) => {
  try {
    res.json({ success: true, automation: await churchStore.upsertAutomation({ ...req.body, id: req.params.id }) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar automatización' });
  }
});

app.delete('/api/admin/automations/:id', authRole(['admin']), async (req, res) => {
  try {
    await churchStore.deleteAutomation(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar automatización' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - NOTIFICACIONES PUSH (WEB PUSH GRATIS)
// --------------------------------------------------------------------------
app.get('/api/push/public-key', (req, res) => {
  res.json({ publicKey: churchStore.getPublicVapidKey() });
});

app.post('/api/push/subscribe', createRateLimiter({ windowMs: 10 * 60 * 1000, max: 30 }), async (req, res) => {
  const sub = req.body.subscription || req.body;
  if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
    return res.status(400).json({ error: 'Suscripción push inválida' });
  }
  try {
    await churchStore.savePushSubscription(req.session?.user?.id || null, sub);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar suscripción push' });
  }
});

app.get('/api/admin/notifications', authRole(['admin']), async (req, res) => {
  try {
    const stats = await churchStore.getNotificationStats();
    res.json(stats);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener estadísticas de notificaciones' });
  }
});

app.post('/api/admin/notifications/send', authRole(['admin']), async (req, res) => {
  const titulo = (req.body.titulo || 'Iglesia Familias de Paz').trim();
  const mensaje = (req.body.mensaje || '').trim();
  const url = req.body.url || '/';
  const targetScope = req.body.targetScope || 'all';
  const targetUserId = req.body.targetUserId || null;
  if (!mensaje) return res.status(400).json({ error: 'El mensaje es obligatorio' });
  try {
    const result = await churchStore.sendBroadcastPush({ titulo, mensaje, url, dedupKey: null, targetScope, targetUserId });
    res.json({ success: true, ...result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al enviar notificación push' });
  }
});

app.delete('/api/admin/notifications/logs/:id', authRole(['admin']), async (req, res) => {
  try {
    await churchStore.deleteNotificationLog(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar registro' });
  }
});

app.delete('/api/admin/notifications/logs', authRole(['admin']), async (req, res) => {
  try {
    await churchStore.clearNotificationLogs();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al limpiar registros' });
  }
});

// Inscribir hermano existente de Hermandad en Escuela de Discipulado
app.post('/api/admin/discipulado/enroll', authRole(['admin']), async (req, res) => {
  const { userId, role, nivel } = req.body || {};
  if (!userId) return res.status(400).json({ error: 'Selecciona un hermano de Hermandad.' });
  const targetRole = role === 'paidagogo' ? 'paidagogo' : 'student';
  const targetNivel = nivel || 'Nivel 1: Corderitos';
  try {
    await pool.query('UPDATE users SET role = $1, nivel = $2 WHERE id = $3', [targetRole, targetNivel, userId]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al inscribir en Escuela de Discipulado' });
  }
});

// Programación unificada por Domingo / Miércoles (Adoración + Danza + Seguridad + Cuna)
app.get('/api/programacion/overview', authRole(ANY_MEMBER_ROLES), async (req, res) => {
  try {
    const [services, cuna, members] = await Promise.all([
      worshipStore.listServices(),
      extraStore.listCunaOverview().catch(() => ({ sessions: [] })),
      churchStore.listHermandad().catch(() => [])
    ]);
    res.json({
      services,
      cunaSessions: cuna.sessions || [],
      members: members.map(m => ({ id: m.id, nombre: m.nombre, ministerios: m.ministerios || [] }))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar Programación' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - CUNA PROFÉTICA
// --------------------------------------------------------------------------
app.get('/api/cuna/overview', authCunaLeader, async (req, res) => {
  try {
    res.json(await extraStore.listCunaOverview());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar Cuna Profética' });
  }
});

app.post('/api/cuna/children', authCunaLeader, async (req, res) => {
  if (!req.body.nombre || !req.body.nombre.trim()) return res.status(400).json({ error: 'El nombre del niño es obligatorio' });
  try {
    const child = await extraStore.createCunaChild(req.body);
    res.json({ success: true, child });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar niño' });
  }
});

app.put('/api/cuna/children/:id', authCunaLeader, async (req, res) => {
  try {
    const child = await extraStore.updateCunaChild(req.params.id, req.body);
    if (!child) return res.status(404).json({ error: 'Registro no encontrado' });
    res.json({ success: true, child });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar niño' });
  }
});

app.delete('/api/cuna/children/:id', authCunaLeader, async (req, res) => {
  try {
    await extraStore.deleteCunaChild(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar niño' });
  }
});

app.post('/api/cuna/sessions', authCunaLeader, async (req, res) => {
  try {
    const session = await extraStore.createCunaSession(req.body);
    res.json({ success: true, session });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear sesión de Cuna Profética' });
  }
});

app.delete('/api/cuna/sessions/:id', authCunaLeader, async (req, res) => {
  try {
    await extraStore.deleteCunaSession(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar sesión' });
  }
});

app.post('/api/cuna/sessions/:id/attendance', authCunaLeader, async (req, res) => {
  try {
    await extraStore.saveCunaAttendance(req.params.id, req.body.entries || []);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar asistencia infantil' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - MINISTERIO DE EVANGELISMO
// --------------------------------------------------------------------------
app.get('/api/evangelism/overview', authEvangelismoLeader, async (req, res) => {
  try {
    res.json(await extraStore.listEvangelismOverview());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar Evangelismo' });
  }
});

app.post('/api/evangelism/activities', authEvangelismoLeader, async (req, res) => {
  if (!req.body.titulo || !req.body.titulo.trim()) return res.status(400).json({ error: 'El título es obligatorio' });
  try {
    const activity = await extraStore.createEvangelismActivity(req.body);
    res.json({ success: true, activity });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar salida de evangelismo' });
  }
});

app.delete('/api/evangelism/activities/:id', authEvangelismoLeader, async (req, res) => {
  try {
    await extraStore.deleteEvangelismActivity(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar salida' });
  }
});

app.post('/api/evangelism/contacts', authEvangelismoLeader, async (req, res) => {
  if (!req.body.nombre || !req.body.nombre.trim()) return res.status(400).json({ error: 'El nombre del contacto es obligatorio' });
  try {
    const contact = await extraStore.createEvangelismContact(req.body);
    res.json({ success: true, contact });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al registrar contacto' });
  }
});

app.put('/api/evangelism/contacts/:id', authEvangelismoLeader, async (req, res) => {
  try {
    const contact = await extraStore.updateEvangelismContact(req.params.id, req.body);
    if (!contact) return res.status(404).json({ error: 'Contacto no encontrado' });
    res.json({ success: true, contact });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar contacto' });
  }
});

app.delete('/api/evangelism/contacts/:id', authEvangelismoLeader, async (req, res) => {
  try {
    await extraStore.deleteEvangelismContact(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar contacto' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - REPORTES PASTORALES CON IA + PDF (Exclusivo Admin / Pastor)
// --------------------------------------------------------------------------
app.get('/api/admin/ai-config', authRole(['admin']), async (req, res) => {
  try {
    res.json(await extraStore.getAIConfigStatus());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al consultar configuración IA' });
  }
});

app.put('/api/admin/ai-config', authRole(['admin']), async (req, res) => {
  try {
    const status = await extraStore.saveAIConfig({
      provider: req.body.provider || 'gemini',
      apiKey: req.body.apiKey
    });
    res.json({ success: true, ...status });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Error al guardar API Key de IA' });
  }
});

app.delete('/api/admin/ai-config', authRole(['admin']), async (req, res) => {
  try {
    res.json({ success: true, ...(await extraStore.clearAIConfig()) });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar API Key' });
  }
});

app.get('/api/admin/reports', authRole(['admin']), async (req, res) => {
  try {
    res.json({ reports: await extraStore.listPastoralReports() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al listar reportes' });
  }
});

app.post('/api/admin/reports/generate', authRole(['admin']), async (req, res) => {
  try {
    const tipo = req.body.tipo === 'mensual' ? 'mensual' : 'semanal';
    const report = await extraStore.generatePastoralReport({
      tipo,
      periodoInicio: req.body.periodoInicio || undefined,
      periodoFin: req.body.periodoFin || undefined,
      createdBy: req.session.user.id
    });
    res.json({ success: true, report });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al generar el reporte pastoral' });
  }
});

app.get('/api/admin/reports/:id/pdf', authRole(['admin']), async (req, res) => {
  try {
    const report = await extraStore.getPastoralReportById(req.params.id);
    if (!report) return res.status(404).json({ error: 'Reporte no encontrado' });
    const pdfBuf = await extraStore.buildReportPdfBuffer(report);
    const filename = `reporte-ifdp-${report.tipo}-${report.periodoFin || 'actual'}.pdf`;
    const disp = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disp}; filename="${filename}"`);
    res.send(pdfBuf);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al generar PDF del reporte' });
  }
});

app.delete('/api/admin/reports/:id', authRole(['admin']), async (req, res) => {
  try {
    await extraStore.deletePastoralReport(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar reporte' });
  }
});

// Rutas de Páginas HTML para Discipulado, Admin General, Adoración y Danza
app.get('/cuna-profetica', (req, res) => res.redirect(301, '/#cuna-profetica'));
app.get('/cuna-profetica.html', (req, res) => res.redirect(301, '/#cuna-profetica'));
app.get('/discipulado', (req, res) => {
  res.sendFile(path.join(__dirname, 'discipulado.html'));
});

app.get('/discipulado/paidagogos', (req, res) => {
  res.sendFile(path.join(__dirname, 'paidagogos.html'));
});

app.get('/discipulado/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});

app.get('/adoracion', (req, res) => {
  res.sendFile(path.join(__dirname, 'adoracion.html'));
});

app.get('/danza', (req, res) => {
  res.sendFile(path.join(__dirname, 'danza.html'));
});

app.get('/cafeteria', (req, res) => {
  res.sendFile(path.join(__dirname, 'cafeteria.html'));
});

app.get('/biblia', (req, res) => {
  res.sendFile(path.join(__dirname, 'biblia.html'));
});

app.get('/donaciones', (req, res) => {
  res.sendFile(path.join(__dirname, 'donaciones.html'));
});

app.get('/preguntas', (req, res) => {
  res.sendFile(path.join(__dirname, 'preguntas.html'));
});

app.get('/juego', (req, res) => {
  res.sendFile(path.join(__dirname, 'juego.html'));
});

app.get('/trivia', (req, res) => {
  res.sendFile(path.join(__dirname, 'trivia.html'));
});

app.get('/juegos', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// --------------------------------------------------------------------------
// RUTAS API - TRIVIA BÍBLICA RELÁMPAGO (Banco 1.200+ preguntas verificadas)
// --------------------------------------------------------------------------
let triviaBankCache = null;
function loadTriviaBank() {
  if (!triviaBankCache) {
    const p = path.join(__dirname, 'data', 'trivia', 'questions.json.gz');
    if (!fs.existsSync(p)) return [];
    const raw = zlib.gunzipSync(fs.readFileSync(p)).toString('utf8');
    triviaBankCache = JSON.parse(raw);
  }
  return triviaBankCache;
}

const triviaRoundTokens = new Map();
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [t, rec] of triviaRoundTokens.entries()) {
    if (rec.ts < cutoff) triviaRoundTokens.delete(t);
  }
}, 5 * 60 * 1000);

app.get('/api/trivia/meta', (req, res) => {
  const bank = loadTriviaBank();
  const catMap = {};
  const diffMap = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const q of bank) {
    catMap[q.c] = (catMap[q.c] || 0) + 1;
    diffMap[q.d] = (diffMap[q.d] || 0) + 1;
  }
  res.json({
    totalQuestions: bank.length,
    categories: Object.entries(catMap).map(([name, count]) => ({ name, count })),
    difficulties: [
      { id: 1, name: 'Corderitos', count: diffMap[1] || 0 },
      { id: 2, name: 'Tekníon', count: diffMap[2] || 0 },
      { id: 3, name: 'Neaniskos', count: diffMap[3] || 0 },
      { id: 4, name: 'Érgates', count: diffMap[4] || 0 }
    ]
  });
});

app.get('/api/trivia/questions', createRateLimiter({ windowMs: 60 * 1000, max: 40 }), (req, res) => {
  const bank = loadTriviaBank();
  if (!bank.length) return res.status(503).json({ error: 'Banco de preguntas no disponible.' });
  const cat = String(req.query.category || 'todas').trim();
  const diff = parseInt(req.query.difficulty, 10);
  const count = Math.max(5, Math.min(60, parseInt(req.query.count, 10) || 20));
  let poolQs = bank;
  if (cat && cat !== 'todas') {
    poolQs = poolQs.filter(q => q.c === cat);
  }
  if (!isNaN(diff) && diff >= 1 && diff <= 4) {
    poolQs = poolQs.filter(q => q.d === diff);
  }
  if (poolQs.length < 5) poolQs = bank;
  // Fisher-Yates shuffle
  const arr = poolQs.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  const picked = arr.slice(0, count);
  const roundToken = crypto.randomBytes(16).toString('hex');
  triviaRoundTokens.set(roundToken, { ts: Date.now(), count: picked.length });
  res.json({ roundToken, totalAvailable: poolQs.length, questions: picked });
});

app.get('/api/trivia/leaderboard', async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT player_name as "playerName",
             MAX(score) as score,
             MAX(correct_count) as "correctCount",
             MAX(max_streak) as "maxStreak",
             MAX(created_at) as "playedAt"
      FROM trivia_scores
      GROUP BY player_name
      ORDER BY score DESC
      LIMIT 10
    `);
    res.json({ scores: r.rows });
  } catch (err) {
    console.error(err);
    res.json({ scores: [] });
  }
});

app.post('/api/trivia/score', scoreLimiter, async (req, res) => {
  const { roundToken, mode, difficulty } = req.body || {};
  const score = Math.max(0, Math.min(100000, parseInt(req.body.score, 10) || 0));
  const correctCount = Math.max(0, Math.min(200, parseInt(req.body.correctCount, 10) || 0));
  const totalCount = Math.max(0, Math.min(200, parseInt(req.body.totalCount, 10) || 0));
  const maxStreak = Math.max(0, Math.min(200, parseInt(req.body.maxStreak, 10) || 0));
  if (score <= 0 || correctCount <= 0) return res.json({ success: false });
  if (roundToken && triviaRoundTokens.has(roundToken)) {
    const rec = triviaRoundTokens.get(roundToken);
    triviaRoundTokens.delete(roundToken);
    if ((Date.now() - rec.ts) < 2500) {
      return res.status(400).json({ error: 'Ronda demasiado rápida para validar.' });
    }
  }
  const user = req.session && req.session.user;
  const name = (user ? user.nombre : String(req.body.playerName || 'Anónimo')).replace(/[<>]/g, '').trim().slice(0, 60) || 'Anónimo';
  const safeMode = ['relampago', 'clasico', 'supervivencia'].includes(mode) ? mode : 'relampago';
  const safeDiff = ['mixto', '1', '2', '3', '4'].includes(String(difficulty)) ? String(difficulty) : 'mixto';
  try {
    await pool.query(
      'INSERT INTO trivia_scores (id, user_id, player_name, score, correct_count, total_count, mode, difficulty, max_streak) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      ['ts_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'), user ? user.id : null, name, score, correctCount, totalCount, safeMode, safeDiff, maxStreak]
    );
    res.json({ success: true, playerName: name, score });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'No se pudo guardar el puntaje' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - BIBLIA DIGITAL ESTILO YOUVERSION
// --------------------------------------------------------------------------
app.get('/api/biblia/meta', (req, res) => {
  try {
    const meta = bibleStore.loadMeta();
    const isAuth = Boolean(req.session && req.session.user);
    res.json({
      ...meta,
      authenticated: isAuth,
      versions: (meta.versions || []).map(v => ({
        ...v,
        locked: Boolean(v.requiresAuth && !isAuth)
      })),
      commentaries: [
        { code: 'plenitud', name: 'Biblia Plenitud', requiresAuth: false, locked: false },
        { code: 'diariovivir', name: 'Biblia del Diario Vivir', requiresAuth: true, locked: !isAuth },
        { code: 'matthewhenry', name: 'Comentario Matthew Henry', requiresAuth: true, locked: !isAuth }
      ]
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar metadatos de la Biblia' });
  }
});

app.get('/api/biblia/search', (req, res) => {
  try {
    let version = req.query.version || 'rv1960';
    const meta = bibleStore.loadMeta();
    const vm = (meta.versions || []).find(v => v.code === version);
    if (vm && vm.requiresAuth && !(req.session && req.session.user)) {
      version = 'rv1960';
    }
    const q = req.query.q || '';
    res.json({ results: bibleStore.searchBible(version, q, 50) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al buscar en la Biblia' });
  }
});

app.get('/api/biblia/user/state', async (req, res) => {
  if (!req.session?.user?.id) return res.status(401).json({ authenticated: false });
  try {
    const [progress, highlights] = await Promise.all([
      bibleStore.getUserProgress(req.session.user.id),
      bibleStore.getUserHighlights(req.session.user.id, {
        book: req.query.book,
        chapter: req.query.chapter
      })
    ]);
    res.json({ authenticated: true, progress, highlights });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar estado de lectura' });
  }
});

app.get('/api/biblia/user/highlights', async (req, res) => {
  if (!req.session?.user?.id) return res.status(401).json({ error: 'Debes iniciar sesión' });
  try {
    const highlights = await bibleStore.getUserHighlights(req.session.user.id);
    res.json({ highlights });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener tus resaltados' });
  }
});

app.post('/api/biblia/user/highlights', async (req, res) => {
  if (!req.session?.user?.id) return res.status(401).json({ error: 'Inicia sesión para guardar tus resaltados y notas' });
  try {
    const h = await bibleStore.upsertUserHighlight(req.session.user.id, req.body);
    res.json({ success: true, highlight: h });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar resaltado' });
  }
});

app.delete('/api/biblia/user/highlights/:book/:chapter/:verse', async (req, res) => {
  if (!req.session?.user?.id) return res.status(401).json({ error: 'Debes iniciar sesión' });
  try {
    await bibleStore.deleteUserHighlight(req.session.user.id, req.params.book, req.params.chapter, req.params.verse);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al quitar resaltado' });
  }
});

app.put('/api/biblia/user/progress', async (req, res) => {
  if (!req.session?.user?.id) return res.status(401).json({ error: 'Debes iniciar sesión' });
  try {
    const progress = await bibleStore.saveUserProgress(req.session.user.id, req.body);
    res.json({ success: true, progress });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al guardar progreso' });
  }
});

app.get('/api/biblia/comentarios/:source/:book/:chapter', (req, res) => {
  try {
    const src = String(req.params.source || 'plenitud').toLowerCase();
    if (src !== 'plenitud' && !(req.session && req.session.user)) {
      return res.status(401).json({ error: 'Inicia sesión para desbloquear este comentario bíblico.' });
    }
    res.json(bibleStore.getCommentary(src, req.params.book, req.params.chapter));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar comentario bíblico' });
  }
});

app.get('/api/biblia/:version/:book/:chapter', (req, res) => {
  try {
    const meta = bibleStore.loadMeta();
    const vm = (meta.versions || []).find(v => v.code === req.params.version);
    if (vm && vm.requiresAuth && !(req.session && req.session.user)) {
      return res.status(401).json({ error: 'Inicia sesión para desbloquear esta versión de la Biblia.' });
    }
    const data = bibleStore.getChapter(req.params.version, req.params.book, req.params.chapter);
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar el capítulo' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - CONSEJERÍA PASTORAL
// --------------------------------------------------------------------------
app.post('/api/counseling', publicFormLimiter, async (req, res) => {
  try {
    const created = await churchStore.createCounselingRequest(req.body || {}, req.session?.user || null);
    // Notificar push discretamente a administradores/pastores
    churchStore.sendBroadcastPush({
      titulo: created.urgente ? '🚨 Solicitud URGENTE de Consejería' : '🙏 Nueva solicitud de Consejería',
      mensaje: `Para: ${created.pastorDestino} · Revisa el módulo Consejería en el panel pastoral.`,
      url: '/admin',
      targetScope: 'admin'
    }).catch(() => {});
    res.json({ success: true, request: created });
  } catch (err) {
    res.status(400).json({ error: err.message || 'No se pudo enviar la solicitud' });
  }
});

app.get('/api/counseling/mine', async (req, res) => {
  if (!req.session?.user?.id) return res.status(401).json({ error: 'Inicia sesión' });
  try {
    res.json({ requests: await churchStore.listMyCounselingRequests(req.session.user.id) });
  } catch (err) {
    res.status(500).json({ error: 'Error al cargar tus solicitudes' });
  }
});

app.get('/api/admin/counseling', authCounselingAccess, async (req, res) => {
  try {
    const [requests, summary] = await Promise.all([
      churchStore.listCounselingRequests({ estado: req.query.estado || undefined, pastor: req.query.pastor || undefined }),
      churchStore.getCounselingSummary()
    ]);
    res.json({ requests, summary });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al cargar consejerías' });
  }
});

app.put('/api/admin/counseling/:id', authCounselingAccess, async (req, res) => {
  try {
    const updated = await churchStore.updateCounselingRequest(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Solicitud no encontrada' });
    res.json({ success: true, request: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar consejería' });
  }
});

app.post('/api/admin/counseling/:id/notify', authCounselingAccess, async (req, res) => {
  try {
    const list = await churchStore.listCounselingRequests();
    const item = list.find(x => x.id === req.params.id);
    if (!item || !item.userId) return res.status(400).json({ error: 'Este solicitante no tiene cuenta vinculada para notificación push.' });
    const msg = req.body.mensaje || `Tu consejería con ${item.pastorDestino} ${item.fechaAgendada ? 'fue agendada para: ' + item.fechaAgendada : 'fue actualizada a: ' + item.estado}.`;
    const result = await churchStore.sendBroadcastPush({
      titulo: '🙏 Actualización de tu Consejería Pastoral',
      mensaje: msg,
      url: '/',
      targetScope: 'user',
      targetUserId: item.userId
    });
    res.json({ success: true, result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al notificar' });
  }
});

app.delete('/api/admin/counseling/:id', authCounselingAccess, async (req, res) => {
  try {
    await churchStore.deleteCounselingRequest(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar solicitud' });
  }
});

// --------------------------------------------------------------------------
// RUTAS API - NOTAS DE LÍDERES (Para informes semanales y mensuales)
// --------------------------------------------------------------------------
function canManageLeaderNotes(user) {
  if (!user) return false;
  const isSuper = user.email && user.email.toLowerCase() === SUPERADMIN_EMAIL.toLowerCase();
  return isSuper || user.role === 'admin' || user.role === 'paidagogo' ||
    user.permisoAdoracionLider || user.permisoDanzaLider || user.permisoFinanzas ||
    user.permisoCunaLider || user.permisoEvangelismoLider || user.permisoSeguridadLider;
}

app.get('/api/leader-notes', async (req, res) => {
  if (!req.session?.user || !canManageLeaderNotes(req.session.user)) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  try {
    const notes = await churchStore.listLeaderNotes({
      ministrySlug: req.query.ministry || undefined,
      limit: parseInt(req.query.limit || '20', 10)
    });
    res.json({ notes });
  } catch (err) {
    res.status(500).json({ error: 'Error al cargar notas de líder' });
  }
});

app.post('/api/leader-notes', async (req, res) => {
  if (!req.session?.user || !canManageLeaderNotes(req.session.user)) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  try {
    const note = await churchStore.addLeaderNote(req.body || {}, req.session.user);
    res.json({ success: true, note });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Error al guardar nota' });
  }
});

app.delete('/api/leader-notes/:id', async (req, res) => {
  if (!req.session?.user || !canManageLeaderNotes(req.session.user)) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  try {
    await churchStore.deleteLeaderNote(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar nota' });
  }
});

// Manejador global de errores (evita filtrar stack traces al cliente)
app.use((err, req, res, next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'El archivo excede el límite máximo de 10 MB.' });
  }
  if (err && /Tipo de archivo no permitido/i.test(err.message || '')) {
    return res.status(400).json({ error: err.message });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Formato JSON inválido.' });
  }
  console.error('Unhandled error:', err && err.message ? err.message : err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Error interno del servidor.' });
});

// Arrancar Servidor
initDB()
  .then(() => worshipStore.seedWorshipIfEmpty())
  .then(() => churchStore.seedChurchModulesIfEmpty())
  .then(() => extraStore.seedExtraModulesIfEmpty())
  .then(() => runDiscipuladoMigration2026())
  .then(() => {
    churchStore.startNotificationScheduler(
      () => worshipStore.listServices(),
      (opts) => extraStore.generatePastoralReport(opts)
    );
    app.listen(PORT, () => {
      console.log(`====================================================`);
      console.log(`Servidor Iglesia Familias de Paz ejecutándose (Postgres)`);
      console.log(`Puerto: http://localhost:${PORT}`);
      console.log(`Web Oficial: http://localhost:${PORT}`);
      console.log(`Dashboard General Admin: http://localhost:${PORT}/admin`);
      console.log(`Área de Adoración: http://localhost:${PORT}/adoracion`);
      console.log(`Danza y Corros: http://localhost:${PORT}/danza`);
      console.log(`Discipulado Alumnos: http://localhost:${PORT}/discipulado`);
      console.log(`Discipulado Paidagogos: http://localhost:${PORT}/discipulado/paidagogos`);
      console.log(`====================================================`);
    });
  });
