const fs = require('fs');
const path = require('path');
const { pool, hasPostgres } = require('./pg');

const seedPath = path.join(__dirname, 'worship_seed.json');
const localDbPath = path.join(__dirname, 'local_dev.json');

function loadSeed() {
  if (!fs.existsSync(seedPath)) return { songs: [], services: [] };
  return JSON.parse(fs.readFileSync(seedPath, 'utf8'));
}

function loadLocal() {
  if (!fs.existsSync(localDbPath)) {
    return { worship_songs: [], worship_services: [], worship_service_items: [] };
  }
  const db = JSON.parse(fs.readFileSync(localDbPath, 'utf8'));
  if (!db.worship_songs) db.worship_songs = [];
  if (!db.worship_services) db.worship_services = [];
  if (!db.worship_service_items) db.worship_service_items = [];
  return db;
}

function saveLocal(db) {
  fs.writeFileSync(localDbPath, JSON.stringify(db, null, 2));
}

function mapSong(r) {
  return {
    id: r.id,
    nombre: r.nombre,
    tipo: r.tipo || 'jubilo',
    nota: r.nota || '',
    bpm: r.bpm !== null && r.bpm !== undefined && r.bpm !== '' ? Number(r.bpm) : null,
    vozPrincipal: r.voz_principal !== undefined ? r.voz_principal : (r.vozPrincipal || ''),
    youtubeUrl: r.youtube_url !== undefined ? r.youtube_url : (r.youtubeUrl || ''),
    secuencia: Boolean(r.secuencia),
    duracion: r.duracion || '',
    notasDanza: r.notas_danza !== undefined ? r.notas_danza : (r.notasDanza || '')
  };
}

function mapItem(r) {
  return {
    id: r.id,
    serviceId: r.service_id !== undefined ? r.service_id : r.serviceId,
    songId: r.song_id !== undefined ? r.song_id : (r.songId || null),
    orden: Number(r.orden || 1),
    nombre: r.nombre,
    tipo: r.tipo || 'jubilo',
    nota: r.nota || '',
    bpm: r.bpm !== null && r.bpm !== undefined && r.bpm !== '' ? Number(r.bpm) : null,
    vozPrincipal: r.voz_principal !== undefined ? r.voz_principal : (r.vozPrincipal || ''),
    youtubeUrl: r.youtube_url !== undefined ? r.youtube_url : (r.youtubeUrl || ''),
    secuencia: Boolean(r.secuencia),
    duracion: r.duracion || '',
    notaDanza: r.nota_danza !== undefined ? r.nota_danza : (r.notaDanza || ''),
    modoDanza: r.modo_danza !== undefined ? (r.modo_danza || 'libre') : (r.modoDanza || 'libre'),
    youtubeDanzaUrl: r.youtube_danza_url !== undefined ? (r.youtube_danza_url || '') : (r.youtubeDanzaUrl || '')
  };
}

function normalizeFecha(f) {
  if (!f) return '';
  if (f instanceof Date) return f.toISOString().slice(0, 10);
  return String(f).slice(0, 10);
}

function mapService(r, items = []) {
  return {
    id: r.id,
    fecha: normalizeFecha(r.fecha),
    tipoReunion: r.tipo_reunion !== undefined ? r.tipo_reunion : (r.tipoReunion || 'domingo'),
    titulo: r.titulo || '',
    turnoVoces: r.turno_voces !== undefined ? r.turno_voces : (r.turnoVoces || ''),
    turnoPalabraAdoracion: r.turno_palabra_adoracion !== undefined ? r.turno_palabra_adoracion : (r.turnoPalabraAdoracion || ''),
    turnoDanza: r.turno_danza !== undefined ? r.turno_danza : (r.turnoDanza || ''),
    notasDanza: r.notas_danza !== undefined ? r.notas_danza : (r.notasDanza || ''),
    asistentesPresenciales: (r.asistentes_presenciales !== undefined && r.asistentes_presenciales !== null) ? Number(r.asistentes_presenciales) : ((r.asistentesPresenciales !== undefined && r.asistentesPresenciales !== null) ? Number(r.asistentesPresenciales) : null),
    notasAsistencia: r.notas_asistencia !== undefined ? (r.notas_asistencia || '') : (r.notasAsistencia || ''),
    colorSemanal: r.color_semanal !== undefined ? (r.color_semanal || '') : (r.colorSemanal || ''),
    colorHex: r.color_hex !== undefined ? (r.color_hex || '') : (r.colorHex || ''),
    seguridadTurnos: r.seguridad_turnos !== undefined ? (r.seguridad_turnos || '') : (r.seguridadTurnos || ''),
    seguridadNotas: r.seguridad_notas !== undefined ? (r.seguridad_notas || '') : (r.seguridadNotas || ''),
    items: items.slice().sort((a, b) => a.orden - b.orden)
  };
}

async function seedWorshipIfEmpty() {
  const seed = loadSeed();
  if (!seed.songs.length && !seed.services.length) return;

  if (hasPostgres) {
    try {
      const cntRes = await pool.query('SELECT COUNT(*) FROM worship_songs');
      if (parseInt(cntRes.rows[0].count, 10) > 0) return;

      const songIdByName = new Map();
      for (let i = 0; i < seed.songs.length; i++) {
        const s = seed.songs[i];
        const sid = `ws_${i + 1}`;
        songIdByName.set(s.nombre.trim().toLowerCase(), sid);
        await pool.query(
          `INSERT INTO worship_songs (id, nombre, tipo, nota, bpm, voz_principal, youtube_url, secuencia, duracion, notas_danza)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO NOTHING`,
          [sid, s.nombre, s.tipo || 'jubilo', s.nota || '', s.bpm || null, s.voz_principal || '', s.youtube_url || '', Boolean(s.secuencia), s.duracion || '', s.notas_danza || '']
        );
      }

      const srvCnt = await pool.query('SELECT COUNT(*) FROM worship_services');
      if (parseInt(srvCnt.rows[0].count, 10) === 0) {
        for (let i = 0; i < seed.services.length; i++) {
          const sv = seed.services[i];
          const svId = `wsv_${i + 1}`;
          await pool.query(
            `INSERT INTO worship_services (id, fecha, tipo_reunion, titulo, turno_voces, turno_palabra_adoracion, turno_danza, notas_danza)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING`,
            [svId, sv.fecha, sv.tipo_reunion || 'domingo', sv.titulo || '', sv.turno_voces || '', sv.turno_palabra_adoracion || '', sv.turno_danza || '', sv.notas_danza || '']
          );
          for (let j = 0; j < (sv.items || []).length; j++) {
            const it = sv.items[j];
            const itId = `wsi_${i + 1}_${j + 1}`;
            const linkedSongId = songIdByName.get((it.nombre || '').trim().toLowerCase()) || null;
            await pool.query(
              `INSERT INTO worship_service_items (id, service_id, song_id, orden, nombre, tipo, nota, bpm, voz_principal, youtube_url, secuencia, duracion, nota_danza)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (id) DO NOTHING`,
              [itId, svId, linkedSongId, it.orden || (j + 1), it.nombre, it.tipo || 'jubilo', it.nota || '', it.bpm || null, it.voz_principal || '', it.youtube_url || '', Boolean(it.secuencia), it.duracion || '', it.nota_danza || '']
            );
          }
        }
      }
      console.log(`✅ Repertorio inicial de Adoración cargado (${seed.songs.length} alabanzas, ${seed.services.length} reuniones).`);
    } catch (err) {
      console.warn('⚠️ Aviso sembrando repertorio de Adoración:', err.message);
    }
    return;
  }

  // Local dev fallback
  const db = loadLocal();
  if (db.worship_songs.length > 0) return;

  const songIdByName = new Map();
  seed.songs.forEach((s, i) => {
    const sid = `ws_${i + 1}`;
    songIdByName.set(s.nombre.trim().toLowerCase(), sid);
    db.worship_songs.push({
      id: sid,
      nombre: s.nombre,
      tipo: s.tipo || 'jubilo',
      nota: s.nota || '',
      bpm: s.bpm || null,
      voz_principal: s.voz_principal || '',
      youtube_url: s.youtube_url || '',
      secuencia: Boolean(s.secuencia),
      duracion: s.duracion || '',
      notas_danza: s.notas_danza || ''
    });
  });

  seed.services.forEach((sv, i) => {
    const svId = `wsv_${i + 1}`;
    db.worship_services.push({
      id: svId,
      fecha: sv.fecha,
      tipo_reunion: sv.tipo_reunion || 'domingo',
      titulo: sv.titulo || '',
      turno_voces: sv.turno_voces || '',
      turno_palabra_adoracion: sv.turno_palabra_adoracion || '',
      turno_danza: sv.turno_danza || '',
      notas_danza: sv.notas_danza || ''
    });
    (sv.items || []).forEach((it, j) => {
      db.worship_service_items.push({
        id: `wsi_${i + 1}_${j + 1}`,
        service_id: svId,
        song_id: songIdByName.get((it.nombre || '').trim().toLowerCase()) || null,
        orden: it.orden || (j + 1),
        nombre: it.nombre,
        tipo: it.tipo || 'jubilo',
        nota: it.nota || '',
        bpm: it.bpm || null,
        voz_principal: it.voz_principal || '',
        youtube_url: it.youtube_url || '',
        secuencia: Boolean(it.secuencia),
        duracion: it.duracion || '',
        nota_danza: it.nota_danza || ''
      });
    });
  });

  saveLocal(db);
  console.log(`ℹ️ Seed local de Adoración cargado (${db.worship_songs.length} alabanzas, ${db.worship_services.length} reuniones).`);
}

// ==========================================================================
// SONGS CRUD
// ==========================================================================
async function listSongs() {
  if (hasPostgres) {
    const res = await pool.query('SELECT * FROM worship_songs ORDER BY tipo ASC, nombre ASC');
    return res.rows.map(mapSong);
  }
  const db = loadLocal();
  return db.worship_songs.slice().sort((a, b) => (a.tipo || '').localeCompare(b.tipo || '') || a.nombre.localeCompare(b.nombre)).map(mapSong);
}

async function createSong(data) {
  const id = 'ws_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const row = {
    id,
    nombre: (data.nombre || '').trim(),
    tipo: data.tipo === 'adoracion' ? 'adoracion' : 'jubilo',
    nota: (data.nota || '').trim(),
    bpm: data.bpm ? parseInt(data.bpm, 10) : null,
    voz_principal: (data.vozPrincipal || '').trim(),
    youtube_url: (data.youtubeUrl || '').trim(),
    secuencia: data.secuencia === true || data.secuencia === 'true' || data.secuencia === 'Si' || data.secuencia === 'Sí',
    duracion: (data.duracion || '').trim(),
    notas_danza: (data.notasDanza || '').trim()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO worship_songs (id, nombre, tipo, nota, bpm, voz_principal, youtube_url, secuencia, duracion, notas_danza)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [row.id, row.nombre, row.tipo, row.nota, row.bpm, row.voz_principal, row.youtube_url, row.secuencia, row.duracion, row.notas_danza]
    );
  } else {
    const db = loadLocal();
    db.worship_songs.push(row);
    saveLocal(db);
  }
  return mapSong(row);
}

async function updateSong(id, data) {
  const row = {
    id,
    nombre: (data.nombre || '').trim(),
    tipo: data.tipo === 'adoracion' ? 'adoracion' : 'jubilo',
    nota: (data.nota || '').trim(),
    bpm: data.bpm ? parseInt(data.bpm, 10) : null,
    voz_principal: (data.vozPrincipal || '').trim(),
    youtube_url: (data.youtubeUrl || '').trim(),
    secuencia: data.secuencia === true || data.secuencia === 'true' || data.secuencia === 'Si' || data.secuencia === 'Sí',
    duracion: (data.duracion || '').trim(),
    notas_danza: (data.notasDanza || '').trim()
  };
  if (hasPostgres) {
    await pool.query(
      `UPDATE worship_songs SET nombre=$1, tipo=$2, nota=$3, bpm=$4, voz_principal=$5, youtube_url=$6, secuencia=$7, duracion=$8, notas_danza=$9 WHERE id=$10`,
      [row.nombre, row.tipo, row.nota, row.bpm, row.voz_principal, row.youtube_url, row.secuencia, row.duracion, row.notas_danza, id]
    );
  } else {
    const db = loadLocal();
    const idx = db.worship_songs.findIndex(s => s.id === id);
    if (idx !== -1) {
      db.worship_songs[idx] = { ...db.worship_songs[idx], ...row };
      saveLocal(db);
    }
  }
  return mapSong(row);
}

async function deleteSong(id) {
  if (hasPostgres) {
    await pool.query('DELETE FROM worship_songs WHERE id = $1', [id]);
  } else {
    const db = loadLocal();
    db.worship_songs = db.worship_songs.filter(s => s.id !== id);
    saveLocal(db);
  }
}

// ==========================================================================
// SERVICES & PROGRAMACIÓN CRUD
// ==========================================================================
async function listServices({ month } = {}) {
  if (hasPostgres) {
    let svRes;
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const start = `${month}-01`;
      svRes = await pool.query(
        `SELECT * FROM worship_services WHERE TO_CHAR(fecha, 'YYYY-MM') = $1 ORDER BY fecha ASC, tipo_reunion ASC`,
        [month]
      );
    } else {
      svRes = await pool.query('SELECT * FROM worship_services ORDER BY fecha DESC, tipo_reunion ASC');
    }
    const itemsRes = await pool.query('SELECT * FROM worship_service_items ORDER BY orden ASC, created_at ASC');
    const itemsBySv = new Map();
    itemsRes.rows.forEach(r => {
      const m = mapItem(r);
      if (!itemsBySv.has(m.serviceId)) itemsBySv.set(m.serviceId, []);
      itemsBySv.get(m.serviceId).push(m);
    });
    return svRes.rows.map(r => mapService(r, itemsBySv.get(r.id) || []));
  }

  const db = loadLocal();
  let svs = db.worship_services.slice();
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    svs = svs.filter(s => normalizeFecha(s.fecha).startsWith(month));
    svs.sort((a, b) => normalizeFecha(a.fecha).localeCompare(normalizeFecha(b.fecha)));
  } else {
    svs.sort((a, b) => normalizeFecha(b.fecha).localeCompare(normalizeFecha(a.fecha)));
  }
  return svs.map(s => {
    const items = db.worship_service_items.filter(it => it.service_id === s.id).map(mapItem);
    return mapService(s, items);
  });
}

async function createService(data) {
  const id = 'wsv_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const tipoReunion = data.tipoReunion === 'miercoles' ? 'miercoles' : (data.tipoReunion === 'especial' ? 'especial' : 'domingo');
  const defaultTitle = tipoReunion === 'domingo' ? 'Reunión General Domingo' : (tipoReunion === 'miercoles' ? 'Reunión General Miércoles' : 'Reunión Especial');
  const row = {
    id,
    fecha: data.fecha,
    tipo_reunion: tipoReunion,
    titulo: (data.titulo || defaultTitle).trim(),
    turno_voces: (data.turnoVoces || '').trim(),
    turno_palabra_adoracion: (data.turnoPalabraAdoracion || '').trim(),
    turno_danza: (data.turnoDanza || '').trim(),
    notas_danza: (data.notasDanza || '').trim()
  };
  if (hasPostgres) {
    await pool.query(
      `INSERT INTO worship_services (id, fecha, tipo_reunion, titulo, turno_voces, turno_palabra_adoracion, turno_danza, notas_danza)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [row.id, row.fecha, row.tipo_reunion, row.titulo, row.turno_voces, row.turno_palabra_adoracion, row.turno_danza, row.notas_danza]
    );
  } else {
    const db = loadLocal();
    db.worship_services.push(row);
    saveLocal(db);
  }
  return mapService(row, []);
}

async function updateService(id, data) {
  if (hasPostgres) {
    const cur = await pool.query('SELECT * FROM worship_services WHERE id = $1', [id]);
    if (cur.rows.length === 0) return null;
    const c = cur.rows[0];
    const row = {
      fecha: data.fecha !== undefined ? data.fecha : normalizeFecha(c.fecha),
      tipo_reunion: data.tipoReunion !== undefined ? data.tipoReunion : c.tipo_reunion,
      titulo: data.titulo !== undefined ? data.titulo : c.titulo,
      turno_voces: data.turnoVoces !== undefined ? data.turnoVoces : (c.turno_voces || ''),
      turno_palabra_adoracion: data.turnoPalabraAdoracion !== undefined ? data.turnoPalabraAdoracion : (c.turno_palabra_adoracion || ''),
      turno_danza: data.turnoDanza !== undefined ? data.turnoDanza : (c.turno_danza || ''),
      notas_danza: data.notasDanza !== undefined ? data.notasDanza : (c.notas_danza || ''),
      asistentes_presenciales: data.asistentesPresenciales !== undefined ? (data.asistentesPresenciales === '' || data.asistentesPresenciales === null ? null : parseInt(data.asistentesPresenciales, 10)) : c.asistentes_presenciales,
      notas_asistencia: data.notasAsistencia !== undefined ? data.notasAsistencia : (c.notas_asistencia || ''),
      color_semanal: data.colorSemanal !== undefined ? data.colorSemanal : (c.color_semanal || ''),
      color_hex: data.colorHex !== undefined ? data.colorHex : (c.color_hex || ''),
      seguridad_turnos: data.seguridadTurnos !== undefined ? data.seguridadTurnos : (c.seguridad_turnos || ''),
      seguridad_notas: data.seguridadNotas !== undefined ? data.seguridadNotas : (c.seguridad_notas || '')
    };
    await pool.query(
      `UPDATE worship_services SET fecha=$1, tipo_reunion=$2, titulo=$3, turno_voces=$4, turno_palabra_adoracion=$5, turno_danza=$6, notas_danza=$7, asistentes_presenciales=$8, notas_asistencia=$9, color_semanal=$10, color_hex=$11, seguridad_turnos=$12, seguridad_notas=$13 WHERE id=$14`,
      [row.fecha, row.tipo_reunion, row.titulo, row.turno_voces, row.turno_palabra_adoracion, row.turno_danza, row.notas_danza, row.asistentes_presenciales, row.notas_asistencia, row.color_semanal, row.color_hex, row.seguridad_turnos, row.seguridad_notas, id]
    );
    return mapService({ id, ...row }, []);
  }
  const db = loadLocal();
  const sv = db.worship_services.find(s => s.id === id);
  if (!sv) return null;
  if (data.fecha !== undefined) sv.fecha = data.fecha;
  if (data.tipoReunion !== undefined) sv.tipo_reunion = data.tipoReunion;
  if (data.titulo !== undefined) sv.titulo = data.titulo;
  if (data.turnoVoces !== undefined) sv.turno_voces = data.turnoVoces;
  if (data.turnoPalabraAdoracion !== undefined) sv.turno_palabra_adoracion = data.turnoPalabraAdoracion;
  if (data.turnoDanza !== undefined) sv.turno_danza = data.turnoDanza;
  if (data.notasDanza !== undefined) sv.notas_danza = data.notasDanza;
  if (data.asistentesPresenciales !== undefined) sv.asistentes_presenciales = (data.asistentesPresenciales === '' || data.asistentesPresenciales === null) ? null : parseInt(data.asistentesPresenciales, 10);
  if (data.notasAsistencia !== undefined) sv.notas_asistencia = data.notasAsistencia;
  if (data.colorSemanal !== undefined) sv.color_semanal = data.colorSemanal;
  if (data.colorHex !== undefined) sv.color_hex = data.colorHex;
  if (data.seguridadTurnos !== undefined) sv.seguridad_turnos = data.seguridadTurnos;
  if (data.seguridadNotas !== undefined) sv.seguridad_notas = data.seguridadNotas;
  saveLocal(db);
  return mapService(sv, []);
}

async function deleteService(id) {
  if (hasPostgres) {
    await pool.query('DELETE FROM worship_services WHERE id = $1', [id]);
  } else {
    const db = loadLocal();
    db.worship_services = db.worship_services.filter(s => s.id !== id);
    db.worship_service_items = db.worship_service_items.filter(it => it.service_id !== id);
    saveLocal(db);
  }
}

async function addServiceItem(serviceId, data) {
  const id = 'wsi_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  if (hasPostgres) {
    const maxRes = await pool.query('SELECT COALESCE(MAX(orden), 0) as maxo FROM worship_service_items WHERE service_id = $1', [serviceId]);
    const nextOrden = data.orden ? parseInt(data.orden, 10) : (parseInt(maxRes.rows[0].maxo, 10) + 1);
    const row = {
      id,
      service_id: serviceId,
      song_id: data.songId || null,
      orden: nextOrden,
      nombre: (data.nombre || '').trim(),
      tipo: data.tipo === 'adoracion' ? 'adoracion' : 'jubilo',
      nota: (data.nota || '').trim(),
      bpm: data.bpm ? parseInt(data.bpm, 10) : null,
      voz_principal: (data.vozPrincipal || '').trim(),
      youtube_url: (data.youtubeUrl || '').trim(),
      secuencia: data.secuencia === true || data.secuencia === 'true' || data.secuencia === 'Si' || data.secuencia === 'Sí',
      duracion: (data.duracion || '').trim(),
      nota_danza: (data.notaDanza || '').trim()
    };
    await pool.query(
      `INSERT INTO worship_service_items (id, service_id, song_id, orden, nombre, tipo, nota, bpm, voz_principal, youtube_url, secuencia, duracion, nota_danza)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [row.id, row.service_id, row.song_id, row.orden, row.nombre, row.tipo, row.nota, row.bpm, row.voz_principal, row.youtube_url, row.secuencia, row.duracion, row.nota_danza]
    );
    return mapItem(row);
  }
  const db = loadLocal();
  const curItems = db.worship_service_items.filter(it => it.service_id === serviceId);
  const nextOrden = data.orden ? parseInt(data.orden, 10) : (curItems.reduce((m, x) => Math.max(m, Number(x.orden || 0)), 0) + 1);
  const row = {
    id,
    service_id: serviceId,
    song_id: data.songId || null,
    orden: nextOrden,
    nombre: (data.nombre || '').trim(),
    tipo: data.tipo === 'adoracion' ? 'adoracion' : 'jubilo',
    nota: (data.nota || '').trim(),
    bpm: data.bpm ? parseInt(data.bpm, 10) : null,
    voz_principal: (data.vozPrincipal || '').trim(),
    youtube_url: (data.youtubeUrl || '').trim(),
    secuencia: data.secuencia === true || data.secuencia === 'true' || data.secuencia === 'Si' || data.secuencia === 'Sí',
    duracion: (data.duracion || '').trim(),
    nota_danza: (data.notaDanza || '').trim()
  };
  db.worship_service_items.push(row);
  saveLocal(db);
  return mapItem(row);
}

async function updateServiceItem(itemId, data) {
  if (hasPostgres) {
    const cur = await pool.query('SELECT * FROM worship_service_items WHERE id = $1', [itemId]);
    if (cur.rows.length === 0) return null;
    const c = cur.rows[0];
    const row = {
      orden: data.orden !== undefined ? parseInt(data.orden, 10) : c.orden,
      nombre: data.nombre !== undefined ? data.nombre.trim() : c.nombre,
      tipo: data.tipo !== undefined ? (data.tipo === 'adoracion' ? 'adoracion' : 'jubilo') : c.tipo,
      nota: data.nota !== undefined ? data.nota.trim() : (c.nota || ''),
      bpm: data.bpm !== undefined ? (data.bpm ? parseInt(data.bpm, 10) : null) : c.bpm,
      voz_principal: data.vozPrincipal !== undefined ? data.vozPrincipal.trim() : (c.voz_principal || ''),
      youtube_url: data.youtubeUrl !== undefined ? data.youtubeUrl.trim() : (c.youtube_url || ''),
      secuencia: data.secuencia !== undefined ? (data.secuencia === true || data.secuencia === 'true' || data.secuencia === 'Si' || data.secuencia === 'Sí') : Boolean(c.secuencia),
      duracion: data.duracion !== undefined ? data.duracion.trim() : (c.duracion || ''),
      nota_danza: data.notaDanza !== undefined ? data.notaDanza.trim() : (c.nota_danza || ''),
      modo_danza: data.modoDanza !== undefined ? (data.modoDanza === 'coreografia' ? 'coreografia' : 'libre') : (c.modo_danza || 'libre'),
      youtube_danza_url: data.youtubeDanzaUrl !== undefined ? data.youtubeDanzaUrl.trim() : (c.youtube_danza_url || '')
    };
    await pool.query(
      `UPDATE worship_service_items SET orden=$1, nombre=$2, tipo=$3, nota=$4, bpm=$5, voz_principal=$6, youtube_url=$7, secuencia=$8, duracion=$9, nota_danza=$10, modo_danza=$11, youtube_danza_url=$12 WHERE id=$13`,
      [row.orden, row.nombre, row.tipo, row.nota, row.bpm, row.voz_principal, row.youtube_url, row.secuencia, row.duracion, row.nota_danza, row.modo_danza, row.youtube_danza_url, itemId]
    );
    return mapItem({ id: itemId, service_id: c.service_id, song_id: c.song_id, ...row });
  }
  const db = loadLocal();
  const it = db.worship_service_items.find(x => x.id === itemId);
  if (!it) return null;
  if (data.orden !== undefined) it.orden = parseInt(data.orden, 10);
  if (data.nombre !== undefined) it.nombre = data.nombre.trim();
  if (data.tipo !== undefined) it.tipo = data.tipo === 'adoracion' ? 'adoracion' : 'jubilo';
  if (data.nota !== undefined) it.nota = data.nota.trim();
  if (data.bpm !== undefined) it.bpm = data.bpm ? parseInt(data.bpm, 10) : null;
  if (data.vozPrincipal !== undefined) it.voz_principal = data.vozPrincipal.trim();
  if (data.youtubeUrl !== undefined) it.youtube_url = data.youtubeUrl.trim();
  if (data.secuencia !== undefined) it.secuencia = (data.secuencia === true || data.secuencia === 'true' || data.secuencia === 'Si' || data.secuencia === 'Sí');
  if (data.duracion !== undefined) it.duracion = data.duracion.trim();
  if (data.notaDanza !== undefined) it.nota_danza = data.notaDanza.trim();
  if (data.modoDanza !== undefined) it.modo_danza = data.modoDanza === 'coreografia' ? 'coreografia' : 'libre';
  if (data.youtubeDanzaUrl !== undefined) it.youtube_danza_url = data.youtubeDanzaUrl.trim();
  saveLocal(db);
  return mapItem(it);
}

async function deleteServiceItem(itemId) {
  if (hasPostgres) {
    await pool.query('DELETE FROM worship_service_items WHERE id = $1', [itemId]);
  } else {
    const db = loadLocal();
    db.worship_service_items = db.worship_service_items.filter(x => x.id !== itemId);
    saveLocal(db);
  }
}

async function duplicateService(sourceId, newFecha, newTipoReunion) {
  const all = await listServices();
  const src = all.find(s => s.id === sourceId);
  if (!src) return null;
  const created = await createService({
    fecha: newFecha,
    tipoReunion: newTipoReunion || src.tipoReunion,
    titulo: (newTipoReunion || src.tipoReunion) === 'miercoles' ? 'Reunión General Miércoles' : 'Reunión General Domingo',
    turnoVoces: src.turnoVoces,
    turnoPalabraAdoracion: src.turnoPalabraAdoracion,
    turnoDanza: src.turnoDanza,
    notasDanza: src.notasDanza
  });
  for (const it of src.items) {
    await addServiceItem(created.id, {
      songId: it.songId,
      orden: it.orden,
      nombre: it.nombre,
      tipo: it.tipo,
      nota: it.nota,
      bpm: it.bpm,
      vozPrincipal: it.vozPrincipal,
      youtubeUrl: it.youtubeUrl,
      secuencia: it.secuencia,
      duracion: it.duracion,
      notaDanza: it.notaDanza
    });
  }
  return created;
}

module.exports = {
  seedWorshipIfEmpty,
  listSongs,
  createSong,
  updateSong,
  deleteSong,
  listServices,
  createService,
  updateService,
  deleteService,
  addServiceItem,
  updateServiceItem,
  deleteServiceItem,
  duplicateService
};
