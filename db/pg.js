const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const hasPostgres = Boolean(process.env.DATABASE_URL);

// ==========================================================================
// MODO LOCALHOST SIN POSTGRES (Solo si no existe DATABASE_URL en entorno)
// En Railway siempre existe DATABASE_URL y se usa 100% PostgreSQL real.
// ==========================================================================
function createLocalPool() {
  const localDbPath = path.join(__dirname, 'local_dev.json');

  function getDefaultData() {
    return {
      page_visits: [],
      users: [
        {
          id: 'u_admin_1',
          nombre: 'Director Escuela Discipulado Christopher RodVal',
          username: 'admin',
          email: 'chris.rodval@gmail.com',
          password_hash: bcrypt.hashSync('admin123', 10),
          role: 'admin',
          nivel: 'Admin',
          foto_url: null,
          created_at: new Date().toISOString()
        },
        {
          id: 'u_paidagogo_1',
          nombre: 'Paidagogo Juan Pérez',
          username: 'paidagogo1',
          email: 'paidagogo@ifdp.cl',
          password_hash: bcrypt.hashSync('profe123', 10),
          role: 'paidagogo',
          nivel: 'Nivel 1: Corderitos',
          foto_url: null,
          created_at: new Date().toISOString()
        },
        {
          id: 'u_student_1',
          nombre: 'Juan Pérez',
          username: 'Juan Pérez',
          email: 'juan.perez@ifdp.cl',
          password_hash: bcrypt.hashSync('123456', 10),
          role: 'student',
          nivel: 'Nivel 1: Corderitos',
          foto_url: null,
          created_at: new Date().toISOString()
        },
        {
          id: 'u_student_2',
          nombre: 'María González',
          username: 'alumno1',
          email: 'maria@ifdp.cl',
          password_hash: bcrypt.hashSync('estudiante123', 10),
          role: 'student',
          nivel: 'Nivel 1: Corderitos',
          foto_url: null,
          created_at: new Date().toISOString()
        }
      ],
      classes: [
        {
          id: 'c_1',
          titulo: 'La Identidad del Hijo de Dios',
          nivel: 'Nivel 1: Corderitos',
          numero_clase: 1,
          youtube_id: '7lUWHMbaw_A',
          ppt_url: '',
          apunte_url: '',
          descripcion: 'Comprendemos el fundamento del nuevo nacimiento y nuestra adopción como hijos de Dios.',
          anexos_youtube: '',
          visible: true,
          created_at: '2026-08-01T10:00:00.000Z'
        },
        {
          id: 'c_2',
          titulo: 'El Poder de la Oración Diaria',
          nivel: 'Nivel 1: Corderitos',
          numero_clase: 2,
          youtube_id: '7lUWHMbaw_A',
          ppt_url: '',
          apunte_url: '',
          descripcion: 'Cómo cultivar una vida íntima de oración y comunión con el Espíritu Santo.',
          anexos_youtube: '',
          visible: true,
          created_at: '2026-08-08T10:00:00.000Z'
        }
      ],
      evaluations: [
        {
          id: 'e_1',
          titulo: 'Evaluación Unidad 1: Fundamentos',
          nivel: 'Nivel 1: Corderitos',
          puntaje_total: 30,
          created_at: '2026-08-10T10:00:00.000Z'
        },
        {
          id: 'e_2',
          titulo: 'Evaluación Unidad 2: Oración y Palabra',
          nivel: 'Nivel 1: Corderitos',
          puntaje_total: 30,
          created_at: '2026-08-24T10:00:00.000Z'
        }
      ],
      grades: [
        {
          id: 'g_1',
          student_id: 'u_student_1',
          evaluation_id: 'e_1',
          unidad: 'Evaluación Unidad 1: Fundamentos',
          puntaje_obtenido: 27,
          puntaje_total: 30,
          nota: 6.4,
          porcentaje: 90,
          observaciones: 'Excelente comprensión y participación en clase.',
          created_at: '2026-08-12T10:00:00.000Z'
        },
        {
          id: 'g_2',
          student_id: 'u_student_1',
          evaluation_id: 'e_2',
          unidad: 'Evaluación Unidad 2: Oración y Palabra',
          puntaje_obtenido: 25,
          puntaje_total: 30,
          nota: 5.9,
          porcentaje: 83,
          observaciones: 'Muy buen avance en el estudio bíblico.',
          created_at: '2026-08-26T10:00:00.000Z'
        }
      ],
      attendance: [
        { id: 'a_1', class_id: 'c_1', student_id: 'u_student_1', status: 'presente', created_at: '2026-08-01T10:00:00.000Z' },
        { id: 'a_2', class_id: 'c_2', student_id: 'u_student_1', status: 'presente', created_at: '2026-08-08T10:00:00.000Z' }
      ],
      nota_noa: [],
      prayer_requests: []
    };
  }

  function load() {
    if (!fs.existsSync(localDbPath)) {
      const def = getDefaultData();
      fs.writeFileSync(localDbPath, JSON.stringify(def, null, 2));
      return def;
    }
    const db = JSON.parse(fs.readFileSync(localDbPath, 'utf8'));
    if (!db.users || !db.classes) {
      const def = getDefaultData();
      const merged = { ...def, ...db };
      fs.writeFileSync(localDbPath, JSON.stringify(merged, null, 2));
      return merged;
    }
    return db;
  }

  function save(data) {
    fs.writeFileSync(localDbPath, JSON.stringify(data, null, 2));
  }

  function sortClassesDesc(list) {
    return list.slice().sort((a, b) => {
      const na = (a.numero_clase !== null && a.numero_clase !== undefined) ? Number(a.numero_clase) : -1;
      const nb = (b.numero_clase !== null && b.numero_clase !== undefined) ? Number(b.numero_clase) : -1;
      if (nb !== na) return nb - na;
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });
  }

  function mapClassRow(c) {
    return {
      id: c.id,
      titulo: c.titulo,
      nivel: c.nivel,
      numeroClase: c.numero_clase !== undefined ? c.numero_clase : null,
      youtubeId: c.youtube_id,
      pptUrl: c.ppt_url,
      apunteUrl: c.apunte_url,
      descripcion: c.descripcion,
      anexosYoutube: c.anexos_youtube,
      visible: c.visible !== false,
      archived: Boolean(c.archived),
      archiveYear: c.archive_year || null
    };
  }

  return {
    async query(sql, params = []) {
      const s = sql.replace(/\s+/g, ' ').trim();
      const db = load();

      // Page visits
      if (s.startsWith('INSERT INTO page_visits')) {
        db.page_visits.push({ id: db.page_visits.length + 1, session_id: params[0], visited_at: new Date().toISOString() });
        save(db);
        return { rows: [] };
      }
      if (s.startsWith('SELECT COUNT(*) FROM page_visits')) {
        return { rows: [{ count: String(db.page_visits.length) }] };
      }
      if (s.startsWith("SELECT COUNT(*) FROM users WHERE role = 'student'")) {
        return { rows: [{ count: String(db.users.filter(u => u.role === 'student').length) }] };
      }

      // Login
      if (s.startsWith('SELECT * FROM users WHERE LOWER(TRIM(username))')) {
        const needle = String(params[0] || '').trim().replace(/\s+/g, ' ').toLowerCase();
        const found = db.users.filter(u =>
          (u.username || '').trim().replace(/\s+/g, ' ').toLowerCase() === needle ||
          (u.email || '').trim().toLowerCase() === needle ||
          (u.nombre || '').trim().replace(/\s+/g, ' ').toLowerCase() === needle
        );
        return { rows: found };
      }

      // Update student photo
      if (s.startsWith('UPDATE users SET foto_url = $1 WHERE id = $2')) {
        const u = db.users.find(x => x.id === params[1]);
        if (u) {
          u.foto_url = params[0];
          save(db);
        }
        return { rows: u ? [u] : [] };
      }

      // Student profile
      if (s.startsWith('SELECT id, nombre, nivel, foto_url as "fotoUrl" FROM users WHERE id = $1')) {
        const u = db.users.find(x => x.id === params[0]);
        return { rows: u ? [{ id: u.id, nombre: u.nombre, nivel: u.nivel, fotoUrl: u.foto_url || null }] : [] };
      }

      // Student classes by nivel
      if (s.includes('FROM classes WHERE nivel = $1')) {
        let list = db.classes.filter(c => c.nivel === params[0]);
        if (s.includes('visible = true')) {
          list = list.filter(c => c.visible !== false);
        }
        if (s.includes('archived IS NULL OR archived = false') || s.includes('archived = false')) {
          list = list.filter(c => !c.archived);
        }
        return { rows: sortClassesDesc(list).map(mapClassRow) };
      }

      // Single class lookup
      if (s.startsWith('SELECT * FROM classes WHERE id = $1')) {
        const c = db.classes.find(x => x.id === params[0]);
        return { rows: c ? [c] : [] };
      }

      // Archive toggle
      if (s.startsWith('UPDATE classes SET archived = $1')) {
        const c = db.classes.find(x => x.id === params[2]);
        if (c) { c.archived = params[0]; c.archive_year = params[1]; save(db); }
        return { rows: [] };
      }

      // Single eval lookup
      if (s.startsWith('SELECT * FROM evaluations WHERE id = $1')) {
        const e = db.evaluations.find(x => x.id === params[0]);
        return { rows: e ? [e] : [] };
      }

      // Insert eval
      if (s.startsWith('INSERT INTO evaluations')) {
        db.evaluations.push({
          id: params[0], titulo: params[1], nivel: params[2], puntaje_total: params[3],
          archived: false, archive_year: null, created_at: new Date().toISOString()
        });
        save(db);
        return { rows: [] };
      }

      // Promotions log
      if (s.includes('FROM discipulado_promotions_log')) {
        const list = (db.discipulado_promotions_log || []).slice()
          .sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''))
          .map(p => ({
            id: p.id, year: p.year, userId: p.user_id, nombre: p.nombre,
            fromNivel: p.from_nivel, toNivel: p.to_nivel, status: p.status,
            nota: p.nota, asistenciaPct: p.asistencia_pct, condicion: p.condicion
          }));
        return { rows: list };
      }

      // Admin all classes
      if (s.includes('FROM classes ORDER BY')) {
        return { rows: sortClassesDesc(db.classes).map(mapClassRow) };
      }

      // Class visibility toggle
      if (s.startsWith('SELECT visible FROM classes WHERE id = $1')) {
        const c = db.classes.find(x => x.id === params[0]);
        return { rows: c ? [{ visible: c.visible }] : [] };
      }
      if (s.startsWith('UPDATE classes SET visible = $1 WHERE id = $2')) {
        const c = db.classes.find(x => x.id === params[1]);
        if (c) { c.visible = params[0]; save(db); }
        return { rows: [] };
      }

      // Insert class
      if (s.startsWith('INSERT INTO classes')) {
        db.classes.push({
          id: params[0],
          titulo: params[1],
          nivel: params[2],
          numero_clase: params[3],
          youtube_id: params[4],
          ppt_url: params[5],
          apunte_url: params[6],
          descripcion: params[7],
          anexos_youtube: params[8],
          visible: params[9],
          created_at: new Date().toISOString()
        });
        save(db);
        return { rows: [] };
      }

      // Update class
      if (s.startsWith('UPDATE classes SET titulo = $1')) {
        const hasVisible = s.includes('visible = $9');
        const id = hasVisible ? params[9] : params[8];
        const c = db.classes.find(x => x.id === id);
        if (c) {
          c.titulo = params[0];
          c.nivel = params[1];
          c.numero_clase = params[2];
          c.youtube_id = params[3];
          c.ppt_url = params[4];
          c.apunte_url = params[5];
          c.descripcion = params[6];
          c.anexos_youtube = params[7];
          if (hasVisible) c.visible = params[8];
          save(db);
        }
        return { rows: [] };
      }

      // Delete class
      if (s.startsWith('DELETE FROM classes WHERE id = $1')) {
        db.classes = db.classes.filter(x => x.id !== params[0]);
        save(db);
        return { rows: [] };
      }

      // Evaluations
      if (s.includes('FROM evaluations WHERE nivel = $1')) {
        let list = db.evaluations.filter(e => e.nivel === params[0]);
        if (s.includes('archived IS NULL OR archived = false') || s.includes('archived = false')) {
          list = list.filter(e => !e.archived);
        }
        return { rows: list.map(e => ({
          id: e.id, titulo: e.titulo, nivel: e.nivel, puntajeTotal: e.puntaje_total,
          archived: Boolean(e.archived), archiveYear: e.archive_year || null
        })) };
      }
      if (s.includes('FROM evaluations') && !s.includes('FROM grades')) {
        const list = db.evaluations.map(e => ({
          id: e.id, titulo: e.titulo, nivel: e.nivel, puntajeTotal: e.puntaje_total,
          archived: Boolean(e.archived), archiveYear: e.archive_year || null
        }));
        return { rows: list };
      }

      // Grades
      if (s.includes('FROM grades') && s.includes('student_id = $1')) {
        const activeEvalIds = new Set(db.evaluations.filter(e => !e.archived).map(e => e.id));
        const activeEvalTitles = new Set(db.evaluations.filter(e => !e.archived).map(e => e.titulo));
        const onlyActive = s.includes('archived = false') || s.includes('active_only');
        const list = db.grades
          .filter(g => g.student_id === params[0])
          .filter(g => !onlyActive || activeEvalIds.has(g.evaluation_id) || activeEvalTitles.has(g.unidad))
          .map(g => ({
            id: g.id, studentId: g.student_id, evaluationId: g.evaluation_id, unidad: g.unidad,
            puntajeObtenido: g.puntaje_obtenido, puntajeTotal: g.puntaje_total,
            nota: g.nota, porcentaje: g.porcentaje, observaciones: g.observaciones
          }));
        return { rows: list };
      }
      if (s.includes('FROM grades')) {
        const list = db.grades.map(g => ({
          id: g.id, studentId: g.student_id, evaluationId: g.evaluation_id, unidad: g.unidad,
          puntajeObtenido: g.puntaje_obtenido, puntajeTotal: g.puntaje_total,
          nota: g.nota, porcentaje: g.porcentaje, observaciones: g.observaciones
        }));
        return { rows: list };
      }

      // Attendance
      if (s.includes('FROM attendance') && s.includes('student_id = $1')) {
        const activeClassIds = new Set(db.classes.filter(c => !c.archived).map(c => c.id));
        const onlyActive = s.includes('archived = false');
        const list = db.attendance
          .filter(a => a.student_id === params[0])
          .filter(a => !onlyActive || activeClassIds.has(a.class_id))
          .map(a => ({
            id: a.id, classId: a.class_id, studentId: a.student_id, status: a.status
          }));
        return { rows: list };
      }
      if (s.includes('FROM attendance')) {
        const list = db.attendance.map(a => ({
          id: a.id, classId: a.class_id, studentId: a.student_id, status: a.status
        }));
        return { rows: list };
      }

      // Users list (admin / paidagogo)
      if (s.includes('FROM users WHERE role = $1 AND nivel = $2')) {
        return { rows: db.users.filter(u => u.role === params[0] && u.nivel === params[1]) };
      }
      if (s.includes('FROM users WHERE role = $1')) {
        return { rows: db.users.filter(u => u.role === params[0]) };
      }
      if (s.includes('FROM users ORDER BY') || s.endsWith('FROM users')) {
        return { rows: db.users.map(u => ({ id: u.id, nombre: u.nombre, username: u.username, email: u.email, role: u.role, nivel: u.nivel, fotoUrl: u.foto_url || null })) };
      }

      // Prayer requests
      if (s.includes('FROM prayer_requests')) {
        return { rows: db.prayer_requests };
      }
      if (s.includes('FROM nota_noa')) {
        return { rows: db.nota_noa };
      }

      return { rows: [] };
    }
  };
}

// Utilizamos DATABASE_URL desde .env o el entorno de Railway
const pool = hasPostgres
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    })
  : createLocalPool();

// Función para inicializar la base de datos
async function initDB() {
  if (!hasPostgres) {
    console.log('ℹ️ Modo Localhost activo (sin DATABASE_URL): usando db/local_dev.json para pruebas locales.');
    await pool.query('SELECT COUNT(*) FROM page_visits');
    return;
  }

  try {
    const initSqlPath = path.join(__dirname, 'init.sql');
    const initSql = fs.readFileSync(initSqlPath, 'utf8');
    await pool.query(initSql);
    // Migrations seguras (no afectan datos existentes)
    try {
      await pool.query('ALTER TABLE classes ADD COLUMN IF NOT EXISTS anexos_youtube TEXT');
      await pool.query('ALTER TABLE classes ADD COLUMN IF NOT EXISTS visible BOOLEAN DEFAULT TRUE');
      await pool.query('ALTER TABLE classes ADD COLUMN IF NOT EXISTS numero_clase INTEGER');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS foto_url TEXT');
      // Registro de Hermandad + permisos granulares (no destructivo)
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS rut VARCHAR(20)');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS direccion TEXT');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS edad INTEGER');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS sexo VARCHAR(10)');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS telefono VARCHAR(30)');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS es_nuevo BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS permiso_finanzas BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS permiso_danza_lider BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS permiso_adoracion_lider BOOLEAN DEFAULT FALSE');
      // Asistencia por reunión + Danza Ruaj (Libre/Coreografía + link propio)
      await pool.query('ALTER TABLE worship_services ADD COLUMN IF NOT EXISTS asistentes_presenciales INTEGER');
      await pool.query('ALTER TABLE worship_services ADD COLUMN IF NOT EXISTS notas_asistencia TEXT');
      await pool.query("ALTER TABLE worship_service_items ADD COLUMN IF NOT EXISTS modo_danza VARCHAR(20) DEFAULT 'libre'");
      await pool.query('ALTER TABLE worship_service_items ADD COLUMN IF NOT EXISTS youtube_danza_url TEXT');
      await pool.query('ALTER TABLE grades ADD COLUMN IF NOT EXISTS evaluation_id VARCHAR(50) REFERENCES evaluations(id) ON DELETE CASCADE');
      await pool.query('UPDATE grades SET evaluation_id = evaluations.id FROM evaluations WHERE grades.evaluation_id IS NULL AND grades.unidad = evaluations.titulo');
      // Auto-configurar sexo/permisos si ya existen en la BD por nombre (sin sobreescribir permisos ya activos)
      await pool.query("UPDATE users SET sexo = 'F', permiso_danza_lider = TRUE, permiso_finanzas = TRUE WHERE LOWER(nombre) LIKE '%danitza%'");
      await pool.query("UPDATE users SET sexo = 'F', permiso_danza_lider = TRUE WHERE LOWER(nombre) LIKE '%cynthia%' OR LOWER(nombre) LIKE '%jocelyn%'");
      await pool.query("UPDATE users SET sexo = 'M' WHERE id IN ('u_admin_1','u_admin_chris')");
      await pool.query(`CREATE TABLE IF NOT EXISTS page_visits (
        id SERIAL PRIMARY KEY,
        visited_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        session_id VARCHAR(100)
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS worship_songs (
        id VARCHAR(50) PRIMARY KEY,
        nombre VARCHAR(220) NOT NULL,
        tipo VARCHAR(20) NOT NULL DEFAULT 'jubilo',
        nota VARCHAR(30),
        bpm INTEGER,
        voz_principal VARCHAR(180),
        youtube_url TEXT,
        secuencia BOOLEAN DEFAULT FALSE,
        duracion VARCHAR(20),
        notas_danza TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS worship_services (
        id VARCHAR(50) PRIMARY KEY,
        fecha DATE NOT NULL,
        tipo_reunion VARCHAR(20) NOT NULL DEFAULT 'domingo',
        titulo VARCHAR(180),
        turno_voces TEXT,
        turno_palabra_adoracion TEXT,
        turno_danza TEXT,
        notas_danza TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS worship_service_items (
        id VARCHAR(50) PRIMARY KEY,
        service_id VARCHAR(50) REFERENCES worship_services(id) ON DELETE CASCADE,
        song_id VARCHAR(50) REFERENCES worship_songs(id) ON DELETE SET NULL,
        orden INTEGER NOT NULL DEFAULT 1,
        nombre VARCHAR(220) NOT NULL,
        tipo VARCHAR(20) NOT NULL DEFAULT 'jubilo',
        nota VARCHAR(30),
        bpm INTEGER,
        voz_principal VARCHAR(180),
        youtube_url TEXT,
        secuencia BOOLEAN DEFAULT FALSE,
        duracion VARCHAR(20),
        nota_danza TEXT,
        modo_danza VARCHAR(20) DEFAULT 'libre',
        youtube_danza_url TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS worship_rehearsals (
        id VARCHAR(50) PRIMARY KEY,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        semana_inicio DATE NOT NULL,
        fecha DATE NOT NULL,
        nota TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS finance_projects (
        id VARCHAR(50) PRIMARY KEY,
        nombre VARCHAR(180) NOT NULL,
        descripcion TEXT,
        meta_monto INTEGER DEFAULT 0,
        estado VARCHAR(20) DEFAULT 'activo',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS finance_transactions (
        id VARCHAR(50) PRIMARY KEY,
        fecha DATE NOT NULL,
        tipo VARCHAR(20) NOT NULL,
        categoria VARCHAR(40) NOT NULL,
        ambito VARCHAR(20) DEFAULT 'reunion',
        service_id VARCHAR(50) REFERENCES worship_services(id) ON DELETE SET NULL,
        evento_nombre VARCHAR(180),
        project_id VARCHAR(50) REFERENCES finance_projects(id) ON DELETE SET NULL,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        monto INTEGER NOT NULL,
        descripcion TEXT,
        created_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS cafeteria_products (
        id VARCHAR(60) PRIMARY KEY,
        nombre VARCHAR(120) UNIQUE NOT NULL,
        categoria VARCHAR(60) DEFAULT 'Otros',
        precio_compra INTEGER DEFAULT 0,
        precio_venta INTEGER DEFAULT 0,
        proveedor VARCHAR(80) DEFAULT '',
        activo BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS cafeteria_sales (
        id VARCHAR(60) PRIMARY KEY,
        fecha DATE NOT NULL,
        producto VARCHAR(120) NOT NULL,
        cantidad INTEGER NOT NULL DEFAULT 1,
        valor_unitario INTEGER NOT NULL DEFAULT 0,
        valor_total INTEGER NOT NULL DEFAULT 0,
        medio_pago VARCHAR(40) DEFAULT 'EFECTIVO',
        notas TEXT DEFAULT '',
        created_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS cafeteria_purchases (
        id VARCHAR(60) PRIMARY KEY,
        fecha DATE NOT NULL,
        producto VARCHAR(120) NOT NULL,
        cantidad_packs INTEGER NOT NULL DEFAULT 1,
        cantidad_por_pack INTEGER NOT NULL DEFAULT 1,
        valor_pack INTEGER NOT NULL DEFAULT 0,
        monto_total INTEGER NOT NULL DEFAULT 0,
        cantidad_producto INTEGER NOT NULL DEFAULT 0,
        numero_boleta VARCHAR(80) DEFAULT '',
        medio_pago VARCHAR(40) DEFAULT 'EFECTIVO',
        created_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS cafeteria_extras (
        id VARCHAR(60) PRIMARY KEY,
        fecha DATE NOT NULL,
        tipo VARCHAR(20) NOT NULL,
        concepto VARCHAR(180) NOT NULL,
        monto INTEGER NOT NULL DEFAULT 0,
        linked_finance_tx_id VARCHAR(60),
        created_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      
      await pool.query(`CREATE TABLE IF NOT EXISTS ministries (
        id VARCHAR(50) PRIMARY KEY,
        nombre VARCHAR(140) NOT NULL,
        slug VARCHAR(60) UNIQUE,
        color VARCHAR(30) DEFAULT '#0F172A',
        descripcion TEXT,
        director_user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        parent_id VARCHAR(50),
        pos_x INTEGER DEFAULT 0,
        pos_y INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS ministry_members (
        id VARCHAR(50) PRIMARY KEY,
        ministry_id VARCHAR(50) REFERENCES ministries(id) ON DELETE CASCADE,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        funcion VARCHAR(140),
        es_lider BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(ministry_id, user_id)
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS ministry_messages (
        id VARCHAR(50) PRIMARY KEY,
        ministry_id VARCHAR(50) REFERENCES ministries(id) ON DELETE CASCADE,
        sender_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        mensaje TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS notifications_config (
        key VARCHAR(60) PRIMARY KEY,
        value TEXT NOT NULL
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS push_subscriptions (
        id VARCHAR(60) PRIMARY KEY,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        endpoint TEXT UNIQUE NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS notification_logs (
        id VARCHAR(80) PRIMARY KEY,
        dedup_key VARCHAR(120) UNIQUE,
        titulo VARCHAR(200),
        mensaje TEXT,
        enviados INTEGER DEFAULT 0,
        target_scope VARCHAR(40) DEFAULT 'all',
        sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query('ALTER TABLE notification_logs ADD COLUMN IF NOT EXISTS target_scope VARCHAR(40) DEFAULT \'all\'');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS permiso_cuna_lider BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS permiso_evangelismo_lider BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS permiso_seguridad_lider BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS permiso_cafeteria_lider BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS contacto_emergencia_nombre VARCHAR(180)');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS contacto_emergencia_telefono VARCHAR(60)');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS bautizado BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS fecha_bautismo DATE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS viene_otra_iglesia BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS iglesia_procedencia VARCHAR(180)');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS estado_activo BOOLEAN DEFAULT TRUE');
      await pool.query('UPDATE users SET estado_activo = TRUE WHERE estado_activo IS NULL');
      await pool.query('ALTER TABLE worship_services ADD COLUMN IF NOT EXISTS color_semanal VARCHAR(60)');
      await pool.query('ALTER TABLE worship_services ADD COLUMN IF NOT EXISTS color_hex VARCHAR(20)');
      await pool.query('ALTER TABLE worship_services ADD COLUMN IF NOT EXISTS seguridad_turnos TEXT');
      await pool.query('ALTER TABLE worship_services ADD COLUMN IF NOT EXISTS seguridad_notas TEXT');
      await pool.query('ALTER TABLE cuna_sessions ADD COLUMN IF NOT EXISTS maestros_user_ids TEXT');
      await pool.query('ALTER TABLE cuna_attendance ADD COLUMN IF NOT EXISTS conducta VARCHAR(30) DEFAULT \'bien\'');
      await pool.query('ALTER TABLE cuna_attendance ADD COLUMN IF NOT EXISTS observacion TEXT');

      await pool.query(`CREATE TABLE IF NOT EXISTS ministry_message_replies (
        id VARCHAR(60) PRIMARY KEY,
        message_id VARCHAR(60) REFERENCES ministry_messages(id) ON DELETE CASCADE,
        sender_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        mensaje TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS private_messages (
        id VARCHAR(60) PRIMARY KEY,
        sender_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        receiver_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        mensaje TEXT NOT NULL,
        leido BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS notification_automations (
        id VARCHAR(60) PRIMARY KEY,
        nombre VARCHAR(180) NOT NULL,
        titulo VARCHAR(200) NOT NULL,
        mensaje TEXT NOT NULL,
        url VARCHAR(120) DEFAULT '/',
        target_scope VARCHAR(50) DEFAULT 'all',
        target_user_id VARCHAR(50),
        frecuencia VARCHAR(30) DEFAULT 'semanal',
        dia_semana VARCHAR(20),
        dia_mes INTEGER,
        hora INTEGER DEFAULT 9,
        minuto INTEGER DEFAULT 0,
        activa BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      // Cuna Profética
      await pool.query(`CREATE TABLE IF NOT EXISTS cuna_children (
        id VARCHAR(50) PRIMARY KEY,
        nombre VARCHAR(180) NOT NULL,
        edad INTEGER,
        grupo VARCHAR(60) DEFAULT 'Corderitos',
        apoderado_nombre VARCHAR(180),
        apoderado_user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        telefono_emergencia VARCHAR(60),
        alergias TEXT,
        notas TEXT,
        activo BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS cuna_sessions (
        id VARCHAR(50) PRIMARY KEY,
        service_id VARCHAR(50) REFERENCES worship_services(id) ON DELETE SET NULL,
        fecha DATE NOT NULL,
        titulo VARCHAR(180),
        maestros TEXT,
        leccion VARCHAR(220),
        notas TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS cuna_attendance (
        id VARCHAR(60) PRIMARY KEY,
        session_id VARCHAR(50) REFERENCES cuna_sessions(id) ON DELETE CASCADE,
        child_id VARCHAR(50) REFERENCES cuna_children(id) ON DELETE CASCADE,
        status VARCHAR(20) NOT NULL DEFAULT 'presente',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(session_id, child_id)
      )`);

      // Ministerio de Evangelismo
      await pool.query(`CREATE TABLE IF NOT EXISTS evangelism_activities (
        id VARCHAR(50) PRIMARY KEY,
        fecha DATE NOT NULL,
        titulo VARCHAR(180) NOT NULL,
        tipo VARCHAR(40) DEFAULT 'callejero',
        lugar VARCHAR(180),
        responsable_user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        participantes TEXT,
        contactos_logrados INTEGER DEFAULT 0,
        notas TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS evangelism_contacts (
        id VARCHAR(50) PRIMARY KEY,
        activity_id VARCHAR(50) REFERENCES evangelism_activities(id) ON DELETE SET NULL,
        nombre VARCHAR(180) NOT NULL,
        telefono VARCHAR(60),
        sector VARCHAR(140),
        fecha_contacto DATE NOT NULL,
        estado VARCHAR(40) DEFAULT 'nuevo',
        decision_fe BOOLEAN DEFAULT FALSE,
        responsable_user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        notas TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      // Reportes Pastorales IA
      await pool.query(`CREATE TABLE IF NOT EXISTS pastoral_reports (
        id VARCHAR(60) PRIMARY KEY,
        tipo VARCHAR(20) NOT NULL,
        periodo_inicio DATE NOT NULL,
        periodo_fin DATE NOT NULL,
        titulo VARCHAR(220) NOT NULL,
        ai_provider VARCHAR(40),
        ai_used BOOLEAN DEFAULT FALSE,
        resumen_ejecutivo TEXT,
        alertas_criticas TEXT,
        sugerencias TEXT,
        proyecciones TEXT,
        snapshot_json TEXT,
        created_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      // Biblia digital: resaltados y progreso por usuario
      await pool.query(`CREATE TABLE IF NOT EXISTS bible_highlights (
        id VARCHAR(80) PRIMARY KEY,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        version_code VARCHAR(20) DEFAULT 'rv1960',
        book INTEGER NOT NULL,
        chapter INTEGER NOT NULL,
        verse INTEGER NOT NULL,
        color VARCHAR(20) DEFAULT 'amarillo',
        nota TEXT,
        texto_snapshot TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, book, chapter, verse)
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS bible_progress (
        user_id VARCHAR(50) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        version_code VARCHAR(20) DEFAULT 'rv1960',
        book INTEGER DEFAULT 43,
        chapter INTEGER DEFAULT 1,
        font_size INTEGER DEFAULT 18,
        theme VARCHAR(20) DEFAULT 'claro',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      // Sesiones persistentes (45+ días)
      await pool.query(`CREATE TABLE IF NOT EXISTS user_sessions (
        sid VARCHAR(255) PRIMARY KEY,
        sess JSONB NOT NULL,
        expire TIMESTAMPTZ NOT NULL
      )`);
      await pool.query('CREATE INDEX IF NOT EXISTS idx_user_sessions_expire ON user_sessions (expire)');

      // Archivo Discipulado 2026 & log de promociones
      await pool.query('ALTER TABLE classes ADD COLUMN IF NOT EXISTS archived BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE classes ADD COLUMN IF NOT EXISTS archive_year INTEGER');
      await pool.query('ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS archived BOOLEAN DEFAULT FALSE');
      await pool.query('ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS archive_year INTEGER');
      await pool.query(`CREATE TABLE IF NOT EXISTS discipulado_promotions_log (
        id VARCHAR(80) PRIMARY KEY,
        year INTEGER NOT NULL,
        user_id VARCHAR(50),
        nombre VARCHAR(180),
        from_nivel VARCHAR(100),
        to_nivel VARCHAR(100),
        status VARCHAR(40),
        nota NUMERIC(3,1),
        asistencia_pct INTEGER,
        condicion VARCHAR(60),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      // Consejería Pastoral
      await pool.query(`CREATE TABLE IF NOT EXISTS counseling_requests (
        id VARCHAR(60) PRIMARY KEY,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        nombre VARCHAR(180) NOT NULL,
        rut VARCHAR(40),
        telefono VARCHAR(60),
        pastor_destino VARCHAR(80) NOT NULL DEFAULT 'Pastor Christopher',
        tema VARCHAR(220) NOT NULL,
        detalle TEXT,
        modalidad VARCHAR(40) DEFAULT 'Presencial',
        urgente BOOLEAN DEFAULT FALSE,
        estado VARCHAR(40) DEFAULT 'pendiente',
        fecha_agendada VARCHAR(60),
        notas_pastor TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      // Notas de Líderes (para informes semanales y mensuales)
      await pool.query(`CREATE TABLE IF NOT EXISTS leader_notes (
        id VARCHAR(60) PRIMARY KEY,
        ministry_slug VARCHAR(60) NOT NULL,
        author_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        author_nombre VARCHAR(180),
        nota TEXT NOT NULL,
        incluir_en_reporte BOOLEAN DEFAULT TRUE,
        fecha DATE DEFAULT CURRENT_DATE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      // Bandeja de notificaciones por usuario
      await pool.query(`CREATE TABLE IF NOT EXISTS user_notifications (
        id VARCHAR(60) PRIMARY KEY,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        titulo VARCHAR(200) NOT NULL,
        mensaje TEXT NOT NULL,
        url VARCHAR(180) DEFAULT '/',
        tipo VARCHAR(30) DEFAULT 'aviso',
        leida BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      // Hilos cerrados permanentemente por líderes/admins
      await pool.query(`CREATE TABLE IF NOT EXISTS closed_chat_threads (
        thread_key VARCHAR(120) PRIMARY KEY,
        closed_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        closed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      // Relaciones familiares en Hermandad
      await pool.query(`CREATE TABLE IF NOT EXISTS member_relationships (
        id VARCHAR(60) PRIMARY KEY,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        related_user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        relacion VARCHAR(60) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      // Columnas para pruebas interactivas en evaluations
      await pool.query(`ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS descripcion TEXT DEFAULT ''`);
      await pool.query(`ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS preguntas_json TEXT`);
      // Respuestas de estudiantes a pruebas interactivas
      await pool.query(`CREATE TABLE IF NOT EXISTS evaluation_submissions (
        id VARCHAR(60) PRIMARY KEY,
        evaluation_id VARCHAR(50) REFERENCES evaluations(id) ON DELETE CASCADE,
        student_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
        respuestas_json TEXT NOT NULL,
        puntaje_obtenido NUMERIC(6, 2) DEFAULT 0,
        puntaje_total NUMERIC(6, 2) DEFAULT 0,
        nota NUMERIC(3, 1) DEFAULT 1.0,
        estado VARCHAR(30) DEFAULT 'calificada',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(evaluation_id, student_id)
      )`);
      // Tabla de puntajes del juego escondido
      await pool.query(`CREATE TABLE IF NOT EXISTS game_scores (
        id VARCHAR(60) PRIMARY KEY,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        player_name VARCHAR(120) NOT NULL,
        score INTEGER NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      // Tabla de puntajes de Trivia Bíblica Relámpago
      await pool.query(`CREATE TABLE IF NOT EXISTS trivia_scores (
        id VARCHAR(60) PRIMARY KEY,
        user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        player_name VARCHAR(120) NOT NULL,
        score INTEGER NOT NULL,
        correct_count INTEGER DEFAULT 0,
        total_count INTEGER DEFAULT 0,
        mode VARCHAR(30) DEFAULT 'relampago',
        difficulty VARCHAR(30) DEFAULT 'mixto',
        max_streak INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
      // Fechas programadas de ensayo (recordatorios automáticos 24h y 2h antes)
      await pool.query(`CREATE TABLE IF NOT EXISTS rehearsal_schedules (
        id VARCHAR(60) PRIMARY KEY,
        ministry_slug VARCHAR(40) NOT NULL DEFAULT 'adoracion',
        fecha DATE NOT NULL,
        hora VARCHAR(10) NOT NULL DEFAULT '19:00',
        titulo VARCHAR(180) DEFAULT 'Ensayo general',
        lugar VARCHAR(180) DEFAULT 'Templo IFDP · Las Heras 460',
        notas TEXT DEFAULT '',
        recordatorio_24h_enviado BOOLEAN DEFAULT FALSE,
        recordatorio_2h_enviado BOOLEAN DEFAULT FALSE,
        created_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);
    } catch (e) {
      console.warn('DB Migration notice:', e.message);
    }
    console.log('✅ Base de datos PostgreSQL inicializada correctamente.');
  } catch (err) {
    console.error('❌ Error inicializando base de datos PostgreSQL:', err);
  }
}

module.exports = {
  pool,
  initDB,
  hasPostgres
};
