-- ============================================================
-- Casa Barro · Migración 001
-- Rol Soporte, recuperación de contraseña y bitácora de correos.
-- La ejecuta automáticamente backend/server.js al arrancar
-- (una sola vez; queda registrada en migraciones_aplicadas).
-- ============================================================

-- ------------------------------------------------------------
-- 1. Catálogo de roles del sistema (incluye el nuevo rol Soporte)
--    usuarios.rol guarda la clave del rol.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles_sistema (
    clave TEXT PRIMARY KEY,
    etiqueta TEXT NOT NULL,
    descripcion TEXT NOT NULL,
    es_interno INTEGER NOT NULL DEFAULT 1,
    acceso_finanzas INTEGER NOT NULL DEFAULT 0,
    acceso_configuracion_critica INTEGER NOT NULL DEFAULT 0,
    gestiona_tickets INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO roles_sistema
    (clave, etiqueta, descripcion, es_interno, acceso_finanzas, acceso_configuracion_critica, gestiona_tickets)
VALUES
    ('admin',     'Administrador', 'Control completo del sistema.',                                   1, 1, 1, 1),
    ('vendedor',  'Ventas',        'CRM, clientes, órdenes y pagos.',                                 1, 1, 0, 1),
    ('logistica', 'Logística',     'SCM, inventario, insumos y entregas.',                            1, 0, 0, 0),
    ('soporte',   'Soporte',       'Visualiza, gestiona y responde tickets de soporte de clientes.',  1, 0, 0, 1),
    ('cliente',   'Cliente',       'Cliente de la tienda en línea.',                                  0, 0, 0, 0);

-- ------------------------------------------------------------
-- 2. Tokens de recuperación de contraseña
--    Solo se guarda el hash SHA-256 del token; expira_en/usado_en en ms.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    creado_en INTEGER NOT NULL,
    expira_en INTEGER NOT NULL,
    usado_en INTEGER,
    ip_solicitud TEXT,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_password_resets_usuario ON password_resets (usuario_id, usado_en);
CREATE INDEX IF NOT EXISTS ix_password_resets_expira ON password_resets (expira_en);

-- ------------------------------------------------------------
-- 3. Bitácora de correos (Gmail SMTP): enviados, omitidos o con error
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS correos_enviados (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    destinatario TEXT NOT NULL,
    asunto TEXT NOT NULL,
    tipo TEXT NOT NULL,
    estado TEXT NOT NULL CHECK (estado IN ('enviado', 'error', 'omitido')),
    error TEXT,
    fecha DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS ix_correos_enviados_fecha ON correos_enviados (fecha);

-- ------------------------------------------------------------
-- 4. Índice para el panel de soporte (filtro por estado)
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ix_tickets_estado_fecha ON tickets_atencion (estado, fecha);
