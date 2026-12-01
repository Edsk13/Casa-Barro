const path = require('path');

// Variables de entorno (.env en la raíz del proyecto): correo Gmail SMTP, CAPTCHA, URL pública
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });

const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const fs = require('fs');
const multer = require('multer');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(cors());
app.use(express.json());
app.use(medidasSeguridadBasicas);

// Servir el frontend desde la raíz del proyecto
const frontendPath = path.resolve(__dirname, '..');
app.use(express.static(frontendPath));

// ============================================================
// IMÁGENES DE PRODUCTOS
// ============================================================

const productosImagenesPath = path.join(
    frontendPath,
    'img',
    'productos'
);

fs.mkdirSync(
    productosImagenesPath,
    { recursive: true }
);

const almacenamientoImagenProducto = multer.diskStorage({

    destination: function(req, file, cb) {
        cb(null, productosImagenesPath);
    },

    filename: function(req, file, cb) {

        const extension =
            path.extname(file.originalname).toLowerCase();

        const nombreBase =
            path.parse(file.originalname).name
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-zA-Z0-9_-]/g, '-')
                .replace(/-+/g, '-')
                .replace(/^-|-$/g, '')
                .toLowerCase();

        cb(
            null,
            `${nombreBase}-${Date.now()}${extension}`
        );
    }
});

const subirImagenProducto = multer({

    storage: almacenamientoImagenProducto,

    limits: {
        fileSize: 5 * 1024 * 1024
    },

    fileFilter: function(req, file, cb) {

        const permitidos = [
            'image/jpeg',
            'image/png',
            'image/webp'
        ];

        if (!permitidos.includes(file.mimetype)) {

            return cb(
                new Error(
                    'Solo se permiten imágenes JPG, PNG o WEBP.'
                )
            );
        }

        cb(null, true);
    }
});

// ============================================================
// CONFIGURACIÓN DE LA BASE DE DATOS
// ============================================================
const dbPath = path.resolve(__dirname, 'database.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {

    if (err) {
        return console.error(
            'Error SQLite:',
            err.message
        );
    }
    console.log(
        'Conectado a SQLite.'
    );
    db.serialize(() => {
        // Integridad referencial: SQLite no la aplica a menos que se active en cada conexión
        db.run('PRAGMA foreign_keys = ON');
        inicializarTablas();
        recalcularDisponibilidadTodosProductos(
            error => {
                if (error) {console.error('Error recalculando disponibilidad:',error.message);
                    return;
                }
                console.log('Disponibilidad de productos recalculada.');
            }
        );
    });
});

function asegurarColumna(tabla, columna, definicion) {
    db.all(`PRAGMA table_info(${tabla})`, [], (err, columnas) => {
        if (err) return console.error(`Error revisando tabla ${tabla}:`, err.message);
        if (!columnas.some(col => col.name === columna)) {
            db.run(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${definicion}`, (error) => {
                if (error) console.error(`Error agregando ${tabla}.${columna}:`, error.message);
                else console.log(`SCM: columna agregada ${tabla}.${columna}`);
            });
        }
    });
}

function inicializarTablas() {
    db.run(`CREATE TABLE IF NOT EXISTS productos (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT, precio REAL, estado TEXT DEFAULT 'disponible')`);
    db.run(`CREATE TABLE IF NOT EXISTS clientes (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, correo TEXT UNIQUE NOT NULL, telefono TEXT, empresa TEXT, fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP, estado TEXT DEFAULT 'activo', etapa_crm TEXT DEFAULT 'Prospecto')`);
    db.run(`CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, correo TEXT UNIQUE NOT NULL, password TEXT NOT NULL, rol TEXT DEFAULT 'cliente', empresa TEXT, telefono TEXT, fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP)`);
    db.run(`CREATE TABLE IF NOT EXISTS interacciones (id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER, usuario_id INTEGER, tipo TEXT, descripcion TEXT, fecha DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (cliente_id) REFERENCES clientes(id), FOREIGN KEY (usuario_id) REFERENCES usuarios(id))`);
    db.run(`CREATE TABLE IF NOT EXISTS bitacora_actividad (id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER, usuario_nombre TEXT NOT NULL, rol TEXT NOT NULL, accion TEXT NOT NULL, modulo TEXT NOT NULL, descripcion TEXT NOT NULL, entidad TEXT, entidad_id INTEGER, fecha DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (usuario_id) REFERENCES usuarios(id))`);
    
    // SCM - Ampliación modelo producto
    asegurarColumna('productos', 'descripcion', 'TEXT');
    asegurarColumna('productos', 'categoria', 'TEXT');
    asegurarColumna('productos', 'stock_actual', 'INTEGER DEFAULT 0');
    asegurarColumna('productos', 'stock_minimo', 'INTEGER DEFAULT 0');
    asegurarColumna('productos', 'proveedor_id', 'INTEGER');
    asegurarColumna('productos', 'costo_unitario', 'REAL DEFAULT 0');
    asegurarColumna('productos', 'estrategia_logistica', "TEXT DEFAULT 'PULL'");

    // Información del catálogo público
    asegurarColumna(
        'productos',
        'imagen',
        'TEXT'
    );

    asegurarColumna(
        'productos',
        'imagen_posicion',
        "TEXT NOT NULL DEFAULT 'center'"
    );

    asegurarColumna(
        'productos',
        'publicado',
        'INTEGER NOT NULL DEFAULT 0'
    );

    asegurarColumna(
        'productos',
        'etiqueta',
        'TEXT'
    );

    asegurarColumna(
        'productos',
        'etiqueta_tipo',
        'TEXT'
    );

    asegurarColumna(
        'productos',
        'orden_catalogo',
        'INTEGER NOT NULL DEFAULT 999'
    );

    db.run(`CREATE TABLE IF NOT EXISTS proveedores (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, contacto TEXT, correo TEXT, telefono TEXT, estado TEXT DEFAULT 'activo', fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP)`);
    db.run(`CREATE TABLE IF NOT EXISTS insumos (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, descripcion TEXT, proveedor_id INTEGER, costo_porcion REAL DEFAULT 0, estado TEXT DEFAULT 'activo', fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (proveedor_id) REFERENCES proveedores(id))`);
    db.run(`CREATE TABLE IF NOT EXISTS inventario (id INTEGER PRIMARY KEY AUTOINCREMENT, insumo_id INTEGER NOT NULL UNIQUE, stock_actual INTEGER DEFAULT 0, stock_minimo INTEGER DEFAULT 0, fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (insumo_id) REFERENCES insumos(id))`);
    db.run(`CREATE TABLE IF NOT EXISTS producto_insumo (id INTEGER PRIMARY KEY AUTOINCREMENT, producto_id INTEGER NOT NULL, insumo_id INTEGER NOT NULL, porciones_requeridas INTEGER NOT NULL DEFAULT 1, FOREIGN KEY (producto_id) REFERENCES productos(id), FOREIGN KEY (insumo_id) REFERENCES insumos(id), UNIQUE(producto_id, insumo_id))`);
    db.run(`CREATE TABLE IF NOT EXISTS movimientos_inventario (id INTEGER PRIMARY KEY AUTOINCREMENT, producto_id INTEGER, insumo_id INTEGER, tipo TEXT NOT NULL, cantidad INTEGER NOT NULL, motivo TEXT NOT NULL, usuario_id INTEGER, fecha DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (producto_id) REFERENCES productos(id), FOREIGN KEY (insumo_id) REFERENCES insumos(id), FOREIGN KEY (usuario_id) REFERENCES usuarios(id))`);
    db.run(`CREATE TABLE IF NOT EXISTS pedidos (id INTEGER PRIMARY KEY AUTOINCREMENT, producto_id INTEGER, insumo_id INTEGER, proveedor_id INTEGER, cantidad INTEGER NOT NULL, tipo TEXT NOT NULL, estado TEXT DEFAULT 'pendiente', origen TEXT DEFAULT 'MANUAL', usuario_id INTEGER, fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP, fecha_surtido DATETIME, FOREIGN KEY (producto_id) REFERENCES productos(id), FOREIGN KEY (insumo_id) REFERENCES insumos(id), FOREIGN KEY (proveedor_id) REFERENCES proveedores(id), FOREIGN KEY (usuario_id) REFERENCES usuarios(id))`);
    db.run(`CREATE TABLE IF NOT EXISTS movimientos_logisticos (id INTEGER PRIMARY KEY AUTOINCREMENT, pedido_id INTEGER, tipo TEXT, descripcion TEXT, estado TEXT, usuario_id INTEGER, fecha DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (pedido_id) REFERENCES pedidos(id), FOREIGN KEY (usuario_id) REFERENCES usuarios(id))`);
    db.run(`CREATE TABLE IF NOT EXISTS scm_config (id INTEGER PRIMARY KEY, nivel_scm TEXT DEFAULT 'Inicial', fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP)`);
    db.run(`INSERT OR IGNORE INTO scm_config (id, nivel_scm) VALUES (1, 'Inicial')`);
    // ============================================================
    // ERP - NÚCLEO EMPRESARIAL
    // ============================================================

    db.run(`
        CREATE TABLE IF NOT EXISTS ordenes_empresariales(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cliente_id INTEGER NOT NULL,
            fecha DATETIME DEFAULT CURRENT_TIMESTAMP,
            estado TEXT NOT NULL DEFAULT 'pendiente',
            total REAL NOT NULL DEFAULT 0,
            usuario_id INTEGER,
            inventario_aplicado INTEGER NOT NULL DEFAULT 0,
            fecha_procesado DATETIME,
            FOREIGN KEY(cliente_id) REFERENCES clientes(id),
            FOREIGN KEY(usuario_id) REFERENCES usuarios(id)
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS orden_detalle(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            orden_id INTEGER NOT NULL,
            producto_id INTEGER NOT NULL,
            cantidad INTEGER NOT NULL,
            precio_unitario REAL NOT NULL,
            subtotal REAL NOT NULL,
            FOREIGN KEY(orden_id) REFERENCES ordenes_empresariales(id),
            FOREIGN KEY(producto_id) REFERENCES productos(id)
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS procesos_erp(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            orden_id INTEGER,
            tipo TEXT NOT NULL,
            descripcion TEXT,
            estado TEXT,
            usuario_id INTEGER,
            fecha DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(orden_id) REFERENCES ordenes_empresariales(id),
            FOREIGN KEY(usuario_id) REFERENCES usuarios(id)
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS recursos_erp(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tipo TEXT NOT NULL,
            nombre TEXT NOT NULL,
            descripcion TEXT,
            estado TEXT NOT NULL DEFAULT 'activo',
            fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS reportes_erp(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tipo TEXT NOT NULL,
            nombre TEXT NOT NULL,
            datos_json TEXT,
            usuario_id INTEGER,
            fecha_generacion DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(usuario_id) REFERENCES usuarios(id)
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS erp_config(
            id INTEGER PRIMARY KEY,
            nivel TEXT NOT NULL DEFAULT 'Básico',
            fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    db.run(`
        INSERT OR IGNORE INTO erp_config(id,nivel)
        VALUES(1,'Básico')
    `);

    // Compatibilidad si ya habías creado la tabla
    // con la primera versión del Día 1.
    asegurarColumna(
        'ordenes_empresariales',
        'inventario_aplicado',
        'INTEGER NOT NULL DEFAULT 0'
    );

    asegurarColumna(
        'ordenes_empresariales',
        'fecha_procesado',
        'DATETIME'
    );

    // Si hiciste pruebas con los estados de la propuesta anterior,
    // los adaptamos a los estados originales de Casa Barro.
    db.run(`
        UPDATE ordenes_empresariales
        SET estado='pendiente'
        WHERE estado='confirmada'
    `);

    db.run(`
        UPDATE ordenes_empresariales
        SET estado='preparacion'
        WHERE estado='procesando'
    `);

    db.run(`
        UPDATE ordenes_empresariales
        SET estado='entregado'
        WHERE estado='procesada'
    `);

    // SCM - Reposición por insumo y recepción de pedidos
    asegurarColumna('insumos','estrategia_reposicion',"TEXT NOT NULL DEFAULT 'PUSH'");
    asegurarColumna('insumos', 'dias_cobertura', 'INTEGER NOT NULL DEFAULT 7');
    asegurarColumna('pedidos', 'cantidad_recibida', 'INTEGER NOT NULL DEFAULT 0');
    asegurarColumna('pedidos', 'costo_unitario', 'REAL NOT NULL DEFAULT 0');
    asegurarColumna('pedidos', 'observaciones', 'TEXT');
    asegurarColumna('pedidos', 'fecha_pedido', 'DATETIME');

    db.get(`SELECT * FROM usuarios WHERE correo = ?`, ['admin@casabarro.com'], (err, row) => {
        if (err) return console.error('Error verificando admin inicial:', err.message);
        if (!row) {
            hashearPasswordTienda(process.env.ADMIN_PASSWORD || 'admin123').then(hashInicial => {
                db.run(
                    `INSERT INTO usuarios (nombre, correo, password, rol, telefono) VALUES (?, ?, ?, ?, ?)`,
                    ['Administrador Maestro', 'admin@casabarro.com', hashInicial, 'admin', '4491234567'],
                    (errInsert) => {
                        if (!errInsert) {
                            console.log('Cuenta de Admin inicial creada automáticamente.');
                            if (!process.env.ADMIN_PASSWORD) console.warn('Seguridad: cambia la contraseña inicial del administrador (o define ADMIN_PASSWORD).');
                        }
                    }
                );
            });
        }
    });

    // Etapa 4: esquema de negocio electrónico (carrito, pagos, promociones, etc.)
    migrarEtapa4(db)
        .then(() => inicializarSeguridadTienda())
        .then(() => aplicarMigracionesSQL())
        .then(() => verificarConexionCorreo());
}

// ============================================================
// ETAPA 4 - NEGOCIO ELECTRÓNICO: ESQUEMA DE BASE DE DATOS (Día 1)
// ------------------------------------------------------------
// - Idempotente: se puede ejecutar en cada arranque sin duplicar nada.
// - No borra ni modifica datos existentes de CRM / SCM / ERP.
// - Reutiliza ordenes_empresariales + orden_detalle como "pedido"
//   del cliente (el ERP integra, no duplica). La tabla `pedidos`
//   existente pertenece a SCM (reposición a proveedores).
// ============================================================

function crearHelpersEtapa4(db) {
    const run = (sql, params = []) => new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });

    const all = (sql, params = []) => new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
    });

    const get = (sql, params = []) => new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
    });

    return { run, all, get };
}

const CATEGORIAS_ETAPA4 = [
    ['alimentos', 'Alimentos', 1],
    ['calientes', 'Bebidas calientes', 2],
    ['frias', 'Bebidas frías', 3],
    ['postres', 'Postres', 4]
];

const PROMOCIONES_ETAPA4 = [
    // codigo, nombre, descripcion, tipo, valor, solo_registrados, destacada
    ['MAÑANAS15', 'Mañanas de Café', 'Lunes a jueves: 10% de descuento en tu pedido de la mañana.', 'porcentaje', 10, 0, 1],
    ['VIERNES20', 'Viernes de Enchiladas', 'Viernes: 20% de descuento para comenzar bien el fin de semana.', 'porcentaje', 20, 0, 1],
    ['SOYCLIENTE15', 'Cliente Frecuente', '15% de descuento para usuarios registrados del Club Casa Barro.', 'porcentaje', 15, 1, 0]
];

async function agregarColumnaEtapa4(h, tabla, columna, definicion) {
    const columnas = await h.all(`PRAGMA table_info(${tabla})`);
    if (columnas.some(c => c.name === columna)) return false;
    await h.run(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${definicion}`);
    console.log(`Etapa 4: columna agregada ${tabla}.${columna}`);
    return true;
}

async function migrarEtapa4(db) {
    const h = crearHelpersEtapa4(db);

    // IMPORTANTE: la primera llamada a db se hace de forma síncrona
    // (antes de cualquier await) para quedar encolada después de
    // inicializarTablas() dentro de db.serialize().
    const primeraConsulta = h.all('PRAGMA table_info(productos)');

    try {
        await primeraConsulta;

        // --------------------------------------------------------
        // 1. TABLAS NUEVAS
        // --------------------------------------------------------
        await h.run(`
            CREATE TABLE IF NOT EXISTS categorias (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                clave TEXT NOT NULL UNIQUE,
                nombre TEXT NOT NULL,
                orden INTEGER NOT NULL DEFAULT 0,
                estado TEXT NOT NULL DEFAULT 'activo'
                    CHECK (estado IN ('activo','inactivo'))
            )
        `);

        await h.run(`
            CREATE TABLE IF NOT EXISTS impuestos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nombre TEXT NOT NULL UNIQUE,
                porcentaje REAL NOT NULL CHECK (porcentaje >= 0 AND porcentaje <= 100),
                estado TEXT NOT NULL DEFAULT 'activo'
                    CHECK (estado IN ('activo','inactivo')),
                fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await h.run(`
            CREATE TABLE IF NOT EXISTS promociones (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                codigo TEXT NOT NULL UNIQUE,
                nombre TEXT NOT NULL,
                descripcion TEXT,
                tipo_descuento TEXT NOT NULL DEFAULT 'porcentaje'
                    CHECK (tipo_descuento IN ('porcentaje','monto')),
                valor REAL NOT NULL CHECK (valor > 0),
                aplica_a TEXT NOT NULL DEFAULT 'todo'
                    CHECK (aplica_a IN ('todo','categoria','producto')),
                categoria_id INTEGER,
                producto_id INTEGER,
                solo_registrados INTEGER NOT NULL DEFAULT 0,
                destacada INTEGER NOT NULL DEFAULT 0,
                fecha_inicio DATETIME,
                fecha_fin DATETIME,
                estado TEXT NOT NULL DEFAULT 'activa'
                    CHECK (estado IN ('activa','inactiva')),
                fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (categoria_id) REFERENCES categorias(id),
                FOREIGN KEY (producto_id) REFERENCES productos(id)
            )
        `);

        await h.run(`
            CREATE TABLE IF NOT EXISTS carrito (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cliente_id INTEGER NOT NULL,
                estado TEXT NOT NULL DEFAULT 'activo'
                    CHECK (estado IN ('activo','convertido','abandonado')),
                fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP,
                fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (cliente_id) REFERENCES clientes(id)
            )
        `);

        await h.run(`
            CREATE TABLE IF NOT EXISTS carrito_detalle (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                carrito_id INTEGER NOT NULL,
                producto_id INTEGER NOT NULL,
                cantidad INTEGER NOT NULL CHECK (cantidad > 0),
                precio_unitario REAL NOT NULL CHECK (precio_unitario >= 0),
                opciones_json TEXT,
                nota TEXT,
                FOREIGN KEY (carrito_id) REFERENCES carrito(id) ON DELETE CASCADE,
                FOREIGN KEY (producto_id) REFERENCES productos(id)
            )
        `);

        await h.run(`
            CREATE TABLE IF NOT EXISTS pagos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pedido_id INTEGER NOT NULL UNIQUE,
                monto REAL NOT NULL CHECK (monto >= 0),
                metodo_pago TEXT NOT NULL
                    CHECK (metodo_pago IN ('tarjeta','transferencia','efectivo','monedero')),
                estado TEXT NOT NULL DEFAULT 'pendiente'
                    CHECK (estado IN ('pendiente','aprobado','rechazado','reembolsado')),
                referencia TEXT,
                fecha DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (pedido_id) REFERENCES ordenes_empresariales(id)
            )
        `);

        await h.run(`
            CREATE TABLE IF NOT EXISTS tickets_atencion (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cliente_id INTEGER NOT NULL,
                pedido_id INTEGER,
                asunto TEXT NOT NULL,
                mensaje TEXT NOT NULL,
                estado TEXT NOT NULL DEFAULT 'abierto'
                    CHECK (estado IN ('abierto','en_proceso','respondido','cerrado')),
                fecha DATETIME DEFAULT CURRENT_TIMESTAMP,
                respuesta TEXT,
                fecha_respuesta DATETIME,
                usuario_respuesta_id INTEGER,
                FOREIGN KEY (cliente_id) REFERENCES clientes(id),
                FOREIGN KEY (pedido_id) REFERENCES ordenes_empresariales(id),
                FOREIGN KEY (usuario_respuesta_id) REFERENCES usuarios(id)
            )
        `);

        await h.run(`
            CREATE TABLE IF NOT EXISTS monedero (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cliente_id INTEGER NOT NULL UNIQUE,
                saldo REAL NOT NULL DEFAULT 0 CHECK (saldo >= 0),
                fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (cliente_id) REFERENCES clientes(id)
            )
        `);

        await h.run(`
            CREATE TABLE IF NOT EXISTS monedero_movimientos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                monedero_id INTEGER NOT NULL,
                tipo TEXT NOT NULL
                    CHECK (tipo IN ('recarga','compra','reembolso','ajuste')),
                monto REAL NOT NULL,
                saldo_resultante REAL NOT NULL CHECK (saldo_resultante >= 0),
                concepto TEXT,
                pedido_id INTEGER,
                usuario_id INTEGER,
                fecha DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (monedero_id) REFERENCES monedero(id),
                FOREIGN KEY (pedido_id) REFERENCES ordenes_empresariales(id),
                FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
            )
        `);

        // --------------------------------------------------------
        // 2. COLUMNAS NUEVAS EN TABLAS EXISTENTES
        // --------------------------------------------------------
        // Productos (catálogo / comercialización)
        await agregarColumnaEtapa4(h, 'productos', 'categoria_id', 'INTEGER REFERENCES categorias(id)');
        await agregarColumnaEtapa4(h, 'productos', 'destacado', 'INTEGER NOT NULL DEFAULT 0');
        await agregarColumnaEtapa4(h, 'productos', 'es_novedad', 'INTEGER NOT NULL DEFAULT 0');

        // Clientes <-> Usuarios (cuenta de tienda enlazada al CRM)
        await agregarColumnaEtapa4(h, 'clientes', 'usuario_id', 'INTEGER REFERENCES usuarios(id)');
        await agregarColumnaEtapa4(h, 'clientes', 'direccion', 'TEXT');
        await agregarColumnaEtapa4(h, 'usuarios', 'direccion', 'TEXT');
        await agregarColumnaEtapa4(h, 'usuarios', 'estado', "TEXT NOT NULL DEFAULT 'activo'");

        // Pedido de tienda = orden empresarial del ERP
        await agregarColumnaEtapa4(h, 'ordenes_empresariales', 'canal', "TEXT NOT NULL DEFAULT 'interno'");
        await agregarColumnaEtapa4(h, 'ordenes_empresariales', 'subtotal', 'REAL NOT NULL DEFAULT 0');
        await agregarColumnaEtapa4(h, 'ordenes_empresariales', 'descuento', 'REAL NOT NULL DEFAULT 0');
        await agregarColumnaEtapa4(h, 'ordenes_empresariales', 'impuesto', 'REAL NOT NULL DEFAULT 0');
        await agregarColumnaEtapa4(h, 'ordenes_empresariales', 'porcentaje_impuesto', 'REAL NOT NULL DEFAULT 0');
        await agregarColumnaEtapa4(h, 'ordenes_empresariales', 'promocion_id', 'INTEGER REFERENCES promociones(id)');
        await agregarColumnaEtapa4(h, 'ordenes_empresariales', 'tipo_entrega', "TEXT NOT NULL DEFAULT 'sucursal'");
        await agregarColumnaEtapa4(h, 'ordenes_empresariales', 'direccion_entrega', 'TEXT');
        await agregarColumnaEtapa4(h, 'ordenes_empresariales', 'propina', 'REAL NOT NULL DEFAULT 0');

        await agregarColumnaEtapa4(h, 'orden_detalle', 'opciones_json', 'TEXT');
        await agregarColumnaEtapa4(h, 'orden_detalle', 'nota', 'TEXT');

        // --------------------------------------------------------
        // 3. DATOS SEMILLA Y ENLACES (sin pisar lo existente)
        // --------------------------------------------------------
        for (const [clave, nombre, orden] of CATEGORIAS_ETAPA4) {
            await h.run(
                'INSERT OR IGNORE INTO categorias (clave, nombre, orden) VALUES (?, ?, ?)',
                [clave, nombre, orden]
            );
        }

        // Categorías que existan en productos pero no estén en la base
        const huerfanas = await h.all(`
            SELECT DISTINCT LOWER(TRIM(categoria)) AS clave
            FROM productos
            WHERE categoria IS NOT NULL AND TRIM(categoria) <> ''
        `);
        for (const { clave } of huerfanas) {
            const nombre = clave.charAt(0).toUpperCase() + clave.slice(1);
            await h.run(
                'INSERT OR IGNORE INTO categorias (clave, nombre, orden) VALUES (?, ?, 99)',
                [clave, nombre]
            );
        }

        await h.run(`
            UPDATE productos
            SET categoria_id = (
                SELECT c.id FROM categorias c
                WHERE c.clave = LOWER(TRIM(productos.categoria))
            )
            WHERE categoria_id IS NULL
              AND categoria IS NOT NULL
        `);

        await h.run(
            `INSERT OR IGNORE INTO impuestos (nombre, porcentaje, estado) VALUES ('IVA', 16, 'activo')`
        );

        for (const [codigo, nombre, desc, tipo, valor, soloReg, destacada] of PROMOCIONES_ETAPA4) {
            await h.run(
                `INSERT OR IGNORE INTO promociones
                    (codigo, nombre, descripcion, tipo_descuento, valor, solo_registrados, destacada)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [codigo, nombre, desc, tipo, valor, soloReg, destacada]
            );
        }

        // Reglas de uso de cupones: días de la semana y límites por cliente
        const reglasNuevas = await agregarColumnaEtapa4(h, 'promociones', 'dias_semana', 'TEXT');
        await agregarColumnaEtapa4(h, 'promociones', 'limite_por_cliente', 'INTEGER');
        await agregarColumnaEtapa4(h, 'promociones', 'limite_periodo', 'TEXT');
        await agregarColumnaEtapa4(h, 'promociones', 'limite_en_periodo', 'INTEGER');

        await h.run(`
            CREATE TABLE IF NOT EXISTS promocion_usos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                promocion_id INTEGER NOT NULL,
                cliente_id INTEGER NOT NULL,
                pedido_id INTEGER NOT NULL UNIQUE,
                usado_en INTEGER NOT NULL,
                FOREIGN KEY (promocion_id) REFERENCES promociones(id),
                FOREIGN KEY (cliente_id) REFERENCES clientes(id),
                FOREIGN KEY (pedido_id) REFERENCES ordenes_empresariales(id)
            )
        `);
        await h.run('CREATE INDEX IF NOT EXISTS ix_promocion_usos_cliente ON promocion_usos (promocion_id, cliente_id, usado_en)');

        // Solo la primera vez (al crearse las columnas): se configuran los 3 cupones iniciales
        // sin pisar cambios que el administrador haga después.
        if (reglasNuevas) {
            await h.run(
                `UPDATE promociones SET descripcion = ?, dias_semana = '1,2,3,4', limite_periodo = 'semana', limite_en_periodo = 1
                 WHERE codigo = 'MAÑANAS15'`,
                ['Lunes a jueves: 10% de descuento en tu pedido. Una vez por semana.']
            );
            await h.run(
                `UPDATE promociones SET descripcion = ?, dias_semana = '5', limite_periodo = 'semana', limite_en_periodo = 1
                 WHERE codigo = 'VIERNES20'`,
                ['Solo los viernes: 20% de descuento para comenzar bien el fin de semana. Una vez por viernes.']
            );
            await h.run(
                `UPDATE promociones SET descripcion = ?, solo_registrados = 1, limite_por_cliente = 1
                 WHERE codigo = 'SOYCLIENTE15'`,
                ['15% de descuento de bienvenida para usuarios registrados. Un solo uso por cliente.']
            );
        }

        // Enlazar clientes existentes con su usuario (por correo)
        await h.run(`
            UPDATE clientes
            SET usuario_id = (
                SELECT u.id FROM usuarios u
                WHERE LOWER(u.correo) = LOWER(clientes.correo)
                  AND u.rol = 'cliente'
            )
            WHERE usuario_id IS NULL
        `);

        // Un monedero (saldo 0) por cada cliente existente
        await h.run(`
            INSERT OR IGNORE INTO monedero (cliente_id, saldo)
            SELECT id, 0 FROM clientes
        `);

        // --------------------------------------------------------
        // 4. ÍNDICES
        // --------------------------------------------------------
        // Un cliente solo puede tener UN carrito activo
        await h.run(`
            CREATE UNIQUE INDEX IF NOT EXISTS ux_carrito_activo_cliente
            ON carrito (cliente_id) WHERE estado = 'activo'
        `);
        await h.run('CREATE INDEX IF NOT EXISTS ix_carrito_detalle_carrito ON carrito_detalle (carrito_id)');
        await h.run('CREATE INDEX IF NOT EXISTS ix_pagos_estado ON pagos (estado)');
        await h.run('CREATE INDEX IF NOT EXISTS ix_tickets_cliente ON tickets_atencion (cliente_id, estado)');
        await h.run('CREATE INDEX IF NOT EXISTS ix_mon_mov_monedero ON monedero_movimientos (monedero_id, fecha)');
        await h.run('CREATE INDEX IF NOT EXISTS ix_ordenes_cliente ON ordenes_empresariales (cliente_id, fecha)');
        await h.run('CREATE INDEX IF NOT EXISTS ix_productos_categoria ON productos (categoria_id)');
        await h.run('CREATE INDEX IF NOT EXISTS ix_promociones_vigencia ON promociones (estado, fecha_inicio, fecha_fin)');

        console.log('Etapa 4: esquema de negocio electrónico listo.');
    } catch (error) {
        console.error('Etapa 4: error migrando la base de datos:', error.message);
    }
}

// ============================================================
// FUNCIONES AUXILIARES
// ============================================================
function registrarActividad(usuarioId, accion, modulo, descripcion, entidad = null, entidadId = null) {
    if (!usuarioId) return;
    db.get(`SELECT nombre, rol FROM usuarios WHERE id = ?`, [usuarioId], (err, usuario) => {
        if (err || !usuario) return console.warn(`Error o usuario no encontrado (${usuarioId}) para registrar actividad.`);
        db.run(
            `INSERT INTO bitacora_actividad (usuario_id, usuario_nombre, rol, accion, modulo, descripcion, entidad, entidad_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [usuarioId, usuario.nombre, usuario.rol, accion, modulo, descripcion, entidad, entidadId],
            (error) => { if (error) console.error('Error registrando actividad:', error.message); }
        );
    });
}

// Todo el personal interno (puede entrar al panel de administración)
const ROLES_INTERNOS = ['admin', 'vendedor', 'logistica', 'soporte'];

// Personal con acceso a operación, inventario y finanzas (Soporte queda fuera)
const ROLES_OPERATIVOS = ['admin', 'vendedor', 'logistica'];

const PERMISOS_POR_ROL = {
    admin: {
        etiqueta: 'Administrador',
        atencion: { ver: true, responder: true },
        crm: { ver: true, gestionar: true },
        scm: { ver: true, gestionar: true },
        erp: {
            ver: true,
            crear_orden: true,
            cancelar_orden: true,
            procesar_orden: true,
            entregar_orden: true,
            configurar_nivel: true
        },
        administracion: {
            personal: true,
            reportes: true,
            actividad: true,
            configuracion: true,
            roles: true
        }
    },
    vendedor: {
        etiqueta: 'Ventas',
        atencion: { ver: true, responder: true },
        crm: { ver: true, gestionar: true },
        scm: { ver: false, gestionar: false },
        erp: {
            ver: true,
            crear_orden: true,
            cancelar_orden: true,
            procesar_orden: false,
            entregar_orden: false,
            configurar_nivel: false
        },
        administracion: {
            personal: false,
            reportes: false,
            actividad: true,
            configuracion: true,
            roles: false
        }
    },
    logistica: {
        etiqueta: 'Logística',
        atencion: { ver: false, responder: false },
        crm: { ver: false, gestionar: false },
        scm: { ver: true, gestionar: true },
        erp: {
            ver: true,
            crear_orden: false,
            cancelar_orden: false,
            procesar_orden: true,
            entregar_orden: true,
            configurar_nivel: false
        },
        administracion: {
            personal: false,
            reportes: false,
            actividad: true,
            configuracion: true,
            roles: false
        }
    },
    // Soporte: solo atiende tickets de clientes. Sin finanzas, inventario,
    // órdenes, CRM comercial ni configuraciones críticas del sistema.
    soporte: {
        etiqueta: 'Soporte',
        atencion: { ver: true, responder: true },
        crm: { ver: false, gestionar: false },
        scm: { ver: false, gestionar: false },
        erp: {
            ver: false,
            crear_orden: false,
            cancelar_orden: false,
            procesar_orden: false,
            entregar_orden: false,
            configurar_nivel: false
        },
        administracion: {
            personal: false,
            reportes: false,
            actividad: true,
            configuracion: true,
            roles: false
        }
    }
};

const esRolInterno = (rol) => ROLES_INTERNOS.includes(rol);

function permisosRolSistema(rol) {
    return PERMISOS_POR_ROL[rol] || {
        etiqueta: 'Cliente',
        atencion: { ver: false, responder: false },
        crm: { ver: false, gestionar: false },
        scm: { ver: false, gestionar: false },
        erp: {
            ver: false,
            crear_orden: false,
            cancelar_orden: false,
            procesar_orden: false,
            entregar_orden: false,
            configurar_nivel: false
        },
        administracion: {
            personal: false,
            reportes: false,
            actividad: false,
            configuracion: true,
            roles: false
        }
    };
}

// ============================================================
// SEGURIDAD · DÍA 6
// Contraseñas cifradas (scrypt), sesiones persistentes con caducidad,
// cookie HttpOnly, límite de intentos y cabeceras básicas.
// ============================================================
const NOMBRE_COOKIE_SESION = 'casabarro_sid';
const DURACION_SESION_MS = 12 * 60 * 60 * 1000;            // 12 h de inactividad
const DURACION_MAXIMA_SESION_MS = 7 * 24 * 60 * 60 * 1000; // 7 días como tope absoluto
const MAX_SESIONES_POR_USUARIO = 10;
const PARAMETROS_SCRYPT = { N: 16384, r: 8, p: 1 };
const LIMITE_LOGIN_CORREO = { max: 5, ventana: 15 * 60 * 1000 };
const LIMITE_LOGIN_IP = { max: 30, ventana: 15 * 60 * 1000 };
const LIMITE_REGISTRO_IP = { max: 30, ventana: 60 * 60 * 1000 };
const LIMITE_CAMBIO_PASSWORD = { max: 5, ventana: 15 * 60 * 1000 };
const LIMITE_RECUPERAR_IP = { max: 10, ventana: 60 * 60 * 1000 };
const LIMITE_RECUPERAR_CORREO = { max: 3, ventana: 60 * 60 * 1000 };
const LIMITE_RESTABLECER_IP = { max: 20, ventana: 60 * 60 * 1000 };
const REGEX_CORREO_SEGURIDAD = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ---------- contraseñas ----------
function derivarScryptSeguridad(password, salt, parametros) {
    return new Promise((resolve, reject) => {
        crypto.scrypt(
            String(password), salt, 64,
            { N: parametros.N, r: parametros.r, p: parametros.p, maxmem: 64 * 1024 * 1024 },
            (error, clave) => (error ? reject(error) : resolve(clave))
        );
    });
}

async function hashearPasswordTienda(password) {
    const salt = crypto.randomBytes(16);
    const clave = await derivarScryptSeguridad(password, salt, PARAMETROS_SCRYPT);

    return `scrypt$${PARAMETROS_SCRYPT.N}$${PARAMETROS_SCRYPT.r}$${PARAMETROS_SCRYPT.p}$${salt.toString('base64')}$${clave.toString('base64')}`;
}

function esHashPasswordTienda(valor) {
    return typeof valor === 'string' && valor.startsWith('scrypt$') && valor.split('$').length === 6;
}

let hashFalsoPromesaSeguridad = null;

// Devuelve { valido, legado }. Si el usuario no existe igual gasta el mismo tiempo
// para que no se pueda adivinar qué correos están registrados.
async function verificarPasswordTienda(password, almacenado) {
    if (!almacenado) {
        if (!hashFalsoPromesaSeguridad) {
            hashFalsoPromesaSeguridad = hashearPasswordTienda(`sin-usuario-${crypto.randomBytes(8).toString('hex')}`);
        }
        await verificarPasswordTienda(password, await hashFalsoPromesaSeguridad);
        return { valido: false, legado: false };
    }

    if (esHashPasswordTienda(almacenado)) {
        const [, N, r, p, saltBase64, hashBase64] = almacenado.split('$');
        const esperado = Buffer.from(hashBase64, 'base64');
        const derivada = await derivarScryptSeguridad(
            password, Buffer.from(saltBase64, 'base64'),
            { N: Number(N), r: Number(r), p: Number(p) }
        );

        return { valido: derivada.length === esperado.length && crypto.timingSafeEqual(derivada, esperado), legado: false };
    }

    // Contraseña heredada en texto plano (se cifra en el siguiente inicio de sesión)
    const a = Buffer.from(String(almacenado));
    const b = Buffer.from(String(password));

    return { valido: a.length === b.length && crypto.timingSafeEqual(a, b), legado: true };
}

function validarPasswordTienda(password, { correo = null } = {}) {
    const valor = String(password ?? '');

    if (valor.length < 8) throw errorTienda(400, 'La contraseña debe tener al menos 8 caracteres.');
    if (valor.length > 128) throw errorTienda(400, 'La contraseña no puede superar 128 caracteres.');
    if (!/[A-Za-z]/.test(valor) || !/\d/.test(valor)) {
        throw errorTienda(400, 'La contraseña debe incluir letras y números.');
    }
    if (correo && valor.toLowerCase() === String(correo).toLowerCase()) {
        throw errorTienda(400, 'La contraseña no puede ser igual a tu correo.');
    }

    return valor;
}

function validarCorreoSeguridad(valor) {
    const correo = String(valor ?? '').trim().toLowerCase();

    if (!REGEX_CORREO_SEGURIDAD.test(correo) || correo.length > 120) {
        throw errorTienda(400, 'Escribe un correo electrónico válido.');
    }

    return correo;
}

function validarNombreSeguridad(valor) {
    const nombre = String(valor ?? '').trim();

    if (nombre.length < 3 || nombre.length > 80) {
        throw errorTienda(400, 'El nombre debe tener entre 3 y 80 caracteres.');
    }
    if (/[<>]/.test(nombre)) {
        throw errorTienda(400, 'El nombre contiene caracteres no permitidos.');
    }

    return nombre;
}

// ---------- límite de intentos (en memoria) ----------
const intentosSeguridad = new Map();

function ipSolicitudSeguridad(req) {
    return req.ip || (req.socket && req.socket.remoteAddress) || 'local';
}

function segundosBloqueoSeguridad(clave, { max, ventana }) {
    const registro = intentosSeguridad.get(clave);
    if (!registro) return 0;

    if (Date.now() - registro.desde > ventana) {
        intentosSeguridad.delete(clave);
        return 0;
    }

    return registro.total >= max ? Math.ceil((registro.desde + ventana - Date.now()) / 1000) : 0;
}

function registrarIntentoSeguridad(clave, { ventana }) {
    const ahora = Date.now();
    const registro = intentosSeguridad.get(clave);

    if (!registro || ahora - registro.desde > ventana) {
        intentosSeguridad.set(clave, { total: 1, desde: ahora });
    } else {
        registro.total += 1;
    }
}

function limpiarIntentosSeguridad(clave) {
    intentosSeguridad.delete(clave);
}

function exigirSinBloqueoSeguridad(res, clave, limite, mensaje) {
    const espera = segundosBloqueoSeguridad(clave, limite);

    if (espera > 0) {
        res.setHeader('Retry-After', String(espera));
        throw errorTienda(429, `${mensaje} Intenta de nuevo en ${Math.ceil(espera / 60)} minuto(s).`);
    }
}

// ---------- sesiones ----------
function hashTokenSeguridad(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function leerCookieSeguridad(req, nombre) {
    const cabecera = String(req.headers.cookie || '');

    for (const parte of cabecera.split(';')) {
        const indice = parte.indexOf('=');
        if (indice > 0 && parte.slice(0, indice).trim() === nombre) {
            try { return decodeURIComponent(parte.slice(indice + 1).trim()); } catch (error) { return null; }
        }
    }

    return null;
}

// 'bearer' si viene en Authorization, 'cookie' si solo hay cookie, null si no hay nada
function origenTokenSesion(req) {
    if (String(req.headers.authorization || '').startsWith('Bearer ')) return 'bearer';
    if (leerCookieSeguridad(req, NOMBRE_COOKIE_SESION)) return 'cookie';
    return null;
}

function tokenDesdeRequest(req) {
    const autorizacion = String(req.headers.authorization || '');

    if (autorizacion.startsWith('Bearer ')) {
        return autorizacion.slice(7).trim() || null;
    }

    return leerCookieSeguridad(req, NOMBRE_COOKIE_SESION);
}

function establecerCookieSesionSeguridad(req, res, token) {
    const segura = req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
    const partes = [
        `${NOMBRE_COOKIE_SESION}=${encodeURIComponent(token)}`,
        'HttpOnly', 'SameSite=Lax', 'Path=/',
        `Max-Age=${Math.floor(DURACION_MAXIMA_SESION_MS / 1000)}`
    ];
    if (segura) partes.push('Secure');

    res.setHeader('Set-Cookie', partes.join('; '));
}

function limpiarCookieSesionSeguridad(res) {
    res.setHeader('Set-Cookie', `${NOMBRE_COOKIE_SESION}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

async function crearSesionCasaBarro(usuario) {
    const token = crypto.randomBytes(32).toString('hex');
    const ahora = Date.now();

    // Se ejecuta en la cola exclusiva para no cruzarse con una compra o recarga en curso
    // (todo el servidor comparte una sola conexión SQLite).
    await ejecutarExclusivoTienda(async () => {
        await dbRunSCM(
            `INSERT INTO sesiones (token_hash, usuario_id, creada_en, ultimo_uso, expira_en)
             VALUES (?, ?, ?, ?, ?)`,
            [hashTokenSeguridad(token), usuario.id, ahora, ahora, ahora + DURACION_SESION_MS]
        );

        // Solo se conservan las sesiones más recientes de cada usuario
        await dbRunSCM(
            `DELETE FROM sesiones
             WHERE usuario_id = ?
               AND token_hash NOT IN (
                   SELECT token_hash FROM sesiones WHERE usuario_id = ? ORDER BY creada_en DESC LIMIT ?
               )`,
            [usuario.id, usuario.id, MAX_SESIONES_POR_USUARIO]
        );
    });

    return { token, expira_en: ahora + DURACION_SESION_MS };
}

async function cerrarSesionesUsuarioSeguridad(usuarioId, exceptoHash = null) {
    await dbRunSCM(
        'DELETE FROM sesiones WHERE usuario_id = ? AND token_hash <> ?',
        [usuarioId, exceptoHash || '']
    );
}

async function obtenerUsuarioSesion(req) {
    const token = tokenDesdeRequest(req);
    if (!token) return null;

    const hash = hashTokenSeguridad(token);
    const fila = await dbGetSCM(
        `SELECT u.id, u.nombre, u.correo, u.rol, u.empresa, u.telefono,
                u.estado AS estado_cuenta, s.creada_en, s.expira_en
         FROM sesiones s
         INNER JOIN usuarios u ON u.id = s.usuario_id
         WHERE s.token_hash = ?`,
        [hash]
    );

    if (!fila) return null;

    const ahora = Date.now();

    if (fila.expira_en <= ahora || fila.estado_cuenta !== 'activo') {
        await dbRunSCM('DELETE FROM sesiones WHERE token_hash = ?', [hash]);
        return null;
    }

    // Renovación deslizante: mientras la usen, la sesión se extiende (sin pasar de 7 días)
    let expiraEn = fila.expira_en;
    if (expiraEn - ahora < DURACION_SESION_MS / 2) {
        const nueva = Math.min(ahora + DURACION_SESION_MS, fila.creada_en + DURACION_MAXIMA_SESION_MS);
        if (nueva > expiraEn) {
            await dbRunSCM('UPDATE sesiones SET expira_en = ?, ultimo_uso = ? WHERE token_hash = ?', [nueva, ahora, hash]);
            expiraEn = nueva;
        }
    }

    return {
        id: fila.id, nombre: fila.nombre, correo: fila.correo, rol: fila.rol,
        empresa: fila.empresa, telefono: fila.telefono,
        token, sesion_hash: hash, expira_en: expiraEn
    };
}

// Cabeceras básicas, comprobación de origen para peticiones con cookie y
// mensaje amable cuando una llave foránea impide una acción.
function medidasSeguridadBasicas(req, res, next) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');

    const cambiaDatos = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);

    if (cambiaDatos && origenTokenSesion(req) === 'cookie' && req.headers.origin) {
        let host = null;
        try { host = new URL(req.headers.origin).host; } catch (error) { host = null; }

        if (host !== req.headers.host) {
            return res.status(403).json({ error: 'Origen de la petición no permitido.' });
        }
    }

    const responderJson = res.json.bind(res);
    res.json = cuerpo => {
        if (res.statusCode === 500 && cuerpo && typeof cuerpo.error === 'string' && /FOREIGN KEY constraint failed/i.test(cuerpo.error)) {
            res.status(409);
            return responderJson({ error: 'No se puede completar la acción porque hay información relacionada (pedidos, historial o registros ligados).' });
        }
        return responderJson(cuerpo);
    };

    next();
}

// Al borrar un usuario se conservan sus registros históricos (sin autor) en vez de borrarlos
async function liberarReferenciasUsuarioSeguridad(usuarioId) {
    const tablas = await dbAllSCM("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");

    for (const { name } of tablas) {
        const llaves = await dbAllSCM(`PRAGMA foreign_key_list("${name}")`);

        for (const llave of llaves) {
            if (llave.table !== 'usuarios' || name === 'sesiones') continue;

            try {
                await dbRunSCM(`UPDATE "${name}" SET "${llave.from}" = NULL WHERE "${llave.from}" = ?`, [usuarioId]);
            } catch (error) {
                // Columna obligatoria: la llave foránea impedirá el borrado y se avisará al usuario
            }
        }
    }
}

async function inicializarSeguridadTienda() {
    const ejecutar = (sql, parametros = []) => new Promise((resolve, reject) => {
        db.run(sql, parametros, function (error) { return error ? reject(error) : resolve(this); });
    });
    const consultar = (sql, parametros = []) => new Promise((resolve, reject) => {
        db.all(sql, parametros, (error, filas) => (error ? reject(error) : resolve(filas)));
    });

    try {
        await ejecutar(`
            CREATE TABLE IF NOT EXISTS sesiones (
                token_hash TEXT PRIMARY KEY,
                usuario_id INTEGER NOT NULL,
                creada_en INTEGER NOT NULL,
                ultimo_uso INTEGER NOT NULL,
                expira_en INTEGER NOT NULL,
                FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
            )
        `);
        await ejecutar('CREATE INDEX IF NOT EXISTS ix_sesiones_usuario ON sesiones (usuario_id)');
        await ejecutar('CREATE INDEX IF NOT EXISTS ix_sesiones_expira ON sesiones (expira_en)');
        await ejecutar('DELETE FROM sesiones WHERE expira_en <= ?', [Date.now()]);

        // Cifra las contraseñas que aún estén en texto plano (se ejecuta una sola vez por usuario)
        const usuarios = await consultar('SELECT id, password FROM usuarios');
        let cifradas = 0;

        for (const usuario of usuarios) {
            if (usuario.password && !esHashPasswordTienda(usuario.password)) {
                const hash = await hashearPasswordTienda(usuario.password);
                const resultado = await ejecutar(
                    'UPDATE usuarios SET password = ? WHERE id = ? AND password = ?',
                    [hash, usuario.id, usuario.password]
                );
                cifradas += resultado.changes;
            }
        }

        if (cifradas) console.log(`Seguridad: ${cifradas} contraseña(s) existentes se cifraron.`);

        setInterval(() => {
            db.run('DELETE FROM sesiones WHERE expira_en <= ?', [Date.now()]);
            const ahora = Date.now();
            for (const [clave, registro] of intentosSeguridad) {
                if (ahora - registro.desde > 60 * 60 * 1000) intentosSeguridad.delete(clave);
            }
        }, 60 * 60 * 1000).unref();
    } catch (error) {
        console.error('Error inicializando la seguridad:', error.message);
    }
}

// ============================================================
// MIGRACIONES SQL (backend/migraciones/*.sql)
// Cada archivo se ejecuta una sola vez y queda registrado en
// la tabla migraciones_aplicadas.
// ============================================================
async function aplicarMigracionesSQL() {
    const carpeta = path.join(__dirname, 'migraciones');

    try {
        await dbRunSCM(`
            CREATE TABLE IF NOT EXISTS migraciones_aplicadas (
                nombre TEXT PRIMARY KEY,
                fecha DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);

        if (!fs.existsSync(carpeta)) return;

        const archivos = fs.readdirSync(carpeta)
            .filter(nombre => nombre.toLowerCase().endsWith('.sql'))
            .sort();

        for (const nombre of archivos) {
            const aplicada = await dbGetSCM('SELECT nombre FROM migraciones_aplicadas WHERE nombre = ?', [nombre]);
            if (aplicada) continue;

            const sql = fs.readFileSync(path.join(carpeta, nombre), 'utf8');

            await ejecutarExclusivoTienda(() => new Promise((resolve, reject) => {
                db.exec(`BEGIN IMMEDIATE TRANSACTION;\n${sql}\nCOMMIT;`, error => {
                    if (!error) return resolve();
                    db.exec('ROLLBACK', () => reject(error));
                });
            }));

            await dbRunSCM('INSERT INTO migraciones_aplicadas (nombre) VALUES (?)', [nombre]);
            console.log(`Migración aplicada: ${nombre}`);
        }
    } catch (error) {
        console.error('Error aplicando migraciones SQL:', error.message);
    }
}

// ============================================================
// CORREO ELECTRÓNICO · GMAIL SMTP CON CONTRASEÑA DE APLICACIÓN
// MAIL_HOST=smtp.gmail.com  MAIL_PORT=587 (tls/STARTTLS) o 465 (ssl)
// Un fallo de red o de credenciales NUNCA rompe el flujo principal:
// enviarCorreoCasaBarro() no lanza errores, solo los registra.
// ============================================================
const CONFIG_CORREO = {
    host: String(process.env.MAIL_HOST || 'smtp.gmail.com').trim(),
    puerto: Number(process.env.MAIL_PORT) || 587,
    usuario: String(process.env.MAIL_USERNAME || '').trim(),
    // Google muestra la contraseña de aplicación con espacios; se eliminan por si se copiaron
    password: String(process.env.MAIL_PASSWORD || '').replace(/\s+/g, ''),
    cifrado: String(process.env.MAIL_ENCRYPTION || 'tls').trim().toLowerCase(),
    remitente: String(process.env.MAIL_FROM_ADDRESS || process.env.MAIL_USERNAME || '').trim(),
    nombreRemitente: String(process.env.MAIL_FROM_NAME || 'Casa Barro').trim(),
    correoSoporte: String(process.env.MAIL_SUPPORT_ADDRESS || '').trim()
};

const URL_PUBLICA_APP = String(process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');

let transportadorCorreo = null;

function correoConfigurado() {
    return Boolean(CONFIG_CORREO.usuario && CONFIG_CORREO.password && CONFIG_CORREO.remitente);
}

function obtenerTransportadorCorreo() {
    if (!correoConfigurado()) return null;

    if (!transportadorCorreo) {
        const ssl = CONFIG_CORREO.cifrado === 'ssl' || CONFIG_CORREO.puerto === 465;

        transportadorCorreo = nodemailer.createTransport({
            host: CONFIG_CORREO.host,
            port: CONFIG_CORREO.puerto,
            secure: ssl,              // 465: SSL directo
            requireTLS: !ssl,         // 587: obliga STARTTLS
            auth: {
                user: CONFIG_CORREO.usuario,
                pass: CONFIG_CORREO.password
            },
            tls: { minVersion: 'TLSv1.2', servername: CONFIG_CORREO.host },
            connectionTimeout: 15000,
            greetingTimeout: 10000,
            socketTimeout: 20000
        });
    }

    return transportadorCorreo;
}

async function verificarConexionCorreo() {
    const transportador = obtenerTransportadorCorreo();

    if (!transportador) {
        console.warn('Correo: faltan MAIL_USERNAME / MAIL_PASSWORD / MAIL_FROM_ADDRESS en .env. Los correos no se enviarán.');
        return;
    }

    try {
        await transportador.verify();
        console.log(`Correo: conectado a ${CONFIG_CORREO.host}:${CONFIG_CORREO.puerto} como ${CONFIG_CORREO.usuario}.`);
    } catch (error) {
        console.warn(`Correo: no se pudo verificar la conexión SMTP (${error.code || ''} ${error.message}). Revisa la contraseña de aplicación.`);
    }
}

function escaparHtmlCorreo(valor) {
    return String(valor ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Plantilla HTML de correo. Los clientes de correo (Gmail, Outlook) no cargan
// hojas de estilo externas, por eso este HTML de correo lleva estilos propios.
function plantillaCorreoCasaBarro({ titulo, parrafos = [], boton = null, nota = null }) {
    const cuerpo = parrafos
        .map(p => `<p style="margin:0 0 14px 0;line-height:1.55;color:#3c4a45;">${escaparHtmlCorreo(p).replace(/\n/g, '<br>')}</p>`)
        .join('');

    const accion = boton
        ? `<p style="margin:22px 0;text-align:center;"><a href="${escaparHtmlCorreo(boton.url)}" style="background:#3c4a45;color:#ffffff;text-decoration:none;padding:12px 26px;border-radius:8px;font-weight:bold;display:inline-block;">${escaparHtmlCorreo(boton.texto)}</a></p>
           <p style="margin:0 0 14px 0;font-size:12px;color:#888;word-break:break-all;">Si el botón no funciona, copia este enlace en tu navegador:<br>${escaparHtmlCorreo(boton.url)}</p>`
        : '';

    const pie = nota ? `<p style="margin:18px 0 0 0;font-size:12px;color:#888;">${escaparHtmlCorreo(nota)}</p>` : '';

    return `<!DOCTYPE html><html lang="es"><body style="margin:0;padding:0;background:#f4efe6;font-family:Arial,Helvetica,sans-serif;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4efe6;padding:24px 0;"><tr><td align="center">
            <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;">
                <tr><td style="background:#3c4a45;padding:18px 26px;color:#ffffff;font-size:20px;font-weight:bold;">Casa <span style="color:#d9a066;">BARRO</span></td></tr>
                <tr><td style="padding:26px;">
                    <h2 style="margin:0 0 16px 0;color:#3c4a45;font-size:20px;">${escaparHtmlCorreo(titulo)}</h2>
                    ${cuerpo}${accion}${pie}
                </td></tr>
                <tr><td style="padding:14px 26px;background:#fcf9f2;color:#999;font-size:11px;">Este es un mensaje automático de Casa Barro. No respondas a este correo.</td></tr>
            </table>
        </td></tr></table>
    </body></html>`;
}

async function registrarCorreoEnviado({ para, asunto, tipo, estado, error = null }) {
    try {
        await dbRunSCM(
            `INSERT INTO correos_enviados (destinatario, asunto, tipo, estado, error)
             VALUES (?, ?, ?, ?, ?)`,
            [String(para).slice(0, 160), String(asunto).slice(0, 200), tipo, estado, error ? String(error).slice(0, 300) : null]
        );
    } catch (errorBitacora) {
        // La tabla puede no existir aún en el primer arranque; no es crítico
    }
}

// Envía un correo y devuelve { enviado, error }. Nunca lanza excepciones.
async function enviarCorreoCasaBarro({ para, asunto, titulo, parrafos = [], boton = null, nota = null, tipo = 'notificacion' }) {
    const destinatario = String(para || '').trim();

    if (!REGEX_CORREO_SEGURIDAD.test(destinatario)) {
        return { enviado: false, error: 'Destinatario no válido.' };
    }

    const transportador = obtenerTransportadorCorreo();

    if (!transportador) {
        console.warn(`Correo no enviado (${tipo}) a ${destinatario}: servicio SMTP sin configurar.`);
        await registrarCorreoEnviado({ para: destinatario, asunto, tipo, estado: 'omitido', error: 'SMTP sin configurar' });
        return { enviado: false, error: 'Servicio de correo sin configurar.' };
    }

    const texto = [titulo, '', ...parrafos, boton ? `${boton.texto}: ${boton.url}` : '', nota || '']
        .filter(linea => linea !== null)
        .join('\n');

    try {
        await transportador.sendMail({
            from: { name: CONFIG_CORREO.nombreRemitente, address: CONFIG_CORREO.remitente },
            to: destinatario,
            subject: asunto,
            text: texto,
            html: plantillaCorreoCasaBarro({ titulo, parrafos, boton, nota })
        });

        await registrarCorreoEnviado({ para: destinatario, asunto, tipo, estado: 'enviado' });
        return { enviado: true, error: null };
    } catch (error) {
        console.error(`Error enviando correo (${tipo}) a ${destinatario}:`, error.code || '', error.message);
        await registrarCorreoEnviado({ para: destinatario, asunto, tipo, estado: 'error', error: `${error.code || ''} ${error.message}` });
        return { enviado: false, error: error.message };
    }
}

// Dispara el envío sin esperar la respuesta (la petición HTTP no se retrasa)
function enviarCorreoEnSegundoPlano(datos) {
    setImmediate(() => {
        enviarCorreoCasaBarro(datos).catch(error => {
            console.error('Error inesperado en el envío de correo:', error.message);
        });
    });
}

// ============================================================
// CAPTCHA · CLOUDFLARE TURNSTILE
// Se valida en el servidor en Login, Registro, Recuperación de
// contraseña y Soporte/Contacto. Las llaves por defecto son las
// llaves de PRUEBA oficiales de Cloudflare (siempre aprueban);
// en producción define TURNSTILE_SITE_KEY y TURNSTILE_SECRET_KEY.
// ============================================================
const CAPTCHA_HABILITADO = String(process.env.CAPTCHA_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
const TURNSTILE_SITE_KEY = String(process.env.TURNSTILE_SITE_KEY || '1x00000000000000000000AA').trim();
const TURNSTILE_SECRET_KEY = String(process.env.TURNSTILE_SECRET_KEY || '1x0000000000000000000000000000000AA').trim();
const URL_VERIFICACION_TURNSTILE = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

async function verificarCaptchaTienda(req) {
    if (!CAPTCHA_HABILITADO) return true;

    const token = String(req.body?.captcha_token || '').trim();

    if (!token || token.length > 2048) {
        throw errorTienda(400, 'Completa la verificación de seguridad (CAPTCHA).');
    }

    const cuerpo = new URLSearchParams({
        secret: TURNSTILE_SECRET_KEY,
        response: token,
        remoteip: ipSolicitudSeguridad(req)
    });

    let resultado;

    try {
        const respuesta = await fetch(URL_VERIFICACION_TURNSTILE, {
            method: 'POST',
            body: cuerpo,
            signal: AbortSignal.timeout(8000)
        });
        resultado = await respuesta.json();
    } catch (error) {
        console.error('CAPTCHA: no se pudo contactar a Cloudflare:', error.message);
        throw errorTienda(503, 'No pudimos validar la verificación de seguridad. Intenta de nuevo en un momento.');
    }

    if (!resultado || resultado.success !== true) {
        throw errorTienda(400, 'La verificación de seguridad (CAPTCHA) no es válida o expiró. Vuelve a intentarlo.');
    }

    return true;
}

app.get('/api/config/captcha', (req, res) => {
    res.json({
        habilitado: CAPTCHA_HABILITADO,
        proveedor: 'turnstile',
        site_key: CAPTCHA_HABILITADO ? TURNSTILE_SITE_KEY : null
    });
});

// ============================================================
// COLA EXCLUSIVA PARA RUTAS CON TRANSACCIONES
// Todo el servidor comparte una sola conexión SQLite: dos
// "BEGIN" simultáneos provocan errores o mezclan operaciones
// (por ejemplo, una compra descontando insumos mientras otra
// ruta registra un movimiento). Estas rutas esperan su turno.
// ============================================================
function rutaExclusivaTienda(manejador) {
    return (req, res, next) => ejecutarExclusivoTienda(() => new Promise(resolve => {
        let terminado = false;
        const terminar = () => {
            if (!terminado) {
                terminado = true;
                resolve();
            }
        };

        res.once('finish', terminar);
        res.once('close', terminar);

        Promise.resolve()
            .then(() => manejador(req, res, next))
            .catch(error => {
                console.error('Error en ruta exclusiva:', error);
                if (!res.headersSent) {
                    res.status(error.status || 500).json({ error: error.message || 'No se pudo completar la operación.' });
                }
                terminar();
            });
    }));
}

function reglaAccesoCasaBarro(req) {
    const ruta = req.path;
    const metodo = req.method.toUpperCase();

    // Perfil propio: cualquier usuario autenticado puede editar solo su cuenta.
    if (/^\/api\/usuarios\/\d+$/.test(ruta)) {
        if (metodo === 'PUT') return { tipo: 'usuario-propio-o-admin' };
        if (metodo === 'DELETE') return { roles: ['admin'] };
    }

    if (ruta === '/api/usuarios/rol') {
        return metodo === 'PUT'
            ? { roles: ['admin'] }
            : { roles: ROLES_INTERNOS };
    }

    if (ruta.startsWith('/api/personal')) {
        return { roles: ['admin'] };
    }

    if (ruta.startsWith('/api/mis-actividades/')) {
        return { roles: ROLES_INTERNOS, soloPropioSalvoAdmin: true };
    }

    if (ruta.startsWith('/api/mis-interacciones/')) {
        return { roles: ['admin', 'vendedor'], soloPropioSalvoAdmin: true };
    }

    if (
        ruta.startsWith('/api/clientes') ||
        ruta === '/api/interacciones' ||
        ruta === '/api/metricas-crm'
    ) {
        return { roles: ['admin', 'vendedor'] };
    }

    // Comercialización (destacados/novedades): el manejador valida admin o vendedor.
    if (metodo === 'PUT' && /^\/api\/productos\/\d+\/comercial$/.test(ruta)) {
        return null;
    }

    // El catálogo público usa este endpoint para validar existencias.
    if (
        metodo === 'GET' &&
        /^\/api\/productos\/\d+\/disponibilidad$/.test(ruta)
    ) {
        return null;
    }

    if (ruta.startsWith('/api/productos')) {
        return metodo === 'GET'
            ? { roles: ROLES_OPERATIVOS }
            : { roles: ['admin', 'logistica'] };
    }

    if (
        ruta.startsWith('/api/proveedores') ||
        ruta.startsWith('/api/insumos') ||
        ruta.startsWith('/api/inventario') ||
        ruta.startsWith('/api/scm/')
    ) {
        return { roles: ['admin', 'logistica'] };
    }

    if (ruta.startsWith('/api/ordenes')) {
        if (metodo === 'GET') {
            return { roles: ROLES_OPERATIVOS };
        }

        if (metodo === 'POST' && ruta === '/api/ordenes') {
            return { roles: ['admin', 'vendedor'] };
        }

        if (
            metodo === 'POST' &&
            (ruta.endsWith('/procesar') || ruta === '/api/ordenes/procesar')
        ) {
            return { roles: ['admin', 'logistica'] };
        }

        if (metodo === 'PUT' && ruta.endsWith('/estado')) {
            const estado = String(req.body?.estado || '').toLowerCase();
            if (estado === 'cancelado') {
                return { roles: ['admin', 'vendedor'] };
            }
            if (estado === 'entregado') {
                return { roles: ['admin', 'logistica'] };
            }
            return { roles: ['admin'] };
        }

        return { roles: ['admin'] };
    }

    if (ruta.startsWith('/api/erp/')) {
        if (metodo === 'PUT') {
            return { roles: ['admin'] };
        }
        return { roles: ROLES_OPERATIVOS };
    }

    return null;
}

// ============================================================
// AUTENTICACIÓN PÚBLICA
// ============================================================
async function registrarClienteCasaBarro(req, res) {
    try {
        const ip = ipSolicitudSeguridad(req);
        exigirSinBloqueoSeguridad(res, `registro|${ip}`, LIMITE_REGISTRO_IP, 'Hiciste demasiados registros desde esta conexión.');
        registrarIntentoSeguridad(`registro|${ip}`, LIMITE_REGISTRO_IP);

        await verificarCaptchaTienda(req);

        const nombre = validarNombreSeguridad(req.body?.nombre);
        const correo = validarCorreoSeguridad(req.body?.correo);
        const password = validarPasswordTienda(req.body?.password, { correo });
        const empresa = String(req.body?.empresa || '').trim().slice(0, 80) || null;
        const telefono = String(req.body?.telefono || '').trim();

        if (telefono && !REGEX_TELEFONO_TIENDA.test(telefono)) {
            throw errorTienda(400, 'El teléfono solo puede llevar números, espacios, +, - y paréntesis (7 a 20 caracteres).');
        }

        if (await dbGetSCM('SELECT id FROM usuarios WHERE LOWER(correo) = ?', [correo])) {
            throw errorTienda(409, 'El correo ya está registrado.');
        }

        // Un cliente creado por el personal en el CRM no se puede "reclamar" sin verificar el correo
        if (await dbGetSCM('SELECT id FROM clientes WHERE LOWER(correo) = ?', [correo])) {
            throw errorTienda(409, 'Este correo ya existe en nuestro registro de clientes. Contacta a Casa Barro para activar tu cuenta.');
        }

        const hash = await hashearPasswordTienda(password);

        // El registro público siempre crea cuentas de cliente; los roles internos solo los asigna un administrador.
        const usuarioId = await ejecutarTransaccionTienda(async () => {
            const usuario = await dbRunSCM(
                `INSERT INTO usuarios (nombre, correo, password, rol, empresa, telefono, estado)
                 VALUES (?, ?, ?, 'cliente', ?, ?, 'activo')`,
                [nombre, correo, hash, empresa, telefono || null]
            );
            const cliente = await dbRunSCM(
                `INSERT INTO clientes (nombre, correo, telefono, empresa, usuario_id) VALUES (?, ?, ?, ?, ?)`,
                [nombre, correo, telefono || null, empresa, usuario.lastID]
            );
            await dbRunSCM('INSERT OR IGNORE INTO monedero (cliente_id, saldo) VALUES (?, 0)', [cliente.lastID]);

            return usuario.lastID;
        });

        enviarCorreoEnSegundoPlano({
            para: correo,
            tipo: 'bienvenida',
            asunto: 'Bienvenido a Casa Barro',
            titulo: `¡Hola, ${nombre.split(' ')[0]}!`,
            parrafos: [
                'Tu cuenta en Casa Barro se creó correctamente.',
                'Ya puedes iniciar sesión para hacer pedidos, usar tu monedero y contactarnos desde tu perfil.'
            ],
            boton: { texto: 'Iniciar sesión', url: `${URL_PUBLICA_APP}/login.html` },
            nota: 'Si tú no creaste esta cuenta, ignora este mensaje.'
        });

        res.status(201).json({ mensaje: 'Usuario registrado', id: usuarioId });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo completar el registro.');
    }
}

app.post('/api/registro', registrarClienteCasaBarro);
app.post('/api/auth/registro', registrarClienteCasaBarro);

async function loginCasaBarro(req, res) {
    try {
        const correo = String(req.body?.correo ?? '').trim().toLowerCase();
        const password = String(req.body?.password ?? '');

        if (!correo || !password) {
            return res.status(400).json({ error: 'Datos incompletos' });
        }

        const ip = ipSolicitudSeguridad(req);
        const claveCorreo = `login|${ip}|${correo}`;
        const claveIp = `login-ip|${ip}`;

        exigirSinBloqueoSeguridad(res, claveCorreo, LIMITE_LOGIN_CORREO, 'Demasiados intentos fallidos.');
        exigirSinBloqueoSeguridad(res, claveIp, LIMITE_LOGIN_IP, 'Demasiados intentos fallidos desde esta conexión.');

        await verificarCaptchaTienda(req);

        const usuario = await dbGetSCM(
            `SELECT id, nombre, correo, rol, empresa, telefono, password, estado
             FROM usuarios WHERE LOWER(correo) = ?`,
            [correo]
        );

        const { valido, legado } = await verificarPasswordTienda(password, usuario ? usuario.password : null);

        if (!usuario || !valido) {
            registrarIntentoSeguridad(claveCorreo, LIMITE_LOGIN_CORREO);
            registrarIntentoSeguridad(claveIp, LIMITE_LOGIN_IP);
            return res.status(401).json({ error: 'Credenciales incorrectas' });
        }

        if (usuario.estado !== 'activo') {
            return res.status(403).json({ error: 'Tu cuenta está inactiva. Contacta a Casa Barro.' });
        }

        limpiarIntentosSeguridad(claveCorreo);

        if (legado) {
            await dbRunSCM('UPDATE usuarios SET password = ? WHERE id = ?', [await hashearPasswordTienda(password), usuario.id]);
        }

        const sesion = await crearSesionCasaBarro(usuario);
        establecerCookieSesionSeguridad(req, res, sesion.token);

        if (esRolInterno(usuario.rol)) {
            registrarActividad(usuario.id, 'SESION', 'Sistema', 'Inició sesión en el sistema', 'usuario', usuario.id);
        }

        res.json({
            mensaje: 'Éxito',
            usuario: {
                id: usuario.id, nombre: usuario.nombre, correo: usuario.correo,
                rol: usuario.rol, empresa: usuario.empresa, telefono: usuario.telefono
            },
            token: sesion.token,
            expira_en: new Date(sesion.expira_en).toISOString(),
            permisos: permisosRolSistema(usuario.rol)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo iniciar sesión.');
    }
}

// Ruta conservada para no romper el frontend existente.
app.post('/api/login', loginCasaBarro);

// Alias solicitado por la integración ERP.
app.post('/api/auth/login', loginCasaBarro);

async function logoutCasaBarro(req, res) {
    try {
        const token = tokenDesdeRequest(req);
        let usuarioId = null;

        if (token) {
            const hash = hashTokenSeguridad(token);
            const sesion = await dbGetSCM('SELECT usuario_id FROM sesiones WHERE token_hash = ?', [hash]);

            if (sesion) {
                usuarioId = sesion.usuario_id;
                await dbRunSCM('DELETE FROM sesiones WHERE token_hash = ?', [hash]);
            }
        }

        limpiarCookieSesionSeguridad(res);

        if (usuarioId) {
            registrarActividad(usuarioId, 'SESION', 'Sistema', 'Cerró sesión en el sistema', 'usuario', usuarioId);
        }

        res.json({ mensaje: 'Sesión cerrada' });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo cerrar la sesión.');
    }
}

app.post('/api/logout', logoutCasaBarro);
app.post('/api/auth/logout', logoutCasaBarro);

// Permite al navegador comprobar si su sesión sigue vigente (recuperación visual de sesión)
app.get('/api/auth/sesion', async (req, res) => {
    try {
        const sesion = await obtenerUsuarioSesion(req);
        if (!sesion) throw errorTienda(401, 'Tu sesión expiró. Inicia sesión de nuevo.');

        res.json({
            mensaje: 'Éxito',
            usuario: {
                id: sesion.id, nombre: sesion.nombre, correo: sesion.correo,
                rol: sesion.rol, empresa: sesion.empresa, telefono: sesion.telefono
            },
            expira_en: new Date(sesion.expira_en).toISOString(),
            permisos: permisosRolSistema(sesion.rol)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar la sesión.');
    }
});

app.put('/api/auth/password', async (req, res) => {
    try {
        const sesion = await obtenerUsuarioSesion(req);
        if (!sesion) throw errorTienda(401, 'Inicia sesión para cambiar tu contraseña.');

        const clave = `password|${sesion.id}`;
        exigirSinBloqueoSeguridad(res, clave, LIMITE_CAMBIO_PASSWORD, 'Demasiados intentos.');

        const actual = String(req.body?.password_actual ?? '');
        const nueva = String(req.body?.password_nueva ?? '');
        const fila = await dbGetSCM('SELECT password FROM usuarios WHERE id = ?', [sesion.id]);
        const { valido } = await verificarPasswordTienda(actual, fila.password);

        if (!valido) {
            registrarIntentoSeguridad(clave, LIMITE_CAMBIO_PASSWORD);
            throw errorTienda(403, 'La contraseña actual no es correcta.');
        }

        validarPasswordTienda(nueva, { correo: sesion.correo });

        if (nueva === actual) {
            throw errorTienda(400, 'La nueva contraseña debe ser distinta a la actual.');
        }

        const hash = await hashearPasswordTienda(nueva);

        await ejecutarTransaccionTienda(async () => {
            await dbRunSCM('UPDATE usuarios SET password = ? WHERE id = ?', [hash, sesion.id]);
            await cerrarSesionesUsuarioSeguridad(sesion.id, sesion.sesion_hash);
        });

        limpiarIntentosSeguridad(clave);
        registrarActividad(sesion.id, 'EDICION', 'Seguridad', 'Cambió su contraseña', 'usuario', sesion.id);

        enviarCorreoEnSegundoPlano({
            para: sesion.correo,
            tipo: 'password_cambiada',
            asunto: 'Tu contraseña de Casa Barro cambió',
            titulo: 'Contraseña actualizada',
            parrafos: [
                `Hola, ${sesion.nombre.split(' ')[0]}. La contraseña de tu cuenta se cambió correctamente.`,
                'Si no fuiste tú, restablécela de inmediato desde la opción "¿Olvidaste tu contraseña?".'
            ],
            boton: { texto: 'Ir a Casa Barro', url: `${URL_PUBLICA_APP}/login.html` }
        });

        res.json({ mensaje: 'Contraseña actualizada. Cerramos tus otras sesiones por seguridad.' });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo cambiar la contraseña.');
    }
});

// ============================================================
// RECUPERACIÓN DE CONTRASEÑA POR CORREO
// POST /api/auth/recuperar            solicita el enlace (CAPTCHA)
// GET  /api/auth/recuperar/validar    comprueba si el token sigue vigente
// POST /api/auth/restablecer          guarda la nueva contraseña cifrada
// El token viaja solo en el correo; en la base se guarda su hash SHA-256.
// ============================================================
const MINUTOS_TOKEN_RECUPERACION = Math.min(
    Math.max(Number(process.env.RESET_TOKEN_MINUTES) || 30, 5),
    24 * 60
);
const MENSAJE_RECUPERACION_GENERICO =
    'Si el correo está registrado, te enviamos un enlace para restablecer tu contraseña. Revisa tu bandeja de entrada y la carpeta de spam.';

function leerTokenRecuperacion(valor) {
    const token = String(valor ?? '').trim();
    return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

async function buscarTokenRecuperacionVigente(token) {
    return dbGetSCM(
        `SELECT pr.id, pr.usuario_id, pr.expira_en, u.correo, u.nombre, u.estado
         FROM password_resets pr
         INNER JOIN usuarios u ON u.id = pr.usuario_id
         WHERE pr.token_hash = ?
           AND pr.usado_en IS NULL
           AND pr.expira_en > ?`,
        [hashTokenSeguridad(token), Date.now()]
    );
}

app.post('/api/auth/recuperar', async (req, res) => {
    try {
        const ip = ipSolicitudSeguridad(req);
        exigirSinBloqueoSeguridad(res, `recuperar-ip|${ip}`, LIMITE_RECUPERAR_IP, 'Hiciste demasiadas solicitudes desde esta conexión.');

        const correo = validarCorreoSeguridad(req.body?.correo);

        await verificarCaptchaTienda(req);

        registrarIntentoSeguridad(`recuperar-ip|${ip}`, LIMITE_RECUPERAR_IP);

        // Límite por correo: se responde igual para no revelar si la cuenta existe
        const claveCorreo = `recuperar-correo|${correo}`;
        if (segundosBloqueoSeguridad(claveCorreo, LIMITE_RECUPERAR_CORREO) > 0) {
            return res.json({ mensaje: MENSAJE_RECUPERACION_GENERICO });
        }
        registrarIntentoSeguridad(claveCorreo, LIMITE_RECUPERAR_CORREO);

        const usuario = await dbGetSCM(
            'SELECT id, nombre, correo, rol, estado FROM usuarios WHERE LOWER(correo) = ?',
            [correo]
        );

        if (usuario && usuario.estado === 'activo') {
            const token = crypto.randomBytes(32).toString('hex');
            const ahora = Date.now();
            const expiraEn = ahora + MINUTOS_TOKEN_RECUPERACION * 60 * 1000;

            await ejecutarTransaccionTienda(async () => {
                // Solo el enlace más reciente sirve
                await dbRunSCM(
                    'UPDATE password_resets SET usado_en = ? WHERE usuario_id = ? AND usado_en IS NULL',
                    [ahora, usuario.id]
                );
                await dbRunSCM(
                    `INSERT INTO password_resets (usuario_id, token_hash, creado_en, expira_en, ip_solicitud)
                     VALUES (?, ?, ?, ?, ?)`,
                    [usuario.id, hashTokenSeguridad(token), ahora, expiraEn, String(ip).slice(0, 64)]
                );
            });

            enviarCorreoEnSegundoPlano({
                para: usuario.correo,
                tipo: 'recuperacion_password',
                asunto: 'Restablece tu contraseña de Casa Barro',
                titulo: 'Restablecer contraseña',
                parrafos: [
                    `Hola, ${String(usuario.nombre).split(' ')[0]}. Recibimos una solicitud para restablecer la contraseña de tu cuenta.`,
                    `El enlace es válido por ${MINUTOS_TOKEN_RECUPERACION} minutos y solo se puede usar una vez.`
                ],
                boton: { texto: 'Crear nueva contraseña', url: `${URL_PUBLICA_APP}/restablecer.html?token=${token}` },
                nota: 'Si tú no lo solicitaste, ignora este correo: tu contraseña actual sigue funcionando.'
            });

            if (esRolInterno(usuario.rol)) {
                registrarActividad(usuario.id, 'SEGURIDAD', 'Seguridad', 'Solicitó restablecer su contraseña', 'usuario', usuario.id);
            }
        }

        res.json({ mensaje: MENSAJE_RECUPERACION_GENERICO });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo procesar la solicitud.');
    }
});

app.get('/api/auth/recuperar/validar', async (req, res) => {
    try {
        const token = leerTokenRecuperacion(req.query.token);
        const registro = token ? await buscarTokenRecuperacionVigente(token) : null;

        if (!registro || registro.estado !== 'activo') {
            throw errorTienda(400, 'El enlace no es válido o ya expiró. Solicita uno nuevo.');
        }

        res.json({ mensaje: 'Éxito', valido: true, expira_en: new Date(registro.expira_en).toISOString() });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo validar el enlace.');
    }
});

app.post('/api/auth/restablecer', async (req, res) => {
    try {
        const ip = ipSolicitudSeguridad(req);
        const claveIp = `restablecer-ip|${ip}`;
        exigirSinBloqueoSeguridad(res, claveIp, LIMITE_RESTABLECER_IP, 'Demasiados intentos.');

        const token = leerTokenRecuperacion(req.body?.token);
        const password = String(req.body?.password ?? '');
        const confirmacion = String(req.body?.password_confirmacion ?? password);

        if (!token) {
            registrarIntentoSeguridad(claveIp, LIMITE_RESTABLECER_IP);
            throw errorTienda(400, 'El enlace no es válido o ya expiró. Solicita uno nuevo.');
        }
        if (password !== confirmacion) {
            throw errorTienda(400, 'Las contraseñas no coinciden.');
        }

        const usuario = await ejecutarTransaccionTienda(async () => {
            const registro = await buscarTokenRecuperacionVigente(token);

            if (!registro || registro.estado !== 'activo') {
                registrarIntentoSeguridad(claveIp, LIMITE_RESTABLECER_IP);
                throw errorTienda(400, 'El enlace no es válido o ya expiró. Solicita uno nuevo.');
            }

            validarPasswordTienda(password, { correo: registro.correo });

            const hash = await hashearPasswordTienda(password);
            const ahora = Date.now();

            await dbRunSCM('UPDATE usuarios SET password = ? WHERE id = ?', [hash, registro.usuario_id]);
            await dbRunSCM(
                'UPDATE password_resets SET usado_en = ? WHERE usuario_id = ? AND usado_en IS NULL',
                [ahora, registro.usuario_id]
            );
            // Cualquier sesión abierta (posiblemente de un tercero) deja de valer
            await dbRunSCM('DELETE FROM sesiones WHERE usuario_id = ?', [registro.usuario_id]);

            return registro;
        });

        limpiarIntentosSeguridad(`login|${ip}|${String(usuario.correo).toLowerCase()}`);
        registrarActividad(usuario.usuario_id, 'EDICION', 'Seguridad', 'Restableció su contraseña por correo', 'usuario', usuario.usuario_id);

        enviarCorreoEnSegundoPlano({
            para: usuario.correo,
            tipo: 'password_restablecida',
            asunto: 'Tu contraseña de Casa Barro fue restablecida',
            titulo: 'Contraseña restablecida',
            parrafos: [
                `Hola, ${String(usuario.nombre).split(' ')[0]}. Tu contraseña se restableció correctamente y cerramos todas tus sesiones abiertas.`,
                'Si no fuiste tú, contáctanos de inmediato.'
            ],
            boton: { texto: 'Iniciar sesión', url: `${URL_PUBLICA_APP}/login.html` }
        });

        res.json({ mensaje: 'Tu contraseña se actualizó. Ya puedes iniciar sesión.' });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo restablecer la contraseña.');
    }
});

// ============================================================
// AUTORIZACIÓN POR ROLES
// ============================================================
app.use(async (req, res, next) => {
    const regla = reglaAccesoCasaBarro(req);
    if (!regla) return next();

    try {
        const usuario = await obtenerUsuarioSesion(req);

        if (!usuario) {
            return res.status(401).json({
                error: 'Sesión no válida o expirada. Inicia sesión nuevamente.'
            });
        }

        req.usuarioAutenticado = usuario;

        // Evita que el frontend suplante al actor de una operación.
        if (req.body && typeof req.body === 'object') {
            if ('usuario_id' in req.body) {
                req.body.usuario_id = usuario.id;
            }
            if ('usuario_id_actor' in req.body) {
                req.body.usuario_id_actor = usuario.id;
            }
        }

        if (regla.tipo === 'usuario-propio-o-admin') {
            // En este punto Express aún no resolvió la ruta (req.params está vacío),
            // por eso el id se toma directamente de la URL.
            const objetivo = Number((req.path.match(/^\/api\/usuarios\/(\d+)/) || [])[1]);
            const esPropio = objetivo === Number(usuario.id);
            const esAdmin = usuario.rol === 'admin';

            if (!esPropio && !esAdmin) {
                return res.status(403).json({
                    error: 'No tienes permiso para modificar esta cuenta.'
                });
            }

            if (!esAdmin && req.body?.rol) {
                return res.status(403).json({
                    error: 'Solo un administrador puede cambiar roles.'
                });
            }

            return next();
        }

        if (regla.soloPropioSalvoAdmin) {
            const partes = req.path.split('/');
            const objetivo = Number(partes[partes.length - 1]);
            if (usuario.rol !== 'admin' && objetivo !== Number(usuario.id)) {
                return res.status(403).json({
                    error: 'Solo puedes consultar tu propia actividad.'
                });
            }
        }

        if (regla.roles && !regla.roles.includes(usuario.rol)) {
            return res.status(403).json({
                error: 'Tu rol no tiene permiso para realizar esta operación.'
            });
        }

        next();

    } catch (error) {
        console.error('Error validando permisos:', error);
        res.status(500).json({
            error: 'No se pudo validar la autorización.'
        });
    }
});

// ============================================================
// GESTIÓN DE PERSONAL
// ============================================================
app.post('/api/personal', async (req, res) => {
    try {
        const { rol } = req.body || {};
        const actorId = req.usuarioAutenticado ? req.usuarioAutenticado.id : null;

        if (!req.body?.nombre || !req.body?.correo || !req.body?.password || !rol) {
            return res.status(400).json({ error: 'Datos incompletos' });
        }
        if (!esRolInterno(rol)) return res.status(400).json({ error: 'Rol de empleado no válido.' });

        const nombre = validarNombreSeguridad(req.body.nombre);
        const correo = validarCorreoSeguridad(req.body.correo);
        const password = validarPasswordTienda(req.body.password, { correo });
        const telefono = String(req.body.telefono || '').trim();

        if (telefono && !REGEX_TELEFONO_TIENDA.test(telefono)) {
            return res.status(400).json({ error: 'El teléfono solo puede llevar números, espacios, +, - y paréntesis (7 a 20 caracteres).' });
        }
        if (await dbGetSCM('SELECT id FROM usuarios WHERE LOWER(correo) = ?', [correo])) {
            return res.status(400).json({ error: 'El correo ya está registrado.' });
        }

        const resultado = await dbRunSCM(
            `INSERT INTO usuarios (nombre, correo, password, rol, telefono) VALUES (?, ?, ?, ?, ?)`,
            [nombre, correo, await hashearPasswordTienda(password), rol, telefono || null]
        );

        registrarActividad(actorId, 'ALTA', 'Personal', `Registró a ${nombre} con el rol ${rol}`, 'usuario', resultado.lastID);
        res.status(201).json({ mensaje: 'Empleado registrado exitosamente', id: resultado.lastID });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo registrar al empleado.');
    }
});

app.get('/api/personal', (req, res) => {
    db.all(`SELECT id, nombre, correo, rol, telefono FROM usuarios WHERE rol IN (${ROLES_INTERNOS.map(() => '?').join(', ')})`, ROLES_INTERNOS, (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

// ============================================================
// ROL Y PERMISOS DEL USUARIO ACTUAL
// ============================================================
app.get('/api/usuarios/rol', (req, res) => {
    const usuario = req.usuarioAutenticado;

    res.json({
        mensaje: 'Éxito',
        usuario: {
            id: usuario.id,
            nombre: usuario.nombre,
            correo: usuario.correo,
            rol: usuario.rol,
            etiqueta_rol: permisosRolSistema(usuario.rol).etiqueta
        },
        permisos: permisosRolSistema(usuario.rol)
    });
});

app.put('/api/usuarios/rol', async (req, res) => {
    try {
        const objetivoId = Number(req.body?.usuario_id_objetivo);
        const rol = String(req.body?.rol || '').trim();
        const actor = req.usuarioAutenticado;

        if (!Number.isInteger(objetivoId) || objetivoId <= 0) {
            return res.status(400).json({ error: 'Usuario objetivo no válido.' });
        }

        if (!ROLES_INTERNOS.includes(rol)) {
            return res.status(400).json({ error: 'Rol interno no válido.' });
        }

        if (objetivoId === Number(actor.id)) {
            return res.status(400).json({
                error: 'No puedes cambiar tu propio rol desde el panel de accesos.'
            });
        }

        const objetivo = await new Promise((resolve, reject) => {
            db.get(
                `SELECT id, nombre, rol FROM usuarios WHERE id = ?`,
                [objetivoId],
                (err, row) => err ? reject(err) : resolve(row || null)
            );
        });

        if (!objetivo) {
            return res.status(404).json({ error: 'Usuario no encontrado.' });
        }

        if (!esRolInterno(objetivo.rol)) {
            return res.status(400).json({
                error: 'Solo se pueden administrar roles de personal interno.'
            });
        }

        await new Promise((resolve, reject) => {
            db.run(
                `UPDATE usuarios SET rol = ? WHERE id = ?`,
                [rol, objetivoId],
                err => err ? reject(err) : resolve()
            );
        });

        registrarActividad(
            actor.id,
            'EDICION',
            'Roles',
            `Cambió el rol de ${objetivo.nombre} de ${objetivo.rol} a ${rol}`,
            'usuario',
            objetivoId
        );

        res.json({
            mensaje: 'Rol actualizado correctamente.',
            usuario: {
                id: objetivoId,
                nombre: objetivo.nombre,
                rol,
                etiqueta_rol: permisosRolSistema(rol).etiqueta
            }
        });

    } catch (error) {
        console.error('Error actualizando rol:', error);
        res.status(500).json({ error: 'No se pudo actualizar el rol.' });
    }
});

app.put('/api/usuarios/:id', async (req, res) => {
    try {
        const { nombre, correo, password, password_actual, telefono, rol } = req.body || {};
        const id = Number(req.params.id);
        const sesion = req.usuarioAutenticado;

        const anterior = await dbGetSCM('SELECT * FROM usuarios WHERE id = ?', [id]);
        if (!anterior) return res.status(404).json({ error: 'Usuario no encontrado' });

        const esPropio = Boolean(sesion) && Number(sesion.id) === id;
        const esAdmin = Boolean(sesion) && sesion.rol === 'admin';

        if (rol && !esRolInterno(rol)) return res.status(400).json({ error: 'Rol de empleado no válido.' });

        // Solo un administrador puede cambiar roles (evita que alguien se promueva a sí mismo)
        if (rol && rol !== anterior.rol && !esAdmin) {
            return res.status(403).json({ error: 'Solo un administrador puede cambiar roles.' });
        }

        const nombreFinal = validarNombreSeguridad(nombre);
        const correoFinal = validarCorreoSeguridad(correo);
        const rolFinal = rol || anterior.rol;
        const telefonoFinal = String(telefono || '').trim();

        if (telefonoFinal && !REGEX_TELEFONO_TIENDA.test(telefonoFinal)) {
            return res.status(400).json({ error: 'El teléfono solo puede llevar números, espacios, +, - y paréntesis (7 a 20 caracteres).' });
        }

        let passwordFinal = anterior.password;
        const cambiaPassword = typeof password === 'string' && password.trim() !== '';

        if (cambiaPassword) {
            // Cambiar la propia contraseña exige confirmar la actual
            if (esPropio) {
                const { valido } = await verificarPasswordTienda(String(password_actual ?? ''), anterior.password);
                if (!valido) return res.status(403).json({ error: 'Confirma tu contraseña actual para cambiarla.' });
            }

            validarPasswordTienda(password, { correo: correoFinal });
            passwordFinal = await hashearPasswordTienda(password);
        }

        const repetido = await dbGetSCM('SELECT id FROM usuarios WHERE LOWER(correo) = ? AND id <> ?', [correoFinal, id]);
        if (repetido) return res.status(400).json({ error: 'El correo ya está registrado.' });

        await dbRunSCM(
            `UPDATE usuarios SET nombre = ?, correo = ?, password = ?, telefono = ?, rol = ? WHERE id = ?`,
            [nombreFinal, correoFinal, passwordFinal, telefonoFinal || null, rolFinal, id]
        );

        // Si cambió la contraseña o el rol, las demás sesiones de esa cuenta dejan de valer
        if (cambiaPassword || rolFinal !== anterior.rol) {
            await cerrarSesionesUsuarioSeguridad(id, esPropio ? sesion.sesion_hash : null);
        }

        const actorId = sesion ? sesion.id : id;
        const esPerfilPropio = Number(actorId) === id && !rol;

        registrarActividad(actorId, 'EDICION', esPerfilPropio ? 'Configuración' : 'Personal',
            esPerfilPropio ? 'Actualizó la configuración de su cuenta' : `Actualizó los datos de ${nombreFinal}`, 'usuario', id);
        res.json({ mensaje: 'Usuario actualizado exitosamente' });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo actualizar el usuario.');
    }
});

app.delete('/api/usuarios/:id', async (req, res) => {
    try {
        const targetId = Number(req.params.id);
        const actorId = req.usuarioAutenticado ? req.usuarioAutenticado.id : null;

        if (actorId && Number(actorId) === targetId) {
            return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta desde este panel.' });
        }

        const empleado = await dbGetSCM('SELECT nombre, rol FROM usuarios WHERE id = ?', [targetId]);
        if (!empleado) return res.status(404).json({ error: 'Empleado no encontrado' });

        if (empleado.rol === 'admin') {
            const { total } = await dbGetSCM(`SELECT COUNT(*) AS total FROM usuarios WHERE rol = 'admin'`);
            if (total <= 1) return res.status(409).json({ error: 'Debe existir al menos un administrador.' });
        }

        await ejecutarTransaccionTienda(async () => {
            await liberarReferenciasUsuarioSeguridad(targetId);
            await dbRunSCM('DELETE FROM usuarios WHERE id = ?', [targetId]);
        });

        registrarActividad(actorId, 'BAJA', 'Personal', `Eliminó a ${empleado.nombre} (${empleado.rol})`, 'usuario', targetId);
        res.json({ mensaje: 'Empleado eliminado correctamente' });
    } catch (error) {
        if (error && /FOREIGN KEY/i.test(error.message || '')) {
            return res.status(409).json({ error: 'No se puede eliminar: tiene registros históricos que dependen de esta cuenta.' });
        }
        responderErrorTienda(res, error, 'No se pudo eliminar al empleado.');
    }
});

// ============================================================
// CRM - CLIENTES E INTERACCIONES
// ============================================================
app.post('/api/clientes', async (req, res) => {
    try {
        const { telefono, empresa } = req.body || {};

        if (!req.body?.nombre || !req.body?.correo || !req.body?.password) {
            return res.status(400).json({ error: 'Nombre, correo y contraseña obligatorios' });
        }

        const actorId = req.usuarioAutenticado ? req.usuarioAutenticado.id : (req.body.usuario_id || null);
        const nombre = validarNombreSeguridad(req.body.nombre);
        const correo = validarCorreoSeguridad(req.body.correo);
        const password = validarPasswordTienda(req.body.password, { correo });

        if (await dbGetSCM('SELECT id FROM clientes WHERE LOWER(correo) = ?', [correo])) {
            return res.status(400).json({ error: 'El correo ya existe en el CRM' });
        }
        if (await dbGetSCM('SELECT id FROM usuarios WHERE LOWER(correo) = ?', [correo])) {
            return res.status(400).json({ error: 'No se pudo crear el acceso del cliente.' });
        }

        const hash = await hashearPasswordTienda(password);

        const clienteId = await ejecutarTransaccionTienda(async () => {
            const usuario = await dbRunSCM(
                `INSERT INTO usuarios (nombre, correo, password, rol, empresa, telefono)
                 VALUES (?, ?, ?, 'cliente', ?, ?)`,
                [nombre, correo, hash, empresa || null, telefono || null]
            );
            const cliente = await dbRunSCM(
                `INSERT INTO clientes (nombre, correo, telefono, empresa, usuario_id) VALUES (?, ?, ?, ?, ?)`,
                [nombre, correo, telefono || null, empresa || null, usuario.lastID]
            );
            await dbRunSCM('INSERT OR IGNORE INTO monedero (cliente_id, saldo) VALUES (?, 0)', [cliente.lastID]);

            if (actorId) {
                await dbRunSCM(
                    `INSERT INTO interacciones (cliente_id, usuario_id, tipo, descripcion)
                     VALUES (?, ?, 'Registro', 'Alta de nuevo cliente en el sistema CRM.')`,
                    [cliente.lastID, actorId]
                );
            }

            return cliente.lastID;
        });

        if (actorId) registrarActividad(actorId, 'ALTA', 'Clientes', `Registró al cliente ${nombre}`, 'cliente', clienteId);
        res.status(201).json({ mensaje: 'Cliente creado exitosamente', id: clienteId });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo crear el cliente.');
    }
});

app.put('/api/clientes/:id', (req, res) => {
    const { nombre, correo, telefono, empresa, etapa_crm, estado, usuario_id } = req.body;
    const clienteId = Number(req.params.id);

    db.get(`SELECT * FROM clientes WHERE id = ?`, [clienteId], (errBuscar, clienteAnterior) => {
        if (errBuscar) return res.status(500).json({ error: errBuscar.message });
        if (!clienteAnterior) return res.status(404).json({ error: 'Cliente no encontrado' });

        db.run(`UPDATE clientes SET nombre = ?, correo = ?, telefono = ?, empresa = ?, etapa_crm = ?, estado = ? WHERE id = ?`, 
        [nombre, correo, telefono, empresa, etapa_crm, estado, clienteId], function(errActualizar) {
            if (errActualizar) return res.status(500).json({ error: errActualizar.message });
            registrarActividad(usuario_id, 'EDICION', 'Clientes', `Actualizó los datos del cliente ${nombre}`, 'cliente', clienteId);
            res.json({ mensaje: 'Actualizado' });
        });
    });
});

app.delete('/api/clientes/:id', (req, res) => {
    const { usuario_id } = req.body || {};
    const clienteId = Number(req.params.id);

    db.get(`SELECT nombre FROM clientes WHERE id = ?`, [clienteId], (errBuscar, cliente) => {
        if (errBuscar) return res.status(500).json({ error: errBuscar.message });
        if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' });

        db.run(`DELETE FROM clientes WHERE id = ?`, [clienteId], function(errEliminar) {
            if (errEliminar) return res.status(500).json({ error: errEliminar.message });
            registrarActividad(usuario_id, 'BAJA', 'Clientes', `Eliminó al cliente ${cliente.nombre}`, 'cliente', clienteId);
            res.json({ mensaje: 'Cliente eliminado correctamente' });
        });
    });
});

app.get('/api/clientes', (req, res) => {
    db.all(`SELECT c.* FROM clientes c LEFT JOIN usuarios u ON c.correo = u.correo WHERE u.rol = 'cliente' OR u.rol IS NULL`, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

app.get('/api/clientes/:id', (req, res) => {
    db.get(`SELECT * FROM clientes WHERE id = ?`, [req.params.id], (err, row) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!row) return res.status(404).json({ error: 'Cliente no encontrado' });
        res.json({ mensaje: 'Éxito', data: row });
    });
});

app.post('/api/interacciones', (req, res) => {
    const { cliente_id, usuario_id, tipo, descripcion } = req.body;
    if (!cliente_id || !usuario_id || !tipo) return res.status(400).json({ error: 'Datos incompletos' });

    db.run(`INSERT INTO interacciones (cliente_id, usuario_id, tipo, descripcion) VALUES (?, ?, ?, ?)`, 
    [cliente_id, usuario_id, tipo, descripcion], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        db.get(`SELECT nombre FROM clientes WHERE id = ?`, [cliente_id], (errCliente, cliente) => {
            const nombreCliente = cliente ? cliente.nombre : `#${cliente_id}`;
            const descFiltro = descripcion ? `: ${descripcion}` : '';
            registrarActividad(usuario_id, 'CRM', 'Clientes', `Registró ${String(tipo).toLowerCase()} con ${nombreCliente}${descFiltro}`, 'cliente', Number(cliente_id));
        });
        res.status(201).json({ mensaje: 'Contacto registrado' });
    });
});

app.get('/api/clientes/:id/interacciones', (req, res) => {
    db.all(`SELECT * FROM interacciones WHERE cliente_id = ? ORDER BY fecha DESC`, [req.params.id], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

app.get('/api/metricas-crm', async (req, res) => {
    try {
        const diasSolicitados = Number(req.query.dias || 30);
        const dias = Number.isInteger(diasSolicitados) && diasSolicitados >= 1 && diasSolicitados <= 365
            ? diasSolicitados
            : 30;

        const filtroClientes = `
            FROM clientes c
            LEFT JOIN usuarios u ON c.correo = u.correo
            WHERE (u.rol = 'cliente' OR u.rol IS NULL)
        `;

        const [
            total,
            activos,
            inactivos,
            interaccionesPeriodo,
            interaccionesTotales,
            listaRiesgo,
            interaccionesPorCliente
        ] = await Promise.all([

            dbGetSCM(`
                SELECT COUNT(c.id) AS total
                ${filtroClientes}
            `),

            dbGetSCM(`
                SELECT COUNT(c.id) AS total
                ${filtroClientes}
                AND LOWER(COALESCE(c.estado, 'activo')) = 'activo'
            `),

            dbGetSCM(`
                SELECT COUNT(c.id) AS total
                ${filtroClientes}
                AND LOWER(COALESCE(c.estado, 'activo')) = 'inactivo'
            `),

            dbGetSCM(`
                SELECT COUNT(*) AS total
                FROM interacciones
                WHERE datetime(fecha) >= datetime('now', ?)
            `, [`-${dias} days`]),

            dbGetSCM(`
                SELECT COUNT(*) AS total
                FROM interacciones
            `),

            dbAllSCM(`
                SELECT
                    c.id,
                    c.nombre,
                    c.correo,
                    c.etapa_crm,
                    c.estado,
                    c.fecha_registro,
                    MAX(i.fecha) AS ultima_interaccion,
                    COUNT(i.id) AS numero_interacciones,
                    CAST(
                        julianday('now', 'localtime') -
                        julianday(COALESCE(MAX(i.fecha), c.fecha_registro))
                        AS INTEGER
                    ) AS dias_sin_interaccion
                FROM clientes c
                LEFT JOIN usuarios u
                    ON c.correo = u.correo
                LEFT JOIN interacciones i
                    ON i.cliente_id = c.id
                WHERE
                    (u.rol = 'cliente' OR u.rol IS NULL)
                    AND LOWER(COALESCE(c.estado, 'activo')) = 'activo'
                GROUP BY
                    c.id,
                    c.nombre,
                    c.correo,
                    c.etapa_crm,
                    c.estado,
                    c.fecha_registro
                HAVING
                    COALESCE(MAX(i.fecha), c.fecha_registro)
                    <= datetime('now', ?)
                ORDER BY
                    dias_sin_interaccion DESC,
                    c.nombre ASC
                LIMIT 8
            `, [`-${dias} days`]),

            dbAllSCM(`
                SELECT
                    c.id AS cliente_id,
                    c.nombre AS cliente,
                    c.etapa_crm,
                    c.estado,
                    COUNT(i.id) AS numero_interacciones,
                    MAX(i.fecha) AS ultima_interaccion
                FROM clientes c
                LEFT JOIN usuarios u
                    ON c.correo = u.correo
                LEFT JOIN interacciones i
                    ON i.cliente_id = c.id
                WHERE (u.rol = 'cliente' OR u.rol IS NULL)
                GROUP BY
                    c.id,
                    c.nombre,
                    c.etapa_crm,
                    c.estado
                ORDER BY
                    numero_interacciones DESC,
                    c.nombre ASC
            `)
        ]);

        res.json({
            mensaje: 'Éxito',
            periodo_dias: dias,
            total: Number(total?.total || 0),
            activos: Number(activos?.total || 0),
            inactivos: Number(inactivos?.total || 0),
            interacciones_periodo: Number(interaccionesPeriodo?.total || 0),
            interacciones_totales: Number(interaccionesTotales?.total || 0),
            clientes_sin_interaccion_reciente: listaRiesgo.length,
            listaRiesgo,
            interacciones_por_cliente: interaccionesPorCliente
        });

    } catch (error) {
        console.error('Error calculando métricas CRM:', error);
        res.status(500).json({
            error: 'No se pudieron calcular las métricas CRM.'
        });
    }
});

app.get('/api/mis-interacciones/:usuario_id', (req, res) => {
    db.all(`SELECT i.*, c.nombre AS cliente_nombre FROM interacciones i LEFT JOIN clientes c ON i.cliente_id = c.id WHERE i.usuario_id = ? ORDER BY i.fecha DESC`, 
    [req.params.usuario_id], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

app.get('/api/mis-actividades/:usuario_id', (req, res) => {
    db.all(`SELECT * FROM bitacora_actividad WHERE usuario_id = ? ORDER BY fecha DESC, id DESC`, [req.params.usuario_id], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

// ============================================================
// MÓDULO SCM - PRODUCTOS
// ============================================================
app.get('/api/productos', (req, res) => {
    const mostrarTodos = req.query.todos === '1';
    db.all(`SELECT p.*, pr.nombre AS proveedor_nombre FROM productos p LEFT JOIN proveedores pr ON p.proveedor_id = pr.id ${mostrarTodos ? '' : "WHERE p.estado = 'disponible'"} ORDER BY p.id DESC`, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

app.post('/api/productos', (req, res) => {

    const {
        nombre,
        descripcion,
        categoria,
        precio,
        stock_actual,
        stock_minimo,
        proveedor_id,
        costo_unitario,
        estrategia_logistica,
        estado,
        usuario_id,

        publicado,
        imagen_posicion,
        etiqueta,
        etiqueta_tipo,
        orden_catalogo

    } = req.body;

    if (!nombre?.trim()) {
        return res.status(400).json({
            error: 'El nombre del producto es obligatorio.'
        });
    }

    const pNum =
        Number(precio || 0);

    const sAct =
        Number(stock_actual || 0);

    const sMin =
        Number(stock_minimo || 0);

    const cNum =
        Number(costo_unitario || 0);

    if (
        [pNum, sAct, sMin, cNum]
            .some(
                n =>
                    !Number.isFinite(n) ||
                    n < 0
            )
    ) {
        return res.status(400).json({
            error:
                'Precio, costo y existencias deben ser números no negativos.'
        });
    }

    const estrategia =
        estrategia_logistica || 'PULL';

    if (
        !['PUSH', 'PULL']
            .includes(estrategia)
    ) {
        return res.status(400).json({
            error:
                'La estrategia logística debe ser PUSH o PULL.'
        });
    }

    const estadoFinal =
        estado || 'disponible';

    if (
        ![
            'disponible',
            'agotado',
            'inactivo'
        ].includes(estadoFinal)
    ) {
        return res.status(400).json({
            error:
                'Estado de producto no válido.'
        });
    }

    const proveedorFinal =
        proveedor_id
            ? Number(proveedor_id)
            : null;

    const publicadoFinal =
        Number(publicado) === 1
            ? 1
            : 0;

    const posicionesValidas = [
        'top',
        'center',
        'bottom'
    ];

    const posicionFinal =
        posicionesValidas.includes(
            imagen_posicion
        )
            ? imagen_posicion
            : 'center';

    const tiposEtiquetaValidos = [
        '',
        'nuevo',
        'vendido',
        'oferta'
    ];

    const etiquetaTipoFinal =
        tiposEtiquetaValidos.includes(
            String(etiqueta_tipo || '')
        )
            ? String(etiqueta_tipo || '')
            : '';

    const ordenNumero =
        Number(orden_catalogo);

    const ordenFinal =
        Number.isInteger(ordenNumero) &&
        ordenNumero >= 0
            ? ordenNumero
            : 999;

    const insertarProducto = () => {

        db.run(
            `
            INSERT INTO productos (
                nombre,
                descripcion,
                categoria,
                precio,
                stock_actual,
                stock_minimo,
                proveedor_id,
                costo_unitario,
                estrategia_logistica,
                estado,

                publicado,
                imagen_posicion,
                etiqueta,
                etiqueta_tipo,
                orden_catalogo
            )

            VALUES (
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?, ?, ?, ?
            )
            `,
            [
                nombre.trim(),
                descripcion?.trim() || null,
                categoria?.trim() || null,
                pNum,
                sAct,
                sMin,
                proveedorFinal,
                cNum,
                estrategia,
                estadoFinal,

                publicadoFinal,
                posicionFinal,
                etiqueta?.trim() || null,
                etiquetaTipoFinal || null,
                ordenFinal
            ],
            function(err) {

                if (err) {
                    return res.status(500).json({
                        error: err.message
                    });
                }
                registrarActividad(
                    usuario_id,
                    'ALTA',
                    'Productos',
                    `Registró el producto ${nombre.trim()}`,
                    'producto',
                    this.lastID
                );
                res.status(201).json({
                    mensaje:
                        'Producto registrado correctamente',
                    id: this.lastID
                });
            }
        );
    };
    if (!proveedorFinal) {
        return insertarProducto();
    }
    db.get(
        `
        SELECT id
        FROM proveedores
        WHERE id = ?
        AND estado = 'activo'
        `,
        [proveedorFinal],
        (err, proveedor) => {

            if (err) {
                return res.status(500).json({
                    error: err.message
                });
            }
            if (!proveedor) {
                return res.status(400).json({
                    error:
                        'Proveedor inactivo o inexistente.'
                });
            }
            insertarProducto();
        }
    );
});

app.put('/api/productos/:id', (req, res) => {

    const productoId =
        Number(req.params.id);

    if (
        !Number.isInteger(productoId) ||
        productoId <= 0
    ) {
        return res.status(400).json({
            error: 'ID de producto no válido.'
        });
    }

    const {
        nombre,
        descripcion,
        categoria,
        precio,
        stock_actual,
        stock_minimo,
        proveedor_id,
        costo_unitario,
        estrategia_logistica,
        estado,
        usuario_id,

        publicado,
        imagen_posicion,
        etiqueta,
        etiqueta_tipo,
        orden_catalogo

    } = req.body;

    if (!nombre?.trim()) {

        return res.status(400).json({
            error:
                'El nombre del producto es obligatorio.'
        });
    }

    const pNum =
        Number(precio || 0);

    const sAct =
        Number(stock_actual || 0);

    const sMin =
        Number(stock_minimo || 0);

    const cNum =
        Number(costo_unitario || 0);

    if (
        [pNum, sAct, sMin, cNum]
            .some(
                n =>
                    !Number.isFinite(n) ||
                    n < 0
            )
    ) {
        return res.status(400).json({
            error:
                'Valores numéricos no válidos o negativos.'
        });
    }

    const estrategiaFinal =
        estrategia_logistica || 'PULL';

    if (
        !['PUSH', 'PULL']
            .includes(estrategiaFinal)
    ) {
        return res.status(400).json({
            error:
                'Estrategia debe ser PUSH o PULL.'
        });
    }

    const estadoFinal =
        estado || 'disponible';

    if (
        ![
            'disponible',
            'agotado',
            'inactivo'
        ].includes(estadoFinal)
    ) {
        return res.status(400).json({
            error:
                'Estado no válido.'
        });
    }

    const proveedorFinal =
        proveedor_id
            ? Number(proveedor_id)
            : null;

    const publicadoFinal =
        Number(publicado) === 1
            ? 1
            : 0;

    const posicionesValidas = [
        'top',
        'center',
        'bottom'
    ];

    const posicionFinal =
        posicionesValidas.includes(
            imagen_posicion
        )
            ? imagen_posicion
            : 'center';

    const tiposEtiquetaValidos = [
        '',
        'nuevo',
        'vendido',
        'oferta'
    ];

    const etiquetaTipoFinal =
        tiposEtiquetaValidos.includes(
            String(etiqueta_tipo || '')
        )
            ? String(etiqueta_tipo || '')
            : '';

    const ordenNumero =
        Number(orden_catalogo);

    const ordenFinal =
        Number.isInteger(ordenNumero) &&
        ordenNumero >= 0
            ? ordenNumero
            : 999;

    const actualizarProducto = () => {

        db.run(
            `
            UPDATE productos

            SET
                nombre = ?,
                descripcion = ?,
                categoria = ?,
                precio = ?,
                stock_actual = ?,
                stock_minimo = ?,
                proveedor_id = ?,
                costo_unitario = ?,
                estrategia_logistica = ?,
                estado = ?,

                publicado = ?,
                imagen_posicion = ?,
                etiqueta = ?,
                etiqueta_tipo = ?,
                orden_catalogo = ?

            WHERE id = ?
            `,
            [
                nombre.trim(),
                descripcion?.trim() || null,
                categoria?.trim() || null,
                pNum,
                sAct,
                sMin,
                proveedorFinal,
                cNum,
                estrategiaFinal,
                estadoFinal,

                publicadoFinal,
                posicionFinal,
                etiqueta?.trim() || null,
                etiquetaTipoFinal || null,
                ordenFinal,

                productoId
            ],
            function(err) {

                if (err) {

                    return res.status(500).json({
                        error: err.message
                    });
                }

                registrarActividad(
                    usuario_id,
                    'EDICION',
                    'Productos',
                    `Actualizó el producto ${nombre.trim()}`,
                    'producto',
                    productoId
                );

                res.json({
                    mensaje:
                        'Producto actualizado correctamente'
                });
            }
        );
    };

    db.get(
        `
        SELECT id
        FROM productos
        WHERE id = ?
        `,
        [productoId],
        (err, producto) => {

            if (err) {

                return res.status(500).json({
                    error: err.message
                });
            }

            if (!producto) {

                return res.status(404).json({
                    error:
                        'Producto no encontrado.'
                });
            }

            if (!proveedorFinal) {

                return actualizarProducto();
            }

            db.get(
                `
                SELECT id
                FROM proveedores
                WHERE id = ?
                `,
                [proveedorFinal],
                (errP, proveedor) => {

                    if (errP) {

                        return res.status(500).json({
                            error: errP.message
                        });
                    }

                    if (!proveedor) {

                        return res.status(400).json({
                            error:
                                'El proveedor no existe.'
                        });
                    }

                    actualizarProducto();
                }
            );
        }
    );
});

app.delete('/api/productos/:id', (req, res) => {
    const productoId = Number(req.params.id);
    if (!Number.isInteger(productoId) || productoId <= 0) return res.status(400).json({ error: 'ID de producto no válido.' });

    db.get('SELECT nombre FROM productos WHERE id = ?', [productoId], (err, producto) => {
        if (err || !producto) return res.status(err ? 500 : 404).json({ error: err ? err.message : 'Producto no encontrado.' });
        db.run(`UPDATE productos SET estado = 'inactivo', publicado = 0 WHERE id = ?`, [productoId], function(errEl) {
            if (errEl) return res.status(500).json({ error: errEl.message });
            registrarActividad(req.body?.usuario_id, 'BAJA', 'Productos', `Dio de baja el producto ${producto.nombre}`, 'producto', productoId);
            res.json({ mensaje: 'Producto dado de baja correctamente' });
        });
    });
});

// ============================================================
// SUBIR / CAMBIAR IMAGEN DE PRODUCTO
// ============================================================

app.post(
    '/api/productos/:id/imagen',
    subirImagenProducto.single('imagen'),
    (req, res) => {

        const productoId =
            Number(req.params.id);

        if (
            !Number.isInteger(productoId) ||
            productoId <= 0
        ) {
            return res.status(400).json({
                error: 'Producto no válido.'
            });
        }

        if (!req.file) {
            return res.status(400).json({
                error: 'No se recibió ninguna imagen.'
            });
        }

        db.get(
            `
            SELECT
                id,
                nombre,
                imagen
            FROM productos
            WHERE id = ?
            `,
            [productoId],
            (err, producto) => {

                if (err) {
                    return res.status(500).json({
                        error: err.message
                    });
                }

                if (!producto) {
                    return res.status(404).json({
                        error: 'Producto no encontrado.'
                    });
                }

                const nuevaRuta =
                    `img/productos/${req.file.filename}`;

                db.run(
                    `
                    UPDATE productos
                    SET imagen = ?
                    WHERE id = ?
                    `,
                    [
                        nuevaRuta,
                        productoId
                    ],
                    function(errorUpdate) {

                        if (errorUpdate) {
                            return res.status(500).json({
                                error: errorUpdate.message
                            });
                        }

                        registrarActividad(
                            req.body?.usuario_id || null,
                            'EDICION',
                            'Productos',
                            `Actualizó la imagen de ${producto.nombre}`,
                            'producto',
                            productoId
                        );

                        res.json({
                            mensaje:
                                'Imagen actualizada correctamente.',
                            imagen: nuevaRuta
                        });
                    }
                );
            }
        );
    }
);

// ============================================================
// MÓDULO SCM - PROVEEDORES
// ============================================================
app.get('/api/proveedores', (req, res) => {
    db.all(`SELECT * FROM proveedores ${req.query.activos === '1' ? "WHERE estado = 'activo'" : ''} ORDER BY id DESC`, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

app.post('/api/proveedores', (req, res) => {
    const { nombre, contacto, correo, telefono, usuario_id } = req.body;
    if (!nombre?.trim()) return res.status(400).json({ error: 'El nombre del proveedor es obligatorio.' });

    db.run(`INSERT INTO proveedores (nombre, contacto, correo, telefono, estado) VALUES (?, ?, ?, ?, 'activo')`,
    [nombre.trim(), contacto?.trim() || null, correo?.trim() || null, telefono?.trim() || null], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        registrarActividad(usuario_id, 'ALTA', 'Proveedores', `Registró al proveedor ${nombre.trim()}`, 'proveedor', this.lastID);
        res.status(201).json({ mensaje: 'Proveedor registrado correctamente', id: this.lastID });
    });
});

app.put('/api/proveedores/:id', (req, res) => {
    const proveedorId = Number(req.params.id);
    if (!Number.isInteger(proveedorId) || proveedorId <= 0) return res.status(400).json({ error: 'ID de proveedor no válido.' });

    const { nombre, contacto, correo, telefono, estado, usuario_id } = req.body;
    if (!nombre?.trim()) return res.status(400).json({ error: 'El nombre del proveedor es obligatorio.' });
    if (!['activo', 'inactivo'].includes(estado || 'activo')) return res.status(400).json({ error: 'Estado no válido.' });

    db.get('SELECT id FROM proveedores WHERE id = ?', [proveedorId], (err, proveedor) => {
        if (err || !proveedor) return res.status(err ? 500 : 404).json({ error: err ? err.message : 'Proveedor no encontrado.' });
        db.run(`UPDATE proveedores SET nombre=?, contacto=?, correo=?, telefono=?, estado=? WHERE id=?`,
        [nombre.trim(), contacto?.trim() || null, correo?.trim() || null, telefono?.trim() || null, estado || 'activo', proveedorId], function(errAct) {
            if (errAct) return res.status(500).json({ error: errAct.message });
            registrarActividad(usuario_id, 'EDICION', 'Proveedores', `Actualizó al proveedor ${nombre.trim()}`, 'proveedor', proveedorId);
            res.json({ mensaje: 'Proveedor actualizado correctamente' });
        });
    });
});

app.delete('/api/proveedores/:id', (req, res) => {
    const proveedorId = Number(req.params.id);
    if (!Number.isInteger(proveedorId) || proveedorId <= 0) return res.status(400).json({ error: 'ID no válido.' });

    db.get('SELECT nombre FROM proveedores WHERE id = ?', [proveedorId], (err, proveedor) => {
        if (err || !proveedor) return res.status(err ? 500 : 404).json({ error: err ? err.message : 'Proveedor no encontrado.' });
        db.run(`UPDATE proveedores SET estado = 'inactivo' WHERE id = ?`, [proveedorId], function(errEl) {
            if (errEl) return res.status(500).json({ error: errEl.message });
            registrarActividad(req.body?.usuario_id, 'BAJA', 'Proveedores', `Dio de baja al proveedor ${proveedor.nombre}`, 'proveedor', proveedorId);
            res.json({ mensaje: 'Proveedor dado de baja correctamente' });
        });
    });
});

// ============================================================
// SCM: INSUMOS, INVENTARIO Y RECETAS
// ============================================================

function recalcularDisponibilidadProducto(productoId, callback = () => {}) {
    const sql = `
        SELECT
            pi.porciones_requeridas,
            COALESCE(inv.stock_actual, 0) AS stock_actual

        FROM producto_insumo pi

        LEFT JOIN inventario inv
            ON inv.insumo_id = pi.insumo_id

        WHERE pi.producto_id = ?
    `;

    db.all(sql, [productoId], (err, rows) => {

        if (err) {
            return callback(err);
        }

        const disponibles =
            rows.length === 0
                ? 0
                : Math.min(
                    ...rows.map(row =>
                        Math.floor(
                            Number(row.stock_actual || 0)
                            /
                            Number(row.porciones_requeridas || 1)
                        )
                    )
                );

        db.run(
            `
            UPDATE productos

            SET
                stock_actual = ?,

                estado =
                    CASE
                        WHEN estado = 'inactivo'
                            THEN 'inactivo'

                        WHEN ? > 0
                            THEN 'disponible'

                        ELSE 'agotado'
                    END

            WHERE id = ?
            `,
            [
                disponibles,
                disponibles,
                productoId
            ],
            errUpdate => {

                callback(
                    errUpdate,
                    disponibles
                );
            }
        );
    });
}

function recalcularProductosPorInsumo(insumoId) {
    db.all('SELECT DISTINCT producto_id FROM producto_insumo WHERE insumo_id = ?', [insumoId], (err, rows) => {
        if (err) return console.error('Error recalculando productos:', err.message);
        rows.forEach(row => recalcularDisponibilidadProducto(row.producto_id));
    });
}

function recalcularDisponibilidadTodosProductos(callback = () => {}) {

    db.all(
        `
        SELECT id
        FROM productos
        ORDER BY id
        `,
        [],
        (err, productos) => {

            if (err) {
                return callback(err);
            }

            if (!productos.length) {
                return callback(null);
            }

            let pendientes = productos.length;
            let primerError = null;

            productos.forEach(producto => {

                recalcularDisponibilidadProducto(
                    producto.id,
                    errCalc => {

                        if (
                            errCalc &&
                            !primerError
                        ) {
                            primerError = errCalc;
                        }

                        pendientes--;

                        if (pendientes === 0) {
                            callback(primerError);
                        }
                    }
                );
            });
        }
    );
}

// -------------------- INSUMOS --------------------
app.get('/api/insumos', (req, res) => {
    const soloActivos = req.query.activos === '1';
    const sql = `
        SELECT i.*, p.nombre AS proveedor_nombre,
               COALESCE(inv.stock_actual, 0) AS stock_actual,
               COALESCE(inv.stock_minimo, 0) AS stock_minimo,
               CASE
                   WHEN COALESCE(inv.stock_actual, 0) <= 0 THEN 'agotado'
                   WHEN COALESCE(inv.stock_actual, 0) <= COALESCE(inv.stock_minimo, 0) THEN 'bajo'
                   ELSE 'normal'
               END AS estado_inventario
        FROM insumos i
        LEFT JOIN proveedores p ON p.id = i.proveedor_id
        LEFT JOIN inventario inv ON inv.insumo_id = i.id
        ${soloActivos ? "WHERE i.estado = 'activo'" : ''}
        ORDER BY i.id DESC
    `;

    db.all(sql, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

app.post('/api/insumos', (req, res) => {
    const { nombre, descripcion, proveedor_id, costo_porcion, stock_actual, stock_minimo, usuario_id } = req.body;
    if (!nombre?.trim()) return res.status(400).json({ error: 'El nombre del insumo es obligatorio.' });

    const costo = Number(costo_porcion || 0);
    const stock = Number(stock_actual || 0);
    const minimo = Number(stock_minimo || 0);
    if ([costo, stock, minimo].some(n => !Number.isFinite(n) || n < 0)) {
        return res.status(400).json({ error: 'Costo y existencias deben ser números no negativos.' });
    }

    const proveedorFinal = proveedor_id ? Number(proveedor_id) : null;
    const crear = () => {
        db.run(
            `INSERT INTO insumos (nombre, descripcion, proveedor_id, costo_porcion, estado) VALUES (?, ?, ?, ?, 'activo')`,
            [nombre.trim(), descripcion?.trim() || null, proveedorFinal, costo],
            function(err) {
                if (err) return res.status(500).json({ error: err.message });
                const insumoId = this.lastID;

                db.run(
                    `INSERT INTO inventario (insumo_id, stock_actual, stock_minimo, fecha_actualizacion) VALUES (?, ?, ?, CURRENT_TIMESTAMP)`,
                    [insumoId, stock, minimo],
                    (errInv) => {
                        if (errInv) return res.status(500).json({ error: errInv.message });

                        const finalizarAlta = () => {
                            registrarActividad(usuario_id, 'ALTA', 'Insumos', `Registró el insumo ${nombre.trim()}`, 'insumo', insumoId);
                            res.status(201).json({ mensaje: 'Insumo registrado correctamente', id: insumoId });
                        };

                        if (stock > 0) {
                            db.run(
                                `INSERT INTO movimientos_inventario (insumo_id, tipo, cantidad, motivo, usuario_id) VALUES (?, 'entrada', ?, 'stock inicial', ?)`,
                                [insumoId, stock, usuario_id || null],
                                (errMov) => {
                                    if (errMov) return res.status(500).json({ error: errMov.message });
                                    finalizarAlta();
                                }
                            );
                        } else {
                            finalizarAlta();
                        }
                    }
                );
            }
        );
    };

    if (!proveedorFinal) return crear();
    db.get(`SELECT id FROM proveedores WHERE id = ? AND estado = 'activo'`, [proveedorFinal], (err, proveedor) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!proveedor) return res.status(400).json({ error: 'El proveedor seleccionado no existe o está inactivo.' });
        crear();
    });
});

app.put('/api/insumos/:id', (req, res) => {
    const insumoId = Number(req.params.id);
    if (!Number.isInteger(insumoId) || insumoId <= 0) return res.status(400).json({ error: 'ID de insumo no válido.' });

    const { nombre, descripcion, proveedor_id, costo_porcion, stock_minimo, estado, usuario_id } = req.body;
    if (!nombre?.trim()) return res.status(400).json({ error: 'El nombre del insumo es obligatorio.' });

    const costo = Number(costo_porcion || 0);
    const minimo = Number(stock_minimo || 0);
    if (![costo, minimo].every(Number.isFinite) || costo < 0 || minimo < 0) {
        return res.status(400).json({ error: 'Costo y stock mínimo deben ser números no negativos.' });
    }

    const estadoFinal = estado || 'activo';
    if (!['activo', 'inactivo'].includes(estadoFinal)) return res.status(400).json({ error: 'Estado de insumo no válido.' });

    const proveedorFinal = proveedor_id ? Number(proveedor_id) : null;
    const actualizar = () => {
        db.run(
            `UPDATE insumos SET nombre = ?, descripcion = ?, proveedor_id = ?, costo_porcion = ?, estado = ? WHERE id = ?`,
            [nombre.trim(), descripcion?.trim() || null, proveedorFinal, costo, estadoFinal, insumoId],
            function(err) {
                if (err) return res.status(500).json({ error: err.message });
                if (this.changes === 0) return res.status(404).json({ error: 'Insumo no encontrado.' });

                db.run(
                    `UPDATE inventario SET stock_minimo = ?, fecha_actualizacion = CURRENT_TIMESTAMP WHERE insumo_id = ?`,
                    [minimo, insumoId],
                    (errInv) => {
                        if (errInv) return res.status(500).json({ error: errInv.message });
                        registrarActividad(usuario_id, 'EDICION', 'Insumos', `Actualizó el insumo ${nombre.trim()}`, 'insumo', insumoId);
                        res.json({ mensaje: 'Insumo actualizado correctamente' });
                    }
                );
            }
        );
    };

    if (!proveedorFinal) return actualizar();
    db.get('SELECT id FROM proveedores WHERE id = ?', [proveedorFinal], (err, proveedor) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!proveedor) return res.status(400).json({ error: 'El proveedor seleccionado no existe.' });
        actualizar();
    });
});

app.delete('/api/insumos/:id', (req, res) => {
    const insumoId = Number(req.params.id);
    const { usuario_id } = req.body || {};
    if (!Number.isInteger(insumoId) || insumoId <= 0) return res.status(400).json({ error: 'ID de insumo no válido.' });

    db.get('SELECT nombre FROM insumos WHERE id = ?', [insumoId], (err, insumo) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!insumo) return res.status(404).json({ error: 'Insumo no encontrado.' });

        db.run(`UPDATE insumos SET estado = 'inactivo' WHERE id = ?`, [insumoId], (errUpdate) => {
            if (errUpdate) return res.status(500).json({ error: errUpdate.message });
            registrarActividad(usuario_id, 'BAJA', 'Insumos', `Dio de baja el insumo ${insumo.nombre}`, 'insumo', insumoId);
            res.json({ mensaje: 'Insumo dado de baja correctamente' });
        });
    });
});

// -------------------- INVENTARIO --------------------
app.get('/api/inventario', (req, res) => {
    const sql = `
        SELECT
            inv.id,
            inv.insumo_id,
            i.nombre AS insumo_nombre,
            i.estado AS insumo_estado,
            i.proveedor_id,
            p.nombre AS proveedor_nombre,
            COALESCE(NULLIF(UPPER(i.estrategia_reposicion), ''), 'PUSH') AS estrategia_reposicion,
            COALESCE(i.dias_cobertura, 7) AS dias_cobertura,
            inv.stock_actual,
            inv.stock_minimo,
            inv.fecha_actualizacion,
            pe.id AS pedido_abierto_id,
            pe.estado AS pedido_estado,
            pe.cantidad AS pedido_solicitado,
            COALESCE(pe.cantidad_recibida, 0) AS pedido_recibido,
            CASE
                WHEN pe.id IS NULL THEN 0
                ELSE MAX(pe.cantidad - COALESCE(pe.cantidad_recibida, 0), 0)
            END AS pedido_pendiente,
            CASE
                WHEN inv.stock_actual <= 0 THEN 'agotado'
                WHEN inv.stock_actual <= inv.stock_minimo THEN 'bajo'
                ELSE 'normal'
            END AS estado
        FROM inventario inv
        INNER JOIN insumos i ON i.id = inv.insumo_id
        LEFT JOIN proveedores p ON p.id = i.proveedor_id
        LEFT JOIN pedidos pe ON pe.id = (
            SELECT p2.id
            FROM pedidos p2
            WHERE p2.insumo_id = i.id
              AND p2.estado IN ('pendiente', 'enviado', 'parcial')
            ORDER BY p2.id DESC
            LIMIT 1
        )
        ORDER BY i.nombre ASC
    `;

    db.all(sql, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

app.post('/api/inventario/movimiento', async (req, res) => {
    try {
        const { insumo_id, producto_id, tipo, cantidad, motivo, usuario_id } = req.body || {};
        const insumoId = Number(insumo_id);
        const cantidadNum = Number(cantidad);
        const tipoFinal = String(tipo || '').toLowerCase();
        const motivoFinal = String(motivo || '').trim().toLowerCase().slice(0, 150);

        if (!Number.isInteger(insumoId) || insumoId <= 0) return res.status(400).json({ error: 'Insumo no válido.' });
        if (!Number.isInteger(cantidadNum) || cantidadNum <= 0) return res.status(400).json({ error: 'La cantidad debe ser un entero mayor que cero.' });
        if (!['entrada', 'salida'].includes(tipoFinal)) return res.status(400).json({ error: 'El tipo debe ser entrada o salida.' });
        if (!motivoFinal) return res.status(400).json({ error: 'El motivo es obligatorio.' });

        // Transacción en cola: no se cruza con una venta que esté descontando insumos
        const resultado = await ejecutarTransaccionTienda(async () => {
            const inventario = await dbGetSCM(
                `SELECT inv.stock_actual, i.nombre FROM inventario inv INNER JOIN insumos i ON i.id = inv.insumo_id WHERE inv.insumo_id = ?`,
                [insumoId]
            );

            if (!inventario) throw errorTienda(404, 'No existe inventario para ese insumo.');

            // Actualización relativa y condicionada: nunca deja el stock en negativo
            const actualizacion = tipoFinal === 'entrada'
                ? await dbRunSCM(
                    `UPDATE inventario SET stock_actual = stock_actual + ?, fecha_actualizacion = CURRENT_TIMESTAMP WHERE insumo_id = ?`,
                    [cantidadNum, insumoId]
                )
                : await dbRunSCM(
                    `UPDATE inventario SET stock_actual = stock_actual - ?, fecha_actualizacion = CURRENT_TIMESTAMP WHERE insumo_id = ? AND stock_actual >= ?`,
                    [cantidadNum, insumoId, cantidadNum]
                );

            if (actualizacion.changes !== 1) {
                throw errorTienda(400, 'No hay porciones suficientes para registrar la salida.');
            }

            const movimiento = await dbRunSCM(
                `INSERT INTO movimientos_inventario (producto_id, insumo_id, tipo, cantidad, motivo, usuario_id) VALUES (?, ?, ?, ?, ?, ?)`,
                [producto_id ? Number(producto_id) : null, insumoId, tipoFinal, cantidadNum, motivoFinal, usuario_id || null]
            );

            const final = await dbGetSCM('SELECT stock_actual FROM inventario WHERE insumo_id = ?', [insumoId]);

            return {
                nombre: inventario.nombre,
                stock_anterior: Number(inventario.stock_actual),
                stock_actual: Number(final.stock_actual),
                movimiento_id: movimiento.lastID
            };
        });

        recalcularProductosPorInsumo(insumoId);
        registrarActividad(
            usuario_id,
            'INVENTARIO',
            'Inventario',
            `Registró ${tipoFinal} de ${cantidadNum} porciones de ${resultado.nombre} por ${motivoFinal}`,
            'insumo',
            insumoId
        );

        if (tipoFinal === 'salida') {
            verificarReposicionAutomaticaPush(insumoId, usuario_id || null).then(push => {
                if (push && push.creado) console.log(`Pedido PUSH automático creado: #${push.pedido_id}`);
            }).catch(error => console.error('Error verificando PUSH automático:', error.message));
        }

        res.status(201).json({
            mensaje: 'Movimiento registrado correctamente',
            stock_anterior: resultado.stock_anterior,
            stock_actual: resultado.stock_actual,
            movimiento_id: resultado.movimiento_id
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo registrar el movimiento.');
    }
});

app.get('/api/inventario/movimientos', (req, res) => {
    const sql = `
        SELECT m.*, i.nombre AS insumo_nombre, p.nombre AS producto_nombre, u.nombre AS usuario_nombre
        FROM movimientos_inventario m
        LEFT JOIN insumos i ON i.id = m.insumo_id
        LEFT JOIN productos p ON p.id = m.producto_id
        LEFT JOIN usuarios u ON u.id = m.usuario_id
        ORDER BY m.fecha DESC, m.id DESC
    `;

    db.all(sql, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

app.get('/api/insumos/:id/movimientos', (req, res) => {
    const insumoId = Number(req.params.id);
    db.all(
        `SELECT m.*, i.nombre AS insumo_nombre, u.nombre AS usuario_nombre FROM movimientos_inventario m LEFT JOIN insumos i ON i.id = m.insumo_id LEFT JOIN usuarios u ON u.id = m.usuario_id WHERE m.insumo_id = ? ORDER BY m.fecha DESC, m.id DESC`,
        [insumoId],
        (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ mensaje: 'Éxito', data: rows });
        }
    );
});

app.get('/api/productos/:id/movimientos', (req, res) => {
    const productoId = Number(req.params.id);
    const sql = `
        SELECT DISTINCT m.*, i.nombre AS insumo_nombre, u.nombre AS usuario_nombre
        FROM movimientos_inventario m
        LEFT JOIN insumos i ON i.id = m.insumo_id
        LEFT JOIN usuarios u ON u.id = m.usuario_id
        WHERE m.producto_id = ?
           OR m.insumo_id IN (SELECT insumo_id FROM producto_insumo WHERE producto_id = ?)
        ORDER BY m.fecha DESC, m.id DESC
    `;

    db.all(sql, [productoId, productoId], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

// -------------------- RECETAS PRODUCTO / INSUMO --------------------
app.get('/api/productos/:id/insumos', (req, res) => {
    const productoId = Number(req.params.id);
    const sql = `
        SELECT pi.id, pi.producto_id, pi.insumo_id, pi.porciones_requeridas,
               i.nombre AS insumo_nombre, i.estado AS insumo_estado,
               COALESCE(inv.stock_actual, 0) AS stock_actual
        FROM producto_insumo pi
        INNER JOIN insumos i ON i.id = pi.insumo_id
        LEFT JOIN inventario inv ON inv.insumo_id = i.id
        WHERE pi.producto_id = ?
        ORDER BY i.nombre ASC
    `;

    db.all(sql, [productoId], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ mensaje: 'Éxito', data: rows });
    });
});

// ============================================================
// CATÁLOGO PÚBLICO
// ============================================================

app.get('/api/catalogo/productos', async (req, res) => {

    try {

        const productos = await dbAllSCM(
            `
            SELECT
                id,
                nombre,
                descripcion,
                categoria,
                precio,
                estado,
                stock_actual,
                imagen,
                imagen_posicion,
                etiqueta,
                etiqueta_tipo,
                orden_catalogo

            FROM productos

            WHERE publicado = 1
              AND estado <> 'inactivo'
              AND imagen IS NOT NULL
              AND TRIM(imagen) <> ''

            ORDER BY

                CASE categoria

                    WHEN 'alimentos'
                        THEN 1

                    WHEN 'calientes'
                        THEN 2

                    WHEN 'frias'
                        THEN 3

                    WHEN 'postres'
                        THEN 4

                    ELSE 5

                END,

                orden_catalogo ASC,
                id ASC
            `
        );

        for (const producto of productos) {

            try {

                const grupos = await dbAllSCM(
                    `
                    SELECT
                        id,
                        producto_id,
                        nombre,
                        seleccion_minima,
                        seleccion_maxima

                    FROM producto_grupo

                    WHERE producto_id = ?

                    ORDER BY id ASC
                    `,
                    [producto.id]
                );

                for (const grupo of grupos) {

                    grupo.opciones = await dbAllSCM(
                        `
                        SELECT
                            id,
                            grupo_id,
                            nombre,
                            precio_extra

                        FROM producto_opcion

                        WHERE grupo_id = ?

                        ORDER BY id ASC
                        `,
                        [grupo.id]
                    );
                }

                producto.grupos = grupos;

            } catch (errorVariantes) {

                console.warn(
                    `No se pudieron cargar variantes del producto ${producto.id}:`,
                    errorVariantes.message
                );

                producto.grupos = [];
            }
        }

        res.json({
            mensaje: 'Éxito',
            data: productos
        });

    } catch (error) {

        console.error(
            'Error cargando catálogo:',
            error
        );

        res.status(500).json({
            error:
                'No se pudo cargar el catálogo.'
        });
    }
});

// ============================================================
// ETAPA 4 · DÍA 2 · CATÁLOGO PÚBLICO (consulta, filtros, detalle)
// GET /api/catalogo                      (?categoria= &buscar= &destacado=1 &novedad=1)
// GET /api/catalogo/categorias
// GET /api/catalogo/:id
// (La ruta anterior /api/catalogo/productos se conserva sin cambios)
// ============================================================

function normalizarBusquedaTienda(texto) {
    return String(texto || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
}

function redondearMonedaTienda(valor) {
    return Math.round((Number(valor || 0) + Number.EPSILON) * 100) / 100;
}

function errorTienda(status, mensaje) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

function responderErrorTienda(res, error, mensajeGenerico) {
    if (error && error.status) {
        return res.status(error.status).json({ error: error.message });
    }
    console.error(mensajeGenerico, error);
    return res.status(500).json({ error: mensajeGenerico });
}

async function cargarGruposTienda(productoId) {
    const grupos = await dbAllSCM(
        `SELECT id, producto_id, nombre, seleccion_minima, seleccion_maxima
         FROM producto_grupo
         WHERE producto_id = ?
         ORDER BY id ASC`,
        [productoId]
    );

    for (const grupo of grupos) {
        grupo.opciones = await dbAllSCM(
            `SELECT id, grupo_id, nombre, precio_extra
             FROM producto_opcion
             WHERE grupo_id = ?
             ORDER BY id ASC`,
            [grupo.id]
        );
    }

    return grupos;
}

function presentarProductoTienda(producto) {
    const stock = Number(producto.stock_actual || 0);

    return {
        ...producto,
        imagen_url: producto.imagen,
        destacado: Number(producto.destacado || 0) === 1,
        es_novedad: Number(producto.es_novedad || 0) === 1,
        disponible: producto.estado === 'disponible' && stock > 0
    };
}

const SQL_CATALOGO_TIENDA = `
    SELECT
        p.id,
        p.nombre,
        p.descripcion,
        p.categoria,
        p.categoria_id,
        c.nombre AS categoria_nombre,
        p.precio,
        p.estado,
        p.stock_actual,
        p.imagen,
        p.imagen_posicion,
        p.etiqueta,
        p.etiqueta_tipo,
        p.orden_catalogo,
        p.destacado,
        p.es_novedad
    FROM productos p
    LEFT JOIN categorias c ON c.id = p.categoria_id
    WHERE p.publicado = 1
      AND p.estado <> 'inactivo'
      AND p.imagen IS NOT NULL
      AND TRIM(p.imagen) <> ''
`;

app.get('/api/catalogo', async (req, res) => {
    try {
        const categoria = normalizarBusquedaTienda(req.query.categoria);
        const buscar = normalizarBusquedaTienda(req.query.buscar);
        const soloDestacados = String(req.query.destacado || '') === '1';
        const soloNovedades = String(req.query.novedad || '') === '1';

        let productos = await dbAllSCM(
            `${SQL_CATALOGO_TIENDA}
             ORDER BY COALESCE(c.orden, 99) ASC, p.orden_catalogo ASC, p.id ASC`
        );

        if (categoria && categoria !== 'todos' && categoria !== 'todas') {
            productos = productos.filter(
                p => normalizarBusquedaTienda(p.categoria) === categoria
            );
        }

        if (soloDestacados) {
            productos = productos.filter(p => Number(p.destacado) === 1);
        }

        if (soloNovedades) {
            productos = productos.filter(p => Number(p.es_novedad) === 1);
        }

        for (const producto of productos) {
            producto.grupos = await cargarGruposTienda(producto.id);
        }

        if (buscar) {
            productos = productos.filter(producto => {
                const opciones = producto.grupos
                    .flatMap(g => g.opciones.map(o => o.nombre))
                    .join(' ');

                const texto = normalizarBusquedaTienda(
                    `${producto.nombre} ${producto.descripcion || ''} ` +
                    `${producto.categoria_nombre || producto.categoria || ''} ${opciones}`
                );

                return texto.includes(buscar);
            });
        }

        const promocionesVigentes = await cargarPromocionesVigentesTienda();

        res.json({
            mensaje: 'Éxito',
            total: productos.length,
            filtros: {
                categoria: categoria || 'todos',
                buscar: req.query.buscar ? String(req.query.buscar).trim() : ''
            },
            data: productos.map(producto => ({
                ...presentarProductoTienda(producto),
                promocion: mejorPromocionProductoTienda(producto, promocionesVigentes)
            }))
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar el catálogo.');
    }
});

app.get('/api/catalogo/categorias', async (req, res) => {
    try {
        const categorias = await dbAllSCM(
            `SELECT
                c.id,
                c.clave,
                c.nombre,
                COUNT(p.id) AS total_productos
             FROM categorias c
             LEFT JOIN productos p
                ON p.categoria_id = c.id
               AND p.publicado = 1
               AND p.estado <> 'inactivo'
               AND p.imagen IS NOT NULL
               AND TRIM(p.imagen) <> ''
             WHERE c.estado = 'activo'
             GROUP BY c.id
             ORDER BY c.orden ASC, c.id ASC`
        );

        res.json({ mensaje: 'Éxito', data: categorias });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudieron consultar las categorías.');
    }
});

app.get('/api/catalogo/:id', async (req, res, next) => {
    // Rutas como /productos o /categorias se resuelven antes; aquí solo ids numéricos.
    if (!/^\d+$/.test(req.params.id)) return next();

    try {
        const producto = await dbGetSCM(
            `${SQL_CATALOGO_TIENDA} AND p.id = ?`,
            [Number(req.params.id)]
        );

        if (!producto) {
            return res.status(404).json({ error: 'Producto no encontrado.' });
        }

        producto.grupos = await cargarGruposTienda(producto.id);

        const promocionesVigentes = await cargarPromocionesVigentesTienda();

        res.json({
            mensaje: 'Éxito',
            data: {
                ...presentarProductoTienda(producto),
                promocion: mejorPromocionProductoTienda(producto, promocionesVigentes)
            }
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar el producto.');
    }
});

// ============================================================
// ETAPA 4 · DÍA 2 · CARRITO DE COMPRAS (persistente en BD)
// POST   /api/carrito/agregar
// POST   /api/carrito/fusionar          (pasa el carrito de invitado a la cuenta)
// GET    /api/carrito/:cliente_id       ("mi" = cliente de la sesión)
// PUT    /api/carrito/item/:id
// DELETE /api/carrito/item/:id
// DELETE /api/carrito/vaciar/:cliente_id
// El precio SIEMPRE se calcula en el servidor (precio base + extras).
// ============================================================

const CANTIDAD_MAXIMA_ITEM_CARRITO = 50;

async function clienteDeSesionTienda(req) {
    const usuario = await obtenerUsuarioSesion(req);

    if (!usuario) {
        throw errorTienda(401, 'Inicia sesión para usar tu carrito.');
    }

    let cliente = await dbGetSCM(
        'SELECT id, nombre, correo, usuario_id FROM clientes WHERE usuario_id = ?',
        [usuario.id]
    );

    if (!cliente) {
        cliente = await dbGetSCM(
            'SELECT id, nombre, correo, usuario_id FROM clientes WHERE LOWER(correo) = LOWER(?)',
            [usuario.correo]
        );

        if (cliente) {
            await dbRunSCM(
                'UPDATE clientes SET usuario_id = ? WHERE id = ?',
                [usuario.id, cliente.id]
            );
        }
    }

    if (!cliente) {
        const nuevo = await dbRunSCM(
            'INSERT INTO clientes (nombre, correo, empresa, usuario_id) VALUES (?, ?, ?, ?)',
            [usuario.nombre, usuario.correo, usuario.empresa || null, usuario.id]
        );
        cliente = { id: nuevo.lastID, nombre: usuario.nombre, correo: usuario.correo };
    }

    await dbRunSCM(
        'INSERT OR IGNORE INTO monedero (cliente_id, saldo) VALUES (?, 0)',
        [cliente.id]
    );

    return { usuario, cliente };
}

function validarClienteDelCarrito(parametro, cliente) {
    const valor = String(parametro || '').toLowerCase();

    if (valor === 'mi' || Number(valor) === Number(cliente.id)) {
        return;
    }

    throw errorTienda(403, 'No puedes consultar el carrito de otro cliente.');
}

async function obtenerCarritoActivoTienda(clienteId, crear = false) {
    let carrito = await dbGetSCM(
        `SELECT * FROM carrito WHERE cliente_id = ? AND estado = 'activo'`,
        [clienteId]
    );

    if (!carrito && crear) {
        try {
            await dbRunSCM('INSERT INTO carrito (cliente_id) VALUES (?)', [clienteId]);
        } catch (error) {
            // Otra petición pudo crearlo al mismo tiempo (índice único)
        }

        carrito = await dbGetSCM(
            `SELECT * FROM carrito WHERE cliente_id = ? AND estado = 'activo'`,
            [clienteId]
        );
    }

    return carrito;
}

async function construirRespuestaCarritoTienda(carrito) {
    let items = [];

    if (carrito) {
        items = await dbAllSCM(
            `SELECT
                d.id,
                d.producto_id,
                d.cantidad,
                d.precio_unitario,
                d.opciones_json,
                d.nota,
                p.nombre,
                p.imagen,
                p.estado,
                p.stock_actual
             FROM carrito_detalle d
             INNER JOIN productos p ON p.id = d.producto_id
             WHERE d.carrito_id = ?
             ORDER BY d.id ASC`,
            [carrito.id]
        );
    }

    items = items.map(item => {
        let opciones = [];

        try {
            opciones = item.opciones_json ? JSON.parse(item.opciones_json) : [];
        } catch (error) {
            opciones = [];
        }

        const stock = Number(item.stock_actual || 0);

        return {
            id: item.id,
            producto_id: item.producto_id,
            nombre: item.nombre,
            imagen_url: item.imagen,
            cantidad: item.cantidad,
            precio_unitario: redondearMonedaTienda(item.precio_unitario),
            subtotal: redondearMonedaTienda(item.cantidad * item.precio_unitario),
            opciones,
            opcion_texto: opciones.length ? opciones.map(o => o.nombre).join(' + ') : null,
            nota: item.nota,
            stock_actual: stock,
            disponible: item.estado === 'disponible' && stock >= item.cantidad
        };
    });

    return {
        carrito_id: carrito ? carrito.id : null,
        cliente_id: carrito ? carrito.cliente_id : null,
        items,
        total_items: items.reduce((total, item) => total + item.cantidad, 0),
        subtotal: redondearMonedaTienda(
            items.reduce((total, item) => total + item.subtotal, 0)
        )
    };
}

async function resolverOpcionesTienda(productoId, nombresSolicitados) {
    const nombres = (Array.isArray(nombresSolicitados) ? nombresSolicitados : [])
        .map(nombre => String(nombre || '').trim())
        .filter(Boolean)
        .slice(0, 10);

    if (!nombres.length) {
        return { opciones: [], extra: 0 };
    }

    const grupos = await cargarGruposTienda(productoId);
    const gruposUsados = new Set();
    const opciones = [];

    for (const nombre of nombres) {
        let encontrada = null;

        for (const grupo of grupos) {
            if (gruposUsados.has(grupo.id)) continue;

            const opcion = grupo.opciones.find(
                o => normalizarBusquedaTienda(o.nombre) === normalizarBusquedaTienda(nombre)
            );

            if (opcion) {
                encontrada = { grupo: grupo.nombre, nombre: opcion.nombre, precio_extra: Number(opcion.precio_extra || 0) };
                gruposUsados.add(grupo.id);
                break;
            }
        }

        if (!encontrada) {
            throw errorTienda(400, `La opción "${nombre}" no es válida para este producto.`);
        }

        opciones.push(encontrada);
    }

    return {
        opciones,
        extra: opciones.reduce((total, o) => total + o.precio_extra, 0)
    };
}

function validarCantidadTienda(valor) {
    const cantidad = Number(valor);

    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > CANTIDAD_MAXIMA_ITEM_CARRITO) {
        throw errorTienda(
            400,
            `La cantidad debe ser un número entero entre 1 y ${CANTIDAD_MAXIMA_ITEM_CARRITO}.`
        );
    }

    return cantidad;
}

async function agregarItemCarritoTienda(clienteId, datos) {
    const productoId = Number(datos.producto_id);

    if (!Number.isInteger(productoId) || productoId <= 0) {
        throw errorTienda(400, 'Producto no válido.');
    }

    const cantidad = validarCantidadTienda(datos.cantidad ?? 1);

    const producto = await dbGetSCM(
        `SELECT id, nombre, precio, estado, stock_actual
         FROM productos
         WHERE id = ? AND publicado = 1 AND estado <> 'inactivo'`,
        [productoId]
    );

    if (!producto) {
        throw errorTienda(404, 'El producto no existe o ya no está disponible.');
    }

    const stock = Number(producto.stock_actual || 0);

    if (producto.estado !== 'disponible' || stock <= 0) {
        throw errorTienda(409, `${producto.nombre} está agotado.`);
    }

    const { opciones, extra } = await resolverOpcionesTienda(productoId, datos.opciones);
    const opcionesJson = opciones.length ? JSON.stringify(opciones) : null;
    const nota = String(datos.nota || '').trim().slice(0, 200) || null;
    const precioUnitario = redondearMonedaTienda(Number(producto.precio) + extra);

    const carrito = await obtenerCarritoActivoTienda(clienteId, true);

    const { total_producto: enCarrito } = await dbGetSCM(
        `SELECT COALESCE(SUM(cantidad), 0) AS total_producto
         FROM carrito_detalle
         WHERE carrito_id = ? AND producto_id = ?`,
        [carrito.id, productoId]
    );

    if (enCarrito + cantidad > stock) {
        const restantes = Math.max(0, stock - enCarrito);
        throw errorTienda(
            409,
            restantes > 0
                ? `Solo puedes agregar ${restantes} pieza(s) más de ${producto.nombre}.`
                : `Ya tienes en tu carrito todas las piezas disponibles de ${producto.nombre}.`
        );
    }

    const existente = await dbGetSCM(
        `SELECT id FROM carrito_detalle
         WHERE carrito_id = ?
           AND producto_id = ?
           AND COALESCE(opciones_json, '') = COALESCE(?, '')
           AND COALESCE(nota, '') = COALESCE(?, '')`,
        [carrito.id, productoId, opcionesJson, nota]
    );

    if (existente) {
        await dbRunSCM(
            'UPDATE carrito_detalle SET cantidad = cantidad + ?, precio_unitario = ? WHERE id = ?',
            [cantidad, precioUnitario, existente.id]
        );
    } else {
        await dbRunSCM(
            `INSERT INTO carrito_detalle
                (carrito_id, producto_id, cantidad, precio_unitario, opciones_json, nota)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [carrito.id, productoId, cantidad, precioUnitario, opcionesJson, nota]
        );
    }

    await dbRunSCM(
        'UPDATE carrito SET fecha_actualizacion = CURRENT_TIMESTAMP WHERE id = ?',
        [carrito.id]
    );

    return carrito;
}

async function obtenerItemDelClienteTienda(itemId, clienteId) {
    const item = await dbGetSCM(
        `SELECT d.id, d.carrito_id, d.producto_id, d.cantidad,
                p.nombre, p.estado, p.stock_actual
         FROM carrito_detalle d
         INNER JOIN carrito c ON c.id = d.carrito_id
         INNER JOIN productos p ON p.id = d.producto_id
         WHERE d.id = ? AND c.cliente_id = ? AND c.estado = 'activo'`,
        [itemId, clienteId]
    );

    if (!item) {
        throw errorTienda(404, 'El producto no está en tu carrito.');
    }

    return item;
}

app.post('/api/carrito/agregar', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);
        const carrito = await agregarItemCarritoTienda(cliente.id, req.body || {});

        res.status(201).json({
            mensaje: 'Producto agregado al carrito.',
            carrito: await construirRespuestaCarritoTienda(carrito)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo agregar el producto al carrito.');
    }
});

app.post('/api/carrito/fusionar', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);
        const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 100) : [];
        const omitidos = [];

        for (const item of items) {
            try {
                await agregarItemCarritoTienda(cliente.id, item);
            } catch (error) {
                if (!error.status) throw error;
                omitidos.push({ producto_id: item?.producto_id ?? null, motivo: error.message });
            }
        }

        const carrito = await obtenerCarritoActivoTienda(cliente.id);

        res.json({
            mensaje: 'Carrito sincronizado.',
            omitidos,
            carrito: await construirRespuestaCarritoTienda(carrito)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo sincronizar el carrito.');
    }
});

app.get('/api/carrito/:cliente_id', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);
        validarClienteDelCarrito(req.params.cliente_id, cliente);

        const carrito = await obtenerCarritoActivoTienda(cliente.id);

        res.json({
            mensaje: 'Éxito',
            carrito: await construirRespuestaCarritoTienda(carrito)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar el carrito.');
    }
});

app.put('/api/carrito/item/:id', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);
        const cantidad = validarCantidadTienda(req.body?.cantidad);
        const item = await obtenerItemDelClienteTienda(Number(req.params.id), cliente.id);

        const stock = Number(item.stock_actual || 0);

        const { otros } = await dbGetSCM(
            `SELECT COALESCE(SUM(cantidad), 0) AS otros
             FROM carrito_detalle
             WHERE carrito_id = ? AND producto_id = ? AND id <> ?`,
            [item.carrito_id, item.producto_id, item.id]
        );

        if (item.estado !== 'disponible' || otros + cantidad > stock) {
            throw errorTienda(
                409,
                `Solo hay ${stock} pieza(s) disponible(s) de ${item.nombre}.`
            );
        }

        await dbRunSCM('UPDATE carrito_detalle SET cantidad = ? WHERE id = ?', [cantidad, item.id]);
        await dbRunSCM(
            'UPDATE carrito SET fecha_actualizacion = CURRENT_TIMESTAMP WHERE id = ?',
            [item.carrito_id]
        );

        const carrito = await obtenerCarritoActivoTienda(cliente.id);

        res.json({
            mensaje: 'Cantidad actualizada.',
            carrito: await construirRespuestaCarritoTienda(carrito)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo actualizar el producto del carrito.');
    }
});

app.delete('/api/carrito/item/:id', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);
        const item = await obtenerItemDelClienteTienda(Number(req.params.id), cliente.id);

        await dbRunSCM('DELETE FROM carrito_detalle WHERE id = ?', [item.id]);
        await dbRunSCM(
            'UPDATE carrito SET fecha_actualizacion = CURRENT_TIMESTAMP WHERE id = ?',
            [item.carrito_id]
        );

        const carrito = await obtenerCarritoActivoTienda(cliente.id);

        res.json({
            mensaje: 'Producto eliminado del carrito.',
            carrito: await construirRespuestaCarritoTienda(carrito)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo eliminar el producto del carrito.');
    }
});

app.delete('/api/carrito/vaciar/:cliente_id', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);
        validarClienteDelCarrito(req.params.cliente_id, cliente);

        const carrito = await obtenerCarritoActivoTienda(cliente.id);

        if (carrito) {
            await dbRunSCM('DELETE FROM carrito_detalle WHERE carrito_id = ?', [carrito.id]);
            await dbRunSCM(
                'UPDATE carrito SET fecha_actualizacion = CURRENT_TIMESTAMP WHERE id = ?',
                [carrito.id]
            );
        }

        res.json({
            mensaje: 'Carrito vaciado.',
            carrito: await construirRespuestaCarritoTienda(carrito)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo vaciar el carrito.');
    }
});

// ============================================================
// ETAPA 4 · DÍA 3 · PROMOCIONES, IMPUESTOS Y COTIZADOR
// GET  /api/promociones            (vigentes; ?todas=1 solo admin/vendedor)
// POST /api/promociones            (admin/vendedor)
// PUT  /api/promociones/:id        (admin/vendedor)
// GET  /api/impuestos              (activos; ?todos=1 solo admin/vendedor)
// POST /api/impuestos              (admin)
// PUT  /api/impuestos/:id          (admin)
// POST /api/carrito/cotizar        (subtotal → descuento → IVA → propina → total)
// GET  /api/comercializacion/productos
// PUT  /api/productos/:id/comercial   (destacado / novedad)
// ============================================================

const ROLES_COMERCIALES_TIENDA = ['admin', 'vendedor'];
const PROPINA_MAXIMA_TIENDA = 30;
const REGEX_CODIGO_PROMOCION_TIENDA = /^[A-Z0-9Ñ_-]{3,20}$/;

function fechaHoyTienda() {
    const ahora = new Date();
    const mes = String(ahora.getMonth() + 1).padStart(2, '0');
    const dia = String(ahora.getDate()).padStart(2, '0');
    return `${ahora.getFullYear()}-${mes}-${dia}`;
}

function estadoEfectivoPromocionTienda(promocion, hoy = fechaHoyTienda()) {
    if (promocion.estado !== 'activa') return 'inactiva';

    const inicio = promocion.fecha_inicio ? String(promocion.fecha_inicio).slice(0, 10) : null;
    const fin = promocion.fecha_fin ? String(promocion.fecha_fin).slice(0, 10) : null;

    if (inicio && inicio > hoy) return 'programada';
    if (fin && fin < hoy) return 'expirada';

    return 'vigente';
}

// ------------------------------------------------------------
// REGLAS DE USO DE CUPONES
// - Días de la semana en que el cupón es válido (ej. solo viernes)
// - Límite de usos por cliente en total (ej. un solo uso de por vida)
// - Límite de usos por cliente en un periodo: día, semana (lunes a domingo) o mes
// Los usos se registran en promocion_usos al pagar. Si el pedido se cancela
// o el pago se rechaza, ese uso deja de contar automáticamente.
// ------------------------------------------------------------
const NOMBRES_DIAS_TIENDA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const NOMBRES_MESES_TIENDA = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const PERIODOS_LIMITE_TIENDA = ['dia', 'semana', 'mes'];
const ETIQUETAS_PERIODO_TIENDA = { dia: 'día', semana: 'semana', mes: 'mes' };

function ahoraTienda() {
    return new Date();
}

function parsearDiasSemanaTienda(valor) {
    if (valor === undefined || valor === null || valor === '') return [];

    const lista = Array.isArray(valor) ? valor : String(valor).split(',');

    return [...new Set(lista.map(dia => Number(String(dia).trim())))].sort((a, b) => a - b);
}

function pluralDiaTienda(nombre) {
    return nombre.endsWith('s') ? nombre : `${nombre}s`;
}

// Devuelve "de lunes a jueves", "los viernes", "los sábados y domingos"... o null si aplica todos los días
function textoDiasTienda(dias) {
    if (!dias.length || dias.length === 7) return null;

    const ordenados = [...dias].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)); // la semana empieza en lunes
    const posiciones = ordenados.map(dia => (dia + 6) % 7);
    const consecutivos = posiciones.every((posicion, i) => i === 0 || posicion === posiciones[i - 1] + 1);
    const nombres = ordenados.map(dia => NOMBRES_DIAS_TIENDA[dia]);

    if (consecutivos && nombres.length >= 3) {
        return `de ${nombres[0]} a ${nombres[nombres.length - 1]}`;
    }

    const plurales = nombres.map(pluralDiaTienda);

    return plurales.length === 1
        ? `los ${plurales[0]}`
        : `los ${plurales.slice(0, -1).join(', ')} y ${plurales[plurales.length - 1]}`;
}

function inicioPeriodoTienda(periodo, fecha) {
    const inicio = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());

    if (periodo === 'semana') inicio.setDate(inicio.getDate() - ((inicio.getDay() + 6) % 7)); // lunes
    if (periodo === 'mes') inicio.setDate(1);

    return inicio;
}

function textoReinicioPeriodoTienda(periodo, fecha) {
    const siguiente = inicioPeriodoTienda(periodo, fecha);

    if (periodo === 'dia') return 'mañana';
    if (periodo === 'semana') siguiente.setDate(siguiente.getDate() + 7);
    if (periodo === 'mes') siguiente.setMonth(siguiente.getMonth() + 1);

    const fechaTexto = `${siguiente.getDate()} de ${NOMBRES_MESES_TIENDA[siguiente.getMonth()]}`;

    return periodo === 'semana' ? `el lunes ${fechaTexto}` : `el ${fechaTexto}`;
}

function textoReglasPromocionTienda(promocion) {
    const partes = [];
    const dias = textoDiasTienda(parsearDiasSemanaTienda(promocion.dias_semana));

    if (dias) partes.push(dias.charAt(0).toUpperCase() + dias.slice(1));

    if (Number(promocion.limite_en_periodo) > 0 && promocion.limite_periodo) {
        const veces = Number(promocion.limite_en_periodo);
        partes.push(`${veces} ${veces === 1 ? 'uso' : 'usos'} por ${ETIQUETAS_PERIODO_TIENDA[promocion.limite_periodo]}`);
    }

    if (Number(promocion.limite_por_cliente) > 0) {
        const veces = Number(promocion.limite_por_cliente);
        partes.push(veces === 1 ? 'Un solo uso por cliente' : `Hasta ${veces} usos por cliente`);
    }

    if (Number(promocion.solo_registrados) === 1) partes.push('Solo usuarios registrados');

    return partes.join(' · ');
}

function tieneLimitesPorClienteTienda(promocion) {
    return Number(promocion.limite_por_cliente) > 0
        || (Number(promocion.limite_en_periodo) > 0 && Boolean(promocion.limite_periodo));
}

async function contarUsosClienteTienda(promocionId, clienteId, desdeMs = null) {
    const { total } = await dbGetSCM(
        `SELECT COUNT(*) AS total
         FROM promocion_usos u
         INNER JOIN ordenes_empresariales o ON o.id = u.pedido_id
         WHERE u.promocion_id = ? AND u.cliente_id = ? AND o.estado <> 'cancelado'
         ${desdeMs === null ? '' : 'AND u.usado_en >= ?'}`,
        desdeMs === null ? [promocionId, clienteId] : [promocionId, clienteId, desdeMs]
    );

    return total;
}

// null = se puede usar; si no, { status, mensaje } con el motivo
async function motivoNoUsableTienda(promocion, { usuario, clienteId, ahora }) {
    const dias = parsearDiasSemanaTienda(promocion.dias_semana);

    if (dias.length && !dias.includes(ahora.getDay())) {
        return { status: 409, mensaje: `Este cupón solo es válido ${textoDiasTienda(dias)}.` };
    }

    const necesitaCuenta = Number(promocion.solo_registrados) === 1 || tieneLimitesPorClienteTienda(promocion);

    if (necesitaCuenta && (!usuario || !clienteId)) {
        return { status: 401, mensaje: 'Inicia sesión para usar este cupón.' };
    }

    if (Number(promocion.limite_por_cliente) > 0) {
        const limite = Number(promocion.limite_por_cliente);

        if (await contarUsosClienteTienda(promocion.id, clienteId) >= limite) {
            return {
                status: 409,
                mensaje: limite === 1
                    ? 'Este cupón es de un solo uso y ya lo utilizaste.'
                    : `Ya alcanzaste el límite de ${limite} usos de este cupón.`
            };
        }
    }

    if (Number(promocion.limite_en_periodo) > 0 && promocion.limite_periodo) {
        const limite = Number(promocion.limite_en_periodo);
        const desde = inicioPeriodoTienda(promocion.limite_periodo, ahora).getTime();

        if (await contarUsosClienteTienda(promocion.id, clienteId, desde) >= limite) {
            const cuando = { dia: 'hoy', semana: 'esta semana', mes: 'este mes' }[promocion.limite_periodo];

            return {
                status: 409,
                mensaje: `${limite === 1 ? 'Ya usaste este cupón' : `Ya alcanzaste el límite de ${limite} usos de este cupón`} ${cuando}. Podrás usarlo de nuevo ${textoReinicioPeriodoTienda(promocion.limite_periodo, ahora)}.`
            };
        }
    }

    return null;
}

function presentarPromocionTienda(promocion) {
    const estadoEfectivo = estadoEfectivoPromocionTienda(promocion);
    const dias = parsearDiasSemanaTienda(promocion.dias_semana);

    return {
        id: promocion.id,
        codigo: promocion.codigo,
        nombre: promocion.nombre,
        descripcion: promocion.descripcion,
        tipo_descuento: promocion.tipo_descuento,
        valor: Number(promocion.valor),
        aplica_a: promocion.aplica_a,
        categoria_id: promocion.categoria_id,
        categoria_nombre: promocion.categoria_nombre || null,
        producto_id: promocion.producto_id,
        producto_nombre: promocion.producto_nombre || null,
        solo_registrados: Number(promocion.solo_registrados) === 1,
        destacada: Number(promocion.destacada) === 1,
        fecha_inicio: promocion.fecha_inicio ? String(promocion.fecha_inicio).slice(0, 10) : null,
        fecha_fin: promocion.fecha_fin ? String(promocion.fecha_fin).slice(0, 10) : null,
        dias_semana: dias,
        dias_texto: textoDiasTienda(dias),
        aplica_hoy: !dias.length || dias.includes(ahoraTienda().getDay()),
        limite_por_cliente: Number(promocion.limite_por_cliente) > 0 ? Number(promocion.limite_por_cliente) : null,
        limite_periodo: promocion.limite_periodo || null,
        limite_en_periodo: Number(promocion.limite_en_periodo) > 0 ? Number(promocion.limite_en_periodo) : null,
        reglas_texto: textoReglasPromocionTienda(promocion),
        estado: promocion.estado,
        estado_efectivo: estadoEfectivo,
        vigente: estadoEfectivo === 'vigente'
    };
}

const SQL_PROMOCIONES_TIENDA = `
    SELECT
        pr.*,
        p.nombre AS producto_nombre,
        c.nombre AS categoria_nombre
    FROM promociones pr
    LEFT JOIN productos p ON p.id = pr.producto_id
    LEFT JOIN categorias c ON c.id = pr.categoria_id
`;

async function cargarPromocionesVigentesTienda() {
    const filas = await dbAllSCM(
        `${SQL_PROMOCIONES_TIENDA} ORDER BY pr.destacada DESC, pr.id DESC`
    );

    return filas.map(presentarPromocionTienda).filter(p => p.vigente);
}

function calcularDescuentoTienda(promocion, montoElegible) {
    const elegible = Number(montoElegible || 0);

    if (elegible <= 0) return 0;

    const descuento = promocion.tipo_descuento === 'porcentaje'
        ? elegible * (Number(promocion.valor) / 100)
        : Math.min(Number(promocion.valor), elegible);

    return redondearMonedaTienda(Math.min(descuento, elegible));
}

// Promoción dirigida (a un producto o a una categoría) más conveniente para mostrar en catálogo
function mejorPromocionProductoTienda(producto, promocionesVigentes) {
    const precio = Number(producto.precio || 0);
    let mejor = null;

    for (const promocion of promocionesVigentes) {
        if (promocion.aplica_hoy === false) continue; // hoy no está disponible: no se anuncia el precio rebajado

        const aplica =
            (promocion.aplica_a === 'producto' && Number(promocion.producto_id) === Number(producto.id)) ||
            (promocion.aplica_a === 'categoria' && Number(promocion.categoria_id) === Number(producto.categoria_id));

        if (!aplica) continue;

        const precioFinal = redondearMonedaTienda(precio - calcularDescuentoTienda(promocion, precio));

        if (!mejor || precioFinal < mejor.precio_con_descuento) {
            mejor = {
                codigo: promocion.codigo,
                nombre: promocion.nombre,
                tipo_descuento: promocion.tipo_descuento,
                valor: promocion.valor,
                solo_registrados: promocion.solo_registrados,
                precio_con_descuento: precioFinal
            };
        }
    }

    return mejor;
}

function validarFechaPromocionTienda(valor, etiqueta) {
    if (valor === undefined || valor === null || String(valor).trim() === '') return null;

    const texto = String(valor).trim().slice(0, 10);
    const fecha = new Date(`${texto}T00:00:00`);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(texto) || Number.isNaN(fecha.getTime())) {
        throw errorTienda(400, `La ${etiqueta} no es una fecha válida (AAAA-MM-DD).`);
    }

    return texto;
}

function validarEnteroPositivoTienda(valor, etiqueta, maximo = 100) {
    const numero = Number(valor);

    if (!Number.isInteger(numero) || numero < 1 || numero > maximo) {
        throw errorTienda(400, `${etiqueta} debe ser un número entero entre 1 y ${maximo}.`);
    }

    return numero;
}

async function validarDatosPromocionTienda(datos, existente = null) {
    const base = existente || {};
    const tomar = (campo, predeterminado) =>
        datos[campo] !== undefined ? datos[campo] : (base[campo] !== undefined ? base[campo] : predeterminado);
    const vacio = valor => valor === undefined || valor === null || valor === '';

    const codigo = String(tomar('codigo', '')).trim().toUpperCase();
    const nombre = String(tomar('nombre', '')).trim();
    const descripcion = String(tomar('descripcion', '') || '').trim().slice(0, 300) || null;
    const tipo = String(tomar('tipo_descuento', 'porcentaje')).trim();
    const valor = Number(tomar('valor', 0));
    const aplicaA = String(tomar('aplica_a', 'todo')).trim();
    const estado = String(tomar('estado', 'activa')).trim();

    if (!REGEX_CODIGO_PROMOCION_TIENDA.test(codigo)) {
        throw errorTienda(400, 'El código debe tener de 3 a 20 caracteres (letras, números, guion o guion bajo).');
    }
    if (nombre.length < 3 || nombre.length > 80) {
        throw errorTienda(400, 'El nombre de la promoción debe tener entre 3 y 80 caracteres.');
    }
    if (!['porcentaje', 'monto'].includes(tipo)) {
        throw errorTienda(400, 'El tipo de descuento debe ser "porcentaje" o "monto".');
    }
    if (!Number.isFinite(valor) || valor <= 0) {
        throw errorTienda(400, 'El valor del descuento debe ser mayor que cero.');
    }
    if (tipo === 'porcentaje' && valor > 100) {
        throw errorTienda(400, 'Un descuento porcentual no puede ser mayor a 100%.');
    }
    if (!['todo', 'categoria', 'producto'].includes(aplicaA)) {
        throw errorTienda(400, 'El alcance de la promoción no es válido.');
    }
    if (!['activa', 'inactiva'].includes(estado)) {
        throw errorTienda(400, 'El estado de la promoción no es válido.');
    }

    let categoriaId = null;
    let productoId = null;

    if (aplicaA === 'categoria') {
        categoriaId = Number(tomar('categoria_id', null));
        const categoria = Number.isInteger(categoriaId)
            ? await dbGetSCM('SELECT id FROM categorias WHERE id = ?', [categoriaId])
            : null;
        if (!categoria) throw errorTienda(400, 'Selecciona una categoría válida para la promoción.');
    }

    if (aplicaA === 'producto') {
        productoId = Number(tomar('producto_id', null));
        const producto = Number.isInteger(productoId)
            ? await dbGetSCM('SELECT id FROM productos WHERE id = ?', [productoId])
            : null;
        if (!producto) throw errorTienda(400, 'Selecciona un producto válido para la promoción.');
    }

    const fechaInicio = validarFechaPromocionTienda(tomar('fecha_inicio', null), 'fecha de inicio');
    const fechaFin = validarFechaPromocionTienda(tomar('fecha_fin', null), 'fecha de fin');

    if (fechaInicio && fechaFin && fechaFin < fechaInicio) {
        throw errorTienda(400, 'La fecha de fin no puede ser anterior a la de inicio.');
    }

    // ---- reglas de uso
    const dias = parsearDiasSemanaTienda(tomar('dias_semana', null));
    if (dias.some(dia => !Number.isInteger(dia) || dia < 0 || dia > 6)) {
        throw errorTienda(400, 'Los días deben ir de 0 (domingo) a 6 (sábado).');
    }
    const diasGuardados = dias.length === 0 || dias.length === 7 ? null : dias.join(',');

    const limitePorCliente = vacio(tomar('limite_por_cliente', null))
        ? null
        : validarEnteroPositivoTienda(tomar('limite_por_cliente', null), 'El límite de usos por cliente');

    const periodoEntrada = vacio(tomar('limite_periodo', null)) ? null : String(tomar('limite_periodo', null)).trim();
    const usosEnPeriodoEntrada = tomar('limite_en_periodo', null);

    if ((periodoEntrada === null) !== vacio(usosEnPeriodoEntrada)) {
        throw errorTienda(400, 'Para limitar por periodo indica el periodo y cuántos usos se permiten en él.');
    }
    if (periodoEntrada !== null && !PERIODOS_LIMITE_TIENDA.includes(periodoEntrada)) {
        throw errorTienda(400, 'El periodo debe ser "dia", "semana" o "mes".');
    }
    const limiteEnPeriodo = periodoEntrada === null
        ? null
        : validarEnteroPositivoTienda(usosEnPeriodoEntrada, 'El número de usos por periodo');

    return {
        codigo,
        nombre,
        descripcion,
        tipo_descuento: tipo,
        valor: redondearMonedaTienda(valor),
        aplica_a: aplicaA,
        categoria_id: categoriaId,
        producto_id: productoId,
        solo_registrados: Number(tomar('solo_registrados', 0)) === 1 || tomar('solo_registrados', 0) === true ? 1 : 0,
        destacada: Number(tomar('destacada', 0)) === 1 || tomar('destacada', 0) === true ? 1 : 0,
        fecha_inicio: fechaInicio,
        fecha_fin: fechaFin,
        dias_semana: diasGuardados,
        limite_por_cliente: limitePorCliente,
        limite_periodo: periodoEntrada,
        limite_en_periodo: limiteEnPeriodo,
        estado
    };
}

async function exigirRolComercialTienda(req) {
    const usuario = await obtenerUsuarioSesion(req);

    if (!usuario) throw errorTienda(401, 'Inicia sesión para continuar.');
    if (!ROLES_COMERCIALES_TIENDA.includes(usuario.rol)) {
        throw errorTienda(403, 'No tienes permisos para realizar esta acción.');
    }

    return usuario;
}

app.get('/api/promociones', async (req, res) => {
    try {
        const verTodas = String(req.query.todas || '') === '1';

        if (verTodas) await exigirRolComercialTienda(req);

        const filas = await dbAllSCM(
            `${SQL_PROMOCIONES_TIENDA} ORDER BY pr.destacada DESC, pr.id DESC`
        );

        let promociones = filas.map(presentarPromocionTienda);

        if (!verTodas) {
            promociones = promociones.filter(p => p.vigente);
        }

        // Si quien consulta es un cliente con sesión, se indica qué cupones puede usar ahora
        const sesion = verTodas ? null : await obtenerUsuarioSesion(req);

        if (sesion && sesion.rol === 'cliente') {
            const cliente = await dbGetSCM('SELECT id FROM clientes WHERE usuario_id = ?', [sesion.id]);
            const ahora = ahoraTienda();

            for (const promocion of promociones) {
                const filaOriginal = filas.find(fila => fila.id === promocion.id);
                const motivo = await motivoNoUsableTienda(filaOriginal, {
                    usuario: sesion,
                    clienteId: cliente ? cliente.id : null,
                    ahora
                });

                promocion.para_ti = { disponible: !motivo, motivo: motivo ? motivo.mensaje : null };
            }
        }

        res.json({ mensaje: 'Éxito', total: promociones.length, data: promociones });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudieron consultar las promociones.');
    }
});

app.post('/api/promociones', async (req, res) => {
    try {
        await exigirRolComercialTienda(req);
        const datos = await validarDatosPromocionTienda(req.body || {});

        const repetida = await dbGetSCM('SELECT id FROM promociones WHERE codigo = ?', [datos.codigo]);
        if (repetida) throw errorTienda(409, 'Ya existe una promoción con ese código.');

        const resultado = await dbRunSCM(
            `INSERT INTO promociones
                (codigo, nombre, descripcion, tipo_descuento, valor, aplica_a, categoria_id,
                 producto_id, solo_registrados, destacada, fecha_inicio, fecha_fin,
                 dias_semana, limite_por_cliente, limite_periodo, limite_en_periodo, estado)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                datos.codigo, datos.nombre, datos.descripcion, datos.tipo_descuento, datos.valor,
                datos.aplica_a, datos.categoria_id, datos.producto_id, datos.solo_registrados,
                datos.destacada, datos.fecha_inicio, datos.fecha_fin,
                datos.dias_semana, datos.limite_por_cliente, datos.limite_periodo, datos.limite_en_periodo,
                datos.estado
            ]
        );

        const creada = await dbGetSCM(`${SQL_PROMOCIONES_TIENDA} WHERE pr.id = ?`, [resultado.lastID]);

        res.status(201).json({ mensaje: 'Promoción creada.', data: presentarPromocionTienda(creada) });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo crear la promoción.');
    }
});

app.put('/api/promociones/:id', async (req, res) => {
    try {
        await exigirRolComercialTienda(req);

        const existente = await dbGetSCM('SELECT * FROM promociones WHERE id = ?', [Number(req.params.id)]);
        if (!existente) throw errorTienda(404, 'Promoción no encontrada.');

        const datos = await validarDatosPromocionTienda(req.body || {}, existente);

        const repetida = await dbGetSCM(
            'SELECT id FROM promociones WHERE codigo = ? AND id <> ?',
            [datos.codigo, existente.id]
        );
        if (repetida) throw errorTienda(409, 'Ya existe otra promoción con ese código.');

        await dbRunSCM(
            `UPDATE promociones
             SET codigo = ?, nombre = ?, descripcion = ?, tipo_descuento = ?, valor = ?,
                 aplica_a = ?, categoria_id = ?, producto_id = ?, solo_registrados = ?,
                 destacada = ?, fecha_inicio = ?, fecha_fin = ?,
                 dias_semana = ?, limite_por_cliente = ?, limite_periodo = ?, limite_en_periodo = ?,
                 estado = ?
             WHERE id = ?`,
            [
                datos.codigo, datos.nombre, datos.descripcion, datos.tipo_descuento, datos.valor,
                datos.aplica_a, datos.categoria_id, datos.producto_id, datos.solo_registrados,
                datos.destacada, datos.fecha_inicio, datos.fecha_fin,
                datos.dias_semana, datos.limite_por_cliente, datos.limite_periodo, datos.limite_en_periodo,
                datos.estado, existente.id
            ]
        );

        const actualizada = await dbGetSCM(`${SQL_PROMOCIONES_TIENDA} WHERE pr.id = ?`, [existente.id]);

        res.json({ mensaje: 'Promoción actualizada.', data: presentarPromocionTienda(actualizada) });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo actualizar la promoción.');
    }
});

// ------------------------------------------------------------
// IMPUESTOS
// ------------------------------------------------------------
function validarDatosImpuestoTienda(datos, existente = null) {
    const base = existente || {};
    const tomar = (campo, predeterminado) =>
        datos[campo] !== undefined ? datos[campo] : (base[campo] !== undefined ? base[campo] : predeterminado);

    const nombre = String(tomar('nombre', '')).trim();
    const porcentaje = Number(tomar('porcentaje', NaN));
    const estado = String(tomar('estado', 'activo')).trim();

    if (nombre.length < 2 || nombre.length > 40) {
        throw errorTienda(400, 'El nombre del impuesto debe tener entre 2 y 40 caracteres.');
    }
    if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) {
        throw errorTienda(400, 'El porcentaje debe estar entre 0 y 100.');
    }
    if (!['activo', 'inactivo'].includes(estado)) {
        throw errorTienda(400, 'El estado del impuesto no es válido.');
    }

    return { nombre, porcentaje: redondearMonedaTienda(porcentaje), estado };
}

async function obtenerImpuestosActivosTienda() {
    return dbAllSCM(
        `SELECT id, nombre, porcentaje FROM impuestos WHERE estado = 'activo' ORDER BY id ASC`
    );
}

app.get('/api/impuestos', async (req, res) => {
    try {
        const verTodos = String(req.query.todos || '') === '1';

        if (verTodos) await exigirRolComercialTienda(req);

        const impuestos = await dbAllSCM(
            `SELECT id, nombre, porcentaje, estado, fecha_actualizacion
             FROM impuestos
             ${verTodos ? '' : "WHERE estado = 'activo'"}
             ORDER BY id ASC`
        );

        res.json({ mensaje: 'Éxito', data: impuestos });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudieron consultar los impuestos.');
    }
});

app.post('/api/impuestos', async (req, res) => {
    try {
        const usuario = await obtenerUsuarioSesion(req);
        if (!usuario) throw errorTienda(401, 'Inicia sesión para continuar.');
        if (usuario.rol !== 'admin') throw errorTienda(403, 'Solo un administrador puede configurar impuestos.');

        const datos = validarDatosImpuestoTienda(req.body || {});

        const repetido = await dbGetSCM('SELECT id FROM impuestos WHERE nombre = ?', [datos.nombre]);
        if (repetido) throw errorTienda(409, 'Ya existe un impuesto con ese nombre.');

        const resultado = await dbRunSCM(
            'INSERT INTO impuestos (nombre, porcentaje, estado) VALUES (?, ?, ?)',
            [datos.nombre, datos.porcentaje, datos.estado]
        );

        const creado = await dbGetSCM('SELECT * FROM impuestos WHERE id = ?', [resultado.lastID]);

        res.status(201).json({ mensaje: 'Impuesto creado.', data: creado });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo crear el impuesto.');
    }
});

app.put('/api/impuestos/:id', async (req, res) => {
    try {
        const usuario = await obtenerUsuarioSesion(req);
        if (!usuario) throw errorTienda(401, 'Inicia sesión para continuar.');
        if (usuario.rol !== 'admin') throw errorTienda(403, 'Solo un administrador puede configurar impuestos.');

        const existente = await dbGetSCM('SELECT * FROM impuestos WHERE id = ?', [Number(req.params.id)]);
        if (!existente) throw errorTienda(404, 'Impuesto no encontrado.');

        const datos = validarDatosImpuestoTienda(req.body || {}, existente);

        const repetido = await dbGetSCM(
            'SELECT id FROM impuestos WHERE nombre = ? AND id <> ?',
            [datos.nombre, existente.id]
        );
        if (repetido) throw errorTienda(409, 'Ya existe otro impuesto con ese nombre.');

        await dbRunSCM(
            `UPDATE impuestos
             SET nombre = ?, porcentaje = ?, estado = ?, fecha_actualizacion = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [datos.nombre, datos.porcentaje, datos.estado, existente.id]
        );

        const actualizado = await dbGetSCM('SELECT * FROM impuestos WHERE id = ?', [existente.id]);

        res.json({ mensaje: 'Impuesto actualizado.', data: actualizado });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo actualizar el impuesto.');
    }
});

// ------------------------------------------------------------
// COTIZADOR: subtotal → descuento → impuestos → propina → total
// Ejemplo: subtotal 1000, IVA 16% → total 1160
// ------------------------------------------------------------
async function evaluarPromocionTienda(codigo, lineas, usuario, clienteId = null) {
    const promocion = await dbGetSCM('SELECT * FROM promociones WHERE codigo = ?', [codigo]);

    if (!promocion) {
        throw errorTienda(404, 'El cupón no existe.');
    }

    const estadoEfectivo = estadoEfectivoPromocionTienda(promocion);

    if (estadoEfectivo === 'inactiva') throw errorTienda(409, 'Este cupón no está activo.');
    if (estadoEfectivo === 'programada') throw errorTienda(409, 'Este cupón todavía no está vigente.');
    if (estadoEfectivo === 'expirada') throw errorTienda(409, 'Este cupón ya expiró.');

    // Días de la semana, cuenta obligatoria y límites de uso por cliente
    const motivo = await motivoNoUsableTienda(promocion, { usuario, clienteId, ahora: ahoraTienda() });
    if (motivo) throw errorTienda(motivo.status, motivo.mensaje);

    let lineasElegibles = lineas;

    if (promocion.aplica_a !== 'todo') {
        const ids = [...new Set(lineas.map(l => Number(l.producto_id)))];
        const marcas = ids.map(() => '?').join(',');
        const productos = ids.length
            ? await dbAllSCM(`SELECT id, categoria_id FROM productos WHERE id IN (${marcas})`, ids)
            : [];
        const categoriaPorProducto = new Map(productos.map(p => [p.id, p.categoria_id]));

        lineasElegibles = lineas.filter(linea =>
            promocion.aplica_a === 'producto'
                ? Number(linea.producto_id) === Number(promocion.producto_id)
                : Number(categoriaPorProducto.get(Number(linea.producto_id))) === Number(promocion.categoria_id)
        );
    }

    const montoElegible = redondearMonedaTienda(
        lineasElegibles.reduce((total, linea) => total + linea.subtotal, 0)
    );

    if (montoElegible <= 0) {
        throw errorTienda(409, 'Este cupón no aplica a los productos de tu carrito.');
    }

    return {
        promocion: {
            id: promocion.id,
            codigo: promocion.codigo,
            nombre: promocion.nombre,
            tipo_descuento: promocion.tipo_descuento,
            valor: Number(promocion.valor),
            aplica_a: promocion.aplica_a
        },
        descuento: calcularDescuentoTienda(promocion, montoElegible)
    };
}

async function calcularTotalesTienda({ items, codigo, propinaPorcentaje, usuario, clienteId = null }) {
    const lineas = (items || []).map(item => ({
        producto_id: item.producto_id,
        nombre: item.nombre,
        cantidad: item.cantidad,
        precio_unitario: redondearMonedaTienda(item.precio_unitario),
        subtotal: redondearMonedaTienda(item.cantidad * item.precio_unitario)
    }));

    const subtotal = redondearMonedaTienda(lineas.reduce((total, l) => total + l.subtotal, 0));

    const codigoNormalizado = String(codigo || '').trim().toUpperCase();
    let promocion = null;
    let descuento = 0;
    let cuponError = null;

    if (codigoNormalizado) {
        if (subtotal <= 0) {
            cuponError = 'Agrega productos a tu carrito para usar un cupón.';
        } else {
            try {
                ({ promocion, descuento } = await evaluarPromocionTienda(codigoNormalizado, lineas, usuario, clienteId));
            } catch (error) {
                if (!error.status) throw error;
                cuponError = error.message;
            }
        }
    }

    const baseImponible = redondearMonedaTienda(subtotal - descuento);

    const impuestosActivos = await obtenerImpuestosActivosTienda();
    const impuestos = impuestosActivos.map(impuesto => ({
        id: impuesto.id,
        nombre: impuesto.nombre,
        porcentaje: Number(impuesto.porcentaje),
        monto: redondearMonedaTienda(baseImponible * (Number(impuesto.porcentaje) / 100))
    }));
    const totalImpuestos = redondearMonedaTienda(impuestos.reduce((total, i) => total + i.monto, 0));

    let porcentajePropina = Number(propinaPorcentaje);
    if (!Number.isFinite(porcentajePropina) || porcentajePropina < 0 || porcentajePropina > PROPINA_MAXIMA_TIENDA) {
        porcentajePropina = 0;
    }
    const propina = redondearMonedaTienda(baseImponible * (porcentajePropina / 100));

    return {
        items: lineas,
        total_items: lineas.reduce((total, l) => total + l.cantidad, 0),
        subtotal,
        promocion,
        cupon_error: cuponError,
        descuento,
        base_imponible: baseImponible,
        impuestos,
        total_impuestos: totalImpuestos,
        propina_porcentaje: porcentajePropina,
        propina,
        total: redondearMonedaTienda(baseImponible + totalImpuestos + propina)
    };
}

// Invitado: el servidor vuelve a calcular precios (nunca confía en el precio del navegador)
async function resolverItemsInvitadoTienda(itemsSolicitados) {
    const items = [];
    const solicitados = Array.isArray(itemsSolicitados) ? itemsSolicitados.slice(0, 100) : [];

    for (const solicitado of solicitados) {
        try {
            const productoId = Number(solicitado?.producto_id);
            const cantidad = validarCantidadTienda(solicitado?.cantidad ?? 1);

            const producto = await dbGetSCM(
                `SELECT id, nombre, precio FROM productos
                 WHERE id = ? AND publicado = 1 AND estado <> 'inactivo'`,
                [productoId]
            );
            if (!producto) continue;

            const { extra } = await resolverOpcionesTienda(productoId, solicitado.opciones);

            items.push({
                producto_id: producto.id,
                nombre: producto.nombre,
                cantidad,
                precio_unitario: redondearMonedaTienda(Number(producto.precio) + extra)
            });
        } catch (error) {
            if (!error.status) throw error;
        }
    }

    return items;
}

app.post('/api/carrito/cotizar', async (req, res) => {
    try {
        const usuario = await obtenerUsuarioSesion(req);
        let items;
        let clienteId = null;

        if (usuario) {
            const { cliente } = await clienteDeSesionTienda(req);
            clienteId = cliente.id;
            const carrito = await obtenerCarritoActivoTienda(cliente.id);
            const detalle = await construirRespuestaCarritoTienda(carrito);

            items = detalle.items.map(item => ({
                producto_id: item.producto_id,
                nombre: item.nombre,
                cantidad: item.cantidad,
                precio_unitario: item.precio_unitario
            }));
        } else {
            items = await resolverItemsInvitadoTienda(req.body?.items);
        }

        const cotizacion = await calcularTotalesTienda({
            items,
            codigo: req.body?.codigo,
            propinaPorcentaje: req.body?.propina,
            usuario,
            clienteId
        });

        res.json({ mensaje: 'Éxito', ...cotizacion });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo calcular el total.');
    }
});

// ------------------------------------------------------------
// COMERCIALIZACIÓN: productos destacados y novedades
// ------------------------------------------------------------
app.get('/api/comercializacion/productos', async (req, res) => {
    try {
        await exigirRolComercialTienda(req);

        const productos = await dbAllSCM(
            `SELECT p.id, p.nombre, p.categoria, c.nombre AS categoria_nombre, p.precio,
                    p.estado, p.publicado, p.destacado, p.es_novedad
             FROM productos p
             LEFT JOIN categorias c ON c.id = p.categoria_id
             ORDER BY COALESCE(c.orden, 99) ASC, p.orden_catalogo ASC, p.id ASC`
        );

        res.json({
            mensaje: 'Éxito',
            data: productos.map(p => ({
                ...p,
                publicado: Number(p.publicado) === 1,
                destacado: Number(p.destacado) === 1,
                es_novedad: Number(p.es_novedad) === 1
            }))
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudieron consultar los productos.');
    }
});

app.put('/api/productos/:id/comercial', async (req, res) => {
    try {
        await exigirRolComercialTienda(req);

        const producto = await dbGetSCM('SELECT id, destacado, es_novedad FROM productos WHERE id = ?', [Number(req.params.id)]);
        if (!producto) throw errorTienda(404, 'Producto no encontrado.');

        const booleano = (valor, actual) =>
            valor === undefined ? Number(actual) : (valor === true || Number(valor) === 1 ? 1 : 0);

        const destacado = booleano(req.body?.destacado, producto.destacado);
        const esNovedad = booleano(req.body?.es_novedad, producto.es_novedad);

        await dbRunSCM(
            'UPDATE productos SET destacado = ?, es_novedad = ? WHERE id = ?',
            [destacado, esNovedad, producto.id]
        );

        res.json({
            mensaje: 'Comercialización actualizada.',
            data: { id: producto.id, destacado: destacado === 1, es_novedad: esNovedad === 1 }
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo actualizar el producto.');
    }
});

// ============================================================
// ETAPA 4 · DÍA 4 · CHECKOUT, PAGOS, PEDIDOS Y MONEDERO
//
// GET  /api/tienda/checkout            datos para pantalla de pago (perfil + saldo)
// POST /api/pagos/procesar             compra completa (stock → orden → pago → inventario)
// GET  /api/pagos/:id                  detalle de un pago
// GET  /api/pagos                      pagos (admin/vendedor, ?estado=pendiente)
// PUT  /api/pagos/:id/confirmar        confirma una transferencia (admin/vendedor)
// PUT  /api/pagos/:id/rechazar         rechaza una transferencia (admin/vendedor)
// GET  /api/tienda/pedidos             "Mis pedidos"
// GET  /api/tienda/pedidos/:id         detalle de mi pedido
// GET  /api/monedero                   saldo y movimientos del cliente
// POST /api/monedero/recargar          recarga con tarjeta
// GET  /api/monedero/admin/resumen     (admin) saldos y reportes de uso
// GET  /api/monedero/admin/:cliente_id/movimientos
// POST /api/monedero/admin/:cliente_id/ajuste
//
// La compra reutiliza el procesamiento del ERP (aplicarProcesamientoOrdenERP):
// descuenta insumos por receta, registra movimientos, deja la interacción
// en el CRM y envía la orden a preparación. Todo en UNA transacción.
// ============================================================

const METODOS_PAGO_TIENDA = ['tarjeta', 'monedero', 'transferencia'];
const RECARGA_MINIMA_TIENDA = 10;
const RECARGA_MAXIMA_TIENDA = 5000;

// Cola para que dos compras/recargas nunca abran transacciones al mismo tiempo
let colaExclusivaTienda = Promise.resolve();

function ejecutarExclusivoTienda(tarea) {
    const resultado = colaExclusivaTienda.then(() => tarea());
    colaExclusivaTienda = resultado.catch(() => {});
    return resultado;
}

function dineroMensajeTienda(valor) {
    return `$${Number(valor || 0).toFixed(2)}`;
}

function folioPedidoTienda(id) {
    return `OR-${String(id).padStart(5, '0')}`;
}

async function exigirRolesTienda(req, roles) {
    const usuario = await obtenerUsuarioSesion(req);

    if (!usuario) throw errorTienda(401, 'Inicia sesión para continuar.');
    if (!roles.includes(usuario.rol)) {
        throw errorTienda(403, 'No tienes permisos para realizar esta acción.');
    }

    return usuario;
}

// ------------------------------------------------------------
// TARJETA (pasarela simulada): solo se conserva marca + últimos 4
// ------------------------------------------------------------
function cumpleLuhnTienda(numero) {
    let suma = 0;
    let duplicar = false;

    for (let i = numero.length - 1; i >= 0; i--) {
        let digito = Number(numero[i]);
        if (duplicar) {
            digito *= 2;
            if (digito > 9) digito -= 9;
        }
        suma += digito;
        duplicar = !duplicar;
    }

    return suma % 10 === 0;
}

function marcaTarjetaTienda(numero) {
    if (/^4/.test(numero)) return 'VISA';
    if (/^(5[1-5]|2[2-7])/.test(numero)) return 'Mastercard';
    if (/^3[47]/.test(numero)) return 'AMEX';
    return 'Tarjeta';
}

function autorizarTarjetaTienda(tarjeta) {
    const numero = String(tarjeta?.numero || '').replace(/[\s-]/g, '');

    if (!/^\d{13,19}$/.test(numero) || !cumpleLuhnTienda(numero)) {
        throw errorTienda(400, 'El número de tarjeta no es válido.');
    }

    if (String(tarjeta?.titular || '').trim().length < 3) {
        throw errorTienda(400, 'Escribe el nombre del titular de la tarjeta.');
    }

    const vencimiento = /^(\d{2})\s*\/\s*(\d{2})$/.exec(String(tarjeta?.vence || '').trim());
    const mes = vencimiento ? Number(vencimiento[1]) : 0;
    const anio = vencimiento ? 2000 + Number(vencimiento[2]) : 0;
    const ahora = new Date();
    const claveActual = ahora.getFullYear() * 100 + (ahora.getMonth() + 1);

    if (!vencimiento || mes < 1 || mes > 12 || anio * 100 + mes < claveActual) {
        throw errorTienda(400, 'La fecha de vencimiento no es válida o la tarjeta ya venció (MM/AA).');
    }

    if (!/^\d{3,4}$/.test(String(tarjeta?.cvv || '').trim())) {
        throw errorTienda(400, 'El código de seguridad (CVV) no es válido.');
    }

    // Número de prueba: las tarjetas que terminan en 0002 simulan un rechazo del banco
    if (numero.endsWith('0002')) {
        throw errorTienda(402, 'Tu banco rechazó la tarjeta. Intenta con otro método de pago.');
    }

    return {
        marca: marcaTarjetaTienda(numero),
        ultimos4: numero.slice(-4),
        autorizacion: `AUT-${crypto.randomInt(100000, 999999)}`
    };
}

// ------------------------------------------------------------
// MONEDERO
// ------------------------------------------------------------
async function obtenerMonederoTienda(clienteId) {
    await dbRunSCM('INSERT OR IGNORE INTO monedero (cliente_id, saldo) VALUES (?, 0)', [clienteId]);
    return dbGetSCM('SELECT id, cliente_id, saldo FROM monedero WHERE cliente_id = ?', [clienteId]);
}

// Debe ejecutarse dentro de una transacción. monto > 0 abona, monto < 0 descuenta.
async function aplicarMovimientoMonederoTienda(monedero, { tipo, monto, concepto, pedidoId = null, usuarioId = null }) {
    const resultado = await dbRunSCM(
        `UPDATE monedero
         SET saldo = ROUND(saldo + ?, 2), fecha_actualizacion = CURRENT_TIMESTAMP
         WHERE id = ? AND ROUND(saldo + ?, 2) >= 0`,
        [monto, monedero.id, monto]
    );

    if (resultado.changes !== 1) {
        throw errorTienda(402, 'Saldo insuficiente en el monedero.');
    }

    const { saldo } = await dbGetSCM('SELECT saldo FROM monedero WHERE id = ?', [monedero.id]);

    await dbRunSCM(
        `INSERT INTO monedero_movimientos
            (monedero_id, tipo, monto, saldo_resultante, concepto, pedido_id, usuario_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [monedero.id, tipo, monto, saldo, concepto, pedidoId, usuarioId]
    );

    return saldo;
}

async function listarMovimientosMonederoTienda(monederoId, limite = 50) {
    const movimientos = await dbAllSCM(
        `SELECT m.id, m.tipo, m.monto, m.saldo_resultante, m.concepto, m.pedido_id, m.fecha
         FROM monedero_movimientos m
         WHERE m.monedero_id = ?
         ORDER BY m.id DESC
         LIMIT ?`,
        [monederoId, limite]
    );

    return movimientos.map(m => ({
        ...m,
        folio: m.pedido_id ? folioPedidoTienda(m.pedido_id) : null
    }));
}

function validarMontoTienda(valor, etiqueta, { minimo, maximo }) {
    const monto = Number(valor);

    // Debe ser un número con máximo 2 decimales
    if (!Number.isFinite(monto) || Math.abs(monto * 100 - Math.round(monto * 100)) > 1e-6) {
        throw errorTienda(400, `El ${etiqueta} no es válido.`);
    }

    if (monto < minimo || monto > maximo) {
        throw errorTienda(400, `El ${etiqueta} debe estar entre ${dineroMensajeTienda(minimo)} y ${dineroMensajeTienda(maximo)}.`);
    }

    return redondearMonedaTienda(monto);
}

app.get('/api/monedero', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);
        const monedero = await obtenerMonederoTienda(cliente.id);

        res.json({
            mensaje: 'Éxito',
            saldo: redondearMonedaTienda(monedero.saldo),
            movimientos: await listarMovimientosMonederoTienda(monedero.id)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar el monedero.');
    }
});

app.post('/api/monedero/recargar', async (req, res) => {
    try {
        const { usuario, cliente } = await clienteDeSesionTienda(req);
        const monto = validarMontoTienda(req.body?.monto, 'monto de recarga', {
            minimo: RECARGA_MINIMA_TIENDA,
            maximo: RECARGA_MAXIMA_TIENDA
        });
        const autorizacion = autorizarTarjetaTienda(req.body?.tarjeta);

        const saldo = await ejecutarExclusivoTienda(async () => {
            const monedero = await obtenerMonederoTienda(cliente.id);
            let transaccion = false;

            try {
                await dbRunSCM('BEGIN IMMEDIATE TRANSACTION');
                transaccion = true;

                const nuevoSaldo = await aplicarMovimientoMonederoTienda(monedero, {
                    tipo: 'recarga',
                    monto,
                    concepto: `Recarga con ${autorizacion.marca} ****${autorizacion.ultimos4}`,
                    usuarioId: usuario.id
                });

                await dbRunSCM('COMMIT');
                transaccion = false;
                return nuevoSaldo;
            } catch (error) {
                if (transaccion) {
                    try { await dbRunSCM('ROLLBACK'); } catch (errorRollback) { /* sin acción */ }
                }
                throw error;
            }
        });

        registrarActividad(usuario.id, 'RECARGA', 'MONEDERO', `Recargó ${dineroMensajeTienda(monto)} a su monedero`, 'cliente', cliente.id);

        res.status(201).json({
            mensaje: `Recarga exitosa. Tu nuevo saldo es ${dineroMensajeTienda(saldo)}.`,
            saldo,
            autorizacion: autorizacion.autorizacion
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo recargar el monedero.');
    }
});

// ------------------------------------------------------------
// MONEDERO · ADMINISTRACIÓN
// ------------------------------------------------------------
app.get('/api/monedero/admin/resumen', async (req, res) => {
    try {
        await exigirRolesTienda(req, ['admin']);

        const monederos = await dbAllSCM(
            `SELECT
                c.id AS cliente_id,
                c.nombre,
                c.correo,
                m.saldo,
                COALESCE(SUM(CASE WHEN mm.tipo = 'recarga' THEN mm.monto END), 0) AS recargas,
                COALESCE(-SUM(CASE WHEN mm.tipo = 'compra' THEN mm.monto END), 0) AS consumos,
                MAX(mm.fecha) AS ultimo_movimiento
             FROM monedero m
             INNER JOIN clientes c ON c.id = m.cliente_id
             LEFT JOIN monedero_movimientos mm ON mm.monedero_id = m.id
             GROUP BY m.id
             ORDER BY m.saldo DESC, c.nombre ASC`
        );

        const totales = monederos.reduce((acumulado, m) => ({
            monederos: acumulado.monederos + 1,
            saldo_total: acumulado.saldo_total + Number(m.saldo),
            recargas_total: acumulado.recargas_total + Number(m.recargas),
            consumos_total: acumulado.consumos_total + Number(m.consumos)
        }), { monederos: 0, saldo_total: 0, recargas_total: 0, consumos_total: 0 });

        res.json({
            mensaje: 'Éxito',
            totales: {
                monederos: totales.monederos,
                saldo_total: redondearMonedaTienda(totales.saldo_total),
                recargas_total: redondearMonedaTienda(totales.recargas_total),
                consumos_total: redondearMonedaTienda(totales.consumos_total)
            },
            data: monederos.map(m => ({
                ...m,
                saldo: redondearMonedaTienda(m.saldo),
                recargas: redondearMonedaTienda(m.recargas),
                consumos: redondearMonedaTienda(m.consumos)
            }))
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar el resumen de monederos.');
    }
});

app.get('/api/monedero/admin/:cliente_id/movimientos', async (req, res) => {
    try {
        await exigirRolesTienda(req, ['admin']);

        const monedero = await dbGetSCM(
            'SELECT id FROM monedero WHERE cliente_id = ?',
            [Number(req.params.cliente_id)]
        );
        if (!monedero) throw errorTienda(404, 'El cliente no tiene monedero.');

        res.json({ mensaje: 'Éxito', data: await listarMovimientosMonederoTienda(monedero.id, 100) });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudieron consultar los movimientos.');
    }
});

app.post('/api/monedero/admin/:cliente_id/ajuste', async (req, res) => {
    try {
        const admin = await exigirRolesTienda(req, ['admin']);
        const clienteId = Number(req.params.cliente_id);

        const monto = Number(req.body?.monto);
        const concepto = String(req.body?.concepto || '').trim().slice(0, 120);

        if (!Number.isFinite(monto) || monto === 0 || Math.abs(monto) > RECARGA_MAXIMA_TIENDA) {
            throw errorTienda(400, `El ajuste debe ser distinto de cero y no mayor a ${dineroMensajeTienda(RECARGA_MAXIMA_TIENDA)}.`);
        }
        if (concepto.length < 3) {
            throw errorTienda(400, 'Escribe el motivo del ajuste.');
        }

        const cliente = await dbGetSCM('SELECT id, nombre FROM clientes WHERE id = ?', [clienteId]);
        if (!cliente) throw errorTienda(404, 'Cliente no encontrado.');

        const saldo = await ejecutarExclusivoTienda(async () => {
            const monedero = await obtenerMonederoTienda(clienteId);
            let transaccion = false;

            try {
                await dbRunSCM('BEGIN IMMEDIATE TRANSACTION');
                transaccion = true;

                let nuevoSaldo;
                try {
                    nuevoSaldo = await aplicarMovimientoMonederoTienda(monedero, {
                        tipo: 'ajuste',
                        monto: redondearMonedaTienda(monto),
                        concepto: `Ajuste: ${concepto}`,
                        usuarioId: admin.id
                    });
                } catch (error) {
                    if (error.status === 402) {
                        throw errorTienda(409, 'El ajuste dejaría el saldo en negativo.');
                    }
                    throw error;
                }

                await dbRunSCM('COMMIT');
                transaccion = false;
                return nuevoSaldo;
            } catch (error) {
                if (transaccion) {
                    try { await dbRunSCM('ROLLBACK'); } catch (errorRollback) { /* sin acción */ }
                }
                throw error;
            }
        });

        registrarActividad(admin.id, 'AJUSTE', 'MONEDERO', `Ajustó ${dineroMensajeTienda(monto)} al monedero de ${cliente.nombre}`, 'cliente', cliente.id);

        res.json({ mensaje: 'Ajuste aplicado.', saldo });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo aplicar el ajuste.');
    }
});

// ------------------------------------------------------------
// CHECKOUT
// ------------------------------------------------------------
app.get('/api/tienda/checkout', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);

        const datos = await dbGetSCM(
            `SELECT c.id, c.nombre, c.correo, c.telefono, c.direccion AS direccion_cliente,
                    u.direccion AS direccion_usuario
             FROM clientes c
             LEFT JOIN usuarios u ON u.id = c.usuario_id
             WHERE c.id = ?`,
            [cliente.id]
        );
        const monedero = await obtenerMonederoTienda(cliente.id);

        res.json({
            mensaje: 'Éxito',
            cliente: {
                id: datos.id,
                nombre: datos.nombre,
                correo: datos.correo,
                telefono: datos.telefono || '',
                direccion: datos.direccion_cliente || datos.direccion_usuario || ''
            },
            monedero: { saldo: redondearMonedaTienda(monedero.saldo) },
            metodos_pago: METODOS_PAGO_TIENDA
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo preparar el checkout.');
    }
});

// ------------------------------------------------------------
// VALIDACIÓN DE INSUMOS DEL PEDIDO (antes de cobrar)
// Suma lo que requieren TODAS las líneas del pedido por insumo.
// Así dos productos que comparten un insumo (p. ej. leche) no
// pasan la validación por separado y fallan después del cobro.
// ------------------------------------------------------------
async function validarInsumosPedidoTienda(lineas) {
    const cantidadesPorProducto = new Map();

    for (const linea of lineas) {
        const productoId = Number(linea.producto_id);
        const actual = cantidadesPorProducto.get(productoId) || { nombre: linea.nombre, cantidad: 0 };
        actual.cantidad += Number(linea.cantidad || 0);
        cantidadesPorProducto.set(productoId, actual);
    }

    const requeridos = new Map();
    const problemas = [];

    for (const [productoId, { nombre, cantidad }] of cantidadesPorProducto) {
        const receta = await dbAllSCM(
            `SELECT pi.insumo_id, pi.porciones_requeridas, i.nombre AS insumo_nombre, i.estado AS insumo_estado,
                    COALESCE(inv.stock_actual, 0) AS stock_actual
             FROM producto_insumo pi
             INNER JOIN insumos i ON i.id = pi.insumo_id
             LEFT JOIN inventario inv ON inv.insumo_id = pi.insumo_id
             WHERE pi.producto_id = ?`,
            [productoId]
        );

        if (!receta.length) {
            problemas.push(`${nombre} no está disponible por ahora.`);
            continue;
        }

        for (const ingrediente of receta) {
            if (ingrediente.insumo_estado !== 'activo') {
                problemas.push(`${nombre} no está disponible por ahora.`);
                continue;
            }

            const registro = requeridos.get(ingrediente.insumo_id) || {
                nombre: ingrediente.insumo_nombre,
                stock: Number(ingrediente.stock_actual || 0),
                necesario: 0,
                productos: new Set()
            };

            registro.necesario += Number(ingrediente.porciones_requeridas || 0) * cantidad;
            registro.productos.add(nombre);
            requeridos.set(ingrediente.insumo_id, registro);
        }
    }

    for (const registro of requeridos.values()) {
        if (registro.necesario > registro.stock) {
            problemas.push(
                `No alcanzan los insumos para ${[...registro.productos].join(', ')} ` +
                `(${registro.nombre}: se necesitan ${registro.necesario} porciones y hay ${registro.stock}). Reduce la cantidad.`
            );
        }
    }

    return [...new Set(problemas)];
}

async function procesarCompraTienda({ usuario, cliente, datos }) {
    const metodo = String(datos.metodo_pago || '').trim();

    if (!METODOS_PAGO_TIENDA.includes(metodo)) {
        throw errorTienda(400, 'Selecciona un método de pago válido.');
    }

    const tipoEntrega = datos.entrega?.tipo === 'domicilio' ? 'domicilio' : 'sucursal';
    let direccionEntrega = null;

    if (tipoEntrega === 'domicilio') {
        direccionEntrega = String(datos.entrega?.direccion || '').trim().slice(0, 250);
        if (direccionEntrega.length < 10) {
            throw errorTienda(400, 'Escribe una dirección de entrega completa.');
        }
    }

    const estadoCliente = await dbGetSCM('SELECT estado FROM clientes WHERE id = ?', [cliente.id]);
    if (!estadoCliente || estadoCliente.estado !== 'activo') {
        throw errorTienda(403, 'Tu cuenta está inactiva. Contacta a Casa Barro para reactivarla.');
    }

    // ---- 1. Carrito del cliente
    const carrito = await obtenerCarritoActivoTienda(cliente.id);
    const detalleCarrito = await construirRespuestaCarritoTienda(carrito);

    if (!detalleCarrito.items.length) {
        throw errorTienda(400, 'Tu carrito está vacío.');
    }

    // ---- 2. Validar stock y precios ANTES de cobrar
    const problemas = [];
    const acumulado = new Map();
    let preciosCambiaron = false;

    for (const item of detalleCarrito.items) {
        const producto = await dbGetSCM(
            'SELECT id, nombre, precio, estado, stock_actual, publicado FROM productos WHERE id = ?',
            [item.producto_id]
        );

        if (!producto || Number(producto.publicado) !== 1 || producto.estado === 'inactivo') {
            problemas.push(`${item.nombre} ya no está disponible.`);
            continue;
        }

        const stock = Number(producto.stock_actual || 0);

        if (producto.estado !== 'disponible' || stock <= 0) {
            problemas.push(`${producto.nombre} está agotado.`);
            continue;
        }

        const total = (acumulado.get(producto.id) || 0) + item.cantidad;
        acumulado.set(producto.id, total);

        if (total > stock) {
            problemas.push(`Solo hay ${stock} pieza(s) de ${producto.nombre}.`);
        }

        const extras = item.opciones.reduce((suma, o) => suma + Number(o.precio_extra || 0), 0);
        const precioActual = redondearMonedaTienda(Number(producto.precio) + extras);

        if (precioActual !== item.precio_unitario) {
            preciosCambiaron = true;
            await dbRunSCM('UPDATE carrito_detalle SET precio_unitario = ? WHERE id = ?', [precioActual, item.id]);
        }
    }

    if (problemas.length) {
        throw errorTienda(409, `Revisa tu pedido: ${[...new Set(problemas)].join(' ')}`);
    }

    // ---- 2b. Validar insumos acumulados de todo el carrito (recetas + inventario real)
    const problemasInsumos = await validarInsumosPedidoTienda(detalleCarrito.items);

    if (problemasInsumos.length) {
        throw errorTienda(409, `Revisa tu pedido: ${problemasInsumos.join(' ')}`);
    }

    if (preciosCambiaron) {
        throw errorTienda(409, 'Actualizamos algunos precios de tu carrito. Revisa el nuevo total antes de pagar.');
    }

    // ---- 3. Cotización oficial (descuento, impuestos, propina)
    const cotizacion = await calcularTotalesTienda({
        items: detalleCarrito.items.map(item => ({
            producto_id: item.producto_id,
            nombre: item.nombre,
            cantidad: item.cantidad,
            precio_unitario: item.precio_unitario
        })),
        codigo: datos.codigo,
        propinaPorcentaje: datos.propina,
        usuario,
        clienteId: cliente.id
    });

    if (String(datos.codigo || '').trim() && cotizacion.cupon_error) {
        throw errorTienda(409, `Cupón no válido: ${cotizacion.cupon_error}`);
    }

    if (cotizacion.total <= 0) {
        throw errorTienda(400, 'El total de la compra no es válido.');
    }

    // ---- 4. Validar el método de pago
    let referencia = null;
    let estadoPago = 'aprobado';
    let monedero = null;

    if (metodo === 'tarjeta') {
        const autorizacion = autorizarTarjetaTienda(datos.tarjeta);
        referencia = `${autorizacion.marca} ****${autorizacion.ultimos4} · ${autorizacion.autorizacion}`;
    } else if (metodo === 'monedero') {
        monedero = await obtenerMonederoTienda(cliente.id);
        if (redondearMonedaTienda(monedero.saldo) < cotizacion.total) {
            throw errorTienda(
                402,
                `Saldo insuficiente: tu monedero tiene ${dineroMensajeTienda(monedero.saldo)} y la compra es de ${dineroMensajeTienda(cotizacion.total)}.`
            );
        }
    } else {
        estadoPago = 'pendiente'; // transferencia: el personal confirma que llegó el dinero
    }

    // ---- 5. Transacción única: orden + pago + monedero + inventario + carrito
    let transaccion = false;
    let ordenId = null;
    let pagoId = null;
    let requerimientos = null;
    let saldoFinal = null;
    const sumaImpuestos = cotizacion.impuestos.reduce((suma, i) => suma + i.porcentaje, 0);

    try {
        await dbRunSCM('BEGIN IMMEDIATE TRANSACTION');
        transaccion = true;

        const orden = await dbRunSCM(
            `INSERT INTO ordenes_empresariales
                (cliente_id, estado, total, usuario_id, inventario_aplicado, canal,
                 subtotal, descuento, impuesto, porcentaje_impuesto, propina,
                 promocion_id, tipo_entrega, direccion_entrega)
             VALUES (?, 'pendiente', ?, ?, 0, 'tienda', ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                cliente.id, cotizacion.total, usuario.id, cotizacion.subtotal, cotizacion.descuento,
                cotizacion.total_impuestos, sumaImpuestos, cotizacion.propina,
                cotizacion.promocion ? cotizacion.promocion.id : null, tipoEntrega, direccionEntrega
            ]
        );
        ordenId = orden.lastID;
        const folio = folioPedidoTienda(ordenId);

        // El cupón queda registrado como usado por este cliente (cuenta para sus límites)
        if (cotizacion.promocion) {
            await dbRunSCM(
                'INSERT INTO promocion_usos (promocion_id, cliente_id, pedido_id, usado_en) VALUES (?, ?, ?, ?)',
                [cotizacion.promocion.id, cliente.id, ordenId, Date.now()]
            );
        }

        for (const item of detalleCarrito.items) {
            await dbRunSCM(
                `INSERT INTO orden_detalle
                    (orden_id, producto_id, cantidad, precio_unitario, subtotal, opciones_json, nota)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    ordenId, item.producto_id, item.cantidad, item.precio_unitario, item.subtotal,
                    item.opciones.length ? JSON.stringify(item.opciones) : null, item.nota
                ]
            );
        }

        await dbRunSCM(
            `INSERT INTO procesos_erp (orden_id, tipo, descripcion, estado, usuario_id)
             VALUES (?, 'CREACION', ?, 'pendiente', ?)`,
            [ordenId, `Pedido ${folio} creado desde la tienda en línea por ${cliente.nombre}.`, usuario.id]
        );

        if (metodo === 'transferencia') {
            referencia = `SPEI-${folio}`;
        }

        const pago = await dbRunSCM(
            `INSERT INTO pagos (pedido_id, monto, metodo_pago, estado, referencia)
             VALUES (?, ?, ?, ?, ?)`,
            [ordenId, cotizacion.total, metodo, estadoPago, referencia]
        );
        pagoId = pago.lastID;

        if (metodo === 'monedero') {
            saldoFinal = await aplicarMovimientoMonederoTienda(monedero, {
                tipo: 'compra',
                monto: -cotizacion.total,
                concepto: `Compra ${folio}`,
                pedidoId: ordenId,
                usuarioId: usuario.id
            });
        }

        await dbRunSCM(
            `INSERT INTO procesos_erp (orden_id, tipo, descripcion, estado, usuario_id)
             VALUES (?, 'PAGO', ?, ?, ?)`,
            [
                ordenId,
                estadoPago === 'aprobado'
                    ? `Pago de ${dineroMensajeTienda(cotizacion.total)} aprobado (${metodo}).`
                    : `Pago de ${dineroMensajeTienda(cotizacion.total)} pendiente de confirmación (${metodo}).`,
                estadoPago === 'aprobado' ? 'correcto' : 'pendiente',
                usuario.id
            ]
        );

        if (estadoPago === 'aprobado') {
            ({ requerimientos } = await aplicarProcesamientoOrdenERP(ordenId, usuario.id));
        }

        await dbRunSCM(`UPDATE carrito SET estado = 'convertido', fecha_actualizacion = CURRENT_TIMESTAMP WHERE id = ?`, [carrito.id]);

        await dbRunSCM('COMMIT');
        transaccion = false;
    } catch (error) {
        if (transaccion) {
            try { await dbRunSCM('ROLLBACK'); } catch (errorRollback) { console.error('Error ejecutando ROLLBACK:', errorRollback); }
        }

        // Fallas del ERP (existencias, receta, insumo inactivo): se hizo ROLLBACK, no se cobró nada
        if (error.status === 409) {
            console.warn(`Checkout cancelado para ${usuario.correo}: ${error.message}`);
            throw errorTienda(409, `${error.message} No se realizó ningún cargo; revisa tu carrito.`);
        }

        throw error;
    }

    // ---- 6. Después del COMMIT: disponibilidad SCM y reposición PUSH
    if (requerimientos) {
        try {
            await completarProcesamientoOrdenERP(requerimientos, usuario.id);
        } catch (error) {
            console.warn('La compra se registró, pero falló el recálculo posterior:', error.message);
        }
    }

    registrarActividad(
        usuario.id, 'VENTA', 'TIENDA',
        `Pedido ${folioPedidoTienda(ordenId)} por ${dineroMensajeTienda(cotizacion.total)} (${metodo})`,
        'orden', ordenId
    );

    const estadoPedido = estadoPago === 'aprobado' ? 'preparacion' : 'pendiente';

    return {
        mensaje: estadoPago === 'aprobado'
            ? '¡Compra realizada con éxito!'
            : 'Pedido registrado. Se confirmará cuando recibamos tu transferencia.',
        pedido: {
            id: ordenId,
            folio: folioPedidoTienda(ordenId),
            estado: estadoPedido,
            tipo_entrega: tipoEntrega,
            direccion_entrega: direccionEntrega,
            subtotal: cotizacion.subtotal,
            descuento: cotizacion.descuento,
            impuestos: cotizacion.impuestos,
            total_impuestos: cotizacion.total_impuestos,
            propina: cotizacion.propina,
            total: cotizacion.total
        },
        pago: {
            id: pagoId,
            metodo_pago: metodo,
            estado: estadoPago,
            referencia,
            monto: cotizacion.total
        },
        monedero: saldoFinal !== null ? { saldo: saldoFinal } : null,
        correo_confirmacion: cliente.correo
    };
}

app.post('/api/pagos/procesar', async (req, res) => {
    try {
        const { usuario, cliente } = await clienteDeSesionTienda(req);
        const resultado = await ejecutarExclusivoTienda(
            () => procesarCompraTienda({ usuario, cliente, datos: req.body || {} })
        );

        const pedido = resultado.pedido;
        const pagado = resultado.pago.estado === 'aprobado';

        enviarCorreoEnSegundoPlano({
            para: cliente.correo,
            tipo: 'pedido_confirmacion',
            asunto: `Pedido ${pedido.folio} ${pagado ? 'confirmado' : 'registrado'} · Casa Barro`,
            titulo: pagado ? '¡Gracias por tu compra!' : 'Recibimos tu pedido',
            parrafos: [
                `Hola, ${String(cliente.nombre).split(' ')[0]}. Tu pedido ${pedido.folio} por ${dineroMensajeTienda(pedido.total)} ${pagado ? 'fue pagado y ya está en preparación' : 'quedó registrado y se confirmará cuando recibamos tu transferencia'}.`,
                `Método de pago: ${resultado.pago.metodo_pago}. Entrega: ${pedido.tipo_entrega === 'domicilio' ? `a domicilio (${pedido.direccion_entrega})` : 'recoger en sucursal'}.`,
                `Subtotal: ${dineroMensajeTienda(pedido.subtotal)} · Descuento: ${dineroMensajeTienda(pedido.descuento)} · Impuestos: ${dineroMensajeTienda(pedido.total_impuestos)} · Propina: ${dineroMensajeTienda(pedido.propina)}`
            ],
            boton: { texto: 'Ver mis pedidos', url: `${URL_PUBLICA_APP}/perfil.html` }
        });

        res.status(201).json(resultado);
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo procesar la compra.');
    }
});

// ------------------------------------------------------------
// PAGOS: consulta y conciliación de transferencias
// ------------------------------------------------------------
const ROLES_PAGOS_TIENDA = ['admin', 'vendedor'];

function presentarPagoTienda(fila) {
    return {
        id: fila.id,
        pedido_id: fila.pedido_id,
        folio: folioPedidoTienda(fila.pedido_id),
        monto: redondearMonedaTienda(fila.monto),
        metodo_pago: fila.metodo_pago,
        estado: fila.estado,
        referencia: fila.referencia,
        fecha: fila.fecha,
        cliente: fila.cliente_nombre ? { id: fila.cliente_id, nombre: fila.cliente_nombre, correo: fila.cliente_correo } : undefined
    };
}

app.get('/api/pagos', async (req, res) => {
    try {
        await exigirRolesTienda(req, ROLES_PAGOS_TIENDA);

        const estado = String(req.query.estado || '').trim();
        const filtros = [];
        const parametros = [];

        if (estado) {
            filtros.push('pg.estado = ?');
            parametros.push(estado);
        }

        const filas = await dbAllSCM(
            `SELECT pg.*, o.cliente_id, c.nombre AS cliente_nombre, c.correo AS cliente_correo
             FROM pagos pg
             INNER JOIN ordenes_empresariales o ON o.id = pg.pedido_id
             INNER JOIN clientes c ON c.id = o.cliente_id
             ${filtros.length ? 'WHERE ' + filtros.join(' AND ') : ''}
             ORDER BY pg.id DESC
             LIMIT 200`,
            parametros
        );

        res.json({ mensaje: 'Éxito', data: filas.map(presentarPagoTienda) });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudieron consultar los pagos.');
    }
});

app.get('/api/pagos/:id', async (req, res) => {
    try {
        const usuario = await obtenerUsuarioSesion(req);
        if (!usuario) throw errorTienda(401, 'Inicia sesión para continuar.');

        const fila = await dbGetSCM(
            `SELECT pg.*, o.cliente_id, o.subtotal, o.descuento, o.impuesto, o.propina,
                    c.nombre AS cliente_nombre, c.correo AS cliente_correo, c.usuario_id AS cliente_usuario_id
             FROM pagos pg
             INNER JOIN ordenes_empresariales o ON o.id = pg.pedido_id
             INNER JOIN clientes c ON c.id = o.cliente_id
             WHERE pg.id = ?`,
            [Number(req.params.id)]
        );

        const esDuenio = fila && Number(fila.cliente_usuario_id) === Number(usuario.id);
        const esPersonal = ['admin', 'vendedor', 'logistica'].includes(usuario.rol);

        if (!fila || (!esDuenio && !esPersonal)) {
            throw errorTienda(404, 'Pago no encontrado.');
        }

        res.json({
            mensaje: 'Éxito',
            data: {
                ...presentarPagoTienda(fila),
                desglose: {
                    subtotal: redondearMonedaTienda(fila.subtotal),
                    descuento: redondearMonedaTienda(fila.descuento),
                    impuesto: redondearMonedaTienda(fila.impuesto),
                    propina: redondearMonedaTienda(fila.propina)
                }
            }
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar el pago.');
    }
});

// Aviso por correo al cliente cuando el personal confirma o rechaza su transferencia
async function notificarPagoClienteTienda(pago, aprobado, motivo = null) {
    try {
        const cliente = await dbGetSCM('SELECT nombre, correo FROM clientes WHERE id = ?', [pago.cliente_id]);
        if (!cliente) return;

        const folio = folioPedidoTienda(pago.pedido_id);

        enviarCorreoEnSegundoPlano({
            para: cliente.correo,
            tipo: aprobado ? 'pago_confirmado' : 'pago_rechazado',
            asunto: aprobado ? `Pago recibido · Pedido ${folio}` : `Pago no recibido · Pedido ${folio}`,
            titulo: aprobado ? 'Confirmamos tu pago' : 'No pudimos confirmar tu pago',
            parrafos: aprobado
                ? [`Hola, ${String(cliente.nombre).split(' ')[0]}. Recibimos tu transferencia de ${dineroMensajeTienda(pago.monto)}.`, `Tu pedido ${folio} ya está en preparación.`]
                : [`Hola, ${String(cliente.nombre).split(' ')[0]}. No pudimos confirmar la transferencia de tu pedido ${folio}, por lo que fue cancelado.`, `Motivo: ${motivo || 'No se recibió la transferencia.'}`, 'Si crees que es un error, contáctanos desde tu perfil.'],
            boton: { texto: 'Ver mis pedidos', url: `${URL_PUBLICA_APP}/perfil.html` }
        });
    } catch (error) {
        console.warn('No se pudo preparar el aviso de pago:', error.message);
    }
}

async function cargarPagoPendienteTienda(id) {
    const fila = await dbGetSCM(
        `SELECT pg.*, o.cliente_id, o.estado AS estado_orden, o.inventario_aplicado
         FROM pagos pg
         INNER JOIN ordenes_empresariales o ON o.id = pg.pedido_id
         WHERE pg.id = ?`,
        [id]
    );

    if (!fila) throw errorTienda(404, 'Pago no encontrado.');
    if (fila.estado !== 'pendiente') {
        throw errorTienda(409, `Este pago ya está ${fila.estado}.`);
    }

    return fila;
}

app.put('/api/pagos/:id/confirmar', async (req, res) => {
    try {
        const personal = await exigirRolesTienda(req, ROLES_PAGOS_TIENDA);

        const resultado = await ejecutarExclusivoTienda(async () => {
            const pago = await cargarPagoPendienteTienda(Number(req.params.id));
            let transaccion = false;
            let requerimientos = null;

            try {
                await dbRunSCM('BEGIN IMMEDIATE TRANSACTION');
                transaccion = true;

                await dbRunSCM(`UPDATE pagos SET estado = 'aprobado' WHERE id = ? AND estado = 'pendiente'`, [pago.id]);
                await dbRunSCM(
                    `INSERT INTO procesos_erp (orden_id, tipo, descripcion, estado, usuario_id)
                     VALUES (?, 'PAGO', ?, 'correcto', ?)`,
                    [pago.pedido_id, `Transferencia de ${dineroMensajeTienda(pago.monto)} confirmada.`, personal.id]
                );

                ({ requerimientos } = await aplicarProcesamientoOrdenERP(pago.pedido_id, personal.id));

                await dbRunSCM('COMMIT');
                transaccion = false;
            } catch (error) {
                if (transaccion) {
                    try { await dbRunSCM('ROLLBACK'); } catch (errorRollback) { /* sin acción */ }
                }
                throw error;
            }

            try {
                await completarProcesamientoOrdenERP(requerimientos, personal.id);
            } catch (error) {
                console.warn('El pago se confirmó, pero falló el recálculo posterior:', error.message);
            }

            return pago;
        });

        registrarActividad(personal.id, 'PAGO', 'TIENDA', `Confirmó la transferencia del pedido ${folioPedidoTienda(resultado.pedido_id)}`, 'orden', resultado.pedido_id);
        notificarPagoClienteTienda(resultado, true);

        res.json({ mensaje: 'Pago confirmado. El pedido pasó a preparación.', pedido_id: resultado.pedido_id });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo confirmar el pago.');
    }
});

app.put('/api/pagos/:id/rechazar', async (req, res) => {
    try {
        const personal = await exigirRolesTienda(req, ROLES_PAGOS_TIENDA);
        const motivo = String(req.body?.motivo || 'No se recibió la transferencia.').trim().slice(0, 150);

        const pago = await ejecutarExclusivoTienda(async () => {
            const fila = await cargarPagoPendienteTienda(Number(req.params.id));
            let transaccion = false;

            try {
                await dbRunSCM('BEGIN IMMEDIATE TRANSACTION');
                transaccion = true;

                await dbRunSCM(`UPDATE pagos SET estado = 'rechazado' WHERE id = ? AND estado = 'pendiente'`, [fila.id]);
                // El inventario aún no se había descontado, por eso solo se cancela la orden
                await dbRunSCM(
                    `UPDATE ordenes_empresariales SET estado = 'cancelado'
                     WHERE id = ? AND COALESCE(inventario_aplicado, 0) = 0`,
                    [fila.pedido_id]
                );
                await dbRunSCM(
                    `INSERT INTO procesos_erp (orden_id, tipo, descripcion, estado, usuario_id)
                     VALUES (?, 'PAGO_RECHAZADO', ?, 'cancelado', ?)`,
                    [fila.pedido_id, `Transferencia rechazada: ${motivo}`, personal.id]
                );

                await dbRunSCM('COMMIT');
                transaccion = false;
            } catch (error) {
                if (transaccion) {
                    try { await dbRunSCM('ROLLBACK'); } catch (errorRollback) { /* sin acción */ }
                }
                throw error;
            }

            return fila;
        });

        registrarActividad(personal.id, 'PAGO', 'TIENDA', `Rechazó la transferencia del pedido ${folioPedidoTienda(pago.pedido_id)}`, 'orden', pago.pedido_id);
        notificarPagoClienteTienda(pago, false, motivo);

        res.json({ mensaje: 'Pago rechazado. El pedido fue cancelado.', pedido_id: pago.pedido_id });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo rechazar el pago.');
    }
});

// ------------------------------------------------------------
// MIS PEDIDOS
// ------------------------------------------------------------
function etiquetaEstadoPedidoTienda(estadoOrden, estadoPago) {
    if (estadoOrden === 'cancelado') return 'Cancelado';
    if (estadoPago === 'pendiente') return 'Pago pendiente';
    if (estadoOrden === 'preparacion') return 'En preparación';
    if (estadoOrden === 'entregado') return 'Entregado';
    if (estadoOrden === 'pendiente') return 'Recibido';
    return String(estadoOrden || '').charAt(0).toUpperCase() + String(estadoOrden || '').slice(1);
}

app.get('/api/tienda/pedidos', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);

        const filas = await dbAllSCM(
            `SELECT o.id, o.fecha, o.total, o.estado, o.tipo_entrega,
                    pg.id AS pago_id, pg.metodo_pago, pg.estado AS estado_pago
             FROM ordenes_empresariales o
             LEFT JOIN pagos pg ON pg.pedido_id = o.id
             WHERE o.cliente_id = ?
             ORDER BY o.id DESC
             LIMIT 100`,
            [cliente.id]
        );

        res.json({
            mensaje: 'Éxito',
            data: filas.map(fila => ({
                id: fila.id,
                folio: folioPedidoTienda(fila.id),
                fecha: fila.fecha,
                total: redondearMonedaTienda(fila.total),
                estado: fila.estado,
                estado_pago: fila.estado_pago || null,
                metodo_pago: fila.metodo_pago || null,
                tipo_entrega: fila.tipo_entrega,
                pago_id: fila.pago_id || null,
                etiqueta: etiquetaEstadoPedidoTienda(fila.estado, fila.estado_pago)
            }))
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudieron consultar tus pedidos.');
    }
});

app.get('/api/tienda/pedidos/:id', async (req, res) => {
    try {
        const { cliente } = await clienteDeSesionTienda(req);

        const orden = await dbGetSCM(
            `SELECT o.*, pg.id AS pago_id, pg.metodo_pago, pg.estado AS estado_pago, pg.referencia
             FROM ordenes_empresariales o
             LEFT JOIN pagos pg ON pg.pedido_id = o.id
             WHERE o.id = ? AND o.cliente_id = ?`,
            [Number(req.params.id), cliente.id]
        );

        if (!orden) throw errorTienda(404, 'Pedido no encontrado.');

        const detalle = await dbAllSCM(
            `SELECT d.producto_id, p.nombre, d.cantidad, d.precio_unitario, d.subtotal, d.opciones_json, d.nota
             FROM orden_detalle d
             INNER JOIN productos p ON p.id = d.producto_id
             WHERE d.orden_id = ?
             ORDER BY d.id ASC`,
            [orden.id]
        );

        res.json({
            mensaje: 'Éxito',
            data: {
                id: orden.id,
                folio: folioPedidoTienda(orden.id),
                fecha: orden.fecha,
                estado: orden.estado,
                etiqueta: etiquetaEstadoPedidoTienda(orden.estado, orden.estado_pago),
                tipo_entrega: orden.tipo_entrega,
                direccion_entrega: orden.direccion_entrega,
                subtotal: redondearMonedaTienda(orden.subtotal),
                descuento: redondearMonedaTienda(orden.descuento),
                impuesto: redondearMonedaTienda(orden.impuesto),
                propina: redondearMonedaTienda(orden.propina),
                total: redondearMonedaTienda(orden.total),
                pago: orden.pago_id
                    ? { id: orden.pago_id, metodo_pago: orden.metodo_pago, estado: orden.estado_pago, referencia: orden.referencia }
                    : null,
                items: detalle.map(d => {
                    let opciones = [];
                    try { opciones = d.opciones_json ? JSON.parse(d.opciones_json) : []; } catch (error) { opciones = []; }
                    return {
                        producto_id: d.producto_id,
                        nombre: d.nombre,
                        cantidad: d.cantidad,
                        precio_unitario: redondearMonedaTienda(d.precio_unitario),
                        subtotal: redondearMonedaTienda(d.subtotal),
                        opcion_texto: opciones.length ? opciones.map(o => o.nombre).join(' + ') : null,
                        nota: d.nota
                    };
                })
            }
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar el pedido.');
    }
});

// ============================================================
// ETAPA 4 · DÍA 5 · ATENCIÓN A CLIENTES (TICKETS) Y PERFIL
//
// POST /api/atencion/ticket                  crea un ticket (cliente)
// GET  /api/atencion/tickets                 cliente: los suyos · admin/vendedor: todos
// GET  /api/atencion/ticket/:id              detalle (dueño o personal)
// PUT  /api/atencion/ticket/:id/respuesta    responde (admin/vendedor)
// PUT  /api/atencion/ticket/:id/estado       en_proceso / cerrado / abierto (personal) · cerrar (dueño)
// GET  /api/auth/perfil                      datos reales de la cuenta + resumen
// PUT  /api/auth/perfil                      edita nombre, teléfono y dirección
//
// Integración con el CRM: crear y responder un ticket deja una
// interacción en el historial del cliente (tabla interacciones).
// ============================================================

const ESTADOS_TICKET_TIENDA = ['abierto', 'en_proceso', 'respondido', 'cerrado'];
const ETIQUETAS_TICKET_TIENDA = {
    abierto: 'Abierto',
    en_proceso: 'En proceso',
    respondido: 'Respondido',
    cerrado: 'Cerrado'
};
const ROLES_ATENCION_TIENDA = ['admin', 'vendedor', 'soporte'];
const MAX_TICKETS_ACTIVOS_TIENDA = 10;

function folioTicketTienda(id) {
    return `TK-${String(id).padStart(5, '0')}`;
}

// Transacción con cola: nunca dos transacciones a la vez sobre la misma conexión
function ejecutarTransaccionTienda(tarea) {
    return ejecutarExclusivoTienda(async () => {
        let abierta = false;

        try {
            await dbRunSCM('BEGIN IMMEDIATE TRANSACTION');
            abierta = true;

            const resultado = await tarea();

            await dbRunSCM('COMMIT');
            abierta = false;
            return resultado;
        } catch (error) {
            if (abierta) {
                try { await dbRunSCM('ROLLBACK'); } catch (errorRollback) { /* sin acción */ }
            }
            throw error;
        }
    });
}

async function registrarInteraccionCRMTienda(clienteId, usuarioId, tipo, descripcion) {
    await dbRunSCM(
        'INSERT INTO interacciones (cliente_id, usuario_id, tipo, descripcion) VALUES (?, ?, ?, ?)',
        [clienteId, usuarioId, tipo, String(descripcion).slice(0, 250)]
    );
}

const SQL_TICKETS_TIENDA = `
    SELECT
        t.*,
        c.nombre AS cliente_nombre,
        c.correo AS cliente_correo,
        c.usuario_id AS cliente_usuario_id,
        u.nombre AS respondido_por
    FROM tickets_atencion t
    INNER JOIN clientes c ON c.id = t.cliente_id
    LEFT JOIN usuarios u ON u.id = t.usuario_respuesta_id
`;

function presentarTicketTienda(fila, { conCliente = false } = {}) {
    const ticket = {
        id: fila.id,
        folio: folioTicketTienda(fila.id),
        asunto: fila.asunto,
        mensaje: fila.mensaje,
        estado: fila.estado,
        etiqueta: ETIQUETAS_TICKET_TIENDA[fila.estado] || fila.estado,
        fecha: fila.fecha,
        respuesta: fila.respuesta || null,
        fecha_respuesta: fila.fecha_respuesta || null,
        respondido_por: fila.respondido_por || null,
        pedido_id: fila.pedido_id || null,
        pedido_folio: fila.pedido_id ? folioPedidoTienda(fila.pedido_id) : null
    };

    if (conCliente) {
        ticket.cliente = { id: fila.cliente_id, nombre: fila.cliente_nombre, correo: fila.cliente_correo };
    }

    return ticket;
}

async function cargarTicketAutorizadoTienda(req, ticketId) {
    const usuario = await obtenerUsuarioSesion(req);
    if (!usuario) throw errorTienda(401, 'Inicia sesión para continuar.');

    const fila = await dbGetSCM(`${SQL_TICKETS_TIENDA} WHERE t.id = ?`, [ticketId]);
    const esPersonal = ROLES_ATENCION_TIENDA.includes(usuario.rol);
    const esDuenio = fila && Number(fila.cliente_usuario_id) === Number(usuario.id);

    if (!fila || (!esPersonal && !esDuenio)) {
        throw errorTienda(404, 'Ticket no encontrado.');
    }

    return { usuario, fila, esPersonal };
}

app.post('/api/atencion/ticket', async (req, res) => {
    try {
        const sesion = await obtenerUsuarioSesion(req);
        if (!sesion) throw errorTienda(401, 'Inicia sesión para contactarnos.');
        if (sesion.rol !== 'cliente') {
            throw errorTienda(403, 'Los tickets de atención son para clientes de la tienda.');
        }

        const { usuario, cliente } = await clienteDeSesionTienda(req);

        const asunto = String(req.body?.asunto || '').trim();
        const mensaje = String(req.body?.mensaje || '').trim();

        await verificarCaptchaTienda(req);

        if (asunto.length < 3 || asunto.length > 100) {
            throw errorTienda(400, 'El asunto debe tener entre 3 y 100 caracteres.');
        }
        if (mensaje.length < 10 || mensaje.length > 1000) {
            throw errorTienda(400, 'Cuéntanos tu consulta con al menos 10 caracteres (máximo 1000).');
        }

        let pedidoId = null;
        if (req.body?.pedido_id !== undefined && req.body.pedido_id !== null && req.body.pedido_id !== '') {
            pedidoId = Number(req.body.pedido_id);
            const pedido = Number.isInteger(pedidoId)
                ? await dbGetSCM('SELECT id FROM ordenes_empresariales WHERE id = ? AND cliente_id = ?', [pedidoId, cliente.id])
                : null;

            if (!pedido) throw errorTienda(400, 'El pedido seleccionado no es válido.');
        }

        const ticketId = await ejecutarTransaccionTienda(async () => {
            const { total } = await dbGetSCM(
                `SELECT COUNT(*) AS total FROM tickets_atencion
                 WHERE cliente_id = ? AND estado IN ('abierto', 'en_proceso')`,
                [cliente.id]
            );

            if (total >= MAX_TICKETS_ACTIVOS_TIENDA) {
                throw errorTienda(409, 'Tienes muchos tickets abiertos. Espera nuestra respuesta o cierra los que ya no necesites.');
            }

            const resultado = await dbRunSCM(
                `INSERT INTO tickets_atencion (cliente_id, pedido_id, asunto, mensaje, estado)
                 VALUES (?, ?, ?, ?, 'abierto')`,
                [cliente.id, pedidoId, asunto, mensaje]
            );

            await registrarInteraccionCRMTienda(
                cliente.id, usuario.id, 'Ticket de atención',
                `${folioTicketTienda(resultado.lastID)}: ${asunto}`
            );

            return resultado.lastID;
        });

        registrarActividad(usuario.id, 'ALTA', 'ATENCIÓN', `Abrió el ticket ${folioTicketTienda(ticketId)}: ${asunto}`, 'ticket', ticketId);

        const fila = await dbGetSCM(`${SQL_TICKETS_TIENDA} WHERE t.id = ?`, [ticketId]);
        const folioTicket = folioTicketTienda(ticketId);

        enviarCorreoEnSegundoPlano({
            para: cliente.correo,
            tipo: 'ticket_recibido',
            asunto: `Recibimos tu mensaje · ${folioTicket}`,
            titulo: 'Tu solicitud de soporte fue registrada',
            parrafos: [
                `Hola, ${String(cliente.nombre).split(' ')[0]}. Registramos tu ticket ${folioTicket}: "${asunto}".`,
                'Nuestro equipo de soporte te responderá lo antes posible; también verás la respuesta en tu perfil.'
            ],
            boton: { texto: 'Ver mis tickets', url: `${URL_PUBLICA_APP}/perfil.html` }
        });

        if (CONFIG_CORREO.correoSoporte) {
            enviarCorreoEnSegundoPlano({
                para: CONFIG_CORREO.correoSoporte,
                tipo: 'ticket_nuevo_soporte',
                asunto: `Nuevo ticket ${folioTicket}: ${asunto}`,
                titulo: `Nuevo ticket ${folioTicket}`,
                parrafos: [`Cliente: ${cliente.nombre} (${cliente.correo})`, `Asunto: ${asunto}`, `Mensaje:\n${mensaje}`],
                boton: { texto: 'Abrir panel de soporte', url: `${URL_PUBLICA_APP}/admin-tickets.html` }
            });
        }

        res.status(201).json({
            mensaje: 'Recibimos tu mensaje. Te responderemos lo antes posible.',
            data: presentarTicketTienda(fila)
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo registrar tu mensaje.');
    }
});

app.get('/api/atencion/tickets', async (req, res) => {
    try {
        const usuario = await obtenerUsuarioSesion(req);
        if (!usuario) throw errorTienda(401, 'Inicia sesión para continuar.');

        const esPersonal = ROLES_ATENCION_TIENDA.includes(usuario.rol);
        if (!esPersonal && usuario.rol !== 'cliente') {
            throw errorTienda(403, 'No tienes permisos para consultar tickets.');
        }

        const filtros = [];
        const parametros = [];

        if (!esPersonal) {
            filtros.push('c.usuario_id = ?');
            parametros.push(usuario.id);
        }

        const estado = String(req.query.estado || '').trim();
        if (estado) {
            if (!ESTADOS_TICKET_TIENDA.includes(estado)) throw errorTienda(400, 'El estado solicitado no es válido.');
            filtros.push('t.estado = ?');
            parametros.push(estado);
        }

        const buscar = String(req.query.buscar || '').trim().slice(0, 60);
        if (buscar && esPersonal) {
            filtros.push('(t.asunto LIKE ? OR t.mensaje LIKE ? OR c.nombre LIKE ? OR c.correo LIKE ?)');
            const patron = `%${buscar}%`;
            parametros.push(patron, patron, patron, patron);
        }

        const filas = await dbAllSCM(
            `${SQL_TICKETS_TIENDA}
             ${filtros.length ? 'WHERE ' + filtros.join(' AND ') : ''}
             ORDER BY t.id DESC
             LIMIT 200`,
            parametros
        );

        const respuesta = {
            mensaje: 'Éxito',
            total: filas.length,
            data: filas.map(fila => presentarTicketTienda(fila, { conCliente: esPersonal }))
        };

        if (esPersonal) {
            const conteos = await dbAllSCM('SELECT estado, COUNT(*) AS total FROM tickets_atencion GROUP BY estado');
            respuesta.resumen = Object.fromEntries(ESTADOS_TICKET_TIENDA.map(e => [e, 0]));
            conteos.forEach(c => { respuesta.resumen[c.estado] = c.total; });
        }

        res.json(respuesta);
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudieron consultar los tickets.');
    }
});

app.get('/api/atencion/ticket/:id', async (req, res) => {
    try {
        const { fila, esPersonal } = await cargarTicketAutorizadoTienda(req, Number(req.params.id));

        res.json({ mensaje: 'Éxito', data: presentarTicketTienda(fila, { conCliente: esPersonal }) });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar el ticket.');
    }
});

app.put('/api/atencion/ticket/:id/respuesta', async (req, res) => {
    try {
        const personal = await exigirRolesTienda(req, ROLES_ATENCION_TIENDA);
        const ticketId = Number(req.params.id);

        const respuesta = String(req.body?.respuesta || '').trim();
        if (respuesta.length < 2 || respuesta.length > 1000) {
            throw errorTienda(400, 'La respuesta debe tener entre 2 y 1000 caracteres.');
        }
        const cerrar = req.body?.cerrar === true || req.body?.cerrar === 1;

        const ticket = await ejecutarTransaccionTienda(async () => {
            const fila = await dbGetSCM('SELECT id, cliente_id, estado FROM tickets_atencion WHERE id = ?', [ticketId]);

            if (!fila) throw errorTienda(404, 'Ticket no encontrado.');
            if (fila.estado === 'cerrado') {
                throw errorTienda(409, 'Este ticket está cerrado. Reábrelo para responder.');
            }

            await dbRunSCM(
                `UPDATE tickets_atencion
                 SET respuesta = ?, fecha_respuesta = CURRENT_TIMESTAMP,
                     usuario_respuesta_id = ?, estado = ?
                 WHERE id = ?`,
                [respuesta, personal.id, cerrar ? 'cerrado' : 'respondido', ticketId]
            );

            await registrarInteraccionCRMTienda(
                fila.cliente_id, personal.id, 'Respuesta a ticket',
                `${folioTicketTienda(ticketId)} respondido por ${personal.nombre}.`
            );

            return fila;
        });

        registrarActividad(personal.id, 'RESPUESTA', 'ATENCIÓN', `Respondió el ticket ${folioTicketTienda(ticket.id)}`, 'ticket', ticket.id);

        const actualizado = await dbGetSCM(`${SQL_TICKETS_TIENDA} WHERE t.id = ?`, [ticketId]);
        const folioTicket = folioTicketTienda(ticketId);

        // La respuesta llega también por correo; si el envío falla, la respuesta ya quedó guardada
        const envio = await enviarCorreoCasaBarro({
            para: actualizado.cliente_correo,
            tipo: 'ticket_respuesta',
            asunto: `Respuesta a tu ticket ${folioTicket} · Casa Barro`,
            titulo: `Respondimos tu ticket ${folioTicket}`,
            parrafos: [
                `Hola, ${String(actualizado.cliente_nombre).split(' ')[0]}. Sobre tu mensaje "${actualizado.asunto}", ${personal.nombre} te respondió:`,
                respuesta,
                cerrar ? 'Marcamos el ticket como cerrado. Si necesitas algo más, abre uno nuevo desde tu perfil.' : 'Si necesitas algo más, contáctanos desde tu perfil.'
            ],
            boton: { texto: 'Ver mi ticket', url: `${URL_PUBLICA_APP}/perfil.html` }
        });

        res.json({
            mensaje: envio.enviado
                ? 'Respuesta enviada al cliente (también por correo).'
                : 'Respuesta guardada. El cliente la verá en su perfil (el correo no se pudo enviar).',
            correo_enviado: envio.enviado,
            data: presentarTicketTienda(actualizado, { conCliente: true })
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo responder el ticket.');
    }
});

app.put('/api/atencion/ticket/:id/estado', async (req, res) => {
    try {
        const { usuario, fila, esPersonal } = await cargarTicketAutorizadoTienda(req, Number(req.params.id));
        const estado = String(req.body?.estado || '').trim();

        if (!ESTADOS_TICKET_TIENDA.includes(estado) || estado === 'respondido') {
            throw errorTienda(400, 'El estado debe ser abierto, en_proceso o cerrado (para responder usa la respuesta).');
        }

        // El cliente solo puede cerrar sus propios tickets
        if (!esPersonal && estado !== 'cerrado') {
            throw errorTienda(403, 'Solo puedes cerrar tus tickets.');
        }

        if (fila.estado === estado) {
            throw errorTienda(409, `El ticket ya está ${ETIQUETAS_TICKET_TIENDA[estado].toLowerCase()}.`);
        }

        await dbRunSCM('UPDATE tickets_atencion SET estado = ? WHERE id = ?', [estado, fila.id]);

        registrarActividad(usuario.id, 'ESTADO', 'ATENCIÓN', `Cambió el ticket ${folioTicketTienda(fila.id)} a ${ETIQUETAS_TICKET_TIENDA[estado]}`, 'ticket', fila.id);

        const actualizado = await dbGetSCM(`${SQL_TICKETS_TIENDA} WHERE t.id = ?`, [fila.id]);

        res.json({ mensaje: `Ticket ${ETIQUETAS_TICKET_TIENDA[estado].toLowerCase()}.`, data: presentarTicketTienda(actualizado, { conCliente: esPersonal }) });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo actualizar el ticket.');
    }
});

// ------------------------------------------------------------
// PERFIL DE LA CUENTA
// ------------------------------------------------------------
const REGEX_TELEFONO_TIENDA = /^[0-9+()\-\s]{7,20}$/;

function presentarPerfilTienda(usuario, cliente) {
    return {
        id: usuario.id,
        cliente_id: cliente ? cliente.id : null,
        nombre: usuario.nombre,
        correo: usuario.correo,
        telefono: usuario.telefono || '',
        direccion: (cliente && cliente.direccion) || usuario.direccion || '',
        empresa: usuario.empresa || '',
        rol: usuario.rol,
        fecha_registro: usuario.fecha_registro
    };
}

app.get('/api/auth/perfil', async (req, res) => {
    try {
        const sesion = await obtenerUsuarioSesion(req);
        if (!sesion) throw errorTienda(401, 'Inicia sesión para ver tu perfil.');

        const usuario = await dbGetSCM(
            'SELECT id, nombre, correo, telefono, direccion, empresa, rol, fecha_registro FROM usuarios WHERE id = ?',
            [sesion.id]
        );

        if (usuario.rol !== 'cliente') {
            return res.json({ mensaje: 'Éxito', perfil: presentarPerfilTienda(usuario, null), resumen: null });
        }

        const { cliente } = await clienteDeSesionTienda(req);
        const clienteCompleto = await dbGetSCM('SELECT id, telefono, direccion FROM clientes WHERE id = ?', [cliente.id]);

        const { total: pedidos } = await dbGetSCM('SELECT COUNT(*) AS total FROM ordenes_empresariales WHERE cliente_id = ?', [cliente.id]);
        const ultimo = await dbGetSCM(
            `SELECT o.id, o.fecha, o.total, o.estado, pg.estado AS estado_pago
             FROM ordenes_empresariales o
             LEFT JOIN pagos pg ON pg.pedido_id = o.id
             WHERE o.cliente_id = ?
             ORDER BY o.id DESC LIMIT 1`,
            [cliente.id]
        );
        const monedero = await obtenerMonederoTienda(cliente.id);
        const { total: ticketsActivos } = await dbGetSCM(
            `SELECT COUNT(*) AS total FROM tickets_atencion
             WHERE cliente_id = ? AND estado IN ('abierto', 'en_proceso')`,
            [cliente.id]
        );

        res.json({
            mensaje: 'Éxito',
            perfil: presentarPerfilTienda(
                {
                    ...usuario,
                    telefono: clienteCompleto.telefono || usuario.telefono,
                    direccion: clienteCompleto.direccion || usuario.direccion
                },
                { id: cliente.id, direccion: clienteCompleto.direccion }
            ),
            resumen: {
                pedidos_total: pedidos,
                ultimo_pedido: ultimo
                    ? {
                        id: ultimo.id,
                        folio: folioPedidoTienda(ultimo.id),
                        fecha: ultimo.fecha,
                        total: redondearMonedaTienda(ultimo.total),
                        etiqueta: etiquetaEstadoPedidoTienda(ultimo.estado, ultimo.estado_pago)
                    }
                    : null,
                saldo_monedero: redondearMonedaTienda(monedero.saldo),
                tickets_activos: ticketsActivos
            }
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo consultar tu perfil.');
    }
});

app.put('/api/auth/perfil', async (req, res) => {
    try {
        const sesion = await obtenerUsuarioSesion(req);
        if (!sesion) throw errorTienda(401, 'Inicia sesión para editar tu perfil.');

        const actual = await dbGetSCM(
            'SELECT id, nombre, correo, telefono, direccion, empresa, rol, fecha_registro FROM usuarios WHERE id = ?',
            [sesion.id]
        );

        // Solo se pueden editar estos campos: correo y rol nunca cambian desde aquí
        const nombre = req.body?.nombre !== undefined ? String(req.body.nombre).trim() : actual.nombre;
        const telefono = req.body?.telefono !== undefined ? String(req.body.telefono).trim() : (actual.telefono || '');
        const direccion = req.body?.direccion !== undefined ? String(req.body.direccion).trim() : (actual.direccion || '');

        if (nombre.length < 3 || nombre.length > 80) {
            throw errorTienda(400, 'El nombre debe tener entre 3 y 80 caracteres.');
        }
        if (telefono && !REGEX_TELEFONO_TIENDA.test(telefono)) {
            throw errorTienda(400, 'El teléfono solo puede llevar números, espacios, +, - y paréntesis (7 a 20 caracteres).');
        }
        if (direccion.length > 250) {
            throw errorTienda(400, 'La dirección no puede superar 250 caracteres.');
        }

        let clienteId = null;
        if (actual.rol === 'cliente') {
            clienteId = (await clienteDeSesionTienda(req)).cliente.id;
        }

        await ejecutarTransaccionTienda(async () => {
            await dbRunSCM(
                'UPDATE usuarios SET nombre = ?, telefono = ?, direccion = ? WHERE id = ?',
                [nombre, telefono || null, direccion || null, actual.id]
            );

            if (clienteId) {
                await dbRunSCM(
                    'UPDATE clientes SET nombre = ?, telefono = ?, direccion = ? WHERE id = ?',
                    [nombre, telefono || null, direccion || null, clienteId]
                );
            }
        });

        registrarActividad(actual.id, 'EDICION', 'Perfil', 'Actualizó los datos de su perfil', 'usuario', actual.id);

        res.json({
            mensaje: 'Tus datos se actualizaron.',
            perfil: presentarPerfilTienda(
                { ...actual, nombre, telefono, direccion },
                clienteId ? { id: clienteId, direccion } : null
            )
        });
    } catch (error) {
        responderErrorTienda(res, error, 'No se pudo actualizar tu perfil.');
    }
});

app.post('/api/productos/:id/insumos', (req, res) => {
    const productoId = Number(req.params.id);
    const { insumo_id, porciones_requeridas, usuario_id } = req.body;
    const insumoId = Number(insumo_id);
    const porciones = Number(porciones_requeridas);

    if (!Number.isInteger(productoId) || productoId <= 0) return res.status(400).json({ error: 'Producto no válido.' });
    if (!Number.isInteger(insumoId) || insumoId <= 0) return res.status(400).json({ error: 'Insumo no válido.' });
    if (!Number.isInteger(porciones) || porciones <= 0) return res.status(400).json({ error: 'Las porciones requeridas deben ser un entero mayor que cero.' });

    db.get('SELECT nombre FROM productos WHERE id = ?', [productoId], (errProducto, producto) => {
        if (errProducto) return res.status(500).json({ error: errProducto.message });
        if (!producto) return res.status(404).json({ error: 'Producto no encontrado.' });

        db.get(`SELECT nombre FROM insumos WHERE id = ? AND estado = 'activo'`, [insumoId], (errInsumo, insumo) => {
            if (errInsumo) return res.status(500).json({ error: errInsumo.message });
            if (!insumo) return res.status(400).json({ error: 'El insumo no existe o está inactivo.' });

            db.run(
                `INSERT INTO producto_insumo (producto_id, insumo_id, porciones_requeridas)
                 VALUES (?, ?, ?)
                 ON CONFLICT(producto_id, insumo_id)
                 DO UPDATE SET porciones_requeridas = excluded.porciones_requeridas`,
                [productoId, insumoId, porciones],
                (errRelacion) => {
                    if (errRelacion) return res.status(500).json({ error: errRelacion.message });

                    recalcularDisponibilidadProducto(productoId, (errCalc, disponibles) => {
                        if (errCalc) return res.status(500).json({ error: errCalc.message });
                        registrarActividad(usuario_id, 'EDICION', 'Productos', `Configuró ${insumo.nombre} (${porciones} porciones) en la receta de ${producto.nombre}`, 'producto', productoId);
                        res.json({ mensaje: 'Receta actualizada correctamente', disponibles });
                    });
                }
            );
        });
    });
});

app.delete('/api/productos/:productoId/insumos/:insumoId', (req, res) => {
    const productoId = Number(req.params.productoId);
    const insumoId = Number(req.params.insumoId);
    const { usuario_id } = req.body || {};

    db.run(
        `DELETE FROM producto_insumo WHERE producto_id = ? AND insumo_id = ?`,
        [productoId, insumoId],
        function(err) {
            if (err) return res.status(500).json({ error: err.message });
            if (this.changes === 0) return res.status(404).json({ error: 'El insumo no forma parte de la receta.' });

            recalcularDisponibilidadProducto(productoId, (errCalc, disponibles) => {
                if (errCalc) return res.status(500).json({ error: errCalc.message });
                registrarActividad(usuario_id, 'EDICION', 'Productos', 'Eliminó un insumo de la receta del producto', 'producto', productoId);
                res.json({ mensaje: 'Insumo eliminado de la receta', disponibles });
            });
        }
    );
});

app.get('/api/productos/:id/disponibilidad', (req, res) => {
    const productoId = Number(req.params.id);

    db.get('SELECT id, nombre FROM productos WHERE id = ?', [productoId], (errProducto, producto) => {
        if (errProducto) return res.status(500).json({ error: errProducto.message });
        if (!producto) return res.status(404).json({ error: 'Producto no encontrado.' });

        recalcularDisponibilidadProducto(productoId, (errCalc, disponibles) => {
            if (errCalc) return res.status(500).json({ error: errCalc.message });

            db.all(
                `SELECT i.nombre AS insumo, pi.porciones_requeridas, COALESCE(inv.stock_actual, 0) AS stock_actual,
                        CAST(COALESCE(inv.stock_actual, 0) / pi.porciones_requeridas AS INTEGER) AS productos_posibles
                 FROM producto_insumo pi
                 INNER JOIN insumos i ON i.id = pi.insumo_id
                 LEFT JOIN inventario inv ON inv.insumo_id = pi.insumo_id
                 WHERE pi.producto_id = ?
                 ORDER BY i.nombre`,
                [productoId],
                (errDetalle, detalle) => {
                    if (errDetalle) return res.status(500).json({ error: errDetalle.message });
                    res.json({
                        mensaje: 'Éxito',
                        producto_id: producto.id,
                        producto: producto.nombre,
                        disponibles,
                        receta: detalle
                    });
                }
            );
        });
    });
});

// ============================================================
// SCM: REPOSICIÓN PUSH/PULL Y PEDIDOS A PROVEEDORES
// ============================================================

// Helpers SQLite con Promesas para las rutas de logística SCM.
function dbRunSCM(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) {
            if (err) return reject(err);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

function dbGetSCM(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function dbAllSCM(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}
async function verificarReposicionAutomaticaPush(insumoId,usuarioId=null){
    try{
        const insumo=await dbGetSCM(`
            SELECT i.id,i.nombre,i.estado,i.proveedor_id,i.costo_porcion,
                   COALESCE(NULLIF(UPPER(i.estrategia_reposicion),''),'PUSH') AS estrategia_reposicion,
                   COALESCE(i.dias_cobertura,7) AS dias_cobertura,
                   p.nombre AS proveedor_nombre,p.estado AS proveedor_estado,
                   COALESCE(inv.stock_actual,0) AS stock_actual,COALESCE(inv.stock_minimo,0) AS stock_minimo,
                   COALESCE((SELECT SUM(m.cantidad) FROM movimientos_inventario m
                             WHERE m.insumo_id=i.id AND m.tipo='salida'
                             AND datetime(m.fecha)>=datetime('now','-30 days')),0) AS consumo_30d
            FROM insumos i
            LEFT JOIN proveedores p ON p.id=i.proveedor_id
            LEFT JOIN inventario inv ON inv.insumo_id=i.id
            WHERE i.id=?`,[insumoId]);
        if(!insumo) return {creado:false,motivo:'Insumo no encontrado.'};
        if(insumo.estado!=='activo') return {creado:false,motivo:'Insumo inactivo.'};
        if(insumo.estrategia_reposicion!=='PUSH') return {creado:false,motivo:'La estrategia no es PUSH.'};
        if(!insumo.proveedor_id||!insumo.proveedor_nombre) return {creado:false,motivo:'El insumo no tiene proveedor asignado.'};
        if(insumo.proveedor_estado!=='activo') return {creado:false,motivo:'El proveedor está inactivo.'};
        const stockActual=Number(insumo.stock_actual||0),stockMinimo=Number(insumo.stock_minimo||0);
        const consumo30=Number(insumo.consumo_30d||0),diasCobertura=Math.max(1,Number(insumo.dias_cobertura||7));
        if(consumo30<=0) return {creado:false,motivo:'No hay consumo registrado en los últimos 30 días para calcular PUSH.'};
        const promedioDiario=consumo30/30;
        const objetivo=Math.max(stockMinimo,Math.ceil(promedioDiario*diasCobertura));
        if(stockActual>=objetivo) return {creado:false,motivo:`Stock suficiente para la cobertura PUSH de ${diasCobertura} días.`,objetivo_stock:objetivo};
        const pedidoAbierto=await dbGetSCM(`SELECT id,estado FROM pedidos WHERE insumo_id=? AND estado IN ('pendiente','enviado','parcial') ORDER BY id DESC LIMIT 1`,[insumoId]);
        if(pedidoAbierto) return {creado:false,pedido_id:pedidoAbierto.id,motivo:`Ya existe el pedido #${pedidoAbierto.id} en estado ${pedidoAbierto.estado}.`};
        const cantidad=Math.max(1,Math.ceil(objetivo-stockActual));
        const resultado=await dbRunSCM(`
            INSERT INTO pedidos(producto_id,insumo_id,proveedor_id,cantidad,tipo,estado,origen,usuario_id,cantidad_recibida,costo_unitario,observaciones,fecha_pedido)
            VALUES(NULL,?,?,?,'PUSH','enviado','AUTOMATICO',?,0,?,?,CURRENT_TIMESTAMP)`,[
            insumoId,insumo.proveedor_id,cantidad,usuarioId,Number(insumo.costo_porcion||0),
            `Pedido automático PUSH por cobertura de ${diasCobertura} días. Consumo 30d: ${consumo30}.`
        ]);
        const pedidoId=resultado.lastID;
        await dbRunSCM(`INSERT INTO movimientos_logisticos(pedido_id,tipo,descripcion,estado,usuario_id) VALUES(?,'CREACION_AUTOMATICA',?,'enviado',?)`,[
            pedidoId,`PUSH automático: ${cantidad} porciones de ${insumo.nombre}. Stock ${stockActual}, objetivo ${objetivo}, cobertura ${diasCobertura} días.`,usuarioId
        ]);
        await dbRunSCM(`INSERT INTO movimientos_logisticos(pedido_id,tipo,descripcion,estado,usuario_id) VALUES(?,'ENVIO_AUTOMATICO',?,'enviado',?)`,[
            pedidoId,`Pedido #${pedidoId} enviado automáticamente al proveedor ${insumo.proveedor_nombre}.`,usuarioId
        ]);
        registrarActividad(usuarioId,'PEDIDO_AUTOMATICO','Logística',`El sistema creó y envió automáticamente el pedido #${pedidoId} de ${cantidad} porciones de ${insumo.nombre} mediante PUSH`,'pedido',pedidoId);
        console.log(`PUSH automático: pedido #${pedidoId} creado para ${insumo.nombre} (${cantidad} porciones).`);
        return {creado:true,pedido_id:pedidoId,cantidad,stock_actual:stockActual,stock_minimo:stockMinimo,consumo_30d:consumo30,dias_cobertura:diasCobertura,objetivo_stock:objetivo};
    }catch(error){
        console.error(`Error en reposición automática PUSH del insumo ${insumoId}:`,error.message);
        return {creado:false,error:error.message};
    }
}

function enteroPositivoSCM(valor) {
    const numero = Number(valor);
    return Number.isInteger(numero) && numero > 0 ? numero : null;
}

function usuarioIdSCM(req) {
    const numero = Number(req.body?.usuario_id);
    return Number.isInteger(numero) && numero > 0 ? numero : null;
}

async function obtenerSugerenciasReposicion(){
    const filas=await dbAllSCM(`
        SELECT i.id AS insumo_id,i.nombre AS insumo_nombre,i.estado AS insumo_estado,i.proveedor_id,
               p.nombre AS proveedor_nombre,p.estado AS proveedor_estado,COALESCE(i.costo_porcion,0) AS costo_porcion,
               COALESCE(NULLIF(UPPER(i.estrategia_reposicion),''),'PUSH') AS estrategia_reposicion,
               COALESCE(i.dias_cobertura,7) AS dias_cobertura,COALESCE(inv.stock_actual,0) AS stock_actual,
               COALESCE(inv.stock_minimo,0) AS stock_minimo,
               COALESCE(SUM(CASE WHEN m.tipo='salida' AND datetime(m.fecha)>=datetime('now','-30 days') THEN m.cantidad ELSE 0 END),0) AS consumo_30d
        FROM insumos i
        LEFT JOIN proveedores p ON p.id=i.proveedor_id
        LEFT JOIN inventario inv ON inv.insumo_id=i.id
        LEFT JOIN movimientos_inventario m ON m.insumo_id=i.id
        WHERE i.estado='activo'
        GROUP BY i.id,i.nombre,i.estado,i.proveedor_id,p.nombre,p.estado,i.costo_porcion,i.estrategia_reposicion,i.dias_cobertura,inv.stock_actual,inv.stock_minimo
        ORDER BY i.nombre ASC`);
    return filas.map(fila=>{
        let estrategia=String(fila.estrategia_reposicion||'PUSH').toUpperCase();
        if(!['PUSH','PULL'].includes(estrategia)) estrategia='PUSH';
        const stockActual=Number(fila.stock_actual||0),stockMinimo=Number(fila.stock_minimo||0),consumo30=Number(fila.consumo_30d||0);
        const diasCobertura=Math.max(1,Number(fila.dias_cobertura||7)),promedioDiario=consumo30/30;
        let objetivoStock=0,cantidadSugerida=0,necesitaReposicion=false,configuracionPendiente=false,motivoSugerencia='';
        if(estrategia==='PUSH'){
            if(consumo30<=0){
                configuracionPendiente=true;
                motivoSugerencia='PUSH requiere historial de salidas de los últimos 30 días.';
            }else{
                objetivoStock=Math.max(stockMinimo,Math.ceil(promedioDiario*diasCobertura));
                cantidadSugerida=Math.max(0,Math.ceil(objetivoStock-stockActual));
                necesitaReposicion=cantidadSugerida>0;
                motivoSugerencia=necesitaReposicion
                    ?`PUSH automático: faltan ${cantidadSugerida} porciones para cubrir ${diasCobertura} días.`
                    :`PUSH: stock suficiente para ${diasCobertura} días de cobertura.`;
            }
        }else{
            if(stockMinimo<=0){
                configuracionPendiente=true;
                motivoSugerencia='PULL requiere configurar un stock mínimo mayor que cero.';
            }else{
                objetivoStock=stockMinimo*2;
                if(stockActual<=stockMinimo){
                    cantidadSugerida=Math.max(1,Math.ceil(objetivoStock-stockActual));
                    necesitaReposicion=true;
                    motivoSugerencia=`PULL por demanda: stock actual (${stockActual}) alcanzó el mínimo (${stockMinimo}).`;
                }else motivoSugerencia='PULL: existencia por encima del punto de reposición.';
            }
        }
        return {...fila,estrategia_reposicion:estrategia,stock_actual:stockActual,stock_minimo:stockMinimo,consumo_30d:consumo30,promedio_diario:Number(promedioDiario.toFixed(2)),dias_cobertura:diasCobertura,objetivo_stock:objetivoStock,cantidad_sugerida:cantidadSugerida,necesita_reposicion:necesitaReposicion,configuracion_pendiente:configuracionPendiente,motivo_sugerencia:motivoSugerencia};
    });
}

// -------------------- SUGERENCIAS PUSH/PULL --------------------
app.get('/api/scm/sugerencias', async (req, res) => {
    try {
        const datos = await obtenerSugerenciasReposicion();
        res.json({ mensaje: 'Éxito', data: datos });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// -------------------- CONFIGURAR ESTRATEGIA DEL INSUMO --------------------
app.put('/api/scm/insumos/:id/configuracion', async (req, res) => {
    try {
        const insumoId = enteroPositivoSCM(req.params.id);
        if (!insumoId) return res.status(400).json({ error: 'ID de insumo no válido.' });

        const estrategia = String(req.body?.estrategia_reposicion || '').toUpperCase();
        const diasCobertura = Number(req.body?.dias_cobertura);
        const stockMinimo = Number(req.body?.stock_minimo);
        const usuarioId = usuarioIdSCM(req);

        if (!['PUSH', 'PULL'].includes(estrategia)) {
            return res.status(400).json({ error: 'La estrategia debe ser PUSH o PULL.' });
        }
        if (!Number.isInteger(diasCobertura) || diasCobertura < 1 || diasCobertura > 90) {
            return res.status(400).json({ error: 'Los días de cobertura deben ser un entero entre 1 y 90.' });
        }
        if (!Number.isInteger(stockMinimo) || stockMinimo < 0) {
            return res.status(400).json({ error: 'El stock mínimo debe ser un entero no negativo.' });
        }

        const insumo = await dbGetSCM(`SELECT id, nombre FROM insumos WHERE id = ?`, [insumoId]);
        if (!insumo) return res.status(404).json({ error: 'Insumo no encontrado.' });

        await dbRunSCM(
            `UPDATE insumos SET estrategia_reposicion = ?, dias_cobertura = ? WHERE id = ?`,
            [estrategia, diasCobertura, insumoId]
        );

        await dbRunSCM(`
            INSERT INTO inventario (insumo_id, stock_actual, stock_minimo, fecha_actualizacion)
            VALUES (?, 0, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(insumo_id) DO UPDATE SET
                stock_minimo = excluded.stock_minimo,
                fecha_actualizacion = CURRENT_TIMESTAMP
        `, [insumoId, stockMinimo]);

        registrarActividad(
            usuarioId,
            'EDICION',
            'Logística',
            `Configuró ${insumo.nombre}: ${estrategia}, stock mínimo ${stockMinimo}, cobertura ${diasCobertura} días`,
            'insumo',
            insumoId
        );

        let pedidoAutomatico = null;
        if(estrategia==='PUSH') pedidoAutomatico=await verificarReposicionAutomaticaPush(insumoId,usuarioId);
        res.json({

            mensaje:
                pedidoAutomatico?.creado

                    ? `Configuración actualizada. ` +
                    `Se generó automáticamente el pedido ` +
                    `#${pedidoAutomatico.pedido_id}.`

                    : 'Configuración de reposición actualizada correctamente.',

            pedido_automatico:
                pedidoAutomatico
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// -------------------- LISTAR PEDIDOS A PROVEEDORES --------------------
app.get('/api/scm/pedidos', async (req, res) => {
    try {
        const estado = String(req.query.estado || 'todos').toLowerCase();
        const permitidos = ['todos', 'pendiente', 'enviado', 'parcial', 'recibido', 'cancelado'];
        if (!permitidos.includes(estado)) return res.status(400).json({ error: 'Filtro de estado no válido.' });

        const where = estado === 'todos' ? '' : 'WHERE pe.estado = ?';
        const params = estado === 'todos' ? [] : [estado];

        const filas = await dbAllSCM(`
            SELECT
                pe.*,
                i.nombre AS insumo_nombre,
                pr.nombre AS proveedor_nombre,
                u.nombre AS usuario_nombre,
                COALESCE(inv.stock_actual, 0) AS stock_actual,
                (pe.cantidad - COALESCE(pe.cantidad_recibida, 0)) AS cantidad_restante,
                ROUND(pe.cantidad * COALESCE(pe.costo_unitario, 0), 2) AS total_estimado
            FROM pedidos pe
            LEFT JOIN insumos i ON i.id = pe.insumo_id
            LEFT JOIN proveedores pr ON pr.id = pe.proveedor_id
            LEFT JOIN usuarios u ON u.id = pe.usuario_id
            LEFT JOIN inventario inv ON inv.insumo_id = pe.insumo_id
            ${where}
            ORDER BY pe.fecha_creacion DESC, pe.id DESC
        `, params);

        res.json({ mensaje: 'Éxito', data: filas });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// -------------------- CREAR PEDIDO A PROVEEDOR --------------------
app.post('/api/scm/pedidos', async (req, res) => {
    try {
        const insumoId = enteroPositivoSCM(req.body?.insumo_id);
        const cantidad = enteroPositivoSCM(req.body?.cantidad);
        const usuarioId = usuarioIdSCM(req);
        const observaciones = String(req.body?.observaciones || '').trim() || null;
        const origen = String(req.body?.origen || 'MANUAL').toUpperCase();

        if (!insumoId) return res.status(400).json({ error: 'Insumo no válido.' });
        if (!cantidad) return res.status(400).json({ error: 'La cantidad debe ser un entero mayor que cero.' });
        if (!['MANUAL', 'SUGERENCIA'].includes(origen)) {
            return res.status(400).json({ error: 'Origen del pedido no válido.' });
        }

        const insumo = await dbGetSCM(`
            SELECT
                i.id, i.nombre, i.proveedor_id, i.costo_porcion,
                COALESCE(NULLIF(UPPER(i.estrategia_reposicion), ''), 'PUSH') AS estrategia_reposicion,
                p.nombre AS proveedor_nombre,
                p.estado AS proveedor_estado
            FROM insumos i
            LEFT JOIN proveedores p ON p.id = i.proveedor_id
            WHERE i.id = ? AND i.estado = 'activo'
        `, [insumoId]);

        if (!insumo) return res.status(404).json({ error: 'Insumo activo no encontrado.' });
        if (!insumo.proveedor_id || !insumo.proveedor_nombre) {
            return res.status(400).json({ error: 'El insumo no tiene proveedor asignado.' });
        }
        if (insumo.proveedor_estado !== 'activo') {
            return res.status(400).json({ error: 'El proveedor asignado está inactivo.' });
        }

        const pedidoAbierto = await dbGetSCM(`
            SELECT id, estado
            FROM pedidos
            WHERE insumo_id = ? AND estado IN ('pendiente', 'enviado', 'parcial')
            ORDER BY id DESC
            LIMIT 1
        `, [insumoId]);

        if (pedidoAbierto) {
            return res.status(409).json({
                error: `Ya existe el pedido #${pedidoAbierto.id} en estado ${pedidoAbierto.estado}.`,
                pedido_id: pedidoAbierto.id
            });
        }

        let estrategia = String(insumo.estrategia_reposicion || 'PUSH').toUpperCase();
        if (!['PUSH','PULL'].includes(estrategia)) estrategia='PUSH';

        const resultado = await dbRunSCM(`
            INSERT INTO pedidos (
                producto_id, insumo_id, proveedor_id, cantidad, tipo, estado,
                origen, usuario_id, cantidad_recibida, costo_unitario, observaciones
            ) VALUES (NULL, ?, ?, ?, ?, 'pendiente', ?, ?, 0, ?, ?)
        `, [
            insumoId,
            insumo.proveedor_id,
            cantidad,
            estrategia,
            origen,
            usuarioId,
            Number(insumo.costo_porcion || 0),
            observaciones
        ]);

        await dbRunSCM(`
            INSERT INTO movimientos_logisticos (pedido_id, tipo, descripcion, estado, usuario_id)
            VALUES (?, 'CREACION', ?, 'pendiente', ?)
        `, [
            resultado.lastID,
            `Pedido creado para ${cantidad} porciones de ${insumo.nombre} mediante ${estrategia}.`,
            usuarioId
        ]);

        registrarActividad(
            usuarioId,
            'ALTA',
            'Logística',
            `Creó pedido #${resultado.lastID} de ${cantidad} porciones de ${insumo.nombre} (${estrategia})`,
            'pedido',
            resultado.lastID
        );

        res.status(201).json({ mensaje: 'Pedido creado correctamente.', id: resultado.lastID });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// -------------------- MARCAR PEDIDO COMO ENVIADO --------------------
app.put('/api/scm/pedidos/:id/enviar', async (req, res) => {
    try {
        const pedidoId = enteroPositivoSCM(req.params.id);
        const usuarioId = usuarioIdSCM(req);
        if (!pedidoId) return res.status(400).json({ error: 'ID de pedido no válido.' });

        const pedido = await dbGetSCM(`
            SELECT pe.*, i.nombre AS insumo_nombre
            FROM pedidos pe
            LEFT JOIN insumos i ON i.id = pe.insumo_id
            WHERE pe.id = ?
        `, [pedidoId]);

        if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado.' });
        if (pedido.estado !== 'pendiente') {
            return res.status(400).json({ error: 'Solo un pedido pendiente puede marcarse como enviado.' });
        }

        await dbRunSCM(`
            UPDATE pedidos
            SET estado = 'enviado', fecha_pedido = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [pedidoId]);

        await dbRunSCM(`
            INSERT INTO movimientos_logisticos (pedido_id, tipo, descripcion, estado, usuario_id)
            VALUES (?, 'ENVIO', ?, 'enviado', ?)
        `, [pedidoId, `Pedido #${pedidoId} enviado al proveedor.`, usuarioId]);

        registrarActividad(
            usuarioId,
            'PEDIDO',
            'Logística',
            `Marcó como enviado el pedido #${pedidoId} de ${pedido.insumo_nombre || 'insumo'}`,
            'pedido',
            pedidoId
        );

        res.json({ mensaje: 'Pedido marcado como enviado.' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// -------------------- RECIBIR PEDIDO --------------------
app.put('/api/scm/pedidos/:id/recibir', rutaExclusivaTienda(async (req, res) => {
    try {
        const pedidoId = enteroPositivoSCM(req.params.id);
        const cantidadRecibida = enteroPositivoSCM(req.body?.cantidad_recibida);
        const usuarioId = usuarioIdSCM(req);

        if (!pedidoId) return res.status(400).json({ error: 'ID de pedido no válido.' });
        if (!cantidadRecibida) {
            return res.status(400).json({ error: 'La cantidad recibida debe ser un entero mayor que cero.' });
        }

        const pedido = await dbGetSCM(`
            SELECT
                pe.*,
                i.nombre AS insumo_nombre,
                COALESCE(inv.stock_actual, 0) AS stock_actual
            FROM pedidos pe
            LEFT JOIN insumos i ON i.id = pe.insumo_id
            LEFT JOIN inventario inv ON inv.insumo_id = pe.insumo_id
            WHERE pe.id = ?
        `, [pedidoId]);

        if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado.' });
        if (!['enviado', 'parcial'].includes(pedido.estado)) {
            return res.status(400).json({ error: 'Primero debes marcar el pedido como enviado.' });
        }

        const recibidasAntes = Number(pedido.cantidad_recibida || 0);
        const restante = Number(pedido.cantidad) - recibidasAntes;
        if (cantidadRecibida > restante) {
            return res.status(400).json({ error: `Solo faltan ${restante} porciones por recibir.` });
        }

        const recibidasTotal = recibidasAntes + cantidadRecibida;
        const estadoNuevo = recibidasTotal >= Number(pedido.cantidad) ? 'recibido' : 'parcial';
        const nuevoStock = Number(pedido.stock_actual || 0) + cantidadRecibida;

        await dbRunSCM('BEGIN IMMEDIATE TRANSACTION');

        try {
            await dbRunSCM(`
                INSERT INTO inventario (insumo_id, stock_actual, stock_minimo, fecha_actualizacion)
                VALUES (?, ?, 0, CURRENT_TIMESTAMP)
                ON CONFLICT(insumo_id) DO UPDATE SET
                    stock_actual = stock_actual + excluded.stock_actual,
                    fecha_actualizacion = CURRENT_TIMESTAMP
            `, [pedido.insumo_id, cantidadRecibida]);

            await dbRunSCM(`
                INSERT INTO movimientos_inventario (
                    producto_id, insumo_id, tipo, cantidad, motivo, usuario_id
                ) VALUES (NULL, ?, 'entrada', ?, ?, ?)
            `, [pedido.insumo_id, cantidadRecibida, `recepcion pedido #${pedidoId}`, usuarioId]);

            await dbRunSCM(`
                UPDATE pedidos
                SET
                    cantidad_recibida = ?,
                    estado = ?,
                    fecha_surtido = CASE
                        WHEN ? = 'recibido' THEN CURRENT_TIMESTAMP
                        ELSE fecha_surtido
                    END
                WHERE id = ?
            `, [recibidasTotal, estadoNuevo, estadoNuevo, pedidoId]);

            await dbRunSCM(`
                INSERT INTO movimientos_logisticos (pedido_id, tipo, descripcion, estado, usuario_id)
                VALUES (?, 'RECEPCION', ?, ?, ?)
            `, [
                pedidoId,
                `Recepción de ${cantidadRecibida} porciones. Acumulado ${recibidasTotal}/${pedido.cantidad}.`,
                estadoNuevo,
                usuarioId
            ]);

            await dbRunSCM('COMMIT');
        } catch (errorInterno) {
            try { await dbRunSCM('ROLLBACK'); } catch (_) {}
            throw errorInterno;
        }

        recalcularProductosPorInsumo(pedido.insumo_id);

        registrarActividad(
            usuarioId,
            'INVENTARIO',
            'Logística',
            `Recibió ${cantidadRecibida} porciones del pedido #${pedidoId} de ${pedido.insumo_nombre || 'insumo'}`,
            'pedido',
            pedidoId
        );

        res.json({
            mensaje: estadoNuevo === 'recibido'
                ? 'Pedido recibido completamente e inventario actualizado.'
                : 'Recepción parcial registrada e inventario actualizado.',
            estado: estadoNuevo,
            cantidad_recibida_total: recibidasTotal,
            cantidad_restante: Number(pedido.cantidad) - recibidasTotal,
            stock_anterior: Number(pedido.stock_actual || 0),
            stock_actual: nuevoStock
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
}));

// -------------------- CANCELAR PEDIDO --------------------
app.put('/api/scm/pedidos/:id/cancelar', async (req, res) => {
    try {
        const pedidoId = enteroPositivoSCM(req.params.id);
        const usuarioId = usuarioIdSCM(req);
        if (!pedidoId) return res.status(400).json({ error: 'ID de pedido no válido.' });

        const pedido = await dbGetSCM(`SELECT * FROM pedidos WHERE id = ?`, [pedidoId]);
        if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado.' });
        if (!['pendiente', 'enviado'].includes(pedido.estado)) {
            return res.status(400).json({ error: 'Solo pedidos pendientes o enviados pueden cancelarse.' });
        }

        await dbRunSCM(`UPDATE pedidos SET estado = 'cancelado' WHERE id = ?`, [pedidoId]);

        await dbRunSCM(`
            INSERT INTO movimientos_logisticos (pedido_id, tipo, descripcion, estado, usuario_id)
            VALUES (?, 'CANCELACION', ?, 'cancelado', ?)
        `, [pedidoId, `Pedido #${pedidoId} cancelado.`, usuarioId]);

        registrarActividad(
            usuarioId,
            'BAJA',
            'Logística',
            `Canceló el pedido #${pedidoId}`,
            'pedido',
            pedidoId
        );

        res.json({ mensaje: 'Pedido cancelado.' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// -------------------- HISTORIAL DEL PEDIDO --------------------
app.get('/api/scm/pedidos/:id/movimientos', async (req, res) => {
    try {
        const pedidoId = enteroPositivoSCM(req.params.id);
        if (!pedidoId) return res.status(400).json({ error: 'ID de pedido no válido.' });

        const filas = await dbAllSCM(`
            SELECT ml.*, u.nombre AS usuario_nombre
            FROM movimientos_logisticos ml
            LEFT JOIN usuarios u ON u.id = ml.usuario_id
            WHERE ml.pedido_id = ?
            ORDER BY ml.fecha DESC, ml.id DESC
        `, [pedidoId]);

        res.json({ mensaje: 'Éxito', data: filas });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// -------------------- RESUMEN SCM --------------------
app.get('/api/scm/resumen', async (req, res) => {
    try {
        const sugerencias = await obtenerSugerenciasReposicion();

        const conteos = await dbGetSCM(`
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN estado = 'pendiente' THEN 1 ELSE 0 END) AS pendientes,
                SUM(CASE WHEN estado = 'enviado' THEN 1 ELSE 0 END) AS enviados,
                SUM(CASE WHEN estado = 'parcial' THEN 1 ELSE 0 END) AS parciales,
                SUM(CASE WHEN estado = 'recibido' THEN 1 ELSE 0 END) AS recibidos,
                SUM(CASE WHEN estado = 'cancelado' THEN 1 ELSE 0 END) AS cancelados
            FROM pedidos
        `);

        const recibidosHoy = await dbGetSCM(`
            SELECT COUNT(*) AS total
            FROM pedidos
            WHERE estado = 'recibido'
              AND date(fecha_surtido, 'localtime') = date('now', 'localtime')
        `);

        res.json({
            mensaje: 'Éxito',
            data: {
                insumos_activos: sugerencias.length,
                sugerencias_reposicion: sugerencias.filter(s => s.necesita_reposicion).length,
                configuraciones_pendientes: sugerencias.filter(s => s.configuracion_pendiente).length,
                pedidos_total: Number(conteos?.total || 0),
                pedidos_pendientes: Number(conteos?.pendientes || 0),
                pedidos_enviados: Number(conteos?.enviados || 0),
                pedidos_parciales: Number(conteos?.parciales || 0),
                pedidos_recibidos: Number(conteos?.recibidos || 0),
                pedidos_cancelados: Number(conteos?.cancelados || 0),
                recibidos_hoy: Number(recibidosHoy?.total || 0)
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================================
// SCM: ANALÍTICA OPERATIVA Y MADUREZ
// ============================================================

function porcentajeSCM(parte, total) {
    const t = Number(total || 0);
    const p = Number(parte || 0);
    if (t <= 0) return 0;
    return Math.max(0, Math.min(100, Number(((p / t) * 100).toFixed(1))));
}

function nivelMadurezSCM(puntaje) {
    const n = Number(puntaje || 0);
    if (n >= 80) return 'Optimizado';
    if (n >= 60) return 'Integrado';
    if (n >= 40) return 'Básico';
    return 'Inicial';
}

app.get('/api/scm/analitica', async (req, res) => {
    try {
        const [
            catalogo,
            cobertura,
            movimientos,
            ordenes,
            estrategias,
            topConsumo,
            proveedores,
            sugerencias
        ] = await Promise.all([
            dbGetSCM(`
                SELECT
                    (SELECT COUNT(*) FROM productos) AS productos_total,
                    (SELECT COUNT(*) FROM productos p
                        WHERE EXISTS (
                            SELECT 1 FROM producto_insumo pi
                            WHERE pi.producto_id = p.id
                        )
                    ) AS productos_con_receta,
                    (SELECT COUNT(*) FROM insumos WHERE estado = 'activo') AS insumos_activos,
                    (SELECT COUNT(*) FROM proveedores WHERE estado = 'activo') AS proveedores_activos
            `),

            dbGetSCM(`
                SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN i.proveedor_id IS NOT NULL THEN 1 ELSE 0 END) AS con_proveedor,
                    SUM(CASE WHEN COALESCE(inv.stock_minimo, 0) > 0 THEN 1 ELSE 0 END) AS con_minimo,
                    SUM(CASE WHEN COALESCE(inv.stock_actual, 0) > 0 THEN 1 ELSE 0 END) AS con_stock,
                    SUM(CASE WHEN UPPER(COALESCE(i.estrategia_reposicion, '')) IN ('PUSH','PULL') THEN 1 ELSE 0 END) AS con_estrategia,
                    SUM(CASE WHEN COALESCE(inv.stock_actual, 0) <= 0 THEN 1 ELSE 0 END) AS agotados,
                    SUM(CASE WHEN COALESCE(inv.stock_actual, 0) > 0
                                   AND COALESCE(inv.stock_actual, 0) <= COALESCE(inv.stock_minimo, 0)
                             THEN 1 ELSE 0 END) AS bajos,
                    SUM(CASE WHEN COALESCE(inv.stock_actual, 0) > COALESCE(inv.stock_minimo, 0)
                             THEN 1 ELSE 0 END) AS normales,
                    ROUND(SUM(COALESCE(inv.stock_actual, 0) * COALESCE(i.costo_porcion, 0)), 2) AS valor_inventario
                FROM insumos i
                LEFT JOIN inventario inv ON inv.insumo_id = i.id
                WHERE i.estado = 'activo'
            `),

            dbGetSCM(`
                SELECT
                    COUNT(*) AS movimientos_30d,
                    COALESCE(SUM(CASE WHEN tipo = 'entrada' THEN cantidad ELSE 0 END), 0) AS entradas_30d,
                    COALESCE(SUM(CASE WHEN tipo = 'salida' THEN cantidad ELSE 0 END), 0) AS salidas_30d
                FROM movimientos_inventario
                WHERE datetime(fecha) >= datetime('now', '-30 days')
            `),

            dbGetSCM(`
                SELECT
                    COUNT(*) AS pedidos_total,
                    SUM(CASE WHEN estado = 'pendiente' THEN 1 ELSE 0 END) AS pendientes,
                    SUM(CASE WHEN estado = 'enviado' THEN 1 ELSE 0 END) AS enviados,
                    SUM(CASE WHEN estado = 'parcial' THEN 1 ELSE 0 END) AS parciales,
                    SUM(CASE WHEN estado = 'recibido' THEN 1 ELSE 0 END) AS recibidos,
                    SUM(CASE WHEN estado = 'cancelado' THEN 1 ELSE 0 END) AS cancelados,
                    ROUND(COALESCE(SUM(
                        CASE WHEN estado IN ('pendiente','enviado','parcial')
                             THEN (cantidad - COALESCE(cantidad_recibida, 0)) * COALESCE(costo_unitario, 0)
                             ELSE 0 END
                    ), 0), 2) AS valor_pendiente,
                    ROUND(COALESCE(SUM(
                        CASE WHEN datetime(COALESCE(fecha_surtido, fecha_creacion)) >= datetime('now', '-30 days')
                                  AND COALESCE(cantidad_recibida, 0) > 0
                             THEN COALESCE(cantidad_recibida, 0) * COALESCE(costo_unitario, 0)
                             ELSE 0 END
                    ), 0), 2) AS compras_recibidas_30d,
                    SUM(CASE WHEN estado = 'recibido'
                                  AND datetime(fecha_surtido) >= datetime('now', '-30 days')
                             THEN 1 ELSE 0 END) AS recibidos_30d
                FROM pedidos
            `),

            dbGetSCM(`
                SELECT
                    SUM(CASE WHEN UPPER(COALESCE(estrategia_reposicion, 'PUSH')) = 'PUSH' THEN 1 ELSE 0 END) AS push,
                    SUM(CASE WHEN UPPER(COALESCE(estrategia_reposicion, 'PUSH')) = 'PULL' THEN 1 ELSE 0 END) AS pull
                FROM insumos
                WHERE estado = 'activo'
            `),

            dbAllSCM(`
                SELECT
                    i.id AS insumo_id,
                    i.nombre AS insumo_nombre,
                    COALESCE(SUM(m.cantidad), 0) AS consumo_30d,
                    COALESCE(inv.stock_actual, 0) AS stock_actual,
                    COALESCE(inv.stock_minimo, 0) AS stock_minimo
                FROM movimientos_inventario m
                INNER JOIN insumos i ON i.id = m.insumo_id
                LEFT JOIN inventario inv ON inv.insumo_id = i.id
                WHERE m.tipo = 'salida'
                  AND datetime(m.fecha) >= datetime('now', '-30 days')
                  AND i.estado = 'activo'
                GROUP BY i.id, i.nombre, inv.stock_actual, inv.stock_minimo
                ORDER BY consumo_30d DESC, i.nombre ASC
                LIMIT 10
            `),

            dbAllSCM(`
                SELECT
                    p.id,
                    p.nombre,
                    COUNT(DISTINCT i.id) AS insumos_asignados,
                    COUNT(DISTINCT CASE WHEN pe.estado IN ('pendiente','enviado','parcial') THEN pe.id END) AS pedidos_abiertos,
                    COALESCE(SUM(
                        CASE WHEN pe.estado IN ('pendiente','enviado','parcial')
                             THEN pe.cantidad - COALESCE(pe.cantidad_recibida, 0)
                             ELSE 0 END
                    ), 0) AS porciones_pendientes
                FROM proveedores p
                LEFT JOIN insumos i ON i.proveedor_id = p.id AND i.estado = 'activo'
                LEFT JOIN pedidos pe ON pe.proveedor_id = p.id
                WHERE p.estado = 'activo'
                GROUP BY p.id, p.nombre
                ORDER BY insumos_asignados DESC, p.nombre ASC
            `),

            obtenerSugerenciasReposicion()
        ]);

        const insumosActivos = Number(catalogo?.insumos_activos || 0);
        const productosTotal = Number(catalogo?.productos_total || 0);

        const coberturaProveedor = porcentajeSCM(cobertura?.con_proveedor, insumosActivos);
        const coberturaMinimo = porcentajeSCM(cobertura?.con_minimo, insumosActivos);
        const coberturaStock = porcentajeSCM(cobertura?.con_stock, insumosActivos);
        const coberturaEstrategia = porcentajeSCM(cobertura?.con_estrategia, insumosActivos);
        const coberturaRecetas = porcentajeSCM(catalogo?.productos_con_receta, productosTotal);

        const movimientos30 = Number(movimientos?.movimientos_30d || 0);
        const pedidosTotal = Number(ordenes?.pedidos_total || 0);
        const pedidosRecibidos = Number(ordenes?.recibidos || 0);

        const criterios = [
            {
                clave: 'proveedores',
                nombre: 'Insumos con proveedor',
                porcentaje: coberturaProveedor,
                peso: 15,
                puntos: Number((coberturaProveedor * 0.15).toFixed(1))
            },
            {
                clave: 'minimos',
                nombre: 'Stocks mínimos configurados',
                porcentaje: coberturaMinimo,
                peso: 20,
                puntos: Number((coberturaMinimo * 0.20).toFixed(1))
            },
            {
                clave: 'recetas',
                nombre: 'Productos con receta base',
                porcentaje: coberturaRecetas,
                peso: 20,
                puntos: Number((coberturaRecetas * 0.20).toFixed(1))
            },
            {
                clave: 'existencias',
                nombre: 'Insumos con existencia registrada',
                porcentaje: coberturaStock,
                peso: 15,
                puntos: Number((coberturaStock * 0.15).toFixed(1))
            },
            {
                clave: 'estrategias',
                nombre: 'Estrategias PUSH/PULL configuradas',
                porcentaje: coberturaEstrategia,
                peso: 10,
                puntos: Number((coberturaEstrategia * 0.10).toFixed(1))
            },
            {
                clave: 'movimientos',
                nombre: 'Trazabilidad de inventario',
                porcentaje: Math.min(100, movimientos30 * 10),
                peso: 10,
                puntos: Number(Math.min(10, movimientos30).toFixed(1))
            },
            {
                clave: 'pedidos',
                nombre: 'Uso del proceso de pedidos',
                porcentaje: pedidosTotal > 0 ? 100 : 0,
                peso: 5,
                puntos: pedidosTotal > 0 ? 5 : 0
            },
            {
                clave: 'recepciones',
                nombre: 'Ciclo de reposición completado',
                porcentaje: pedidosRecibidos > 0 ? 100 : 0,
                peso: 5,
                puntos: pedidosRecibidos > 0 ? 5 : 0
            }
        ];

        const puntaje = Math.round(
            criterios.reduce((total, criterio) => total + Number(criterio.puntos || 0), 0)
        );
        const nivel = nivelMadurezSCM(puntaje);

        const recomendaciones = [];
        if (coberturaProveedor < 100) {
            recomendaciones.push(`Asigna proveedor a ${Math.max(0, insumosActivos - Number(cobertura?.con_proveedor || 0))} insumos activos.`);
        }
        if (coberturaMinimo < 100) {
            recomendaciones.push(`Configura el stock mínimo de ${Math.max(0, insumosActivos - Number(cobertura?.con_minimo || 0))} insumos.`);
        }
        if (coberturaRecetas < 100) {
            recomendaciones.push(`Completa la receta base de ${Math.max(0, productosTotal - Number(catalogo?.productos_con_receta || 0))} productos.`);
        }
        if (coberturaStock < 70) {
            recomendaciones.push('Registra las existencias reales de los insumos para que las alertas y sugerencias representen la operación actual.');
        }
        if (movimientos30 < 10) {
            recomendaciones.push('Registra entradas y salidas de inventario de forma continua para fortalecer la trazabilidad y el cálculo PUSH.');
        }
        if (pedidosTotal === 0) {
            recomendaciones.push('Genera al menos un pedido de reposición desde Estrategia Logística para probar el flujo completo.');
        } else if (pedidosRecibidos === 0) {
            recomendaciones.push('Completa la recepción de un pedido para cerrar el ciclo pedido → inventario.');
        }
        if (Number(cobertura?.agotados || 0) > 0) {
            recomendaciones.push(`Revisa ${Number(cobertura?.agotados || 0)} insumos agotados y prioriza los que afectan más productos.`);
        }
        if (!recomendaciones.length) {
            recomendaciones.push('La configuración principal está completa. Mantén actualizados movimientos, mínimos y tiempos de reposición.');
        }

        const pedidosAbiertosPorInsumo = await dbAllSCM(`
            SELECT
                pe.id,
                pe.insumo_id,
                pe.estado,
                pe.cantidad,
                COALESCE(pe.cantidad_recibida, 0) AS cantidad_recibida
            FROM pedidos pe
            WHERE pe.estado IN ('pendiente','enviado','parcial')
            ORDER BY pe.id DESC
        `);

        const pedidoPorInsumo = new Map();
        for (const pedido of pedidosAbiertosPorInsumo) {
            if (!pedidoPorInsumo.has(Number(pedido.insumo_id))) {
                pedidoPorInsumo.set(Number(pedido.insumo_id), pedido);
            }
        }

        const atencion = sugerencias
            .filter(item => item.necesita_reposicion || item.configuracion_pendiente || Number(item.stock_actual) <= Number(item.stock_minimo))
            .map(item => {
                const pedido = pedidoPorInsumo.get(Number(item.insumo_id));
                return {
                    ...item,
                    pedido_abierto_id: pedido?.id || null,
                    pedido_estado: pedido?.estado || null,
                    pedido_pendiente: pedido
                        ? Math.max(0, Number(pedido.cantidad || 0) - Number(pedido.cantidad_recibida || 0))
                        : 0
                };
            })
            .sort((a, b) => {
                const aAgotado = Number(a.stock_actual) <= 0 ? 0 : 1;
                const bAgotado = Number(b.stock_actual) <= 0 ? 0 : 1;
                if (aAgotado !== bAgotado) return aAgotado - bAgotado;
                return Number(a.stock_actual) - Number(b.stock_actual);
            });

        await dbRunSCM(`
            UPDATE scm_config
            SET nivel_scm = ?, fecha_actualizacion = CURRENT_TIMESTAMP
            WHERE id = 1
        `, [nivel]);

        res.json({
            mensaje: 'Éxito',
            data: {
                kpis: {
                    productos_total: productosTotal,
                    productos_con_receta: Number(catalogo?.productos_con_receta || 0),
                    insumos_activos: insumosActivos,
                    proveedores_activos: Number(catalogo?.proveedores_activos || 0),
                    valor_inventario: Number(cobertura?.valor_inventario || 0),
                    agotados: Number(cobertura?.agotados || 0),
                    bajos: Number(cobertura?.bajos || 0),
                    normales: Number(cobertura?.normales || 0),
                    sugerencias_reposicion: sugerencias.filter(s => s.necesita_reposicion).length,
                    configuraciones_pendientes: sugerencias.filter(s => s.configuracion_pendiente).length,
                    pedidos_pendientes: Number(ordenes?.pendientes || 0),
                    pedidos_enviados: Number(ordenes?.enviados || 0),
                    pedidos_parciales: Number(ordenes?.parciales || 0),
                    pedidos_recibidos: Number(ordenes?.recibidos || 0),
                    pedidos_cancelados: Number(ordenes?.cancelados || 0),
                    valor_pendiente: Number(ordenes?.valor_pendiente || 0),
                    compras_recibidas_30d: Number(ordenes?.compras_recibidas_30d || 0),
                    recibidos_30d: Number(ordenes?.recibidos_30d || 0),
                    movimientos_30d: movimientos30,
                    entradas_30d: Number(movimientos?.entradas_30d || 0),
                    salidas_30d: Number(movimientos?.salidas_30d || 0)
                },
                madurez: {
                    puntaje,
                    nivel,
                    aclaracion: 'Diagnóstico interno del proyecto; no corresponde a una certificación externa.',
                    criterios,
                    recomendaciones
                },
                estrategias: {
                    push: Number(estrategias?.push || 0),
                    pull: Number(estrategias?.pull || 0)
                },
                stock: {
                    agotados: Number(cobertura?.agotados || 0),
                    bajos: Number(cobertura?.bajos || 0),
                    normales: Number(cobertura?.normales || 0)
                },
                top_consumo: topConsumo,
                proveedores,
                atencion
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================================
// ERP - ÓRDENES DE CLIENTES
// ============================================================

function enteroPositivoERP(valor){
    const n=Number(valor);
    return Number.isInteger(n)&&n>0?n:null;
}

function usuarioIdERP(req){
    const autenticado=Number(req.usuarioAutenticado?.id);
    if(Number.isInteger(autenticado)&&autenticado>0){
        return autenticado;
    }

    const n=Number(req.body?.usuario_id);
    return Number.isInteger(n)&&n>0?n:null;
}

function crearErrorERP(mensaje,status=400){
    const error=new Error(mensaje);
    error.status=status;
    return error;
}

function recalcularProductosERP(){
    return new Promise((resolve,reject)=>{
        recalcularDisponibilidadTodosProductos(error=>{
            if(error){
                return reject(error);
            }
            resolve();
        });
    });
}

// ============================================================
// GET /api/ordenes
// ============================================================

app.get('/api/ordenes',async(req,res)=>{
    try{
        const estado=String(req.query.estado||'todos').toLowerCase();

        const permitidos=[
            'todos',
            'pendiente',
            'preparacion',
            'entregado',
            'cancelado'
        ];

        if(!permitidos.includes(estado)){
            return res.status(400).json({
                error:'Estado de orden no válido.'
            });
        }

        const where=
            estado==='todos'
                ?''
                :'WHERE o.estado=?';

        const params=
            estado==='todos'
                ?[]
                :[estado];

        const ordenes=await dbAllSCM(`
            SELECT
                o.id,
                o.cliente_id,
                o.fecha,
                o.estado,
                o.total,
                o.usuario_id,
                o.inventario_aplicado,
                o.fecha_procesado,

                c.nombre AS cliente_nombre,
                c.correo AS cliente_correo,
                c.telefono AS cliente_telefono,
                c.empresa AS cliente_empresa,

                u.nombre AS usuario_nombre,

                COUNT(od.id) AS partidas,
                COALESCE(SUM(od.cantidad),0) AS productos_total

            FROM ordenes_empresariales o

            INNER JOIN clientes c
                ON c.id=o.cliente_id

            LEFT JOIN usuarios u
                ON u.id=o.usuario_id

            LEFT JOIN orden_detalle od
                ON od.orden_id=o.id

            ${where}

            GROUP BY
                o.id,
                o.cliente_id,
                o.fecha,
                o.estado,
                o.total,
                o.usuario_id,
                o.inventario_aplicado,
                o.fecha_procesado,
                c.nombre,
                c.correo,
                c.telefono,
                c.empresa,
                u.nombre

            ORDER BY
                o.fecha DESC,
                o.id DESC
        `,params);

        res.json({
            mensaje:'Éxito',
            data:ordenes
        });

    }catch(error){
        console.error(
            'Error cargando órdenes ERP:',
            error
        );

        res.status(500).json({
            error:'No se pudieron cargar las órdenes.'
        });
    }
});


// ============================================================
// GET /api/ordenes/:id
// ============================================================

app.get('/api/ordenes/:id',async(req,res)=>{
    try{
        const ordenId=
            enteroPositivoERP(req.params.id);

        if(!ordenId){
            return res.status(400).json({
                error:'ID de orden no válido.'
            });
        }

        const orden=await dbGetSCM(`
            SELECT
                o.*,

                c.nombre AS cliente_nombre,
                c.correo AS cliente_correo,
                c.telefono AS cliente_telefono,
                c.empresa AS cliente_empresa,

                u.nombre AS usuario_nombre

            FROM ordenes_empresariales o

            INNER JOIN clientes c
                ON c.id=o.cliente_id

            LEFT JOIN usuarios u
                ON u.id=o.usuario_id

            WHERE o.id=?
        `,[ordenId]);

        if(!orden){
            return res.status(404).json({
                error:'Orden no encontrada.'
            });
        }

        const productos=await dbAllSCM(`
            SELECT
                od.id,
                od.producto_id,
                od.cantidad,
                od.precio_unitario,
                od.subtotal,

                p.nombre AS producto_nombre,
                p.categoria,
                p.estado AS producto_estado

            FROM orden_detalle od

            INNER JOIN productos p
                ON p.id=od.producto_id

            WHERE od.orden_id=?

            ORDER BY od.id ASC
        `,[ordenId]);

        const historial=await dbAllSCM(`
            SELECT
                pe.*,
                u.nombre AS usuario_nombre

            FROM procesos_erp pe

            LEFT JOIN usuarios u
                ON u.id=pe.usuario_id

            WHERE pe.orden_id=?

            ORDER BY
                pe.fecha DESC,
                pe.id DESC
        `,[ordenId]);

        res.json({
            mensaje:'Éxito',

            data:{
                ...orden,
                productos,
                historial
            }
        });

    }catch(error){
        console.error(
            'Error consultando orden:',
            error
        );

        res.status(500).json({
            error:'No se pudo consultar la orden.'
        });
    }
});


// ============================================================
// POST /api/ordenes
// ============================================================

app.post('/api/ordenes',rutaExclusivaTienda(async(req,res)=>{
    let transaccion=false;

    try{
        const clienteId=
            enteroPositivoERP(
                req.body?.cliente_id
            );

        const usuarioId=
            usuarioIdERP(req);

        const productosEntrada=
            Array.isArray(req.body?.productos)
                ?req.body.productos
                :[];

        if(!clienteId){
            return res.status(400).json({
                error:'Selecciona un cliente válido.'
            });
        }

        if(!productosEntrada.length){
            return res.status(400).json({
                error:'La orden debe contener al menos un producto.'
            });
        }

        // CLIENTE CRM
        const cliente=await dbGetSCM(`
            SELECT
                id,
                nombre,
                correo,
                estado
            FROM clientes
            WHERE id=?
        `,[clienteId]);

        if(!cliente){
            return res.status(404).json({
                error:'El cliente no existe.'
            });
        }

        if(cliente.estado!=='activo'){
            return res.status(400).json({
                error:'El cliente está inactivo.'
            });
        }

        // AGRUPAR PRODUCTOS REPETIDOS
        const cantidades=new Map();

        for(const item of productosEntrada){
            const productoId=
                enteroPositivoERP(item?.producto_id);

            const cantidad=
                enteroPositivoERP(item?.cantidad);

            if(!productoId||!cantidad){
                return res.status(400).json({
                    error:'Producto o cantidad no válidos.'
                });
            }

            cantidades.set(
                productoId,
                (cantidades.get(productoId)||0)+cantidad
            );
        }

        // PRODUCTOS SCM
        const detalles=[];
        let total=0;

        for(const [productoId,cantidad] of cantidades.entries()){
            const producto=await dbGetSCM(`
                SELECT
                    id,
                    nombre,
                    precio,
                    estado,
                    stock_actual
                FROM productos
                WHERE id=?
            `,[productoId]);

            if(!producto){
                return res.status(404).json({
                    error:`El producto #${productoId} no existe.`
                });
            }

            if(producto.estado==='inactivo'){
                return res.status(400).json({
                    error:`${producto.nombre} está inactivo.`
                });
            }
            const disponibles=
                Number(
                    producto.stock_actual||0
                );

            if(
                producto.estado!=='disponible' ||
                disponibles<=0
            ){
                return res.status(400).json({
                    error:
                        `${producto.nombre} no está disponible actualmente.`
                });
            }

            if(cantidad>disponibles){
                return res.status(400).json({
                    error:
                        `Solo hay disponibilidad para ${disponibles} unidad(es) de ${producto.nombre}.`
                });
            }

            const precio=
                Number(producto.precio||0);

            const subtotal=
                Number(
                    (precio*cantidad).toFixed(2)
                );

            total+=subtotal;

            detalles.push({
                producto_id:producto.id,
                producto_nombre:producto.nombre,
                cantidad,
                precio_unitario:precio,
                subtotal
            });
        }

        total=
            Number(total.toFixed(2));

        // TRANSACCIÓN
        await dbRunSCM(
            'BEGIN IMMEDIATE TRANSACTION'
        );

        transaccion=true;

        const resultadoOrden=
            await dbRunSCM(`
                INSERT INTO ordenes_empresariales(
                    cliente_id,
                    estado,
                    total,
                    usuario_id,
                    inventario_aplicado
                )
                VALUES(
                    ?,
                    'pendiente',
                    ?,
                    ?,
                    0
                )
            `,[
                clienteId,
                total,
                usuarioId
            ]);

        const ordenId=
            resultadoOrden.lastID;

        for(const detalle of detalles){
            await dbRunSCM(`
                INSERT INTO orden_detalle(
                    orden_id,
                    producto_id,
                    cantidad,
                    precio_unitario,
                    subtotal
                )
                VALUES(?,?,?,?,?)
            `,[
                ordenId,
                detalle.producto_id,
                detalle.cantidad,
                detalle.precio_unitario,
                detalle.subtotal
            ]);
        }

        await dbRunSCM(`
            INSERT INTO procesos_erp(
                orden_id,
                tipo,
                descripcion,
                estado,
                usuario_id
            )
            VALUES(
                ?,
                'CREACION',
                ?,
                'pendiente',
                ?
            )
        `,[
            ordenId,
            `Orden #${ordenId} creada para ${cliente.nombre}.`,
            usuarioId
        ]);

        await dbRunSCM('COMMIT');

        transaccion=false;

        registrarActividad(
            usuarioId,
            'ALTA',
            'ERP',
            `Creó la orden #${ordenId} para ${cliente.nombre} por $${total.toFixed(2)}`,
            'orden',
            ordenId
        );

        res.status(201).json({
            mensaje:'Orden registrada correctamente.',
            id:ordenId,
            estado:'pendiente',
            total,
            productos:detalles
        });

    }catch(error){
        if(transaccion){
            try{
                await dbRunSCM('ROLLBACK');
            }catch(_){}
        }

        console.error(
            'Error creando orden:',
            error
        );

        res.status(500).json({
            error:'No se pudo registrar la orden.'
        });
    }
}));


// ============================================================
// PUT /api/ordenes/:id/estado
// ============================================================

app.put('/api/ordenes/:id/estado',rutaExclusivaTienda(async(req,res)=>{
    try{
        const ordenId=
            enteroPositivoERP(req.params.id);

        const nuevoEstado=
            String(
                req.body?.estado||''
            ).toLowerCase();

        const usuarioId=
            usuarioIdERP(req);

        if(!ordenId){
            return res.status(400).json({
                error:'ID de orden no válido.'
            });
        }

        const permitidos=[
            'pendiente',
            'preparacion',
            'entregado',
            'cancelado'
        ];

        if(!permitidos.includes(nuevoEstado)){
            return res.status(400).json({
                error:'Estado de orden no válido.'
            });
        }

        const orden=await dbGetSCM(`
            SELECT
                id,
                estado
            FROM ordenes_empresariales
            WHERE id=?
        `,[ordenId]);

        if(!orden){
            return res.status(404).json({
                error:'Orden no encontrada.'
            });
        }

        // FLUJO OPERATIVO
        const transiciones={

            pendiente:[
                'cancelado'
            ],

            preparacion:[
                'entregado'
            ],

            entregado:[],

            cancelado:[]
        };

        if(
            orden.estado!==nuevoEstado &&
            !(
                transiciones[orden.estado]||[]
            ).includes(nuevoEstado)
        ){
            return res.status(409).json({
                error:
                    `No se puede cambiar una orden de ${orden.estado} a ${nuevoEstado}.`
            });
        }

        if(orden.estado===nuevoEstado){
            return res.json({
                mensaje:'La orden ya tiene ese estado.',
                id:ordenId,
                estado:nuevoEstado
            });
        }

        // Condicionado al estado leído: si otra operación (p. ej. el procesamiento
        // que descuenta insumos) cambió la orden mientras tanto, no se pisa.
        const cambio=await dbRunSCM(`
            UPDATE ordenes_empresariales
            SET estado=?
            WHERE id=? AND estado=?
        `,[
            nuevoEstado,
            ordenId,
            orden.estado
        ]);

        if(cambio.changes!==1){
            return res.status(409).json({
                error:'La orden cambió mientras la actualizabas. Recarga e intenta de nuevo.'
            });
        }

        // Si se cancela un pedido de tienda con transferencia aún sin confirmar,
        // el pago pendiente queda rechazado (nunca se descontaron insumos).
        if(nuevoEstado==='cancelado'){
            await dbRunSCM(`
                UPDATE pagos
                SET estado='rechazado'
                WHERE pedido_id=? AND estado='pendiente'
            `,[ordenId]);
        }

        await dbRunSCM(`
            INSERT INTO procesos_erp(
                orden_id,
                tipo,
                descripcion,
                estado,
                usuario_id
            )
            VALUES(
                ?,
                'CAMBIO_ESTADO',
                ?,
                ?,
                ?
            )
        `,[
            ordenId,
            `La orden cambió de ${orden.estado} a ${nuevoEstado}.`,
            nuevoEstado,
            usuarioId
        ]);

        registrarActividad(
            usuarioId,
            'EDICION',
            'ERP',
            `Cambió la orden #${ordenId} de ${orden.estado} a ${nuevoEstado}`,
            'orden',
            ordenId
        );

        res.json({
            mensaje:'Estado actualizado correctamente.',
            id:ordenId,
            estado:nuevoEstado
        });

    }catch(error){
        console.error(
            'Error actualizando estado ERP:',
            error
        );

        res.status(500).json({
            error:'No se pudo actualizar el estado.'
        });
    }
}));


// ============================================================
// POST /api/ordenes/:id/procesar
// AUTOMATIZACIÓN ERP: CRM + SCM + INVENTARIO
// ============================================================

// ------------------------------------------------------------
// NÚCLEO DEL PROCESAMIENTO ERP (sin transacción propia)
// Valida orden/cliente/recetas/inventario, descuenta insumos, registra
// movimientos y CRM, y deja la orden en 'preparacion'.
// Debe llamarse dentro de una transacción abierta por quien la invoque.
// Lo usan el procesamiento manual del ERP y el checkout de la tienda.
// ------------------------------------------------------------
async function aplicarProcesamientoOrdenERP(ordenId,usuarioId,contexto={}){
    // ----------------------------------------------------
    // 1. ORDEN + CLIENTE CRM
    // ----------------------------------------------------
    const orden=await dbGetSCM(`
        SELECT
            o.id,
            o.cliente_id,
            o.estado,
            o.total,
            o.usuario_id,
            o.inventario_aplicado,
            o.fecha,
            c.nombre AS cliente_nombre,
            c.correo AS cliente_correo,
            c.estado AS cliente_estado
        FROM ordenes_empresariales o
        INNER JOIN clientes c
            ON c.id=o.cliente_id
        WHERE o.id=?
    `,[ordenId]);

    contexto.orden=orden;

    if(!orden){
        throw crearErrorERP(
            'Orden no encontrada.',
            404
        );
    }

    if(orden.estado!=='pendiente'){
        throw crearErrorERP(
            'Solo una orden pendiente puede iniciar preparación.',
            409
        );
    }

    if(Number(orden.inventario_aplicado||0)===1){
        throw crearErrorERP(
            'El inventario de esta orden ya fue procesado.',
            409
        );
    }

    if(orden.cliente_estado!=='activo'){
        throw crearErrorERP(
            'El cliente asociado a la orden está inactivo.',
            409
        );
    }

    // ----------------------------------------------------
    // 2. PRODUCTOS DE LA ORDEN
    // ----------------------------------------------------
    const productos=await dbAllSCM(`
        SELECT
            od.producto_id,
            od.cantidad,
            od.precio_unitario,
            od.subtotal,
            p.nombre AS producto_nombre,
            p.estado AS producto_estado
        FROM orden_detalle od
        INNER JOIN productos p
            ON p.id=od.producto_id
        WHERE od.orden_id=?
        ORDER BY od.id ASC
    `,[ordenId]);

    if(!productos.length){
        throw crearErrorERP(
            'La orden no contiene productos.',
            409
        );
    }

    // ----------------------------------------------------
    // 3. RECETAS Y REQUERIMIENTOS DE INSUMOS
    // ----------------------------------------------------
    const requerimientos=new Map();
    const movimientosDetalle=[];

    for(const producto of productos){
        if(producto.producto_estado==='inactivo'){
            throw crearErrorERP(
                `El producto ${producto.producto_nombre} se encuentra inactivo.`,
                409
            );
        }

        const receta=await dbAllSCM(`
            SELECT
                pi.insumo_id,
                pi.porciones_requeridas,
                i.nombre AS insumo_nombre,
                i.estado AS insumo_estado,
                COALESCE(inv.stock_actual,0) AS stock_actual,
                COALESCE(inv.stock_minimo,0) AS stock_minimo
            FROM producto_insumo pi
            INNER JOIN insumos i
                ON i.id=pi.insumo_id
            LEFT JOIN inventario inv
                ON inv.insumo_id=i.id
            WHERE pi.producto_id=?
        `,[producto.producto_id]);

        if(!receta.length){
            throw crearErrorERP(
                `El producto ${producto.producto_nombre} no tiene una receta configurada.`,
                409
            );
        }

        for(const ingrediente of receta){
            if(ingrediente.insumo_estado!=='activo'){
                throw crearErrorERP(
                    `El insumo ${ingrediente.insumo_nombre} está inactivo.`,
                    409
                );
            }

            const cantidadNecesaria=
                Number(ingrediente.porciones_requeridas||0) *
                Number(producto.cantidad||0);

            if(!Number.isInteger(cantidadNecesaria) || cantidadNecesaria<=0){
                throw crearErrorERP(
                    `La receta de ${producto.producto_nombre} contiene una cantidad inválida.`,
                    409
                );
            }

            const actual=
                requerimientos.get(
                    ingrediente.insumo_id
                );

            if(actual){
                actual.cantidad+=cantidadNecesaria;
            }else{
                requerimientos.set(
                    ingrediente.insumo_id,
                    {
                        insumo_id:ingrediente.insumo_id,
                        nombre:ingrediente.insumo_nombre,
                        stock_actual:Number(ingrediente.stock_actual||0),
                        stock_minimo:Number(ingrediente.stock_minimo||0),
                        cantidad:cantidadNecesaria
                    }
                );
            }

            movimientosDetalle.push({
                producto_id:producto.producto_id,
                producto_nombre:producto.producto_nombre,
                insumo_id:ingrediente.insumo_id,
                insumo_nombre:ingrediente.insumo_nombre,
                cantidad:cantidadNecesaria
            });
        }
    }

    if(requerimientos.size===0){
        throw crearErrorERP(
            'No se encontraron insumos para procesar la orden.',
            409
        );
    }

    // ----------------------------------------------------
    // 4. VALIDAR TODO EL INVENTARIO ANTES DE DESCONTAR
    // ----------------------------------------------------
    for(const requerimiento of requerimientos.values()){
        if(requerimiento.stock_actual < requerimiento.cantidad){
            const faltante=
                requerimiento.cantidad -
                requerimiento.stock_actual;

            throw crearErrorERP(
                `Inventario insuficiente de ${requerimiento.nombre}. ` +
                `Se necesitan ${requerimiento.cantidad}, ` +
                `hay ${requerimiento.stock_actual} y faltan ${faltante}.`,
                409
            );
        }
    }

    // ----------------------------------------------------
    // 5. HISTORIAL: INICIO + VALIDACIONES
    // ----------------------------------------------------
    await dbRunSCM(`
        INSERT INTO procesos_erp(
            orden_id,tipo,descripcion,estado,usuario_id
        )
        VALUES(
            ?,'PROCESAMIENTO',?,'procesando',?
        )
    `,[
        ordenId,
        `Se inició el procesamiento automático de la orden #${ordenId}.`,
        usuarioId
    ]);

    await dbRunSCM(`
        INSERT INTO procesos_erp(
            orden_id,tipo,descripcion,estado,usuario_id
        )
        VALUES(
            ?,'VALIDACION_CLIENTE',?,'correcto',?
        )
    `,[
        ordenId,
        `Cliente ${orden.cliente_nombre} validado correctamente.`,
        usuarioId
    ]);

    await dbRunSCM(`
        INSERT INTO procesos_erp(
            orden_id,tipo,descripcion,estado,usuario_id
        )
        VALUES(
            ?,'VALIDACION_INVENTARIO',?,'correcto',?
        )
    `,[
        ordenId,
        `Existencias suficientes para ${requerimientos.size} insumo(s).`,
        usuarioId
    ]);

    // ----------------------------------------------------
    // 6. DESCONTAR INVENTARIO
    // ----------------------------------------------------
    const insumosDescontados=[];

    for(const requerimiento of requerimientos.values()){
        const resultado=await dbRunSCM(`
            UPDATE inventario
            SET
                stock_actual=stock_actual-?,
                fecha_actualizacion=CURRENT_TIMESTAMP
            WHERE
                insumo_id=?
                AND stock_actual>=?
        `,[
            requerimiento.cantidad,
            requerimiento.insumo_id,
            requerimiento.cantidad
        ]);

        if(resultado.changes!==1){
            throw crearErrorERP(
                `El inventario de ${requerimiento.nombre} cambió durante el procesamiento.`,
                409
            );
        }

        insumosDescontados.push({
            insumo_id:requerimiento.insumo_id,
            nombre:requerimiento.nombre,
            stock_anterior:requerimiento.stock_actual,
            utilizado:requerimiento.cantidad,
            stock_actual:
                requerimiento.stock_actual-
                requerimiento.cantidad
        });
    }

    // ----------------------------------------------------
    // 7. MOVIMIENTOS DE INVENTARIO
    // ----------------------------------------------------
    for(const movimiento of movimientosDetalle){
        await dbRunSCM(`
            INSERT INTO movimientos_inventario(
                producto_id,
                insumo_id,
                tipo,
                cantidad,
                motivo,
                usuario_id
            )
            VALUES(
                ?,?,'salida',?,?,?
            )
        `,[
            movimiento.producto_id,
            movimiento.insumo_id,
            movimiento.cantidad,
            `venta ERP orden #${ordenId}`,
            usuarioId
        ]);
    }

    await dbRunSCM(`
        INSERT INTO procesos_erp(
            orden_id,tipo,descripcion,estado,usuario_id
        )
        VALUES(
            ?,'ACTUALIZACION_INVENTARIO',?,'correcto',?
        )
    `,[
        ordenId,
        `Se descontaron existencias de ${requerimientos.size} insumo(s).`,
        usuarioId
    ]);

    await dbRunSCM(`
        INSERT INTO procesos_erp(
            orden_id,tipo,descripcion,estado,usuario_id
        )
        VALUES(
            ?,'MOVIMIENTOS_INVENTARIO',?,'correcto',?
        )
    `,[
        ordenId,
        `Se registraron ${movimientosDetalle.length} movimiento(s) de salida.`,
        usuarioId
    ]);

    // ----------------------------------------------------
    // 8. INTEGRACIÓN CRM
    // ----------------------------------------------------
    await dbRunSCM(`
        INSERT INTO interacciones(
            cliente_id,
            usuario_id,
            tipo,
            descripcion
        )
        VALUES(
            ?,?,'Venta ERP',?
        )
    `,[
        orden.cliente_id,
        usuarioId,
        `Orden #${ordenId} enviada a preparación por $${Number(orden.total||0).toFixed(2)}.`
    ]);

    await dbRunSCM(`
        INSERT INTO procesos_erp(
            orden_id,tipo,descripcion,estado,usuario_id
        )
        VALUES(
            ?,'INTEGRACION_CRM',?,'correcto',?
        )
    `,[
        ordenId,
        `La operación fue registrada en el historial CRM de ${orden.cliente_nombre}.`,
        usuarioId
    ]);

    // ----------------------------------------------------
    // 9. FINALIZAR ORDEN
    // ----------------------------------------------------
    const actualizacionOrden=await dbRunSCM(`
        UPDATE ordenes_empresariales
        SET
            estado='preparacion',
            inventario_aplicado=1,
            fecha_procesado=CURRENT_TIMESTAMP
        WHERE
            id=?
            AND estado='pendiente'
            AND COALESCE(inventario_aplicado,0)=0
    `,[ordenId]);

    if(actualizacionOrden.changes!==1){
        throw crearErrorERP(
            'La orden cambió durante el procesamiento. Intenta nuevamente.',
            409
        );
    }

    await dbRunSCM(`
        INSERT INTO procesos_erp(
            orden_id,tipo,descripcion,estado,usuario_id
        )
        VALUES(
            ?,'FINALIZACION',?,'preparacion',?
        )
    `,[
        ordenId,
        `Orden #${ordenId} procesada correctamente y enviada a preparación.`,
        usuarioId
    ]);

    return {
        orden,
        requerimientos,
        insumosDescontados,
        movimientosDetalle
    };
}

// Después del COMMIT: recalcula disponibilidad SCM y revisa reposición PUSH.
async function completarProcesamientoOrdenERP(requerimientos,usuarioId){
    // ----------------------------------------------------
    // 11. RECALCULAR DISPONIBILIDAD SCM
    // ----------------------------------------------------
    try{
        await recalcularProductosERP();
    }catch(errorRecalculo){
        console.warn(
            'La orden se procesó, pero hubo un error recalculando productos:',
            errorRecalculo.message
        );
    }

    // ----------------------------------------------------
    // 12. VERIFICAR REPOSICIÓN AUTOMÁTICA PUSH
    // ----------------------------------------------------
    const reposicionesAutomaticas=[];

    for(const requerimiento of requerimientos.values()){
        try{
            const resultadoPush=
                await verificarReposicionAutomaticaPush(
                    requerimiento.insumo_id,
                    usuarioId
                );

            if(resultadoPush?.creado){
                reposicionesAutomaticas.push({
                    insumo_id:requerimiento.insumo_id,
                    insumo:requerimiento.nombre,
                    pedido_id:resultadoPush.pedido_id
                });
            }
        }catch(errorPush){
            console.warn(
                `No se pudo verificar PUSH del insumo ${requerimiento.insumo_id}:`,
                errorPush.message
            );
        }
    }

    return reposicionesAutomaticas;
}

async function procesarOrdenERPBackend(req,res){
    const ordenId=
        enteroPositivoERP(
            req.params?.id ||
            req.body?.orden_id
        );

    const usuarioId=
        usuarioIdERP(req);

    let transaccion=false;
    const contexto={};

    if(!ordenId){
        return res.status(400).json({
            error:'ID de orden no válido.'
        });
    }

    try{
        // Bloquea escrituras concurrentes mientras validamos y descontamos.
        await dbRunSCM(
            'BEGIN IMMEDIATE TRANSACTION'
        );
        transaccion=true;

        const {
            orden,
            requerimientos,
            insumosDescontados,
            movimientosDetalle
        }=await aplicarProcesamientoOrdenERP(
            ordenId,
            usuarioId,
            contexto
        );

        // ----------------------------------------------------
        // 10. CONFIRMAR TRANSACCIÓN
        // ----------------------------------------------------
        await dbRunSCM('COMMIT');
        transaccion=false;

        const reposicionesAutomaticas=
            await completarProcesamientoOrdenERP(
                requerimientos,
                usuarioId
            );

        registrarActividad(
            usuarioId,
            'INVENTARIO',
            'ERP',
            `Procesó automáticamente la orden #${ordenId}; se descontaron ${requerimientos.size} insumos`,
            'orden',
            ordenId
        );

        return res.json({
            mensaje:'Orden procesada correctamente.',
            orden_id:ordenId,
            estado:'preparacion',
            inventario_aplicado:true,
            cliente:{
                id:orden.cliente_id,
                nombre:orden.cliente_nombre
            },
            total:Number(orden.total||0),
            insumos_descontados:insumosDescontados,
            movimientos_registrados:movimientosDetalle.length,
            reposiciones_automaticas:reposicionesAutomaticas,
            pasos:[
                {paso:'Cliente validado',estado:'correcto'},
                {paso:'Productos y recetas validados',estado:'correcto'},
                {paso:'Inventario validado',estado:'correcto'},
                {paso:'Inventario actualizado',estado:'correcto'},
                {paso:'Movimientos registrados',estado:'correcto'},
                {paso:'CRM actualizado',estado:'correcto'},
                {paso:'Disponibilidad recalculada',estado:'correcto'},
                {paso:'Orden enviada a preparación',estado:'correcto'}
            ]
        });

    }catch(error){
        if(transaccion){
            try{
                await dbRunSCM('ROLLBACK');
            }catch(errorRollback){
                console.error(
                    'Error ejecutando ROLLBACK:',
                    errorRollback
                );
            }
        }

        // El intento fallido se registra fuera de la transacción.
        if(contexto.orden){
            try{
                await dbRunSCM(`
                    INSERT INTO procesos_erp(
                        orden_id,tipo,descripcion,estado,usuario_id
                    )
                    VALUES(
                        ?,'ERROR_PROCESAMIENTO',?,'error',?
                    )
                `,[
                    ordenId,
                    error.message,
                    usuarioId
                ]);
            }catch(errorHistorial){
                console.warn(
                    'No se pudo registrar el fallo ERP:',
                    errorHistorial.message
                );
            }
        }

        console.error(
            `Error procesando orden #${ordenId}:`,
            error
        );

        return res.status(
            error.status||500
        ).json({
            error:
                error.message||
                'No se pudo procesar la orden.'
        });
    }
}

app.post(
    '/api/ordenes/:id/procesar',
    rutaExclusivaTienda(procesarOrdenERPBackend)
);

// Alias compatible con la especificación académica.
app.post(
    '/api/ordenes/procesar',
    rutaExclusivaTienda(procesarOrdenERPBackend)
);


// ============================================================
// ERP - NIVEL DE IMPLEMENTACIÓN Y MÉTRICAS EMPRESARIALES
// ============================================================

const NIVELES_ERP = [
    'Básico',
    'Integrado',
    'Automatizado',
    'Optimizado'
];

function porcentajeNivelERP(nivel){
    const mapa={
        'Básico':25,
        'Integrado':50,
        'Automatizado':75,
        'Optimizado':100
    };

    return mapa[nivel]||25;
}

async function evaluarEstadoERP(){
    const [
        configuracion,
        clientes,
        productos,
        inventario,
        ordenes,
        automatizacion,
        crmVentas,
        scmEstrategias
    ]=await Promise.all([

        dbGetSCM(`
            SELECT
                id,
                nivel,
                fecha_actualizacion
            FROM erp_config
            WHERE id=1
        `),

        dbGetSCM(`
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN estado='activo' THEN 1 ELSE 0 END) AS activos
            FROM clientes
        `),

        dbGetSCM(`
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN estado<>'inactivo' THEN 1 ELSE 0 END) AS operativos
            FROM productos
        `),

        dbGetSCM(`
            SELECT
                COUNT(*) AS registros,
                COALESCE(SUM(stock_actual),0) AS existencias
            FROM inventario
        `),

        dbGetSCM(`
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN inventario_aplicado=1 THEN 1 ELSE 0 END) AS procesadas
            FROM ordenes_empresariales
        `),

        dbGetSCM(`
            SELECT
                COUNT(*) AS movimientos
            FROM movimientos_inventario
            WHERE tipo='salida'
              AND motivo LIKE 'venta ERP orden #%'
        `),

        dbGetSCM(`
            SELECT
                COUNT(*) AS interacciones
            FROM interacciones
            WHERE tipo='Venta ERP'
        `),

        dbGetSCM(`
            SELECT
                COUNT(*) AS configurados
            FROM insumos
            WHERE estado='activo'
              AND UPPER(COALESCE(estrategia_reposicion,'')) IN ('PUSH','PULL')
        `)
    ]);

    const totalClientes=Number(clientes?.total||0);
    const clientesActivos=Number(clientes?.activos||0);
    const totalProductos=Number(productos?.total||0);
    const productosOperativos=Number(productos?.operativos||0);
    const registrosInventario=Number(inventario?.registros||0);
    const ordenesTotal=Number(ordenes?.total||0);
    const ordenesProcesadas=Number(ordenes?.procesadas||0);
    const movimientosVenta=Number(automatizacion?.movimientos||0);
    const interaccionesVenta=Number(crmVentas?.interacciones||0);
    const estrategiasConfiguradas=Number(scmEstrategias?.configurados||0);

    const criterios=[
        {
            id:'centralizacion',
            nombre:'Datos centrales disponibles',
            descripcion:'CRM, productos SCM e inventario están disponibles para el ERP.',
            cumplido:
                totalClientes>0 &&
                totalProductos>0 &&
                registrosInventario>0
        },
        {
            id:'integracion',
            nombre:'Integración CRM + ERP + SCM',
            descripcion:'Existen órdenes que relacionan clientes con productos.',
            cumplido:ordenesTotal>0
        },
        {
            id:'automatizacion',
            nombre:'Automatización de inventario',
            descripcion:'Al menos una orden ha descontado inventario y generado movimientos automáticamente.',
            cumplido:
                ordenesProcesadas>0 &&
                movimientosVenta>0
        },
        {
            id:'crm',
            nombre:'Historial comercial integrado',
            descripcion:'Las ventas ERP quedan registradas en el historial CRM del cliente.',
            cumplido:interaccionesVenta>0
        },
        {
            id:'scm',
            nombre:'SCM conectado a reposición',
            descripcion:'Los insumos activos cuentan con estrategia PUSH o PULL.',
            cumplido:estrategiasConfiguradas>0
        },
        {
            id:'optimizacion',
            nombre:'Operación con datos suficientes',
            descripcion:'Existen al menos tres órdenes procesadas para analizar comportamiento operativo.',
            cumplido:ordenesProcesadas>=3
        }
    ];

    let nivelSugerido='Básico';

    if(
        criterios.find(c=>c.id==='centralizacion')?.cumplido &&
        criterios.find(c=>c.id==='integracion')?.cumplido
    ){
        nivelSugerido='Integrado';
    }

    if(
        nivelSugerido==='Integrado' &&
        criterios.find(c=>c.id==='automatizacion')?.cumplido &&
        criterios.find(c=>c.id==='crm')?.cumplido
    ){
        nivelSugerido='Automatizado';
    }

    if(
        nivelSugerido==='Automatizado' &&
        criterios.find(c=>c.id==='scm')?.cumplido &&
        criterios.find(c=>c.id==='optimizacion')?.cumplido
    ){
        nivelSugerido='Optimizado';
    }

    const nivelActual=
        NIVELES_ERP.includes(configuracion?.nivel)
            ?configuracion.nivel
            :'Básico';

    return {
        nivel:nivelActual,
        nivel_sugerido:nivelSugerido,
        progreso:porcentajeNivelERP(nivelActual),
        progreso_sugerido:porcentajeNivelERP(nivelSugerido),
        fecha_actualizacion:configuracion?.fecha_actualizacion||null,
        criterios,
        resumen:{
            clientes_total:totalClientes,
            clientes_activos:clientesActivos,
            productos_total:totalProductos,
            productos_operativos:productosOperativos,
            registros_inventario:registrosInventario,
            ordenes_total:ordenesTotal,
            ordenes_procesadas:ordenesProcesadas,
            movimientos_venta:movimientosVenta,
            interacciones_venta:interaccionesVenta,
            estrategias_configuradas:estrategiasConfiguradas
        }
    };
}

app.get('/api/erp/estado',async(req,res)=>{
    try{
        const estado=await evaluarEstadoERP();

        res.json({
            mensaje:'Éxito',
            data:estado
        });

    }catch(error){
        console.error('Error evaluando estado ERP:',error);
        res.status(500).json({
            error:'No se pudo evaluar el nivel ERP.'
        });
    }
});

app.put('/api/erp/estado',async(req,res)=>{
    try{
        const nivel=String(req.body?.nivel||'').trim();
        const usuarioId=usuarioIdERP(req);

        if(!NIVELES_ERP.includes(nivel)){
            return res.status(400).json({
                error:'Nivel ERP no válido.'
            });
        }

        await dbRunSCM(`
            INSERT INTO erp_config(
                id,
                nivel,
                fecha_actualizacion
            )
            VALUES(
                1,
                ?,
                CURRENT_TIMESTAMP
            )
            ON CONFLICT(id)
            DO UPDATE SET
                nivel=excluded.nivel,
                fecha_actualizacion=CURRENT_TIMESTAMP
        `,[nivel]);

        registrarActividad(
            usuarioId,
            'EDICION',
            'ERP',
            `Actualizó el nivel de implementación ERP a ${nivel}`,
            'erp_config',
            1
        );

        const estado=await evaluarEstadoERP();

        res.json({
            mensaje:'Nivel ERP actualizado correctamente.',
            data:estado
        });

    }catch(error){
        console.error('Error actualizando nivel ERP:',error);
        res.status(500).json({
            error:'No se pudo actualizar el nivel ERP.'
        });
    }
});

app.get('/api/erp/metricas',async(req,res)=>{
    try{
        const [
            ventas,
            productosVendidos,
            clientes,
            inventario,
            estados,
            ventasPorMes,
            topProductos,
            ventasPorCategoria,
            recientes
        ]=await Promise.all([

            dbGetSCM(`
                SELECT
                    COUNT(*) AS ordenes_procesadas,
                    ROUND(COALESCE(SUM(total),0),2) AS ventas_totales,
                    ROUND(
                        CASE
                            WHEN COUNT(*)>0
                            THEN COALESCE(SUM(total),0)/COUNT(*)
                            ELSE 0
                        END,
                        2
                    ) AS ticket_promedio,
                    COUNT(DISTINCT cliente_id) AS clientes_con_compra
                FROM ordenes_empresariales
                WHERE inventario_aplicado=1
            `),

            dbGetSCM(`
                SELECT
                    COALESCE(SUM(od.cantidad),0) AS total
                FROM orden_detalle od
                INNER JOIN ordenes_empresariales o
                    ON o.id=od.orden_id
                WHERE o.inventario_aplicado=1
            `),

            dbGetSCM(`
                SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN estado='activo' THEN 1 ELSE 0 END) AS activos
                FROM clientes
            `),

            dbGetSCM(`
                SELECT
                    COUNT(*) AS insumos_total,
                    COALESCE(SUM(stock_actual),0) AS inventario_disponible,
                    SUM(CASE WHEN stock_actual<=0 THEN 1 ELSE 0 END) AS agotados,
                    SUM(
                        CASE
                            WHEN stock_actual>0
                             AND stock_actual<=stock_minimo
                            THEN 1 ELSE 0
                        END
                    ) AS bajos,
                    SUM(CASE WHEN stock_actual>stock_minimo THEN 1 ELSE 0 END) AS normales
                FROM inventario
            `),

            dbGetSCM(`
                SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN estado='pendiente' THEN 1 ELSE 0 END) AS pendientes,
                    SUM(CASE WHEN estado='preparacion' THEN 1 ELSE 0 END) AS preparacion,
                    SUM(CASE WHEN estado='entregado' THEN 1 ELSE 0 END) AS entregadas,
                    SUM(CASE WHEN estado='cancelado' THEN 1 ELSE 0 END) AS canceladas
                FROM ordenes_empresariales
            `),

            dbAllSCM(`
                SELECT
                    strftime(
                        '%Y-%m',
                        COALESCE(fecha_procesado,fecha),
                        'localtime'
                    ) AS periodo,
                    ROUND(SUM(total),2) AS ventas,
                    COUNT(*) AS ordenes
                FROM ordenes_empresariales
                WHERE inventario_aplicado=1
                  AND datetime(COALESCE(fecha_procesado,fecha)) >= datetime('now','-6 months')
                GROUP BY periodo
                ORDER BY periodo ASC
            `),

            dbAllSCM(`
                SELECT
                    p.id,
                    p.nombre,
                    SUM(od.cantidad) AS cantidad,
                    ROUND(SUM(od.subtotal),2) AS importe
                FROM orden_detalle od
                INNER JOIN ordenes_empresariales o
                    ON o.id=od.orden_id
                INNER JOIN productos p
                    ON p.id=od.producto_id
                WHERE o.inventario_aplicado=1
                GROUP BY p.id,p.nombre
                ORDER BY cantidad DESC,importe DESC
                LIMIT 7
            `),

            dbAllSCM(`
                SELECT
                    COALESCE(NULLIF(TRIM(p.categoria),''),'Sin categoría') AS categoria,
                    SUM(od.cantidad) AS cantidad,
                    ROUND(SUM(od.subtotal),2) AS ventas
                FROM orden_detalle od
                INNER JOIN ordenes_empresariales o
                    ON o.id=od.orden_id
                INNER JOIN productos p
                    ON p.id=od.producto_id
                WHERE o.inventario_aplicado=1
                GROUP BY COALESCE(NULLIF(TRIM(p.categoria),''),'Sin categoría')
                ORDER BY ventas DESC
            `),

            dbAllSCM(`
                SELECT
                    o.id,
                    o.fecha,
                    o.fecha_procesado,
                    o.estado,
                    o.total,
                    o.inventario_aplicado,
                    c.nombre AS cliente_nombre,
                    COALESCE(SUM(od.cantidad),0) AS productos_total
                FROM ordenes_empresariales o
                INNER JOIN clientes c
                    ON c.id=o.cliente_id
                LEFT JOIN orden_detalle od
                    ON od.orden_id=o.id
                GROUP BY
                    o.id,
                    o.fecha,
                    o.fecha_procesado,
                    o.estado,
                    o.total,
                    o.inventario_aplicado,
                    c.nombre
                ORDER BY o.fecha DESC,o.id DESC
                LIMIT 8
            `)
        ]);

        const productosDisponibles=await dbGetSCM(`
            SELECT COUNT(*) AS total
            FROM productos
            WHERE estado='disponible'
              AND COALESCE(stock_actual,0)>0
        `);

        const estadoERP=await evaluarEstadoERP();

        res.json({
            mensaje:'Éxito',
            data:{
                ventas_totales:Number(ventas?.ventas_totales||0),
                ordenes_procesadas:Number(ventas?.ordenes_procesadas||0),
                productos_vendidos:Number(productosVendidos?.total||0),
                clientes_activos:Number(clientes?.activos||0),
                clientes_con_compra:Number(ventas?.clientes_con_compra||0),
                inventario_disponible:Number(inventario?.inventario_disponible||0),
                productos_disponibles:Number(productosDisponibles?.total||0),
                ticket_promedio:Number(ventas?.ticket_promedio||0),
                ordenes:{
                    total:Number(estados?.total||0),
                    pendientes:Number(estados?.pendientes||0),
                    preparacion:Number(estados?.preparacion||0),
                    entregadas:Number(estados?.entregadas||0),
                    canceladas:Number(estados?.canceladas||0)
                },
                inventario:{
                    insumos_total:Number(inventario?.insumos_total||0),
                    agotados:Number(inventario?.agotados||0),
                    bajos:Number(inventario?.bajos||0),
                    normales:Number(inventario?.normales||0)
                },
                ventas_por_mes:ventasPorMes,
                productos_mas_vendidos:topProductos,
                ventas_por_categoria:ventasPorCategoria,
                ordenes_recientes:recientes,
                nivel_erp:estadoERP.nivel,
                nivel_sugerido:estadoERP.nivel_sugerido,
                integracion:{
                    crm:Number(clientes?.total||0)>0,
                    erp:Number(estados?.total||0)>0,
                    scm:Number(inventario?.insumos_total||0)>0,
                    automatizacion:Number(ventas?.ordenes_procesadas||0)>0
                }
            }
        });

    }catch(error){
        console.error('Error cargando métricas ERP:',error);
        res.status(500).json({
            error:'No se pudieron cargar las métricas ERP.'
        });
    }
});

// ============================================================
// GET /api/erp/resumen
// ============================================================

app.get('/api/erp/resumen',async(req,res)=>{
    try{
        const[
            clientes,
            ordenes,
            productos,
            inventario,
            recientes
        ]=await Promise.all([

            dbGetSCM(`
                SELECT COUNT(*) AS total
                FROM clientes
                WHERE estado='activo'
            `),

            dbGetSCM(`
                SELECT
                    COUNT(*) AS total,

                    SUM(
                        CASE
                            WHEN estado='pendiente'
                            THEN 1
                            ELSE 0
                        END
                    ) AS pendientes,

                    SUM(
                        CASE
                            WHEN estado='preparacion'
                            THEN 1
                            ELSE 0
                        END
                    ) AS preparacion,

                    SUM(
                        CASE
                            WHEN estado='entregado'
                            THEN 1
                            ELSE 0
                        END
                    ) AS entregadas

                FROM ordenes_empresariales
            `),

            dbGetSCM(`
                SELECT COUNT(*) AS total
                FROM productos
                WHERE estado='disponible'
            `),

            dbGetSCM(`
                SELECT
                    COALESCE(
                        SUM(stock_actual),
                        0
                    ) AS porciones,

                    SUM(
                        CASE
                            WHEN stock_actual<=stock_minimo
                            THEN 1
                            ELSE 0
                        END
                    ) AS atencion

                FROM inventario
            `),

            dbAllSCM(`
                SELECT
                    o.id,
                    o.fecha,
                    o.estado,
                    o.total,
                    c.nombre AS cliente_nombre

                FROM ordenes_empresariales o

                INNER JOIN clientes c
                    ON c.id=o.cliente_id

                ORDER BY
                    o.fecha DESC,
                    o.id DESC

                LIMIT 5
            `)
        ]);

        res.json({
            mensaje:'Éxito',

            data:{
                clientes_activos:
                    Number(clientes?.total||0),

                ordenes_total:
                    Number(ordenes?.total||0),

                ordenes_pendientes:
                    Number(ordenes?.pendientes||0),

                ordenes_preparacion:
                    Number(ordenes?.preparacion||0),

                ordenes_entregadas:
                    Number(ordenes?.entregadas||0),

                productos_disponibles:
                    Number(productos?.total||0),

                inventario_porciones:
                    Number(inventario?.porciones||0),

                insumos_atencion:
                    Number(inventario?.atencion||0),

                ordenes_recientes:
                    recientes
            }
        });

    }catch(error){
        console.error(
            'Error cargando resumen ERP:',
            error
        );

        res.status(500).json({
            error:'No se pudo cargar el resumen ERP.'
        });
    }
});

// ============================================================
// INICIAR SERVIDOR
// ============================================================
app.listen(PORT, () => {
    console.log(`Servidor corriendo en http://localhost:${PORT}`);
});