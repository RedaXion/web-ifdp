const fs = require('fs');
const path = require('path');
const { pool, hasPostgres } = require('./pg');

const localDbPath = path.join(__dirname, 'local_dev.json');
const MIGRATION_KEY = 'migration_discipulado_2026_v1';

// Exact 52 graduates from "Desktop/Escuela Discipulado/Certificados 2026/Lista_Aprobados_2026.csv"
const GRADUATES_2026 = [
  // Nivel 1 - Corderito -> Nivel 2: Tekníon (33)
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Alejandra Soto', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Carolina Conejeros', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Florencia Aracena', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Gisel Anahí Mondaca', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Jacqueline Álvarez', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Alfonso Covili', nota: 7.0, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Grachi Contreras', nota: 7.0, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Isabella Cisterna', nota: 7.0, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Nairobi Jiménez', nota: 7.0, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Daniel Muñoz', nota: 7.0, asistencia: 78, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Marjorie Valdenegro', nota: 7.0, asistencia: 78, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Benjamin Quijanes', nota: 7.0, asistencia: 75, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Christian Lastra', nota: 7.0, asistencia: 75, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Cristina Hernández', nota: 6.8, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Cynthia Valdenegro', nota: 6.8, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Enyerson Araujo', nota: 6.8, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Josué Bustamante', nota: 6.8, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Josefina Campos', nota: 6.8, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Jessica Heredia', nota: 6.8, asistencia: 78, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Cinthia González', nota: 6.7, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Joaquín Bustamante', nota: 6.7, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Moises Silva', nota: 6.7, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Niamey Castillo', nota: 6.7, asistencia: 75, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Fernanda Aguilera', nota: 6.6, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Anaís Montes de Oca', nota: 6.6, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Iker Salvatierra', nota: 6.6, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Yocelyn Contreras', nota: 6.5, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Antonella Muñoz', alt: ['antonela munoz'], nota: 6.5, asistencia: 83, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Rolando Araya', nota: 6.4, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Blanca Mandujo Araya', alt: ['blanca mandujo'], nota: 6.3, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Mateo Lastra', nota: 6.3, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Meredith Valdenegro', nota: 6.3, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 1: Corderitos', to: 'Nivel 2: Tekníon', nombre: 'Fiorella Villalobos', nota: 6.0, asistencia: 78, condicion: 'Aprobado' },
  // Nivel 2 - Tekníon -> Nivel 3: Neaniskos (10)
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Gabriela Labra', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Katherine Rojas', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Lily Aravena', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Lorena Lazcano', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Maria Lobos', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Marjorie Rojas', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Sandra Benavides', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Teresa Banega', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Patricia Aida Quintana', alt: ['aida patricia quintana', 'patricia quintana', 'aida quintana'], nota: 7.0, asistencia: 88, condicion: 'Aprobado' },
  { from: 'Nivel 2: Tekníon', to: 'Nivel 3: Neaniskos', nombre: 'Carlos Rojas', nota: 6.8, asistencia: 100, condicion: 'Aprobado' },
  // Nivel 3 - Neaniskos -> Nivel 4: Érgates (9)
  { from: 'Nivel 3: Neaniskos', to: 'Nivel 4: Érgates', nombre: 'Cecilia Labarca', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 3: Neaniskos', to: 'Nivel 4: Érgates', nombre: 'Javiera Urzúa', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 3: Neaniskos', to: 'Nivel 4: Érgates', nombre: 'Melany Vaca', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 3: Neaniskos', to: 'Nivel 4: Érgates', nombre: 'Rodrigo Bustamante', nota: 7.0, asistencia: 100, condicion: 'Distinción Máxima' },
  { from: 'Nivel 3: Neaniskos', to: 'Nivel 4: Érgates', nombre: 'Amanda Andrade', nota: 7.0, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 3: Neaniskos', to: 'Nivel 4: Érgates', nombre: 'Yasser Gangas', nota: 6.8, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 3: Neaniskos', to: 'Nivel 4: Érgates', nombre: 'Miguel Rodríguez', nota: 6.8, asistencia: 89, condicion: 'Aprobado' },
  { from: 'Nivel 3: Neaniskos', to: 'Nivel 4: Érgates', nombre: 'Daniel Rodríguez', nota: 6.6, asistencia: 100, condicion: 'Aprobado' },
  { from: 'Nivel 3: Neaniskos', to: 'Nivel 4: Érgates', nombre: 'Thiago Lastra', nota: 6.6, asistencia: 100, condicion: 'Aprobado' }
];

function normName(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function matchGraduate(user) {
  const un = normName(user.nombre);
  const uu = normName(user.username);
  const uNivel = String(user.nivel || '').toLowerCase();
  for (const g of GRADUATES_2026) {
    const targets = [normName(g.nombre), ...(g.alt || []).map(normName)];
    const nameMatch = targets.some(t => t === un || t === uu || un.startsWith(t) || (t.includes(' ') && un.includes(t)));
    if (!nameMatch) continue;
    // Match also considers level when user has one, so we never accidentally double-promote or move wrong person
    const fromKey = g.from.toLowerCase().includes('1') ? '1' : g.from.toLowerCase().includes('2') ? '2' : '3';
    if (!uNivel || uNivel.includes(fromKey) || uNivel.includes('corderit') && fromKey === '1' || uNivel.includes('tekni') && fromKey === '2' || uNivel.includes('neanisk') && fromKey === '3') {
      return g;
    }
  }
  return null;
}

async function runDiscipuladoMigration2026() {
  if (hasPostgres) {
    try {
      const doneRes = await pool.query('SELECT value FROM notifications_config WHERE key = $1', [MIGRATION_KEY]);
      if (doneRes.rows.length > 0) {
        return; // Already ran cleanly once
      }

      // 1. Delete Juan Francisco completely
      const delRes = await pool.query(
        `DELETE FROM users
         WHERE LOWER(TRIM(nombre)) LIKE '%juan francisco%'
            OR LOWER(TRIM(username)) LIKE '%juan francisco%'
         RETURNING id, nombre`
      );
      if (delRes.rows.length) {
        console.log('🗑️ Eliminado del sistema:', delRes.rows.map(r => r.nombre).join(', '));
      }

      // 2. Archive all 2026 classes & evaluations (keeping PPTs, videos, grades, attendance intact in archive)
      const cArch = await pool.query(
        `UPDATE classes SET archived = TRUE, archive_year = 2026
         WHERE (archived IS NULL OR archived = FALSE) AND (archive_year IS NULL OR archive_year = 2026)`
      );
      const eArch = await pool.query(
        `UPDATE evaluations SET archived = TRUE, archive_year = 2026
         WHERE (archived IS NULL OR archived = FALSE) AND (archive_year IS NULL OR archive_year = 2026)`
      );
      console.log(`📦 Archivadas ${cArch.rowCount || 0} clases y ${eArch.rowCount || 0} evaluaciones en Archivo 2026.`);

      // 3. Promote graduates and keep non-graduated students at the same level
      const stuRes = await pool.query("SELECT id, nombre, username, role, nivel FROM users WHERE role = 'student'");
      let promoted = 0;
      let retained = 0;
      for (const u of stuRes.rows) {
        const g = matchGraduate(u);
        if (g) {
          await pool.query('UPDATE users SET nivel = $1 WHERE id = $2', [g.to, u.id]);
          await pool.query(
            `INSERT INTO discipulado_promotions_log (id, year, user_id, nombre, from_nivel, to_nivel, status, nota, asistencia_pct, condicion)
             VALUES ($1, 2026, $2, $3, $4, $5, 'promovido', $6, $7, $8)
             ON CONFLICT (id) DO NOTHING`,
            [`prom_2026_${u.id}`, u.id, u.nombre, u.nivel || g.from, g.to, g.nota, g.asistencia, g.condicion]
          );
          promoted++;
        } else {
          await pool.query(
            `INSERT INTO discipulado_promotions_log (id, year, user_id, nombre, from_nivel, to_nivel, status, nota, asistencia_pct, condicion)
             VALUES ($1, 2026, $2, $3, $4, $5, 'mantiene_nivel', NULL, NULL, 'Continúa mismo nivel')
             ON CONFLICT (id) DO NOTHING`,
            [`prom_2026_${u.id}`, u.id, u.nombre, u.nivel || '', u.nivel || '']
          );
          retained++;
        }
      }

      // 4. Mark migration done so restarts never re-run promotions
      await pool.query(
        `INSERT INTO notifications_config (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [MIGRATION_KEY, new Date().toISOString()]
      );
      console.log(`🎓 Migración Discipulado 2026 lista: ${promoted} promovidos, ${retained} continúan en su nivel.`);
    } catch (err) {
      console.warn('⚠️ Aviso en migración Discipulado 2026:', err.message);
    }
    return;
  }

  // Local dev JSON equivalent
  if (!fs.existsSync(localDbPath)) return;
  const db = JSON.parse(fs.readFileSync(localDbPath, 'utf8'));
  if (!db.notifications_config) db.notifications_config = [];
  if (db.notifications_config.some(x => x.key === MIGRATION_KEY)) return;
  if (!db.discipulado_promotions_log) db.discipulado_promotions_log = [];

  db.users = (db.users || []).filter(u => {
    const n = normName(u.nombre);
    const un = normName(u.username);
    return !n.includes('juan francisco') && !un.includes('juan francisco');
  });
  (db.classes || []).forEach(c => {
    if (!c.archived) {
      c.archived = true;
      c.archive_year = 2026;
    }
  });
  (db.evaluations || []).forEach(e => {
    if (!e.archived) {
      e.archived = true;
      e.archive_year = 2026;
    }
  });
  (db.users || []).filter(u => u.role === 'student').forEach(u => {
    const g = matchGraduate(u);
    const fromN = u.nivel || '';
    if (g) {
      u.nivel = g.to;
      db.discipulado_promotions_log.push({
        id: `prom_2026_${u.id}`, year: 2026, user_id: u.id, nombre: u.nombre,
        from_nivel: fromN, to_nivel: g.to, status: 'promovido',
        nota: g.nota, asistencia_pct: g.asistencia, condicion: g.condicion,
        created_at: new Date().toISOString()
      });
    } else {
      db.discipulado_promotions_log.push({
        id: `prom_2026_${u.id}`, year: 2026, user_id: u.id, nombre: u.nombre,
        from_nivel: fromN, to_nivel: fromN, status: 'mantiene_nivel',
        nota: null, asistencia_pct: null, condicion: 'Continúa mismo nivel',
        created_at: new Date().toISOString()
      });
    }
  });
  db.notifications_config.push({ key: MIGRATION_KEY, value: new Date().toISOString() });
  fs.writeFileSync(localDbPath, JSON.stringify(db, null, 2));
}

module.exports = { runDiscipuladoMigration2026, GRADUATES_2026 };
