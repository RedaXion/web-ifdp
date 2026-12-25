const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pool, hasPostgres } = require('./pg');

const localDbPath = path.join(__dirname, 'local_dev.json');
const LOGO_ICON_PATH = path.join(__dirname, '..', 'images', 'logos-2027', 'logo-icono-color.png');

function loadLocal() {
  if (!fs.existsSync(localDbPath)) return {};
  const db = JSON.parse(fs.readFileSync(localDbPath, 'utf8'));
  const arrs = [
    'users', 'classes', 'evaluations', 'grades', 'attendance',
    'worship_services', 'worship_service_items', 'worship_rehearsals',
    'finance_projects', 'finance_transactions',
    'ministries', 'ministry_members', 'notifications_config',
    'cuna_children', 'cuna_sessions', 'cuna_attendance',
    'evangelism_activities', 'evangelism_contacts', 'pastoral_reports'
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

// ==========================================================================
// CIFRADO SEGURO DE API KEY DE IA (AES-256-GCM)
// ==========================================================================
function getEncryptionKey() {
  const secret = process.env.AI_CONFIG_SECRET || process.env.SESSION_SECRET || 'ifdp_secret_key_discipulado_2026_ai_vault';
  return crypto.createHash('sha256').update(secret).digest();
}

function encryptSecret(plain) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(payload) {
  if (!payload || !payload.includes(':')) return '';
  try {
    const [ivHex, tagHex, dataHex] = payload.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
  } catch (_) {
    return '';
  }
}

function maskKey(k) {
  if (!k || k.length < 8) return k ? '••••' : '';
  return k.slice(0, 4) + '••••••••' + k.slice(-4);
}

async function getConfigValue(key) {
  if (hasPostgres) {
    const r = await pool.query('SELECT value FROM notifications_config WHERE key = $1', [key]);
    return r.rows.length ? r.rows[0].value : '';
  }
  const db = loadLocal();
  const found = db.notifications_config.find(x => x.key === key);
  return found ? found.value : '';
}

async function setConfigValue(key, value) {
  if (hasPostgres) {
    await pool.query(
      'INSERT INTO notifications_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
      [key, value]
    );
  } else {
    const db = loadLocal();
    const ex = db.notifications_config.find(x => x.key === key);
    if (ex) ex.value = value;
    else db.notifications_config.push({ key, value });
    saveLocal(db);
  }
}

async function deleteConfigValue(key) {
  if (hasPostgres) {
    await pool.query('DELETE FROM notifications_config WHERE key = $1', [key]);
  } else {
    const db = loadLocal();
    db.notifications_config = db.notifications_config.filter(x => x.key !== key);
    saveLocal(db);
  }
}

async function resolveAICredentials() {
  if (process.env.GEMINI_API_KEY) {
    return { provider: 'gemini', apiKey: process.env.GEMINI_API_KEY.trim(), source: 'env' };
  }
  if (process.env.OPENAI_API_KEY) {
    return { provider: 'openai', apiKey: process.env.OPENAI_API_KEY.trim(), source: 'env' };
  }
  if (process.env.AI_API_KEY) {
    const p = (process.env.AI_PROVIDER || (process.env.AI_API_KEY.startsWith('sk-') ? 'openai' : 'gemini')).toLowerCase();
    return { provider: p, apiKey: process.env.AI_API_KEY.trim(), source: 'env' };
  }
  const encKey = await getConfigValue('ai_api_key_enc');
  const prov = (await getConfigValue('ai_provider')) || 'gemini';
  const decrypted = decryptSecret(encKey);
  if (decrypted) {
    return { provider: prov, apiKey: decrypted, source: 'db' };
  }
  return { provider: prov, apiKey: '', source: 'none' };
}

async function getAIConfigStatus() {
  const c = await resolveAICredentials();
  return {
    configured: Boolean(c.apiKey),
    provider: c.provider,
    source: c.source,
    maskedKey: maskKey(c.apiKey)
  };
}

async function saveAIConfig({ provider, apiKey }) {
  const cleanKey = String(apiKey || '').trim();
  const cleanProv = provider === 'openai' ? 'openai' : 'gemini';
  if (!cleanKey) throw new Error('Debes ingresar una API Key válida');
  await setConfigValue('ai_provider', cleanProv);
  await setConfigValue('ai_api_key_enc', encryptSecret(cleanKey));
  return { configured: true, provider: cleanProv, source: 'db', maskedKey: maskKey(cleanKey) };
}

async function clearAIConfig() {
  await deleteConfigValue('ai_api_key_enc');
  return getAIConfigStatus();
}

// ==========================================================================
// SEED MINISTERIO DE EVANGELISMO (si no existe en el organigrama)
// ==========================================================================
async function seedExtraModulesIfEmpty() {
  if (hasPostgres) {
    try {
      await pool.query(
        `INSERT INTO ministries (id, nombre, slug, color, descripcion, parent_id, pos_x, pos_y)
         VALUES ('min_evangelismo', 'Evangelismo', 'evangelismo', '#0D9488', 'Alcance, salidas misioneras y seguimiento de nuevos creyentes.', 'min_dir', 40, 365)
         ON CONFLICT (id) DO NOTHING`
      );
      // Eliminar reporte demo si existía (ya revisado por el usuario)
      await pool.query("DELETE FROM pastoral_reports WHERE id = 'rep_demo_2026'").catch(() => {});
      console.log('✅ Módulos Cuna Profética, Evangelismo y Reportes IA listos.');
    } catch (e) {
      console.warn('⚠️ Aviso inicializando módulos extra:', e.message);
    }
    return;
  }
  const db = loadLocal();
  if (!db.ministries.find(m => m.id === 'min_evangelismo')) {
    db.ministries.push({
      id: 'min_evangelismo',
      nombre: 'Evangelismo',
      slug: 'evangelismo',
      color: '#0D9488',
      descripcion: 'Alcance, salidas misioneras y seguimiento de nuevos creyentes.',
      director_user_id: null,
      parent_id: 'min_dir',
      pos_x: 40,
      pos_y: 365,
      created_at: new Date().toISOString()
    });
  }
  if (db.pastoral_reports && db.pastoral_reports.some(r => r.id === 'rep_demo_2026')) {
    db.pastoral_reports = db.pastoral_reports.filter(r => r.id !== 'rep_demo_2026');
  }
  saveLocal(db);
}

// ==========================================================================
// CUNA PROFÉTICA
// ==========================================================================
async function listCunaOverview() {
  let children = [], sessions = [], att = [], services = [], users = [], cunaUsers = [], hermandadKids = [];
  if (hasPostgres) {
    const [cR, sR, aR, svR, uR, cuR, hkR] = await Promise.all([
      pool.query('SELECT * FROM cuna_children ORDER BY activo DESC, nombre ASC'),
      pool.query('SELECT * FROM cuna_sessions ORDER BY fecha DESC'),
      pool.query('SELECT * FROM cuna_attendance'),
      pool.query('SELECT id, fecha, tipo_reunion, titulo FROM worship_services ORDER BY fecha DESC LIMIT 24'),
      pool.query('SELECT id, nombre FROM users ORDER BY nombre ASC'),
      pool.query(`
        SELECT DISTINCT u.id, u.nombre
        FROM users u
        LEFT JOIN ministry_members mm ON mm.user_id = u.id
        LEFT JOIN ministries m ON m.id = mm.ministry_id
        WHERE m.slug = 'cuna-profetica'
           OR u.permiso_cuna_lider = TRUE
           OR LOWER(u.nombre) LIKE '%yosselyn%'
           OR LOWER(u.nombre) LIKE '%jocelyn%'
           OR LOWER(u.nombre) LIKE '%danitza%'
        ORDER BY u.nombre ASC
      `),
      pool.query('SELECT id, nombre, edad, telefono, contacto_emergencia_nombre, contacto_emergencia_telefono FROM users WHERE edad BETWEEN 4 AND 11 ORDER BY nombre ASC')
    ]);
    children = cR.rows; sessions = sR.rows; att = aR.rows; services = svR.rows; users = uR.rows; cunaUsers = cuR.rows; hermandadKids = hkR.rows;
  } else {
    const db = loadLocal();
    children = db.cuna_children.slice().sort((a, b) => Number(b.activo !== false) - Number(a.activo !== false) || a.nombre.localeCompare(b.nombre));
    sessions = db.cuna_sessions.slice().sort((a, b) => normDate(b.fecha).localeCompare(normDate(a.fecha)));
    att = db.cuna_attendance;
    services = db.worship_services.slice().sort((a, b) => normDate(b.fecha).localeCompare(normDate(a.fecha))).slice(0, 24);
    users = db.users.map(u => ({ id: u.id, nombre: u.nombre }));
    const cunaMinIds = new Set((db.ministries || []).filter(m => m.slug === 'cuna-profetica').map(m => m.id));
    const cunaMemberIds = new Set((db.ministry_members || []).filter(mm => cunaMinIds.has(mm.ministry_id)).map(mm => mm.user_id));
    cunaUsers = db.users.filter(u => {
      const n = String(u.nombre || '').toLowerCase();
      return cunaMemberIds.has(u.id) || u.permiso_cuna_lider || n.includes('yosselyn') || n.includes('jocelyn') || n.includes('danitza');
    }).map(u => ({ id: u.id, nombre: u.nombre }));
    hermandadKids = db.users.filter(u => Number(u.edad) >= 4 && Number(u.edad) <= 11);
  }

  // Sincronizar automáticamente niños (4 a 11 años) desde Hermandad hacia cuna_children (sin duplicar por nombre)
  const existingNames = new Set(children.map(c => String(c.nombre || '').trim().toLowerCase()));
  for (const hk of hermandadKids) {
    const key = String(hk.nombre || '').trim().toLowerCase();
    if (!key || existingNames.has(key)) continue;
    const grupoAuto = Number(hk.edad) <= 5 ? 'Corderitos' : (Number(hk.edad) <= 8 ? 'Pequeños' : 'Grandes');
    const newId = 'cn_h_' + hk.id;
    const rec = {
      id: newId,
      nombre: hk.nombre,
      edad: Number(hk.edad),
      grupo: grupoAuto,
      apoderado_nombre: hk.contacto_emergencia_nombre || '',
      apoderado_user_id: null,
      telefono_emergencia: hk.contacto_emergencia_telefono || hk.telefono || '',
      alergias: '',
      notas: 'Vinculado automáticamente desde Hermandad (3–11 años)',
      activo: true
    };
    if (hasPostgres) {
      await pool.query(
        `INSERT INTO cuna_children (id, nombre, edad, grupo, apoderado_nombre, telefono_emergencia, notas, activo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE) ON CONFLICT (id) DO NOTHING`,
        [rec.id, rec.nombre, rec.edad, rec.grupo, rec.apoderado_nombre, rec.telefono_emergencia, rec.notas]
      ).catch(() => {});
    } else {
      const db = loadLocal();
      if (!db.cuna_children.some(x => x.id === rec.id)) {
        db.cuna_children.push(rec);
        saveLocal(db);
      }
    }
    children.push(rec);
    existingNames.add(key);
  }

  const mappedChildren = children.map(c => ({
    id: c.id,
    nombre: c.nombre,
    edad: c.edad !== null && c.edad !== undefined && c.edad !== '' ? Number(c.edad) : null,
    grupo: c.grupo || 'Corderitos',
    apoderadoNombre: c.apoderado_nombre || '',
    apoderadoUserId: c.apoderado_user_id || null,
    telefonoEmergencia: c.telefono_emergencia || '',
    alergias: c.alergias || '',
    notas: c.notas || '',
    activo: c.activo !== false
  }));

  const mappedSessions = sessions.map(s => {
    const records = att.filter(a => a.session_id === s.id).map(a => ({
      childId: a.child_id,
      status: a.status,
      conducta: a.conducta || 'bien',
      observacion: a.observacion || ''
    }));
    const presentes = records.filter(r => r.status === 'presente').length;
    let mIds = [];
    try { mIds = s.maestros_user_ids ? JSON.parse(s.maestros_user_ids) : []; } catch (_) {}
    return {
      id: s.id,
      serviceId: s.service_id || null,
      fecha: normDate(s.fecha),
      titulo: s.titulo || '',
      maestros: s.maestros || '',
      maestrosUserIds: Array.isArray(mIds) ? mIds : [],
      leccion: s.leccion || '',
      notas: s.notas || '',
      presentes,
      totalMarcados: records.length,
      attendance: records
    };
  });

  const activeChildren = mappedChildren.filter(c => c.activo).length;
  const avgPresentes = mappedSessions.length
    ? Math.round(mappedSessions.reduce((s, x) => s + x.presentes, 0) / mappedSessions.length)
    : 0;

  return {
    summary: {
      totalNinos: activeChildren,
      totalSesiones: mappedSessions.length,
      promedioAsistencia: avgPresentes,
      conAlergias: mappedChildren.filter(c => c.activo && c.alergias && c.alergias.trim()).length
    },
    children: mappedChildren,
    sessions: mappedSessions,
    services: services.map(s => ({ id: s.id, fecha: normDate(s.fecha), tipoReunion: s.tipo_reunion, titulo: s.titulo })),
    members: users.map(u => ({ id: u.id, nombre: u.nombre })),
    cunaMembers: cunaUsers.map(u => ({ id: u.id, nombre: u.nombre }))
  };
}

async function createCunaChild(data) {
  const id = 'cn_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const row = {
    id,
    nombre: (data.nombre || '').trim(),
    edad: data.edad !== '' && data.edad !== null && data.edad !== undefined ? parseInt(data.edad, 10) : null,
    grupo: (data.grupo || 'Corderitos').trim(),
    apoderado_nombre: (data.apoderadoNombre || '').trim(),
    apoderado_user_id: data.apoderadoUserId || null,
    telefono_emergencia: (data.telefonoEmergencia || '').trim(),
    alergias: (data.alergias || '').trim(),
    notas: (data.notas || '').trim(),
    activo: data.activo !== false
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO cuna_children (id, nombre, edad, grupo, apoderado_nombre, apoderado_user_id, telefono_emergencia, alergias, notas, activo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [row.id, row.nombre, row.edad, row.grupo, row.apoderado_nombre, row.apoderado_user_id, row.telefono_emergencia, row.alergias, row.notas, row.activo]
    );
  } else {
    const db = loadLocal();
    db.cuna_children.push({ ...row, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return row;
}

async function updateCunaChild(id, data) {
  if (hasPostgres) {
    const cR = await pool.query('SELECT * FROM cuna_children WHERE id = $1', [id]);
    if (!cR.rows.length) return null;
    const c = cR.rows[0];
    const row = {
      nombre: data.nombre !== undefined ? data.nombre.trim() : c.nombre,
      edad: data.edad !== undefined ? (data.edad === '' || data.edad === null ? null : parseInt(data.edad, 10)) : c.edad,
      grupo: data.grupo !== undefined ? data.grupo.trim() : c.grupo,
      apoderado_nombre: data.apoderadoNombre !== undefined ? data.apoderadoNombre.trim() : c.apoderado_nombre,
      apoderado_user_id: data.apoderadoUserId !== undefined ? (data.apoderadoUserId || null) : c.apoderado_user_id,
      telefono_emergencia: data.telefonoEmergencia !== undefined ? data.telefonoEmergencia.trim() : c.telefono_emergencia,
      alergias: data.alergias !== undefined ? data.alergias.trim() : c.alergias,
      notas: data.notas !== undefined ? data.notas.trim() : c.notas,
      activo: data.activo !== undefined ? Boolean(data.activo) : c.activo
    };
    await pool.query(
      `UPDATE cuna_children SET nombre=$1, edad=$2, grupo=$3, apoderado_nombre=$4, apoderado_user_id=$5, telefono_emergencia=$6, alergias=$7, notas=$8, activo=$9 WHERE id=$10`,
      [row.nombre, row.edad, row.grupo, row.apoderado_nombre, row.apoderado_user_id, row.telefono_emergencia, row.alergias, row.notas, row.activo, id]
    );
    return { id, ...row };
  }
  const db = loadLocal();
  const c = db.cuna_children.find(x => x.id === id);
  if (!c) return null;
  if (data.nombre !== undefined) c.nombre = data.nombre.trim();
  if (data.edad !== undefined) c.edad = (data.edad === '' || data.edad === null) ? null : parseInt(data.edad, 10);
  if (data.grupo !== undefined) c.grupo = data.grupo.trim();
  if (data.apoderadoNombre !== undefined) c.apoderado_nombre = data.apoderadoNombre.trim();
  if (data.apoderadoUserId !== undefined) c.apoderado_user_id = data.apoderadoUserId || null;
  if (data.telefonoEmergencia !== undefined) c.telefono_emergencia = data.telefonoEmergencia.trim();
  if (data.alergias !== undefined) c.alergias = data.alergias.trim();
  if (data.notas !== undefined) c.notas = data.notas.trim();
  if (data.activo !== undefined) c.activo = Boolean(data.activo);
  saveLocal(db);
  return c;
}

async function deleteCunaChild(id) {
  if (hasPostgres) await pool.query('DELETE FROM cuna_children WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.cuna_children = db.cuna_children.filter(x => x.id !== id);
    db.cuna_attendance = db.cuna_attendance.filter(a => a.child_id !== id);
    saveLocal(db);
  }
}

async function createCunaSession(data) {
  const id = 'cs_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const mIds = Array.isArray(data.maestrosUserIds) ? data.maestrosUserIds.filter(Boolean) : [];
  const row = {
    id,
    service_id: data.serviceId || null,
    fecha: data.fecha || new Date().toISOString().slice(0, 10),
    titulo: (data.titulo || 'Cuna Profética').trim(),
    maestros: (data.maestros || '').trim(),
    maestros_user_ids: JSON.stringify(mIds),
    leccion: (data.leccion || '').trim(),
    notas: (data.notas || '').trim()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO cuna_sessions (id, service_id, fecha, titulo, maestros, maestros_user_ids, leccion, notas) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [row.id, row.service_id, row.fecha, row.titulo, row.maestros, row.maestros_user_ids, row.leccion, row.notas]
    );
  } else {
    const db = loadLocal();
    db.cuna_sessions.push({ ...row, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return row;
}

async function deleteCunaSession(id) {
  if (hasPostgres) await pool.query('DELETE FROM cuna_sessions WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.cuna_sessions = db.cuna_sessions.filter(x => x.id !== id);
    db.cuna_attendance = db.cuna_attendance.filter(a => a.session_id !== id);
    saveLocal(db);
  }
}

async function saveCunaAttendance(sessionId, entries) {
  // entries: [{ childId, status: 'presente' | 'ausente', conducta: 'bien'|'regular'|'mal', observacion }]
  const safeCond = c => ['bien', 'regular', 'mal'].includes(c) ? c : 'bien';
  if (hasPostgres) {
    await pool.query('DELETE FROM cuna_attendance WHERE session_id = $1', [sessionId]);
    for (const e of (entries || [])) {
      const id = 'ca_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
      await pool.query(
        'INSERT INTO cuna_attendance (id, session_id, child_id, status, conducta, observacion) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, sessionId, e.childId, e.status === 'ausente' ? 'ausente' : 'presente', safeCond(e.conducta), (e.observacion || '').trim()]
      );
    }
  } else {
    const db = loadLocal();
    db.cuna_attendance = db.cuna_attendance.filter(a => a.session_id !== sessionId);
    for (const e of (entries || [])) {
      db.cuna_attendance.push({
        id: 'ca_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
        session_id: sessionId,
        child_id: e.childId,
        status: e.status === 'ausente' ? 'ausente' : 'presente',
        conducta: safeCond(e.conducta),
        observacion: (e.observacion || '').trim(),
        created_at: new Date().toISOString()
      });
    }
    saveLocal(db);
  }
}

// ==========================================================================
// MINISTERIO DE EVANGELISMO
// ==========================================================================
async function listEvangelismOverview() {
  let activities = [], contacts = [], users = [];
  if (hasPostgres) {
    const [aR, cR, uR] = await Promise.all([
      pool.query('SELECT * FROM evangelism_activities ORDER BY fecha DESC'),
      pool.query('SELECT * FROM evangelism_contacts ORDER BY fecha_contacto DESC, created_at DESC'),
      pool.query('SELECT id, nombre FROM users ORDER BY nombre ASC')
    ]);
    activities = aR.rows; contacts = cR.rows; users = uR.rows;
  } else {
    const db = loadLocal();
    activities = db.evangelism_activities.slice().sort((a, b) => normDate(b.fecha).localeCompare(normDate(a.fecha)));
    contacts = db.evangelism_contacts.slice().sort((a, b) => normDate(b.fecha_contacto).localeCompare(normDate(a.fecha_contacto)));
    users = db.users.map(u => ({ id: u.id, nombre: u.nombre }));
  }
  const uMap = new Map(users.map(u => [u.id, u.nombre]));
  const actMap = new Map(activities.map(a => [a.id, a.titulo]));

  const mappedAct = activities.map(a => ({
    id: a.id,
    fecha: normDate(a.fecha),
    titulo: a.titulo,
    tipo: a.tipo || 'callejero',
    lugar: a.lugar || '',
    responsableUserId: a.responsable_user_id || null,
    responsableNombre: a.responsable_user_id ? (uMap.get(a.responsable_user_id) || '') : '',
    participantes: a.participantes || '',
    contactosLogrados: Number(a.contactos_logrados || 0),
    notas: a.notas || ''
  }));

  const mappedContacts = contacts.map(c => ({
    id: c.id,
    activityId: c.activity_id || null,
    activityTitulo: c.activity_id ? (actMap.get(c.activity_id) || '') : '',
    nombre: c.nombre,
    telefono: c.telefono || '',
    sector: c.sector || '',
    fechaContacto: normDate(c.fecha_contacto),
    estado: c.estado || 'nuevo',
    decisionFe: Boolean(c.decision_fe),
    responsableUserId: c.responsable_user_id || null,
    responsableNombre: c.responsable_user_id ? (uMap.get(c.responsable_user_id) || '') : '',
    notas: c.notas || ''
  }));

  const integrados = mappedContacts.filter(c => ['visito', 'discipulado', 'bautizado'].includes(c.estado)).length;
  return {
    summary: {
      totalSalidas: mappedAct.length,
      totalContactos: mappedContacts.length,
      decisionesFe: mappedContacts.filter(c => c.decisionFe).length,
      sinSeguimiento: mappedContacts.filter(c => c.estado === 'nuevo').length,
      enDiscipulado: mappedContacts.filter(c => c.estado === 'discipulado' || c.estado === 'bautizado').length,
      tasaIntegracion: mappedContacts.length ? Math.round((integrados / mappedContacts.length) * 100) : 0
    },
    activities: mappedAct,
    contacts: mappedContacts,
    members: users.map(u => ({ id: u.id, nombre: u.nombre }))
  };
}

async function createEvangelismActivity(data) {
  const id = 'ea_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const row = {
    id,
    fecha: data.fecha || new Date().toISOString().slice(0, 10),
    titulo: (data.titulo || '').trim(),
    tipo: data.tipo || 'callejero',
    lugar: (data.lugar || '').trim(),
    responsable_user_id: data.responsableUserId || null,
    participantes: (data.participantes || '').trim(),
    contactos_logrados: parseInt(data.contactosLogrados, 10) || 0,
    notas: (data.notas || '').trim()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO evangelism_activities (id, fecha, titulo, tipo, lugar, responsable_user_id, participantes, contactos_logrados, notas)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [row.id, row.fecha, row.titulo, row.tipo, row.lugar, row.responsable_user_id, row.participantes, row.contactos_logrados, row.notas]
    );
  } else {
    const db = loadLocal();
    db.evangelism_activities.push({ ...row, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return row;
}

async function deleteEvangelismActivity(id) {
  if (hasPostgres) await pool.query('DELETE FROM evangelism_activities WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.evangelism_activities = db.evangelism_activities.filter(x => x.id !== id);
    saveLocal(db);
  }
}

async function createEvangelismContact(data) {
  const id = 'ec_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const row = {
    id,
    activity_id: data.activityId || null,
    nombre: (data.nombre || '').trim(),
    telefono: (data.telefono || '').trim(),
    sector: (data.sector || '').trim(),
    fecha_contacto: data.fechaContacto || new Date().toISOString().slice(0, 10),
    estado: data.estado || 'nuevo',
    decision_fe: Boolean(data.decisionFe),
    responsable_user_id: data.responsableUserId || null,
    notas: (data.notas || '').trim()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO evangelism_contacts (id, activity_id, nombre, telefono, sector, fecha_contacto, estado, decision_fe, responsable_user_id, notas)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [row.id, row.activity_id, row.nombre, row.telefono, row.sector, row.fecha_contacto, row.estado, row.decision_fe, row.responsable_user_id, row.notas]
    );
  } else {
    const db = loadLocal();
    db.evangelism_contacts.push({ ...row, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return row;
}

async function updateEvangelismContact(id, data) {
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM evangelism_contacts WHERE id = $1', [id]);
    if (!r.rows.length) return null;
    const c = r.rows[0];
    const row = {
      estado: data.estado !== undefined ? data.estado : c.estado,
      decision_fe: data.decisionFe !== undefined ? Boolean(data.decisionFe) : c.decision_fe,
      responsable_user_id: data.responsableUserId !== undefined ? (data.responsableUserId || null) : c.responsable_user_id,
      notas: data.notas !== undefined ? data.notas.trim() : c.notas,
      telefono: data.telefono !== undefined ? data.telefono.trim() : c.telefono,
      sector: data.sector !== undefined ? data.sector.trim() : c.sector
    };
    await pool.query(
      'UPDATE evangelism_contacts SET estado=$1, decision_fe=$2, responsable_user_id=$3, notas=$4, telefono=$5, sector=$6 WHERE id=$7',
      [row.estado, row.decision_fe, row.responsable_user_id, row.notas, row.telefono, row.sector, id]
    );
    return { id, ...row };
  }
  const db = loadLocal();
  const c = db.evangelism_contacts.find(x => x.id === id);
  if (!c) return null;
  if (data.estado !== undefined) c.estado = data.estado;
  if (data.decisionFe !== undefined) c.decision_fe = Boolean(data.decisionFe);
  if (data.responsableUserId !== undefined) c.responsable_user_id = data.responsableUserId || null;
  if (data.notas !== undefined) c.notas = data.notas.trim();
  if (data.telefono !== undefined) c.telefono = data.telefono.trim();
  if (data.sector !== undefined) c.sector = data.sector.trim();
  saveLocal(db);
  return c;
}

async function deleteEvangelismContact(id) {
  if (hasPostgres) await pool.query('DELETE FROM evangelism_contacts WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.evangelism_contacts = db.evangelism_contacts.filter(x => x.id !== id);
    saveLocal(db);
  }
}

// ==========================================================================
// REPORTES PASTORALES CON IA + PDF
// ==========================================================================
function getPeriodoBounds(tipo) {
  const now = new Date();
  const fin = now.toISOString().slice(0, 10);
  const start = new Date(now);
  if (tipo === 'mensual') start.setDate(start.getDate() - 30);
  else start.setDate(start.getDate() - 7);
  return { periodoInicio: start.toISOString().slice(0, 10), periodoFin: fin };
}

async function collectChurchSnapshot({ tipo, periodoInicio, periodoFin }) {
  let users = [], classes = [], evaluations = [], grades = [], attendance = [];
  let services = [], serviceItems = [], rehearsals = [];
  let financeTx = [], financeProjects = [];
  let ministries = [], minMembers = [];

  if (hasPostgres) {
    const [uR, cR, eR, gR, aR, svR, siR, rhR, ftR, fpR, mR, mmR] = await Promise.all([
      pool.query('SELECT id, nombre, role, nivel, sexo, es_nuevo FROM users'),
      pool.query('SELECT id, titulo, nivel FROM classes'),
      pool.query('SELECT id, titulo, nivel FROM evaluations'),
      pool.query('SELECT student_id, evaluation_id, unidad, nota FROM grades'),
      pool.query('SELECT class_id, student_id, status FROM attendance'),
      pool.query('SELECT id, fecha, tipo_reunion, titulo, asistentes_presenciales, turno_danza, notas_danza, seguridad_turnos FROM worship_services ORDER BY fecha ASC'),
      pool.query('SELECT service_id, nota_danza, modo_danza FROM worship_service_items'),
      pool.query('SELECT user_id, fecha, semana_inicio FROM worship_rehearsals'),
      pool.query('SELECT fecha, tipo, categoria, monto, project_id FROM finance_transactions ORDER BY fecha ASC'),
      pool.query('SELECT id, nombre, meta_monto FROM finance_projects'),
      pool.query('SELECT id, nombre, slug FROM ministries'),
      pool.query('SELECT ministry_id, user_id FROM ministry_members')
    ]);
    users = uR.rows; classes = cR.rows; evaluations = eR.rows; grades = gR.rows; attendance = aR.rows;
    services = svR.rows; serviceItems = siR.rows; rehearsals = rhR.rows;
    financeTx = ftR.rows; financeProjects = fpR.rows; ministries = mR.rows; minMembers = mmR.rows;
  } else {
    const db = loadLocal();
    users = db.users; classes = db.classes; evaluations = db.evaluations; grades = db.grades; attendance = db.attendance;
    services = db.worship_services.slice().sort((a, b) => normDate(a.fecha).localeCompare(normDate(b.fecha)));
    serviceItems = db.worship_service_items; rehearsals = db.worship_rehearsals;
    financeTx = db.finance_transactions; financeProjects = db.finance_projects;
    ministries = db.ministries; minMembers = db.ministry_members;
  }

  const [cuna, evang] = await Promise.all([listCunaOverview(), listEvangelismOverview()]);

  // Notas de líderes, Consejería (solo conteo agregado, NUNCA datos privados) y Seguridad
  let leaderNotes = [];
  let counselingRows = [];
  let promotionsCount = 0;
  if (hasPostgres) {
    const [lnR, csR, prR] = await Promise.all([
      pool.query('SELECT ministry_slug, author_nombre, nota, fecha FROM leader_notes WHERE incluir_en_reporte = TRUE ORDER BY fecha DESC, created_at DESC LIMIT 80').catch(() => ({ rows: [] })),
      pool.query('SELECT estado, urgente, created_at FROM counseling_requests').catch(() => ({ rows: [] })),
      pool.query("SELECT COUNT(*) FROM discipulado_promotions_log WHERE status = 'promovido' AND year = 2026").catch(() => ({ rows: [{ count: 0 }] }))
    ]);
    leaderNotes = lnR.rows.filter(n => normDate(n.fecha) >= periodoInicio && normDate(n.fecha) <= periodoFin);
    counselingRows = csR.rows;
    promotionsCount = parseInt(prR.rows[0]?.count || '0', 10);
  } else {
    const db = loadLocal();
    leaderNotes = (db.leader_notes || []).filter(n => n.incluir_en_reporte !== false && normDate(n.fecha || n.created_at) >= periodoInicio && normDate(n.fecha || n.created_at) <= periodoFin);
    counselingRows = db.counseling_requests || [];
    promotionsCount = (db.discipulado_promotions_log || []).filter(p => p.status === 'promovido').length;
  }
  const consejeriaResumen = {
    total: counselingRows.length,
    enPeriodo: counselingRows.filter(c => normDate(c.created_at) >= periodoInicio && normDate(c.created_at) <= periodoFin).length,
    pendientes: counselingRows.filter(c => c.estado === 'pendiente').length,
    urgentes: counselingRows.filter(c => c.urgente && c.estado !== 'completada' && c.estado !== 'cancelada').length,
    agendadas: counselingRows.filter(c => c.estado === 'agendada').length
  };
  const segServices = services.filter(s => normDate(s.fecha) >= periodoInicio && normDate(s.fecha) <= periodoFin);
  const segConTurnos = segServices.filter(s => s.seguridad_turnos && String(s.seguridad_turnos).trim()).length;

  // 1. Discipulado: detectar alumnos con baja asistencia (<70%) o notas <4.0 / faltantes
  const students = users.filter(u => u.role === 'student');
  const studentAlerts = [];
  let sumAttPct = 0, countedAtt = 0;
  let sumNotas = 0, countedNotas = 0;

  for (const st of students) {
    const stClasses = classes.filter(c => c.nivel === st.nivel);
    const stAtt = attendance.filter(a => a.student_id === st.id);
    if (stClasses.length > 0) {
      const presentes = stAtt.filter(a => a.status === 'presente').length;
      const pct = Math.round((presentes / stClasses.length) * 100);
      sumAttPct += pct; countedAtt++;
      if (pct < 70) {
        studentAlerts.push(`${st.nombre} (${st.nivel}) tiene baja asistencia en Discipulado (${pct}%, ${presentes}/${stClasses.length} clases).`);
      }
    }
    const stEvals = evaluations.filter(e => e.nivel === st.nivel);
    const stGrades = grades.filter(g => g.student_id === st.id);
    if (stEvals.length > 0) {
      let avgSum = 0;
      let missing = 0;
      for (const ev of stEvals) {
        const g = stGrades.find(x => x.evaluation_id === ev.id || x.unidad === ev.titulo);
        if (g && !isNaN(parseFloat(g.nota))) avgSum += parseFloat(g.nota);
        else { avgSum += 1.0; missing++; }
      }
      const avg = avgSum / stEvals.length;
      sumNotas += avg; countedNotas++;
      if (missing > 0) {
        studentAlerts.push(`${st.nombre} (${st.nivel}) tiene ${missing} evaluación(es) sin nota registrada.`);
      } else if (avg < 4.5) {
        studentAlerts.push(`${st.nombre} (${st.nivel}) presenta promedio bajo (${avg.toFixed(1)}).`);
      }
    }
  }

  // 2. Adoración: ensayos de los últimos 7 días
  const periodReh = rehearsals.filter(r => normDate(r.fecha) >= periodoInicio && normDate(r.fecha) <= periodoFin);
  const adorMinIds = ministries.filter(m => ['adoracion', 'coros-ifdp'].includes(m.slug)).map(m => m.id);
  const adorTeamIds = new Set(minMembers.filter(mm => adorMinIds.includes(mm.ministry_id)).map(mm => mm.user_id));
  users.filter(u => u.role === 'adoracion').forEach(u => adorTeamIds.add(u.id));
  const rehDoneIds = new Set(periodReh.map(r => r.user_id));
  const adorSinEnsayo = users.filter(u => adorTeamIds.has(u.id) && !rehDoneIds.has(u.id)).map(u => u.nombre);

  // 3. Reuniones y asistencia general
  const meetingSeries = services
    .filter(s => s.asistentes_presenciales !== null && s.asistentes_presenciales !== undefined)
    .slice(-10)
    .map(s => ({
      fecha: normDate(s.fecha),
      tipo: s.tipo_reunion || 'domingo',
      asistentes: Number(s.asistentes_presenciales || 0)
    }));
  const avgAsistenciaReunion = meetingSeries.length
    ? Math.round(meetingSeries.reduce((s, x) => s + x.asistentes, 0) / meetingSeries.length)
    : 0;

  // 4. Danza Ruahj: reuniones futuras sin indicaciones
  const today = new Date().toISOString().slice(0, 10);
  const upcomingNoDanza = services.filter(s => normDate(s.fecha) >= today).filter(s => {
    const items = serviceItems.filter(i => i.service_id === s.id);
    const hasNotes = (s.notas_danza && s.notas_danza.trim()) || items.some(i => i.nota_danza && i.nota_danza.trim());
    return !hasNotes;
  }).length;

  // 5. Finanzas (periodo + global proyectos)
  const pTx = financeTx.filter(t => normDate(t.fecha) >= periodoInicio && normDate(t.fecha) <= periodoFin);
  const ingresosPeriodo = pTx.filter(t => t.tipo === 'ingreso').reduce((s, t) => s + Number(t.monto || 0), 0);
  const egresosPeriodo = pTx.filter(t => t.tipo === 'egreso').reduce((s, t) => s + Number(t.monto || 0), 0);
  const sumCat = cat => pTx.filter(t => t.tipo === 'ingreso' && t.categoria === cat).reduce((s, t) => s + Number(t.monto || 0), 0);
  const diezmosPeriodo = sumCat('diezmo');
  const ofrendasPeriodo = sumCat('ofrenda');
  const cafeteriaPeriodo = sumCat('cafeteria');
  const especialesPeriodo = sumCat('ofrenda_especial');

  const proyectos = financeProjects.map(p => {
    const rec = financeTx.filter(t => t.tipo === 'ingreso' && t.project_id === p.id).reduce((s, t) => s + Number(t.monto || 0), 0);
    const meta = Number(p.meta_monto || 0);
    return { nombre: p.nombre, recaudado: rec, meta, pct: meta > 0 ? Math.min(100, Math.round((rec / meta) * 100)) : 0 };
  });

  // Alertas críticas determinísticas reales
  const alertasBase = [];
  studentAlerts.slice(0, 8).forEach(m => alertasBase.push({ nivel: 'alta', area: 'Discipulado', mensaje: m }));
  if (adorSinEnsayo.length > 0) {
    alertasBase.push({
      nivel: 'media',
      area: 'Adoración',
      mensaje: `${adorSinEnsayo.length} integrante(s) sin ensayo registrado en el periodo: ${adorSinEnsayo.slice(0, 5).join(', ')}.`
    });
  }
  if (upcomingNoDanza > 0) {
    alertasBase.push({
      nivel: 'media',
      area: 'Danza Ruahj',
      mensaje: `${upcomingNoDanza} reunión(es) próxima(s) aún no tienen indicaciones de danza cargadas en el dashboard.`
    });
  }
  if (egresosPeriodo > ingresosPeriodo && ingresosPeriodo > 0) {
    alertasBase.push({
      nivel: 'alta',
      area: 'Finanzas',
      mensaje: `Los egresos del periodo ($${egresosPeriodo.toLocaleString('es-CL')}) superan a los ingresos ($${ingresosPeriodo.toLocaleString('es-CL')}).`
    });
  }
  if (evang.summary.sinSeguimiento > 0) {
    alertasBase.push({
      nivel: 'media',
      area: 'Evangelismo',
      mensaje: `Hay ${evang.summary.sinSeguimiento} contacto(s) nuevo(s) pendientes de primer seguimiento.`
    });
  }

  const resumenMinisterios = [
    { area: 'Escuela de Discipulado', detalle: `${students.length} alumnos activos (N1–N4). Asistencia media ${countedAtt ? Math.round(sumAttPct / countedAtt) : 0}%, nota media ${countedNotas ? (sumNotas / countedNotas).toFixed(1) : 'N/A'}.` },
    { area: 'Adoración', detalle: `${adorTeamIds.size} integrantes. ${periodReh.length} ensayo(s) registrado(s) y ${adorSinEnsayo.length} pendiente(s).` },
    { area: 'Danza Ruahj y Corros IFDP', detalle: upcomingNoDanza > 0 ? `${upcomingNoDanza} reunión(es) próxima(s) por completar indicaciones.` : 'Indicaciones y colores semanales al día.' },
    { area: 'Cuna Profética', detalle: `${cuna.summary.totalNinos} niño(s) activo(s), promedio ${cuna.summary.promedioAsistencia} por sesión.` },
    { area: 'Evangelismo', detalle: `${evang.summary.totalContactos} contacto(s), ${evang.summary.decisionesFe} decisión(es) de fe, ${evang.summary.sinSeguimiento} sin seguimiento.` },
    { area: 'Seguridad', detalle: `${segConTurnos}/${segServices.length} reunión(es) del periodo con turnos de guardia asignados.` },
    { area: 'Finanzas', detalle: `Ingresos $${ingresosPeriodo.toLocaleString('es-CL')} · Egresos $${egresosPeriodo.toLocaleString('es-CL')} · Saldo $${(ingresosPeriodo - egresosPeriodo).toLocaleString('es-CL')}.` },
    { area: 'Consejería Pastoral', detalle: `${consejeriaResumen.enPeriodo} solicitud(es) en el periodo · ${consejeriaResumen.pendientes} pendiente(s) (${consejeriaResumen.urgentes} urgente(s)). Detalles confidenciales resguardados.` }
  ];

  const cambiosImportantes = [];
  if (users.filter(u => u.es_nuevo).length > 0) {
    cambiosImportantes.push(`${users.filter(u => u.es_nuevo).length} hermano(s) registrado(s) como nuevos en Hermandad.`);
  }
  if (promotionsCount > 0) {
    cambiosImportantes.push(`Promoción Discipulado 2026: ${promotionsCount} hermano(s) promovidos al siguiente nivel (incluyendo Nivel 4: Érgates).`);
  }
  if (consejeriaResumen.urgentes > 0) {
    cambiosImportantes.push(`Atención: ${consejeriaResumen.urgentes} solicitud(es) de consejería marcadas como urgentes (revisar en panel pastoral).`);
  }
  if (evang.summary.decisionesFe > 0) {
    cambiosImportantes.push(`Se registran ${evang.summary.decisionesFe} decisión(es) de fe en Evangelismo.`);
  }
  if (cambiosImportantes.length === 0) {
    cambiosImportantes.push('Operación regular sin cambios estructurales registrados en el periodo.');
  }

  return {
    tipo,
    periodoInicio,
    periodoFin,
    hermandadTotal: users.length,
    hermanosNuevos: users.filter(u => u.es_nuevo).length,
    discipulado: {
      totalAlumnos: students.length,
      promedioAsistenciaPct: countedAtt ? Math.round(sumAttPct / countedAtt) : 0,
      promedioNota: countedNotas ? Number((sumNotas / countedNotas).toFixed(1)) : 0,
      alertasCount: studentAlerts.length
    },
    adoracion: {
      totalEquipo: adorTeamIds.size,
      ensayosRegistrados: periodReh.length,
      sinEnsayoCount: adorSinEnsayo.length,
      sinEnsayoNombres: adorSinEnsayo.slice(0, 10)
    },
    danza: {
      proximasSinIndicaciones: upcomingNoDanza
    },
    seguridad: {
      reunionesPeriodo: segServices.length,
      conTurnos: segConTurnos
    },
    consejeria: consejeriaResumen,
    reuniones: {
      promedioAsistencia: avgAsistenciaReunion,
      series: meetingSeries
    },
    finanzas: {
      ingresos: ingresosPeriodo,
      egresos: egresosPeriodo,
      saldo: ingresosPeriodo - egresosPeriodo,
      diezmos: diezmosPeriodo,
      ofrendas: ofrendasPeriodo,
      cafeteria: cafeteriaPeriodo,
      especiales: especialesPeriodo,
      proyectos
    },
    cuna: cuna.summary,
    evangelismo: evang.summary,
    resumenMinisterios,
    cambiosImportantes,
    notasLideres: leaderNotes.map(n => ({
      ministerio: n.ministry_slug,
      autor: n.author_nombre || 'Líder',
      nota: n.nota,
      fecha: normDate(n.fecha)
    })),
    alertasBase
  };
}

function buildDeterministicAnalysis(snap) {
  const label = snap.tipo === 'mensual' ? 'mensual' : 'semanal';
  const fmt = n => '$' + Number(n || 0).toLocaleString('es-CL');
  const resumenEjecutivo =
    `Reporte ${label} de Iglesia Familias de Paz (${snap.periodoInicio} al ${snap.periodoFin}). ` +
    `La congregación registra ${snap.hermandadTotal} miembros en Hermandad (${snap.discipulado.totalAlumnos} alumnos en Escuela de Discipulado, ` +
    `asistencia promedio ${snap.discipulado.promedioAsistenciaPct}% y nota promedio ${snap.discipulado.promedioNota || 'N/A'}). ` +
    `La asistencia presencial media por reunión es de ${snap.reuniones.promedioAsistencia} personas. ` +
    `En Finanzas, el periodo cierra con ingresos por ${fmt(snap.finanzas.ingresos)}, egresos por ${fmt(snap.finanzas.egresos)} y un saldo neto de ${fmt(snap.finanzas.saldo)}. ` +
    `Cuna Profética cuenta con ${snap.cuna.totalNinos} niños activos (promedio ${snap.cuna.promedioAsistencia} por sesión) y Evangelismo registra ${snap.evangelismo.totalContactos} contactos (${snap.evangelismo.decisionesFe} decisiones de fe).`;

  const alertasCriticas = snap.alertasBase.length ? snap.alertasBase : [
    { nivel: 'baja', area: 'General', mensaje: 'Sin alertas críticas detectadas en los datos actuales. Mantener seguimiento habitual.' }
  ];

  const sugerencias = [
    snap.discipulado.alertasCount > 0
      ? 'Contactar pastoralmente esta semana a los alumnos con asistencia baja o evaluaciones pendientes en Escuela de Discipulado.'
      : 'Reforzar el buen ritmo de asistencia en Escuela de Discipulado con un reconocimiento mensual.',
    snap.adoracion.sinEnsayoCount > 0
      ? 'Recordar al equipo de Adoración registrar al menos 1 ensayo semanal antes del domingo.'
      : 'Destacar el compromiso del equipo de Adoración en el tablero de ensayos.',
    snap.danza.proximasSinIndicaciones > 0
      ? 'Coordinar con líderes de Danza Ruahj para cargar indicaciones y links de coreografía los lunes por la mañana.'
      : 'Mantener al día la programación de Danza Ruahj con una semana de anticipación.',
    snap.evangelismo.sinSeguimiento > 0
      ? `Asignar responsables para contactar a los ${snap.evangelismo.sinSeguimiento} nuevos contactos de Evangelismo en las próximas 48 horas.`
      : 'Continuar conectando los contactos de Evangelismo con el próximo ciclo de Escuela de Discipulado.'
  ];

  const proyecciones = [
    `Asistencia proyectada próximo mes: ~${Math.max(snap.reuniones.promedioAsistencia, Math.round(snap.reuniones.promedioAsistencia * 1.05))} personas por reunión (tendencia estimada +5% si se mantiene el seguimiento).`,
    `Proyección financiera (${snap.tipo === 'mensual' ? 'próximo mes' : 'próximas 4 semanas'}): ingresos estimados ${fmt(snap.tipo === 'mensual' ? snap.finanzas.ingresos : snap.finanzas.ingresos * 4)}.`,
    snap.finanzas.proyectos.length
      ? `Proyecto principal "${snap.finanzas.proyectos[0].nombre}": ${snap.finanzas.proyectos[0].pct}% de avance (${fmt(snap.finanzas.proyectos[0].recaudado)} / ${fmt(snap.finanzas.proyectos[0].meta)}).`
      : 'Crear metas financieras por proyecto para proyectar fechas de cumplimiento.'
  ];

  return { resumenEjecutivo, alertasCriticas, sugerencias, proyecciones };
}

async function callAIAnalysis(snap) {
  const creds = await resolveAICredentials();
  if (!creds.apiKey) return { used: false, provider: 'analitica-local', ...buildDeterministicAnalysis(snap) };

  const prompt = `Eres un asesor pastoral y analista estratégico para Iglesia Familias de Paz (San Felipe, Chile).
Analiza este snapshot de datos reales en formato JSON y devuelve EXCLUSIVAMENTE un objeto JSON válido (sin markdown, sin comillas triples) con las claves exactas:
{
  "resumenEjecutivo": "string (4-6 oraciones claras en español pastoral profesional)",
  "alertasCriticas": [{"nivel": "alta|media|baja", "area": "string", "mensaje": "string"}],
  "sugerencias": ["string", "string", "string", "string"],
  "proyecciones": ["string", "string", "string"]
}
Incluye nombres reales de hermanos/alumnos que estén en alertasBase si existen, un breve resumen de cada ministerio (resumenMinisterios), cambios importantes (cambiosImportantes) y considera explícitamente las notas que dejaron los líderes (notasLideres). NUNCA reveles detalles privados de consejería (solo cifras agregadas). Datos:
${JSON.stringify(snap)}`;

  try {
    let rawText = '';
    if (creds.provider === 'openai') {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${creds.apiKey}` },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.4
        }),
        signal: AbortSignal.timeout(25000)
      });
      if (!r.ok) throw new Error(`OpenAI HTTP ${r.status}`);
      const d = await r.json();
      rawText = d.choices?.[0]?.message?.content || '';
    } else {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(creds.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.4 }
        }),
        signal: AbortSignal.timeout(25000)
      });
      if (!r.ok) throw new Error(`Gemini HTTP ${r.status}`);
      const d = await r.json();
      rawText = d.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }
    const clean = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(clean);
    if (!parsed.resumenEjecutivo) throw new Error('JSON IA incompleto');
    return {
      used: true,
      provider: creds.provider,
      resumenEjecutivo: String(parsed.resumenEjecutivo),
      alertasCriticas: Array.isArray(parsed.alertasCriticas) && parsed.alertasCriticas.length ? parsed.alertasCriticas : buildDeterministicAnalysis(snap).alertasCriticas,
      sugerencias: Array.isArray(parsed.sugerencias) ? parsed.sugerencias : [],
      proyecciones: Array.isArray(parsed.proyecciones) ? parsed.proyecciones : []
    };
  } catch (err) {
    console.warn('⚠️ Fallback analítico (IA no respondió):', err.message);
    return { used: false, provider: `${creds.provider}-fallback`, ...buildDeterministicAnalysis(snap) };
  }
}

function mapReportRow(r) {
  const safeParse = (s, fb) => { try { return typeof s === 'string' ? JSON.parse(s) : (s || fb); } catch { return fb; } };
  return {
    id: r.id,
    tipo: r.tipo,
    periodoInicio: normDate(r.periodo_inicio),
    periodoFin: normDate(r.periodo_fin),
    titulo: r.titulo,
    aiProvider: r.ai_provider || 'analitica-local',
    aiUsed: Boolean(r.ai_used),
    resumenEjecutivo: r.resumen_ejecutivo || '',
    alertasCriticas: safeParse(r.alertas_criticas, []),
    sugerencias: safeParse(r.sugerencias, []),
    proyecciones: safeParse(r.proyecciones, []),
    snapshot: safeParse(r.snapshot_json, {}),
    createdAt: r.created_at
  };
}

async function generatePastoralReport({ tipo = 'semanal', periodoInicio, periodoFin, createdBy = null }) {
  const bounds = getPeriodoBounds(tipo);
  const pIni = periodoInicio || bounds.periodoInicio;
  const pFin = periodoFin || bounds.periodoFin;
  const snapshot = await collectChurchSnapshot({ tipo, periodoInicio: pIni, periodoFin: pFin });
  const analysis = await callAIAnalysis(snapshot);

  const id = 'rep_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const titulo = tipo === 'mensual'
    ? `Reporte Pastoral Mensual (${pIni} al ${pFin})`
    : `Reporte Pastoral Semanal (${pIni} al ${pFin})`;

  const row = {
    id,
    tipo: tipo === 'mensual' ? 'mensual' : 'semanal',
    periodo_inicio: pIni,
    periodo_fin: pFin,
    titulo,
    ai_provider: analysis.provider,
    ai_used: Boolean(analysis.used),
    resumen_ejecutivo: analysis.resumenEjecutivo,
    alertas_criticas: JSON.stringify(analysis.alertasCriticas || []),
    sugerencias: JSON.stringify(analysis.sugerencias || []),
    proyecciones: JSON.stringify(analysis.proyecciones || []),
    snapshot_json: JSON.stringify(snapshot),
    created_by: createdBy,
    created_at: new Date().toISOString()
  };

  if (hasPostgres) {
    await pool.query(
      `INSERT INTO pastoral_reports (id, tipo, periodo_inicio, periodo_fin, titulo, ai_provider, ai_used, resumen_ejecutivo, alertas_criticas, sugerencias, proyecciones, snapshot_json, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [row.id, row.tipo, row.periodo_inicio, row.periodo_fin, row.titulo, row.ai_provider, row.ai_used, row.resumen_ejecutivo, row.alertas_criticas, row.sugerencias, row.proyecciones, row.snapshot_json, row.created_by]
    );
  } else {
    const db = loadLocal();
    db.pastoral_reports.push(row);
    saveLocal(db);
  }
    return mapReportRow(row);
  }

async function generateDemoPastoralReport(createdBy = null) {
  const id = 'rep_demo_2026';
  const snapshot = {
    tipo: 'mensual',
    periodoInicio: '2026-11-24',
    periodoFin: '2026-12-24',
    hermandadTotal: 84,
    hermanosNuevos: 9,
    discipulado: { totalAlumnos: 32, promedioAsistenciaPct: 86, promedioNota: 6.1, alertasCount: 3 },
    adoracion: { totalEquipo: 14, ensayosRegistrados: 11, sinEnsayoCount: 3, sinEnsayoNombres: ['Luis Morales', 'Sofía Herrera', 'Tomás Vega'] },
    danza: { proximasSinIndicaciones: 1 },
    reuniones: {
      promedioAsistencia: 138,
      series: [
        { fecha: '2026-12-06', tipo: 'domingo', asistentes: 132 },
        { fecha: '2026-12-09', tipo: 'miercoles', asistentes: 96 },
        { fecha: '2026-12-13', tipo: 'domingo', asistentes: 145 },
        { fecha: '2026-12-16', tipo: 'miercoles', asistentes: 108 },
        { fecha: '2026-12-20', tipo: 'domingo', asistentes: 162 },
        { fecha: '2026-12-23', tipo: 'miercoles', asistentes: 119 }
      ]
    },
    finanzas: {
      ingresos: 4850000,
      egresos: 2140000,
      saldo: 2710000,
      diezmos: 3120000,
      ofrendas: 980000,
      cafeteria: 340000,
      especiales: 410000,
      proyectos: [{ nombre: 'Aislación Térmica', recaudado: 2650000, meta: 5000000, pct: 53 }]
    },
    cuna: { totalNinos: 19, totalSesiones: 8, promedioAsistencia: 15, conAlergias: 2 },
    evangelismo: { totalSalidas: 4, totalContactos: 28, decisionesFe: 11, sinSeguimiento: 5, enDiscipulado: 6, tasaIntegracion: 54 }
  };
  const row = {
    id,
    tipo: 'mensual',
    periodo_inicio: '2026-11-24',
    periodo_fin: '2026-12-24',
    titulo: 'DEMO · Reporte Pastoral Mensual (Datos de Prueba)',
    ai_provider: 'demo-ia',
    ai_used: true,
    resumen_ejecutivo:
      'Este reporte de demostración refleja un crecimiento sostenido en Iglesia Familias de Paz durante el último mes (+14% en asistencia dominical, alcanzando un máximo de 162 asistentes presenciales). ' +
      'Se incorporaron 9 hermanos nuevos a la Hermandad, y la Escuela de Discipulado mantiene un sólido promedio de 6.1 con 86% de asistencia. ' +
      'En Finanzas, los ingresos ($4.850.000) cubren holgadamente los egresos ($2.140.000), dejando un superávit de $2.710.000 y llevando el proyecto Aislación Térmica al 53% de su meta. ' +
      'Evangelismo registró 11 decisiones de fe en 4 salidas, mientras Cuna Profética atendió un promedio de 15 niños por sesión.',
    alertas_criticas: JSON.stringify([
      { nivel: 'alta', area: 'Discipulado', mensaje: 'Ejemplo Alerta: Carlos Muñoz (Nivel 1: Corderitos) acumula 3 inasistencias consecutivas (50% de asistencia).' },
      { nivel: 'alta', area: 'Discipulado', mensaje: 'Ejemplo Alerta: Daniela Soto (Nivel 2: Teknión) tiene 1 evaluación pendiente sin nota registrada.' },
      { nivel: 'media', area: 'Adoración', mensaje: '3 integrantes aún no registran ensayo esta semana: Luis Morales, Sofía Herrera, Tomás Vega.' },
      { nivel: 'media', area: 'Danza Ruahj', mensaje: '1 reunión próxima del miércoles aún no tiene definido Color Semanal ni indicaciones de coreografía.' },
      { nivel: 'media', area: 'Evangelismo', mensaje: 'Hay 5 contactos nuevos con decisión de fe pendientes de primer seguimiento telefónico.' }
    ]),
    sugerencias: JSON.stringify([
      'Realizar visita o llamada pastoral esta semana a Carlos Muñoz y acompañar a Daniela Soto antes de la próxima clase.',
      'Activar la campaña de seguimiento 48 hrs para los 5 nuevos contactos de Evangelismo e invitarlos a Nivel 1.',
      'Destacar en el ensayo del jueves el avance de Adoración y motivar a los 3 integrantes pendientes.',
      'Mantener el impulso de ofrendas especiales: al ritmo actual, Aislación Térmica alcanzaría el 100% en ~8 semanas.'
    ]),
    proyecciones: JSON.stringify([
      'Asistencia proyectada enero 2027: ~175 personas los domingos y ~130 los miércoles (+8% tendencia).',
      'Proyección financiera próximo mes: ingresos estimados $5.090.000 con saldo proyectado de ~$2.900.000.',
      'Proyecto "Aislación Térmica": 53% alcanzado ($2.650.000 / $5.000.000), cierre estimado en marzo 2027.'
    ]),
    snapshot_json: JSON.stringify(snapshot),
    created_by: createdBy,
    created_at: new Date().toISOString()
  };

  if (hasPostgres) {
    await pool.query(
      `INSERT INTO pastoral_reports (id, tipo, periodo_inicio, periodo_fin, titulo, ai_provider, ai_used, resumen_ejecutivo, alertas_criticas, sugerencias, proyecciones, snapshot_json, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (id) DO UPDATE SET titulo=EXCLUDED.titulo, snapshot_json=EXCLUDED.snapshot_json, resumen_ejecutivo=EXCLUDED.resumen_ejecutivo, alertas_criticas=EXCLUDED.alertas_criticas, sugerencias=EXCLUDED.sugerencias, proyecciones=EXCLUDED.proyecciones, created_at=CURRENT_TIMESTAMP`,
      [row.id, row.tipo, row.periodo_inicio, row.periodo_fin, row.titulo, row.ai_provider, row.ai_used, row.resumen_ejecutivo, row.alertas_criticas, row.sugerencias, row.proyecciones, row.snapshot_json, row.created_by]
    );
  } else {
    const db = loadLocal();
    db.pastoral_reports = (db.pastoral_reports || []).filter(x => x.id !== id);
    db.pastoral_reports.unshift(row);
    saveLocal(db);
  }
  return mapReportRow(row);
}

async function listPastoralReports() {
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM pastoral_reports ORDER BY created_at DESC LIMIT 40');
    return r.rows.map(mapReportRow);
  }
  const db = loadLocal();
  return db.pastoral_reports.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map(mapReportRow);
}

async function getPastoralReportById(id) {
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM pastoral_reports WHERE id = $1', [id]);
    return r.rows.length ? mapReportRow(r.rows[0]) : null;
  }
  const db = loadLocal();
  const found = db.pastoral_reports.find(x => x.id === id);
  return found ? mapReportRow(found) : null;
}

async function deletePastoralReport(id) {
  if (hasPostgres) await pool.query('DELETE FROM pastoral_reports WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.pastoral_reports = db.pastoral_reports.filter(x => x.id !== id);
    saveLocal(db);
  }
}

// ==========================================================================
// GENERACIÓN DE PDF EJECUTIVO CON GRÁFICOS VECTORIALES (PDFKit)
// ==========================================================================
function buildReportPdfBuffer(report) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width;
    const M = 42;
    const CW = W - M * 2;
    const snap = report.snapshot || {};
    const fmt = n => '$' + Number(n || 0).toLocaleString('es-CL');

    // HEADER EJECUTIVO
    doc.rect(0, 0, W, 108).fill('#0F172A');
    doc.rect(0, 104, W, 4).fill('#F59E0B');
    if (fs.existsSync(LOGO_ICON_PATH)) {
      try {
        doc.roundedRect(M, 20, 62, 62, 10).fill('#FFFFFF');
        doc.image(LOGO_ICON_PATH, M + 5, 25, { fit: [52, 52], align: 'center', valign: 'center' });
      } catch (_) {}
    }
    doc.fillColor('#FCD34D').fontSize(9).font('Helvetica-Bold').text('IGLESIA FAMILIAS DE PAZ · SAN FELIPE, CHILE', M + 76, 24);
    doc.fillColor('#FFFFFF').fontSize(17).font('Helvetica-Bold').text(report.titulo || 'Reporte Pastoral', M + 76, 39, { width: CW - 80 });
    doc.fillColor('#CBD5E1').fontSize(9).font('Helvetica')
      .text(`Motor de análisis: ${report.aiUsed ? `IA (${report.aiProvider.toUpperCase()})` : 'Analítica Inteligente Local'} · Generado: ${new Date(report.createdAt || Date.now()).toLocaleDateString('es-CL')}`, M + 76, 68);

    let y = 124;

    // KPI GRID (6 TARJETAS)
    const kpis = [
      { label: 'HERMANDAD', val: String(snap.hermandadTotal || 0), sub: `${snap.hermanosNuevos || 0} nuevos`, color: '#0284C7' },
      { label: 'ASIST. REUNIÓN', val: String(snap.reuniones?.promedioAsistencia || 0), sub: 'promedio presencial', color: '#EA580C' },
      { label: 'DISCIPULADO', val: `${snap.discipulado?.promedioAsistenciaPct || 0}%`, sub: `Nota media ${snap.discipulado?.promedioNota || 'N/A'}`, color: '#7C3AED' },
      { label: 'INGRESOS PERIODO', val: fmt(snap.finanzas?.ingresos), sub: `Saldo ${fmt(snap.finanzas?.saldo)}`, color: '#16A34A' },
      { label: 'CUNA PROFÉTICA', val: String(snap.cuna?.totalNinos || 0), sub: `Prom. ${snap.cuna?.promedioAsistencia || 0}/sesión`, color: '#D97706' },
      { label: 'EVANGELISMO', val: String(snap.evangelismo?.totalContactos || 0), sub: `${snap.evangelismo?.decisionesFe || 0} decisiones fe`, color: '#0D9488' }
    ];
    const gap = 10;
    const kw = (CW - gap * 2) / 3;
    const kh = 54;
    kpis.forEach((k, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const kx = M + col * (kw + gap);
      const ky = y + row * (kh + gap);
      doc.roundedRect(kx, ky, kw, kh, 8).fillAndStroke('#F8FAFC', '#E2E8F0');
      doc.rect(kx, ky, 4, kh).fill(k.color);
      doc.fillColor('#64748B').fontSize(7.5).font('Helvetica-Bold').text(k.label, kx + 12, ky + 9);
      doc.fillColor('#0F172A').fontSize(13.5).font('Helvetica-Bold').text(k.val, kx + 12, ky + 21);
      doc.fillColor('#475569').fontSize(7.5).font('Helvetica').text(k.sub, kx + 12, ky + 38);
    });
    y += kh * 2 + gap * 2 + 10;

    // RESUMEN EJECUTIVO
    doc.fillColor('#0F172A').fontSize(11.5).font('Helvetica-Bold').text('Resumen Ejecutivo Pastoral', M, y);
    y += 16;
    doc.fontSize(9.5).font('Helvetica');
    const sumH = Math.max(46, doc.heightOfString(report.resumenEjecutivo || '', { width: CW - 24 }) + 18);
    doc.roundedRect(M, y, CW, sumH, 8).fill('#EFF6FF');
    doc.fillColor('#1E293B').text(report.resumenEjecutivo || 'Sin resumen.', M + 12, y + 9, { width: CW - 24, lineGap: 2 });
    y += sumH + 16;

    // GRÁFICOS VECTORIALES LADO A LADO: ASISTENCIA Y FINANZAS
    const chartW = (CW - 14) / 2;
    const chartH = 128;
    // Asistencia por reunión
    doc.roundedRect(M, y, chartW, chartH, 8).fillAndStroke('#FFFFFF', '#E2E8F0');
    doc.fillColor('#0F172A').fontSize(9.5).font('Helvetica-Bold').text('Asistencia por Reunión', M + 12, y + 10);
    const series = (snap.reuniones?.series || []).slice(-6);
    if (series.length) {
      const maxA = Math.max(...series.map(s => s.asistentes), 10);
      const bw = Math.min(28, (chartW - 36) / series.length - 6);
      const baseY = y + chartH - 26;
      const plotH = 72;
      series.forEach((pt, idx) => {
        const bh = Math.max(4, Math.round((pt.asistentes / maxA) * plotH));
        const bx = M + 18 + idx * (bw + 8);
        doc.roundedRect(bx, baseY - bh, bw, bh, 3).fill(pt.tipo === 'miercoles' ? '#0284C7' : '#EA580C');
        doc.fillColor('#0F172A').fontSize(6.5).font('Helvetica-Bold').text(String(pt.asistentes), bx - 2, baseY - bh - 9, { width: bw + 4, align: 'center' });
        doc.fillColor('#64748B').fontSize(6).font('Helvetica').text(pt.fecha.slice(5), bx - 4, baseY + 4, { width: bw + 8, align: 'center' });
      });
    } else {
      doc.fillColor('#94A3B8').fontSize(8.5).font('Helvetica').text('Sin registros de asistencia aún.', M + 12, y + 58, { width: chartW - 24, align: 'center' });
    }

    // Finanzas del Periodo
    const fx = M + chartW + 14;
    doc.roundedRect(fx, y, chartW, chartH, 8).fillAndStroke('#FFFFFF', '#E2E8F0');
    doc.fillColor('#0F172A').fontSize(9.5).font('Helvetica-Bold').text('Desglose Financiero del Periodo', fx + 12, y + 10);
    const finBars = [
      { l: 'Diezmos', v: Number(snap.finanzas?.diezmos || 0), c: '#7C3AED' },
      { l: 'Ofrendas', v: Number(snap.finanzas?.ofrendas || 0), c: '#0284C7' },
      { l: 'Cafetería', v: Number(snap.finanzas?.cafeteria || 0), c: '#D97706' },
      { l: 'Especiales', v: Number(snap.finanzas?.especiales || 0), c: '#16A34A' },
      { l: 'Egresos', v: Number(snap.finanzas?.egresos || 0), c: '#DC2626' }
    ];
    const maxF = Math.max(...finBars.map(b => b.v), 1);
    finBars.forEach((b, idx) => {
      const by = y + 32 + idx * 17;
      doc.fillColor('#334155').fontSize(7.5).font('Helvetica-Bold').text(b.l, fx + 12, by);
      const trackW = chartW - 125;
      doc.roundedRect(fx + 62, by + 1, trackW, 9, 3).fill('#F1F5F9');
      const fillW = Math.max(b.v > 0 ? 4 : 0, Math.round((b.v / maxF) * trackW));
      if (fillW > 0) doc.roundedRect(fx + 62, by + 1, fillW, 9, 3).fill(b.c);
      doc.fillColor('#0F172A').fontSize(7).font('Helvetica').text(fmt(b.v), fx + 62 + trackW + 4, by + 1, { width: 52, align: 'right' });
    });
    y += chartH + 18;

    // ALERTAS CRÍTICAS
    if (y > 650) { doc.addPage(); y = 46; }
    doc.fillColor('#991B1B').fontSize(11.5).font('Helvetica-Bold').text('Alertas Críticas y Seguimiento', M, y);
    y += 16;
    const alertas = report.alertasCriticas || [];
    for (const a of alertas) {
      const bg = a.nivel === 'alta' ? '#FEE2E2' : (a.nivel === 'media' ? '#FEF3C7' : '#DCFCE7');
      const bar = a.nivel === 'alta' ? '#DC2626' : (a.nivel === 'media' ? '#D97706' : '#16A34A');
      const txt = `[${(a.area || 'General').toUpperCase()}] ${a.mensaje || ''}`;
      doc.fontSize(8.8).font('Helvetica');
      const ah = Math.max(24, doc.heightOfString(txt, { width: CW - 26 }) + 12);
      if (y + ah > 760) { doc.addPage(); y = 46; }
      doc.roundedRect(M, y, CW, ah, 6).fill(bg);
      doc.rect(M, y, 4, ah).fill(bar);
      doc.fillColor('#0F172A').text(txt, M + 12, y + 6, { width: CW - 24 });
      y += ah + 6;
    }
    y += 10;

    // PROYECCIONES Y SUGERENCIAS
    if (y > 640) { doc.addPage(); y = 46; }
    const half = (CW - 14) / 2;
    const startY2 = y;

    doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text('Proyecciones', M, startY2);
    let py = startY2 + 16;
    doc.fontSize(8.8).font('Helvetica').fillColor('#334155');
    (report.proyecciones || []).forEach(p => {
      const h = doc.heightOfString('• ' + p, { width: half }) + 6;
      doc.text('• ' + p, M, py, { width: half });
      py += h;
    });

    doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text('Sugerencias Pastorales', M + half + 14, startY2);
    let sy = startY2 + 16;
    doc.fontSize(8.8).font('Helvetica').fillColor('#334155');
    (report.sugerencias || []).forEach(sg => {
      const h = doc.heightOfString('• ' + sg, { width: half }) + 6;
      doc.text('• ' + sg, M + half + 14, sy, { width: half });
      sy += h;
    });

    y = Math.max(py, sy) + 14;

    // RESUMEN BREVE POR MINISTERIO
    const minList = snap.resumenMinisterios || [];
    if (minList.length) {
      if (y > 620) { doc.addPage(); y = 46; }
      doc.fillColor('#0F172A').fontSize(11.5).font('Helvetica-Bold').text('Resumen Breve por Ministerio', M, y);
      y += 16;
      minList.forEach(item => {
        const line = `${item.area}: ${item.detalle}`;
        doc.fontSize(8.5).font('Helvetica');
        const mh = Math.max(18, doc.heightOfString(line, { width: CW - 20 }) + 8);
        if (y + mh > 760) { doc.addPage(); y = 46; }
        doc.roundedRect(M, y, CW, mh, 5).fill('#F8FAFC');
        doc.fillColor('#0F172A').font('Helvetica-Bold').text(item.area + ': ', M + 10, y + 4, { continued: true, width: CW - 20 });
        doc.fillColor('#334155').font('Helvetica').text(item.detalle, { width: CW - 20 });
        y += mh + 4;
      });
      y += 8;
    }

    // CAMBIOS IMPORTANTES
    const cambios = snap.cambiosImportantes || [];
    if (cambios.length) {
      if (y > 670) { doc.addPage(); y = 46; }
      doc.fillColor('#1D4ED8').fontSize(11).font('Helvetica-Bold').text('Cambios Importantes del Periodo', M, y);
      y += 15;
      doc.fontSize(8.7).font('Helvetica').fillColor('#1E293B');
      cambios.forEach(c => {
        const h = doc.heightOfString('• ' + c, { width: CW - 10 }) + 4;
        if (y + h > 760) { doc.addPage(); y = 46; }
        doc.text('• ' + c, M + 4, y, { width: CW - 10 });
        y += h;
      });
      y += 8;
    }

    // NOTAS DE LÍDERES
    const lNotes = snap.notasLideres || [];
    if (y > 660) { doc.addPage(); y = 46; }
    doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text('Notas de Líderes de Ministerio', M, y);
    y += 15;
    if (lNotes.length) {
      lNotes.forEach(n => {
        const txt = `[${(n.ministerio || 'general').toUpperCase()} · ${n.autor} · ${n.fecha}] ${n.nota}`;
        doc.fontSize(8.5).font('Helvetica');
        const nh = Math.max(20, doc.heightOfString(txt, { width: CW - 20 }) + 8);
        if (y + nh > 760) { doc.addPage(); y = 46; }
        doc.roundedRect(M, y, CW, nh, 5).fill('#FFF7ED');
        doc.fillColor('#7C2D12').text(txt, M + 10, y + 4, { width: CW - 20 });
        y += nh + 4;
      });
    } else {
      doc.fillColor('#64748B').fontSize(8.5).font('Helvetica').text('No se registraron notas de líderes en este periodo.', M + 4, y);
      y += 16;
    }

    // PIE DE PÁGINA EN TODAS LAS PÁGINAS
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const oldBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.fillColor('#94A3B8').fontSize(7.5).font('Helvetica')
        .text(`Iglesia Familias de Paz · Reporte confidencial de uso pastoral · Página ${i + 1} de ${range.count}`, M, doc.page.height - 26, { width: CW, align: 'center', lineBreak: false });
      doc.page.margins.bottom = oldBottom;
    }

    doc.end();
  });
}

module.exports = {
  seedExtraModulesIfEmpty,
  getAIConfigStatus,
  saveAIConfig,
  clearAIConfig,
  listCunaOverview,
  createCunaChild,
  updateCunaChild,
  deleteCunaChild,
  createCunaSession,
  deleteCunaSession,
  saveCunaAttendance,
  listEvangelismOverview,
  createEvangelismActivity,
  deleteEvangelismActivity,
  createEvangelismContact,
  updateEvangelismContact,
  deleteEvangelismContact,
  generatePastoralReport,
  listPastoralReports,
  getPastoralReportById,
  deletePastoralReport,
  buildReportPdfBuffer
};
