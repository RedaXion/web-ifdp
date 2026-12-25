const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { pool, hasPostgres } = require('./pg');

let _webpushMod = null;
async function getWebPush() {
  if (!_webpushMod) {
    const mod = await import('web-push');
    _webpushMod = mod.default || mod;
  }
  return _webpushMod;
}

const localDbPath = path.join(__dirname, 'local_dev.json');

function loadLocal() {
  if (!fs.existsSync(localDbPath)) return {};
  const db = JSON.parse(fs.readFileSync(localDbPath, 'utf8'));
  const arrs = [
    'users', 'worship_rehearsals', 'finance_projects', 'finance_transactions',
    'ministries', 'ministry_members', 'ministry_messages',
    'notifications_config', 'push_subscriptions', 'notification_logs'
  ];
  arrs.forEach(k => { if (!db[k]) db[k] = []; });
  return db;
}

function saveLocal(db) {
  fs.writeFileSync(localDbPath, JSON.stringify(db, null, 2));
}

function normDate(d) {
  if (!d) return '';
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  return String(d).slice(0, 10);
}

function getMondayISO(dateInput) {
  const dt = dateInput ? new Date(dateInput + 'T12:00:00Z') : new Date();
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function inferSexo(nombre, sexo) {
  if (sexo === 'F' || sexo === 'M') return sexo;
  const first = String(nombre || '').trim().split(/\s+/)[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const fem = ['jocelyn','yocelyn','katherine','marjorie','gisel','lore','isabel','raquel','esther','ruth','abigail','noemi','belen','carmen','pilar','soledad','paz','luz','flor','miriam','ingrid','scarlett','nicole','natalie','stephanie','danitza','susana','anais','melany','cynthia','teresa'];
  const masc = ['christopher','chris','juan','pedro','carlos','luis','alex','esteban','guillermo','miguel','diego','tomas','mateo','lucas','andres','moises','alexis','joaquin','thiago','daniel','jose','david'];
  if (masc.includes(first)) return 'M';
  if (fem.includes(first)) return 'F';
  return first.endsWith('a') ? 'F' : 'M';
}

function mapUser(u) {
  return {
    id: u.id,
    nombre: u.nombre,
    username: u.username,
    email: u.email || '',
    role: u.role || 'student',
    nivel: u.nivel || '',
    fotoUrl: u.foto_url || u.fotoUrl || null,
    rut: u.rut || '',
    direccion: u.direccion || '',
    edad: (u.edad !== null && u.edad !== undefined && u.edad !== '') ? Number(u.edad) : null,
    sexo: inferSexo(u.nombre, u.sexo),
    telefono: u.telefono || '',
    esNuevo: Boolean(u.es_nuevo || u.esNuevo),
    permisoFinanzas: Boolean(u.permiso_finanzas || u.permisoFinanzas),
    permisoDanzaLider: Boolean(u.permiso_danza_lider || u.permisoDanzaLider),
    permisoAdoracionLider: Boolean(u.permiso_adoracion_lider || u.permisoAdoracionLider),
    permisoCunaLider: Boolean(u.permiso_cuna_lider || u.permisoCunaLider),
    permisoEvangelismoLider: Boolean(u.permiso_evangelismo_lider || u.permisoEvangelismoLider)
  };
}

// ==========================================================================
// SEED DE PROYECTO FINANCIERO ("Aislación Térmica") + MINISTERIOS + ADMIN
// ==========================================================================
const DEFAULT_MINISTRIES = [
  { id: 'min_dir', nombre: 'Dirección General', slug: 'direccion', color: '#0F172A', descripcion: 'Pastorado y cobertura general de Iglesia Familias de Paz.', parent_id: null, pos_x: 420, pos_y: 20 },
  { id: 'min_discipulado', nombre: 'Escuela de Discipulado', slug: 'discipulado', color: '#0284C7', descripcion: 'Formación bíblica por niveles: Corderitos, Teknión y Neaniskos.', parent_id: 'min_dir', pos_x: 40, pos_y: 190 },
  { id: 'min_adoracion', nombre: 'Área de Adoración', slug: 'adoracion', color: '#EA580C', descripcion: 'Alabanza, adoración, secuencias y turnos semanales.', parent_id: 'min_dir', pos_x: 290, pos_y: 190 },
  { id: 'min_danza', nombre: 'Danza Ruaj', slug: 'danza-ruaj', color: '#BE185D', descripcion: 'Expresión profética de danza (hermanas).', parent_id: 'min_adoracion', pos_x: 160, pos_y: 365 },
  { id: 'min_coros', nombre: 'Coros IFDP', slug: 'coros-ifdp', color: '#1D4ED8', descripcion: 'Expresión coral y adoración (hermanos).', parent_id: 'min_adoracion', pos_x: 410, pos_y: 365 },
  { id: 'min_finanzas', nombre: 'Finanzas', slug: 'finanzas', color: '#16A34A', descripcion: 'Administración de diezmos, ofrendas, cafetería y proyectos.', parent_id: 'min_dir', pos_x: 550, pos_y: 190 },
  { id: 'min_multimedia', nombre: 'Multimedia', slug: 'multimedia', color: '#475569', descripcion: 'Audio, video, streaming y redes sociales.', parent_id: 'min_dir', pos_x: 790, pos_y: 190 },
  { id: 'min_protocolo', nombre: 'Protocolo', slug: 'protocolo', color: '#64748B', descripcion: 'Bienvenida y orden en reuniones generales.', parent_id: 'min_dir', pos_x: 660, pos_y: 365 },
  { id: 'min_intercesion', nombre: 'Intercesión', slug: 'intercesion', color: '#7C3AED', descripcion: 'Oración continua y motivos de la congregación.', parent_id: 'min_dir', pos_x: 890, pos_y: 365 },
  { id: 'min_cuna', nombre: 'Cuna Profética', slug: 'cuna-profetica', color: '#D97706', descripcion: 'Ministerio infantil de la iglesia.', parent_id: 'min_dir', pos_x: 290, pos_y: 520 },
  { id: 'min_seguridad', nombre: 'Seguridad', slug: 'seguridad', color: '#334155', descripcion: 'Resguardo y bienestar en actividades presenciales.', parent_id: 'min_dir', pos_x: 540, pos_y: 520 },
  { id: 'min_logistica', nombre: 'Logística', slug: 'logistica', color: '#0369A1', descripcion: 'Equipamiento y preparación de espacios.', parent_id: 'min_dir', pos_x: 780, pos_y: 520 }
];

async function seedChurchModulesIfEmpty() {
  const chrisHash = '$2a$10$2DXYvFZJroFsUFLBWpqy8e9IH4b54Mhu3esyo0zaEJslKYbBq1Vni'; // "100501"
  if (hasPostgres) {
    try {
      // Ensure new admin account Christopher Rodval / 100501 exists
      await pool.query(
        `INSERT INTO users (id, nombre, username, email, password_hash, role, nivel, sexo)
         VALUES ('u_admin_chris', 'Christopher Rodríguez Valdenegro', 'Christopher Rodval', 'chris.rodval@gmail.com', $1, 'admin', 'Admin', 'M')
         ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, nombre = EXCLUDED.nombre, role = 'admin', email = EXCLUDED.email, sexo = 'M'`,
        [chrisHash]
      );

      // Seed Aislación Térmica project
      const pCnt = await pool.query('SELECT COUNT(*) FROM finance_projects');
      if (parseInt(pCnt.rows[0].count, 10) === 0) {
        await pool.query(
          `INSERT INTO finance_projects (id, nombre, descripcion, meta_monto, estado)
           VALUES ('fp_aislacion', 'Aislación Térmica', 'Proyecto prioritario de aislación térmica del templo en Las Heras 460, San Felipe.', 5000000, 'activo')
           ON CONFLICT (id) DO NOTHING`
        );
      }

      // Seed Ministries org chart
      const mCnt = await pool.query('SELECT COUNT(*) FROM ministries');
      if (parseInt(mCnt.rows[0].count, 10) === 0) {
        for (const m of DEFAULT_MINISTRIES) {
          const dirId = (m.slug === 'discipulado' || m.slug === 'adoracion' || m.slug === 'direccion') ? 'u_admin_chris' : null;
          await pool.query(
            `INSERT INTO ministries (id, nombre, slug, color, descripcion, director_user_id, parent_id, pos_x, pos_y)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING`,
            [m.id, m.nombre, m.slug, m.color, m.descripcion, dirId, m.parent_id, m.pos_x, m.pos_y]
          );
        }
        // Add Christopher as leader in Discipulado & Adoración
        await pool.query(
          `INSERT INTO ministry_members (id, ministry_id, user_id, funcion, es_lider) VALUES
           ('mm_chris_disc', 'min_discipulado', 'u_admin_chris', 'Director Escuela de Discipulado', TRUE),
           ('mm_chris_ador', 'min_adoracion', 'u_admin_chris', 'Director Área de Adoración', TRUE)
           ON CONFLICT (ministry_id, user_id) DO NOTHING`
        );
      }
      // Ensure VAPID keys exist in DB
      await ensureVapidKeys();
      console.log('✅ Módulos Hermandad, Finanzas, Organigrama y Notificaciones listos.');
    } catch (e) {
      console.warn('⚠️ Aviso inicializando módulos iglesia:', e.message);
    }
    return;
  }

  // Local dev fallback
  const db = loadLocal();
  if (!db.users.find(u => u.username === 'Christopher Rodval')) {
    db.users.push({
      id: 'u_admin_chris',
      nombre: 'Christopher Rodríguez Valdenegro',
      username: 'Christopher Rodval',
      email: 'chris.rodval@gmail.com',
      password_hash: chrisHash,
      role: 'admin',
      nivel: 'Admin',
      sexo: 'M',
      permiso_finanzas: true,
      permiso_danza_lider: true,
      permiso_adoracion_lider: true,
      created_at: new Date().toISOString()
    });
  }
  if (!db.users.find(u => (u.username || '').toLowerCase() === 'danitza')) {
    db.users.push({
      id: 'u_danitza_demo',
      nombre: 'Danitza Valdebenito',
      username: 'danitza',
      email: 'danitza@ifdp.cl',
      password_hash: bcrypt.hashSync('123456', 10),
      role: 'danza',
      nivel: 'Danza Ruaj',
      sexo: 'F',
      permiso_finanzas: true,
      permiso_danza_lider: true,
      created_at: new Date().toISOString()
    });
  }
  if (db.finance_projects.length === 0) {
    db.finance_projects.push({
      id: 'fp_aislacion',
      nombre: 'Aislación Térmica',
      descripcion: 'Proyecto prioritario de aislación térmica del templo en Las Heras 460, San Felipe.',
      meta_monto: 5000000,
      estado: 'activo',
      created_at: new Date().toISOString()
    });
  }
  if (db.ministries.length === 0) {
    DEFAULT_MINISTRIES.forEach(m => {
      db.ministries.push({
        ...m,
        director_user_id: (m.slug === 'discipulado' || m.slug === 'adoracion' || m.slug === 'direccion') ? 'u_admin_chris' : null,
        created_at: new Date().toISOString()
      });
    });
    db.ministry_members.push(
      { id: 'mm_chris_disc', ministry_id: 'min_discipulado', user_id: 'u_admin_chris', funcion: 'Director Escuela de Discipulado', es_lider: true },
      { id: 'mm_chris_ador', ministry_id: 'min_adoracion', user_id: 'u_admin_chris', funcion: 'Director Área de Adoración', es_lider: true },
      { id: 'mm_danitza_danza', ministry_id: 'min_danza', user_id: 'u_danitza_demo', funcion: 'Líder Danza Ruaj', es_lider: true },
      { id: 'mm_danitza_fin', ministry_id: 'min_finanzas', user_id: 'u_danitza_demo', funcion: 'Tesorería / Finanzas', es_lider: true }
    );
  }
  saveLocal(db);
  await ensureVapidKeys();
}

// ==========================================================================
// HERMANDAD (BASE DE DATOS CENTRALIZADA)
// ==========================================================================
async function listHermandad() {
  let users = [];
  let ministries = [];
  let members = [];

  if (hasPostgres) {
    const [uR, mR, mmR] = await Promise.all([
      pool.query('SELECT * FROM users ORDER BY nombre ASC'),
      pool.query('SELECT id, nombre, slug, color FROM ministries'),
      pool.query('SELECT ministry_id, user_id, funcion, es_lider FROM ministry_members')
    ]);
    users = uR.rows.map(mapUser);
    ministries = mR.rows;
    members = mmR.rows;
  } else {
    const db = loadLocal();
    users = db.users.map(mapUser).sort((a, b) => a.nombre.localeCompare(b.nombre));
    ministries = db.ministries;
    members = db.ministry_members;
  }

  const minMap = new Map(ministries.map(m => [m.id, m]));
  return users.map(u => {
    const uMins = members
      .filter(mm => mm.user_id === u.id && minMap.has(mm.ministry_id))
      .map(mm => {
        const min = minMap.get(mm.ministry_id);
        return {
          ministryId: min.id,
          nombre: min.nombre,
          slug: min.slug,
          color: min.color,
          funcion: mm.funcion || '',
          esLider: Boolean(mm.es_lider)
        };
      });
    return { ...u, ministerios: uMins };
  });
}

async function createHermano(data) {
  const id = 'u_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const hash = bcrypt.hashSync(data.password || '123456', 10);
  const row = {
    id,
    nombre: (data.nombre || '').trim(),
    username: (data.username || '').trim(),
    email: (data.email || '').trim(),
    password_hash: hash,
    role: data.role || 'miembro',
    nivel: data.nivel || '',
    rut: (data.rut || '').trim(),
    direccion: (data.direccion || '').trim(),
    edad: data.edad ? parseInt(data.edad, 10) : null,
    sexo: data.sexo === 'F' ? 'F' : (data.sexo === 'M' ? 'M' : inferSexo(data.nombre, '')),
    telefono: (data.telefono || '').trim(),
    es_nuevo: Boolean(data.esNuevo),
    permiso_finanzas: Boolean(data.permisoFinanzas),
    permiso_danza_lider: Boolean(data.permisoDanzaLider),
    permiso_adoracion_lider: Boolean(data.permisoAdoracionLider),
    permiso_cuna_lider: Boolean(data.permisoCunaLider),
    permiso_evangelismo_lider: Boolean(data.permisoEvangelismoLider),
    foto_url: data.fotoUrl || null
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO users (id, nombre, username, email, password_hash, role, nivel, rut, direccion, edad, sexo, telefono, es_nuevo, permiso_finanzas, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider, foto_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [row.id, row.nombre, row.username, row.email, row.password_hash, row.role, row.nivel, row.rut, row.direccion, row.edad, row.sexo, row.telefono, row.es_nuevo, row.permiso_finanzas, row.permiso_danza_lider, row.permiso_adoracion_lider, row.permiso_cuna_lider, row.permiso_evangelismo_lider, row.foto_url]
    );
  } else {
    const db = loadLocal();
    db.users.push({ ...row, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return mapUser(row);
}

async function updateHermano(id, data, isSelfUpdate = false) {
  if (hasPostgres) {
    const curRes = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
    if (curRes.rows.length === 0) return null;
    const c = curRes.rows[0];
    const nombre = data.nombre !== undefined ? data.nombre.trim() : c.nombre;
    const email = data.email !== undefined ? data.email.trim() : c.email;
    const rut = data.rut !== undefined ? data.rut.trim() : c.rut;
    const direccion = data.direccion !== undefined ? data.direccion.trim() : c.direccion;
    const edad = data.edad !== undefined ? (data.edad ? parseInt(data.edad, 10) : null) : c.edad;
    const sexo = data.sexo !== undefined ? (data.sexo === 'F' ? 'F' : 'M') : c.sexo;
    const telefono = data.telefono !== undefined ? data.telefono.trim() : c.telefono;
    const foto_url = data.fotoUrl !== undefined ? data.fotoUrl : c.foto_url;

    if (isSelfUpdate) {
      await pool.query(
        `UPDATE users SET nombre=$1, email=$2, rut=$3, direccion=$4, edad=$5, sexo=$6, telefono=$7, foto_url=$8 WHERE id=$9`,
        [nombre, email, rut, direccion, edad, sexo, telefono, foto_url, id]
      );
      return mapUser({ ...c, nombre, email, rut, direccion, edad, sexo, telefono, foto_url });
    }

    const username = data.username !== undefined ? data.username.trim() : c.username;
    const role = data.role !== undefined ? data.role : c.role;
    const nivel = data.nivel !== undefined ? data.nivel : c.nivel;
    const es_nuevo = data.esNuevo !== undefined ? Boolean(data.esNuevo) : Boolean(c.es_nuevo);
    const permiso_finanzas = data.permisoFinanzas !== undefined ? Boolean(data.permisoFinanzas) : Boolean(c.permiso_finanzas);
    const permiso_danza_lider = data.permisoDanzaLider !== undefined ? Boolean(data.permisoDanzaLider) : Boolean(c.permiso_danza_lider);
    const permiso_adoracion_lider = data.permisoAdoracionLider !== undefined ? Boolean(data.permisoAdoracionLider) : Boolean(c.permiso_adoracion_lider);
    const permiso_cuna_lider = data.permisoCunaLider !== undefined ? Boolean(data.permisoCunaLider) : Boolean(c.permiso_cuna_lider);
    const permiso_evangelismo_lider = data.permisoEvangelismoLider !== undefined ? Boolean(data.permisoEvangelismoLider) : Boolean(c.permiso_evangelismo_lider);

    if (data.password && data.password.trim()) {
      const hash = bcrypt.hashSync(data.password, 10);
      await pool.query(
        `UPDATE users SET nombre=$1, username=$2, email=$3, password_hash=$4, role=$5, nivel=$6, rut=$7, direccion=$8, edad=$9, sexo=$10, telefono=$11, es_nuevo=$12, permiso_finanzas=$13, permiso_danza_lider=$14, permiso_adoracion_lider=$15, permiso_cuna_lider=$16, permiso_evangelismo_lider=$17 WHERE id=$18`,
        [nombre, username, email, hash, role, nivel, rut, direccion, edad, sexo, telefono, es_nuevo, permiso_finanzas, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider, id]
      );
    } else {
      await pool.query(
        `UPDATE users SET nombre=$1, username=$2, email=$3, role=$4, nivel=$5, rut=$6, direccion=$7, edad=$8, sexo=$9, telefono=$10, es_nuevo=$11, permiso_finanzas=$12, permiso_danza_lider=$13, permiso_adoracion_lider=$14, permiso_cuna_lider=$15, permiso_evangelismo_lider=$16 WHERE id=$17`,
        [nombre, username, email, role, nivel, rut, direccion, edad, sexo, telefono, es_nuevo, permiso_finanzas, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider, id]
      );
    }
    return mapUser({ ...c, nombre, username, email, role, nivel, rut, direccion, edad, sexo, telefono, es_nuevo, permiso_finanzas, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider });
  }

  const db = loadLocal();
  const u = db.users.find(x => x.id === id);
  if (!u) return null;
  if (data.nombre !== undefined) u.nombre = data.nombre.trim();
  if (data.email !== undefined) u.email = data.email.trim();
  if (data.rut !== undefined) u.rut = data.rut.trim();
  if (data.direccion !== undefined) u.direccion = data.direccion.trim();
  if (data.edad !== undefined) u.edad = data.edad ? parseInt(data.edad, 10) : null;
  if (data.sexo !== undefined) u.sexo = data.sexo === 'F' ? 'F' : 'M';
  if (data.telefono !== undefined) u.telefono = data.telefono.trim();
  if (data.fotoUrl !== undefined) u.foto_url = data.fotoUrl;
  if (!isSelfUpdate) {
    if (data.username !== undefined) u.username = data.username.trim();
    if (data.role !== undefined) u.role = data.role;
    if (data.nivel !== undefined) u.nivel = data.nivel;
    if (data.esNuevo !== undefined) u.es_nuevo = Boolean(data.esNuevo);
    if (data.permisoFinanzas !== undefined) u.permiso_finanzas = Boolean(data.permisoFinanzas);
    if (data.permisoDanzaLider !== undefined) u.permiso_danza_lider = Boolean(data.permisoDanzaLider);
    if (data.permisoAdoracionLider !== undefined) u.permiso_adoracion_lider = Boolean(data.permisoAdoracionLider);
    if (data.permisoCunaLider !== undefined) u.permiso_cuna_lider = Boolean(data.permisoCunaLider);
    if (data.permisoEvangelismoLider !== undefined) u.permiso_evangelismo_lider = Boolean(data.permisoEvangelismoLider);
    if (data.password && data.password.trim()) u.password_hash = bcrypt.hashSync(data.password, 10);
  }
  saveLocal(db);
  return mapUser(u);
}

async function deleteHermano(id) {
  if (hasPostgres) {
    await pool.query('DELETE FROM users WHERE id = $1', [id]);
  } else {
    const db = loadLocal();
    db.users = db.users.filter(x => x.id !== id);
    db.ministry_members = db.ministry_members.filter(x => x.user_id !== id);
    saveLocal(db);
  }
}

// ==========================================================================
// ENSAYOS SEMANALES DE ADORACIÓN (Puntos verdes motivacionales)
// ==========================================================================
async function getWeeklyRehearsals(weekDate) {
  const semanaInicio = getMondayISO(weekDate);
  let users = [];
  let minMembers = [];
  let rehearsals = [];

  if (hasPostgres) {
    const [uR, mmR, rhR] = await Promise.all([
      pool.query('SELECT id, nombre, sexo, role, foto_url FROM users'),
      pool.query("SELECT mm.user_id, m.slug FROM ministry_members mm JOIN ministries m ON m.id = mm.ministry_id WHERE m.slug IN ('adoracion','coros-ifdp')"),
      pool.query('SELECT id, user_id, semana_inicio, fecha, nota, created_at FROM worship_rehearsals WHERE semana_inicio = $1 ORDER BY fecha DESC', [semanaInicio])
    ]);
    users = uR.rows;
    minMembers = mmR.rows;
    rehearsals = rhR.rows;
  } else {
    const db = loadLocal();
    users = db.users;
    const adorIds = db.ministries.filter(m => ['adoracion', 'coros-ifdp'].includes(m.slug)).map(m => m.id);
    minMembers = db.ministry_members.filter(mm => adorIds.includes(mm.ministry_id));
    rehearsals = db.worship_rehearsals.filter(r => normDate(r.semana_inicio) === semanaInicio);
  }

  const memberIds = new Set(minMembers.map(mm => mm.user_id));
  users.forEach(u => { if (u.role === 'adoracion') memberIds.add(u.id); });
  rehearsals.forEach(r => memberIds.add(r.user_id));

  const team = users
    .filter(u => memberIds.has(u.id))
    .map(u => {
      const userLogs = rehearsals.filter(r => r.user_id === u.id).map(r => ({ id: r.id, fecha: normDate(r.fecha), nota: r.nota || '' }));
      return {
        userId: u.id,
        nombre: u.nombre,
        fotoUrl: u.foto_url || null,
        ensayoCumplido: userLogs.length > 0,
        cantidad: userLogs.length,
        registros: userLogs
      };
    })
    .sort((a, b) => Number(b.ensayoCumplido) - Number(a.ensayoCumplido) || a.nombre.localeCompare(b.nombre));

  return { semanaInicio, team };
}

async function logRehearsal(userId, fechaInput, nota) {
  const fecha = fechaInput || new Date().toISOString().slice(0, 10);
  const semanaInicio = getMondayISO(fecha);
  const id = 'rh_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  if (hasPostgres) {
    await pool.query(
      'INSERT INTO worship_rehearsals (id, user_id, semana_inicio, fecha, nota) VALUES ($1,$2,$3,$4,$5)',
      [id, userId, semanaInicio, fecha, (nota || '').trim()]
    );
  } else {
    const db = loadLocal();
    db.worship_rehearsals.push({ id, user_id: userId, semana_inicio: semanaInicio, fecha, nota: (nota || '').trim(), created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return { id, userId, semanaInicio, fecha };
}

// ==========================================================================
// FINANZAS (Estricto Admin + permiso_finanzas)
// ==========================================================================
async function getFinanceOverview() {
  let projects = [];
  let tx = [];
  let users = [];

  if (hasPostgres) {
    const [pR, tR, uR] = await Promise.all([
      pool.query('SELECT * FROM finance_projects ORDER BY created_at ASC'),
      pool.query('SELECT * FROM finance_transactions ORDER BY fecha DESC, created_at DESC'),
      pool.query('SELECT id, nombre FROM users')
    ]);
    projects = pR.rows;
    tx = tR.rows;
    users = uR.rows;
  } else {
    const db = loadLocal();
    projects = db.finance_projects;
    tx = db.finance_transactions.slice().sort((a, b) => normDate(b.fecha).localeCompare(normDate(a.fecha)));
    users = db.users;
  }

  const userMap = new Map(users.map(u => [u.id, u.nombre]));
  const projMap = new Map(projects.map(p => [p.id, p.nombre]));

  const transactions = tx.map(r => ({
    id: r.id,
    fecha: normDate(r.fecha),
    tipo: r.tipo,
    categoria: r.categoria,
    ambito: r.ambito || 'reunion',
    serviceId: r.service_id || null,
    eventoNombre: r.evento_nombre || '',
    projectId: r.project_id || null,
    projectNombre: r.project_id ? (projMap.get(r.project_id) || '') : '',
    userId: r.user_id || null,
    userNombre: r.user_id ? (userMap.get(r.user_id) || '') : '',
    monto: Number(r.monto || 0),
    descripcion: r.descripcion || ''
  }));

  const ingresos = transactions.filter(t => t.tipo === 'ingreso');
  const egresos = transactions.filter(t => t.tipo === 'egreso');
  const totalIngresos = ingresos.reduce((s, t) => s + t.monto, 0);
  const totalEgresos = egresos.reduce((s, t) => s + t.monto, 0);

  const ofrendas = ingresos.filter(t => t.categoria === 'ofrenda');
  const diezmos = ingresos.filter(t => t.categoria === 'diezmo');
  const cafeteria = ingresos.filter(t => t.categoria === 'cafeteria');
  const especiales = ingresos.filter(t => t.categoria === 'ofrenda_especial');

  const avg = arr => arr.length ? Math.round(arr.reduce((s, t) => s + t.monto, 0) / arr.length) : 0;

  const projectSummaries = projects.map(p => {
    const pIng = ingresos.filter(t => t.projectId === p.id).reduce((s, t) => s + t.monto, 0);
    const pEgr = egresos.filter(t => t.projectId === p.id).reduce((s, t) => s + t.monto, 0);
    const meta = Number(p.meta_monto || 0);
    return {
      id: p.id,
      nombre: p.nombre,
      descripcion: p.descripcion || '',
      metaMonto: meta,
      estado: p.estado || 'activo',
      recaudado: pIng,
      gastado: pEgr,
      saldo: pIng - pEgr,
      progresoPct: meta > 0 ? Math.min(100, Math.round((pIng / meta) * 100)) : 0
    };
  });

  return {
    summary: {
      totalIngresos,
      totalEgresos,
      saldo: totalIngresos - totalEgresos,
      totalDiezmos: diezmos.reduce((s, t) => s + t.monto, 0),
      totalOfrendas: ofrendas.reduce((s, t) => s + t.monto, 0),
      totalCafeteria: cafeteria.reduce((s, t) => s + t.monto, 0),
      totalOfrendasEspeciales: especiales.reduce((s, t) => s + t.monto, 0),
      promedioOfrenda: avg(ofrendas),
      promedioDiezmo: avg(diezmos)
    },
    projects: projectSummaries,
    transactions
  };
}

async function createFinanceTransaction(data, createdBy) {
  const id = 'ft_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const row = {
    id,
    fecha: data.fecha || new Date().toISOString().slice(0, 10),
    tipo: data.tipo === 'egreso' ? 'egreso' : 'ingreso',
    categoria: data.categoria || 'ofrenda',
    ambito: data.ambito || 'reunion',
    service_id: data.serviceId || null,
    evento_nombre: (data.eventoNombre || '').trim(),
    project_id: data.projectId || null,
    user_id: data.userId || null,
    monto: Math.max(0, parseInt(data.monto, 10) || 0),
    descripcion: (data.descripcion || '').trim(),
    created_by: createdBy || null
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO finance_transactions (id, fecha, tipo, categoria, ambito, service_id, evento_nombre, project_id, user_id, monto, descripcion, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [row.id, row.fecha, row.tipo, row.categoria, row.ambito, row.service_id, row.evento_nombre, row.project_id, row.user_id, row.monto, row.descripcion, row.created_by]
    );
  } else {
    const db = loadLocal();
    db.finance_transactions.push({ ...row, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return row;
}

async function deleteFinanceTransaction(id) {
  if (hasPostgres) await pool.query('DELETE FROM finance_transactions WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.finance_transactions = db.finance_transactions.filter(t => t.id !== id);
    saveLocal(db);
  }
}

async function createFinanceProject(data) {
  const id = 'fp_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const row = {
    id,
    nombre: (data.nombre || '').trim(),
    descripcion: (data.descripcion || '').trim(),
    meta_monto: Math.max(0, parseInt(data.metaMonto, 10) || 0),
    estado: data.estado || 'activo'
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO finance_projects (id, nombre, descripcion, meta_monto, estado) VALUES ($1,$2,$3,$4,$5)`,
      [row.id, row.nombre, row.descripcion, row.meta_monto, row.estado]
    );
  } else {
    const db = loadLocal();
    db.finance_projects.push({ ...row, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return row;
}

// ==========================================================================
// ORGANIGRAMA VISUAL & CHAT DE LÍDERES -> HERMANOS
// ==========================================================================
async function getOrgChart() {
  let ministries = [];
  let members = [];
  let users = [];
  if (hasPostgres) {
    const [mR, mmR, uR] = await Promise.all([
      pool.query('SELECT * FROM ministries ORDER BY pos_y ASC, pos_x ASC'),
      pool.query('SELECT * FROM ministry_members ORDER BY es_lider DESC, created_at ASC'),
      pool.query('SELECT id, nombre, username, sexo, role, foto_url FROM users')
    ]);
    ministries = mR.rows;
    members = mmR.rows;
    users = uR.rows;
  } else {
    const db = loadLocal();
    ministries = db.ministries;
    members = db.ministry_members;
    users = db.users;
  }
  const uMap = new Map(users.map(u => [u.id, { id: u.id, nombre: u.nombre, username: u.username, fotoUrl: u.foto_url || null, sexo: inferSexo(u.nombre, u.sexo) }]));
  return ministries.map(m => ({
    id: m.id,
    nombre: m.nombre,
    slug: m.slug,
    color: m.color || '#0F172A',
    descripcion: m.descripcion || '',
    directorUserId: m.director_user_id || null,
    director: m.director_user_id ? (uMap.get(m.director_user_id) || null) : null,
    parentId: m.parent_id || null,
    posX: Number(m.pos_x || 0),
    posY: Number(m.pos_y || 0),
    members: members
      .filter(mm => mm.ministry_id === m.id && uMap.has(mm.user_id))
      .map(mm => ({
        id: mm.id,
        userId: mm.user_id,
        user: uMap.get(mm.user_id),
        funcion: mm.funcion || '',
        esLider: Boolean(mm.es_lider)
      }))
  }));
}

async function setMinistryDirector(ministryId, directorUserId) {
  if (hasPostgres) {
    await pool.query('UPDATE ministries SET director_user_id = $1 WHERE id = $2', [directorUserId || null, ministryId]);
  } else {
    const db = loadLocal();
    const m = db.ministries.find(x => x.id === ministryId);
    if (m) { m.director_user_id = directorUserId || null; saveLocal(db); }
  }
}

async function updateMinistryPosition(ministryId, posX, posY) {
  const x = Math.max(0, Math.round(Number(posX) || 0));
  const y = Math.max(0, Math.round(Number(posY) || 0));
  if (hasPostgres) {
    await pool.query('UPDATE ministries SET pos_x = $1, pos_y = $2 WHERE id = $3', [x, y, ministryId]);
  } else {
    const db = loadLocal();
    const m = db.ministries.find(it => it.id === ministryId);
    if (m) { m.pos_x = x; m.pos_y = y; saveLocal(db); }
  }
}

async function deleteFinanceProject(id) {
  if (hasPostgres) {
    await pool.query('UPDATE finance_transactions SET project_id = NULL WHERE project_id = $1', [id]);
    await pool.query('DELETE FROM finance_projects WHERE id = $1', [id]);
  } else {
    const db = loadLocal();
    db.finance_transactions.forEach(t => { if (t.project_id === id) t.project_id = null; });
    db.finance_projects = db.finance_projects.filter(p => p.id !== id);
    saveLocal(db);
  }
}

async function addMinistryMember(ministryId, userId, funcion, esLider) {
  const id = 'mm_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO ministry_members (id, ministry_id, user_id, funcion, es_lider)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (ministry_id, user_id) DO UPDATE SET funcion = EXCLUDED.funcion, es_lider = EXCLUDED.es_lider`,
      [id, ministryId, userId, (funcion || '').trim(), Boolean(esLider)]
    );
  } else {
    const db = loadLocal();
    const ex = db.ministry_members.find(x => x.ministry_id === ministryId && x.user_id === userId);
    if (ex) { ex.funcion = (funcion || '').trim(); ex.es_lider = Boolean(esLider); }
    else db.ministry_members.push({ id, ministry_id: ministryId, user_id: userId, funcion: (funcion || '').trim(), es_lider: Boolean(esLider) });
    saveLocal(db);
  }
}

async function removeMinistryMember(ministryId, userId) {
  if (hasPostgres) {
    await pool.query('DELETE FROM ministry_members WHERE ministry_id = $1 AND user_id = $2', [ministryId, userId]);
  } else {
    const db = loadLocal();
    db.ministry_members = db.ministry_members.filter(x => !(x.ministry_id === ministryId && x.user_id === userId));
    saveLocal(db);
  }
}

async function getMinistryMessages(slugOrId) {
  let ministry = null;
  let rows = [];
  let users = [];
  if (hasPostgres) {
    const mR = await pool.query('SELECT * FROM ministries WHERE id = $1 OR slug = $1 LIMIT 1', [slugOrId]);
    if (mR.rows.length === 0) return { ministry: null, messages: [] };
    ministry = mR.rows[0];
    const [msgR, uR] = await Promise.all([
      pool.query('SELECT * FROM ministry_messages WHERE ministry_id = $1 ORDER BY created_at DESC LIMIT 40', [ministry.id]),
      pool.query('SELECT id, nombre, role FROM users')
    ]);
    rows = msgR.rows;
    users = uR.rows;
  } else {
    const db = loadLocal();
    ministry = db.ministries.find(m => m.id === slugOrId || m.slug === slugOrId);
    if (!ministry) return { ministry: null, messages: [] };
    rows = db.ministry_messages.filter(x => x.ministry_id === ministry.id).slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 40);
    users = db.users;
  }
  const uMap = new Map(users.map(u => [u.id, u.nombre]));
  return {
    ministry: { id: ministry.id, nombre: ministry.nombre, slug: ministry.slug, directorUserId: ministry.director_user_id },
    messages: rows.map(r => ({
      id: r.id,
      senderId: r.sender_id,
      senderNombre: uMap.get(r.sender_id) || 'Líder',
      mensaje: r.mensaje,
      createdAt: r.created_at
    }))
  };
}

async function canSendToMinistry(user, slugOrId) {
  if (!user) return false;
  if (user.role === 'admin' || user.isSuperAdmin) return true;
  if ((slugOrId === 'danza-ruaj' || slugOrId === 'coros-ifdp' || slugOrId === 'min_danza' || slugOrId === 'min_coros') && user.permisoDanzaLider) return true;
  if ((slugOrId === 'adoracion' || slugOrId === 'min_adoracion') && user.permisoAdoracionLider) return true;
  if (hasPostgres) {
    const mR = await pool.query('SELECT id, director_user_id FROM ministries WHERE id = $1 OR slug = $1 LIMIT 1', [slugOrId]);
    if (mR.rows.length === 0) return false;
    const min = mR.rows[0];
    if (min.director_user_id === user.id) return true;
    const mm = await pool.query('SELECT es_lider FROM ministry_members WHERE ministry_id = $1 AND user_id = $2', [min.id, user.id]);
    return mm.rows.length > 0 && Boolean(mm.rows[0].es_lider);
  }
  const db = loadLocal();
  const min = db.ministries.find(m => m.id === slugOrId || m.slug === slugOrId);
  if (!min) return false;
  if (min.director_user_id === user.id) return true;
  const mm = db.ministry_members.find(x => x.ministry_id === min.id && x.user_id === user.id);
  return Boolean(mm && mm.es_lider);
}

async function postMinistryMessage(slugOrId, senderId, mensaje) {
  const id = 'msg_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  let ministryId = slugOrId;
  if (hasPostgres) {
    const mR = await pool.query('SELECT id FROM ministries WHERE id = $1 OR slug = $1 LIMIT 1', [slugOrId]);
    if (mR.rows.length === 0) return null;
    ministryId = mR.rows[0].id;
    await pool.query('INSERT INTO ministry_messages (id, ministry_id, sender_id, mensaje) VALUES ($1,$2,$3,$4)', [id, ministryId, senderId, mensaje.trim()]);
  } else {
    const db = loadLocal();
    const min = db.ministries.find(m => m.id === slugOrId || m.slug === slugOrId);
    if (!min) return null;
    ministryId = min.id;
    db.ministry_messages.push({ id, ministry_id: ministryId, sender_id: senderId, mensaje: mensaje.trim(), created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return { id, ministryId, senderId, mensaje: mensaje.trim(), createdAt: new Date().toISOString() };
}

// ==========================================================================
// WEB PUSH NOTIFICATIONS (GRATIS + PROGRAMADOR AMERICA/SANTIAGO)
// ==========================================================================
let cachedVapid = null;

async function ensureVapidKeys() {
  const webpush = await getWebPush();
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    cachedVapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else if (hasPostgres) {
    const r = await pool.query("SELECT key, value FROM notifications_config WHERE key IN ('vapid_public','vapid_private')");
    const map = new Map(r.rows.map(x => [x.key, x.value]));
    if (map.has('vapid_public') && map.has('vapid_private')) {
      cachedVapid = { publicKey: map.get('vapid_public'), privateKey: map.get('vapid_private') };
    } else {
      const keys = webpush.generateVAPIDKeys();
      await pool.query("INSERT INTO notifications_config (key,value) VALUES ('vapid_public',$1) ON CONFLICT (key) DO NOTHING", [keys.publicKey]);
      await pool.query("INSERT INTO notifications_config (key,value) VALUES ('vapid_private',$1) ON CONFLICT (key) DO NOTHING", [keys.privateKey]);
      cachedVapid = keys;
    }
  } else {
    const db = loadLocal();
    const pub = db.notifications_config.find(x => x.key === 'vapid_public');
    const priv = db.notifications_config.find(x => x.key === 'vapid_private');
    if (pub && priv) cachedVapid = { publicKey: pub.value, privateKey: priv.value };
    else {
      const keys = webpush.generateVAPIDKeys();
      db.notifications_config.push({ key: 'vapid_public', value: keys.publicKey }, { key: 'vapid_private', value: keys.privateKey });
      saveLocal(db);
      cachedVapid = keys;
    }
  }
  webpush.setVapidDetails('mailto:contacto@ifdp.cl', cachedVapid.publicKey, cachedVapid.privateKey);
  return cachedVapid;
}

function getPublicVapidKey() {
  return cachedVapid ? cachedVapid.publicKey : '';
}

async function savePushSubscription(userId, sub) {
  const id = 'ps_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [id, userId || null, sub.endpoint, sub.keys.p256dh, sub.keys.auth]
    );
  } else {
    const db = loadLocal();
    const ex = db.push_subscriptions.find(x => x.endpoint === sub.endpoint);
    if (ex) { ex.user_id = userId || null; ex.p256dh = sub.keys.p256dh; ex.auth = sub.keys.auth; }
    else db.push_subscriptions.push({ id, user_id: userId || null, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, created_at: new Date().toISOString() });
    saveLocal(db);
  }
}

async function sendBroadcastPush({ titulo, mensaje, url = '/', dedupKey = null, targetScope = 'all' }) {
  const webpush = await getWebPush();
  await ensureVapidKeys();
  if (dedupKey) {
    if (hasPostgres) {
      const ex = await pool.query('SELECT id FROM notification_logs WHERE dedup_key = $1', [dedupKey]);
      if (ex.rows.length > 0) return { skipped: true };
    } else {
      const db = loadLocal();
      if (db.notification_logs.find(x => x.dedup_key === dedupKey)) return { skipped: true };
    }
  }

  let subs = [];
  let users = [];
  if (hasPostgres) {
    subs = (await pool.query('SELECT * FROM push_subscriptions')).rows;
    if (targetScope !== 'all') {
      users = (await pool.query('SELECT id, role, email, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider FROM users')).rows;
    }
  } else {
    const db = loadLocal();
    subs = db.push_subscriptions;
    users = db.users;
  }

  if (targetScope && targetScope !== 'all') {
    const allowedUserIds = new Set();
    for (const u of users) {
      const isAdmin = u.role === 'admin' || (u.email || '').toLowerCase() === 'chris.rodval@gmail.com';
      if (targetScope === 'admin' && isAdmin) allowedUserIds.add(u.id);
      else if (targetScope === 'danza_lider' && (isAdmin || u.permiso_danza_lider || u.role === 'danza')) allowedUserIds.add(u.id);
      else if (targetScope === 'adoracion' && (isAdmin || u.permiso_adoracion_lider || u.role === 'adoracion')) allowedUserIds.add(u.id);
      else if (targetScope === 'cuna_lider' && (isAdmin || u.permiso_cuna_lider)) allowedUserIds.add(u.id);
      else if (targetScope === 'evangelismo_lider' && (isAdmin || u.permiso_evangelismo_lider)) allowedUserIds.add(u.id);
    }
    subs = subs.filter(s => s.user_id && allowedUserIds.has(s.user_id));
  }

  const payload = JSON.stringify({ title: titulo, body: mensaje, url, icon: '/images/logos-2027/app-icon-512.png' });
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      sent++;
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        if (hasPostgres) await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [s.endpoint]).catch(() => {});
      }
    }
  }

  const logId = 'nl_' + Date.now() + '_' + Math.floor(Math.random() * 100);
  if (hasPostgres) {
    await pool.query(
      'INSERT INTO notification_logs (id, dedup_key, titulo, mensaje, enviados, target_scope) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (dedup_key) DO NOTHING',
      [logId, dedupKey, titulo, mensaje, sent, targetScope]
    );
  } else {
    const db = loadLocal();
    db.notification_logs.push({ id: logId, dedup_key: dedupKey, titulo, mensaje, enviados: sent, target_scope: targetScope, sent_at: new Date().toISOString() });
    saveLocal(db);
  }
  return { sent, totalSubs: subs.length, targetScope };
}

async function getNotificationStats() {
  if (hasPostgres) {
    const [cR, lR] = await Promise.all([
      pool.query('SELECT COUNT(*) FROM push_subscriptions'),
      pool.query('SELECT * FROM notification_logs ORDER BY sent_at DESC LIMIT 20')
    ]);
    return { subscribers: parseInt(cR.rows[0].count, 10), logs: lR.rows };
  }
  const db = loadLocal();
  return { subscribers: db.push_subscriptions.length, logs: db.notification_logs.slice().reverse().slice(0, 20) };
}

// Programador automático en hora Chile (America/Santiago)
function startNotificationScheduler(listServicesFn, generateReportFn) {
  setInterval(async () => {
    try {
      const now = new Date();
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Santiago',
        year: 'numeric', month: '2-digit', day: '2-digit',
        weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(now);
      const get = t => (parts.find(p => p.type === t) || {}).value;
      const dateKey = `${get('year')}-${get('month')}-${get('day')}`;
      const dayNum = Number(get('day'));
      const weekday = get('weekday'); // Mon, Tue, Wed, Thu, Fri, Sat, Sun
      const hh = Number(get('hour'));
      const mm = Number(get('minute'));

      // 0a. Lunes 07:30 AM -> Reporte Pastoral Semanal (IA) + notificación al pastor
      if (weekday === 'Mon' && hh === 7 && mm >= 30 && mm < 32 && generateReportFn) {
        const dedup = `${dateKey}_weekly_report`;
        const already = (await getNotificationStats()).logs.some(l => l.dedup_key === dedup);
        if (!already) {
          await generateReportFn({ tipo: 'semanal' });
          await sendBroadcastPush({
            titulo: '📊 Reporte Pastoral Semanal listo (PDF)',
            mensaje: 'Ya está disponible el análisis semanal con gráficos, alertas y sugerencias en /admin → Reportes IA.',
            url: '/admin',
            targetScope: 'admin',
            dedupKey: dedup
          });
        }
      }

      // 0b. Día 1 de cada mes 08:00 AM -> Reporte Pastoral Mensual (IA) + notificación al pastor
      if (dayNum === 1 && hh === 8 && mm < 2 && generateReportFn) {
        const dedup = `${dateKey}_monthly_report`;
        const already = (await getNotificationStats()).logs.some(l => l.dedup_key === dedup);
        if (!already) {
          await generateReportFn({ tipo: 'mensual' });
          await sendBroadcastPush({
            titulo: '📑 Reporte Pastoral Mensual listo (PDF)',
            mensaje: 'Ya puedes revisar y descargar el reporte mensual ejecutivo en /admin → Reportes IA.',
            url: '/admin',
            targetScope: 'admin',
            dedupKey: dedup
          });
        }
      }

      // 1a. Domingo 21:00 PM -> Recordatorio a Danza Ruaj para cargar indicaciones
      if (weekday === 'Sun' && hh === 21 && mm < 2) {
        await sendBroadcastPush({
          titulo: '💃 Danza Ruaj: Carga las indicaciones de la semana',
          mensaje: 'Recuerda ingresar al dashboard de Danza Ruaj para definir Libre/Coreografía, notas y videos de esta semana.',
          url: '/danza',
          targetScope: 'danza_lider',
          dedupKey: `${dateKey}_danza_sun_night`
        });
      }

      // 1b. Lunes 08:30 AM -> Recordatorio matutino a Danza Ruaj
      if (weekday === 'Mon' && hh === 8 && mm >= 30 && mm < 32) {
        await sendBroadcastPush({
          titulo: '🌅 Recordatorio Danza Ruaj',
          mensaje: 'Buenos días. Verifica que las indicaciones de danza para miércoles y domingo ya estén listas en el dashboard.',
          url: '/danza',
          targetScope: 'danza_lider',
          dedupKey: `${dateKey}_danza_mon_morning`
        });
      }

      // 2. Lunes 09:00 AM -> Lista semanal de Adoración y Danza (Miércoles + Domingo)
      if (weekday === 'Mon' && hh === 9 && mm < 2) {
        const services = await listServicesFn();
        const upcoming = services.filter(s => s.fecha >= dateKey).sort((a, b) => a.fecha.localeCompare(b.fecha));
        const mie = upcoming.find(s => s.tipoReunion === 'miercoles');
        const dom = upcoming.find(s => s.tipoReunion === 'domingo');
        const summary = [
          mie ? `Miércoles (${mie.fecha}): ${(mie.items || []).length} alabanzas` : null,
          dom ? `Domingo (${dom.fecha}): ${(dom.items || []).length} alabanzas` : null
        ].filter(Boolean).join(' · ') || 'Revisa las listas y envíos actualizados en la app.';
        await sendBroadcastPush({
          titulo: '🎵 Lista semanal de Adoración y Danza Ruaj',
          mensaje: `${summary}. Recuerda revisar las listas y confirmar tu ensayo.`,
          url: '/adoracion',
          targetScope: 'all',
          dedupKey: `${dateKey}_monday_list`
        });
      }

      // 2b. Recordatorio mensual a Christopher/Admin para armar la lista mensual de alabanzas (día 25 y día 28)
      if ((dayNum === 25 && hh === 10 && mm < 2) || (dayNum === 28 && hh === 19 && mm < 2)) {
        await sendBroadcastPush({
          titulo: '📅 Recordatorio mensual: Enviar lista de alabanzas',
          mensaje: 'Se acerca el próximo mes. Recuerda armar y publicar la programación mensual de Adoración en el Dashboard General.',
          url: '/admin',
          targetScope: 'admin',
          dedupKey: `${dateKey}_monthly_worship_list_reminder`
        });
      }

      // 3. Un día antes de la reunión (Martes 10:00 AM y Sábado 10:00 AM)
      const reminderText = 'Yo me alegré con los que me decían: A la casa de Jehová iremos. Reunión miércoles 8 PM o domingo 10 AM. Te esperamos.';
      if ((weekday === 'Tue' || weekday === 'Sat') && hh === 10 && mm < 2) {
        await sendBroadcastPush({
          titulo: '🙏 Mañana nos vemos en Iglesia Familias de Paz',
          mensaje: reminderText,
          url: '/',
          targetScope: 'all',
          dedupKey: `${dateKey}_1day_reminder`
        });
      }

      // 4. Dos horas antes de la reunión (Miércoles 18:00 y Domingo 08:00)
      if (((weekday === 'Wed' && hh === 18) || (weekday === 'Sun' && hh === 8)) && mm < 2) {
        await sendBroadcastPush({
          titulo: '⏰ ¡En 2 horas tenemos reunión!',
          mensaje: reminderText,
          url: '/',
          targetScope: 'all',
          dedupKey: `${dateKey}_2hr_reminder`
        });
      }
    } catch (e) {
      console.warn('Scheduler notice:', e.message);
    }
  }, 60 * 1000);
}

module.exports = {
  inferSexo,
  mapUser,
  seedChurchModulesIfEmpty,
  listHermandad,
  createHermano,
  updateHermano,
  deleteHermano,
  getWeeklyRehearsals,
  logRehearsal,
  getFinanceOverview,
  createFinanceTransaction,
  deleteFinanceTransaction,
  createFinanceProject,
  deleteFinanceProject,
  getOrgChart,
  setMinistryDirector,
  updateMinistryPosition,
  addMinistryMember,
  removeMinistryMember,
  getMinistryMessages,
  canSendToMinistry,
  postMinistryMessage,
  ensureVapidKeys,
  getPublicVapidKey,
  savePushSubscription,
  sendBroadcastPush,
  getNotificationStats,
  startNotificationScheduler
};
