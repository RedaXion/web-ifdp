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
    'cafeteria_products', 'cafeteria_sales', 'cafeteria_purchases', 'cafeteria_extras',
    'ministries', 'ministry_members', 'ministry_messages',
    'notifications_config', 'push_subscriptions', 'notification_logs',
    'counseling_requests', 'leader_notes', 'discipulado_promotions_log',
    'user_notifications', 'private_messages', 'closed_chat_threads', 'member_relationships'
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
    permisoEvangelismoLider: Boolean(u.permiso_evangelismo_lider || u.permisoEvangelismoLider),
    permisoSeguridadLider: Boolean(u.permiso_seguridad_lider || u.permisoSeguridadLider),
    permisoCafeteriaLider: Boolean(u.permiso_cafeteria_lider || u.permisoCafeteriaLider),
    contactoEmergenciaNombre: u.contacto_emergencia_nombre || u.contactoEmergenciaNombre || '',
    contactoEmergenciaTelefono: u.contacto_emergencia_telefono || u.contactoEmergenciaTelefono || '',
    bautizado: Boolean(u.bautizado),
    fechaBautismo: u.fecha_bautismo ? String(u.fecha_bautismo).slice(0, 10) : (u.fechaBautismo ? String(u.fechaBautismo).slice(0, 10) : ''),
    vieneOtraIglesia: Boolean(u.viene_otra_iglesia || u.vieneOtraIglesia),
    iglesiaProcedencia: u.iglesia_procedencia || u.iglesiaProcedencia || '',
    estadoActivo: (u.estado_activo !== undefined && u.estado_activo !== null)
      ? Boolean(u.estado_activo)
      : (u.estadoActivo !== undefined && u.estadoActivo !== null ? Boolean(u.estadoActivo) : true)
  };
}

// ==========================================================================
// SEED DE PROYECTO FINANCIERO ("Aislación Térmica") + MINISTERIOS + ADMIN
// ==========================================================================
const DEFAULT_MINISTRIES = [
  { id: 'min_dir', nombre: 'Pastor Christopher', slug: 'direccion', color: '#0F172A', descripcion: 'Autoridad máxima, pastorado y cobertura general de Iglesia Familias de Paz.', parent_id: null, pos_x: 460, pos_y: 20 },
  { id: 'min_discipulado', nombre: 'Escuela de Discipulado', slug: 'discipulado', color: '#0284C7', descripcion: 'Formación bíblica por niveles: Corderitos, Tekníon, Neaniskos y Érgates (2 Tm. 2:15).', parent_id: 'min_dir', pos_x: 40, pos_y: 185 },
  { id: 'min_adoracion', nombre: 'Área de Adoración', slug: 'adoracion', color: '#EA580C', descripcion: 'Alabanza, adoración, secuencias y turnos semanales.', parent_id: 'min_dir', pos_x: 310, pos_y: 185 },
  { id: 'min_danza', nombre: 'Danza Ruahj', slug: 'danza-ruaj', color: '#BE185D', descripcion: 'Expresión profética de danza (hermanas).', parent_id: 'min_adoracion', pos_x: 180, pos_y: 350 },
  { id: 'min_coros', nombre: 'Corros IFDP', slug: 'coros-ifdp', color: '#1D4ED8', descripcion: 'Expresión coral y adoración (hermanos).', parent_id: 'min_adoracion', pos_x: 430, pos_y: 350 },
  { id: 'min_finanzas', nombre: 'Finanzas', slug: 'finanzas', color: '#16A34A', descripcion: 'Administración de diezmos, ofrendas, cafetería y proyectos.', parent_id: 'min_dir', pos_x: 590, pos_y: 185 },
  { id: 'min_multimedia', nombre: 'Multimedia', slug: 'multimedia', color: '#475569', descripcion: 'Audio, video, streaming y redes sociales.', parent_id: 'min_dir', pos_x: 860, pos_y: 185 },
  { id: 'min_protocolo', nombre: 'Protocolo', slug: 'protocolo', color: '#64748B', descripcion: 'Bienvenida y orden en reuniones generales.', parent_id: 'min_dir', pos_x: 700, pos_y: 350 },
  { id: 'min_intercesion', nombre: 'Intercesión', slug: 'intercesion', color: '#7C3AED', descripcion: 'Oración continua y motivos de la congregación.', parent_id: 'min_dir', pos_x: 940, pos_y: 350 },
  { id: 'min_cuna', nombre: 'Cuna Profética', slug: 'cuna-profetica', color: '#D97706', descripcion: 'Ministerio infantil de la iglesia.', parent_id: 'min_dir', pos_x: 180, pos_y: 505 },
  { id: 'min_seguridad', nombre: 'Seguridad', slug: 'seguridad', color: '#334155', descripcion: 'Turnos de guardia, resguardo y bienestar en actividades presenciales.', parent_id: 'min_dir', pos_x: 460, pos_y: 505 },
  { id: 'min_aseo', nombre: 'Aseo', slug: 'aseo', color: '#0891B2', descripcion: 'Cuidado y limpieza de la casa del Señor.', parent_id: 'min_dir', pos_x: 740, pos_y: 505 },
  { id: 'min_mantenimiento', nombre: 'Mantenimiento', slug: 'mantenimiento', color: '#B45309', descripcion: 'Reparaciones, cuidado técnico y mantención del templo.', parent_id: 'min_dir', pos_x: 940, pos_y: 505 },
  { id: 'min_evangelismo', nombre: 'Evangelismo', slug: 'evangelismo', color: '#0D9488', descripcion: 'Alcance, salidas misioneras y seguimiento de nuevos creyentes.', parent_id: 'min_dir', pos_x: 40, pos_y: 350 },
  { id: 'min_cafeteria', nombre: 'Cafetería Dulce Paz', slug: 'cafeteria', color: '#92400E', descripcion: 'Espacio de comunión, hospitalidad y apoyo a la casa.', parent_id: 'min_dir', pos_x: 360, pos_y: 505 },
  { id: 'min_redes_ifdp', nombre: 'REDES IFDP', slug: 'redes-ifdp', color: '#E11D48', descripcion: 'Comunicación digital y redes sociales de la iglesia.', parent_id: 'min_dir', pos_x: 580, pos_y: 505 },
  { id: 'min_jovenes_paz', nombre: 'Jóvenes de Paz', slug: 'jovenes-de-paz', color: '#16A34A', descripcion: 'Ministerio juvenil: sábados a las 6:00 PM.', parent_id: 'min_dir', pos_x: 180, pos_y: 620 }
];

const DEFAULT_AUTOMATIONS = [
  { id: 'auto_rep_sem', nombre: 'Reporte Pastoral Semanal (IA)', titulo: '📊 Reporte Pastoral Semanal listo (PDF)', mensaje: 'Ya está disponible el análisis semanal con gráficos, alertas y sugerencias en /admin → Reportes IA.', url: '/admin', target_scope: 'admin', frecuencia: 'semanal', dia_semana: 'Mon', hora: 7, minuto: 30, activa: true },
  { id: 'auto_rep_mes', nombre: 'Reporte Pastoral Mensual (Primer Lunes)', titulo: '📑 Reporte Pastoral Mensual listo (PDF)', mensaje: 'Ya puedes revisar y descargar el recuento ejecutivo del mes pasado en /admin → Reportes IA.', url: '/admin', target_scope: 'admin', frecuencia: 'primer_lunes_mes', dia_semana: 'Mon', hora: 8, minuto: 0, activa: true },
  { id: 'auto_danza_dom', nombre: 'Danza Ruahj — Domingo en la noche', titulo: '💃 Danza Ruahj: Carga las indicaciones de la semana', mensaje: 'Recuerda ingresar al dashboard de Danza Ruahj para definir Color Semanal, Libre/Coreografía y videos de esta semana.', url: '/danza', target_scope: 'danza_lider', frecuencia: 'semanal', dia_semana: 'Sun', hora: 21, minuto: 0, activa: true },
  { id: 'auto_danza_lun', nombre: 'Danza Ruahj — Lunes en la mañana', titulo: '🌅 Recordatorio Danza Ruahj', mensaje: 'Buenos días. Verifica que las indicaciones de danza para miércoles y domingo ya estén listas en el dashboard.', url: '/danza', target_scope: 'danza_lider', frecuencia: 'semanal', dia_semana: 'Mon', hora: 8, minuto: 30, activa: true },
  { id: 'auto_cuna_lun', nombre: 'Turnos Cuna Profética — Lunes AM', titulo: '🧒 Te toca turno en Cuna Profética', mensaje: 'Revisa el tema y los detalles de tu turno de esta semana en el dashboard de Cuna Profética.', url: '/admin', target_scope: 'cuna_turnos', frecuencia: 'semanal', dia_semana: 'Mon', hora: 8, minuto: 30, activa: true },
  { id: 'auto_seg_lun', nombre: 'Turnos Seguridad — Lunes AM', titulo: '🛡️ Te toca turno de guardia en Seguridad', mensaje: 'Revisa tu turno de guardia asignado para las reuniones de esta semana.', url: '/admin', target_scope: 'seguridad_turnos', frecuencia: 'semanal', dia_semana: 'Mon', hora: 8, minuto: 30, activa: true },
  { id: 'auto_ador_lun', nombre: 'Lista semanal Adoración y Danza y Corros', titulo: '🎵 Lista semanal de Adoración y Danza y Corros', mensaje: 'Ya está disponible la lista semanal. Recuerda revisar las listas, envíos y registrar tu ensayo.', url: '/adoracion', target_scope: 'adoracion_danza', frecuencia: 'semanal', dia_semana: 'Mon', hora: 9, minuto: 0, activa: true },
  { id: 'auto_mes_25', nombre: 'Recordatorio mensual enviar lista (Día 25)', titulo: '📅 Recordatorio mensual: Enviar lista de alabanzas', mensaje: 'Se acerca el próximo mes. Recuerda armar y enviar la programación mensual de Adoración.', url: '/admin', target_scope: 'user_chris', frecuencia: 'mensual', dia_mes: 25, hora: 10, minuto: 0, activa: true },
  { id: 'auto_mes_28', nombre: 'Recordatorio mensual enviar lista (Día 28)', titulo: '📅 Último recordatorio: Lista mensual de alabanzas', mensaje: 'Verifica que la programación mensual de Adoración del próximo mes ya esté lista y enviada.', url: '/admin', target_scope: 'user_chris', frecuencia: 'mensual', dia_mes: 28, hora: 19, minuto: 0, activa: true },
  { id: 'auto_reun_mar', nombre: 'Reunión General — 1 día antes (Martes)', titulo: '🙏 Mañana tenemos Reunión General (Miércoles 8 PM)', mensaje: 'Yo me alegré con los que me decían: A la casa de Jehová iremos. Mañana miércoles tenemos Reunión General a las 8:00 PM. Te esperamos.', url: '/', target_scope: 'all', frecuencia: 'semanal', dia_semana: 'Tue', hora: 10, minuto: 0, activa: true },
  { id: 'auto_reun_sab', nombre: 'Reunión General — 1 día antes (Sábado)', titulo: '🙏 Mañana tenemos Reunión General (Domingo 10 AM)', mensaje: 'Yo me alegré con los que me decían: A la casa de Jehová iremos. Mañana domingo tenemos Reunión General a las 10:00 AM. Te esperamos.', url: '/', target_scope: 'all', frecuencia: 'semanal', dia_semana: 'Sat', hora: 10, minuto: 0, activa: true },
  { id: 'auto_reun_mie2h', nombre: 'Reunión General — 2 hrs antes (Miércoles)', titulo: '⏰ ¡En 2 horas tenemos reunión de Miércoles!', mensaje: 'Yo me alegré con los que me decían: A la casa de Jehová iremos. Hoy miércoles a las 8:00 PM tenemos Reunión General. Te esperamos.', url: '/', target_scope: 'all', frecuencia: 'semanal', dia_semana: 'Wed', hora: 18, minuto: 0, activa: true },
  { id: 'auto_reun_dom2h', nombre: 'Reunión General — 2 hrs antes (Domingo)', titulo: '⏰ ¡En 2 horas tenemos reunión de Domingo!', mensaje: 'Yo me alegré con los que me decían: A la casa de Jehová iremos. Hoy domingo a las 10:00 AM tenemos Reunión General. Te esperamos.', url: '/', target_scope: 'all', frecuencia: 'semanal', dia_semana: 'Sun', hora: 8, minuto: 0, activa: true }
];

function normDonorStr(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const DONOR_ALIASES = {
  'christopher rodriguez': 'christopher rodriguez valdenegro',
  'christopher rodriguez v.': 'christopher rodriguez valdenegro',
  'christopher rodriguez v': 'christopher rodriguez valdenegro',
  'isabella cisterna': 'isabella cisternas',
  'emilia salinas': 'maria emilia salinas',
  'maria eugenia': 'maria eugenia lobos',
  'miguel rodriguez v.': 'miguel rodriguez',
  'miguel rodriguez v': 'miguel rodriguez',
  'carlos rojas': 'carlos rojas y familia',
  'karen y enzon': 'karen y enzo'
};

function canonicalizeDonor(rawName) {
  const n = normDonorStr(rawName);
  return DONOR_ALIASES[n] || n;
}

function resolveDonorUserId(rawName, usersList) {
  const canon = canonicalizeDonor(rawName);
  if (!canon) return null;
  const normUsers = usersList.map(u => ({ id: u.id, norm: normDonorStr(u.nombre) }));
  const exact = normUsers.find(u => u.norm === canon);
  if (exact) return exact.id;
  // Unificación segura solo si existe una única coincidencia por prefijo de nombre completo
  const pref = normUsers.filter(u => u.norm.startsWith(canon + ' ') || (canon.includes(' ') && u.norm.includes(canon)));
  if (pref.length === 1) return pref[0].id;
  return null;
}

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
      await pool.query(
        `INSERT INTO finance_projects (id, nombre, descripcion, meta_monto, estado)
         VALUES ('fp_aislacion', 'Aislación Térmica', 'Proyecto prioritario de aislación térmica del templo en Las Heras 460, San Felipe.', 5000000, 'activo')
         ON CONFLICT (id) DO NOTHING`
      );

      // Importación única (idempotente) del Excel FINANZAS IFDP 2026 (728 movimientos exactos)
      const f26Cnt = await pool.query("SELECT COUNT(*) FROM finance_transactions WHERE id LIKE 'fin26_%'");
      const seedPath = path.join(__dirname, 'seed_finances_2026.json');
      if (fs.existsSync(seedPath)) {
        const rows = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
        const uAll = await pool.query('SELECT id, nombre FROM users');
        if (parseInt(f26Cnt.rows[0].count, 10) === 0) {
          for (const tx of rows) {
            const matchedUserId = resolveDonorUserId(tx.donor_name, uAll.rows);
            await pool.query(
              `INSERT INTO finance_transactions (id, fecha, tipo, categoria, ambito, evento_nombre, project_id, user_id, monto, descripcion)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
               ON CONFLICT (id) DO NOTHING`,
              [tx.id, tx.fecha, tx.tipo, tx.categoria, tx.ambito || 'reunion', tx.evento_nombre || null, tx.project_id || null, matchedUserId, tx.monto, tx.descripcion || '']
            );
          }
          console.log(`✅ Finanzas 2026 importadas desde Excel oficial (${rows.length} movimientos).`);
        } else {
          // Re-vincular user_id con normalización canónica (ej: Christopher Rodriguez -> Christopher Rodríguez Valdenegro)
          const txNoUser = await pool.query("SELECT id, descripcion FROM finance_transactions WHERE id LIKE 'fin26_dz_%' OR id LIKE 'fin26_pr_%'");
          for (const row of txNoUser.rows) {
            const m = String(row.descripcion || '').match(/(?:Diezmo 2026|Aporte Proyecto Aislación|Ofrenda Especial)\s*·\s*(.+)$/i);
            if (!m || !m[1]) continue;
            const uid = resolveDonorUserId(m[1], uAll.rows);
            if (uid) {
              await pool.query('UPDATE finance_transactions SET user_id = $1 WHERE id = $2 AND (user_id IS NULL OR user_id <> $1)', [uid, row.id]);
            }
          }
        }
      }

      // Importación única (idempotente) del Excel oficial CAFETERÍA DULCE PAZ
      const cafSeedPath = path.join(__dirname, 'seed_cafeteria_2026.json');
      if (fs.existsSync(cafSeedPath)) {
        const caf = JSON.parse(fs.readFileSync(cafSeedPath, 'utf8'));
        const cpCnt = await pool.query('SELECT COUNT(*) FROM cafeteria_products');
        if (parseInt(cpCnt.rows[0].count, 10) === 0) {
          for (const p of (caf.products || [])) {
            await pool.query(
              `INSERT INTO cafeteria_products (id, nombre, categoria, precio_compra, precio_venta, proveedor)
               VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (nombre) DO NOTHING`,
              [p.id, p.nombre, p.categoria || 'Otros', p.precio_compra || 0, p.precio_venta || 0, p.proveedor || '']
            );
          }
        }
        const csCnt = await pool.query("SELECT COUNT(*) FROM cafeteria_sales WHERE id LIKE 'cv_%' OR id LIKE 'cp_s%'");
        if (parseInt(csCnt.rows[0].count, 10) === 0) {
          for (const s of (caf.sales || [])) {
            await pool.query(
              `INSERT INTO cafeteria_sales (id, fecha, producto, cantidad, valor_unitario, valor_total, medio_pago)
               VALUES ($1,$2,$3,$4,$5,$6,'EFECTIVO') ON CONFLICT (id) DO NOTHING`,
              [s.id, s.fecha, s.producto, s.cantidad, s.valor_unitario, s.valor_total]
            );
          }
        }
        const cuCnt = await pool.query("SELECT COUNT(*) FROM cafeteria_purchases WHERE id LIKE 'cc_%'");
        if (parseInt(cuCnt.rows[0].count, 10) === 0) {
          for (const b of (caf.purchases || [])) {
            await pool.query(
              `INSERT INTO cafeteria_purchases (id, fecha, producto, cantidad_packs, cantidad_por_pack, valor_pack, monto_total, cantidad_producto, numero_boleta, medio_pago)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
              [b.id, b.fecha, b.producto, b.cantidad_packs, b.cantidad_por_pack, b.valor_pack, b.monto_total, b.cantidad_producto, b.numero_boleta || '', b.medio_pago || 'EFECTIVO']
            );
          }
        }
        const ceCnt = await pool.query("SELECT COUNT(*) FROM cafeteria_extras WHERE id LIKE 'ce_%'");
        if (parseInt(ceCnt.rows[0].count, 10) === 0) {
          for (const e of (caf.extras || [])) {
            await pool.query(
              `INSERT INTO cafeteria_extras (id, fecha, tipo, concepto, monto)
               VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
              [e.id, e.fecha, e.tipo, e.concepto, e.monto]
            );
          }
          console.log('✅ Cafetería Dulce Paz importada desde Excel oficial.');
        }
        // Limpiar del catálogo los productos sin stock (saldo 0) excepto GALLETAS
        await pool.query(
          `UPDATE cafeteria_products SET activo = FALSE
           WHERE UPPER(nombre) IN ('GOLPE','TIFANY','CHUBI','DOBLÓN','DOBLON','TUYO','SÚPER 8','SUPER 8','SUSTANCIAS','FLIPY','AMBERRIES')`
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
      // Renombrar ortografía oficial en ministerios existentes (non-destructive)
      await pool.query("UPDATE ministries SET nombre = 'Danza Ruahj' WHERE slug = 'danza-ruaj' AND nombre <> 'Danza Ruahj'");
      await pool.query("UPDATE ministries SET nombre = 'Corros IFDP' WHERE slug = 'coros-ifdp' AND nombre <> 'Corros IFDP'");
      await pool.query("UPDATE ministries SET nombre = 'Pastor Christopher' WHERE slug = 'direccion' AND nombre = 'Dirección General'");
      await pool.query("DELETE FROM ministries WHERE slug = 'logistica' OR id = 'min_logistica'");
      await pool.query("UPDATE ministries SET nombre = 'Aseo', slug = 'aseo' WHERE slug IN ('aseo', 'aseo-ornato') OR id = 'min_aseo'");
      await pool.query(
        `INSERT INTO ministries (id, nombre, slug, color, descripcion, parent_id, pos_x, pos_y)
         VALUES ('min_aseo', 'Aseo', 'aseo', '#0891B2', 'Cuidado y limpieza de la casa del Señor.', 'min_dir', 740, 505)
         ON CONFLICT (id) DO NOTHING`
      );
      await pool.query(
        `INSERT INTO ministries (id, nombre, slug, color, descripcion, parent_id, pos_x, pos_y)
         VALUES ('min_mantenimiento', 'Mantenimiento', 'mantenimiento', '#B45309', 'Reparaciones, cuidado técnico y mantención del templo.', 'min_dir', 940, 505)
         ON CONFLICT (id) DO NOTHING`
      );
      await pool.query(
        `INSERT INTO ministries (id, nombre, slug, color, descripcion, parent_id, pos_x, pos_y)
         VALUES ('min_cafeteria', 'Cafetería Dulce Paz', 'cafeteria', '#92400E', 'Espacio de comunión, hospitalidad y apoyo a la casa.', 'min_dir', 360, 505)
         ON CONFLICT (id) DO NOTHING`
      );
      await pool.query("UPDATE ministries SET nombre = 'Cafetería Dulce Paz' WHERE id = 'min_cafeteria' OR slug = 'cafeteria'");
      await pool.query(
        `INSERT INTO ministries (id, nombre, slug, color, descripcion, parent_id, pos_x, pos_y)
         VALUES ('min_redes_ifdp', 'REDES IFDP', 'redes-ifdp', '#E11D48', 'Comunicación digital y redes sociales de la iglesia.', 'min_dir', 580, 505)
         ON CONFLICT (id) DO NOTHING`
      );
      await pool.query(
        `INSERT INTO ministries (id, nombre, slug, color, descripcion, parent_id, pos_x, pos_y)
         VALUES ('min_jovenes_paz', 'Jóvenes de Paz', 'jovenes-de-paz', '#16A34A', 'Ministerio juvenil: sábados a las 6:00 PM.', 'min_dir', 180, 620)
         ON CONFLICT (id) DO NOTHING`
      );
      // Sincronizar automáticamente en Escuela de Discipulado a toda la hermandad con nivel asignado
      await pool.query(
        `INSERT INTO ministry_members (id, ministry_id, user_id, funcion, es_lider)
         SELECT 'mm_disc_' || id, 'min_discipulado', id, nivel, FALSE
         FROM users
         WHERE nivel IS NOT NULL AND TRIM(nivel) <> ''
         ON CONFLICT (ministry_id, user_id) DO NOTHING`
      );
      const estRes = await pool.query("SELECT id FROM users WHERE LOWER(nombre) LIKE '%esteban%' AND LOWER(nombre) LIKE '%aracena%' LIMIT 1");
      if (estRes.rows.length) {
        const estId = estRes.rows[0].id;
        await pool.query("UPDATE ministries SET director_user_id = $1 WHERE id = 'min_mantenimiento' AND director_user_id IS NULL", [estId]);
        await pool.query(
          `INSERT INTO ministry_members (id, ministry_id, user_id, funcion, es_lider)
           VALUES ('mm_esteban_mant', 'min_mantenimiento', $1, 'Líder de Mantenimiento', TRUE)
           ON CONFLICT (ministry_id, user_id) DO NOTHING`,
          [estId]
        );
      }
      // Permisos de líderes conocidos (si ya existen en DB)
      await pool.query("UPDATE users SET permiso_seguridad_lider = TRUE WHERE LOWER(nombre) LIKE '%jessica%' OR LOWER(nombre) LIKE '%yosselyn%' OR LOWER(nombre) LIKE '%jocelyn%' OR LOWER(nombre) LIKE '%danitza%'");
      await pool.query("UPDATE users SET permiso_danza_lider = TRUE, sexo = 'F' WHERE LOWER(nombre) LIKE '%cynthia%' OR LOWER(nombre) LIKE '%cinthia%' OR LOWER(nombre) LIKE '%danitza%' OR LOWER(nombre) LIKE '%yosselyn%' OR LOWER(nombre) LIKE '%jocelyn%'");

      // Dar a Danitza acceso como líder en Corros IFDP (además de Danza Ruahj)
      await pool.query("ALTER TABLE worship_rehearsals ADD COLUMN IF NOT EXISTS ministry_slug VARCHAR(40) DEFAULT 'adoracion'").catch(() => {});
      const danitzaRes = await pool.query("SELECT id FROM users WHERE LOWER(nombre) LIKE '%danitza%'");
      for (const dr of danitzaRes.rows) {
        await pool.query(
          `INSERT INTO ministry_members (id, ministry_id, user_id, funcion, es_lider)
           VALUES ('mm_danitza_coros_' || $1, 'min_coros', $1, 'Líder Corros IFDP', TRUE)
           ON CONFLICT (ministry_id, user_id) DO UPDATE SET es_lider = TRUE`,
          [dr.id]
        );
      }

      // Permiso de acceso Cafetería Dulce Paz (POS + Stock) para Meredith Valdenegro
      const mereRes = await pool.query("SELECT id FROM users WHERE LOWER(nombre) LIKE '%meredith%'");
      for (const mr of mereRes.rows) {
        await pool.query('UPDATE users SET permiso_cafeteria_lider = TRUE WHERE id = $1', [mr.id]);
        await pool.query(
          `INSERT INTO ministry_members (id, ministry_id, user_id, funcion, es_lider)
           VALUES ('mm_meredith_caf_' || $1, 'min_cafeteria', $1, 'Encargada Cafetería Dulce Paz', TRUE)
           ON CONFLICT (ministry_id, user_id) DO UPDATE SET es_lider = TRUE`,
          [mr.id]
        );
      }

      // Seed Automations
      const aCnt = await pool.query('SELECT COUNT(*) FROM notification_automations');
      if (parseInt(aCnt.rows[0].count, 10) === 0) {
        for (const a of DEFAULT_AUTOMATIONS) {
          await pool.query(
            `INSERT INTO notification_automations (id, nombre, titulo, mensaje, url, target_scope, frecuencia, dia_semana, dia_mes, hora, minuto, activa)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (id) DO NOTHING`,
            [a.id, a.nombre, a.titulo, a.mensaje, a.url, a.target_scope, a.frecuencia, a.dia_semana || null, a.dia_mes || null, a.hora, a.minuto, a.activa]
          );
        }
      }
      // Separar mensajes de Miércoles y Domingo en automatizaciones ya existentes
      for (const id of ['auto_reun_mar', 'auto_reun_sab', 'auto_reun_mie2h', 'auto_reun_dom2h']) {
        const def = DEFAULT_AUTOMATIONS.find(x => x.id === id);
        if (def) {
          await pool.query(
            `UPDATE notification_automations SET titulo = $1, mensaje = $2
             WHERE id = $3 AND (mensaje LIKE '%miércoles 8 PM o domingo 10 AM%' OR mensaje LIKE '%o domingo%')`,
            [def.titulo, def.mensaje, id]
          );
        }
      }
      await pool.query("UPDATE ministries SET descripcion = 'Formación bíblica por niveles: Corderitos, Tekníon, Neaniskos y Érgates (2 Tm. 2:15).' WHERE slug = 'discipulado'");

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
      nombre: 'Danitza Valdenegro',
      username: 'danitza',
      email: 'danitza@ifdp.cl',
      password_hash: bcrypt.hashSync('123456', 10),
      role: 'danza',
      nivel: 'Danza Ruahj',
      sexo: 'F',
      permiso_finanzas: true,
      permiso_danza_lider: true,
      permiso_seguridad_lider: true,
      created_at: new Date().toISOString()
    });
  }
  if (!db.users.find(u => (u.username || '').toLowerCase() === 'jessica')) {
    db.users.push({
      id: 'u_jessica_demo',
      nombre: 'Jessica Arcaña',
      username: 'jessica',
      email: 'jessica@ifdp.cl',
      password_hash: bcrypt.hashSync('123456', 10),
      role: 'miembro',
      nivel: '',
      sexo: 'F',
      permiso_seguridad_lider: true,
      created_at: new Date().toISOString()
    });
  }
  if (!db.notification_automations) db.notification_automations = [];
  if (db.notification_automations.length === 0) {
    DEFAULT_AUTOMATIONS.forEach(a => db.notification_automations.push({ ...a }));
  } else {
    ['auto_reun_mar', 'auto_reun_sab', 'auto_reun_mie2h', 'auto_reun_dom2h'].forEach(id => {
      const ex = db.notification_automations.find(x => x.id === id);
      const def = DEFAULT_AUTOMATIONS.find(x => x.id === id);
      if (ex && def && (ex.mensaje || '').includes('o domingo')) {
        ex.titulo = def.titulo;
        ex.mensaje = def.mensaje;
      }
    });
  }
  // Renombrar si existía ortografía antigua en local_dev.json
  db.ministries = db.ministries.filter(m => m.slug !== 'logistica' && m.id !== 'min_logistica');
  db.ministries.forEach(m => {
    if (m.slug === 'danza-ruaj') m.nombre = 'Danza Ruahj';
    if (m.slug === 'coros-ifdp') m.nombre = 'Corros IFDP';
    if (m.slug === 'direccion') m.nombre = 'Pastor Christopher';
    if (m.slug === 'aseo' || m.slug === 'aseo-ornato') { m.nombre = 'Aseo'; m.slug = 'aseo'; }
  });
  if (!db.ministries.some(m => m.id === 'min_mantenimiento')) {
    db.ministries.push({ id: 'min_mantenimiento', nombre: 'Mantenimiento', slug: 'mantenimiento', color: '#B45309', descripcion: 'Reparaciones, cuidado técnico y mantención del templo.', director_user_id: null, parent_id: 'min_dir', pos_x: 940, pos_y: 505 });
  }
  if (!db.ministries.some(m => m.id === 'min_cafeteria')) {
    db.ministries.push({ id: 'min_cafeteria', nombre: 'Cafetería Dulce Paz', slug: 'cafeteria', color: '#92400E', descripcion: 'Espacio de comunión, hospitalidad y apoyo a la casa.', director_user_id: null, parent_id: 'min_dir', pos_x: 360, pos_y: 505 });
  } else {
    db.ministries.forEach(m => { if (m.id === 'min_cafeteria' || m.slug === 'cafeteria') m.nombre = 'Cafetería Dulce Paz'; });
  }
  if (!db.ministries.some(m => m.id === 'min_redes_ifdp')) {
    db.ministries.push({ id: 'min_redes_ifdp', nombre: 'REDES IFDP', slug: 'redes-ifdp', color: '#E11D48', descripcion: 'Comunicación digital y redes sociales de la iglesia.', director_user_id: null, parent_id: 'min_dir', pos_x: 580, pos_y: 505 });
  }
  if (!db.ministries.some(m => m.id === 'min_jovenes_paz')) {
    db.ministries.push({ id: 'min_jovenes_paz', nombre: 'Jóvenes de Paz', slug: 'jovenes-de-paz', color: '#16A34A', descripcion: 'Ministerio juvenil: sábados a las 6:00 PM.', director_user_id: null, parent_id: 'min_dir', pos_x: 180, pos_y: 620 });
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
      { id: 'mm_danitza_coros', ministry_id: 'min_coros', user_id: 'u_danitza_demo', funcion: 'Líder Corros IFDP', es_lider: true },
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
  let rels = [];

  if (hasPostgres) {
    const [uR, mR, mmR, rR] = await Promise.all([
      pool.query('SELECT * FROM users ORDER BY nombre ASC'),
      pool.query('SELECT id, nombre, slug, color FROM ministries'),
      pool.query('SELECT ministry_id, user_id, funcion, es_lider FROM ministry_members'),
      pool.query('SELECT * FROM member_relationships ORDER BY created_at DESC').catch(() => ({ rows: [] }))
    ]);
    users = uR.rows.map(mapUser);
    ministries = mR.rows;
    members = mmR.rows;
    rels = rR.rows;
  } else {
    const db = loadLocal();
    users = db.users.map(mapUser).sort((a, b) => a.nombre.localeCompare(b.nombre));
    ministries = db.ministries;
    members = db.ministry_members;
    rels = db.member_relationships || [];
  }

  const minMap = new Map(ministries.map(m => [m.id, m]));
  const userObjMap = new Map(users.map(u => [u.id, u]));

  function formatDirectRel(relacion, selfSexo) {
    const isF = selfSexo === 'F';
    const r = String(relacion || 'Familiar de').trim();
    if (r === 'Hijo/a de') return isF ? 'Hija de' : 'Hijo de';
    if (r === 'Padre/Madre de') return isF ? 'Madre de' : 'Padre de';
    if (r === 'Hermano/a de') return isF ? 'Hermana de' : 'Hermano de';
    if (r === 'Esposo/a de') return isF ? 'Esposa de' : 'Esposo de';
    if (r === 'Sobrino/a de') return isF ? 'Sobrina de' : 'Sobrino de';
    if (r === 'Tío/a de') return isF ? 'Tía de' : 'Tío de';
    if (r === 'Nieto/a de') return isF ? 'Nieta de' : 'Nieto de';
    if (r === 'Abuelo/a de') return isF ? 'Abuela de' : 'Abuelo de';
    return r;
  }

  function invertRel(relacion, selfSexo) {
    const isF = selfSexo === 'F';
    const r = String(relacion || 'Familiar de').trim().toLowerCase();
    if (r.startsWith('hijo') || r.startsWith('hija')) return isF ? 'Madre de' : 'Padre de';
    if (r.startsWith('padre') || r.startsWith('madre')) return isF ? 'Hija de' : 'Hijo de';
    if (r.startsWith('herman')) return isF ? 'Hermana de' : 'Hermano de';
    if (r.startsWith('espos')) return isF ? 'Esposa de' : 'Esposo de';
    if (r.startsWith('sobrin')) return isF ? 'Tía de' : 'Tío de';
    if (r.startsWith('tío') || r.startsWith('tía') || r.startsWith('tio') || r.startsWith('tia')) return isF ? 'Sobrina de' : 'Sobrino de';
    if (r.startsWith('niet')) return isF ? 'Abuela de' : 'Abuelo de';
    if (r.startsWith('abuel')) return isF ? 'Nieta de' : 'Nieto de';
    return 'Familiar de';
  }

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
    const seenPeers = new Set();
    const familiares = [];
    for (const r of rels) {
      if (r.user_id === u.id) {
        const peer = userObjMap.get(r.related_user_id);
        if (!peer || seenPeers.has(peer.id)) continue;
        seenPeers.add(peer.id);
        familiares.push({
          id: r.id,
          relatedUserId: peer.id,
          relatedNombre: peer.nombre,
          relacion: formatDirectRel(r.relacion, u.sexo)
        });
      } else if (r.related_user_id === u.id) {
        const peer = userObjMap.get(r.user_id);
        if (!peer || seenPeers.has(peer.id)) continue;
        seenPeers.add(peer.id);
        familiares.push({
          id: r.id,
          relatedUserId: peer.id,
          relatedNombre: peer.nombre,
          relacion: invertRel(r.relacion, u.sexo),
          inverse: true
        });
      }
    }
    return { ...u, ministerios: uMins, familiares };
  });
}

async function addMemberRelationship(userId, relatedUserId, relacion) {
  if (!userId || !relatedUserId || userId === relatedUserId) {
    throw new Error('Selecciona un familiar válido distinto a la misma persona.');
  }
  const cleanRel = String(relacion || 'Familiar de').trim();
  const id = 'rel_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  if (hasPostgres) {
    const dup = await pool.query(
      'SELECT id FROM member_relationships WHERE (user_id=$1 AND related_user_id=$2) OR (user_id=$2 AND related_user_id=$1) LIMIT 1',
      [userId, relatedUserId]
    );
    if (dup.rows.length) {
      throw new Error('Estas dos personas ya tienen un vínculo familiar registrado.');
    }
    await pool.query(
      'INSERT INTO member_relationships (id, user_id, related_user_id, relacion) VALUES ($1,$2,$3,$4)',
      [id, userId, relatedUserId, cleanRel]
    );
  } else {
    const db = loadLocal();
    if (!db.member_relationships) db.member_relationships = [];
    const exists = db.member_relationships.some(r =>
      (r.user_id === userId && r.related_user_id === relatedUserId) ||
      (r.user_id === relatedUserId && r.related_user_id === userId)
    );
    if (exists) throw new Error('Estas dos personas ya tienen un vínculo familiar registrado.');
    db.member_relationships.push({ id, user_id: userId, related_user_id: relatedUserId, relacion: cleanRel, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return { id, userId, relatedUserId, relacion: cleanRel };
}

async function deleteMemberRelationship(id) {
  if (hasPostgres) {
    await pool.query('DELETE FROM member_relationships WHERE id = $1', [id]);
  } else {
    const db = loadLocal();
    db.member_relationships = (db.member_relationships || []).filter(r => r.id !== id);
    saveLocal(db);
  }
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
    permiso_seguridad_lider: Boolean(data.permisoSeguridadLider),
    permiso_cafeteria_lider: Boolean(data.permisoCafeteriaLider),
    contacto_emergencia_nombre: (data.contactoEmergenciaNombre || '').trim(),
    contacto_emergencia_telefono: (data.contactoEmergenciaTelefono || '').trim(),
    bautizado: Boolean(data.bautizado),
    fecha_bautismo: (data.bautizado && data.fechaBautismo) ? String(data.fechaBautismo).slice(0, 10) : null,
    viene_otra_iglesia: Boolean(data.vieneOtraIglesia),
    iglesia_procedencia: (data.iglesiaProcedencia || '').trim(),
    estado_activo: data.estadoActivo === undefined ? true : Boolean(data.estadoActivo),
    foto_url: data.fotoUrl || null
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO users (id, nombre, username, email, password_hash, role, nivel, rut, direccion, edad, sexo, telefono, es_nuevo, permiso_finanzas, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider, permiso_seguridad_lider, permiso_cafeteria_lider, contacto_emergencia_nombre, contacto_emergencia_telefono, bautizado, fecha_bautismo, viene_otra_iglesia, iglesia_procedencia, estado_activo, foto_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
      [row.id, row.nombre, row.username, row.email, row.password_hash, row.role, row.nivel, row.rut, row.direccion, row.edad, row.sexo, row.telefono, row.es_nuevo, row.permiso_finanzas, row.permiso_danza_lider, row.permiso_adoracion_lider, row.permiso_cuna_lider, row.permiso_evangelismo_lider, row.permiso_seguridad_lider, row.permiso_cafeteria_lider, row.contacto_emergencia_nombre, row.contacto_emergencia_telefono, row.bautizado, row.fecha_bautismo, row.viene_otra_iglesia, row.iglesia_procedencia, row.estado_activo, row.foto_url]
    );
  } else {
    const db = loadLocal();
    db.users.push({ ...row, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  if (Array.isArray(data.ministryIds)) {
    await syncUserMinistries(row.id, data.ministryIds);
  }
  return mapUser(row);
}

async function syncUserMinistries(userId, ministryIds = []) {
  const cleanIds = Array.from(new Set((ministryIds || []).filter(Boolean)));
  if (hasPostgres) {
    const cur = (await pool.query('SELECT ministry_id FROM ministry_members WHERE user_id = $1', [userId])).rows.map(r => r.ministry_id);
    for (const mid of cur) {
      if (!cleanIds.includes(mid)) {
        await pool.query('DELETE FROM ministry_members WHERE ministry_id = $1 AND user_id = $2', [mid, userId]);
      }
    }
    for (const mid of cleanIds) {
      if (!cur.includes(mid)) {
        const id = 'mm_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
        await pool.query(
          'INSERT INTO ministry_members (id, ministry_id, user_id, funcion, es_lider) VALUES ($1,$2,$3,$4,FALSE) ON CONFLICT (ministry_id, user_id) DO NOTHING',
          [id, mid, userId, 'Integrante']
        );
      }
    }
  } else {
    const db = loadLocal();
    db.ministry_members = db.ministry_members.filter(x => x.user_id !== userId || cleanIds.includes(x.ministry_id));
    for (const mid of cleanIds) {
      if (!db.ministry_members.find(x => x.user_id === userId && x.ministry_id === mid)) {
        db.ministry_members.push({ id: 'mm_' + Date.now() + '_' + Math.floor(Math.random() * 10000), ministry_id: mid, user_id: userId, funcion: 'Integrante', es_lider: false });
      }
    }
    saveLocal(db);
  }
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
    const contacto_emergencia_nombre = data.contactoEmergenciaNombre !== undefined ? data.contactoEmergenciaNombre.trim() : (c.contacto_emergencia_nombre || '');
    const contacto_emergencia_telefono = data.contactoEmergenciaTelefono !== undefined ? data.contactoEmergenciaTelefono.trim() : (c.contacto_emergencia_telefono || '');

    if (isSelfUpdate) {
      await pool.query(
        `UPDATE users SET nombre=$1, email=$2, rut=$3, direccion=$4, edad=$5, sexo=$6, telefono=$7, foto_url=$8, contacto_emergencia_nombre=$9, contacto_emergencia_telefono=$10 WHERE id=$11`,
        [nombre, email, rut, direccion, edad, sexo, telefono, foto_url, contacto_emergencia_nombre, contacto_emergencia_telefono, id]
      );
      return mapUser({ ...c, nombre, email, rut, direccion, edad, sexo, telefono, foto_url, contacto_emergencia_nombre, contacto_emergencia_telefono });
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
    const permiso_seguridad_lider = data.permisoSeguridadLider !== undefined ? Boolean(data.permisoSeguridadLider) : Boolean(c.permiso_seguridad_lider);
    const permiso_cafeteria_lider = data.permisoCafeteriaLider !== undefined ? Boolean(data.permisoCafeteriaLider) : Boolean(c.permiso_cafeteria_lider);
    const bautizado = data.bautizado !== undefined ? Boolean(data.bautizado) : Boolean(c.bautizado);
    const fecha_bautismo = !bautizado
      ? null
      : (data.fechaBautismo !== undefined ? (data.fechaBautismo ? String(data.fechaBautismo).slice(0, 10) : null) : (c.fecha_bautismo ? String(c.fecha_bautismo).slice(0, 10) : null));
    const viene_otra_iglesia = data.vieneOtraIglesia !== undefined ? Boolean(data.vieneOtraIglesia) : Boolean(c.viene_otra_iglesia);
    const iglesia_procedencia = !viene_otra_iglesia
      ? ''
      : (data.iglesiaProcedencia !== undefined ? String(data.iglesiaProcedencia || '').trim() : (c.iglesia_procedencia || ''));
    const estado_activo = data.estadoActivo !== undefined ? Boolean(data.estadoActivo) : (c.estado_activo !== false);

    if (data.password && data.password.trim()) {
      const hash = bcrypt.hashSync(data.password, 10);
      await pool.query(
        `UPDATE users SET nombre=$1, username=$2, email=$3, password_hash=$4, role=$5, nivel=$6, rut=$7, direccion=$8, edad=$9, sexo=$10, telefono=$11, es_nuevo=$12, permiso_finanzas=$13, permiso_danza_lider=$14, permiso_adoracion_lider=$15, permiso_cuna_lider=$16, permiso_evangelismo_lider=$17, permiso_seguridad_lider=$18, permiso_cafeteria_lider=$19, contacto_emergencia_nombre=$20, contacto_emergencia_telefono=$21, bautizado=$22, fecha_bautismo=$23, viene_otra_iglesia=$24, iglesia_procedencia=$25, estado_activo=$26, foto_url=$27 WHERE id=$28`,
        [nombre, username, email, hash, role, nivel, rut, direccion, edad, sexo, telefono, es_nuevo, permiso_finanzas, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider, permiso_seguridad_lider, permiso_cafeteria_lider, contacto_emergencia_nombre, contacto_emergencia_telefono, bautizado, fecha_bautismo, viene_otra_iglesia, iglesia_procedencia, estado_activo, foto_url, id]
      );
    } else {
      await pool.query(
        `UPDATE users SET nombre=$1, username=$2, email=$3, role=$4, nivel=$5, rut=$6, direccion=$7, edad=$8, sexo=$9, telefono=$10, es_nuevo=$11, permiso_finanzas=$12, permiso_danza_lider=$13, permiso_adoracion_lider=$14, permiso_cuna_lider=$15, permiso_evangelismo_lider=$16, permiso_seguridad_lider=$17, permiso_cafeteria_lider=$18, contacto_emergencia_nombre=$19, contacto_emergencia_telefono=$20, bautizado=$21, fecha_bautismo=$22, viene_otra_iglesia=$23, iglesia_procedencia=$24, estado_activo=$25, foto_url=$26 WHERE id=$27`,
        [nombre, username, email, role, nivel, rut, direccion, edad, sexo, telefono, es_nuevo, permiso_finanzas, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider, permiso_seguridad_lider, permiso_cafeteria_lider, contacto_emergencia_nombre, contacto_emergencia_telefono, bautizado, fecha_bautismo, viene_otra_iglesia, iglesia_procedencia, estado_activo, foto_url, id]
      );
    }
    if (Array.isArray(data.ministryIds)) await syncUserMinistries(id, data.ministryIds);
    return mapUser({ ...c, nombre, username, email, role, nivel, rut, direccion, edad, sexo, telefono, es_nuevo, permiso_finanzas, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider, permiso_seguridad_lider, permiso_cafeteria_lider, contacto_emergencia_nombre, contacto_emergencia_telefono, bautizado, fecha_bautismo, viene_otra_iglesia, iglesia_procedencia, estado_activo, foto_url });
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
  if (data.contactoEmergenciaNombre !== undefined) u.contacto_emergencia_nombre = data.contactoEmergenciaNombre.trim();
  if (data.contactoEmergenciaTelefono !== undefined) u.contacto_emergencia_telefono = data.contactoEmergenciaTelefono.trim();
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
    if (data.permisoSeguridadLider !== undefined) u.permiso_seguridad_lider = Boolean(data.permisoSeguridadLider);
    if (data.permisoCafeteriaLider !== undefined) u.permiso_cafeteria_lider = Boolean(data.permisoCafeteriaLider);
    if (data.bautizado !== undefined) u.bautizado = Boolean(data.bautizado);
    if (!u.bautizado) u.fecha_bautismo = null;
    else if (data.fechaBautismo !== undefined) u.fecha_bautismo = data.fechaBautismo ? String(data.fechaBautismo).slice(0, 10) : null;
    if (data.vieneOtraIglesia !== undefined) u.viene_otra_iglesia = Boolean(data.vieneOtraIglesia);
    if (!u.viene_otra_iglesia) u.iglesia_procedencia = '';
    else if (data.iglesiaProcedencia !== undefined) u.iglesia_procedencia = String(data.iglesiaProcedencia || '').trim();
    if (data.estadoActivo !== undefined) u.estado_activo = Boolean(data.estadoActivo);
    if (data.password && data.password.trim()) u.password_hash = bcrypt.hashSync(data.password, 10);
  }
  saveLocal(db);
  if (!isSelfUpdate && Array.isArray(data.ministryIds)) await syncUserMinistries(id, data.ministryIds);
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
// MIEMBROS ESTRICTOS POR MINISTERIO Y ENSAYOS SEMANALES SEPARADOS
// ==========================================================================
const ALLOWED_REHEARSAL_SLUGS = ['adoracion', 'danza-ruaj', 'coros-ifdp'];

function normRehearsalSlug(slug) {
  const s = String(slug || '').trim().toLowerCase();
  if (s === 'danza' || s === 'danza-ruaj' || s === 'danza-ruahj') return 'danza-ruaj';
  if (s === 'coros' || s === 'corros' || s === 'coros-ifdp' || s === 'corros-ifdp') return 'coros-ifdp';
  return 'adoracion';
}

async function getMinistryMembersBySlug(rawSlug) {
  const slug = normRehearsalSlug(rawSlug);
  let users = [];
  let minMembers = [];
  let directorIds = [];

  if (hasPostgres) {
    const [uR, mmR, mR] = await Promise.all([
      pool.query('SELECT id, nombre, sexo, role, foto_url FROM users'),
      pool.query("SELECT mm.user_id, mm.funcion, mm.es_lider FROM ministry_members mm JOIN ministries m ON m.id = mm.ministry_id WHERE m.slug = $1", [slug]),
      pool.query("SELECT director_user_id FROM ministries WHERE slug = $1 AND director_user_id IS NOT NULL", [slug])
    ]);
    users = uR.rows;
    minMembers = mmR.rows;
    directorIds = mR.rows.map(r => r.director_user_id).filter(Boolean);
  } else {
    const db = loadLocal();
    users = db.users;
    const min = db.ministries.find(m => m.slug === slug);
    if (min) {
      minMembers = db.ministry_members.filter(mm => mm.ministry_id === min.id);
      if (min.director_user_id) directorIds = [min.director_user_id];
    }
  }

  const allowedIds = new Set(minMembers.map(mm => mm.user_id));
  directorIds.forEach(id => allowedIds.add(id));
  const mmMap = new Map(minMembers.map(mm => [mm.user_id, mm]));

  return users
    .filter(u => allowedIds.has(u.id))
    .map(u => {
      const mm = mmMap.get(u.id);
      return {
        id: u.id,
        nombre: u.nombre,
        sexo: inferSexo(u.nombre, u.sexo),
        fotoUrl: u.foto_url || null,
        funcion: mm ? (mm.funcion || '') : (directorIds.includes(u.id) ? 'Director / Líder' : ''),
        esLider: Boolean((mm && mm.es_lider) || directorIds.includes(u.id))
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
}

async function getWeeklyRehearsals(weekDate, rawSlug = 'adoracion') {
  const semanaInicio = getMondayISO(weekDate);
  const slug = normRehearsalSlug(rawSlug);
  let teamMembers = [];
  let rehearsals = [];

  teamMembers = await getMinistryMembersBySlug(slug);
  if (hasPostgres) {
    const rhR = await pool.query(
      "SELECT id, user_id, semana_inicio, fecha, nota, COALESCE(ministry_slug, 'adoracion') as ministry_slug, created_at FROM worship_rehearsals WHERE semana_inicio = $1 AND COALESCE(ministry_slug, 'adoracion') = $2 ORDER BY fecha DESC",
      [semanaInicio, slug]
    );
    rehearsals = rhR.rows;
  } else {
    const db = loadLocal();
    rehearsals = db.worship_rehearsals.filter(r => normDate(r.semana_inicio) === semanaInicio && (r.ministry_slug || 'adoracion') === slug);
  }

  const team = teamMembers
    .map(u => {
      const userLogs = rehearsals.filter(r => r.user_id === u.id).map(r => ({ id: r.id, fecha: normDate(r.fecha), nota: r.nota || '' }));
      return {
        userId: u.id,
        nombre: u.nombre,
        sexo: u.sexo,
        fotoUrl: u.fotoUrl || null,
        funcion: u.funcion || '',
        esLider: u.esLider,
        ensayoCumplido: userLogs.length > 0,
        cantidad: userLogs.length,
        registros: userLogs
      };
    })
    .sort((a, b) => Number(b.ensayoCumplido) - Number(a.ensayoCumplido) || a.nombre.localeCompare(b.nombre));

  return { semanaInicio, ministrySlug: slug, team };
}

async function logRehearsal(userId, fechaInput, nota, rawSlug = 'adoracion') {
  const fecha = fechaInput || new Date().toISOString().slice(0, 10);
  const semanaInicio = getMondayISO(fecha);
  const ministrySlug = ALLOWED_REHEARSAL_SLUGS.includes(normRehearsalSlug(rawSlug)) ? normRehearsalSlug(rawSlug) : 'adoracion';
  const id = 'rh_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  if (hasPostgres) {
    await pool.query(
      'INSERT INTO worship_rehearsals (id, user_id, semana_inicio, fecha, nota, ministry_slug) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, userId, semanaInicio, fecha, (nota || '').trim(), ministrySlug]
    );
  } else {
    const db = loadLocal();
    db.worship_rehearsals.push({ id, user_id: userId, semana_inicio: semanaInicio, fecha, nota: (nota || '').trim(), ministry_slug: ministrySlug, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return { id, userId, semanaInicio, fecha, ministrySlug };
}

// ==========================================================================
// FECHAS PROGRAMADAS DE ENSAYO (Recordatorios automáticos 24h y 2h antes)
// ==========================================================================
function mapRehearsalSchedule(r) {
  return {
    id: r.id,
    ministrySlug: r.ministry_slug || 'adoracion',
    fecha: normDate(r.fecha),
    hora: String(r.hora || '19:00').slice(0, 5),
    titulo: r.titulo || 'Ensayo general',
    lugar: r.lugar || 'Templo IFDP · Las Heras 460',
    notas: r.notas || '',
    recordatorio24hEnviado: Boolean(r.recordatorio_24h_enviado),
    recordatorio2hEnviado: Boolean(r.recordatorio_2h_enviado),
    createdBy: r.created_by || null,
    createdAt: r.created_at
  };
}

function getSantiagoNowParts() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date());
  const get = t => (parts.find(p => p.type === t) || {}).value;
  const hh = Number(get('hour')) === 24 ? 0 : Number(get('hour'));
  return {
    dateStr: `${get('year')}-${get('month')}-${get('day')}`,
    minutesOfDay: hh * 60 + Number(get('minute'))
  };
}

function minutesUntilSantiagoDateTime(fechaIso, horaStr) {
  const nowP = getSantiagoNowParts();
  const [ny, nm, nd] = nowP.dateStr.split('-').map(Number);
  const [ty, tm, td] = String(fechaIso || '').slice(0, 10).split('-').map(Number);
  const [th, tmin] = String(horaStr || '19:00').split(':').map(x => parseInt(x, 10) || 0);
  if (!ty || !tm || !td) return -999999;
  const nowUtc = Date.UTC(ny, nm - 1, nd, 0, nowP.minutesOfDay);
  const tgtUtc = Date.UTC(ty, tm - 1, td, th, tmin);
  return Math.round((tgtUtc - nowUtc) / 60000);
}

async function listRehearsalSchedules({ ministrySlug, includePast = false } = {}) {
  let rows = [];
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM rehearsal_schedules ORDER BY fecha ASC, hora ASC');
    rows = r.rows;
  } else {
    const db = loadLocal();
    rows = (db.rehearsal_schedules || []).slice().sort((a, b) => (normDate(a.fecha) + ' ' + a.hora).localeCompare(normDate(b.fecha) + ' ' + b.hora));
  }
  let mapped = rows.map(mapRehearsalSchedule);
  if (ministrySlug && ALLOWED_REHEARSAL_SLUGS.includes(normRehearsalSlug(ministrySlug))) {
    const slug = normRehearsalSlug(ministrySlug);
    mapped = mapped.filter(x => x.ministrySlug === slug);
  }
  if (!includePast) {
    mapped = mapped.filter(x => minutesUntilSantiagoDateTime(x.fecha, x.hora) >= -180);
  }
  return mapped;
}

async function createRehearsalSchedule(data, createdBy = null) {
  const rawSlug = normRehearsalSlug(data.ministrySlug || data.ministry || 'adoracion');
  const ministrySlug = ALLOWED_REHEARSAL_SLUGS.includes(rawSlug) ? rawSlug : 'adoracion';
  const fecha = normDate(data.fecha);
  const horaMatch = String(data.hora || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Fecha inválida (usa formato AAAA-MM-DD).');
  if (!horaMatch) throw new Error('Hora inválida (usa formato HH:MM).');
  const hh = Math.max(0, Math.min(23, parseInt(horaMatch[1], 10)));
  const mm = Math.max(0, Math.min(59, parseInt(horaMatch[2], 10)));
  const hora = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const id = 'rs_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const row = {
    id,
    ministry_slug: ministrySlug,
    fecha,
    hora,
    titulo: String(data.titulo || 'Ensayo general').trim().slice(0, 180) || 'Ensayo general',
    lugar: String(data.lugar || 'Templo IFDP · Las Heras 460').trim().slice(0, 180) || 'Templo IFDP · Las Heras 460',
    notas: String(data.notas || '').trim().slice(0, 600),
    recordatorio_24h_enviado: false,
    recordatorio_2h_enviado: false,
    created_by: createdBy,
    created_at: new Date().toISOString()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO rehearsal_schedules (id, ministry_slug, fecha, hora, titulo, lugar, notas, recordatorio_24h_enviado, recordatorio_2h_enviado, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,FALSE,FALSE,$8)`,
      [row.id, row.ministry_slug, row.fecha, row.hora, row.titulo, row.lugar, row.notas, row.created_by]
    );
  } else {
    const db = loadLocal();
    if (!db.rehearsal_schedules) db.rehearsal_schedules = [];
    db.rehearsal_schedules.push(row);
    saveLocal(db);
  }
  return mapRehearsalSchedule(row);
}

async function getRehearsalScheduleById(id) {
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM rehearsal_schedules WHERE id = $1', [id]);
    return r.rows.length ? mapRehearsalSchedule(r.rows[0]) : null;
  }
  const db = loadLocal();
  const found = (db.rehearsal_schedules || []).find(x => x.id === id);
  return found ? mapRehearsalSchedule(found) : null;
}

async function markRehearsalReminderSent(id, field) {
  const col = field === '2h' ? 'recordatorio_2h_enviado' : 'recordatorio_24h_enviado';
  if (hasPostgres) {
    await pool.query(`UPDATE rehearsal_schedules SET ${col} = TRUE WHERE id = $1`, [id]);
  } else {
    const db = loadLocal();
    const rec = (db.rehearsal_schedules || []).find(x => x.id === id);
    if (rec) { rec[col] = true; saveLocal(db); }
  }
}

async function deleteRehearsalSchedule(id) {
  if (hasPostgres) {
    await pool.query('DELETE FROM rehearsal_schedules WHERE id = $1', [id]);
  } else {
    const db = loadLocal();
    db.rehearsal_schedules = (db.rehearsal_schedules || []).filter(x => x.id !== id);
    saveLocal(db);
  }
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

  // Balance mensual (Ingresos vs Egresos)
  const monthNames = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
  const monthMap = new Map();
  for (const t of transactions) {
    const ym = (t.fecha || '').slice(0, 7);
    if (!ym || ym.length !== 7) continue;
    if (!monthMap.has(ym)) monthMap.set(ym, { month: ym, ingresos: 0, egresos: 0 });
    const row = monthMap.get(ym);
    if (t.tipo === 'egreso') row.egresos += t.monto;
    else row.ingresos += t.monto;
  }
  const monthlyBalance = Array.from(monthMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(m => {
      const [y, mm] = m.month.split('-');
      return {
        month: m.month,
        label: `${monthNames[Number(mm) - 1] || mm} ${y}`,
        ingresos: m.ingresos,
        egresos: m.egresos,
        saldo: m.ingresos - m.egresos
      };
    });

  const proyectosIng = ingresos.filter(t => t.projectId).reduce((s, t) => s + t.monto, 0);
  const proyectosEgr = egresos.filter(t => t.projectId).reduce((s, t) => s + t.monto, 0);

  // Análisis confidencial por persona (SOLO expuesto tras middleware authFinance)
  const personMap = new Map();
  for (const t of ingresos) {
    let rawName = t.userNombre || '';
    let descName = '';
    if (t.descripcion) {
      const m = t.descripcion.match(/(?:Diezmo 2026|Aporte Proyecto Aislación|Ofrenda Especial)\s*·\s*(.+)$/i);
      if (m && m[1]) descName = m[1].trim();
    }
    if (!rawName) rawName = descName;
    if (!rawName && !t.userId) continue; // Ofrendas generales anónimas no van al ranking por persona
    // Resolver por userId primero; si no, unificar por alias canónico / coincidencia segura en users
    let resolvedUid = t.userId || resolveDonorUserId(rawName, users);
    const canon = canonicalizeDonor(rawName);
    const normKey = resolvedUid ? ('u:' + resolvedUid) : ('n:' + canon);
    const displayNombre = resolvedUid ? (userMap.get(resolvedUid) || rawName) : rawName;
    if (!personMap.has(normKey)) {
      personMap.set(normKey, {
        key: normKey,
        userId: resolvedUid || null,
        nombre: displayNombre || 'Hermano',
        totalDiezmos: 0,
        totalOfrendas: 0,
        totalProyectos: 0,
        totalGeneral: 0,
        cantidadMovimientos: 0,
        ultimoAporteFecha: '',
        movimientos: []
      });
    }
    const p = personMap.get(normKey);
    if (t.categoria === 'diezmo') p.totalDiezmos += t.monto;
    else if (t.projectId || t.categoria === 'proyecto') p.totalProyectos += t.monto;
    else p.totalOfrendas += t.monto;
    p.totalGeneral += t.monto;
    p.cantidadMovimientos += 1;
    if (!p.ultimoAporteFecha || (t.fecha && t.fecha > p.ultimoAporteFecha)) p.ultimoAporteFecha = t.fecha;
    p.movimientos.push({ id: t.id, fecha: t.fecha, categoria: t.categoria, monto: t.monto, descripcion: t.descripcion });
  }
  const memberAnalysis = Array.from(personMap.values())
    .map(p => ({
      ...p,
      promedioAporte: p.cantidadMovimientos ? Math.round(p.totalGeneral / p.cantidadMovimientos) : 0,
      movimientos: p.movimientos.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''))
    }))
    .sort((a, b) => b.totalGeneral - a.totalGeneral);

  let cafeteriaSummary = { totalVentas: 0, totalCompras: 0, ingresosExtras: 0, egresosExtras: 0, ingresos: 0, egresos: 0, saldo: 0 };
  try {
    const cafOv = await getCafeteriaOverview();
    cafeteriaSummary = cafOv.summary;
  } catch (_) {}

  return {
    summary: {
      totalIngresos,
      totalEgresos,
      saldo: totalIngresos - totalEgresos,
      totalDiezmos: diezmos.reduce((s, t) => s + t.monto, 0),
      totalOfrendas: ofrendas.reduce((s, t) => s + t.monto, 0),
      totalCafeteria: cafeteria.reduce((s, t) => s + t.monto, 0),
      totalOfrendasEspeciales: especiales.reduce((s, t) => s + t.monto, 0),
      totalProyectosIngresos: proyectosIng,
      totalProyectosEgresos: proyectosEgr,
      promedioOfrenda: avg(ofrendas),
      promedioDiezmo: avg(diezmos)
    },
    cafeteriaSummary,
    monthlyBalance,
    memberAnalysis,
    projects: projectSummaries,
    transactions
  };
}

// ==========================================================================
// CAFETERÍA DULCE PAZ (Interconectada con Finanzas IFDP · authFinance)
// ==========================================================================
async function getCafeteriaOverview() {
  let products = [], sales = [], purchases = [], extras = [];
  if (hasPostgres) {
    const [pR, sR, bR, eR] = await Promise.all([
      pool.query('SELECT * FROM cafeteria_products WHERE activo = TRUE ORDER BY nombre ASC'),
      pool.query('SELECT * FROM cafeteria_sales ORDER BY fecha DESC, created_at DESC'),
      pool.query('SELECT * FROM cafeteria_purchases ORDER BY fecha DESC, created_at DESC'),
      pool.query('SELECT * FROM cafeteria_extras ORDER BY fecha DESC, created_at DESC')
    ]);
    products = pR.rows; sales = sR.rows; purchases = bR.rows; extras = eR.rows;
  } else {
    const db = loadLocal();
    const cafPath = path.join(__dirname, 'seed_cafeteria_2026.json');
    if (db.cafeteria_products.length === 0 && fs.existsSync(cafPath)) {
      const caf = JSON.parse(fs.readFileSync(cafPath, 'utf8'));
      db.cafeteria_products = caf.products || [];
      db.cafeteria_sales = caf.sales || [];
      db.cafeteria_purchases = caf.purchases || [];
      db.cafeteria_extras = caf.extras || [];
      saveLocal(db);
    }
    products = db.cafeteria_products.filter(p => p.activo !== false);
    sales = db.cafeteria_sales.slice().sort((a, b) => normDate(b.fecha).localeCompare(normDate(a.fecha)));
    purchases = db.cafeteria_purchases.slice().sort((a, b) => normDate(b.fecha).localeCompare(normDate(a.fecha)));
    extras = db.cafeteria_extras.slice().sort((a, b) => normDate(b.fecha).localeCompare(normDate(a.fecha)));
  }

  const normSales = sales.map(s => ({
    id: s.id, fecha: normDate(s.fecha), producto: s.producto,
    cantidad: Number(s.cantidad || 0), valorUnitario: Number(s.valor_unitario || 0),
    valorTotal: Number(s.valor_total || 0), medioPago: s.medio_pago || 'EFECTIVO', notas: s.notas || ''
  }));
  const normPurchases = purchases.map(b => ({
    id: b.id, fecha: normDate(b.fecha), producto: b.producto,
    cantidadPacks: Number(b.cantidad_packs || 0), cantidadPorPack: Number(b.cantidad_por_pack || 0),
    valorPack: Number(b.valor_pack || 0), montoTotal: Number(b.monto_total || 0),
    cantidadProducto: Number(b.cantidad_producto || 0), numeroBoleta: b.numero_boleta || '',
    medioPago: b.medio_pago || 'EFECTIVO'
  }));
  const normExtras = extras.map(e => ({
    id: e.id, fecha: normDate(e.fecha), tipo: e.tipo, concepto: e.concepto,
    monto: Number(e.monto || 0), linkedFinanceTxId: e.linked_finance_tx_id || null
  }));

  const totalVentas = normSales.reduce((s, x) => s + x.valorTotal, 0);
  const totalCompras = normPurchases.reduce((s, x) => s + x.montoTotal, 0);
  const ingresosExtras = normExtras.filter(e => e.tipo === 'ingreso').reduce((s, x) => s + x.monto, 0);
  const egresosExtras = normExtras.filter(e => e.tipo === 'egreso').reduce((s, x) => s + x.monto, 0);
  const ingresos = totalVentas + ingresosExtras;
  const egresos = totalCompras + egresosExtras;

  // Stock dinámico por producto (Comprado - Vendido) como en DETALLE VENTAS!H2:K19
  const stockNames = new Set(products.map(p => p.nombre.toUpperCase()));
  normSales.forEach(s => stockNames.add(String(s.producto || '').toUpperCase()));
  normPurchases.forEach(b => stockNames.add(String(b.producto || '').toUpperCase()));

  const inventory = Array.from(stockNames).sort().map(nom => {
    const prod = products.find(p => p.nombre.toUpperCase() === nom);
    const vendida = normSales.filter(s => s.producto.toUpperCase() === nom).reduce((sum, s) => sum + s.cantidad, 0);
    const comprada = normPurchases.filter(b => b.producto.toUpperCase() === nom).reduce((sum, b) => sum + b.cantidadProducto, 0);
    const ingresoProd = normSales.filter(s => s.producto.toUpperCase() === nom).reduce((sum, s) => sum + s.valorTotal, 0);
    const pCompra = Number(prod?.precio_compra || 0);
    const pVenta = Number(prod?.precio_venta || 0);
    const ganancia = pVenta > 0 ? pVenta - pCompra : 0;
    // Fórmula única y consistente con Compras y Precios: % de ganancia sobre el costo unitario
    const gananciaPct = pCompra > 0 ? Math.round(((pVenta - pCompra) / pCompra) * 1000) / 10 : 0;
    return {
      id: prod?.id || null,
      nombre: nom,
      categoria: prod?.categoria || 'Otros',
      proveedor: prod?.proveedor || '',
      precioCompra: pCompra,
      precioVenta: pVenta,
      gananciaUnit: ganancia,
      gananciaPct,
      margenPct: gananciaPct,
      vendida,
      comprada,
      saldo: comprada - vendida,
      ingresoProd
    };
  }).filter(it => it.nombre === 'GALLETAS' || it.saldo !== 0);

  // Filtrar catálogo activo de productos para selectores (sin stock 0 salvo GALLETAS)
  const activeInvNames = new Set(inventory.map(it => it.nombre));
  const activeProducts = products.filter(p => activeInvNames.has(String(p.nombre || '').toUpperCase()));
  const categories = Array.from(new Set(activeProducts.map(p => (p.categoria || 'Otros').trim()).filter(Boolean))).sort();

  const topSelling = inventory
    .filter(it => it.vendida > 0)
    .sort((a, b) => b.ingresoProd - a.ingresoProd)
    .slice(0, 6);

  const stockAlerts = inventory
    .filter(it => it.saldo < 0 || (it.saldo > 0 && it.saldo <= 5) || it.nombre === 'GALLETAS')
    .sort((a, b) => a.saldo - b.saldo);

  const stockUnits = inventory.filter(it => it.saldo > 0).reduce((s, it) => s + it.saldo, 0);
  const stockValueVenta = inventory.filter(it => it.saldo > 0).reduce((s, it) => s + it.saldo * it.precioVenta, 0);

  return {
    summary: {
      totalVentas, totalCompras, ingresosExtras, egresosExtras,
      ingresos, egresos, saldo: ingresos - egresos,
      unidadesVendidas: normSales.reduce((s, x) => s + x.cantidad, 0),
      unidadesCompradas: normPurchases.reduce((s, x) => s + x.cantidadProducto, 0),
      stockUnits,
      stockValueVenta,
      productosActivos: inventory.length
    },
    categories,
    products: activeProducts.map(p => {
      const pc = Number(p.precio_compra || 0);
      const pv = Number(p.precio_venta || 0);
      return {
        id: p.id, nombre: p.nombre, categoria: p.categoria || 'Otros',
        precioCompra: pc, precioVenta: pv,
        gananciaPct: pc > 0 ? Math.round(((pv - pc) / pc) * 1000) / 10 : 0,
        proveedor: p.proveedor || ''
      };
    }),
    inventory,
    topSelling,
    stockAlerts,
    sales: normSales,
    purchases: normPurchases,
    extras: normExtras
  };
}

async function deleteCafeteriaProduct(id) {
  if (hasPostgres) await pool.query('UPDATE cafeteria_products SET activo = FALSE WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    const p = db.cafeteria_products.find(x => x.id === id);
    if (p) p.activo = false;
    saveLocal(db);
  }
}

// Vista estrictamente restringida para POS de Cafetería Dulce Paz (Meredith Valdenegro)
// NO expone ingresos totales, egresos, saldo de caja, costos unitarios ni ganancias.
async function getCafeteriaPosOverview() {
  const full = await getCafeteriaOverview();
  return {
    categories: full.categories,
    inventory: full.inventory.map(it => ({
      id: it.id,
      nombre: it.nombre,
      categoria: it.categoria,
      precioVenta: it.precioVenta,
      comprada: it.comprada,
      vendida: it.vendida,
      saldo: it.saldo
    })),
    products: full.products.map(p => ({
      id: p.id,
      nombre: p.nombre,
      categoria: p.categoria,
      precioVenta: p.precioVenta
    })),
    sales: full.sales.map(s => ({
      id: s.id,
      fecha: s.fecha,
      producto: s.producto,
      cantidad: s.cantidad,
      valorUnitario: s.valorUnitario,
      valorTotal: s.valorTotal
    }))
  };
}

async function addCafeteriaSale(data, createdBy) {
  const id = 'cv_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const fecha = data.fecha || new Date().toISOString().slice(0, 10);
  const producto = String(data.producto || '').trim().toUpperCase();
  const cantidad = Math.max(1, parseInt(data.cantidad, 10) || 1);
  const valorUnitario = Math.max(0, parseInt(data.valorUnitario, 10) || 0);
  const valorTotal = cantidad * valorUnitario;
  const medioPago = String(data.medioPago || 'EFECTIVO').toUpperCase();
  const notas = String(data.notas || '').trim();
  // Cafetería Dulce Paz es un fondo completamente independiente: nunca se mezcla con finance_transactions.
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO cafeteria_sales (id, fecha, producto, cantidad, valor_unitario, valor_total, medio_pago, notas, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, fecha, producto, cantidad, valorUnitario, valorTotal, medioPago, notas, createdBy || null]
    );
  } else {
    const db = loadLocal();
    db.cafeteria_sales.push({ id, fecha, producto, cantidad, valor_unitario: valorUnitario, valor_total: valorTotal, medio_pago: medioPago, notas, created_by: createdBy || null });
    saveLocal(db);
  }
  return { id, fecha, producto, cantidad, valorUnitario, valorTotal };
}

async function deleteCafeteriaSale(id) {
  if (hasPostgres) await pool.query('DELETE FROM cafeteria_sales WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.cafeteria_sales = db.cafeteria_sales.filter(s => s.id !== id);
    saveLocal(db);
  }
}

async function addCafeteriaPurchase(data, createdBy) {
  const id = 'cc_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const fecha = data.fecha || new Date().toISOString().slice(0, 10);
  const producto = String(data.producto || '').trim().toUpperCase();
  const cantidadPacks = Math.max(1, parseInt(data.cantidadPacks, 10) || 1);
  const cantidadPorPack = Math.max(0, parseInt(data.cantidadPorPack, 10) || 1);
  const valorPack = Math.max(0, parseInt(data.valorPack, 10) || 0);
  const montoTotal = cantidadPacks * valorPack;
  const cantidadProducto = cantidadPacks * cantidadPorPack;
  const numeroBoleta = String(data.numeroBoleta || '').trim();
  const medioPago = String(data.medioPago || 'EFECTIVO').toUpperCase();
  const unitCost = cantidadPorPack > 0 ? Math.round(valorPack / cantidadPorPack) : 0;
  const isNewProduct = Boolean(data.isNewProduct);
  const updatePrice = Boolean(data.updatePrice);
  const categoria = String(data.categoria || '').trim() || 'Otros';
  const precioVenta = (data.precioVenta !== undefined && data.precioVenta !== null && data.precioVenta !== '')
    ? Math.max(0, parseInt(data.precioVenta, 10) || 0)
    : null;

  if (hasPostgres) {
    await pool.query(
      `INSERT INTO cafeteria_purchases (id, fecha, producto, cantidad_packs, cantidad_por_pack, valor_pack, monto_total, cantidad_producto, numero_boleta, medio_pago, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, fecha, producto, cantidadPacks, cantidadPorPack, valorPack, montoTotal, cantidadProducto, numeroBoleta, medioPago, createdBy || null]
    );
    const exR = await pool.query('SELECT * FROM cafeteria_products WHERE UPPER(nombre) = UPPER($1) LIMIT 1', [producto]);
    if (exR.rows.length === 0) {
      const pid = 'cp_' + producto.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      await pool.query(
        `INSERT INTO cafeteria_products (id, nombre, categoria, precio_compra, precio_venta, proveedor, activo)
         VALUES ($1,$2,$3,$4,$5,'',TRUE)
         ON CONFLICT (nombre) DO UPDATE SET categoria=EXCLUDED.categoria, precio_compra=EXCLUDED.precio_compra, precio_venta=EXCLUDED.precio_venta, activo=TRUE`,
        [pid, producto, categoria, unitCost, precioVenta !== null ? precioVenta : 0]
      );
    } else if (isNewProduct || updatePrice) {
      const cur = exR.rows[0];
      await pool.query(
        `UPDATE cafeteria_products SET activo=TRUE, categoria=$1, precio_compra=$2, precio_venta=$3 WHERE id=$4`,
        [data.categoria ? categoria : cur.categoria, unitCost > 0 ? unitCost : cur.precio_compra, precioVenta !== null ? precioVenta : cur.precio_venta, cur.id]
      );
    } else if (exR.rows[0].activo === false) {
      await pool.query('UPDATE cafeteria_products SET activo=TRUE WHERE id=$1', [exR.rows[0].id]);
    }
  } else {
    const db = loadLocal();
    db.cafeteria_purchases.push({ id, fecha, producto, cantidad_packs: cantidadPacks, cantidad_por_pack: cantidadPorPack, valor_pack: valorPack, monto_total: montoTotal, cantidad_producto: cantidadProducto, numero_boleta: numeroBoleta, medio_pago: medioPago, created_by: createdBy || null });
    const ex = db.cafeteria_products.find(p => p.nombre.toUpperCase() === producto);
    if (!ex) {
      db.cafeteria_products.push({ id: 'cp_' + producto.toLowerCase().replace(/[^a-z0-9]+/g, '_'), nombre: producto, categoria, precio_compra: unitCost, precio_venta: precioVenta !== null ? precioVenta : 0, proveedor: '', activo: true });
    } else {
      ex.activo = true;
      if (isNewProduct || updatePrice) {
        if (data.categoria) ex.categoria = categoria;
        if (unitCost > 0) ex.precio_compra = unitCost;
        if (precioVenta !== null) ex.precio_venta = precioVenta;
      }
    }
    saveLocal(db);
  }
  return { id, fecha, producto, montoTotal, cantidadProducto, unitCost, precioVenta };
}

async function deleteCafeteriaPurchase(id) {
  if (hasPostgres) await pool.query('DELETE FROM cafeteria_purchases WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.cafeteria_purchases = db.cafeteria_purchases.filter(b => b.id !== id);
    saveLocal(db);
  }
}

async function addCafeteriaExtra(data, createdBy) {
  const id = 'ce_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const fecha = data.fecha || new Date().toISOString().slice(0, 10);
  const tipo = data.tipo === 'ingreso' ? 'ingreso' : 'egreso';
  const concepto = String(data.concepto || '').trim().toUpperCase();
  const monto = Math.max(0, parseInt(data.monto, 10) || 0);
  // Fondo de Cafetería completamente independiente de Finanzas Generales (nunca se entrelazan).
  const linkedFinanceTxId = null;

  if (hasPostgres) {
    await pool.query(
      `INSERT INTO cafeteria_extras (id, fecha, tipo, concepto, monto, linked_finance_tx_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, fecha, tipo, concepto, monto, linkedFinanceTxId, createdBy || null]
    );
  } else {
    const db = loadLocal();
    db.cafeteria_extras.push({ id, fecha, tipo, concepto, monto, linked_finance_tx_id: linkedFinanceTxId, created_by: createdBy || null });
    saveLocal(db);
  }
  return { id, fecha, tipo, concepto, monto, linkedFinanceTxId };
}

async function deleteCafeteriaExtra(id) {
  if (hasPostgres) {
    const r = await pool.query('SELECT linked_finance_tx_id FROM cafeteria_extras WHERE id = $1', [id]);
    const linked = r.rows[0]?.linked_finance_tx_id;
    await pool.query('DELETE FROM cafeteria_extras WHERE id = $1', [id]);
    if (linked) await deleteFinanceTransaction(linked);
  } else {
    const db = loadLocal();
    const row = db.cafeteria_extras.find(e => e.id === id);
    db.cafeteria_extras = db.cafeteria_extras.filter(e => e.id !== id);
    saveLocal(db);
    if (row?.linked_finance_tx_id) await deleteFinanceTransaction(row.linked_finance_tx_id);
  }
}

async function upsertCafeteriaProduct(data) {
  const nombre = String(data.nombre || '').trim().toUpperCase();
  const categoria = String(data.categoria || 'Otros').trim();
  const precioCompra = Math.max(0, parseInt(data.precioCompra, 10) || 0);
  const precioVenta = Math.max(0, parseInt(data.precioVenta, 10) || 0);
  const proveedor = String(data.proveedor || '').trim();
  const id = data.id || ('cp_' + nombre.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO cafeteria_products (id, nombre, categoria, precio_compra, precio_venta, proveedor, activo)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE)
       ON CONFLICT (nombre) DO UPDATE SET categoria=EXCLUDED.categoria, precio_compra=EXCLUDED.precio_compra, precio_venta=EXCLUDED.precio_venta, proveedor=EXCLUDED.proveedor, activo=TRUE`,
      [id, nombre, categoria, precioCompra, precioVenta, proveedor]
    );
  } else {
    const db = loadLocal();
    const ex = db.cafeteria_products.find(p => p.nombre.toUpperCase() === nombre);
    if (ex) { ex.categoria = categoria; ex.precio_compra = precioCompra; ex.precio_venta = precioVenta; ex.proveedor = proveedor; ex.activo = true; }
    else db.cafeteria_products.push({ id, nombre, categoria, precio_compra: precioCompra, precio_venta: precioVenta, proveedor, activo: true });
    saveLocal(db);
  }
  return { id, nombre, categoria, precioCompra, precioVenta, proveedor };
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
    // Sincronizar al director también dentro de ministry_members para conteo exacto y etiquetas en Hermandad
    if (directorUserId) {
      const id = 'mm_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
      await pool.query(
        `INSERT INTO ministry_members (id, ministry_id, user_id, funcion, es_lider)
         VALUES ($1,$2,$3,'Director / Líder',TRUE)
         ON CONFLICT (ministry_id, user_id) DO UPDATE SET es_lider = TRUE`,
        [id, ministryId, directorUserId]
      ).catch(() => {});
    }
  } else {
    const db = loadLocal();
    const m = db.ministries.find(x => x.id === ministryId);
    if (m) {
      m.director_user_id = directorUserId || null;
      if (directorUserId) {
        const ex = db.ministry_members.find(mm => mm.ministry_id === ministryId && mm.user_id === directorUserId);
        if (ex) ex.es_lider = true;
        else db.ministry_members.push({ id: 'mm_' + Date.now(), ministry_id: ministryId, user_id: directorUserId, funcion: 'Director / Líder', es_lider: true });
      }
      saveLocal(db);
    }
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

async function createMinistry(data) {
  const id = 'min_' + Date.now() + '_' + Math.floor(Math.random() * 100);
  const slug = (data.slug || data.nombre || id).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || id;
  const row = {
    id,
    nombre: (data.nombre || '').trim(),
    slug: slug + '-' + Math.floor(Math.random() * 99),
    color: data.color || '#0284C7',
    descripcion: (data.descripcion || '').trim(),
    director_user_id: data.directorUserId || null,
    parent_id: data.parentId || 'min_dir',
    pos_x: Math.round(Number(data.posX) || 320),
    pos_y: Math.round(Number(data.posY) || 480)
  };
  if (hasPostgres) {
    await pool.query(
      'INSERT INTO ministries (id, nombre, slug, color, descripcion, director_user_id, parent_id, pos_x, pos_y) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [row.id, row.nombre, row.slug, row.color, row.descripcion, row.director_user_id, row.parent_id, row.pos_x, row.pos_y]
    );
  } else {
    const db = loadLocal();
    db.ministries.push({ ...row, created_at: new Date().toISOString() });
    saveLocal(db);
  }
  return row;
}

async function deleteMinistry(id) {
  if (id === 'min_dir') throw new Error('No se puede eliminar la autoridad principal.');
  if (hasPostgres) await pool.query('DELETE FROM ministries WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.ministries = db.ministries.filter(m => m.id !== id);
    db.ministry_members = db.ministry_members.filter(mm => mm.ministry_id !== id);
    saveLocal(db);
  }
}

async function getMinistryMessages(slugOrId) {
  let ministry = null;
  let rows = [];
  let replies = [];
  let users = [];
  if (hasPostgres) {
    const mR = await pool.query('SELECT * FROM ministries WHERE id = $1 OR slug = $1 LIMIT 1', [slugOrId]);
    if (mR.rows.length === 0) return { ministry: null, messages: [] };
    ministry = mR.rows[0];
    const [msgR, repR, uR] = await Promise.all([
      pool.query('SELECT * FROM ministry_messages WHERE ministry_id = $1 ORDER BY created_at DESC LIMIT 40', [ministry.id]),
      pool.query('SELECT * FROM ministry_message_replies ORDER BY created_at ASC'),
      pool.query('SELECT id, nombre, role FROM users')
    ]);
    rows = msgR.rows; replies = repR.rows; users = uR.rows;
  } else {
    const db = loadLocal();
    if (!db.ministry_message_replies) db.ministry_message_replies = [];
    ministry = db.ministries.find(m => m.id === slugOrId || m.slug === slugOrId);
    if (!ministry) return { ministry: null, messages: [] };
    rows = db.ministry_messages.filter(x => x.ministry_id === ministry.id).slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 40);
    replies = db.ministry_message_replies;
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
      createdAt: r.created_at,
      replies: replies.filter(rp => rp.message_id === r.id).map(rp => ({
        id: rp.id,
        senderId: rp.sender_id,
        senderNombre: uMap.get(rp.sender_id) || 'Hermano',
        mensaje: rp.mensaje,
        createdAt: rp.created_at
      }))
    }))
  };
}

async function addMinistryMessageReply(messageId, senderId, mensaje) {
  const id = 'mrep_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const created_at = new Date().toISOString();
  if (hasPostgres) {
    await pool.query('INSERT INTO ministry_message_replies (id, message_id, sender_id, mensaje) VALUES ($1,$2,$3,$4)', [id, messageId, senderId, mensaje.trim()]);
  } else {
    const db = loadLocal();
    if (!db.ministry_message_replies) db.ministry_message_replies = [];
    db.ministry_message_replies.push({ id, message_id: messageId, sender_id: senderId, mensaje: mensaje.trim(), created_at });
    saveLocal(db);
  }
  return { id, messageId, senderId, mensaje: mensaje.trim(), createdAt: created_at };
}

// ==========================================================================
// CHATS Y NOTIFICACIONES (SOLO ADMINISTRADORES Y LÍDERES INICIAN CHATS)
// ==========================================================================
function isLeaderOrAdmin(user) {
  if (!user) return false;
  const email = String(user.email || '').toLowerCase();
  return Boolean(
    user.role === 'admin' || user.isSuperAdmin || email === 'chris.rodval@gmail.com' ||
    user.role === 'paidagogo' ||
    user.permisoAdoracionLider || user.permisoDanzaLider ||
    user.permisoFinanzas || user.permisoCunaLider ||
    user.permisoEvangelismoLider || user.permisoSeguridadLider
  );
}

async function saveUserInboxNotification({ userId, titulo, mensaje, url = '/', tipo = 'aviso' }) {
  if (!userId) return;
  const id = 'un_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
  const created_at = new Date().toISOString();
  if (hasPostgres) {
    await pool.query(
      'INSERT INTO user_notifications (id, user_id, titulo, mensaje, url, tipo) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, userId, titulo, mensaje, url, tipo]
    ).catch(() => {});
  } else {
    const db = loadLocal();
    db.user_notifications.push({ id, user_id: userId, titulo, mensaje, url, tipo, leida: false, created_at });
    saveLocal(db);
  }
}

async function listMyNotifications(userId, limit = 40) {
  if (!userId) return [];
  let rows = [];
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM user_notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', [userId, limit]);
    rows = r.rows;
  } else {
    const db = loadLocal();
    rows = db.user_notifications.filter(n => n.user_id === userId)
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .slice(0, limit);
  }
  return rows.map(n => ({
    id: n.id, titulo: n.titulo, mensaje: n.mensaje, url: n.url || '/', tipo: n.tipo || 'aviso', createdAt: n.created_at
  }));
}

function chatThreadKey(userA, userB) {
  return [String(userA), String(userB)].sort().join('__');
}

async function isChatThreadClosed(userA, userB) {
  const key = chatThreadKey(userA, userB);
  if (hasPostgres) {
    const r = await pool.query('SELECT thread_key FROM closed_chat_threads WHERE thread_key = $1', [key]);
    return r.rows.length > 0;
  }
  const db = loadLocal();
  return (db.closed_chat_threads || []).some(t => t.thread_key === key);
}

async function closeChatThread(userA, userB, closedBy) {
  const key = chatThreadKey(userA, userB);
  if (hasPostgres) {
    await pool.query(
      'INSERT INTO closed_chat_threads (thread_key, closed_by) VALUES ($1, $2) ON CONFLICT (thread_key) DO NOTHING',
      [key, closedBy || null]
    );
  } else {
    const db = loadLocal();
    if (!db.closed_chat_threads.some(t => t.thread_key === key)) {
      db.closed_chat_threads.push({ thread_key: key, closed_by: closedBy || null, closed_at: new Date().toISOString() });
      saveLocal(db);
    }
  }
  return { closed: true, threadKey: key };
}

async function getPrivateContactsForUser(user) {
  const canStart = isLeaderOrAdmin(user);
  let users = [];
  let existingPeerIds = new Set();
  let closedKeys = new Set();
  if (hasPostgres) {
    const [uR, tR, cR] = await Promise.all([
      pool.query('SELECT id, nombre, role, sexo, foto_url FROM users ORDER BY nombre ASC'),
      pool.query('SELECT DISTINCT sender_id, receiver_id FROM private_messages WHERE sender_id = $1 OR receiver_id = $1', [user.id]),
      pool.query('SELECT thread_key FROM closed_chat_threads')
    ]);
    users = uR.rows;
    tR.rows.forEach(r => {
      if (r.sender_id !== user.id) existingPeerIds.add(r.sender_id);
      if (r.receiver_id !== user.id) existingPeerIds.add(r.receiver_id);
    });
    cR.rows.forEach(r => closedKeys.add(r.thread_key));
  } else {
    const db = loadLocal();
    users = db.users.slice().sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
    (db.private_messages || []).forEach(r => {
      if (r.sender_id === user.id && r.receiver_id !== user.id) existingPeerIds.add(r.receiver_id);
      if (r.receiver_id === user.id && r.sender_id !== user.id) existingPeerIds.add(r.sender_id);
    });
    (db.closed_chat_threads || []).forEach(t => closedKeys.add(t.thread_key));
  }
  // Miembros regulares SOLO ven conversaciones ya iniciadas por un líder/admin
  const filtered = users.filter(u => u.id !== user.id && (canStart || existingPeerIds.has(u.id)));
  return filtered.map(u => ({
    id: u.id, nombre: u.nombre, role: u.role, sexo: inferSexo(u.nombre, u.sexo),
    fotoUrl: u.foto_url || null, hasThread: existingPeerIds.has(u.id),
    closed: closedKeys.has(chatThreadKey(user.id, u.id))
  }));
}

async function getPrivateMessages(userA, userB) {
  let rows = [];
  let users = [];
  if (hasPostgres) {
    const [mR, uR] = await Promise.all([
      pool.query(
        'SELECT * FROM private_messages WHERE (sender_id = $1 AND receiver_id = $2) OR (sender_id = $2 AND receiver_id = $1) ORDER BY created_at ASC LIMIT 100',
        [userA, userB]
      ),
      pool.query('SELECT id, nombre FROM users')
    ]);
    rows = mR.rows; users = uR.rows;
  } else {
    const db = loadLocal();
    if (!db.private_messages) db.private_messages = [];
    rows = db.private_messages.filter(m => (m.sender_id === userA && m.receiver_id === userB) || (m.sender_id === userB && m.receiver_id === userA))
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    users = db.users;
  }
  const uMap = new Map(users.map(u => [u.id, u.nombre]));
  return rows.map(r => ({
    id: r.id, senderId: r.sender_id, senderNombre: uMap.get(r.sender_id) || 'Usuario',
    receiverId: r.receiver_id, receiverNombre: uMap.get(r.receiver_id) || 'Usuario',
    mensaje: r.mensaje, createdAt: r.created_at
  }));
}

async function sendPrivateMessage(senderId, receiverId, mensaje, senderUser = null) {
  // Bloquear si el chat fue cerrado permanentemente por un líder/admin
  if (await isChatThreadClosed(senderId, receiverId)) {
    const err = new Error('Esta conversación fue cerrada por el líder y permanece solo como historial.');
    err.statusCode = 403;
    throw err;
  }
  // Si NO es líder ni admin, solo puede responder en un hilo ya existente
  if (senderUser && !isLeaderOrAdmin(senderUser)) {
    const existing = await getPrivateMessages(senderId, receiverId);
    if (!existing.length) {
      const err = new Error('Solo los administradores y líderes pueden iniciar un chat privado.');
      err.statusCode = 403;
      throw err;
    }
  }
  const id = 'pm_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const created_at = new Date().toISOString();
  const cleanMsg = mensaje.trim();
  if (hasPostgres) {
    await pool.query('INSERT INTO private_messages (id, sender_id, receiver_id, mensaje) VALUES ($1,$2,$3,$4)', [id, senderId, receiverId, cleanMsg]);
  } else {
    const db = loadLocal();
    if (!db.private_messages) db.private_messages = [];
    db.private_messages.push({ id, sender_id: senderId, receiver_id: receiverId, mensaje: cleanMsg, leido: false, created_at });
    saveLocal(db);
  }
  // Guardar también en la bandeja "Chats y Notificaciones" del destinatario + enviar Push
  const senderNom = (senderUser && senderUser.nombre) || 'Líder IFDP';
  await saveUserInboxNotification({
    userId: receiverId,
    titulo: `💬 Nuevo mensaje de ${senderNom}`,
    mensaje: cleanMsg,
    url: '/',
    tipo: 'chat'
  });
  sendBroadcastPush({
    titulo: `💬 Mensaje de ${senderNom}`,
    mensaje: cleanMsg.slice(0, 140),
    url: '/',
    targetScope: 'user',
    targetUserId: receiverId
  }).catch(() => {});
  return { id, senderId, receiverId, mensaje: cleanMsg, createdAt: created_at };
}

async function deleteNotificationLog(id) {
  if (hasPostgres) {
    await pool.query('DELETE FROM notification_logs WHERE id = $1', [id]);
  } else {
    const db = loadLocal();
    db.notification_logs = db.notification_logs.filter(l => l.id !== id);
    saveLocal(db);
  }
}

async function clearNotificationLogs() {
  if (hasPostgres) {
    await pool.query('DELETE FROM notification_logs');
  } else {
    const db = loadLocal();
    db.notification_logs = [];
    saveLocal(db);
  }
}

// ==========================================================================
// AUTOMATIZACIONES EDITABLES / CREABLES
// ==========================================================================
async function listAutomations() {
  if (hasPostgres) {
    return (await pool.query('SELECT * FROM notification_automations ORDER BY hora ASC, minuto ASC, nombre ASC')).rows;
  }
  const db = loadLocal();
  if (!db.notification_automations) db.notification_automations = [];
  return db.notification_automations.slice().sort((a, b) => (a.hora * 60 + a.minuto) - (b.hora * 60 + b.minuto));
}

async function upsertAutomation(data) {
  const id = data.id || ('auto_' + Date.now());
  const row = {
    id,
    nombre: (data.nombre || data.titulo || 'Automatización').trim(),
    titulo: (data.titulo || 'Iglesia Familias de Paz').trim(),
    mensaje: (data.mensaje || '').trim(),
    url: data.url || '/',
    target_scope: data.targetScope || data.target_scope || 'all',
    target_user_id: data.targetUserId || data.target_user_id || null,
    frecuencia: data.frecuencia || 'semanal',
    dia_semana: data.diaSemana || data.dia_semana || null,
    dia_mes: data.diaMes || data.dia_mes ? parseInt(data.diaMes || data.dia_mes, 10) : null,
    hora: Math.max(0, Math.min(23, parseInt(data.hora, 10) || 9)),
    minuto: Math.max(0, Math.min(59, parseInt(data.minuto, 10) || 0)),
    activa: data.activa !== false
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO notification_automations (id, nombre, titulo, mensaje, url, target_scope, target_user_id, frecuencia, dia_semana, dia_mes, hora, minuto, activa)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (id) DO UPDATE SET nombre=EXCLUDED.nombre, titulo=EXCLUDED.titulo, mensaje=EXCLUDED.mensaje, url=EXCLUDED.url, target_scope=EXCLUDED.target_scope, target_user_id=EXCLUDED.target_user_id, frecuencia=EXCLUDED.frecuencia, dia_semana=EXCLUDED.dia_semana, dia_mes=EXCLUDED.dia_mes, hora=EXCLUDED.hora, minuto=EXCLUDED.minuto, activa=EXCLUDED.activa`,
      [row.id, row.nombre, row.titulo, row.mensaje, row.url, row.target_scope, row.target_user_id, row.frecuencia, row.dia_semana, row.dia_mes, row.hora, row.minuto, row.activa]
    );
  } else {
    const db = loadLocal();
    if (!db.notification_automations) db.notification_automations = [];
    const ex = db.notification_automations.find(x => x.id === id);
    if (ex) Object.assign(ex, row);
    else db.notification_automations.push(row);
    saveLocal(db);
  }
  return row;
}

async function deleteAutomation(id) {
  if (hasPostgres) await pool.query('DELETE FROM notification_automations WHERE id = $1', [id]);
  else {
    const db = loadLocal();
    db.notification_automations = (db.notification_automations || []).filter(x => x.id !== id);
    saveLocal(db);
  }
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

async function sendBroadcastPush({ titulo, mensaje, url = '/', dedupKey = null, targetScope = 'all', targetUserId = null }) {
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
  let minMembers = [];
  if (hasPostgres) {
    subs = (await pool.query('SELECT * FROM push_subscriptions')).rows;
    if (targetScope !== 'all') {
      users = (await pool.query('SELECT id, nombre, username, role, email, permiso_danza_lider, permiso_adoracion_lider, permiso_cuna_lider, permiso_evangelismo_lider, permiso_seguridad_lider FROM users')).rows;
      minMembers = (await pool.query('SELECT mm.user_id, m.slug FROM ministry_members mm JOIN ministries m ON m.id = mm.ministry_id')).rows;
    }
  } else {
    const db = loadLocal();
    subs = db.push_subscriptions;
    users = db.users;
    const mMap = new Map((db.ministries || []).map(m => [m.id, m.slug]));
    minMembers = (db.ministry_members || []).map(mm => ({ user_id: mm.user_id, slug: mMap.get(mm.ministry_id) || '' }));
  }

  const totalAllSubs = subs.length;
  const recipientUserIds = new Set();
  if (targetScope === 'user' && targetUserId) {
    subs = subs.filter(s => s.user_id === targetUserId);
    recipientUserIds.add(targetUserId);
  } else if (targetScope && targetScope !== 'all') {
    const allowedUserIds = new Set();
    const inSlug = (uid, slugs) => minMembers.some(mm => mm.user_id === uid && slugs.includes(mm.slug));
    for (const u of users) {
      const isAdmin = u.role === 'admin' || (u.email || '').toLowerCase() === 'chris.rodval@gmail.com';
      const nom = (u.nombre || '').toLowerCase();
      if (targetScope === 'admin' && isAdmin) allowedUserIds.add(u.id);
      else if (targetScope === 'user_chris' && (u.username === 'Christopher Rodval' || (u.email || '').toLowerCase() === 'chris.rodval@gmail.com')) allowedUserIds.add(u.id);
      else if (targetScope === 'danza_lider' && (u.permiso_danza_lider || nom.includes('danitza') || nom.includes('cynthia') || nom.includes('cinthia'))) allowedUserIds.add(u.id);
      else if (targetScope === 'adoracion' && (isAdmin || u.permiso_adoracion_lider || u.role === 'adoracion' || inSlug(u.id, ['adoracion']))) allowedUserIds.add(u.id);
      else if (targetScope === 'danza_ruaj' && (isAdmin || u.permiso_danza_lider || inSlug(u.id, ['danza-ruaj']))) allowedUserIds.add(u.id);
      else if (targetScope === 'coros_ifdp' && (isAdmin || u.permiso_danza_lider || inSlug(u.id, ['coros-ifdp']))) allowedUserIds.add(u.id);
      else if (targetScope === 'adoracion_danza' && (isAdmin || u.permiso_adoracion_lider || u.permiso_danza_lider || u.role === 'adoracion' || u.role === 'danza' || inSlug(u.id, ['adoracion','danza-ruaj','coros-ifdp']))) allowedUserIds.add(u.id);
      else if (targetScope === 'cuna_lider' && (isAdmin || u.permiso_cuna_lider || inSlug(u.id, ['cuna-profetica']))) allowedUserIds.add(u.id);
      else if (targetScope === 'evangelismo_lider' && (isAdmin || u.permiso_evangelismo_lider || inSlug(u.id, ['evangelismo']))) allowedUserIds.add(u.id);
      else if (targetScope === 'seguridad_lider' && (isAdmin || u.permiso_seguridad_lider || inSlug(u.id, ['seguridad']))) allowedUserIds.add(u.id);
    }
    if (targetScope === 'user_chris' && allowedUserIds.size === 0) {
      users.filter(u => u.role === 'admin').forEach(u => allowedUserIds.add(u.id));
    }
    allowedUserIds.forEach(uid => recipientUserIds.add(uid));
    subs = subs.filter(s => s.user_id && allowedUserIds.has(s.user_id));
  } else {
    // Guardar en la bandeja de todos los usuarios cuando es broadcast general
    const allUsers = hasPostgres ? (await pool.query('SELECT id FROM users')).rows : (loadLocal().users || []);
    allUsers.forEach(u => recipientUserIds.add(u.id));
  }
  // Evitar duplicar si sendPrivateMessage ya guardó el registro 'chat'
  if (!String(titulo || '').startsWith('💬 Mensaje de ')) {
    for (const uid of recipientUserIds) {
      saveUserInboxNotification({ userId: uid, titulo, mensaje, url, tipo: 'aviso' }).catch(() => {});
    }
  }

  const payload = JSON.stringify({ title: titulo, body: mensaje, url, icon: '/images/logos-2027/app-icon-512.png' });
  let sent = 0;
  let failed = 0;
  let lastError = '';
  for (const s of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 86400, urgency: 'high' }
      );
      sent++;
    } catch (err) {
      failed++;
      lastError = `${err.statusCode || 'ERR'}: ${err.body || err.message || 'desconocido'}`;
      console.warn('⚠️ Push send error:', err.statusCode, err.body || err.message, 'endpoint:', (s.endpoint || '').slice(0, 60));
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
  return { sent, failed, totalSubs: subs.length, totalAllSubs, targetScope, lastError };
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

// Programador automático en hora Chile (America/Santiago) guiado por notification_automations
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
      const isFirstMonday = weekday === 'Mon' && dayNum <= 7;

      const autos = await listAutomations();
      for (const a of autos) {
        if (a.activa === false) continue;
        const matchTime = hh === Number(a.hora) && mm >= Number(a.minuto) && mm < Number(a.minuto) + 2;
        if (!matchTime) continue;

        let matchDay = false;
        if (a.frecuencia === 'semanal') matchDay = (a.dia_semana === weekday);
        else if (a.frecuencia === 'mensual') matchDay = (Number(a.dia_mes) === dayNum);
        else if (a.frecuencia === 'primer_lunes_mes') matchDay = isFirstMonday;
        else if (a.frecuencia === 'diario') matchDay = true;
        if (!matchDay) continue;

        const dedup = `${dateKey}_${a.id}`;
        if (a.id === 'auto_rep_sem' && generateReportFn) {
          const already = (await getNotificationStats()).logs.some(l => l.dedup_key === dedup);
          if (!already) await generateReportFn({ tipo: 'semanal' }).catch(() => {});
        }
        if (a.id === 'auto_rep_mes' && generateReportFn) {
          const already = (await getNotificationStats()).logs.some(l => l.dedup_key === dedup);
          if (!already) await generateReportFn({ tipo: 'mensual' }).catch(() => {});
        }

        const scope = a.target_scope || 'all';
        if (scope === 'cuna_turnos' || scope === 'seguridad_turnos') {
          await sendBroadcastPush({
            titulo: a.titulo,
            mensaje: a.mensaje,
            url: a.url || '/admin',
            targetScope: scope === 'cuna_turnos' ? 'cuna_lider' : 'seguridad_lider',
            dedupKey: dedup
          });
        } else {
          await sendBroadcastPush({
            titulo: a.titulo,
            mensaje: a.mensaje,
            url: a.url || '/',
            targetScope: scope,
            targetUserId: a.target_user_id || null,
            dedupKey: dedup
          });
        }
      }
      // Recordatorios automáticos de ensayos programados (1 día antes y 2 horas antes)
      try {
        const schedules = await listRehearsalSchedules({ includePast: false });
        const metaBySlug = {
          'adoracion': { label: 'Adoración', scope: 'adoracion', url: '/adoracion' },
          'danza-ruaj': { label: 'Danza Ruahj', scope: 'danza_ruaj', url: '/danza' },
          'coros-ifdp': { label: 'Corros IFDP', scope: 'coros_ifdp', url: '/danza' }
        };
        for (const rs of schedules) {
          const diffMin = minutesUntilSantiagoDateTime(rs.fecha, rs.hora);
          const m = metaBySlug[rs.ministrySlug] || metaBySlug.adoracion;
          const [ry, rm, rd] = rs.fecha.split('-');
          const fechaCl = `${rd}/${rm}/${ry}`;
          if (!rs.recordatorio24hEnviado && diffMin <= 24 * 60 && diffMin > 22 * 60) {
            await markRehearsalReminderSent(rs.id, '24h');
            await sendBroadcastPush({
              titulo: `🎵 Mañana hay ensayo · ${m.label}`,
              mensaje: `Recuerda que mañana ${fechaCl} a las ${rs.hora} hrs tenemos ensayo: ${rs.titulo} (${rs.lugar}). ¡Te esperamos!`,
              url: m.url,
              targetScope: m.scope,
              dedupKey: `reh_24h_${rs.id}`
            });
          } else if (!rs.recordatorio2hEnviado && diffMin <= 120 && diffMin > 0) {
            await markRehearsalReminderSent(rs.id, '2h');
            await sendBroadcastPush({
              titulo: `⏰ En 2 horas: Ensayo · ${m.label}`,
              mensaje: `Hoy a las ${rs.hora} hrs es el ensayo de ${rs.titulo} (${rs.lugar}). ¡Nos vemos pronto!`,
              url: m.url,
              targetScope: m.scope,
              dedupKey: `reh_2h_${rs.id}`
            });
          }
        }
      } catch (reErr) {
        console.warn('Rehearsal reminder notice:', reErr.message);
      }
    } catch (e) {
      console.warn('Scheduler notice:', e.message);
    }
  }, 60 * 1000);
}

// ==========================================================================
// CONSEJERÍA PASTORAL (Exclusivo Pastor Christopher, Pastora Jocelyn & Admins)
// ==========================================================================
function hasCounselingAccess(user) {
  if (!user) return false;
  if (user.role === 'admin' || user.isSuperAdmin) return true;
  const n = String(user.nombre || '').toLowerCase();
  return n.includes('yosselyn') || n.includes('jocelyn') || (n.includes('christopher') && n.includes('pastor'));
}

function mapCounselingRow(r) {
  return {
    id: r.id,
    userId: r.user_id || null,
    nombre: r.nombre || '',
    rut: r.rut || '',
    telefono: r.telefono || '',
    pastorDestino: r.pastor_destino || 'Pastor Christopher',
    tema: r.tema || '',
    detalle: r.detalle || '',
    modalidad: r.modalidad || 'Presencial',
    urgente: Boolean(r.urgente),
    estado: r.estado || 'pendiente',
    fechaAgendada: r.fecha_agendada || '',
    notasPastor: r.notas_pastor || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at || r.created_at
  };
}

async function createCounselingRequest(data, user = null) {
  const id = 'cons_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const nombre = String((user && user.nombre) || data.nombre || '').trim();
  const tema = String(data.tema || '').trim();
  if (!nombre) throw new Error('Debes indicar tu nombre.');
  if (!tema) throw new Error('Cuéntanos brevemente sobre qué quieres conversar.');
  const allowedPastors = ['Pastor Christopher', 'Pastora Jocelyn', 'Ambos pastores', 'Indistinto'];
  const pastorDestino = allowedPastors.includes(data.pastorDestino) ? data.pastorDestino : 'Pastor Christopher';
  const row = {
    id,
    user_id: user ? user.id : null,
    nombre,
    rut: String((user && user.rut) || data.rut || '').trim(),
    telefono: String((user && user.telefono) || data.telefono || '').trim(),
    pastor_destino: pastorDestino,
    tema,
    detalle: String(data.detalle || '').trim(),
    modalidad: String(data.modalidad || 'Presencial').trim(),
    urgente: Boolean(data.urgente),
    estado: 'pendiente',
    fecha_agendada: '',
    notas_pastor: '',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO counseling_requests (id, user_id, nombre, rut, telefono, pastor_destino, tema, detalle, modalidad, urgente, estado)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pendiente')`,
      [row.id, row.user_id, row.nombre, row.rut, row.telefono, row.pastor_destino, row.tema, row.detalle, row.modalidad, row.urgente]
    );
  } else {
    const db = loadLocal();
    db.counseling_requests.push(row);
    saveLocal(db);
  }
  return mapCounselingRow(row);
}

async function listCounselingRequests({ estado, pastor } = {}) {
  let rows = [];
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM counseling_requests ORDER BY urgente DESC, created_at DESC');
    rows = r.rows;
  } else {
    const db = loadLocal();
    rows = db.counseling_requests.slice().sort((a, b) => Number(Boolean(b.urgente)) - Number(Boolean(a.urgente)) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }
  if (estado) rows = rows.filter(x => x.estado === estado);
  if (pastor) rows = rows.filter(x => (x.pastor_destino || '').toLowerCase().includes(String(pastor).toLowerCase()));
  return rows.map(mapCounselingRow);
}

async function listMyCounselingRequests(userId) {
  if (!userId) return [];
  let rows = [];
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM counseling_requests WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
    rows = r.rows;
  } else {
    const db = loadLocal();
    rows = db.counseling_requests.filter(x => x.user_id === userId).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }
  return rows.map(r => {
    const m = mapCounselingRow(r);
    delete m.notasPastor; // Nunca exponer notas privadas del pastor al miembro
    return m;
  });
}

async function updateCounselingRequest(id, data) {
  const allowedStates = ['pendiente', 'agendada', 'en_seguimiento', 'completada', 'cancelada'];
  const estado = allowedStates.includes(data.estado) ? data.estado : undefined;
  const now = new Date().toISOString();
  if (hasPostgres) {
    const cur = await pool.query('SELECT * FROM counseling_requests WHERE id = $1', [id]);
    if (!cur.rows.length) return null;
    const c = cur.rows[0];
    const next = {
      estado: estado || c.estado,
      pastor_destino: data.pastorDestino !== undefined ? String(data.pastorDestino) : c.pastor_destino,
      fecha_agendada: data.fechaAgendada !== undefined ? String(data.fechaAgendada) : (c.fecha_agendada || ''),
      notas_pastor: data.notasPastor !== undefined ? String(data.notasPastor) : (c.notas_pastor || '')
    };
    await pool.query(
      `UPDATE counseling_requests SET estado = $1, pastor_destino = $2, fecha_agendada = $3, notas_pastor = $4, updated_at = NOW() WHERE id = $5`,
      [next.estado, next.pastor_destino, next.fecha_agendada, next.notas_pastor, id]
    );
    return mapCounselingRow({ ...c, ...next, updated_at: now });
  }
  const db = loadLocal();
  const c = db.counseling_requests.find(x => x.id === id);
  if (!c) return null;
  if (estado) c.estado = estado;
  if (data.pastorDestino !== undefined) c.pastor_destino = String(data.pastorDestino);
  if (data.fechaAgendada !== undefined) c.fecha_agendada = String(data.fechaAgendada);
  if (data.notasPastor !== undefined) c.notas_pastor = String(data.notasPastor);
  c.updated_at = now;
  saveLocal(db);
  return mapCounselingRow(c);
}

async function deleteCounselingRequest(id) {
  if (hasPostgres) {
    await pool.query('DELETE FROM counseling_requests WHERE id = $1', [id]);
  } else {
    const db = loadLocal();
    db.counseling_requests = db.counseling_requests.filter(x => x.id !== id);
    saveLocal(db);
  }
}

async function getCounselingSummary() {
  const list = await listCounselingRequests();
  return {
    total: list.length,
    pendientes: list.filter(x => x.estado === 'pendiente').length,
    urgentes: list.filter(x => x.urgente && x.estado !== 'completada' && x.estado !== 'cancelada').length,
    agendadas: list.filter(x => x.estado === 'agendada').length,
    completadas: list.filter(x => x.estado === 'completada').length,
    pastorChristopher: list.filter(x => x.pastorDestino === 'Pastor Christopher' || x.pastorDestino === 'Ambos pastores').length,
    pastoraJocelyn: list.filter(x => x.pastorDestino === 'Pastora Jocelyn' || x.pastorDestino === 'Ambos pastores').length
  };
}

// ==========================================================================
// NOTAS DE LÍDERES (Almacenadas por ministerio para informes semanales/mensuales)
// ==========================================================================
function mapLeaderNoteRow(r) {
  return {
    id: r.id,
    ministrySlug: r.ministry_slug,
    authorId: r.author_id || null,
    authorNombre: r.author_nombre || 'Líder',
    nota: r.nota || '',
    incluirEnReporte: r.incluir_en_reporte !== false,
    fecha: normDate(r.fecha || r.created_at),
    createdAt: r.created_at
  };
}

async function addLeaderNote({ ministrySlug, nota, incluirEnReporte = true }, user) {
  const cleanNote = String(nota || '').trim();
  if (!cleanNote) throw new Error('Escribe una nota antes de guardar.');
  const id = 'ln_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const slug = String(ministrySlug || 'general').trim().toLowerCase();
  const fecha = new Date().toISOString().slice(0, 10);
  const row = {
    id,
    ministry_slug: slug,
    author_id: user ? user.id : null,
    author_nombre: user ? user.nombre : 'Líder',
    nota: cleanNote,
    incluir_en_reporte: incluirEnReporte !== false,
    fecha,
    created_at: new Date().toISOString()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO leader_notes (id, ministry_slug, author_id, author_nombre, nota, incluir_en_reporte, fecha)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [row.id, row.ministry_slug, row.author_id, row.author_nombre, row.nota, row.incluir_en_reporte, row.fecha]
    );
  } else {
    const db = loadLocal();
    db.leader_notes.push(row);
    saveLocal(db);
  }
  return mapLeaderNoteRow(row);
}

async function listLeaderNotes({ ministrySlug, desde, hasta, limit = 50 } = {}) {
  let rows = [];
  if (hasPostgres) {
    const r = await pool.query('SELECT * FROM leader_notes ORDER BY created_at DESC LIMIT $1', [limit * 2]);
    rows = r.rows;
  } else {
    const db = loadLocal();
    rows = db.leader_notes.slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }
  if (ministrySlug) rows = rows.filter(x => x.ministry_slug === String(ministrySlug).toLowerCase());
  if (desde) rows = rows.filter(x => normDate(x.fecha || x.created_at) >= desde);
  if (hasta) rows = rows.filter(x => normDate(x.fecha || x.created_at) <= hasta);
  return rows.slice(0, limit).map(mapLeaderNoteRow);
}

async function deleteLeaderNote(id) {
  if (hasPostgres) {
    await pool.query('DELETE FROM leader_notes WHERE id = $1', [id]);
  } else {
    const db = loadLocal();
    db.leader_notes = db.leader_notes.filter(x => x.id !== id);
    saveLocal(db);
  }
}

module.exports = {
  inferSexo,
  mapUser,
  seedChurchModulesIfEmpty,
  listHermandad,
  addMemberRelationship,
  deleteMemberRelationship,
  createHermano,
  updateHermano,
  deleteHermano,
  syncUserMinistries,
  getWeeklyRehearsals,
  logRehearsal,
  listRehearsalSchedules,
  createRehearsalSchedule,
  getRehearsalScheduleById,
  deleteRehearsalSchedule,
  getFinanceOverview,
  getCafeteriaOverview,
  getCafeteriaPosOverview,
  addCafeteriaSale,
  deleteCafeteriaSale,
  addCafeteriaPurchase,
  deleteCafeteriaPurchase,
  addCafeteriaExtra,
  deleteCafeteriaExtra,
  upsertCafeteriaProduct,
  deleteCafeteriaProduct,
  createFinanceTransaction,
  deleteFinanceTransaction,
  createFinanceProject,
  deleteFinanceProject,
  getOrgChart,
  createMinistry,
  deleteMinistry,
  setMinistryDirector,
  updateMinistryPosition,
  addMinistryMember,
  removeMinistryMember,
  getMinistryMembersBySlug,
  getMinistryMessages,
  addMinistryMessageReply,
  canSendToMinistry,
  postMinistryMessage,
  getPrivateContactsForUser,
  getPrivateMessages,
  sendPrivateMessage,
  isChatThreadClosed,
  closeChatThread,
  isLeaderOrAdmin,
  saveUserInboxNotification,
  listMyNotifications,
  deleteNotificationLog,
  clearNotificationLogs,
  listAutomations,
  upsertAutomation,
  deleteAutomation,
  ensureVapidKeys,
  getPublicVapidKey,
  savePushSubscription,
  sendBroadcastPush,
  getNotificationStats,
  startNotificationScheduler,
  hasCounselingAccess,
  createCounselingRequest,
  listCounselingRequests,
  listMyCounselingRequests,
  updateCounselingRequest,
  deleteCounselingRequest,
  getCounselingSummary,
  addLeaderNote,
  listLeaderNotes,
  deleteLeaderNote
};
