CREATE TABLE IF NOT EXISTS page_visits (
    id SERIAL PRIMARY KEY,
    visited_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    session_id VARCHAR(100)
);

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(50) PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL,
    username VARCHAR(50) UNIQUE NOT NULL,
    email VARCHAR(100),
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'student',
    nivel VARCHAR(100),
    foto_url TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS classes (
    id VARCHAR(50) PRIMARY KEY,
    titulo VARCHAR(150) NOT NULL,
    nivel VARCHAR(100) NOT NULL,
    numero_clase INTEGER,
    youtube_id VARCHAR(50),
    ppt_url TEXT,
    apunte_url TEXT,
    descripcion TEXT,
    anexos_youtube TEXT,
    visible BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS evaluations (
    id VARCHAR(50) PRIMARY KEY,
    titulo VARCHAR(150) NOT NULL,
    nivel VARCHAR(100) NOT NULL,
    puntaje_total NUMERIC(5, 2) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS grades (
    id VARCHAR(50) PRIMARY KEY,
    student_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    evaluation_id VARCHAR(50) REFERENCES evaluations(id) ON DELETE CASCADE,
    unidad VARCHAR(150) NOT NULL,
    puntaje_obtenido NUMERIC(5, 2) NOT NULL,
    puntaje_total NUMERIC(5, 2) NOT NULL,
    nota NUMERIC(3, 1) NOT NULL,
    porcentaje INTEGER NOT NULL,
    observaciones TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS attendance (
    id VARCHAR(50) PRIMARY KEY,
    class_id VARCHAR(50) REFERENCES classes(id) ON DELETE CASCADE,
    student_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'presente',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(student_id, class_id)
);

-- Inserción de usuario administrador por defecto si no existe
INSERT INTO users (id, nombre, username, password_hash, role, nivel)
VALUES ('u_admin_1', 'Director Escuela Discipulado Christopher RodVal', 'admin', '$2a$10$eDMfTFgVUa33odqN2SGvnusyAsfdl47uVGB88f2nK9FkaL8JBn3S6', 'admin', 'Admin')
ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, nombre = EXCLUDED.nombre;

-- Inserción de un paidagogo por defecto si no existe
INSERT INTO users (id, nombre, username, password_hash, role, nivel)
VALUES ('u_paidagogo_1', 'Paidagogo Juan Pérez', 'paidagogo1', '$2a$10$kF.UDTrmiK6Bu2PLhs1XAunqAy.QUMyrIfI4DOLpQcGbrLY34u8sa', 'paidagogo', 'Nivel 1: Corderitos')
ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, nivel = EXCLUDED.nivel;

CREATE TABLE IF NOT EXISTS nota_noa (
    id SERIAL PRIMARY KEY,
    pedagogo_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    evaluacion_id VARCHAR(50) REFERENCES evaluations(id) ON DELETE CASCADE,
    archivo_url TEXT NOT NULL,
    fecha_subida TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE grades ADD COLUMN IF NOT EXISTS unidad VARCHAR(150);
ALTER TABLE grades ADD COLUMN IF NOT EXISTS puntaje_total NUMERIC(5, 2);
ALTER TABLE grades ADD COLUMN IF NOT EXISTS evaluation_id VARCHAR(50) REFERENCES evaluations(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS prayer_requests (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(100),
    motivo TEXT NOT NULL,
    fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================================
-- ÁREA DE ADORACIÓN Y DANZA (Repertorio + Programación Semanal/Mensual)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS worship_songs (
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
);

CREATE TABLE IF NOT EXISTS worship_services (
    id VARCHAR(50) PRIMARY KEY,
    fecha DATE NOT NULL,
    tipo_reunion VARCHAR(20) NOT NULL DEFAULT 'domingo',
    titulo VARCHAR(180),
    turno_voces TEXT,
    turno_palabra_adoracion TEXT,
    turno_danza TEXT,
    notas_danza TEXT,
    asistentes_presenciales INTEGER,
    notas_asistencia TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS worship_service_items (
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
);

-- ==========================================================================
-- ENSAYOS DE ADORACIÓN
-- ==========================================================================
CREATE TABLE IF NOT EXISTS worship_rehearsals (
    id VARCHAR(50) PRIMARY KEY,
    user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    semana_inicio DATE NOT NULL,
    fecha DATE NOT NULL,
    nota TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================================
-- FINANZAS (Acceso estricto: Admin + usuarios con permiso_finanzas)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS finance_projects (
    id VARCHAR(50) PRIMARY KEY,
    nombre VARCHAR(180) NOT NULL,
    descripcion TEXT,
    meta_monto INTEGER DEFAULT 0,
    estado VARCHAR(20) DEFAULT 'activo',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS finance_transactions (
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
);


-- ==========================================================================
-- ORGANIGRAMA VISUAL DE MINISTERIOS & CHAT LÍDERES -> HERMANOS
-- ==========================================================================
CREATE TABLE IF NOT EXISTS ministries (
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
);

CREATE TABLE IF NOT EXISTS ministry_members (
    id VARCHAR(50) PRIMARY KEY,
    ministry_id VARCHAR(50) REFERENCES ministries(id) ON DELETE CASCADE,
    user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    funcion VARCHAR(140),
    es_lider BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(ministry_id, user_id)
);

CREATE TABLE IF NOT EXISTS ministry_messages (
    id VARCHAR(50) PRIMARY KEY,
    ministry_id VARCHAR(50) REFERENCES ministries(id) ON DELETE CASCADE,
    sender_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    mensaje TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================================
-- NOTIFICACIONES PUSH WEB (GRATIS)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS notifications_config (
    key VARCHAR(60) PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
    id VARCHAR(60) PRIMARY KEY,
    user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    endpoint TEXT UNIQUE NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notification_logs (
    id VARCHAR(80) PRIMARY KEY,
    dedup_key VARCHAR(120) UNIQUE,
    titulo VARCHAR(200),
    mensaje TEXT,
    enviados INTEGER DEFAULT 0,
    sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Nuevo usuario Admin: Christopher Rodval / 100501
INSERT INTO users (id, nombre, username, email, password_hash, role, nivel)
VALUES ('u_admin_chris', 'Christopher Rodríguez Valdenegro', 'Christopher Rodval', 'chris.rodval@gmail.com', '$2a$10$2DXYvFZJroFsUFLBWpqy8e9IH4b54Mhu3esyo0zaEJslKYbBq1Vni', 'admin', 'Admin')
ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, nombre = EXCLUDED.nombre, role = 'admin', email = EXCLUDED.email;

-- ==========================================================================
-- CUNA PROFÉTICA (Ministerio Infantil)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS cuna_children (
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
);

CREATE TABLE IF NOT EXISTS cuna_sessions (
    id VARCHAR(50) PRIMARY KEY,
    service_id VARCHAR(50) REFERENCES worship_services(id) ON DELETE SET NULL,
    fecha DATE NOT NULL,
    titulo VARCHAR(180),
    maestros TEXT,
    leccion VARCHAR(220),
    notas TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cuna_attendance (
    id VARCHAR(60) PRIMARY KEY,
    session_id VARCHAR(50) REFERENCES cuna_sessions(id) ON DELETE CASCADE,
    child_id VARCHAR(50) REFERENCES cuna_children(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'presente',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(session_id, child_id)
);

-- ==========================================================================
-- MINISTERIO DE EVANGELISMO
-- ==========================================================================
CREATE TABLE IF NOT EXISTS evangelism_activities (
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
);

CREATE TABLE IF NOT EXISTS evangelism_contacts (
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
);

-- ==========================================================================
-- REPORTES PASTORALES CON IA (Semanal y Mensual)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS pastoral_reports (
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
);

-- ==========================================================================
-- BIBLIA DIGITAL (Resaltados, notas y progreso por usuario)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS bible_highlights (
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
);

CREATE TABLE IF NOT EXISTS bible_progress (
    user_id VARCHAR(50) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    version_code VARCHAR(20) DEFAULT 'rv1960',
    book INTEGER DEFAULT 43,
    chapter INTEGER DEFAULT 1,
    font_size INTEGER DEFAULT 18,
    theme VARCHAR(20) DEFAULT 'claro',
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================================
-- COMENTARIOS ESTILO GOOGLE CLASSROOM EN AVISOS & CHATS PRIVADOS
-- ==========================================================================
CREATE TABLE IF NOT EXISTS ministry_message_replies (
    id VARCHAR(60) PRIMARY KEY,
    message_id VARCHAR(60) REFERENCES ministry_messages(id) ON DELETE CASCADE,
    sender_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    mensaje TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS private_messages (
    id VARCHAR(60) PRIMARY KEY,
    sender_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    receiver_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    mensaje TEXT NOT NULL,
    leido BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================================
-- AUTOMATIZACIONES DE NOTIFICACIONES (EDITABLES / CREABLES)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS notification_automations (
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
);

-- ==========================================================================
-- SESIONES PERSISTENTES (45+ días, sobreviven reinicios y deploys)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS user_sessions (
    sid VARCHAR(255) PRIMARY KEY,
    sess JSONB NOT NULL,
    expire TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expire ON user_sessions (expire);

-- ==========================================================================
-- ARCHIVO ESCUELA DE DISCIPULADO 2026 & LOG DE PROMOCIONES
-- ==========================================================================
ALTER TABLE classes ADD COLUMN IF NOT EXISTS archived BOOLEAN DEFAULT FALSE;
ALTER TABLE classes ADD COLUMN IF NOT EXISTS archive_year INTEGER;
ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS archived BOOLEAN DEFAULT FALSE;
ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS archive_year INTEGER;

CREATE TABLE IF NOT EXISTS discipulado_promotions_log (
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
);

-- ==========================================================================
-- CONSEJERÍA PASTORAL
-- ==========================================================================
CREATE TABLE IF NOT EXISTS counseling_requests (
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
);

-- ==========================================================================
-- NOTAS DE LÍDERES (Se incluyen en informes semanales y mensuales)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS leader_notes (
    id VARCHAR(60) PRIMARY KEY,
    ministry_slug VARCHAR(60) NOT NULL,
    author_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    author_nombre VARCHAR(180),
    nota TEXT NOT NULL,
    incluir_en_reporte BOOLEAN DEFAULT TRUE,
    fecha DATE DEFAULT CURRENT_DATE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================================================
-- BANDEJA DE NOTIFICACIONES POR USUARIO (Chats y Notificaciones)
-- ==========================================================================
CREATE TABLE IF NOT EXISTS user_notifications (
    id VARCHAR(60) PRIMARY KEY,
    user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    titulo VARCHAR(200) NOT NULL,
    mensaje TEXT NOT NULL,
    url VARCHAR(180) DEFAULT '/',
    tipo VARCHAR(30) DEFAULT 'aviso',
    leida BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Hilos de chat cerrados permanentemente por un líder/admin (historial preservado)
CREATE TABLE IF NOT EXISTS closed_chat_threads (
    thread_key VARCHAR(120) PRIMARY KEY,
    closed_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    closed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Relaciones familiares / parentescos en Registro de Hermandad
CREATE TABLE IF NOT EXISTS member_relationships (
    id VARCHAR(60) PRIMARY KEY,
    user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    related_user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    relacion VARCHAR(60) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Respuestas de formularios / pruebas interactivas de Discipulado
CREATE TABLE IF NOT EXISTS evaluation_submissions (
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
);

-- Puntajes del juego escondido IFDP Runner
CREATE TABLE IF NOT EXISTS game_scores (
    id VARCHAR(60) PRIMARY KEY,
    user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    player_name VARCHAR(120) NOT NULL,
    score INTEGER NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

