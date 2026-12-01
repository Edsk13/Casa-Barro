// 1. INYECCIÓN DE COMPONENTES
async function cargarComponente(id, ruta) {
    const contenedor = document.getElementById(id);
    // Si la página no utiliza este componente, no hacemos nada.
    if (!contenedor) return;
    try {
        const respuesta = await fetch(ruta, {
            cache: "no-store"
        });
        if (!respuesta.ok) {
            throw new Error(
                `No se pudo cargar ${ruta}. HTTP ${respuesta.status}`
            );
        }
        const html = await respuesta.text();
        contenedor.innerHTML = html;
        console.log(`Componente cargado correctamente: ${ruta}`);
    } catch (error) {
        console.error(
            `Error cargando el componente ${ruta}:`,
            error
        );
    }
}

// ============================================================
// SEGURIDAD, SESIÓN Y PERMISOS DE INTERFAZ
// ============================================================

const fetchCasaBarroOriginal = window.fetch.bind(window);

window.fetch = function(recurso, opciones = {}) {
    const config = { ...opciones };
    const headers = new Headers(
        config.headers ||
        (recurso instanceof Request ? recurso.headers : undefined)
    );

    try {
        const url = new URL(
            typeof recurso === 'string' ? recurso : recurso.url,
            window.location.origin
        );

        const esApiCasaBarro =
            url.pathname.startsWith('/api/') &&
            (
                url.origin === window.location.origin ||
                url.hostname === 'localhost' ||
                url.hostname === '127.0.0.1'
            );

        const token = localStorage.getItem('casaBarro_token');

        if (esApiCasaBarro && token) {
            headers.set('Authorization', `Bearer ${token}`);
        }
    } catch (_) {}

    config.headers = headers;
    return fetchCasaBarroOriginal(recurso, config);
};

const ROLES_UI_CASA_BARRO = ['admin', 'vendedor', 'logistica', 'soporte'];

const PAGINAS_POR_ROL_CASA_BARRO = {
    'admin.html': ['admin', 'vendedor', 'logistica', 'soporte'],

    'admin-crm-resumen.html': ['admin', 'vendedor'],
    'admin-clientes.html': ['admin', 'vendedor'],
    'admin-tickets.html': ['admin', 'vendedor', 'soporte'],
    'admin-promociones.html': ['admin', 'vendedor'],
    'admin-monedero.html': ['admin', 'vendedor'],
    'admin-scm-resumen.html': ['admin', 'logistica'],
    'admin-productos.html': ['admin', 'logistica'],
    'admin-inventario.html': ['admin', 'logistica'],
    'admin-insumos.html': ['admin', 'logistica'],
    'admin-proveedores.html': ['admin', 'logistica'],
    'admin-logistica.html': ['admin', 'logistica'],

    'admin-erp-resumen.html': ['admin', 'vendedor', 'logistica'],
    'admin-ordenes.html': ['admin', 'vendedor', 'logistica'],
    'admin-orden-nueva.html': ['admin', 'vendedor'],
    'admin-erp-nivel.html': ['admin'],

    'admin-personal.html': ['admin'],
    'admin-reportes.html': ['admin'],
    'admin-roles.html': ['admin'],
    'admin-actividad.html': ['admin', 'vendedor', 'logistica', 'soporte'],
    'admin-configuracion.html': ['admin', 'vendedor', 'logistica', 'soporte']
};

function usuarioCasaBarroActual() {
    try {
        return JSON.parse(
            localStorage.getItem('casaBarro_usuario')
        );
    } catch (_) {
        return null;
    }
}

function etiquetaRolCasaBarro(rol) {
    return rol === 'admin'
        ? 'Administrador'
        : rol === 'vendedor'
            ? 'Ventas'
            : rol === 'logistica'
                ? 'Logística'
                : rol === 'soporte'
                    ? 'Soporte'
                    : 'Cliente';
}

function rolPermitidoCasaBarro(roles, rol) {
    return String(roles || '')
        .split(/\s+/)
        .filter(Boolean)
        .includes(rol);
}

function aplicarVisibilidadPorRolCasaBarro(rol, raiz = document) {
    raiz.querySelectorAll('[data-roles]').forEach(elemento => {
        const permitido = rolPermitidoCasaBarro(
            elemento.dataset.roles,
            rol
        );
        elemento.style.display = permitido ? '' : 'none';
    });

    raiz.querySelectorAll('.nav-accordion').forEach(boton => {
        const panel = boton.nextElementSibling;
        if (!panel || !panel.classList.contains('nav-panel')) return;

        const enlacesVisibles = [...panel.querySelectorAll('a')]
            .some(enlace => enlace.style.display !== 'none');

        if (!enlacesVisibles) {
            boton.style.display = 'none';
            panel.style.display = 'none';
        }
    });
}

function paginaActualCasaBarro() {
    const partes = window.location.pathname.split('/');
    return partes[partes.length - 1] || 'admin.html';
}

function puedeEntrarPaginaCasaBarro(rol) {
    const pagina = paginaActualCasaBarro();
    const permitidos = PAGINAS_POR_ROL_CASA_BARRO[pagina];
    return !permitidos || permitidos.includes(rol);
}

async function refrescarRolDesdeServidorCasaBarro(usuarioLocal) {
    const token = localStorage.getItem('casaBarro_token');
    if (!usuarioLocal || !token) return null;

    const respuesta = await fetch('/api/usuarios/rol', {
        cache: 'no-store'
    });

    if (!respuesta.ok) {
        return null;
    }

    const datos = await respuesta.json();
    const usuarioServidor = datos.usuario || {};

    const actualizado = {
        ...usuarioLocal,
        ...usuarioServidor
    };

    localStorage.setItem(
        'casaBarro_usuario',
        JSON.stringify(actualizado)
    );

    return actualizado;
}

function puedeCrearOrdenERP() {
    return ['admin', 'vendedor'].includes(
        usuarioCasaBarroActual()?.rol
    );
}

function puedeCancelarOrdenERP() {
    return ['admin', 'vendedor'].includes(
        usuarioCasaBarroActual()?.rol
    );
}

function puedeProcesarOrdenERP() {
    return ['admin', 'logistica'].includes(
        usuarioCasaBarroActual()?.rol
    );
}

function puedeEntregarOrdenERP() {
    return ['admin', 'logistica'].includes(
        usuarioCasaBarroActual()?.rol
    );
}

// 2. SISTEMA DE CARRITO PERSISTENTE Y DESCUENTOS
let carrito = JSON.parse(localStorage.getItem('casaBarro_carrito')) || [];
let propinaPorcentaje = Number(localStorage.getItem('casaBarro_propina')) || 0;
let cuponAplicado = JSON.parse(localStorage.getItem('casaBarro_cupon')) || null;

// ------------------------------------------------------------
// ETAPA 4 · CARRITO PERSISTENTE
// Invitado  -> carrito en localStorage
// Con sesión -> carrito en la base de datos (/api/carrito)
// Al iniciar sesión el carrito de invitado se fusiona con la cuenta.
// ------------------------------------------------------------
const API_TIENDA_BASE = 'http://localhost:3000/api';

function haySesionTienda() {
    return Boolean(localStorage.getItem('casaBarro_token')) &&
        Boolean(localStorage.getItem('casaBarro_usuario'));
}

function guardarCarritoLocalTienda() {
    localStorage.setItem('casaBarro_carrito', JSON.stringify(carrito));
}

function avisoTienda(icono, titulo) {
    Swal.fire({ toast: true, position: 'top-end', icon: icono, title: titulo, showConfirmButton: false, timer: 2500 });
}

async function apiCarritoTienda(ruta, opciones = {}) {
    const respuesta = await fetch(`${API_TIENDA_BASE}${ruta}`, {
        ...opciones,
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${localStorage.getItem('casaBarro_token') || ''}`
        }
    });

    const datos = await respuesta.json().catch(() => ({}));

    if (!respuesta.ok) {
        const error = new Error(datos.error || 'No se pudo completar la operación del carrito.');
        error.status = respuesta.status;
        throw error;
    }

    return datos;
}

function aplicarCarritoServidorTienda(datosCarrito) {
    carrito = (datosCarrito.items || []).map(item => ({
        item_id: item.id,
        producto: item.nombre,
        precio: Number(item.precio_unitario),
        cantidad: item.cantidad,
        opcion: item.opcion_texto,
        producto_id: item.producto_id,
        nota: item.nota,
        stock_actual: item.stock_actual
    }));
    actualizarUI();
}

function calcularExtraOpcionesTienda(producto, nombres) {
    if (!producto || !Array.isArray(producto.grupos)) return 0;
    const usados = new Set();
    let extra = 0;
    nombres.forEach(nombre => {
        producto.grupos.forEach(grupo => {
            if (usados.has(grupo.id)) return;
            const opcion = (grupo.opciones || []).find(o => o.nombre === nombre);
            if (opcion) { usados.add(grupo.id); extra += Number(opcion.precio_extra || 0); }
        });
    });
    return extra;
}

// ------------------------------------------------------------
// ETAPA 4 · DÍA 3 · COTIZADOR (descuento → impuestos → propina → total)
// El servidor calcula todo; aquí solo se muestra.
// ------------------------------------------------------------
let versionRenderCarritoTienda = 0;

function dineroTienda(valor) {
    return `$${Number(valor || 0).toFixed(2)}`;
}

async function cotizarCarritoTienda() {
    const cuerpo = {
        codigo: cuponAplicado ? cuponAplicado.codigo : '',
        propina: propinaPorcentaje
    };

    // Invitado: se envían los productos; con sesión el servidor usa el carrito guardado en la BD
    if (!haySesionTienda()) {
        cuerpo.items = carrito
            .filter(item => item.producto_id)
            .map(item => ({
                producto_id: item.producto_id,
                cantidad: item.cantidad,
                opciones: item.opciones_lista || (item.opcion ? String(item.opcion).split(' + ') : [])
            }));
    }

    return apiCarritoTienda('/carrito/cotizar', { method: 'POST', body: JSON.stringify(cuerpo) });
}

window.aplicarCuponTienda = async function (codigo, opciones = {}) {
    const codigoLimpio = String(codigo || '').trim().toUpperCase();

    if (!codigoLimpio) {
        return avisoTienda('warning', 'Escribe un código');
    }

    // Con el carrito vacío no hay contra qué validar: se guarda y se valida al agregar productos
    if (carrito.length === 0) {
        cuponAplicado = { codigo: codigoLimpio };
        localStorage.setItem('casaBarro_cupon', JSON.stringify(cuponAplicado));

        return Swal.fire({
            icon: 'success',
            title: 'Cupón guardado',
            text: `${codigoLimpio} se aplicará cuando agregues productos a tu pedido.`,
            confirmButtonColor: '#3c4a45'
        }).then(() => { if (opciones.redirigir) window.location.href = 'catalogo.html'; });
    }

    const anterior = cuponAplicado;
    cuponAplicado = { codigo: codigoLimpio };

    try {
        const cotizacion = await cotizarCarritoTienda();

        if (cotizacion.cupon_error) {
            cuponAplicado = anterior;
            return Swal.fire({
                icon: 'error',
                title: 'No se pudo aplicar el cupón',
                text: cotizacion.cupon_error,
                confirmButtonColor: '#3c4a45'
            });
        }

        localStorage.setItem('casaBarro_cupon', JSON.stringify(cuponAplicado));

        await Swal.fire({
            icon: 'success',
            title: '¡Cupón aplicado!',
            text: `${codigoLimpio}: ahorras ${dineroTienda(cotizacion.descuento)}.`,
            confirmButtonColor: '#3c4a45'
        });

        if (opciones.redirigir) {
            window.location.href = 'carrito.html';
        } else {
            renderizarCarrito();
        }
    } catch (error) {
        cuponAplicado = anterior;
        Swal.fire({ icon: 'error', title: 'No se pudo validar el cupón', text: error.message, confirmButtonColor: '#3c4a45' });
    }
};

function htmlDesgloseTienda(cotizacion, { mostrarPropina = true } = {}) {
    const fila = (etiqueta, valor, extra = '') =>
        `<div style="display:flex; justify-content:space-between; margin-bottom:12px; color:#555; ${extra}"><span>${etiqueta}</span><span>${valor}</span></div>`;

    let html = fila('Subtotal:', dineroTienda(cotizacion.subtotal));

    if (cotizacion.promocion && cotizacion.descuento > 0) {
        html += fila(
            `Descuento (${escaparHtmlSCM(cotizacion.promocion.codigo)}):`,
            `-${dineroTienda(cotizacion.descuento)}`,
            'color:#b7410e; font-weight:bold;'
        );
    }

    (cotizacion.impuestos || []).forEach(impuesto => {
        html += fila(`${escaparHtmlSCM(impuesto.nombre)} (${Number(impuesto.porcentaje)}%):`, dineroTienda(impuesto.monto));
    });

    if (mostrarPropina && cotizacion.propina > 0) {
        html += fila(`Propina (${cotizacion.propina_porcentaje}%):`, dineroTienda(cotizacion.propina));
    }

    return html;
}

function htmlResumenCarritoTienda(cotizacion) {
    if (!cotizacion) {
        return `<div class="resumen-carrito"><h3 style="color:var(--verde-logo); margin-bottom:20px; font-size:1.3rem;">Resumen de Compra</h3>
            <p style="color:#b7410e;">No pudimos calcular tu total en este momento. Verifica tu conexión e intenta de nuevo.</p>
            <button class="btn-primary" style="width:100%; margin-top:15px; border-radius:8px;" onclick="renderizarCarrito()">Reintentar</button></div></div>`;
    }

    const bloqueCupon = cotizacion.promocion
        ? `<div style="text-align:right; margin:-4px 0 15px 0;"><span style="color:#557268; font-size:.85rem; margin-right:8px;">${escaparHtmlSCM(cotizacion.promocion.nombre)}</span><button onclick="removerDescuento()" style="background:none; border:none; color:#777; font-size:0.8rem; text-decoration:underline; cursor:pointer;">Quitar cupón</button></div>`
        : `<div style="margin-bottom:20px;"><p style="color:#555; margin-bottom:8px; font-size:0.95rem;">¿Tienes un código de descuento?</p><div style="display:flex; gap:10px;"><input type="text" id="input-cupon" placeholder="Ej. VIERNES20" style="flex:1; padding:8px 12px; border:1px solid #ccc; border-radius:8px; font-size:0.95rem; outline:none; font-family:inherit; text-transform:uppercase;"><button onclick="validarCuponManual()" class="btn-primary" style="padding:8px 15px; border-radius:8px; font-size:0.95rem;">Aplicar</button></div></div>`;

    const botonesPropina = [0, 10, 15, 20].map(valor => {
        const activo = Number(propinaPorcentaje) === valor;
        return `<button onclick="cambiarPropina(${valor})" style="flex:1; padding:8px 0; border-radius:8px; font-weight:bold; border:1px solid var(--verde-logo); background:${activo ? 'var(--verde-logo)' : 'transparent'}; color:${activo ? 'white' : 'var(--verde-logo)'}; cursor:pointer;">${valor}%</button>`;
    }).join('');

    return `<div class="resumen-carrito"><h3 style="color:var(--verde-logo); margin-bottom:20px; font-size:1.3rem;">Resumen de Compra</h3>
        ${htmlDesgloseTienda(cotizacion)}
        ${bloqueCupon}
        <div style="margin-bottom:15px;"><p style="color:#555; margin-bottom:8px; font-size:0.95rem;">¿Deseas agregar propina?</p><div style="display:flex; gap:8px;">${botonesPropina}</div></div>
        <div style="display:flex; justify-content:space-between; margin-top:20px; padding-top:15px; border-top:2px dashed #eae5db; font-weight:bold; font-size:1.4rem; color:var(--verde-logo);"><span>Total:</span><span>${dineroTienda(cotizacion.total)}</span></div>
        <button class="btn-primary" style="width:100%; margin-top:25px; border-radius:8px;" onclick="irAPagarTienda()">Ir a pagar</button></div></div>`;
}

// Resumen lateral de pago.html (mismo cálculo que el carrito)
window.cargarResumenCheckout = async function () {
    const lista = document.getElementById('checkout-lista-items');
    if (!lista) return;

    const totalEtiqueta = document.getElementById('checkout-total');
    const desglose = document.getElementById('checkout-desglose');

    if (carrito.length === 0) {
        lista.innerHTML = '<p style="color:#777;">Tu pedido está vacío. <a href="catalogo.html" style="color:var(--verde-logo); font-weight:bold;">Ver menú</a></p>';
        if (desglose) desglose.innerHTML = '';
        if (totalEtiqueta) totalEtiqueta.innerText = dineroTienda(0);
        return;
    }

    lista.innerHTML = carrito.map(item => `
        <div style="display:flex; justify-content:space-between; gap:10px; margin-bottom:10px; color:#3c4a45;">
            <span>${item.cantidad}× ${escaparHtmlSCM(item.producto)}${item.opcion ? `<br><small style="color:#777;">${escaparHtmlSCM(item.opcion)}</small>` : ''}</span>
            <span style="white-space:nowrap;">${dineroTienda(item.precio * item.cantidad)}</span>
        </div>`).join('');

    try {
        const cotizacion = await cotizarCarritoTienda();

        if (cotizacion.cupon_error && cuponAplicado) {
            cuponAplicado = null;
            localStorage.removeItem('casaBarro_cupon');
        }

        cotizacionCheckoutTienda = cotizacion;
        actualizarOpcionMonederoTienda();

        if (desglose) desglose.innerHTML = htmlDesgloseTienda(cotizacion);
        if (totalEtiqueta) totalEtiqueta.innerText = dineroTienda(cotizacion.total);
        localStorage.setItem('casaBarro_totalFinal', Number(cotizacion.total).toFixed(2));
    } catch (error) {
        if (desglose) desglose.innerHTML = '<p style="color:#b7410e;">No pudimos calcular los impuestos. Intenta de nuevo.</p>';
        if (totalEtiqueta) totalEtiqueta.innerText = '--';
    }
};

// ------------------------------------------------------------
// ETAPA 4 · DÍA 3 · COMERCIALIZACIÓN (banner, destacados, novedades, promociones)
// ------------------------------------------------------------
function textoDescuentoTienda(promocion) {
    return promocion.tipo_descuento === 'porcentaje'
        ? `${Number(promocion.valor)}% OFF`
        : `$${Number(promocion.valor).toFixed(2)} OFF`;
}

function textoAlcancePromocionTienda(promocion) {
    if (promocion.aplica_a === 'producto' && promocion.producto_nombre) return `En ${promocion.producto_nombre}`;
    if (promocion.aplica_a === 'categoria' && promocion.categoria_nombre) return `En ${promocion.categoria_nombre}`;
    return 'En todo el menú';
}

function textoVigenciaPromocionTienda(promocion) {
    const formato = fecha => new Date(`${fecha}T00:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
    if (promocion.fecha_inicio && promocion.fecha_fin) return `${formato(promocion.fecha_inicio)} al ${formato(promocion.fecha_fin)}`;
    if (promocion.fecha_fin) return `Hasta el ${formato(promocion.fecha_fin)}`;
    if (promocion.fecha_inicio) return `Desde el ${formato(promocion.fecha_inicio)}`;
    return 'Sin fecha límite';
}

async function obtenerPromocionesVigentesTienda() {
    const respuesta = await fetch(`${API_TIENDA_BASE}/promociones`, { cache: 'no-store' });
    if (!respuesta.ok) throw new Error('No se pudieron cargar las promociones.');
    const resultado = await respuesta.json();
    return resultado.data || [];
}

function pintarBannerPromocionesTienda(contenedor, promociones) {
    // Solo se anuncian los cupones que se pueden usar hoy (ej. el de los viernes, solo los viernes)
    const deHoy = promociones.filter(p => p.aplica_hoy !== false);
    const destacadas = deHoy.filter(p => p.destacada);
    const lista = (destacadas.length ? destacadas : deHoy).slice(0, 4);

    if (!lista.length) {
        contenedor.innerHTML = '';
        return;
    }

    contenedor.innerHTML = `
        <div class="promo-banner">
            <div class="promo-banner-titulo">Promociones activas</div>
            <div class="promo-banner-lista">
                ${lista.map(promo => `
                    <div class="promo-banner-item">
                        <span class="promo-banner-valor">${escaparHtmlSCM(textoDescuentoTienda(promo))}</span>
                        <div>
                            <strong>${escaparHtmlSCM(promo.nombre)}</strong>
                            <small>${escaparHtmlSCM(textoAlcancePromocionTienda(promo))}${promo.reglas_texto ? ' · ' + escaparHtmlSCM(promo.reglas_texto) : ''} · Código
                                <button type="button" class="promo-banner-codigo" data-codigo="${escaparHtmlSCM(promo.codigo)}">${escaparHtmlSCM(promo.codigo)}</button>
                            </small>
                        </div>
                    </div>`).join('')}
            </div>
            <a href="promociones.html" class="promo-banner-enlace">Ver todas →</a>
        </div>`;

    contenedor.querySelectorAll('.promo-banner-codigo').forEach(boton => {
        boton.addEventListener('click', () => aplicarDescuento(boton.dataset.codigo));
    });
}

async function pintarSeccionProductosTienda(contenedor, parametro, titulo) {
    if (!contenedor) return;

    try {
        const respuesta = await fetch(`${API_TIENDA_BASE}/catalogo?${parametro}=1`, { cache: 'no-store' });
        const resultado = await respuesta.json();
        const productos = resultado.data || [];

        if (!respuesta.ok || !productos.length) {
            contenedor.style.display = 'none';
            return;
        }

        productos.forEach(producto => {
            if (!catalogoProductosCache.some(p => Number(p.id) === Number(producto.id))) {
                catalogoProductosCache.push(producto);
            }
        });

        contenedor.innerHTML = `<h2 class="categoria-titulo">${titulo}</h2><div class="grid-productos"></div>`;
        const rejilla = contenedor.querySelector('.grid-productos');
        productos.forEach(producto => rejilla.appendChild(crearTarjetaCatalogo(producto)));
        contenedor.style.display = '';
    } catch (error) {
        contenedor.style.display = 'none';
    }
}

window.cargarComercializacionTienda = async function () {
    const banner = document.getElementById('promo-banner');
    const destacados = document.getElementById('seccion-destacados');
    const novedades = document.getElementById('seccion-novedades');

    if (banner) {
        try {
            pintarBannerPromocionesTienda(banner, await obtenerPromocionesVigentesTienda());
        } catch (error) {
            banner.innerHTML = '';
        }
    }

    await pintarSeccionProductosTienda(destacados, 'destacado', 'Destacados');
    await pintarSeccionProductosTienda(novedades, 'novedad', 'Novedades');
};

window.cargarPromocionesPublicas = async function () {
    const generales = document.getElementById('promos-generales');
    const registrados = document.getElementById('promos-registrados');

    if (!generales || !registrados) return;

    // Estado del cupón para quien mira la página: ¿lo puede usar hoy?
    const estadoPromo = promo => {
        if (promo.para_ti) {
            return promo.para_ti.disponible
                ? { disponible: true, texto: 'Disponible para ti hoy', clase: 'ok' }
                : { disponible: false, texto: promo.para_ti.motivo, clase: 'no' };
        }

        if (!promo.aplica_hoy) {
            return { disponible: false, texto: `Hoy no aplica: solo válido ${promo.dias_texto}.`, clase: 'no' };
        }

        return { disponible: true, texto: null, clase: '' };
    };

    const tarjeta = promo => {
        const estado = estadoPromo(promo);

        return `
        <div class="promo-card ${promo.solo_registrados ? 'vip-card' : ''}">
            <div class="promo-badge">${escaparHtmlSCM(textoVigenciaPromocionTienda(promo))}</div>
            <h3>${escaparHtmlSCM(promo.nombre)}</h3>
            <p>${escaparHtmlSCM(promo.descripcion || '')}</p>
            <p style="font-size:.85rem; color:#777; margin-top:8px;">${escaparHtmlSCM(textoAlcancePromocionTienda(promo))}</p>
            ${promo.reglas_texto ? `<p class="promo-reglas">${escaparHtmlSCM(promo.reglas_texto)}</p>` : ''}
            ${estado.texto ? `<p class="promo-estado ${estado.clase}">${escaparHtmlSCM(estado.texto)}</p>` : ''}
            <div class="promo-code-box">
                <span class="promo-code">${escaparHtmlSCM(promo.codigo)}</span>
                <button class="btn-aplicar" data-codigo="${escaparHtmlSCM(promo.codigo)}" ${estado.disponible ? '' : 'disabled'}>${estado.disponible ? `Aplicar (${escaparHtmlSCM(textoDescuentoTienda(promo))})` : 'No disponible'}</button>
            </div>
        </div>`;
    };

    try {
        const promociones = await obtenerPromocionesVigentesTienda();
        const publicas = promociones.filter(p => !p.solo_registrados);
        const exclusivas = promociones.filter(p => p.solo_registrados);

        generales.innerHTML = publicas.length ? publicas.map(tarjeta).join('') : '<p style="color:#777;">No hay promociones activas por ahora. ¡Vuelve pronto!</p>';
        registrados.innerHTML = exclusivas.map(tarjeta).join('');

        const tituloClub = document.getElementById('titulo-promos-registrados');
        if (tituloClub) tituloClub.style.display = exclusivas.length ? '' : 'none';

        document.querySelectorAll('.btn-aplicar[data-codigo]').forEach(boton => {
            boton.addEventListener('click', () => aplicarDescuento(boton.dataset.codigo));
        });
    } catch (error) {
        generales.innerHTML = '<p style="color:#b7410e;">No se pudieron cargar las promociones. Intenta de nuevo.</p>';
    }
};

// ------------------------------------------------------------
// ETAPA 4 · DÍA 4 · CHECKOUT Y PAGOS
// Entrega → método de pago → confirmación. Para pagar se necesita cuenta.
// El servidor valida stock, calcula el total y registra pedido, pago e inventario.
// ------------------------------------------------------------
let cotizacionCheckoutTienda = null;

const estadoCheckoutTienda = {
    entrega: 'sucursal',
    metodo: 'tarjeta',
    saldo: 0,
    cliente: null,
    procesando: false,
    paso: 1
};

const ETIQUETAS_METODO_TIENDA = {
    tarjeta: 'Tarjeta de crédito o débito',
    monedero: 'Monedero Casa Barro',
    transferencia: 'Transferencia (SPEI)'
};

// ------------------------------------------------------------
// MENÚ DE USUARIO DE LA NAVBAR
// Sin sesión: botón "Iniciar Sesión". Con sesión: menú desplegable
// con las opciones que le corresponden a su rol.
// ------------------------------------------------------------
const OPCIONES_MENU_USUARIO_TIENDA = {
    cliente: [
        { icono: '𖹭', texto: 'Mi perfil', href: 'perfil.html' },
        { icono: '🗒', texto: 'Mis pedidos', href: 'perfil.html#pedidos' },
        { icono: '$', texto: 'Mi monedero', href: 'monedero.html' },
        { icono: '✉︎', texto: 'Atención a clientes', href: 'perfil.html#atencion' }
    ],
    personal: [
        { icono: '🛠', texto: 'Panel de administración', href: 'admin.html' },
        { icono: '⏣', texto: 'Mi cuenta', href: 'admin-configuracion.html' }
    ]
};

const ETIQUETAS_ROL_MENU_TIENDA = { admin: 'Administrador', vendedor: 'Ventas', logistica: 'Logística', soporte: 'Soporte', cliente: 'Cliente' };

function confirmarCierreSesionTienda() {
    return Swal.fire({
        title: '¿Cerrar sesión?',
        text: 'Tu pedido guardado seguirá esperándote cuando vuelvas a entrar.',
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#3c4a45',
        confirmButtonText: 'Sí, salir',
        cancelButtonText: 'Cancelar'
    }).then(resultado => {
        if (resultado.isConfirmed) return cerrarSesionTienda('index.html');
        return null;
    });
}

window.configurarMenuUsuarioTienda = function () {
    const botonLogin = document.getElementById('btn-login');
    const contenedor = document.getElementById('nav-usuario');
    if (!botonLogin || !contenedor) return;

    const usuario = usuarioSesionTienda();
    const conSesion = Boolean(haySesionTienda() && usuario);

    botonLogin.style.display = conSesion ? 'none' : '';
    contenedor.style.display = conSesion ? '' : 'none';
    if (!conSesion) return;

    const nombre = String(usuario.nombre || 'Mi cuenta').trim();
    const opciones = usuario.rol === 'cliente' ? OPCIONES_MENU_USUARIO_TIENDA.cliente : OPCIONES_MENU_USUARIO_TIENDA.personal;
    const menu = document.getElementById('nav-menu');
    const boton = document.getElementById('nav-usuario-boton');

    document.getElementById('nav-avatar').textContent = nombre.charAt(0).toUpperCase() || '?';
    document.getElementById('nav-usuario-nombre').textContent = nombre.split(/\s+/)[0];

    menu.innerHTML = `
        <div class="nav-menu-cabecera">
            <strong>${escaparHtmlSCM(nombre)}</strong>
            <small>${escaparHtmlSCM(usuario.correo || '')}</small>
            <span class="nav-menu-rol">${escaparHtmlSCM(ETIQUETAS_ROL_MENU_TIENDA[usuario.rol] || usuario.rol || '')}</span>
        </div>
        ${opciones.map(opcion => `<a class="nav-menu-item" role="menuitem" href="${opcion.href}"><span aria-hidden="true">${opcion.icono}</span>${opcion.texto}</a>`).join('')}
        <div class="nav-menu-separador"></div>
        <button type="button" class="nav-menu-item nav-menu-salir" role="menuitem" id="nav-cerrar-sesion"><span aria-hidden="true">➜]</span>Cerrar sesión</button>`;

    const mostrarMenu = abrir => {
        menu.hidden = !abrir;
        boton.setAttribute('aria-expanded', abrir ? 'true' : 'false');
    };

    // Los eventos globales se registran una sola vez por página
    if (!contenedor.dataset.listo) {
        contenedor.dataset.listo = '1';

        boton.addEventListener('click', evento => {
            evento.stopPropagation();
            mostrarMenu(menu.hidden);
        });
        document.addEventListener('click', evento => {
            if (!contenedor.contains || !contenedor.contains(evento.target)) mostrarMenu(false);
        });
        document.addEventListener('keydown', evento => {
            if (evento.key === 'Escape') mostrarMenu(false);
        });
    }

    document.getElementById('nav-cerrar-sesion').addEventListener('click', () => {
        mostrarMenu(false);
        confirmarCierreSesionTienda();
    });
};

window.irAPagarTienda = function () {
    if (haySesionTienda()) {
        window.location.href = 'pago.html';
        return;
    }

    Swal.fire({
        icon: 'info',
        title: 'Inicia sesión para pagar',
        text: 'Tu pedido se conserva. Entra con tu cuenta o crea una en un minuto.',
        showCancelButton: true,
        showDenyButton: true,
        confirmButtonText: 'Iniciar sesión',
        denyButtonText: 'Crear cuenta',
        cancelButtonText: 'Seguir viendo',
        confirmButtonColor: '#3c4a45',
        denyButtonColor: '#557268'
    }).then(resultado => {
        if (resultado.isConfirmed || resultado.isDenied) {
            localStorage.setItem('casaBarro_volver', 'pago.html');
            window.location.href = resultado.isConfirmed ? 'login.html' : 'registro.html';
        }
    });
};

function mostrarAvisoCheckoutTienda(titulo, mensaje, enlace, textoEnlace) {
    const aviso = document.getElementById('checkout-aviso');
    const flujo = document.getElementById('checkout-flujo');
    if (flujo) flujo.style.display = 'none';
    if (!aviso) return;

    aviso.style.display = '';
    aviso.innerHTML = `
        <div style="background:#fff; padding:30px; border-radius:12px; border:1px solid #eae5db; text-align:center;">
            <h2 style="color:var(--verde-logo); margin-bottom:10px;">${titulo}</h2>
            <p style="color:#555; margin-bottom:20px;">${mensaje}</p>
            <a href="${enlace}" class="btn-primary" style="display:inline-block; padding:12px 24px; border-radius:8px; text-decoration:none;">${textoEnlace}</a>
        </div>`;
}

window.actualizarOpcionMonederoTienda = function () {
    const saldoEtiqueta = document.getElementById('monedero-saldo-checkout');
    const leyenda = document.getElementById('monedero-leyenda');
    const aviso = document.getElementById('monedero-aviso');
    const radio = document.querySelector('input[name="pago"][value="monedero"]');

    if (saldoEtiqueta) saldoEtiqueta.innerText = dineroTienda(estadoCheckoutTienda.saldo);
    if (leyenda) leyenda.innerText = `Saldo disponible: ${dineroTienda(estadoCheckoutTienda.saldo)}`;

    const total = cotizacionCheckoutTienda ? Number(cotizacionCheckoutTienda.total) : 0;
    const insuficiente = total > 0 && Number(estadoCheckoutTienda.saldo) < total;

    if (aviso) aviso.style.display = insuficiente ? '' : 'none';
    if (radio) radio.disabled = insuficiente;

    // Si estaba elegido y ya no alcanza, se regresa a tarjeta
    if (insuficiente && estadoCheckoutTienda.metodo === 'monedero') {
        const tarjeta = document.querySelector('input[name="pago"][value="tarjeta"]');
        if (tarjeta) tarjeta.checked = true;
        seleccionarMetodoTienda('tarjeta');
    }
};

window.iniciarCheckoutTienda = async function () {
    if (!document.getElementById('paso-1')) return;

    if (!haySesionTienda()) {
        mostrarAvisoCheckoutTienda('Necesitas una cuenta para pagar', 'Inicia sesión o crea tu cuenta; tu pedido se conserva.', 'login.html', 'Iniciar sesión');
        localStorage.setItem('casaBarro_volver', 'pago.html');
        return;
    }

    if (carrito.length === 0) {
        mostrarAvisoCheckoutTienda('Tu pedido está vacío', 'Agrega productos desde el menú para poder pagar.', 'catalogo.html', 'Ver el menú');
        return;
    }

    try {
        const datos = await apiCarritoTienda('/tienda/checkout');
        estadoCheckoutTienda.cliente = datos.cliente;
        estadoCheckoutTienda.saldo = Number(datos.monedero.saldo);

        const calle = document.getElementById('dom-calle');
        if (calle && datos.cliente.direccion && !calle.value) calle.value = datos.cliente.direccion;

        const titular = document.getElementById('tarjeta-titular');
        if (titular && !titular.value) titular.value = datos.cliente.nombre || '';

        actualizarOpcionMonederoTienda();
    } catch (error) {
        if (error.status === 401) {
            localStorage.removeItem('casaBarro_token');
            localStorage.removeItem('casaBarro_usuario');
            localStorage.setItem('casaBarro_volver', 'pago.html');
            mostrarAvisoCheckoutTienda('Tu sesión expiró', 'Inicia sesión de nuevo para continuar con tu pago.', 'login.html', 'Iniciar sesión');
        } else {
            mostrarAvisoCheckoutTienda('No pudimos preparar tu pago', error.message, 'carrito.html', 'Volver al pedido');
        }
    }
};

window.seleccionarEntregaTienda = function (tipo) {
    estadoCheckoutTienda.entrega = tipo;
    document.getElementById('opcion-entrega-sucursal').classList.toggle('activa', tipo === 'sucursal');
    document.getElementById('opcion-entrega-domicilio').classList.toggle('activa', tipo === 'domicilio');
    document.getElementById('form-domicilio').style.display = tipo === 'domicilio' ? '' : 'none';
};

window.seleccionarMetodoTienda = function (metodo) {
    estadoCheckoutTienda.metodo = metodo;

    ['tarjeta', 'monedero', 'transferencia'].forEach(clave => {
        document.getElementById(`opcion-pago-${clave}`).classList.toggle('activa', clave === metodo);
        document.getElementById(`detalle-${clave}`).style.display = clave === metodo ? '' : 'none';
    });
};

window.formatearNumeroTarjetaTienda = function (campo) {
    const digitos = campo.value.replace(/\D/g, '').slice(0, 19);
    campo.value = digitos.replace(/(.{4})/g, '$1 ').trim();
};

window.formatearVencimientoTarjetaTienda = function (campo) {
    const digitos = campo.value.replace(/\D/g, '').slice(0, 4);
    campo.value = digitos.length > 2 ? `${digitos.slice(0, 2)}/${digitos.slice(2)}` : digitos;
};

function cumpleLuhnTienda(numero) {
    let suma = 0;
    let duplicar = false;
    for (let i = numero.length - 1; i >= 0; i--) {
        let digito = Number(numero[i]);
        if (duplicar) { digito *= 2; if (digito > 9) digito -= 9; }
        suma += digito;
        duplicar = !duplicar;
    }
    return suma % 10 === 0;
}

// Devuelve { error } o { tarjeta }. Los datos nunca se guardan en el navegador.
function leerTarjetaFormularioTienda() {
    const numero = document.getElementById('tarjeta-numero').value.replace(/\s/g, '');
    const titular = document.getElementById('tarjeta-titular').value.trim();
    const vence = document.getElementById('tarjeta-vence').value.trim();
    const cvv = document.getElementById('tarjeta-cvv').value.trim();

    if (!/^\d{13,19}$/.test(numero) || !cumpleLuhnTienda(numero)) return { error: 'El número de tarjeta no es válido.' };
    if (titular.length < 3) return { error: 'Escribe el nombre del titular de la tarjeta.' };

    const partes = /^(\d{2})\/(\d{2})$/.exec(vence);
    const ahora = new Date();
    const claveActual = ahora.getFullYear() * 100 + (ahora.getMonth() + 1);
    if (!partes || Number(partes[1]) < 1 || Number(partes[1]) > 12 || (2000 + Number(partes[2])) * 100 + Number(partes[1]) < claveActual) {
        return { error: 'La fecha de vencimiento no es válida o la tarjeta ya venció (MM/AA).' };
    }

    if (!/^\d{3,4}$/.test(cvv)) return { error: 'El código de seguridad (CVV) no es válido.' };

    return { tarjeta: { numero, titular, vence, cvv }, ultimos4: numero.slice(-4) };
}

function textoDireccionDomicilioTienda() {
    const calle = document.getElementById('dom-calle').value.trim();
    const colonia = document.getElementById('dom-colonia').value.trim();
    const cp = document.getElementById('dom-cp').value.trim();
    const referencias = document.getElementById('dom-referencias').value.trim();

    return `${calle}, Col. ${colonia}, C.P. ${cp}${referencias ? `. Ref: ${referencias}` : ''}`;
}

function validarPasoCheckoutTienda(paso) {
    if (paso === 1 && estadoCheckoutTienda.entrega === 'domicilio') {
        const calle = document.getElementById('dom-calle').value.trim();
        const colonia = document.getElementById('dom-colonia').value.trim();
        const cp = document.getElementById('dom-cp').value.trim();

        if (calle.length < 5) return 'Escribe la calle y el número de tu domicilio.';
        if (colonia.length < 3) return 'Escribe la colonia de tu domicilio.';
        if (!/^\d{5}$/.test(cp)) return 'El código postal debe tener 5 dígitos.';
    }

    if (paso === 2) {
        if (estadoCheckoutTienda.metodo === 'tarjeta') {
            const lectura = leerTarjetaFormularioTienda();
            if (lectura.error) return lectura.error;
        }

        if (estadoCheckoutTienda.metodo === 'monedero') {
            const total = cotizacionCheckoutTienda ? Number(cotizacionCheckoutTienda.total) : 0;
            if (!total) return 'Espera a que se calcule el total de tu pedido.';
            if (estadoCheckoutTienda.saldo < total) return 'Tu saldo no alcanza para esta compra. Recarga tu monedero o elige otro método.';
        }
    }

    return null;
}

window.siguientePaso = function (destino) {
    if (estadoCheckoutTienda.procesando) return;

    // Al avanzar se validan los pasos anteriores
    for (let paso = estadoCheckoutTienda.paso; paso < destino; paso++) {
        const problema = validarPasoCheckoutTienda(paso);
        if (problema) {
            Swal.fire({ icon: 'warning', title: 'Revisa tus datos', text: problema, confirmButtonColor: '#3c4a45' });
            return;
        }
    }

    estadoCheckoutTienda.paso = destino;

    [1, 2, 3].forEach(numero => {
        const caja = document.getElementById(`paso-${numero}`);
        if (!caja) return;

        if (numero === destino) {
            caja.style.opacity = '1';
            caja.style.pointerEvents = 'auto';
            caja.style.border = '1px solid var(--verde-logo)';
            caja.style.boxShadow = '0 4px 15px rgba(85, 114, 104, 0.15)';
        } else if (numero < destino) {
            caja.style.opacity = '0.75';
            caja.style.pointerEvents = 'auto';
            caja.style.border = '1px solid #eae5db';
            caja.style.boxShadow = 'none';
        } else {
            caja.style.opacity = '0.4';
            caja.style.pointerEvents = 'none';
            caja.style.border = '1px solid #eae5db';
            caja.style.boxShadow = 'none';
        }
    });

    if (destino === 3) pintarResumenDatosCheckoutTienda();

    const caja = document.getElementById(`paso-${destino}`);
    if (caja && caja.scrollIntoView) caja.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

function pintarResumenDatosCheckoutTienda() {
    const contenedor = document.getElementById('resumen-datos-checkout');
    if (!contenedor) return;

    const cliente = estadoCheckoutTienda.cliente || {};
    const entrega = estadoCheckoutTienda.entrega === 'domicilio'
        ? `Envío a domicilio: ${escaparHtmlSCM(textoDireccionDomicilioTienda())}`
        : 'Recoger en Casa Barro (Constitución 101, Barrio La Purísima)';

    let metodo = ETIQUETAS_METODO_TIENDA[estadoCheckoutTienda.metodo];
    const total = cotizacionCheckoutTienda ? Number(cotizacionCheckoutTienda.total) : 0;

    if (estadoCheckoutTienda.metodo === 'tarjeta') {
        const lectura = leerTarjetaFormularioTienda();
        metodo = `Tarjeta terminada en **** ${lectura.ultimos4 || '----'}`;
    } else if (estadoCheckoutTienda.metodo === 'monedero') {
        metodo = `Monedero Casa Barro (saldo después de pagar: ${dineroTienda(estadoCheckoutTienda.saldo - total)})`;
    } else {
        metodo = 'Transferencia SPEI (el pedido se prepara cuando confirmemos el pago)';
    }

    contenedor.innerHTML = `
        <h4 style="color:var(--verde-logo); margin-bottom:10px; font-size:1.05rem; border-bottom:1px solid #eae5db; padding-bottom:5px;">Tus Datos</h4>
        <p style="margin-bottom:5px;"><strong>Cliente:</strong> ${escaparHtmlSCM(cliente.nombre || '')} (${escaparHtmlSCM(cliente.correo || '')})</p>
        <p style="margin-bottom:5px;"><strong>Entrega:</strong> ${entrega}</p>
        <p style="margin-bottom:5px;"><strong>Método de pago:</strong> ${escaparHtmlSCM(metodo)}</p>
        <p style="margin-bottom:0;"><strong>Total a pagar:</strong> ${dineroTienda(total)}</p>`;
}

function mostrarResultadoCompraTienda(resultado) {
    const { pedido, pago } = resultado;

    // El pedido ya quedó registrado: se limpia el carrito local y los datos temporales
    carrito = [];
    localStorage.removeItem('casaBarro_carrito');
    localStorage.removeItem('casaBarro_cupon');
    localStorage.removeItem('casaBarro_propina');
    localStorage.removeItem('casaBarro_totalFinal');
    cuponAplicado = null;
    propinaPorcentaje = 0;
    actualizarUI();

    ['tarjeta-numero', 'tarjeta-cvv', 'tarjeta-vence'].forEach(id => {
        const campo = document.getElementById(id);
        if (campo) campo.value = '';
    });

    const aprobado = pago.estado === 'aprobado';
    const fila = (etiqueta, valor) => `<div style="display:flex; justify-content:space-between; gap:10px; margin-bottom:8px;"><span style="color:#777;">${etiqueta}</span><strong style="text-align:right;">${valor}</strong></div>`;

    const instruccionesSpei = aprobado ? '' : `
        <div style="background:#fcf9f2; border:1px dashed #ccc; border-radius:8px; padding:15px; margin:15px 0; text-align:left; font-size:.92rem;">
            <p style="margin-bottom:5px;"><strong>Banco:</strong> BBVA México</p>
            <p style="margin-bottom:5px;"><strong>CLABE:</strong> 012345678910111213</p>
            <p style="margin-bottom:5px;"><strong>Concepto / referencia:</strong> ${escaparHtmlSCM(pago.referencia)}</p>
            <p style="margin-bottom:0; color:#777;">Tu pedido pasará a preparación en cuanto confirmemos la transferencia.</p>
        </div>`;

    const contenedor = document.getElementById('checkout-resultado');
    const flujo = document.getElementById('checkout-flujo');
    if (flujo) flujo.style.display = 'none';

    contenedor.style.display = '';
    contenedor.innerHTML = `
        <div class="compra-exito">
            <div class="compra-exito-icono ${aprobado ? '' : 'pendiente'}">${aprobado ? '✓' : '…'}</div>
            <h2>${aprobado ? '¡Compra realizada con éxito!' : 'Pedido registrado'}</h2>
            <p style="color:#555; margin-bottom:20px;">${aprobado
                ? 'Tu pedido ya está en preparación en Casa Barro.'
                : 'Te esperamos con tu pago para comenzar a prepararlo.'}</p>
            <div style="text-align:left; max-width:380px; margin:0 auto;">
                ${fila('Orden:', escaparHtmlSCM(pedido.folio))}
                ${fila('Pago:', escaparHtmlSCM(ETIQUETAS_METODO_TIENDA[pago.metodo_pago]) + (aprobado ? '' : ' (pendiente)'))}
                ${fila('Entrega:', pedido.tipo_entrega === 'domicilio' ? 'A domicilio' : 'Recoger en sucursal')}
                ${fila('Total:', dineroTienda(pedido.total))}
                ${resultado.monedero ? fila('Saldo actual del monedero:', dineroTienda(resultado.monedero.saldo)) : ''}
            </div>
            ${instruccionesSpei}
            <p style="color:#777; font-size:.9rem; margin:15px 0 20px 0;">Puedes consultar el detalle de esta compra cuando quieras desde tu cuenta (${escaparHtmlSCM(resultado.correo_confirmacion || '')}).</p>
            <div style="display:flex; gap:12px; flex-wrap:wrap; justify-content:center;">
                <button class="btn-primary" style="padding:12px 24px; border-radius:8px;" onclick="verPedidoTienda(${pedido.id})">Ver mi pedido</button>
                <a href="catalogo.html" class="btn-primary" style="padding:12px 24px; border-radius:8px; text-decoration:none; background:#8a8a8a;">Seguir comprando</a>
            </div>
        </div>`;

    // El resumen lateral pasa a mostrar lo que se cobró
    const lista = document.getElementById('checkout-lista-items');
    const desglose = document.getElementById('checkout-desglose');
    const totalEtiqueta = document.getElementById('checkout-total');
    if (lista) lista.innerHTML = `<p style="color:#3c4a45;"><strong>${escaparHtmlSCM(pedido.folio)}</strong> registrado.</p>`;
    if (desglose) desglose.innerHTML = htmlDesgloseTienda({
        subtotal: pedido.subtotal,
        promocion: pedido.descuento > 0 ? { codigo: 'cupón' } : null,
        descuento: pedido.descuento,
        impuestos: pedido.impuestos,
        propina: pedido.propina,
        propina_porcentaje: pedido.subtotal - pedido.descuento > 0 ? Math.round(pedido.propina / (pedido.subtotal - pedido.descuento) * 100) : 0
    });
    if (totalEtiqueta) totalEtiqueta.innerText = dineroTienda(pedido.total);

    window.scrollTo({ top: 0, behavior: 'smooth' });
}

window.finalizarPedido = async function () {
    if (estadoCheckoutTienda.procesando) return;

    if (!haySesionTienda()) {
        irAPagarTienda();
        return;
    }

    for (const paso of [1, 2]) {
        const problema = validarPasoCheckoutTienda(paso);
        if (problema) {
            Swal.fire({ icon: 'warning', title: 'Revisa tus datos', text: problema, confirmButtonColor: '#3c4a45' });
            return;
        }
    }

    const cuerpo = {
        metodo_pago: estadoCheckoutTienda.metodo,
        entrega: {
            tipo: estadoCheckoutTienda.entrega,
            direccion: estadoCheckoutTienda.entrega === 'domicilio' ? textoDireccionDomicilioTienda() : null
        },
        codigo: cuponAplicado ? cuponAplicado.codigo : '',
        propina: propinaPorcentaje
    };

    if (estadoCheckoutTienda.metodo === 'tarjeta') {
        cuerpo.tarjeta = leerTarjetaFormularioTienda().tarjeta;
    }

    const boton = document.getElementById('btn-confirmar-compra');
    estadoCheckoutTienda.procesando = true;
    if (boton) { boton.disabled = true; boton.innerText = 'Procesando pago...'; }

    try {
        const resultado = await apiCarritoTienda('/pagos/procesar', { method: 'POST', body: JSON.stringify(cuerpo) });
        mostrarResultadoCompraTienda(resultado);
    } catch (error) {
        if (error.status === 401) {
            localStorage.setItem('casaBarro_volver', 'pago.html');
            Swal.fire({ icon: 'info', title: 'Tu sesión expiró', text: 'Inicia sesión de nuevo; tu pedido se conserva.', confirmButtonColor: '#3c4a45' })
                .then(() => { window.location.href = 'login.html'; });
        } else if (error.status === 409) {
            Swal.fire({ icon: 'warning', title: 'Revisa tu pedido', text: error.message, confirmButtonText: 'Volver al pedido', confirmButtonColor: '#3c4a45' })
                .then(() => { window.location.href = 'carrito.html'; });
        } else {
            Swal.fire({ icon: error.status === 402 ? 'warning' : 'error', title: error.status === 402 ? 'Pago no aprobado' : 'No se pudo completar la compra', text: error.message, confirmButtonColor: '#3c4a45' });
        }
    } finally {
        estadoCheckoutTienda.procesando = false;
        if (boton) { boton.disabled = false; boton.innerText = 'Confirmar y Pagar'; }
    }
};

window.verPedidoTienda = async function (pedidoId) {
    try {
        const { data } = await apiCarritoTienda(`/tienda/pedidos/${Number(pedidoId)}`);
        const filas = data.items.map(item => `
            <tr>
                <td style="padding:6px 4px; text-align:left;">${item.cantidad}× ${escaparHtmlSCM(item.nombre)}${item.opcion_texto ? `<br><small style="color:#777;">${escaparHtmlSCM(item.opcion_texto)}</small>` : ''}</td>
                <td style="padding:6px 4px; text-align:right;">${dineroTienda(item.subtotal)}</td>
            </tr>`).join('');

        const linea = (etiqueta, valor, estilo = '') => `<div style="display:flex; justify-content:space-between; margin-top:6px; ${estilo}"><span>${etiqueta}</span><span>${valor}</span></div>`;

        Swal.fire({
            title: `Pedido ${escaparHtmlSCM(data.folio)}`,
            confirmButtonColor: '#3c4a45',
            confirmButtonText: 'Cerrar',
            html: `
                <p style="margin-bottom:10px;"><span class="etiqueta-estado-pedido">${escaparHtmlSCM(data.etiqueta)}</span></p>
                <table style="width:100%; border-collapse:collapse; font-size:.95rem;">${filas}</table>
                <div style="border-top:1px dashed #ccc; margin-top:10px; padding-top:8px; text-align:left; font-size:.95rem;">
                    ${linea('Subtotal', dineroTienda(data.subtotal))}
                    ${data.descuento > 0 ? linea('Descuento', `-${dineroTienda(data.descuento)}`, 'color:#b7410e;') : ''}
                    ${linea('Impuestos', dineroTienda(data.impuesto))}
                    ${data.propina > 0 ? linea('Propina', dineroTienda(data.propina)) : ''}
                    ${linea('Total', dineroTienda(data.total), 'font-weight:bold; font-size:1.1rem;')}
                </div>
                <p style="margin-top:12px; text-align:left; font-size:.9rem; color:#555;">
                    <strong>Pago:</strong> ${data.pago ? escaparHtmlSCM(ETIQUETAS_METODO_TIENDA[data.pago.metodo_pago] || data.pago.metodo_pago) : '—'}<br>
                    <strong>Entrega:</strong> ${data.tipo_entrega === 'domicilio' ? escaparHtmlSCM(data.direccion_entrega || 'A domicilio') : 'Recoger en sucursal'}
                </p>`
        });
    } catch (error) {
        Swal.fire({ icon: 'error', title: 'No se pudo cargar el pedido', text: error.message, confirmButtonColor: '#3c4a45' });
    }
};

// ------------------------------------------------------------
// ETAPA 4 · DÍA 5 · ATENCIÓN A CLIENTES Y PERFIL
// Los mensajes de contacto son tickets ligados al cliente (y al CRM).
// ------------------------------------------------------------
const CLASES_ESTADO_TICKET_TIENDA = { abierto: 'abierto', en_proceso: 'en-proceso', respondido: 'respondido', cerrado: 'cerrado' };
const MOTIVOS_TICKET_TIENDA = ['Duda sobre mi pedido', 'Cambio de producto', 'Facturación', 'Sugerencia o comentario', 'Otro'];

function usuarioSesionTienda() {
    try { return JSON.parse(localStorage.getItem('casaBarro_usuario')); } catch (error) { return null; }
}

function insigniaTicketTienda(ticket) {
    return `<span class="badge-ticket ${CLASES_ESTADO_TICKET_TIENDA[ticket.estado] || 'abierto'}">${escaparHtmlSCM(ticket.etiqueta)}</span>`;
}

function fechaCortaTienda(valor) {
    if (!valor) return '—';
    return new Date(String(valor).replace(' ', 'T') + 'Z').toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
}

window.abrirFormularioTicketTienda = async function (pedidoIdPreseleccionado = null) {
    const usuario = usuarioSesionTienda();

    if (!haySesionTienda() || !usuario) {
        return Swal.fire({
            icon: 'info',
            title: 'Inicia sesión para contactarnos',
            text: 'Así podemos ligar tu mensaje a tu cuenta y darte seguimiento.',
            showCancelButton: true,
            confirmButtonText: 'Iniciar sesión',
            cancelButtonText: 'Ahora no',
            confirmButtonColor: '#3c4a45'
        }).then(resultado => { if (resultado.isConfirmed) window.location.href = 'login.html'; });
    }

    if (usuario.rol !== 'cliente') {
        return Swal.fire({ icon: 'info', title: 'Solo para clientes', text: 'Los tickets de atención los abren los clientes de la tienda.', confirmButtonColor: '#3c4a45' });
    }

    let pedidos = [];
    try { pedidos = (await apiCarritoTienda('/tienda/pedidos')).data; } catch (error) { pedidos = []; }

    const campo = 'width:100%; padding:9px; border:1px solid #ccc; border-radius:8px; font-family:inherit; box-sizing:border-box;';
    const etiqueta = 'display:block; font-size:.8rem; font-weight:bold; color:#555; margin:12px 0 4px 0; text-align:left;';
    let captcha = null;

    const resultado = await Swal.fire({
        title: 'Contáctanos',
        width: 520,
        confirmButtonColor: '#3c4a45',
        showCancelButton: true,
        confirmButtonText: 'Enviar mensaje',
        cancelButtonText: 'Cancelar',
        html: `<div style="text-align:left;">
            <label style="${etiqueta}">Motivo</label>
            <select id="tk-motivo" style="${campo}">${MOTIVOS_TICKET_TIENDA.map(m => `<option value="${escaparHtmlSCM(m)}">${escaparHtmlSCM(m)}</option>`).join('')}</select>
            <input type="text" id="tk-asunto-otro" style="${campo} margin-top:8px; display:none;" placeholder="Escribe el asunto" maxlength="100">
            ${pedidos.length ? `<label style="${etiqueta}">Pedido relacionado (opcional)</label>
            <select id="tk-pedido" style="${campo}"><option value="">Ninguno</option>${pedidos.map(p => `<option value="${p.id}" ${Number(pedidoIdPreseleccionado) === p.id ? 'selected' : ''}>${escaparHtmlSCM(p.folio)} · ${escaparHtmlSCM(fechaCortaTienda(p.fecha))} · ${dineroTienda(p.total)}</option>`).join('')}</select>` : ''}
            <label style="${etiqueta}">Mensaje</label>
            <textarea id="tk-mensaje" style="${campo} min-height:110px;" maxlength="1000" placeholder="Cuéntanos en qué podemos ayudarte..."></textarea>
            <div id="captcha-ticket" class="captcha-contenedor captcha-modal"></div>
        </div>`,
        didOpen: async () => {
            captcha = await renderizarCaptchaTienda(document.getElementById('captcha-ticket'));
            const motivo = document.getElementById('tk-motivo');
            motivo.addEventListener('change', () => {
                document.getElementById('tk-asunto-otro').style.display = motivo.value === 'Otro' ? '' : 'none';
            });
        },
        preConfirm: async () => {
            const motivo = document.getElementById('tk-motivo').value;
            const asunto = motivo === 'Otro' ? document.getElementById('tk-asunto-otro').value.trim() : motivo;
            const campoPedido = document.getElementById('tk-pedido');
            const captchaToken = tokenCaptchaObligatorioTienda(captcha, true);
            if (captchaToken === null) return false;

            try {
                return await apiCarritoTienda('/atencion/ticket', {
                    method: 'POST',
                    body: JSON.stringify({
                        asunto,
                        mensaje: document.getElementById('tk-mensaje').value.trim(),
                        pedido_id: campoPedido && campoPedido.value ? Number(campoPedido.value) : null,
                        captcha_token: captchaToken
                    })
                });
            } catch (error) {
                if (captcha) captcha.reiniciar();
                Swal.showValidationMessage(error.message);
                return false;
            }
        }
    });

    if (resultado.isConfirmed && resultado.value) {
        await Swal.fire({
            icon: 'success',
            title: '¡Mensaje enviado!',
            text: `${resultado.value.data.folio}: ${resultado.value.mensaje}`,
            confirmButtonColor: '#3c4a45'
        });
        if (document.getElementById('perfil-tickets-contenido')) await cargarPerfilTienda();
    }
};

window.verTicketTienda = async function (ticketId) {
    let ticket;
    try {
        ticket = (await apiCarritoTienda(`/atencion/ticket/${Number(ticketId)}`)).data;
    } catch (error) {
        return Swal.fire({ icon: 'error', title: 'No se pudo cargar el ticket', text: error.message, confirmButtonColor: '#3c4a45' });
    }

    const puedeCerrar = ticket.estado !== 'cerrado';

    const resultado = await Swal.fire({
        title: `${escaparHtmlSCM(ticket.folio)}`,
        confirmButtonColor: '#3c4a45',
        confirmButtonText: 'Cerrar ventana',
        showDenyButton: puedeCerrar,
        denyButtonText: 'Ya no necesito ayuda (cerrar ticket)',
        denyButtonColor: '#8a8a8a',
        html: `<div style="text-align:left; font-size:.93rem;">
            <p style="margin-bottom:6px;"><strong>${escaparHtmlSCM(ticket.asunto)}</strong></p>
            <p style="margin-bottom:10px;">${insigniaTicketTienda(ticket)} <span style="color:#777; margin-left:6px;">${escaparHtmlSCM(fechaCortaTienda(ticket.fecha))}${ticket.pedido_folio ? ` · Pedido ${escaparHtmlSCM(ticket.pedido_folio)}` : ''}</span></p>
            <div style="background:#fcf9f2; border:1px solid #eae5db; border-radius:8px; padding:12px; white-space:pre-wrap;">${escaparHtmlSCM(ticket.mensaje)}</div>
            ${ticket.respuesta
                ? `<p style="margin:12px 0 0 0; color:#777; font-size:.82rem;">Respuesta de ${escaparHtmlSCM(ticket.respondido_por || 'Casa Barro')} · ${escaparHtmlSCM(fechaCortaTienda(ticket.fecha_respuesta))}</p><div class="ticket-respuesta">${escaparHtmlSCM(ticket.respuesta)}</div>`
                : '<p style="margin-top:12px; color:#777;">Aún no hay respuesta. Te avisaremos aquí en cuanto la tengamos.</p>'}
        </div>`
    });

    if (resultado.isDenied) {
        try {
            await apiCarritoTienda(`/atencion/ticket/${ticket.id}/estado`, { method: 'PUT', body: JSON.stringify({ estado: 'cerrado' }) });
            avisoTienda('success', 'Ticket cerrado');
            if (document.getElementById('perfil-tickets-contenido')) await cargarPerfilTienda();
        } catch (error) {
            avisoTienda('error', error.message);
        }
    }
};

window.editarDatosPerfil = async function () {
    if (!window.__perfilTienda) return;
    const perfil = window.__perfilTienda;
    const campo = 'width:100%; padding:9px; border:1px solid #ccc; border-radius:8px; font-family:inherit; box-sizing:border-box;';
    const etiqueta = 'display:block; font-size:.8rem; font-weight:bold; color:#555; margin:12px 0 4px 0; text-align:left;';

    const resultado = await Swal.fire({
        title: 'Editar mis datos',
        confirmButtonColor: '#3c4a45',
        showCancelButton: true,
        confirmButtonText: 'Guardar cambios',
        cancelButtonText: 'Cancelar',
        html: `<div style="text-align:left;">
            <label style="${etiqueta}">Nombre</label>
            <input id="pf-nombre" style="${campo}" maxlength="80" value="${escaparHtmlSCM(perfil.nombre)}">
            <label style="${etiqueta}">Correo (no se puede cambiar)</label>
            <input style="${campo} background:#f3f3f3;" value="${escaparHtmlSCM(perfil.correo)}" disabled>
            <label style="${etiqueta}">Teléfono</label>
            <input id="pf-telefono" style="${campo}" maxlength="20" placeholder="Ej. 449 123 4567" value="${escaparHtmlSCM(perfil.telefono)}">
            <label style="${etiqueta}">Dirección de entrega</label>
            <input id="pf-direccion" style="${campo}" maxlength="250" placeholder="Calle y número, colonia, C.P." value="${escaparHtmlSCM(perfil.direccion)}">
        </div>`,
        preConfirm: async () => {
            try {
                return await apiCarritoTienda('/auth/perfil', {
                    method: 'PUT',
                    body: JSON.stringify({
                        nombre: document.getElementById('pf-nombre').value.trim(),
                        telefono: document.getElementById('pf-telefono').value.trim(),
                        direccion: document.getElementById('pf-direccion').value.trim()
                    })
                });
            } catch (error) {
                Swal.showValidationMessage(error.message);
                return false;
            }
        }
    });

    if (resultado.isConfirmed && resultado.value) {
        const usuario = usuarioSesionTienda();
        if (usuario) {
            usuario.nombre = resultado.value.perfil.nombre;
            localStorage.setItem('casaBarro_usuario', JSON.stringify(usuario));
        }
        avisoTienda('success', resultado.value.mensaje);
        await cargarPerfilTienda();
    }
};

window.verHistorialPedidos = async function () {
    try {
        const { data } = await apiCarritoTienda('/tienda/pedidos');

        const filas = data.length
            ? data.map(p => `<tr style="border-bottom:1px solid #eee;">
                <td style="padding:8px 4px; text-align:left;"><strong>${escaparHtmlSCM(p.folio)}</strong></td>
                <td style="padding:8px 4px;">${escaparHtmlSCM(fechaCortaTienda(p.fecha))}</td>
                <td style="padding:8px 4px; text-align:right;">${dineroTienda(p.total)}</td>
                <td style="padding:8px 4px;"><span class="etiqueta-estado-pedido">${escaparHtmlSCM(p.etiqueta)}</span></td>
                <td style="padding:8px 4px;"><button type="button" class="btn-primary" style="padding:4px 10px; font-size:.8rem;" onclick="Swal.close(); verPedidoTienda(${p.id})">Ver</button></td>
            </tr>`).join('')
            : '<tr><td colspan="5" style="padding:15px; color:#777;">Aún no tienes pedidos. ¡Prueba algo del menú!</td></tr>';

        Swal.fire({
            title: 'Mis pedidos',
            width: 640,
            confirmButtonColor: '#3c4a45',
            confirmButtonText: 'Cerrar',
            html: `<div style="max-height:340px; overflow-y:auto;"><table style="width:100%; border-collapse:collapse; font-size:.9rem;">
                <thead><tr style="text-align:left; border-bottom:2px solid #eae5db;"><th style="padding:6px 4px;">Orden</th><th style="padding:6px 4px;">Fecha</th><th style="padding:6px 4px; text-align:right;">Total</th><th style="padding:6px 4px;">Estado</th><th></th></tr></thead>
                <tbody>${filas}</tbody></table></div>`
        });
    } catch (error) {
        Swal.fire({ icon: 'error', title: 'No se pudieron cargar tus pedidos', text: error.message, confirmButtonColor: '#3c4a45' });
    }
};

window.cargarPerfilTienda = async function () {
    const datos = document.getElementById('perfil-datos-contenido');
    if (!datos) return;

    if (!haySesionTienda()) {
        return Swal.fire({ icon: 'info', title: 'Inicia sesión', text: 'Entra con tu cuenta para ver tu perfil.', confirmButtonColor: '#3c4a45' })
            .then(() => { window.location.href = 'login.html'; });
    }

    try {
        const { perfil, resumen } = await apiCarritoTienda('/auth/perfil');
        window.__perfilTienda = perfil;

        const saludo = document.getElementById('perfil-saludo');
        if (saludo) saludo.textContent = `Hola, ${String(perfil.nombre).split(' ')[0]}`;

        const fila = (etiqueta, valor) => `<p><strong>${etiqueta}:</strong> ${valor ? escaparHtmlSCM(valor) : '<span style="color:#999;">Sin registrar</span>'}</p>`;
        datos.innerHTML = fila('Nombre', perfil.nombre) + fila('Correo', perfil.correo) + fila('Teléfono', perfil.telefono) + fila('Dirección', perfil.direccion) + fila('Cliente desde', fechaCortaTienda(perfil.fecha_registro));

        if (resumen) {
            const pedidos = document.getElementById('perfil-pedidos-contenido');
            pedidos.innerHTML = resumen.pedidos_total
                ? `<p>Tienes <strong>${resumen.pedidos_total}</strong> pedido(s) realizado(s).</p>
                   <p style="margin-top:10px; color:var(--verde-logo);"><strong>Último pedido:</strong></p>
                   <p>${escaparHtmlSCM(resumen.ultimo_pedido.folio)} · ${escaparHtmlSCM(fechaCortaTienda(resumen.ultimo_pedido.fecha))} · ${dineroTienda(resumen.ultimo_pedido.total)}</p>
                   <p><span class="etiqueta-estado-pedido">${escaparHtmlSCM(resumen.ultimo_pedido.etiqueta)}</span></p>`
                : '<p>Todavía no tienes pedidos. <a href="catalogo.html" style="color:var(--verde-logo); font-weight:bold;">Ver el menú</a></p>';

            document.getElementById('perfil-monedero-contenido').innerHTML =
                `<p>Saldo disponible:</p><p style="font-size:1.8rem; font-weight:bold; color:var(--verde-logo); margin:4px 0 0 0;">${dineroTienda(resumen.saldo_monedero)}</p>`;
        }

        const tickets = (await apiCarritoTienda('/atencion/tickets')).data;
        document.getElementById('perfil-tickets-contenido').innerHTML = tickets.length
            ? tickets.map(t => `<div class="ticket-item" data-ticket="${t.id}">
                    <div><strong style="font-size:.9rem;">${escaparHtmlSCM(t.asunto)}</strong><br><small>${escaparHtmlSCM(t.folio)} · ${escaparHtmlSCM(fechaCortaTienda(t.fecha))}</small></div>
                    ${insigniaTicketTienda(t)}
                </div>`).join('')
            : '<p style="color:#777;">No tienes tickets. Si necesitas ayuda, abre uno con el botón "Nuevo ticket".</p>';

        document.querySelectorAll('#perfil-tickets-contenido .ticket-item').forEach(item => {
            item.addEventListener('click', () => verTicketTienda(item.dataset.ticket));
        });
    } catch (error) {
        if (error.status === 401) {
            localStorage.removeItem('casaBarro_token');
            localStorage.removeItem('casaBarro_usuario');
            window.location.href = 'login.html';
        } else {
            datos.innerHTML = `<p style="color:#b7410e;">${escaparHtmlSCM(error.message)}</p>`;
        }
    }
};

// ------------------------------------------------------------
// ETAPA 4 · DÍA 6 · SEGURIDAD DE SESIÓN
// La sesión real vive en el servidor (y en una cookie HttpOnly);
// aquí solo se guarda lo necesario para pintar la interfaz.
// ------------------------------------------------------------
const CLAVES_SESION_LOCAL_TIENDA = [
    'casaBarro_token', 'casaBarro_usuario', 'casaBarro_volver',
    'casaBarro_carrito', 'casaBarro_cupon', 'casaBarro_propina', 'casaBarro_totalFinal'
];

function limpiarSesionLocalTienda() {
    CLAVES_SESION_LOCAL_TIENDA.forEach(clave => localStorage.removeItem(clave));
    carrito = [];
    cuponAplicado = null;
    propinaPorcentaje = 0;
}

window.cerrarSesionTienda = async function (destino = 'index.html') {
    try {
        await fetch(`${API_TIENDA_BASE}/auth/logout`, { method: 'POST' });
    } catch (error) {
        console.warn('No se pudo avisar al servidor del cierre de sesión:', error.message);
    }

    limpiarSesionLocalTienda();
    window.location.href = destino;
};

// Misma política que el servidor: 8+ caracteres con letras y números
function validarPasswordLocalTienda(password, correo = '') {
    if (String(password).length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
    if (String(password).length > 128) return 'La contraseña no puede superar 128 caracteres.';
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'La contraseña debe incluir letras y números.';
    if (correo && String(password).toLowerCase() === String(correo).toLowerCase()) return 'La contraseña no puede ser igual a tu correo.';
    return null;
}

function validarRegistroLocalTienda(datos) {
    if (datos.nombre.length < 3) return 'Escribe tu nombre completo (mínimo 3 caracteres).';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(datos.correo)) return 'Escribe un correo electrónico válido.';
    return validarPasswordLocalTienda(datos.password, datos.correo);
}

// Al cargar cada página se comprueba que la sesión siga vigente en el servidor
window.verificarSesionTienda = async function () {
    const usuarioLocal = usuarioSesionTienda();
    if (!localStorage.getItem('casaBarro_token') && !usuarioLocal) return;

    // Versiones anteriores guardaban la contraseña en el navegador: se elimina
    if (usuarioLocal && 'password' in usuarioLocal) {
        delete usuarioLocal.password;
        localStorage.setItem('casaBarro_usuario', JSON.stringify(usuarioLocal));
    }

    try {
        const respuesta = await fetch(`${API_TIENDA_BASE}/auth/sesion`, { cache: 'no-store' });

        if (respuesta.status === 401) {
            limpiarSesionLocalTienda();
            configurarMenuUsuarioTienda();
            avisoTienda('info', 'Tu sesión expiró. Inicia sesión de nuevo.');
            return;
        }

        if (respuesta.ok) {
            const datos = await respuesta.json();
            localStorage.setItem('casaBarro_usuario', JSON.stringify({ ...(usuarioLocal || {}), ...datos.usuario }));
            configurarMenuUsuarioTienda();
        }
    } catch (error) {
        // Sin conexión: se conserva lo que ya había
    }
};

window.cambiarPasswordTienda = async function () {
    const campo = 'width:100%; padding:9px; border:1px solid #ccc; border-radius:8px; font-family:inherit; box-sizing:border-box;';
    const etiqueta = 'display:block; font-size:.8rem; font-weight:bold; color:#555; margin:12px 0 4px 0; text-align:left;';

    const resultado = await Swal.fire({
        title: 'Cambiar contraseña',
        confirmButtonColor: '#3c4a45',
        showCancelButton: true,
        confirmButtonText: 'Cambiar contraseña',
        cancelButtonText: 'Cancelar',
        html: `<div style="text-align:left;">
            <label style="${etiqueta}">Contraseña actual</label>
            <input id="pw-actual" type="password" autocomplete="current-password" style="${campo}">
            <label style="${etiqueta}">Nueva contraseña</label>
            <input id="pw-nueva" type="password" autocomplete="new-password" style="${campo}" placeholder="Mínimo 8 caracteres, con letras y números">
            <label style="${etiqueta}">Repite la nueva contraseña</label>
            <input id="pw-repetir" type="password" autocomplete="new-password" style="${campo}">
        </div>`,
        preConfirm: async () => {
            const actual = document.getElementById('pw-actual').value;
            const nueva = document.getElementById('pw-nueva').value;
            const repetir = document.getElementById('pw-repetir').value;
            const usuario = usuarioSesionTienda();

            if (!actual) { Swal.showValidationMessage('Escribe tu contraseña actual.'); return false; }
            const problema = validarPasswordLocalTienda(nueva, usuario ? usuario.correo : '');
            if (problema) { Swal.showValidationMessage(problema); return false; }
            if (nueva !== repetir) { Swal.showValidationMessage('Las contraseñas nuevas no coinciden.'); return false; }

            try {
                return await apiCarritoTienda('/auth/password', { method: 'PUT', body: JSON.stringify({ password_actual: actual, password_nueva: nueva }) });
            } catch (error) {
                Swal.showValidationMessage(error.message);
                return false;
            }
        }
    });

    if (resultado.isConfirmed && resultado.value) {
        Swal.fire({ icon: 'success', title: '¡Listo!', text: resultado.value.mensaje, confirmButtonColor: '#3c4a45' });
    }
};

// Se ejecuta al cargar cada página: trae el carrito de la cuenta y fusiona el de invitado.
window.sincronizarCarritoSesion = async function () {
    if (!haySesionTienda()) return;

    try {
        const locales = (JSON.parse(localStorage.getItem('casaBarro_carrito')) || [])
            .filter(item => item.producto_id);

        if (locales.length) {
            const resultado = await apiCarritoTienda('/carrito/fusionar', {
                method: 'POST',
                body: JSON.stringify({
                    items: locales.map(item => ({
                        producto_id: item.producto_id,
                        cantidad: item.cantidad,
                        opciones: item.opciones_lista || (item.opcion ? String(item.opcion).split(' + ') : [])
                    }))
                })
            });
            localStorage.removeItem('casaBarro_carrito');
            aplicarCarritoServidorTienda(resultado.carrito);
            if (resultado.omitidos && resultado.omitidos.length) {
                avisoTienda('info', `${resultado.omitidos.length} producto(s) de tu carrito ya no estaban disponibles.`);
            }
        } else {
            localStorage.removeItem('casaBarro_carrito');
            const resultado = await apiCarritoTienda('/carrito/mi');
            aplicarCarritoServidorTienda(resultado.carrito);
        }
    } catch (error) {
        if (error.status === 401) {
            // La sesión expiró: se vuelve al modo invitado
            localStorage.removeItem('casaBarro_token');
            localStorage.removeItem('casaBarro_usuario');
            carrito = JSON.parse(localStorage.getItem('casaBarro_carrito')) || [];
        } else {
            console.warn('No se pudo sincronizar el carrito:', error.message);
        }
    }
};

window.mostrarProximamente = function() { Swal.fire({ title: '¡Próximamente!', text: 'Función disponible muy pronto.', icon: 'info', confirmButtonText: 'Entendido', confirmButtonColor: '#3c4a45' }); }
window.aplicarDescuento = function(codigo) { return aplicarCuponTienda(codigo, { redirigir: true }); }
window.mostrarPoliticas = function() { Swal.fire({ title: 'Políticas', html: `<p style="text-align:justify;">Cancelaciones no permitidas una vez en preparación...</p>`, confirmButtonColor: '#3c4a45' }); }
window.actualizarUI = function() { const cartCountElement = document.getElementById('cart-count'); if (cartCountElement) cartCountElement.innerText = carrito.reduce((t, i) => t + i.cantidad, 0); }
window.cambiarCantidad = function(cambio) { let el = document.getElementById('swal-cantidad'); let nueva = parseInt(el.innerText) + cambio; if (nueva >= 1) el.innerText = nueva; }
window.cambiarCantidadCarrito = async function(index, cambio) {
    const item = carrito[index];
    if (!item) return;
    const nueva = item.cantidad + cambio;
    if (nueva < 1) return;

    if (haySesionTienda() && item.item_id) {
        try {
            const r = await apiCarritoTienda(`/carrito/item/${item.item_id}`, { method: 'PUT', body: JSON.stringify({ cantidad: nueva }) });
            aplicarCarritoServidorTienda(r.carrito);
        } catch (error) {
            return avisoTienda('warning', error.message);
        }
    } else {
        item.cantidad = nueva;
        guardarCarritoLocalTienda();
    }

    actualizarUI();
    renderizarCarrito();
}

window.confirmarAgregarAlCarrito = async function(
    nombre,
    precio,
    productoId = null
) {

    /*
    Si viene de un producto de la base de datos,
    verificamos nuevamente la disponibilidad real
    antes de agregarlo.
    */

    if (productoId) {

        try {

            const respuesta = await fetch(
                `http://localhost:3000/api/productos/${productoId}/disponibilidad`,
                {
                    cache: 'no-store'
                }
            );

            const resultado =
                await respuesta.json();

            if (!respuesta.ok) {

                throw new Error(
                    resultado.error ||
                    'No se pudo comprobar la disponibilidad.'
                );
            }

            const disponibles =
                Number(
                    resultado.disponibles || 0
                );

            if (disponibles <= 0) {

                return Swal.fire({

                    icon: 'warning',

                    title: 'Producto agotado',

                    text:
                        'Este producto ya no tiene disponibilidad suficiente para agregarse al carrito.',

                    confirmButtonColor:
                        '#3c4a45'
                });
            }

        } catch (error) {

            console.error(
                'Error comprobando disponibilidad:',
                error
            );

            return Swal.fire({

                icon: 'error',

                title:
                    'No se pudo comprobar la disponibilidad',

                text:
                    'Intenta nuevamente.',

                confirmButtonColor:
                    '#3c4a45'
            });
        }
    }

    const cantidad =
        parseInt(
            document.getElementById(
                'swal-cantidad'
            ).innerText
        );

    const opt =
        document.getElementById(
            'swal-opciones'
        )
            ? document.getElementById(
                'swal-opciones'
              ).value
            : null;

    const ext =
        document.getElementById(
            'swal-extras'
        )
            ? document.getElementById(
                'swal-extras'
              ).value
            : null;

    const stringOpcion =
        [opt, ext]
            .filter(Boolean)
            .join(' + ') ||
        null;

    const nombresOpcionesCarrito = [opt, ext].filter(Boolean);

    if (haySesionTienda() && productoId) {
        // Cliente con sesión: el carrito vive en la base de datos y el precio lo calcula el servidor
        try {
            const r = await apiCarritoTienda('/carrito/agregar', {
                method: 'POST',
                body: JSON.stringify({
                    producto_id: Number(productoId),
                    cantidad,
                    opciones: nombresOpcionesCarrito
                })
            });
            aplicarCarritoServidorTienda(r.carrito);
        } catch (error) {
            return Swal.fire({
                icon: 'warning',
                title: 'No se pudo agregar',
                text: error.message,
                confirmButtonColor: '#3c4a45'
            });
        }
    } else {
        // Invitado: carrito local (se fusiona con su cuenta al iniciar sesión)
        const productoCatalogo = catalogoProductosCache.find(p => Number(p.id) === Number(productoId));
        const extra = calcularExtraOpcionesTienda(productoCatalogo, nombresOpcionesCarrito);

        carrito.push({
            producto: nombre,
            precio: Number(precio) + extra,
            cantidad: cantidad,
            opcion: stringOpcion,
            opciones_lista: nombresOpcionesCarrito,
            producto_id: productoId ? Number(productoId) : null
        });

        guardarCarritoLocalTienda();
    }

    actualizarUI();

    Swal.fire({

        toast:
            true,

        position:
            'top-end',

        icon:
            'success',

        title:
            'Agregado al carrito',

        showConfirmButton:
            false,

        timer:
            1500
    });
}

window.cambiarPropina = function(porcentaje) { propinaPorcentaje = porcentaje; localStorage.setItem('casaBarro_propina', String(porcentaje)); renderizarCarrito(); }

window.vaciarCarrito = function() {
    Swal.fire({ title: '¿Vaciar carrito?', icon: 'warning', showCancelButton: true, confirmButtonColor: '#d33', confirmButtonText: 'Sí' }).then(async (res) => {
        if (!res.isConfirmed) return;

        if (haySesionTienda()) {
            try {
                await apiCarritoTienda('/carrito/vaciar/mi', { method: 'DELETE' });
            } catch (error) {
                return avisoTienda('error', error.message);
            }
        }

        carrito = [];
        localStorage.removeItem('casaBarro_carrito');
        cuponAplicado = null;
        localStorage.removeItem('casaBarro_cupon');
        localStorage.removeItem('casaBarro_propina');
        actualizarUI();
        renderizarCarrito();
    });
}

window.removerDescuento = function() { cuponAplicado = null; localStorage.removeItem('casaBarro_cupon'); renderizarCarrito(); }

window.validarCuponManual = function() {
    const campo = document.getElementById('input-cupon');
    const codigo = campo ? campo.value.trim().toUpperCase() : '';
    if (!codigo) return Swal.fire({ toast: true, position: 'top-end', icon: 'warning', title: 'Escribe un código', showConfirmButton: false, timer: 2000 });
    return aplicarCuponTienda(codigo);
}

window.renderizarCarrito = async function() {
    const contenedor = document.getElementById('carrito-contenido');
    if (!contenedor) return; 
    if (carrito.length === 0) {
        contenedor.innerHTML = `<div class="carrito-vacio"><h2 style="color:var(--verde-logo);">Tu pedido está vacío</h2><a href="catalogo.html" class="btn-primary" style="display:inline-block; text-decoration:none; margin-top:15px;">Ver Menú</a></div>`;
        return;
    }
    let htmlItems = '<div class="carrito-grid"><div class="carrito-items"><div style="text-align: right; margin-bottom: 15px;"><button class="btn-eliminar" onclick="vaciarCarrito()">Vaciar carrito</button></div>';
    let subtotal = 0;
    carrito.forEach((item, index) => {
        const totalItem = item.precio * item.cantidad; subtotal += totalItem;
        const infoOpcion = item.opcion ? `<p style="font-size:0.85rem; color:#777; margin-bottom: 8px;">Opción: ${item.opcion}</p>` : '';
        htmlItems += `
            <div class="item-carrito" style="align-items: center;">
                <div style="flex-grow: 1;"><h4 style="color:var(--verde-logo); font-size: 1.1rem; margin-bottom: 5px;">${item.producto}</h4>${infoOpcion}<p style="font-size:1rem; color: #557268; font-weight:bold;">$${item.precio.toFixed(2)}</p></div>
                <div style="display: flex; align-items: center; gap: 12px; margin: 0 20px;"><button onclick="cambiarCantidadCarrito(${index}, -1)" style="background: #eae5db; border:none; border-radius:5px; width:30px; height:30px; cursor:pointer; font-weight:bold; color:#3c4a45; font-size: 1.2rem;">-</button><span style="font-weight:bold; font-size: 1.1rem; min-width: 20px; text-align: center;">${item.cantidad}</span><button onclick="cambiarCantidadCarrito(${index}, 1)" style="background: var(--verde-logo); border:none; border-radius:5px; width:30px; height:30px; cursor:pointer; font-weight:bold; color:white; font-size: 1.2rem;">+</button></div>
                <div style="text-align:right; min-width: 90px;"><p style="font-weight:bold; font-size: 1.2rem; color:#3c4a45; margin-bottom:10px;">$${totalItem.toFixed(2)}</p><button class="btn-eliminar" onclick="eliminarDelCarrito(${index})">Quitar</button></div>
            </div>`;
    });
    htmlItems += '</div>';

    const version = ++versionRenderCarritoTienda;
    let cotizacion = null;

    try {
        cotizacion = await cotizarCarritoTienda();
    } catch (error) {
        console.warn('No se pudo cotizar el carrito:', error.message);
    }

    // Si hubo otro render mientras esperábamos al servidor, este ya quedó obsoleto
    if (version !== versionRenderCarritoTienda) return;

    // Un cupón que dejó de ser válido (venció, se desactivó...) se retira y se avisa
    if (cotizacion && cotizacion.cupon_error && cuponAplicado) {
        const mensaje = cotizacion.cupon_error;
        cuponAplicado = null;
        localStorage.removeItem('casaBarro_cupon');
        avisoTienda('info', `Cupón retirado: ${mensaje}`);
    }

    if (cotizacion) {
        localStorage.setItem('casaBarro_totalFinal', Number(cotizacion.total).toFixed(2));
    }

    htmlItems += htmlResumenCarritoTienda(cotizacion);
    contenedor.innerHTML = htmlItems;
}

window.eliminarDelCarrito = async function(index) {
    const item = carrito[index];
    if (!item) return;

    if (haySesionTienda() && item.item_id) {
        try {
            const r = await apiCarritoTienda(`/carrito/item/${item.item_id}`, { method: 'DELETE' });
            aplicarCarritoServidorTienda(r.carrito);
        } catch (error) {
            return avisoTienda('error', error.message);
        }
    } else {
        carrito.splice(index, 1);
        guardarCarritoLocalTienda();
    }

    actualizarUI();
    renderizarCarrito();
}

window.abrirDetalleMejorado = function(
    nombre,
    descripcion,
    precioStr,
    imagenUrl,
    alineacion = 'center',
    opcionesStr = '',
    extrasStr = '',
    productoId = null,
    disponible = true,
    stockDisponible = null
) {

    const precioNum =
        parseFloat(
            precioStr
                .replace('$', '')
                .replace(' MXN', '')
        );

    let opcionesHtml =
        '';

    if (opcionesStr) {

        opcionesHtml += `
            <select
                id="swal-opciones"
                class="swal2-select"
                style="
                    display:flex;
                    width:100%;
                    margin:10px 0
                    ${extrasStr ? '10px' : '20px'}
                    0;
                    font-size:1rem;
                "
            >

                ${
                    opcionesStr
                        .split(',')
                        .map(
                            (op, i) => `
                                <option
                                    value="${op.trim()}"
                                    ${i === 0 ? 'selected' : ''}
                                >
                                    ${op.trim()}
                                </option>
                            `
                        )
                        .join('')
                }

            </select>
        `;
    }

    if (extrasStr) {

        opcionesHtml += `
            <select
                id="swal-extras"
                class="swal2-select"

                style="
                    display:flex;
                    width:100%;
                    margin:0 0 20px 0;
                    font-size:1rem;
                "
            >

                ${
                    extrasStr
                        .split(',')
                        .map(
                            (ex, i) => `
                                <option
                                    value="${ex.trim()}"
                                    ${i === 0 ? 'selected' : ''}
                                >
                                    ${ex.trim()}
                                </option>
                            `
                        )
                        .join('')
                }

            </select>
        `;
    }

    const nombreSeguroJS =
        String(nombre)
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");

    let controlesCompra =
        '';

    if (disponible) {

        controlesCompra = `

            <div
                style="
                    display:flex;
                    align-items:center;
                    justify-content:center;
                    gap:20px;
                    margin-bottom:25px;
                "
            >

                <button
                    onclick="cambiarCantidad(-1)"

                    style="
                        background-color:#eae5db;
                        border:none;
                        border-radius:50%;
                        width:40px;
                        height:40px;
                        font-size:1.5rem;
                        cursor:pointer;
                        color:#3c4a45;
                    "
                >
                    -
                </button>

                <span
                    id="swal-cantidad"

                    style="
                        font-size:1.4rem;
                        font-weight:bold;
                        min-width:30px;
                    "
                >
                    1
                </span>

                <button
                    onclick="cambiarCantidad(1)"

                    style="
                        background-color:var(--verde-logo);
                        border:none;
                        border-radius:50%;
                        width:40px;
                        height:40px;
                        font-size:1.5rem;
                        cursor:pointer;
                        color:white;
                    "
                >
                    +
                </button>

            </div>

            <button
                onclick="
                    confirmarAgregarAlCarrito(
                        '${nombreSeguroJS}',
                        ${precioNum},
                        ${
                            productoId
                                ? Number(productoId)
                                : 'null'
                        }
                    )
                "

                class="btn-primary"

                style="
                    width:100%;
                    padding:12px;
                    border-radius:30px;
                    margin-bottom:25px;
                "
            >
                Agregar al carrito
            </button>
        `;

    } else {

        controlesCompra = `

            <div
                style="
                    background:#eee;
                    color:#777;
                    padding:12px;
                    border-radius:10px;
                    text-align:center;
                    font-weight:bold;
                    margin:10px 0 20px 0;
                "
            >
                Producto agotado
            </div>

            <button
                disabled

                style="
                    width:100%;
                    padding:12px;
                    border:none;
                    border-radius:30px;
                    margin-bottom:25px;
                    background:#aaa;
                    color:white;
                    cursor:not-allowed;
                    font-weight:bold;
                "
            >
                No disponible
            </button>
        `;
    }

    Swal.fire({

        title:
            nombre,

        html: `

            <img
                src="${imagenUrl}"
                alt="${nombre}"

                style="
                    width:100%;
                    height:250px;
                    object-fit:cover;
                    object-position:${alineacion};
                    border-radius:12px;
                    margin-bottom:15px;
                "
            >

            <p
                style="
                    text-align:justify;
                    margin-bottom:15px;
                    color:#555;
                "
            >
                ${descripcion}
            </p>

            <h3
                style="
                    color:#3c4a45;
                    font-size:1.8rem;
                    margin-bottom:10px;
                "
            >
                ${precioStr}
            </h3>

            ${
                stockDisponible !== null && disponible
                    ? `<p style="margin:-5px 0 12px 0; font-size:.9rem; color:${Number(stockDisponible) <= 5 ? '#b7410e' : '#557268'}; font-weight:bold;">
                           ${Number(stockDisponible) <= 5 ? '¡Últimas piezas! ' : ''}Disponibles: ${Number(stockDisponible)}
                       </p>`
                    : ''
            }

            ${opcionesHtml}

            ${controlesCompra}
        `,

        showConfirmButton:
            false,

        showCloseButton:
            true,

        width:
            '480px'
    });
}

// ============================================================
// CATÁLOGO DINÁMICO
// ============================================================

let catalogoProductosCache = [];

function normalizarTextoCatalogo(texto) {

    return String(texto || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

function obtenerClaseEtiquetaCatalogo(tipo) {

    switch (
        String(tipo || '')
            .toLowerCase()
    ) {

        case 'vendido':
            return 'badge-vendido';

        case 'oferta':
            return 'badge-oferta';

        case 'nuevo':
            return 'badge-nuevo';

        default:
            return '';
    }
}

async function refrescarProductoCacheTienda(productoId) {
    try {
        const respuesta = await fetch(`${API_TIENDA_BASE}/catalogo/${Number(productoId)}`, { cache: 'no-store' });
        if (!respuesta.ok) return;
        const resultado = await respuesta.json();
        if (!resultado.data) return;
        const indice = catalogoProductosCache.findIndex(p => Number(p.id) === Number(productoId));
        if (indice >= 0) {
            catalogoProductosCache[indice] = { ...catalogoProductosCache[indice], ...resultado.data };
        } else {
            catalogoProductosCache.push(resultado.data);
        }
    } catch (error) {
        // Si falla, se usa lo que ya estaba en pantalla
    }
}

async function abrirDetalleProductoBD(productoId) {
    await refrescarProductoCacheTienda(productoId);

    const producto =
        catalogoProductosCache.find(
            item =>
                Number(item.id) ===
                Number(productoId)
        );

    if (!producto) {
        return;
    }

    const grupos =
        Array.isArray(producto.grupos)
            ? producto.grupos
            : [];

    const opcionesStr =
        grupos[0]?.opciones
            ?.map(opcion =>
                opcion.nombre
            )
            .join(', ')
        || '';

    const extrasStr =
        grupos[1]?.opciones
            ?.map(opcion =>
                opcion.nombre
            )
            .join(', ')
        || '';

    const precio =
        `$${Number(
            producto.precio || 0
        ).toFixed(2)} MXN`;

    const estaDisponible =
    producto.estado === 'disponible' &&
    Number(producto.stock_actual || 0) > 0;

        abrirDetalleMejorado(
            producto.nombre,
            producto.descripcion || '',
            precio,
            producto.imagen,
            producto.imagen_posicion || 'center',
            opcionesStr,
            extrasStr,
            producto.id,
            estaDisponible,
            producto.stock_actual
        );
}

function htmlPrecioTienda(producto) {
    const precio = Number(producto.precio || 0).toFixed(2);

    if (!producto.promocion) {
        return `<p class="precio">$${precio} MXN</p>`;
    }

    const promo = producto.promocion;
    const etiqueta = promo.tipo_descuento === 'porcentaje'
        ? `${Number(promo.valor)}% OFF`
        : `$${Number(promo.valor).toFixed(2)} OFF`;

    return `
        <p class="precio">
            <span class="precio-tachado">$${precio}</span>
            <span class="precio-promo">$${Number(promo.precio_con_descuento).toFixed(2)} MXN</span>
        </p>
        <span class="badge-descuento-tienda">${etiqueta} con el código ${escaparHtmlSCM(promo.codigo)}</span>`;
}

function crearTarjetaCatalogo(producto) {

    const tarjeta =
        document.createElement('div');

    tarjeta.className =
        'tarjeta-producto';

    const grupos =
        Array.isArray(producto.grupos)
            ? producto.grupos
            : [];

    const nombresOpciones =
        grupos
            .flatMap(grupo =>
                (grupo.opciones || [])
                    .map(opcion =>
                        opcion.nombre
                    )
            )
            .join(' ');

    tarjeta.dataset.nombre =
        normalizarTextoCatalogo(
            `
            ${producto.nombre}
            ${producto.descripcion || ''}
            ${producto.categoria || ''}
            ${nombresOpciones}
            `
        );

    const posicion =
        ['top', 'center', 'bottom']
            .includes(
                producto.imagen_posicion
            )
            ? producto.imagen_posicion
            : 'center';

    let etiquetaHtml =
        '';

    if (
        producto.etiqueta &&
        producto.etiqueta_tipo
    ) {

        const clase =
            obtenerClaseEtiquetaCatalogo(
                producto.etiqueta_tipo
            );

        if (clase) {

            etiquetaHtml = `
                <div
                    class="
                        badge-etiqueta
                        ${clase}
                    "
                >
                    ${
                        escaparHtmlSCM(
                            producto.etiqueta
                        )
                    }
                </div>
            `;
        }
    }

    const agotado =
    producto.estado === 'agotado' ||
    Number(producto.stock_actual || 0) <= 0;

const agotadoHtml =
    agotado
        ? `
            <div
                style="
                    position:absolute;
                    bottom:70px;
                    left:12px;
                    background:#555;
                    color:white;
                    padding:5px 10px;
                    border-radius:12px;
                    font-size:.8rem;
                    font-weight:bold;
                    z-index:2;
                "
            >
                Agotado
            </div>
          `
        : '';

    if (agotado) {
        tarjeta.style.opacity = '0.75';
    }

    tarjeta.innerHTML = `

        ${agotadoHtml}
        ${etiquetaHtml}
        <img
            src="${
                escaparHtmlSCM(
                    producto.imagen
                )
            }"

            alt="${
                escaparHtmlSCM(
                    producto.nombre
                )
            }"

            style="
                object-position:
                ${posicion};
            "
        >

        <div class="info-producto">

            <h3>
                ${
                    escaparHtmlSCM(
                        producto.nombre
                    )
                }
            </h3>

            ${htmlPrecioTienda(producto)}

        </div>
    `;

    tarjeta.addEventListener(
        'click',
        () =>
            abrirDetalleProductoBD(
                producto.id
            )
    );

    return tarjeta;
}

function filtrarCatalogoBD() {

    const buscador =
        document.getElementById(
            'buscador-productos'
        );

    const filtroCategoria =
        document.getElementById(
            'filtro-categoria'
        );

    if (
        !buscador ||
        !filtroCategoria
    ) {
        return;
    }

    const texto =
        normalizarTextoCatalogo(
            buscador.value.trim()
        );

    const categoria =
        filtroCategoria.value;

    document
        .querySelectorAll(
            '.seccion-categoria'
        )
        .forEach(seccion => {

            const categoriaSeccion =
                seccion.dataset.categoria;

            const mostrarCategoria =
                categoria === 'todos' ||
                categoria ===
                    categoriaSeccion;

            let visibles =
                0;

            seccion
                .querySelectorAll(
                    '.tarjeta-producto'
                )
                .forEach(tarjeta => {

                    const coincideTexto =
                        (
                            tarjeta.dataset.nombre ||
                            ''
                        ).includes(texto);

                    const mostrar =
                        mostrarCategoria &&
                        coincideTexto;

                    tarjeta.style.display =
                        mostrar
                            ? ''
                            : 'none';

                    if (mostrar) {
                        visibles++;
                    }
                });

            seccion.style.display =
                visibles > 0
                    ? ''
                    : 'none';
        });
}

function construirUrlCatalogoTienda() {
    const parametros = new URLSearchParams();
    const buscador = document.getElementById('buscador-productos');
    const categoria = document.getElementById('filtro-categoria');

    if (buscador && buscador.value.trim()) parametros.set('buscar', buscador.value.trim());
    if (categoria && categoria.value && categoria.value !== 'todos') parametros.set('categoria', categoria.value);

    const consulta = parametros.toString();
    return `${API_TIENDA_BASE}/catalogo${consulta ? '?' + consulta : ''}`;
}

let temporizadorCatalogoTienda = null;

function recargarCatalogoTienda() {
    return cargarProductosBD();
}

function recargarCatalogoConRetrasoTienda() {
    clearTimeout(temporizadorCatalogoTienda);
    temporizadorCatalogoTienda = setTimeout(recargarCatalogoTienda, 300);
}

function actualizarAvisoSinResultadosTienda() {
    let aviso = document.getElementById('catalogo-sin-resultados');

    if (!aviso) {
        aviso = document.createElement('p');
        aviso.id = 'catalogo-sin-resultados';
        aviso.style.cssText = 'text-align:center; color:#777; padding:30px 10px; font-size:1.05rem;';
        const filtros = document.querySelector('.filtros-container');
        if (filtros) filtros.insertAdjacentElement('afterend', aviso);
    }

    aviso.textContent = catalogoProductosCache.length
        ? ''
        : 'No encontramos productos con esos filtros. Prueba con otra búsqueda o categoría.';

    // Destacados y novedades solo se muestran cuando no hay búsqueda ni filtro activo
    const zonaComercial = document.getElementById('zona-comercial');
    const buscador = document.getElementById('buscador-productos');
    const categoria = document.getElementById('filtro-categoria');
    if (zonaComercial) {
        const filtrando = (buscador && buscador.value.trim()) || (categoria && categoria.value !== 'todos');
        zonaComercial.style.display = filtrando ? 'none' : '';
    }
}

async function cargarProductosBD() {

    const contenedores = {

        alimentos:
            document.getElementById(
                'catalogo-alimentos'
            ),

        calientes:
            document.getElementById(
                'catalogo-calientes'
            ),

        frias:
            document.getElementById(
                'catalogo-frias'
            ),

        postres:
            document.getElementById(
                'catalogo-postres'
            )
    };

    if (
        !Object.values(contenedores)
            .some(Boolean)
    ) {
        return;
    }

    try {

        const respuesta =
            await fetch(
                construirUrlCatalogoTienda(),
                { cache: 'no-store' }
            );

        const resultado =
            await respuesta.json();

        if (!respuesta.ok) {

            throw new Error(
                resultado.error ||
                'No se pudo cargar el catálogo.'
            );
        }

        catalogoProductosCache =
            resultado.data || [];

        Object.values(
            contenedores
        ).forEach(contenedor => {

            if (contenedor) {
                contenedor.innerHTML =
                    '';
            }
        });

        catalogoProductosCache
            .forEach(producto => {

                const categoria =
                    normalizarCategoriaMenu(
                        producto.categoria
                    );

                const contenedor =
                    contenedores[
                        categoria
                    ];

                if (!contenedor) {

                    console.warn(
                        `Categoría no reconocida: ${producto.categoria}`
                    );

                    return;
                }

                contenedor.appendChild(
                    crearTarjetaCatalogo(
                        producto
                    )
                );
            });

        /*
        Ocultar categorías que no tengan
        productos publicados.
        */

        document
            .querySelectorAll(
                '.seccion-categoria'
            )
            .forEach(seccion => {

                const tarjetas =
                    seccion.querySelectorAll(
                        '.tarjeta-producto'
                    );

                seccion.style.display =
                    tarjetas.length > 0
                        ? ''
                        : 'none';
            });

        // FILTROS

        const buscador =
            document.getElementById(
                'buscador-productos'
            );

        const filtroCategoria =
            document.getElementById(
                'filtro-categoria'
            );

        if (
            buscador &&
            buscador.dataset.catalogoEventos !==
                '1'
        ) {

            buscador.addEventListener(
                'input',
                recargarCatalogoConRetrasoTienda
            );

            buscador.dataset.catalogoEventos =
                '1';
        }

        if (
            filtroCategoria &&
            filtroCategoria.dataset.catalogoEventos !==
                '1'
        ) {

            filtroCategoria.addEventListener(
                'change',
                recargarCatalogoTienda
            );

            filtroCategoria.dataset.catalogoEventos =
                '1';
        }
        actualizarAvisoSinResultadosTienda();

    } catch (error) {

        console.error(
            'Error cargando catálogo:',
            error
        );

        Swal.fire({

            icon:
                'error',

            title:
                'No se pudo cargar el menú',

            text:
                'Intenta nuevamente en unos momentos.',

            confirmButtonColor:
                '#3c4a45'
        });
    }
}

window.cargarProductosBD =
    cargarProductosBD;

window.abrirDetalleProductoBD =
    abrirDetalleProductoBD;

function activarAlertas() {
    const btnLogin = document.getElementById('btn-login');
    if(btnLogin) btnLogin.addEventListener('click', () => window.location.href = 'login.html');

    const formRegistro = document.getElementById('form-registro');
    if(formRegistro) formRegistro.addEventListener('submit', window.registrarUsuario);

    const formLogin = document.getElementById('form-login');
    if(formLogin) formLogin.addEventListener('submit', window.iniciarSesion);

    const btnRecuperar = document.getElementById('btn-recuperar');
    if(btnRecuperar) btnRecuperar.addEventListener('click', window.abrirRecuperacionPassword);

    iniciarCaptchasFormulariosTienda();
    iniciarRestablecerPasswordTienda();

    const btnCerrarSesion = document.getElementById('btn-cerrar-sesion');
    if(btnCerrarSesion) btnCerrarSesion.addEventListener('click', () => {
        Swal.fire({
            title: '¿Quieres cerrar sesión?', text: 'Tendrás que volver a ingresar tus datos la próxima vez.', icon: 'warning',
            showCancelButton: true, confirmButtonColor: '#557268', cancelButtonColor: '#8a8a8a', confirmButtonText: 'Sí, salir', cancelButtonText: 'Cancelar'
        }).then((result) => {
            if (result.isConfirmed) {
                fetch(`${API_TIENDA_BASE}/auth/logout`, { method: 'POST' }).catch(() => {}).finally(() => {
                    limpiarSesionLocalTienda();
                    Swal.fire({ title: 'Sesión cerrada', text: '¡Esperamos verte pronto en Casa Barro!', icon: 'success', timer: 1500, showConfirmButton: false }).then(() => window.location.href = 'index.html');
                });
            }
        });
    });

    const btnHistoria = document.getElementById('btn-historia');
    if(btnHistoria) btnHistoria.addEventListener('click', () => {
        Swal.fire({ title: 'Nuestra Historia ⋆☕︎⋆', html: `<div style="text-align: justify; line-height: 1.6; font-size: 1.05rem;"><p><strong>Casa Barro</strong> nació del amor por el buen café, la panadería artesanal y los momentos compartidos...</p></div>`, confirmButtonText: '¡Me encanta!', confirmButtonColor: '#3c4a45' });
    });

    const btnContacto = document.getElementById('btn-contacto');
    if(btnContacto) btnContacto.addEventListener('click', () => {
        abrirFormularioTicketTienda();
    });
}

// ============================================================
// MÓDULO SCM - PRODUCTOS Y PROVEEDORES
// ============================================================

let productosAdminCache = [];
let proveedoresSCMCache = [];

// Categorías existentes en el menú público de Casa Barro.
const CATEGORIAS_MENU = [
    { valor: 'alimentos', nombre: 'Alimentos' },
    { valor: 'calientes', nombre: 'Bebidas Calientes' },
    { valor: 'frias', nombre: 'Bebidas Frías' },
    { valor: 'postres', nombre: 'Postres' }
];

function normalizarCategoriaMenu(valor) {
    const categoria = String(valor ?? '').trim().toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (['bebidas calientes', 'bebida caliente', 'b. calientes'].includes(categoria)) return 'calientes';
    if (['bebidas frias', 'bebida fria', 'b. frias'].includes(categoria)) return 'frias';
    return categoria;
}

function opcionesCategoriaProducto(valorActual = '') {
    const actual = normalizarCategoriaMenu(valorActual);
    let opciones = '<option value="">Selecciona una categoría</option>';
    opciones += CATEGORIAS_MENU.map(({ valor, nombre }) =>
        `<option value="${valor}" ${actual === valor ? 'selected' : ''}>${nombre}</option>`
    ).join('');

    // No perder la categoría de un producto guardado anteriormente con texto libre.
    if (valorActual && !CATEGORIAS_MENU.some(item => item.valor === actual)) {
        opciones += `<option value="${escaparHtmlSCM(valorActual)}" selected>${escaparHtmlSCM(valorActual)} (categoría anterior)</option>`;
    }
    return opciones;
}

function escaparHtmlSCM(valor) {
    return String(valor ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// ============================================================
// PRODUCTOS
// ============================================================

// ============================================================
// IMAGEN DE PRODUCTO
// ============================================================

window.previsualizarImagenProducto = function(input) {

    const preview =
        document.getElementById(
            'producto-imagen-preview'
        );

    const vacio =
        document.getElementById(
            'producto-preview-vacio'
        );

    if (!preview || !vacio) {
        return;
    }

    const archivo =
        input.files?.[0];

    if (!archivo) {

        preview.style.display = 'none';
        preview.removeAttribute('src');

        vacio.style.display = 'flex';

        return;
    }

    const tiposPermitidos = [
        'image/jpeg',
        'image/png',
        'image/webp'
    ];

    if (!tiposPermitidos.includes(archivo.type)) {

        input.value = '';

        return Swal.fire({
            icon: 'warning',
            title: 'Imagen no válida',
            text: 'Selecciona una imagen JPG, PNG o WEBP.',
            confirmButtonColor: '#3c4a45'
        });
    }

    const maximo =
        5 * 1024 * 1024;

    if (archivo.size > maximo) {

        input.value = '';

        return Swal.fire({
            icon: 'warning',
            title: 'Imagen demasiado grande',
            text: 'La imagen debe pesar como máximo 5 MB.',
            confirmButtonColor: '#3c4a45'
        });
    }

    const urlTemporal =
        URL.createObjectURL(archivo);

    preview.onload = function() {
        URL.revokeObjectURL(
            urlTemporal
        );
    };

    preview.src =
        urlTemporal;

    preview.style.display =
        'block';

    vacio.style.display =
        'none';

    actualizarPosicionPreviewProducto();
};

window.actualizarPosicionPreviewProducto = function() {

    const preview =
        document.getElementById(
            'producto-imagen-preview'
        );

    const select =
        document.getElementById(
            'producto-imagen-posicion'
        );

    if (!preview || !select) {
        return;
    }

    const posiciones = [
        'top',
        'center',
        'bottom'
    ];

    preview.style.objectPosition =
        posiciones.includes(select.value)
            ? select.value
            : 'center';
};

async function subirImagenProductoAdmin(
    productoId,
    archivo,
    usuarioId
) {

    if (!archivo) {
        return null;
    }

    const formulario =
        new FormData();

    formulario.append(
        'imagen',
        archivo
    );

    if (usuarioId) {

        formulario.append(
            'usuario_id',
            usuarioId
        );
    }

    const respuesta =
        await fetch(
            `http://localhost:3000/api/productos/${productoId}/imagen`,
            {
                method: 'POST',
                body: formulario
            }
        );

    const resultado =
        await respuesta.json();

    if (!respuesta.ok) {

        throw new Error(
            resultado.error ||
            'No se pudo subir la imagen.'
        );
    }

    return resultado.imagen;
}

window.cargarProductosAdmin = async function() {

    const tabla =
        document.getElementById(
            'tabla-productos-admin'
        );

    if (!tabla) return;

    try {

        const respuesta =
            await fetch(
                'http://localhost:3000/api/productos?todos=1',
                {
                    cache: 'no-store'
                }
            );

        const resultado =
            await respuesta.json();

        if (!respuesta.ok) {

            throw new Error(
                resultado.error ||
                'No se pudieron cargar los productos'
            );
        }

        productosAdminCache =
            resultado.data || [];

        if (
            productosAdminCache.length === 0
        ) {

            tabla.innerHTML = `
                <tr>
                    <td
                        colspan="9"
                        style="
                            text-align:center;
                            padding:30px;
                            color:#777;
                        "
                    >
                        No hay productos registrados.
                    </td>
                </tr>
            `;

            actualizarFiltroCategoriasProductos();

            return;
        }

        tabla.innerHTML =
            productosAdminCache
                .map(producto => {

                    let colorEstado =
                        '#557268';

                    if (
                        producto.estado ===
                        'agotado'
                    ) {
                        colorEstado =
                            '#d9822b';
                    }

                    if (
                        producto.estado ===
                        'inactivo'
                    ) {
                        colorEstado =
                            '#777';
                    }

                    const posiciones = [
                        'top',
                        'center',
                        'bottom'
                    ];

                    const posicionImagen =
                        posiciones.includes(
                            producto.imagen_posicion
                        )
                            ? producto.imagen_posicion
                            : 'center';

                    const imagen =
                        producto.imagen
                            ? escaparHtmlSCM(
                                producto.imagen
                              )
                            : '';

                    const publicado =
                        Number(
                            producto.publicado
                        ) === 1;

                    const etiqueta =
                        producto.etiqueta
                            ? escaparHtmlSCM(
                                producto.etiqueta
                              )
                            : '';

                    return `

                        <tr
                            class="
                                admin-row
                                producto-admin-row
                            "

                            data-nombre="${
                                escaparHtmlSCM(
                                    producto.nombre
                                ).toLowerCase()
                            }"

                            data-categoria="${
                                escaparHtmlSCM(
                                    producto.categoria ||
                                    ''
                                )
                            }"

                            data-estado="${
                                escaparHtmlSCM(
                                    producto.estado ||
                                    ''
                                )
                            }"

                            style="
                                border-bottom:
                                1px solid #eae5db;
                            "
                        >

                            <!-- ID -->

                            <td style="padding:10px;">

                                ${producto.id}

                            </td>

                            <!-- IMAGEN -->

                            <td
                                style="
                                    padding:8px;
                                    text-align:center;
                                "
                            >

                                ${
                                    imagen
                                        ? `
                                            <img
                                                src="${imagen}"

                                                alt="${
                                                    escaparHtmlSCM(
                                                        producto.nombre
                                                    )
                                                }"

                                                class="
                                                    admin-producto-miniatura
                                                "

                                                style="
                                                    object-position:
                                                    ${posicionImagen};
                                                "
                                            >
                                          `
                                        : `
                                            <span
                                                class="
                                                    producto-sin-imagen
                                                "
                                            >
                                                Sin
                                                imagen
                                            </span>
                                          `
                                }

                            </td>

                            <!-- PRODUCTO -->

                            <td style="padding:10px;">

                                <strong>
                                    ${
                                        escaparHtmlSCM(
                                            producto.nombre
                                        )
                                    }
                                </strong>

                                <br>

                                <small
                                    style="
                                        color:#777;
                                    "
                                >
                                    ${
                                        escaparHtmlSCM(
                                            producto.descripcion ||
                                            'Sin descripción'
                                        )
                                    }
                                </small>

                            </td>

                            <!-- CATEGORÍA -->

                            <td style="padding:10px;">

                                ${
                                    escaparHtmlSCM(
                                        producto.categoria ||
                                        'Sin categoría'
                                    )
                                }

                            </td>

                            <!-- PRECIO -->

                            <td style="padding:10px;">

                                $${Number(
                                    producto.precio || 0
                                ).toFixed(2)}

                            </td>

                            <!-- DISPONIBILIDAD -->

                            <td
                                style="
                                    padding:10px;
                                    text-align:center;
                                "
                            >

                                <strong>

                                    ${Number(
                                        producto.stock_actual ||
                                        0
                                    )}

                                </strong>

                            </td>

                            <!-- ESTADO -->

                            <td style="padding:10px;">

                                <span
                                    style="
                                        background:
                                        ${colorEstado};

                                        color:white;

                                        padding:
                                        3px 8px;

                                        border-radius:
                                        12px;

                                        font-size:
                                        .8rem;
                                    "
                                >

                                    ${
                                        escaparHtmlSCM(
                                            producto.estado ||
                                            'disponible'
                                        )
                                    }

                                </span>

                            </td>

                            <!-- CATÁLOGO -->

                            <td
                                style="
                                    padding:10px;
                                    text-align:center;
                                "
                            >

                                <span
                                    class="${
                                        publicado
                                            ? 'badge-publicado'
                                            : 'badge-no-publicado'
                                    }"
                                >

                                    ${
                                        publicado
                                            ? 'Publicado'
                                            : 'No publicado'
                                    }

                                </span>

                                ${
                                    etiqueta
                                        ? `
                                            <br>

                                            <small
                                                style="
                                                    display:inline-block;
                                                    margin-top:5px;
                                                    color:#777;
                                                "
                                            >
                                                ${etiqueta}
                                            </small>
                                          `
                                        : ''
                                }

                            </td>

                            <!-- ACCIONES -->

                            <td
                                class="admin-actions"

                                style="
                                    padding:10px;
                                    display:flex;
                                    gap:5px;
                                    align-items:center;
                                    flex-wrap:wrap;
                                "
                            >

                                <button
                                    onclick="
                                        gestionarReceta(
                                            ${producto.id}
                                        )
                                    "
                                    style="
                                        background:#557268;
                                        color:white;
                                    "
                                >
                                    Receta
                                </button>

                                <button
                                    onclick="
                                        editarProductoAdmin(
                                            ${producto.id}
                                        )
                                    "
                                >
                                    Editar
                                </button>

                                <button
                                    onclick="
                                        eliminarProductoAdmin(
                                            ${producto.id}
                                        )
                                    "

                                    style="
                                        background:#b7410e;
                                        color:white;
                                        border:none;
                                        padding:5px 10px;
                                        border-radius:5px;
                                        cursor:pointer;
                                    "
                                >
                                    Eliminar
                                </button>

                            </td>

                        </tr>
                    `;

                })
                .join('');

        actualizarFiltroCategoriasProductos();

        filtrarProductosAdmin();

    } catch (error) {

        console.error(
            'Error cargando productos:',
            error
        );

        tabla.innerHTML = `
            <tr>

                <td
                    colspan="9"

                    style="
                        text-align:center;
                        padding:30px;
                        color:#b7410e;
                    "
                >
                    No se pudieron cargar los productos.
                </td>

            </tr>
        `;
    }
}

window.actualizarFiltroCategoriasProductos = function() {
    const select = document.getElementById('admin-filter-cat');
    if (!select) return;

    const anterior = select.value;
    select.innerHTML = '<option value="todos">Todas las categorías</option>' +
        CATEGORIAS_MENU.map(item => `<option value="${item.valor}">${item.nombre}</option>`).join('');

    // Conserva las categorías antiguas que se hayan escrito libremente.
    const extras = [...new Set(productosAdminCache.map(p => String(p.categoria || '').trim()).filter(Boolean))]
        .filter(c => !CATEGORIAS_MENU.some(item => item.valor === normalizarCategoriaMenu(c)))
        .sort((a, b) => a.localeCompare(b, 'es'));
    extras.forEach(c => {
        select.innerHTML += `<option value="${escaparHtmlSCM(c)}">${escaparHtmlSCM(c)}</option>`;
    });
    if ([...select.options].some(op => op.value === anterior)) select.value = anterior;
}

window.filtrarProductosAdmin = function() {
    const inputBusqueda = document.getElementById('admin-search');
    const selectCategoria = document.getElementById('admin-filter-cat');
    const selectEstado = document.getElementById('admin-filter-status');

    if (!inputBusqueda || !selectCategoria || !selectEstado) return;

    const texto = inputBusqueda.value.toLowerCase().trim();
    const categoria = selectCategoria.value;
    const estado = selectEstado.value;

    document.querySelectorAll('.producto-admin-row').forEach(fila => {
        const nombre = fila.dataset.nombre || '';
        const categoriaFila = fila.dataset.categoria || '';
        const estadoFila = fila.dataset.estado || '';

        const coincideTexto = nombre.includes(texto);
        const coincideCategoria = categoria === 'todos' || normalizarCategoriaMenu(categoriaFila) === normalizarCategoriaMenu(categoria);
        const coincideEstado = estado === 'todos' || estadoFila === estado;

        fila.style.display = coincideTexto && coincideCategoria && coincideEstado
            ? ''
            : 'none';
    });
}

window.guardarProducto = async function(event) {

    event.preventDefault();

    const usuarioActual =
        JSON.parse(
            localStorage.getItem(
                'casaBarro_usuario'
            )
        );

    const inputImagen =
        document.getElementById(
            'producto-imagen'
        );

    const archivoImagen =
        inputImagen?.files?.[0] ||
        null;

    const publicado =
        Number(
            document.getElementById(
                'producto-publicado'
            ).value
        );

    /*
    Si el administrador quiere publicarlo
    inmediatamente, debe existir una imagen.
    */

    if (
        publicado === 1 &&
        !archivoImagen
    ) {

        return Swal.fire({
            icon: 'warning',

            title:
                'Falta la imagen',

            text:
                'Para publicar un producto nuevo en el catálogo debes seleccionar una imagen.',

            confirmButtonColor:
                '#3c4a45'
        });
    }

    const data = {

        nombre:
            document.getElementById(
                'producto-nombre'
            ).value.trim(),

        descripcion:
            document.getElementById(
                'producto-descripcion'
            ).value.trim(),

        categoria:
            document.getElementById(
                'producto-categoria'
            ).value.trim(),

        precio:
            Number(
                document.getElementById(
                    'producto-precio'
                ).value
            ),

        stock_actual: 0,

        stock_minimo: 0,

        proveedor_id: null,

        costo_unitario:
            Number(
                document.getElementById(
                    'producto-costo'
                ).value || 0
            ),

        estrategia_logistica:
            'PULL',

        estado:
            document.getElementById(
                'producto-estado'
            ).value,

        // DATOS DEL CATÁLOGO

        publicado:
            publicado,

        imagen_posicion:
            document.getElementById(
                'producto-imagen-posicion'
            ).value,

        etiqueta:
            document.getElementById(
                'producto-etiqueta'
            ).value.trim(),

        etiqueta_tipo:
            document.getElementById(
                'producto-etiqueta-tipo'
            ).value,

        orden_catalogo:
            999,

        usuario_id:
            usuarioActual
                ? usuarioActual.id
                : null
    };

    try {

        /*
        PRIMERO:
        crear el producto para obtener su ID.
        */

        const respuesta =
            await fetch(
                'http://localhost:3000/api/productos',
                {
                    method: 'POST',

                    headers: {
                        'Content-Type':
                            'application/json'
                    },

                    body:
                        JSON.stringify(
                            data
                        )
                }
            );

        const resultado =
            await respuesta.json();

        if (!respuesta.ok) {

            return Swal.fire({
                icon: 'error',

                title:
                    resultado.error ||
                    'No se pudo registrar',

                confirmButtonColor:
                    '#3c4a45'
            });
        }

        /*
        SEGUNDO:
        si seleccionó imagen,
        subirla al producto recién creado.
        */

        let errorImagen =
            null;

        if (archivoImagen) {

            try {

                await subirImagenProductoAdmin(
                    resultado.id,
                    archivoImagen,
                    usuarioActual
                        ? usuarioActual.id
                        : null
                );

            } catch (error) {

                errorImagen =
                    error.message;
            }
        }

        /*
        Si el producto se creó pero falló
        únicamente la fotografía, no decimos
        que todo el registro falló.
        */

        if (errorImagen) {

            await Swal.fire({

                icon: 'warning',

                title:
                    'Producto creado',

                text:
                    `El producto se registró, pero la imagen no pudo guardarse: ${errorImagen}`,

                confirmButtonColor:
                    '#3c4a45'
            });

        } else {

            Swal.fire({

                toast: true,

                position:
                    'top-end',

                icon:
                    'success',

                title:
                    'Producto registrado',

                showConfirmButton:
                    false,

                timer:
                    2000
            });
        }

        // LIMPIAR FORMULARIO

        document.getElementById(
            'form-alta-producto'
        ).reset();

        document.getElementById(
            'producto-precio'
        ).value = 0;

        document.getElementById(
            'producto-costo'
        ).value = 0;

        document.getElementById(
            'producto-estado'
        ).value =
            'disponible';

        document.getElementById(
            'producto-publicado'
        ).value =
            '0';

        document.getElementById(
            'producto-imagen-posicion'
        ).value =
            'center';

        document.getElementById(
            'producto-etiqueta-tipo'
        ).value =
            '';

        // LIMPIAR PREVIEW

        const preview =
            document.getElementById(
                'producto-imagen-preview'
            );

        const vacio =
            document.getElementById(
                'producto-preview-vacio'
            );

        if (preview) {

            preview.style.display =
                'none';

            preview.removeAttribute(
                'src'
            );

            preview.style.objectPosition =
                'center';
        }

        if (vacio) {

            vacio.style.display =
                'flex';
        }

        // RECARGAR TABLA

        await cargarProductosAdmin();

    } catch (error) {

        console.error(
            'Error registrando producto:',
            error
        );

        Swal.fire({

            icon:
                'error',

            title:
                'Error de conexión',

            text:
                error.message,

            confirmButtonColor:
                '#3c4a45'
        });
    }
}

window.editarProductoAdmin = async function(id) {

    const producto = productosAdminCache.find(
        item => Number(item.id) === Number(id)
    );

    if (!producto) {
        return;
    }

    // ============================================================
    // DATOS ACTUALES DEL PRODUCTO
    // ============================================================

    const imagenActual =
        producto.imagen
            ? escaparHtmlSCM(producto.imagen)
            : '';

    const posicionActual =
        ['top', 'center', 'bottom'].includes(
            producto.imagen_posicion
        )
            ? producto.imagen_posicion
            : 'center';

    const publicadoActual =
        Number(producto.publicado) === 1;

    const etiquetaActual =
        escaparHtmlSCM(
            producto.etiqueta || ''
        );

    const tipoEtiquetaActual =
        producto.etiqueta_tipo || '';

    // ============================================================
    // MODAL DE EDICIÓN
    // ============================================================

    const result = await Swal.fire({

        title: 'Editar Producto',

        width: '700px',

        html: `

            <div
                style="
                    display:flex;
                    flex-direction:column;
                    gap:12px;
                    text-align:left;
                "
            >

                <!-- ==========================================
                     IMAGEN
                =========================================== -->

                <label style="font-weight:bold;">
                    Imagen del producto:
                </label>

                <div
                    style="
                        display:flex;
                        gap:16px;
                        align-items:center;
                        flex-wrap:wrap;
                    "
                >

                    <div
                        style="
                            width:180px;
                            height:125px;
                            border-radius:12px;
                            overflow:hidden;
                            background:#eee;
                            display:flex;
                            align-items:center;
                            justify-content:center;
                            flex-shrink:0;
                        "
                    >

                        ${
                            imagenActual
                                ? `
                                    <img
                                        id="edit-producto-preview"
                                        src="${imagenActual}"
                                        alt="${escaparHtmlSCM(producto.nombre)}"

                                        style="
                                            width:100%;
                                            height:100%;
                                            object-fit:cover;
                                            object-position:${posicionActual};
                                        "
                                    >
                                `
                                : `
                                    <span
                                        id="edit-producto-sin-imagen"

                                        style="
                                            color:#888;
                                            font-size:.8rem;
                                        "
                                    >
                                        Sin imagen
                                    </span>

                                    <img
                                        id="edit-producto-preview"

                                        style="
                                            display:none;
                                            width:100%;
                                            height:100%;
                                            object-fit:cover;
                                            object-position:${posicionActual};
                                        "
                                    >
                                `
                        }

                    </div>

                    <div style="flex:1; min-width:220px;">

                        <input
                            type="file"

                            id="edit-producto-imagen"

                            accept="
                                image/jpeg,
                                image/png,
                                image/webp
                            "

                            style="
                                width:100%;
                            "
                        >

                        <small
                            style="
                                display:block;
                                color:#777;
                                margin-top:6px;
                            "
                        >
                            Déjalo vacío para conservar la imagen actual.
                            JPG, PNG o WEBP. Máximo 5 MB.
                        </small>

                    </div>

                </div>

                <!-- ==========================================
                     ENCUADRE
                =========================================== -->

                <label style="font-weight:bold;">
                    Encuadre de la imagen:
                </label>

                <select
                    id="edit-producto-imagen-posicion"
                    class="swal2-select"

                    style="
                        margin:0;
                        width:100%;
                    "
                >

                    <option
                        value="center"
                        ${posicionActual === 'center' ? 'selected' : ''}
                    >
                        Centrado
                    </option>

                    <option
                        value="top"
                        ${posicionActual === 'top' ? 'selected' : ''}
                    >
                        Parte superior
                    </option>

                    <option
                        value="bottom"
                        ${posicionActual === 'bottom' ? 'selected' : ''}
                    >
                        Parte inferior
                    </option>

                </select>

                <!-- ==========================================
                     NOMBRE
                =========================================== -->

                <label style="font-weight:bold;">
                    Nombre:
                </label>

                <input
                    type="text"

                    id="edit-producto-nombre"

                    class="swal2-input"

                    style="
                        margin:0;
                        width:100%;
                    "

                    value="${escaparHtmlSCM(producto.nombre)}"
                >

                <!-- ==========================================
                     DESCRIPCIÓN
                =========================================== -->

                <label style="font-weight:bold;">
                    Descripción:
                </label>

                <textarea
                    id="edit-producto-descripcion"

                    class="swal2-textarea"

                    style="
                        margin:0;
                        width:100%;
                        min-height:120px;
                    "
                >${escaparHtmlSCM(producto.descripcion || '')}</textarea>

                <!-- ==========================================
                     CATEGORÍA
                =========================================== -->

                <label style="font-weight:bold;">
                    Categoría:
                </label>

                <select
                    id="edit-producto-categoria"

                    class="swal2-select"

                    style="
                        margin:0;
                        width:100%;
                    "
                >
                    ${
                        opcionesCategoriaProducto(
                            producto.categoria || ''
                        )
                    }
                </select>

                <!-- ==========================================
                     PRECIO / COSTO
                =========================================== -->

                <div
                    style="
                        display:flex;
                        gap:12px;
                        flex-wrap:wrap;
                    "
                >

                    <div
                        style="
                            flex:1;
                            min-width:200px;
                        "
                    >

                        <label
                            style="
                                display:block;
                                margin-bottom:6px;
                                font-weight:bold;
                            "
                        >
                            Precio:
                        </label>

                        <input
                            type="number"

                            id="edit-producto-precio"

                            class="swal2-input"

                            min="0"
                            step="0.01"

                            style="
                                margin:0;
                                width:100%;
                            "

                            value="${Number(producto.precio || 0)}"
                        >

                    </div>

                    <div
                        style="
                            flex:1;
                            min-width:200px;
                        "
                    >

                        <label
                            style="
                                display:block;
                                margin-bottom:6px;
                                font-weight:bold;
                            "
                        >
                            Costo unitario:
                        </label>

                        <input
                            type="number"

                            id="edit-producto-costo"

                            class="swal2-input"

                            min="0"
                            step="0.01"

                            style="
                                margin:0;
                                width:100%;
                            "

                            value="${Number(producto.costo_unitario || 0)}"
                        >

                    </div>

                </div>

                <!-- ==========================================
                     ETIQUETA
                =========================================== -->

                <label style="font-weight:bold;">
                    Texto de etiqueta:
                </label>

                <input
                    type="text"

                    id="edit-producto-etiqueta"

                    class="swal2-input"

                    maxlength="30"

                    placeholder="Ej. Nuevo, Favorito, Más Vendido..."

                    style="
                        margin:0;
                        width:100%;
                    "

                    value="${etiquetaActual}"
                >

                <!-- ==========================================
                     TIPO DE ETIQUETA
                =========================================== -->

                <label style="font-weight:bold;">
                    Estilo de etiqueta:
                </label>

                <select
                    id="edit-producto-etiqueta-tipo"

                    class="swal2-select"

                    style="
                        margin:0;
                        width:100%;
                    "
                >

                    <option
                        value=""
                        ${tipoEtiquetaActual === '' ? 'selected' : ''}
                    >
                        Sin etiqueta
                    </option>

                    <option
                        value="nuevo"
                        ${tipoEtiquetaActual === 'nuevo' ? 'selected' : ''}
                    >
                        Nuevo
                    </option>

                    <option
                        value="vendido"
                        ${tipoEtiquetaActual === 'vendido' ? 'selected' : ''}
                    >
                        Destacado / Más vendido
                    </option>

                    <option
                        value="oferta"
                        ${tipoEtiquetaActual === 'oferta' ? 'selected' : ''}
                    >
                        Oferta
                    </option>

                </select>

                <!-- ==========================================
                     DISPONIBILIDAD
                =========================================== -->

                <label style="font-weight:bold;">
                    Disponibilidad calculada por receta:
                </label>

                <input
                    type="number"

                    readonly

                    class="swal2-input"

                    style="
                        margin:0;
                        width:100%;
                        background:#f3f3f3;
                    "

                    value="${Number(producto.stock_actual || 0)}"
                >

                <small
                    style="
                        color:#777;
                    "
                >
                    La disponibilidad se calcula automáticamente
                    utilizando los insumos de la receta.
                </small>

                <!-- ==========================================
                     PUBLICACIÓN
                =========================================== -->

                <div
                    style="
                        margin-top:8px;
                        padding:14px;
                        border:1px solid #d9d4ca;
                        border-radius:10px;
                        background:#faf9f6;
                    "
                >

                    <label
                        for="edit-producto-publicado"

                        style="
                            display:block;
                            font-weight:bold;
                            color:#3c4a45;
                            margin-bottom:7px;
                        "
                    >
                        Publicación en catálogo:
                    </label>

                    <select
                        id="edit-producto-publicado"

                        class="swal2-select"

                        style="
                            margin:0;
                            width:100%;
                            background:white;
                        "
                    >

                        <option
                            value="1"
                            ${publicadoActual ? 'selected' : ''}
                        >
                            Publicado en catálogo
                        </option>

                        <option
                            value="0"
                            ${!publicadoActual ? 'selected' : ''}
                        >
                            No publicado
                        </option>

                    </select>

                    <small
                        style="
                            display:block;
                            color:#777;
                            margin-top:7px;
                        "
                    >
                        Define si este producto aparece en
                        el menú público de Casa Barro.
                    </small>

                </div>

                <!-- ==========================================
                     ESTADO
                =========================================== -->

                <label
                    style="
                        font-weight:bold;
                        margin-top:5px;
                    "
                >
                    Estado:
                </label>

                <select
                    id="edit-producto-estado"

                    class="swal2-select"

                    style="
                        margin:0;
                        width:100%;
                    "
                >

                    <option
                        value="disponible"
                        ${
                            producto.estado === 'disponible'
                                ? 'selected'
                                : ''
                        }
                    >
                        Disponible
                    </option>

                    <option
                        value="agotado"
                        ${
                            producto.estado === 'agotado'
                                ? 'selected'
                                : ''
                        }
                    >
                        Agotado
                    </option>

                    <option
                        value="inactivo"
                        ${
                            producto.estado === 'inactivo'
                                ? 'selected'
                                : ''
                        }
                    >
                        Inactivo
                    </option>

                </select>

            </div>
        `,

        showCancelButton: true,

        confirmButtonText: 'Actualizar',

        cancelButtonText: 'Cancelar',

        confirmButtonColor: '#3c4a45',

        cancelButtonColor: '#7b858e',

        // ========================================================
        // AL ABRIR EL MODAL
        // ========================================================

        didOpen: () => {

            const inputImagen =
                document.getElementById(
                    'edit-producto-imagen'
                );

            const selectPosicion =
                document.getElementById(
                    'edit-producto-imagen-posicion'
                );

            const preview =
                document.getElementById(
                    'edit-producto-preview'
                );

            const sinImagen =
                document.getElementById(
                    'edit-producto-sin-imagen'
                );

            // ------------------------------------------
            // ACTUALIZAR ENCUADRE EN TIEMPO REAL
            // ------------------------------------------

            const actualizarPreview = () => {

                if (
                    preview &&
                    selectPosicion
                ) {

                    preview.style.objectPosition =
                        selectPosicion.value;
                }
            };

            if (selectPosicion) {

                selectPosicion.addEventListener(
                    'change',
                    actualizarPreview
                );
            }

            // ------------------------------------------
            // CAMBIO DE IMAGEN
            // ------------------------------------------

            if (inputImagen) {

                inputImagen.addEventListener(
                    'change',
                    () => {

                        const archivo =
                            inputImagen.files?.[0];

                        if (!archivo) {
                            return;
                        }

                        const tiposPermitidos = [
                            'image/jpeg',
                            'image/png',
                            'image/webp'
                        ];

                        if (
                            !tiposPermitidos.includes(
                                archivo.type
                            )
                        ) {

                            inputImagen.value = '';

                            Swal.showValidationMessage(
                                'Selecciona una imagen JPG, PNG o WEBP.'
                            );

                            return;
                        }

                        const maximo =
                            5 * 1024 * 1024;

                        if (
                            archivo.size >
                            maximo
                        ) {

                            inputImagen.value = '';

                            Swal.showValidationMessage(
                                'La imagen debe pesar máximo 5 MB.'
                            );

                            return;
                        }

                        Swal.resetValidationMessage();

                        if (sinImagen) {

                            sinImagen.style.display =
                                'none';
                        }

                        const urlTemporal =
                            URL.createObjectURL(
                                archivo
                            );

                        if (preview) {

                            preview.onload =
                                function() {

                                    URL.revokeObjectURL(
                                        urlTemporal
                                    );
                                };

                            preview.src =
                                urlTemporal;

                            preview.style.display =
                                'block';

                            actualizarPreview();
                        }
                    }
                );
            }
        },

        // ========================================================
        // VALIDAR Y OBTENER DATOS
        // ========================================================

        preConfirm: () => {

            const nombre =
                document.getElementById(
                    'edit-producto-nombre'
                ).value.trim();

            const descripcion =
                document.getElementById(
                    'edit-producto-descripcion'
                ).value.trim();

            const categoria =
                document.getElementById(
                    'edit-producto-categoria'
                ).value.trim();

            const precio =
                Number(
                    document.getElementById(
                        'edit-producto-precio'
                    ).value
                );

            const costo =
                Number(
                    document.getElementById(
                        'edit-producto-costo'
                    ).value
                );

            const publicado =
                Number(
                    document.getElementById(
                        'edit-producto-publicado'
                    ).value
                );

            const imagenPosicion =
                document.getElementById(
                    'edit-producto-imagen-posicion'
                ).value;

            const etiqueta =
                document.getElementById(
                    'edit-producto-etiqueta'
                ).value.trim();

            const etiquetaTipo =
                document.getElementById(
                    'edit-producto-etiqueta-tipo'
                ).value;

            const estado =
                document.getElementById(
                    'edit-producto-estado'
                ).value;

            const inputImagen =
                document.getElementById(
                    'edit-producto-imagen'
                );

            const archivoImagen =
                inputImagen?.files?.[0] ||
                null;

            // ------------------------------------------
            // VALIDACIONES
            // ------------------------------------------

            if (!nombre) {

                Swal.showValidationMessage(
                    'El nombre del producto es obligatorio.'
                );

                return false;
            }

            if (!categoria) {

                Swal.showValidationMessage(
                    'Selecciona una categoría.'
                );

                return false;
            }

            if (
                !Number.isFinite(precio) ||
                precio < 0
            ) {

                Swal.showValidationMessage(
                    'El precio debe ser un número no negativo.'
                );

                return false;
            }

            if (
                !Number.isFinite(costo) ||
                costo < 0
            ) {

                Swal.showValidationMessage(
                    'El costo debe ser un número no negativo.'
                );

                return false;
            }

            /*
            Para publicar tiene que existir
            una imagen actual o una nueva.
            */

            if (
                publicado === 1 &&
                !producto.imagen &&
                !archivoImagen
            ) {

                Swal.showValidationMessage(
                    'Para publicar el producto debes asignarle una imagen.'
                );

                return false;
            }

            /*
            Si está inactivo no tiene sentido
            dejarlo publicado.
            */

            if (
                estado === 'inactivo' &&
                publicado === 1
            ) {

                Swal.showValidationMessage(
                    'Un producto inactivo no puede permanecer publicado.'
                );

                return false;
            }

            // ------------------------------------------
            // RESULTADO DEL MODAL
            // ------------------------------------------

            return {

                nombre,

                descripcion,

                categoria,

                precio,

                costo_unitario:
                    costo,

                /*
                Estos datos se conservan.
                La disponibilidad real se administra
                mediante la receta.
                */

                stock_actual:
                    Number(
                        producto.stock_actual ||
                        0
                    ),

                stock_minimo:
                    Number(
                        producto.stock_minimo ||
                        0
                    ),

                proveedor_id:
                    producto.proveedor_id ||
                    null,

                estrategia_logistica:
                    producto.estrategia_logistica ||
                    'PULL',

                estado,

                // DATOS DEL CATÁLOGO

                publicado,

                imagen_posicion:
                    imagenPosicion,

                etiqueta,

                etiqueta_tipo:
                    etiquetaTipo,

                orden_catalogo:
                    Number(
                        producto.orden_catalogo ??
                        999
                    ),

                /*
                El archivo no se puede enviar
                dentro del JSON.
                Se sube después mediante FormData.
                */

                archivoImagen
            };
        }
    });

    // ============================================================
    // CANCELÓ LA EDICIÓN
    // ============================================================

    if (!result.isConfirmed) {
        return;
    }

    // Sacamos el archivo para no enviarlo en JSON.

    const {
        archivoImagen,
        ...datosProducto
    } = result.value;

    const usuarioActual =
        JSON.parse(
            localStorage.getItem(
                'casaBarro_usuario'
            )
        );

    datosProducto.usuario_id =
        usuarioActual
            ? usuarioActual.id
            : null;

    try {

        // ========================================================
        // 1. ACTUALIZAR DATOS DEL PRODUCTO
        // ========================================================

        const respuesta =
            await fetch(
                `http://localhost:3000/api/productos/${id}`,
                {
                    method: 'PUT',

                    headers: {
                        'Content-Type':
                            'application/json'
                    },

                    body:
                        JSON.stringify(
                            datosProducto
                        )
                }
            );

        const datos =
            await respuesta.json();

        if (!respuesta.ok) {

            return Swal.fire({

                icon: 'error',

                title:
                    datos.error ||
                    'No se pudo actualizar',

                confirmButtonColor:
                    '#3c4a45'
            });
        }

        // ========================================================
        // 2. CAMBIAR IMAGEN SI SE SELECCIONÓ UNA NUEVA
        // ========================================================

        if (archivoImagen) {

            await subirImagenProductoAdmin(
                id,
                archivoImagen,
                usuarioActual
                    ? usuarioActual.id
                    : null
            );
        }

        // ========================================================
        // 3. MOSTRAR RESULTADO
        // ========================================================

        Swal.fire({

            toast: true,

            position:
                'top-end',

            icon:
                'success',

            title:
                datosProducto.publicado === 1
                    ? 'Producto actualizado y publicado'
                    : 'Producto actualizado',

            showConfirmButton:
                false,

            timer:
                2000
        });

        // ========================================================
        // 4. RECARGAR TABLA
        // ========================================================

        await cargarProductosAdmin();

    } catch (error) {

        console.error(
            'Error actualizando producto:',
            error
        );

        Swal.fire({

            icon:
                'error',

            title:
                'No se pudo actualizar',

            text:
                error.message,

            confirmButtonColor:
                '#3c4a45'
        });
    }
}

window.eliminarProductoAdmin = function(id) {
    const producto = productosAdminCache.find(item => Number(item.id) === Number(id));
    if (!producto) return;

    Swal.fire({
        title: `¿Dar de baja ${producto.nombre}?`,
        text: 'El producto quedará inactivo y conservará su historial.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#b7410e',
        cancelButtonColor: '#8a8a8a',
        confirmButtonText: 'Sí, dar de baja',
        cancelButtonText: 'Cancelar'
    }).then(async result => {
        if (!result.isConfirmed) return;

        const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));

        try {
            const respuesta = await fetch(`http://localhost:3000/api/productos/${id}`, {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    usuario_id: usuarioActual ? usuarioActual.id : null
                })
            });

            const datos = await respuesta.json();

            if (!respuesta.ok) {
                return Swal.fire({
                    icon: 'error',
                    title: datos.error || 'No se pudo dar de baja',
                    confirmButtonColor: '#3c4a45'
                });
            }

            Swal.fire({
                toast: true,
                position: 'top-end',
                icon: 'success',
                title: 'Producto dado de baja',
                showConfirmButton: false,
                timer: 2000
            });

            cargarProductosAdmin();

        } catch (error) {
            Swal.fire({
                icon: 'error',
                title: 'Error de conexión',
                confirmButtonColor: '#3c4a45'
            });
        }
    });
}

// ============================================================
// PROVEEDORES
// ============================================================

window.obtenerProveedoresSCM = async function(soloActivos = false) {
    const url = soloActivos
        ? 'http://localhost:3000/api/proveedores?activos=1'
        : 'http://localhost:3000/api/proveedores';

    const respuesta = await fetch(url);
    const resultado = await respuesta.json();

    if (!respuesta.ok) {
        throw new Error(resultado.error || 'No se pudieron cargar los proveedores');
    }

    proveedoresSCMCache = resultado.data || [];
    return proveedoresSCMCache;
}

window.cargarProveedoresEnProductos = async function() {
    const select = document.getElementById('producto-proveedor');
    if (!select) return;

    try {
        const proveedores = await obtenerProveedoresSCM(true);
        select.innerHTML = '<option value="">Sin proveedor</option>';

        proveedores.forEach(proveedor => {
            select.innerHTML += `
                <option value="${proveedor.id}">
                    ${escaparHtmlSCM(proveedor.nombre)}
                </option>
            `;
        });

    } catch (error) {
        console.error('Error cargando proveedores:', error);
    }
}

window.cargarProveedores = async function() {
    const tabla = document.getElementById('tabla-proveedores');
    if (!tabla) return;

    try {
        const proveedores = await obtenerProveedoresSCM(false);

        if (proveedores.length === 0) {
            tabla.innerHTML = `
                <tr>
                    <td colspan="7" style="text-align:center; padding:30px; color:#777;">
                        No hay proveedores registrados.
                    </td>
                </tr>
            `;
            return;
        }

        let html = '';

        proveedores.forEach(proveedor => {
            const colorEstado = proveedor.estado === 'activo' ? '#557268' : '#777';

            html += `
                <tr
                    class="proveedor-row"
                    data-nombre="${escaparHtmlSCM(proveedor.nombre).toLowerCase()}"
                    data-contacto="${escaparHtmlSCM(proveedor.contacto || '').toLowerCase()}"
                    data-estado="${escaparHtmlSCM(proveedor.estado || 'activo')}"
                    style="border-bottom:1px solid #eae5db;"
                >
                    <td style="padding:10px;">${proveedor.id}</td>
                    <td style="padding:10px;"><strong>${escaparHtmlSCM(proveedor.nombre)}</strong></td>
                    <td style="padding:10px;">${escaparHtmlSCM(proveedor.contacto || '-')}</td>
                    <td style="padding:10px;">${escaparHtmlSCM(proveedor.correo || '-')}</td>
                    <td style="padding:10px;">${escaparHtmlSCM(proveedor.telefono || '-')}</td>
                    <td style="padding:10px;">
                        <span style="background:${colorEstado}; color:white; padding:3px 8px; border-radius:12px; font-size:0.8rem;">
                            ${escaparHtmlSCM(proveedor.estado || 'activo')}
                        </span>
                    </td>
                    <td class="admin-actions" style="padding:10px; display:flex; gap:5px; align-items:center;">
                        <button onclick="editarProveedor(${proveedor.id})">Editar</button>
                        <button
                            onclick="eliminarProveedor(${proveedor.id})"
                            style="background:#b7410e; color:white; border:none; padding:5px 10px; border-radius:5px; cursor:pointer;"
                        >
                            Eliminar
                        </button>
                    </td>
                </tr>
            `;
        });

        tabla.innerHTML = html;
        filtrarProveedores();

    } catch (error) {
        console.error('Error cargando proveedores:', error);
        tabla.innerHTML = `
            <tr>
                <td colspan="7" style="text-align:center; padding:30px; color:#b7410e;">
                    No se pudieron cargar los proveedores.
                </td>
            </tr>
        `;
    }
}

window.guardarProveedor = async function(event) {
    event.preventDefault();

    const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));

    const data = {
        nombre: document.getElementById('proveedor-nombre').value.trim(),
        contacto: document.getElementById('proveedor-contacto').value.trim(),
        correo: document.getElementById('proveedor-correo').value.trim(),
        telefono: document.getElementById('proveedor-telefono').value.trim(),
        usuario_id: usuarioActual ? usuarioActual.id : null
    };

    try {
        const respuesta = await fetch('http://localhost:3000/api/proveedores', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        const resultado = await respuesta.json();

        if (!respuesta.ok) {
            return Swal.fire({
                icon: 'error',
                title: resultado.error || 'No se pudo registrar',
                confirmButtonColor: '#3c4a45'
            });
        }

        Swal.fire({
            toast: true,
            position: 'top-end',
            icon: 'success',
            title: 'Proveedor registrado',
            showConfirmButton: false,
            timer: 2000
        });

        document.getElementById('form-alta-proveedor').reset();
        await cargarProveedores();

    } catch (error) {
        Swal.fire({
            icon: 'error',
            title: 'Error de conexión',
            confirmButtonColor: '#3c4a45'
        });
    }
}

window.editarProveedor = function(id) {
    const proveedor = proveedoresSCMCache.find(item => Number(item.id) === Number(id));
    if (!proveedor) return;

    Swal.fire({
        title: 'Editar Proveedor',
        html: `
            <div style="display:flex; flex-direction:column; gap:10px; text-align:left;">
                <label>Nombre:</label>
                <input type="text" id="edit-proveedor-nombre" class="swal2-input" style="margin:0; width:100%;" value="${escaparHtmlSCM(proveedor.nombre)}">

                <label>Contacto:</label>
                <input type="text" id="edit-proveedor-contacto" class="swal2-input" style="margin:0; width:100%;" value="${escaparHtmlSCM(proveedor.contacto || '')}">

                <label>Correo:</label>
                <input type="email" id="edit-proveedor-correo" class="swal2-input" style="margin:0; width:100%;" value="${escaparHtmlSCM(proveedor.correo || '')}">

                <label>Teléfono:</label>
                <input type="text" id="edit-proveedor-telefono" class="swal2-input" style="margin:0; width:100%;" value="${escaparHtmlSCM(proveedor.telefono || '')}">

                <label>Estado:</label>
                <select id="edit-proveedor-estado" class="swal2-select" style="margin:0; width:100%;">
                    <option value="activo" ${proveedor.estado === 'activo' ? 'selected' : ''}>Activo</option>
                    <option value="inactivo" ${proveedor.estado === 'inactivo' ? 'selected' : ''}>Inactivo</option>
                </select>
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: 'Actualizar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#3c4a45',
        preConfirm: () => {
            const nombre = document.getElementById('edit-proveedor-nombre').value.trim();

            if (!nombre) {
                Swal.showValidationMessage('El nombre es obligatorio');
                return false;
            }

            return {
                nombre,
                contacto: document.getElementById('edit-proveedor-contacto').value.trim(),
                correo: document.getElementById('edit-proveedor-correo').value.trim(),
                telefono: document.getElementById('edit-proveedor-telefono').value.trim(),
                estado: document.getElementById('edit-proveedor-estado').value
            };
        }
    }).then(async result => {
        if (!result.isConfirmed) return;

        const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));
        result.value.usuario_id = usuarioActual ? usuarioActual.id : null;

        try {
            const respuesta = await fetch(`http://localhost:3000/api/proveedores/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(result.value)
            });

            const datos = await respuesta.json();

            if (!respuesta.ok) {
                return Swal.fire({
                    icon: 'error',
                    title: datos.error || 'No se pudo actualizar',
                    confirmButtonColor: '#3c4a45'
                });
            }

            Swal.fire({
                toast: true,
                position: 'top-end',
                icon: 'success',
                title: 'Proveedor actualizado',
                showConfirmButton: false,
                timer: 2000
            });

            cargarProveedores();

        } catch (error) {
            Swal.fire({
                icon: 'error',
                title: 'Error de conexión',
                confirmButtonColor: '#3c4a45'
            });
        }
    });
}

window.eliminarProveedor = function(id) {
    const proveedor = proveedoresSCMCache.find(item => Number(item.id) === Number(id));
    if (!proveedor) return;

    Swal.fire({
        title: `¿Dar de baja ${proveedor.nombre}?`,
        text: 'El proveedor quedará inactivo y conservará su historial.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#b7410e',
        cancelButtonColor: '#8a8a8a',
        confirmButtonText: 'Sí, dar de baja',
        cancelButtonText: 'Cancelar'
    }).then(async result => {
        if (!result.isConfirmed) return;

        const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));

        try {
            const respuesta = await fetch(`http://localhost:3000/api/proveedores/${id}`, {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    usuario_id: usuarioActual ? usuarioActual.id : null
                })
            });

            const datos = await respuesta.json();

            if (!respuesta.ok) {
                return Swal.fire({
                    icon: 'error',
                    title: datos.error || 'No se pudo dar de baja',
                    confirmButtonColor: '#3c4a45'
                });
            }

            Swal.fire({
                toast: true,
                position: 'top-end',
                icon: 'success',
                title: 'Proveedor dado de baja',
                showConfirmButton: false,
                timer: 2000
            });

            cargarProveedores();

            if (document.getElementById('producto-proveedor')) {
                cargarProveedoresEnProductos();
            }

        } catch (error) {
            Swal.fire({
                icon: 'error',
                title: 'Error de conexión',
                confirmButtonColor: '#3c4a45'
            });
        }
    });
}

window.filtrarProveedores = function() {
    const input = document.getElementById('proveedor-busqueda');
    const selectEstado = document.getElementById('proveedor-estado');

    if (!input || !selectEstado) return;

    const texto = input.value.toLowerCase().trim();
    const estado = selectEstado.value;

    document.querySelectorAll('.proveedor-row').forEach(fila => {
        const nombre = fila.dataset.nombre || '';
        const contacto = fila.dataset.contacto || '';
        const estadoFila = fila.dataset.estado || '';

        const coincideTexto = nombre.includes(texto) || contacto.includes(texto);
        const coincideEstado = estado === 'todos' || estadoFila === estado;

        fila.style.display = coincideTexto && coincideEstado
            ? ''
            : 'none';
    });
}

// ============================================================
// SCM: INSUMOS, INVENTARIO Y RECETAS
// ============================================================

let insumosSCMCache = [];
let inventarioSCMCache = [];
let movimientosInventarioCache = [];

function usuarioSCMActual() {
    return JSON.parse(localStorage.getItem('casaBarro_usuario'));
}

function fechaSCM(fecha) {
    if (!fecha) return '-';
    const iso = fecha.includes('T') ? fecha : fecha.replace(' ', 'T') + 'Z';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? fecha : d.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
}

// -------------------- INSUMOS --------------------
window.cargarProveedoresEnInsumos = async function() {
    const select = document.getElementById('insumo-proveedor');
    if (!select) return;

    try {
        const proveedores = await obtenerProveedoresSCM(true);
        select.innerHTML = '<option value="">Sin proveedor</option>';
        proveedores.forEach(p => {
            select.innerHTML += `<option value="${p.id}">${escaparHtmlSCM(p.nombre)}</option>`;
        });
    } catch (error) {
        console.error('Error cargando proveedores para insumos:', error);
    }
}

window.cargarInsumos=async function(){
    const tabla=document.getElementById('tabla-insumos');if(!tabla)return;
    try{
        const respuesta=await fetch('http://localhost:3000/api/insumos',{cache:'no-store'}),resultado=await respuesta.json();
        if(!respuesta.ok)throw new Error(resultado.error||'No se pudieron cargar los insumos');
        insumosSCMCache=resultado.data||[];
        if(!insumosSCMCache.length){tabla.innerHTML='<tr><td colspan="9" style="text-align:center;padding:30px;color:#777;">No hay insumos registrados.</td></tr>';return;}
        tabla.innerHTML=insumosSCMCache.map(i=>{
            const estrategia=['PUSH','PULL'].includes(String(i.estrategia_reposicion||'').toUpperCase())?String(i.estrategia_reposicion).toUpperCase():'PUSH';
            const colorEstrategia=estrategia==='PUSH'?'#6f42c1':'#2980b9',colorEstado=i.estado==='activo'?'#557268':'#777';
            return `<tr class="insumo-row" data-nombre="${escaparHtmlSCM(i.nombre).toLowerCase()}" data-estado="${i.estado}" data-estrategia="${estrategia}" style="border-bottom:1px solid #eae5db;">
                <td>${i.id}</td><td><strong>${escaparHtmlSCM(i.nombre)}</strong><br><small style="color:#777;">${escaparHtmlSCM(i.descripcion||'Sin descripción')}</small></td>
                <td>${escaparHtmlSCM(i.proveedor_nombre||'Sin proveedor')}</td><td>$${Number(i.costo_porcion||0).toFixed(2)}</td>
                <td><span style="background:${colorEstrategia};color:white;padding:3px 8px;border-radius:12px;font-size:.8rem;font-weight:bold;">${estrategia}</span></td>
                <td>${Number(i.dias_cobertura||7)} días</td><td>${Number(i.stock_minimo||0)}</td>
                <td><span style="background:${colorEstado};color:white;padding:3px 8px;border-radius:12px;font-size:.8rem;">${escaparHtmlSCM(i.estado||'activo')}</span></td>
                <td class="admin-actions" style="display:flex;gap:5px;flex-wrap:wrap;"><button onclick="editarInsumo(${i.id})">Editar</button><button onclick="eliminarInsumo(${i.id})" style="background:#b7410e;color:white;">Eliminar</button></td></tr>`;
        }).join('');filtrarInsumos();
    }catch(error){console.error(error);tabla.innerHTML='<tr><td colspan="9" style="text-align:center;padding:30px;color:#b7410e;">No se pudieron cargar los insumos.</td></tr>';}
}
window.guardarInsumo=async function(event){
    event.preventDefault();const usuario=usuarioSCMActual();
    const estrategia=document.getElementById('insumo-estrategia').value,dias_cobertura=Number(document.getElementById('insumo-cobertura').value),stock_minimo=Number(document.getElementById('insumo-minimo').value);
    const data={nombre:document.getElementById('insumo-nombre').value.trim(),descripcion:document.getElementById('insumo-descripcion').value.trim(),proveedor_id:document.getElementById('insumo-proveedor').value||null,costo_porcion:Number(document.getElementById('insumo-costo').value),stock_actual:Number(document.getElementById('insumo-stock').value),stock_minimo,usuario_id:usuario?.id||null};
    if(!data.nombre)return Swal.fire({icon:'warning',title:'Nombre obligatorio',confirmButtonColor:'#3c4a45'});
    if([data.costo_porcion,data.stock_actual,stock_minimo].some(n=>!Number.isFinite(n)||n<0)||!Number.isInteger(data.stock_actual)||!Number.isInteger(stock_minimo))return Swal.fire({icon:'warning',title:'Valores no válidos',text:'Costo y existencias deben ser números no negativos; los stocks deben ser enteros.',confirmButtonColor:'#3c4a45'});
    if(!['PUSH','PULL'].includes(estrategia)||!Number.isInteger(dias_cobertura)||dias_cobertura<1||dias_cobertura>90)return Swal.fire({icon:'warning',title:'Configuración logística no válida',confirmButtonColor:'#3c4a45'});
    try{
        const respuesta=await fetch('http://localhost:3000/api/insumos',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}),resultado=await respuesta.json();
        if(!respuesta.ok)return Swal.fire({icon:'error',title:resultado.error||'No se pudo registrar',confirmButtonColor:'#3c4a45'});
        const rc=await fetch(`http://localhost:3000/api/scm/insumos/${resultado.id}/configuracion`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({estrategia_reposicion:estrategia,dias_cobertura,stock_minimo,usuario_id:usuario?.id||null})}),cfg=await rc.json();
        if(!rc.ok)await Swal.fire({icon:'warning',title:'Insumo creado con configuración pendiente',text:cfg.error||'No se pudo guardar PUSH/PULL.',confirmButtonColor:'#3c4a45'});
        else Swal.fire({toast:true,position:'top-end',icon:'success',title:cfg.pedido_automatico?.creado?`Insumo creado. Pedido PUSH #${cfg.pedido_automatico.pedido_id} generado.`:'Insumo registrado',showConfirmButton:false,timer:2200});
        document.getElementById('form-alta-insumo').reset();document.getElementById('insumo-costo').value=0;document.getElementById('insumo-stock').value=0;document.getElementById('insumo-minimo').value=0;document.getElementById('insumo-cobertura').value=7;document.getElementById('insumo-estrategia').value='PUSH';await cargarInsumos();
    }catch(error){Swal.fire({icon:'error',title:'Error de conexión',text:error.message,confirmButtonColor:'#3c4a45'});}
}
window.editarInsumo=async function(id){
    const i=insumosSCMCache.find(x=>Number(x.id)===Number(id));if(!i)return;
    let proveedores=[];try{proveedores=await obtenerProveedoresSCM(false);}catch(e){}
    let opciones='<option value="">Sin proveedor</option>';proveedores.forEach(p=>opciones+=`<option value="${p.id}" ${Number(p.id)===Number(i.proveedor_id)?'selected':''}>${escaparHtmlSCM(p.nombre)}${p.estado==='inactivo'?' (Inactivo)':''}</option>`);
    const estrategiaActual=['PUSH','PULL'].includes(String(i.estrategia_reposicion||'').toUpperCase())?String(i.estrategia_reposicion).toUpperCase():'PUSH';
    const result=await Swal.fire({title:'Editar Insumo',width:'600px',showCancelButton:true,confirmButtonText:'Actualizar',cancelButtonText:'Cancelar',confirmButtonColor:'#3c4a45',html:`<div style="display:flex;flex-direction:column;gap:10px;text-align:left;">
        <label>Nombre:</label><input id="edit-insumo-nombre" class="swal2-input" style="margin:0;width:100%;" value="${escaparHtmlSCM(i.nombre)}">
        <label>Descripción:</label><textarea id="edit-insumo-descripcion" class="swal2-textarea" style="margin:0;width:100%;">${escaparHtmlSCM(i.descripcion||'')}</textarea>
        <label>Proveedor:</label><select id="edit-insumo-proveedor" class="swal2-select" style="margin:0;width:100%;">${opciones}</select>
        <label>Costo por porción:</label><input type="number" id="edit-insumo-costo" class="swal2-input" min="0" step="0.01" style="margin:0;width:100%;" value="${Number(i.costo_porcion||0)}">
        <label>Estrategia:</label><select id="edit-insumo-estrategia" class="swal2-select" style="margin:0;width:100%;"><option value="PUSH" ${estrategiaActual==='PUSH'?'selected':''}>PUSH - reposición automática planificada</option><option value="PULL" ${estrategiaActual==='PULL'?'selected':''}>PULL - reposición según demanda</option></select>
        <label>Días de cobertura:</label><input type="number" id="edit-insumo-cobertura" class="swal2-input" min="1" max="90" step="1" style="margin:0;width:100%;" value="${Number(i.dias_cobertura||7)}">
        <label>Stock mínimo:</label><input type="number" id="edit-insumo-minimo" class="swal2-input" min="0" step="1" style="margin:0;width:100%;" value="${Number(i.stock_minimo||0)}">
        <label>Estado:</label><select id="edit-insumo-estado" class="swal2-select" style="margin:0;width:100%;"><option value="activo" ${i.estado==='activo'?'selected':''}>Activo</option><option value="inactivo" ${i.estado==='inactivo'?'selected':''}>Inactivo</option></select>
        <small style="color:#777;">PUSH calcula y genera la reposición automáticamente según consumo y cobertura. PULL reacciona a la demanda y deja el pedido para confirmación manual. El stock actual se modifica desde Inventario.</small></div>`,preConfirm:()=>{
            const nombre=document.getElementById('edit-insumo-nombre').value.trim(),costo=Number(document.getElementById('edit-insumo-costo').value),stock_minimo=Number(document.getElementById('edit-insumo-minimo').value),dias_cobertura=Number(document.getElementById('edit-insumo-cobertura').value),estrategia_reposicion=document.getElementById('edit-insumo-estrategia').value;
            if(!nombre)return Swal.showValidationMessage('El nombre es obligatorio');if(!Number.isFinite(costo)||costo<0||!Number.isInteger(stock_minimo)||stock_minimo<0)return Swal.showValidationMessage('Costo o stock mínimo no válido');if(!Number.isInteger(dias_cobertura)||dias_cobertura<1||dias_cobertura>90)return Swal.showValidationMessage('La cobertura debe estar entre 1 y 90 días.');
            return {nombre,descripcion:document.getElementById('edit-insumo-descripcion').value.trim(),proveedor_id:document.getElementById('edit-insumo-proveedor').value||null,costo_porcion:costo,stock_minimo,estado:document.getElementById('edit-insumo-estado').value,estrategia_reposicion,dias_cobertura};
        }});
    if(!result.isConfirmed)return;result.value.usuario_id=usuarioSCMActual()?.id||null;
    try{
        const respuesta=await fetch(`http://localhost:3000/api/insumos/${id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(result.value)}),datos=await respuesta.json();
        if(!respuesta.ok)return Swal.fire({icon:'error',title:datos.error||'No se pudo actualizar',confirmButtonColor:'#3c4a45'});
        const rc=await fetch(`http://localhost:3000/api/scm/insumos/${id}/configuracion`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({estrategia_reposicion:result.value.estrategia_reposicion,dias_cobertura:result.value.dias_cobertura,stock_minimo:result.value.stock_minimo,usuario_id:result.value.usuario_id})}),cfg=await rc.json();
        if(!rc.ok)return Swal.fire({icon:'warning',title:'Datos actualizados, configuración logística pendiente',text:cfg.error||'',confirmButtonColor:'#3c4a45'});
        Swal.fire({toast:true,position:'top-end',icon:'success',title:cfg.pedido_automatico?.creado?`Insumo actualizado. Pedido PUSH #${cfg.pedido_automatico.pedido_id} generado.`:'Insumo actualizado',showConfirmButton:false,timer:2200});await cargarInsumos();
    }catch(e){Swal.fire({icon:'error',title:'Error de conexión',text:e.message,confirmButtonColor:'#3c4a45'});}
}
window.eliminarInsumo=function(id){
    const i=insumosSCMCache.find(x=>Number(x.id)===Number(id));if(!i)return;
    Swal.fire({title:`¿Dar de baja ${i.nombre}?`,text:'El historial de inventario y las recetas se conservarán.',icon:'warning',showCancelButton:true,confirmButtonColor:'#b7410e',confirmButtonText:'Sí, dar de baja',cancelButtonText:'Cancelar'}).then(async r=>{
        if(!r.isConfirmed)return;try{const respuesta=await fetch(`http://localhost:3000/api/insumos/${id}`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario_id:usuarioSCMActual()?.id||null})}),datos=await respuesta.json();if(!respuesta.ok)return Swal.fire({icon:'error',title:datos.error||'No se pudo dar de baja',confirmButtonColor:'#3c4a45'});Swal.fire({toast:true,position:'top-end',icon:'success',title:'Insumo dado de baja',showConfirmButton:false,timer:1800});await cargarInsumos();}catch(e){Swal.fire({icon:'error',title:'Error de conexión',confirmButtonColor:'#3c4a45'});}
    });
}
window.filtrarInsumos=function(){
    const texto=(document.getElementById('insumo-busqueda')?.value||'').toLowerCase().trim(),estado=document.getElementById('insumo-estado')?.value||'todos',estrategia=document.getElementById('insumo-estrategia-filtro')?.value||'todos';
    document.querySelectorAll('.insumo-row').forEach(f=>{const okTexto=(f.dataset.nombre||'').includes(texto),okEstado=estado==='todos'||f.dataset.estado===estado,okEstrategia=estrategia==='todos'||f.dataset.estrategia===estrategia;f.style.display=okTexto&&okEstado&&okEstrategia?'':'none';});
}

// -------------------- INVENTARIO --------------------
window.cargarInventario = async function() {
    const tabla = document.getElementById('tabla-inventario');
    if (!tabla) return;

    try {
        const respuesta = await fetch('http://localhost:3000/api/inventario', { cache:'no-store' });
        const resultado = await respuesta.json();
        if (!respuesta.ok) throw new Error(resultado.error || 'No se pudo cargar el inventario');

        inventarioSCMCache = resultado.data || [];

        const total = inventarioSCMCache.filter(i => i.insumo_estado === 'activo').length;
        const bajos = inventarioSCMCache.filter(i => i.insumo_estado === 'activo' && i.estado === 'bajo').length;
        const agotados = inventarioSCMCache.filter(i => i.insumo_estado === 'activo' && i.estado === 'agotado').length;
        const pedidos = inventarioSCMCache.filter(i => i.pedido_abierto_id).length;

        const setKpi = (id, valor) => {
            const el = document.getElementById(id);
            if (el) el.textContent = valor;
        };
        setKpi('inventario-k-total', total);
        setKpi('inventario-k-bajo', bajos);
        setKpi('inventario-k-agotado', agotados);
        setKpi('inventario-k-pedidos', pedidos);

        if (inventarioSCMCache.length === 0) {
            tabla.innerHTML = '<tr><td colspan="10" style="text-align:center; padding:30px; color:#777;">No hay inventario configurado.</td></tr>';
            return;
        }

        tabla.innerHTML = inventarioSCMCache.map(item => {
            const color = item.estado === 'agotado' ? '#b7410e' : item.estado === 'bajo' ? '#d9822b' : '#557268';
            const textoEstado = item.estado === 'bajo' ? 'Stock bajo' : item.estado === 'agotado' ? 'Agotado' : 'Normal';
            const estrategia = String(item.estrategia_reposicion || 'PUSH').toUpperCase();
            const colorEstrategia = estrategia === 'PUSH' ? '#6f42c1' : '#2980b9';

            let pedidoHtml = '<span style="color:#777;">Sin pedido</span>';
            let pendienteHtml = '—';
            if (item.pedido_abierto_id) {
                const estados = {
                    pendiente: ['Pendiente', '#fff3cd', '#7a5b00'],
                    enviado: ['Enviado', '#dbeafe', '#1d4ed8'],
                    parcial: ['Parcial', '#fde68a', '#8a5d00']
                };
                const conf = estados[item.pedido_estado] || [item.pedido_estado, '#eee', '#444'];
                pedidoHtml = `<strong>#${item.pedido_abierto_id}</strong><br><span style="display:inline-block; margin-top:4px; padding:3px 8px; border-radius:12px; background:${conf[1]}; color:${conf[2]}; font-size:.78rem; font-weight:bold;">${escaparHtmlSCM(conf[0])}</span>`;
                pendienteHtml = `${Number(item.pedido_pendiente || 0)} porciones`;
            }

            return `<tr class="inventario-row"
                        data-nombre="${escaparHtmlSCM(item.insumo_nombre).toLowerCase()}"
                        data-estado="${item.estado}"
                        data-estrategia="${estrategia}"
                        data-pedido="${item.pedido_abierto_id ? 'abierto' : 'sin'}">
                <td>${item.insumo_id}</td>
                <td><strong>${escaparHtmlSCM(item.insumo_nombre)}</strong></td>
                <td>${escaparHtmlSCM(item.proveedor_nombre || 'Sin proveedor')}</td>
                <td><span style="background:${colorEstrategia}; color:white; padding:3px 8px; border-radius:12px; font-size:.8rem; font-weight:bold;">${estrategia}</span></td>
                <td>${Number(item.stock_actual || 0)}</td>
                <td>${Number(item.stock_minimo || 0)}</td>
                <td>${pedidoHtml}</td>
                <td>${pendienteHtml}</td>
                <td><span style="background:${color}; color:white; padding:3px 8px; border-radius:12px; font-size:.8rem;">${textoEstado}</span></td>
                <td class="admin-actions" style="display:flex; gap:5px; flex-wrap:wrap;">
                    <button onclick="abrirMovimientoInventario(${item.insumo_id})">Movimiento</button>
                    <button onclick="verMovimientosInsumo(${item.insumo_id})" style="background:#557268; color:white;">Historial</button>
                    <button onclick="irLogistica(${item.insumo_id}, '${escaparHtmlSCM(item.insumo_nombre).replace(/'/g, '&#39;')}')" style="background:#6f42c1; color:white;">Logística</button>
                </td>
            </tr>`;
        }).join('');

        filtrarInventario();
    } catch (error) {
        console.error(error);
        tabla.innerHTML = '<tr><td colspan="10" style="text-align:center; padding:30px; color:#b7410e;">No se pudo cargar el inventario.</td></tr>';
    }
}

window.irLogistica = function(insumoId, nombre = '') {
    localStorage.setItem('casaBarro_logistica_insumo', JSON.stringify({ id:Number(insumoId), nombre:String(nombre || '') }));
    window.location.href = 'admin-logistica.html';
}

window.cargarMovimientosInventario = async function() {
    const tabla = document.getElementById('tabla-movimientos-inventario');
    if (!tabla) return;

    try {
        const respuesta = await fetch('http://localhost:3000/api/inventario/movimientos');
        const resultado = await respuesta.json();
        if (!respuesta.ok) throw new Error(resultado.error || 'No se pudieron cargar los movimientos');
        movimientosInventarioCache = resultado.data || [];

        tabla.innerHTML = movimientosInventarioCache.length ? movimientosInventarioCache.map(m => {
            const color = m.tipo === 'entrada' ? '#198754' : '#b7410e';
            return `<tr class="movimiento-inventario-row" data-tipo="${m.tipo}"><td>${fechaSCM(m.fecha)}</td><td>${escaparHtmlSCM(m.insumo_nombre || '-')}</td><td><span style="background:${color}; color:white; padding:3px 8px; border-radius:12px; font-size:0.8rem;">${escaparHtmlSCM(m.tipo)}</span></td><td>${m.cantidad}</td><td>${escaparHtmlSCM(m.motivo)}</td><td>${escaparHtmlSCM(m.usuario_nombre || '-')}</td></tr>`;
        }).join('') : '<tr><td colspan="6" style="text-align:center; padding:30px; color:#777;">No hay movimientos registrados.</td></tr>';

        filtrarMovimientosInventario();
    } catch (error) {
        console.error(error);
    }
}

window.filtrarInventario = function() {
    const texto = (document.getElementById('inventario-busqueda')?.value || '').toLowerCase().trim();
    const estado = document.getElementById('inventario-estado')?.value || 'todos';
    const estrategia = document.getElementById('inventario-estrategia')?.value || 'todos';
    const pedido = document.getElementById('inventario-pedido')?.value || 'todos';

    document.querySelectorAll('.inventario-row').forEach(fila => {
        const coincideTexto = (fila.dataset.nombre || '').includes(texto);
        const coincideEstado = estado === 'todos' || fila.dataset.estado === estado;
        const coincideEstrategia = estrategia === 'todos' || fila.dataset.estrategia === estrategia;
        const coincidePedido = pedido === 'todos' || fila.dataset.pedido === pedido;
        fila.style.display = coincideTexto && coincideEstado && coincideEstrategia && coincidePedido ? '' : 'none';
    });
}

window.filtrarMovimientosInventario = function() {
    const tipo = document.getElementById('movimiento-tipo')?.value || 'todos';
    document.querySelectorAll('.movimiento-inventario-row').forEach(fila => {
        fila.style.display = tipo === 'todos' || fila.dataset.tipo === tipo ? '' : 'none';
    });
}

window.abrirMovimientoInventario = async function(insumoPreseleccionado = null) {
    let insumos = [];
    try {
        const res = await fetch('http://localhost:3000/api/insumos?activos=1');
        const datos = await res.json();
        if (!res.ok) throw new Error(datos.error);
        insumos = datos.data || [];
    } catch (e) {
        return Swal.fire({ icon:'error', title:'No se pudieron cargar los insumos', confirmButtonColor:'#3c4a45' });
    }

    if (insumos.length === 0) return Swal.fire({ icon:'info', title:'Primero registra un insumo', confirmButtonColor:'#3c4a45' });
    const opciones = insumos.map(i => `<option value="${i.id}" ${Number(i.id) === Number(insumoPreseleccionado) ? 'selected' : ''}>${escaparHtmlSCM(i.nombre)} (${i.stock_actual} porciones)</option>`).join('');

    const result = await Swal.fire({
        title:'Registrar Movimiento', width:'520px', showCancelButton:true, confirmButtonText:'Registrar', cancelButtonText:'Cancelar', confirmButtonColor:'#3c4a45',
        html:`<div style="display:flex; flex-direction:column; gap:10px; text-align:left;">
            <label>Insumo:</label><select id="mov-insumo" class="swal2-select" style="margin:0; width:100%;">${opciones}</select>
            <label>Tipo:</label><select id="mov-tipo" class="swal2-select" style="margin:0; width:100%;"><option value="entrada">Entrada</option><option value="salida">Salida</option></select>
            <label>Cantidad de porciones:</label><input type="number" id="mov-cantidad" class="swal2-input" min="1" step="1" value="1" style="margin:0; width:100%;">
            <label>Motivo:</label><select id="mov-motivo" class="swal2-select" style="margin:0; width:100%;"><option value="reposición">Reposición</option><option value="venta">Venta</option><option value="ajuste">Ajuste</option><option value="merma">Merma</option></select>
        </div>`,
        preConfirm:() => {
            const cantidad = Number(document.getElementById('mov-cantidad').value);
            if (!Number.isInteger(cantidad) || cantidad <= 0) return Swal.showValidationMessage('La cantidad debe ser mayor que cero');
            return { insumo_id:Number(document.getElementById('mov-insumo').value), tipo:document.getElementById('mov-tipo').value, cantidad, motivo:document.getElementById('mov-motivo').value };
        }
    });

    if (!result.isConfirmed) return;
    result.value.usuario_id = usuarioSCMActual()?.id || null;

    try {
        const respuesta = await fetch('http://localhost:3000/api/inventario/movimiento', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(result.value) });
        const datos = await respuesta.json();
        if (!respuesta.ok) return Swal.fire({ icon:'error', title:datos.error || 'No se pudo registrar', confirmButtonColor:'#3c4a45' });
        Swal.fire({ toast:true, position:'top-end', icon:'success', title:`Movimiento registrado. Stock: ${datos.stock_actual}`, showConfirmButton:false, timer:2200 });
        await cargarInventario();
        await cargarMovimientosInventario();
        if (document.getElementById('tabla-productos-admin')) cargarProductosAdmin();
    } catch (e) {
        Swal.fire({ icon:'error', title:'Error de conexión', confirmButtonColor:'#3c4a45' });
    }
}

window.verMovimientosInsumo = async function(insumoId) {
    try {
        const res = await fetch(`http://localhost:3000/api/insumos/${insumoId}/movimientos`);
        const datos = await res.json();
        if (!res.ok) throw new Error(datos.error);
        const filas = (datos.data || []).map(m => `<tr><td style="padding:6px;">${fechaSCM(m.fecha)}</td><td style="padding:6px;">${escaparHtmlSCM(m.tipo)}</td><td style="padding:6px;">${m.cantidad}</td><td style="padding:6px;">${escaparHtmlSCM(m.motivo)}</td></tr>`).join('');
        Swal.fire({ title:'Historial del Insumo', width:'700px', confirmButtonColor:'#3c4a45', html:`<div style="overflow-x:auto;"><table style="width:100%; border-collapse:collapse; text-align:left;"><thead><tr><th>Fecha</th><th>Tipo</th><th>Cantidad</th><th>Motivo</th></tr></thead><tbody>${filas || '<tr><td colspan="4" style="padding:15px; text-align:center;">Sin movimientos</td></tr>'}</tbody></table></div>` });
    } catch (e) {
        Swal.fire({ icon:'error', title:'No se pudo cargar el historial', confirmButtonColor:'#3c4a45' });
    }
}

// -------------------- RECETAS --------------------
window.gestionarReceta = async function(productoId) {
    const producto = productosAdminCache.find(p => Number(p.id) === Number(productoId));
    if (!producto) return;

    try {
        const [resReceta, resInsumos, resDisp] = await Promise.all([
            fetch(`http://localhost:3000/api/productos/${productoId}/insumos`),
            fetch('http://localhost:3000/api/insumos?activos=1'),
            fetch(`http://localhost:3000/api/productos/${productoId}/disponibilidad`)
        ]);
        const [recetaData, insumosData, dispData] = await Promise.all([resReceta.json(), resInsumos.json(), resDisp.json()]);
        if (!resReceta.ok || !resInsumos.ok || !resDisp.ok) throw new Error(recetaData.error || insumosData.error || dispData.error);

        const receta = recetaData.data || [];
        const insumos = insumosData.data || [];
        const opciones = insumos.map(i => `<option value="${i.id}">${escaparHtmlSCM(i.nombre)} (${i.stock_actual} disponibles)</option>`).join('');
        const filas = receta.map(r => `<tr><td style="padding:7px;">${escaparHtmlSCM(r.insumo_nombre)}</td><td style="padding:7px; text-align:center;">${r.porciones_requeridas}</td><td style="padding:7px; text-align:center;">${r.stock_actual}</td><td style="padding:7px; text-align:center;"><button type="button" onclick="eliminarInsumoReceta(${productoId}, ${r.insumo_id})" style="background:#b7410e; color:white; border:none; padding:5px 8px; border-radius:5px; cursor:pointer;">Quitar</button></td></tr>`).join('');

        const result = await Swal.fire({
            title:`Receta: ${producto.nombre}`, width:'720px', showCancelButton:true, showConfirmButton:insumos.length > 0,
            confirmButtonText:'Agregar / actualizar', cancelButtonText:'Cerrar', confirmButtonColor:'#3c4a45',
            html:`<div style="text-align:left;">
                <div style="background:#f4f7f6; border-radius:10px; padding:12px; margin-bottom:15px;"><strong>Platillos disponibles:</strong> ${Number(dispData.disponibles || 0)}</div>
                <div style="overflow-x:auto; margin-bottom:16px;"><table style="width:100%; border-collapse:collapse;"><thead><tr><th>Insumo</th><th>Porciones</th><th>Stock</th><th></th></tr></thead><tbody>${filas || '<tr><td colspan="4" style="padding:15px; text-align:center; color:#777;">La receta aún no tiene insumos.</td></tr>'}</tbody></table></div>
                ${insumos.length ? `<label style="font-weight:bold;">Insumo:</label><select id="receta-insumo" class="swal2-select" style="margin:6px 0 10px 0; width:100%;">${opciones}</select><label style="font-weight:bold;">Porciones requeridas:</label><input id="receta-porciones" type="number" min="1" step="1" value="1" class="swal2-input" style="margin:6px 0 0 0; width:100%;">` : '<p style="color:#b7410e;">No hay insumos activos. Registra insumos antes de configurar la receta.</p>'}
            </div>`,
            preConfirm:() => {
                if (!insumos.length) return false;
                const porciones = Number(document.getElementById('receta-porciones').value);
                if (!Number.isInteger(porciones) || porciones <= 0) return Swal.showValidationMessage('Las porciones deben ser un entero mayor que cero');
                return { insumo_id:Number(document.getElementById('receta-insumo').value), porciones_requeridas:porciones };
            }
        });

        if (!result.isConfirmed) return;
        result.value.usuario_id = usuarioSCMActual()?.id || null;
        const respuesta = await fetch(`http://localhost:3000/api/productos/${productoId}/insumos`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(result.value) });
        const datos = await respuesta.json();
        if (!respuesta.ok) return Swal.fire({ icon:'error', title:datos.error || 'No se pudo actualizar la receta', confirmButtonColor:'#3c4a45' });

        await cargarProductosAdmin();
        gestionarReceta(productoId);
    } catch (error) {
        console.error(error);
        Swal.fire({ icon:'error', title:'No se pudo cargar la receta', text:error.message || '', confirmButtonColor:'#3c4a45' });
    }
}

window.eliminarInsumoReceta = async function(productoId, insumoId) {
    try {
        const res = await fetch(`http://localhost:3000/api/productos/${productoId}/insumos/${insumoId}`, {
            method:'DELETE', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ usuario_id:usuarioSCMActual()?.id || null })
        });
        const datos = await res.json();
        if (!res.ok) return Swal.fire({ icon:'error', title:datos.error || 'No se pudo quitar el insumo', confirmButtonColor:'#3c4a45' });
        Swal.close();
        await cargarProductosAdmin();
        gestionarReceta(productoId);
    } catch (e) {
        Swal.fire({ icon:'error', title:'Error de conexión', confirmButtonColor:'#3c4a45' });
    }
}

// ============================================================
// ERP - ÓRDENES DE CLIENTES
// ============================================================

let ordenesAdminCache=[];


// ============================================================
// UTILIDADES ERP
// ============================================================

function usuarioERPActual(){
    try{
        return JSON.parse(
            localStorage.getItem(
                'casaBarro_usuario'
            )
        );
    }catch(_){
        return null;
    }
}

function escaparHtmlERP(valor){
    return escaparHtmlSCM(
        valor==null
            ?''
            :String(valor)
    );
}

function fechaERP(fecha){
    if(!fecha){
        return '—';
    }

    const valor=
        new Date(
            String(fecha).includes('T')
                ?fecha
                :String(fecha).replace(' ','T')
        );

    if(Number.isNaN(valor.getTime())){
        return escaparHtmlERP(fecha);
    }

    return valor.toLocaleString(
        'es-MX',
        {
            dateStyle:'short',
            timeStyle:'short'
        }
    );
}

async function apiERP(ruta,opciones={}){
    const config={
        ...opciones,
        headers:{
            'Content-Type':'application/json',
            ...(opciones.headers||{})
        }
    };

    const respuesta=
        await fetch(
            `http://localhost:3000${ruta}`,
            config
        );

    let datos={};

    try{
        datos=await respuesta.json();
    }catch(_){}

    if(!respuesta.ok){
        throw new Error(
            datos.error||
            `Error HTTP ${respuesta.status}`
        );
    }

    return datos;
}

function textoEstadoOrdenERP(estado){
    const nombres={
        pendiente:'Pendiente',
        preparacion:'En Preparación',
        entregado:'Entregado',
        cancelado:'Cancelado'
    };

    return nombres[estado]||estado||'—';
}

function textoTipoProcesoERP(tipo){
    const nombres={
        CREACION:'Creación de orden',
        PROCESAMIENTO:'Inicio del procesamiento',
        VALIDACION_CLIENTE:'Validación de cliente',
        VALIDACION_INVENTARIO:'Validación de inventario',
        ACTUALIZACION_INVENTARIO:'Actualización de inventario',
        MOVIMIENTOS_INVENTARIO:'Movimientos de inventario',
        INTEGRACION_CRM:'Integración CRM',
        FINALIZACION:'Finalización',
        CAMBIO_ESTADO:'Cambio de estado',
        ERROR_PROCESAMIENTO:'Error de procesamiento'
    };

    return nombres[tipo]||tipo||'Movimiento';
}


// ============================================================
// CARGAR ÓRDENES
// ============================================================

window.cargarOrdenesAdmin=
async function(){

    const tabla=
        document.getElementById(
            'tabla-ordenes-admin'
        );

    if(!tabla){
        return;
    }

    tabla.innerHTML=`
        <tr>
            <td
                colspan="7"
                style="
                    text-align:center;
                    padding:25px;
                "
            >
                Cargando...
            </td>
        </tr>
    `;

    try{
        const respuesta=
            await apiERP(
                '/api/ordenes'
            );

        ordenesAdminCache=
            respuesta.data||[];

        renderOrdenesAdmin();

    }catch(error){
        console.error(
            'Error cargando órdenes:',
            error
        );

        tabla.innerHTML=`
            <tr>
                <td
                    colspan="7"
                    style="
                        text-align:center;
                        padding:30px;
                        color:#b7410e;
                    "
                >
                    ${escaparHtmlERP(error.message)}
                </td>
            </tr>
        `;
    }
}


// ============================================================
// FILTRAR
// ============================================================

window.filtrarOrdenesAdmin=
function(){
    renderOrdenesAdmin();
}


function renderOrdenesAdmin(){

    const tabla=
        document.getElementById(
            'tabla-ordenes-admin'
        );

    if(!tabla){
        return;
    }

    const texto=
        (
            document.getElementById(
                'ordenes-busqueda'
            )?.value||''
        )
        .trim()
        .toLowerCase();

    const estado=
        document.getElementById(
            'ordenes-estado'
        )?.value||
        'todos';

    const ordenes=
        ordenesAdminCache.filter(
            orden=>{
                const cadena=
                    `#${orden.id} ${orden.cliente_nombre||''}`
                    .toLowerCase();

                const coincideTexto=
                    !texto||
                    cadena.includes(texto);

                const coincideEstado=
                    estado==='todos'||
                    orden.estado===estado;

                return coincideTexto&&coincideEstado;
            }
        );

    if(!ordenes.length){
        tabla.innerHTML=`
            <tr>
                <td
                    colspan="7"
                    class="orden-vacio"
                >
                    No hay órdenes que coincidan con el filtro.
                </td>
            </tr>
        `;
        return;
    }

    tabla.innerHTML=
        ordenes.map(
            orden=>{
                let acciones=`
                    <button
                        class="orden-btn orden-ver"
                        onclick="verDetallePedidoAdmin(${orden.id})"
                    >
                        Ver
                    </button>
                `;

                // Ventas crea/cancela. Logística procesa/entrega.
                // Administrador puede ejecutar todas las acciones.
                if(orden.estado==='pendiente'){
                    if(puedeProcesarOrdenERP()){
                        acciones+=`
                            <button
                                class="orden-btn orden-avanzar"
                                onclick="cambiarEstadoPedidoAdmin(${orden.id})"
                            >
                                Iniciar preparación
                            </button>
                        `;
                    }

                    if(puedeCancelarOrdenERP()){
                        acciones+=`
                            <button
                                class="orden-btn orden-cancelar"
                                onclick="cancelarOrdenAdmin(${orden.id})"
                            >
                                Cancelar
                            </button>
                        `;
                    }
                }

                if(
                    orden.estado==='preparacion' &&
                    puedeEntregarOrdenERP()
                ){
                    acciones+=`
                        <button
                            class="orden-btn orden-avanzar"
                            onclick="cambiarEstadoPedidoAdmin(${orden.id})"
                        >
                            Marcar entregado
                        </button>
                    `;
                }

                return `
                    <tr>
                        <td>
                            <strong>#${orden.id}</strong>
                        </td>

                        <td>
                            <strong>
                                ${escaparHtmlERP(orden.cliente_nombre)}
                            </strong>

                            ${
                                orden.cliente_empresa
                                    ?`
                                        <br>
                                        <small style="color:#777;">
                                            ${escaparHtmlERP(orden.cliente_empresa)}
                                        </small>
                                    `
                                    :''
                            }
                        </td>

                        <td>
                            ${fechaERP(orden.fecha)}
                        </td>

                        <td>
                            ${Number(orden.productos_total||0)}
                        </td>

                        <td>
                            <strong>
                                $${Number(orden.total||0).toFixed(2)}
                            </strong>
                        </td>

                        <td>
                            <span
                                class="badge-status ${orden.estado}"
                            >
                                ${textoEstadoOrdenERP(orden.estado)}
                            </span>
                        </td>

                        <td class="admin-actions">
                            ${acciones}
                        </td>
                    </tr>
                `;
            }
        ).join('');
}


// ============================================================
// VER DETALLE
// ============================================================

window.verDetallePedidoAdmin=
async function(ordenId){

    try{
        const respuesta=
            await apiERP(
                `/api/ordenes/${ordenId}`
            );

        const orden=
            respuesta.data;

        const productos=
            orden.productos||[];

        const historial=
            orden.historial||[];

        const productosHtml=
            productos.length
                ?productos.map(
                    producto=>`
                        <tr>
                            <td style="padding:8px;text-align:left;">
                                ${escaparHtmlERP(producto.producto_nombre)}
                            </td>

                            <td style="padding:8px;">
                                ${Number(producto.cantidad)}
                            </td>

                            <td style="padding:8px;">
                                $${Number(producto.precio_unitario).toFixed(2)}
                            </td>

                            <td style="padding:8px;">
                                <strong>
                                    $${Number(producto.subtotal).toFixed(2)}
                                </strong>
                            </td>
                        </tr>
                    `
                ).join('')
                :`
                    <tr>
                        <td colspan="4" style="padding:15px;color:#777;">
                            Sin productos.
                        </td>
                    </tr>
                `;

        const historialHtml=
            historial.length
                ?historial.map(
                    movimiento=>{
                        const esError=
                            movimiento.estado==='error'||
                            movimiento.tipo==='ERROR_PROCESAMIENTO';

                        return `
                            <div
                                style="
                                    padding:10px 0;
                                    border-bottom:1px solid #eee;
                                "
                            >
                                <strong
                                    style="color:${esError?'#a83c21':'#3c4a45'};"
                                >
                                    ${
                                        escaparHtmlERP(
                                            textoTipoProcesoERP(
                                                movimiento.tipo
                                            )
                                        )
                                    }
                                </strong>

                                <div style="margin-top:3px;">
                                    ${escaparHtmlERP(movimiento.descripcion||'')}
                                </div>

                                <small style="color:#777;">
                                    ${fechaERP(movimiento.fecha)}
                                    ${
                                        movimiento.usuario_nombre
                                            ?` · ${escaparHtmlERP(movimiento.usuario_nombre)}`
                                            :''
                                    }
                                </small>
                            </div>
                        `;
                    }
                ).join('')
                :`
                    <p style="color:#777;">
                        Sin movimientos registrados.
                    </p>
                `;

        const inventarioAplicado=
            Number(
                orden.inventario_aplicado||0
            )===1;

        Swal.fire({
            title:`Orden #${orden.id}`,
            width:'780px',
            html:`
                <div style="text-align:left;">
                    <div
                        style="
                            background:#f8f6f1;
                            padding:14px;
                            border-radius:10px;
                            margin-bottom:15px;
                            line-height:1.7;
                        "
                    >
                        <strong>Cliente:</strong>
                        ${escaparHtmlERP(orden.cliente_nombre)}
                        <br>

                        ${
                            orden.cliente_correo
                                ?`
                                    <strong>Correo:</strong>
                                    ${escaparHtmlERP(orden.cliente_correo)}
                                    <br>
                                `
                                :''
                        }

                        ${
                            orden.cliente_telefono
                                ?`
                                    <strong>Teléfono:</strong>
                                    ${escaparHtmlERP(orden.cliente_telefono)}
                                    <br>
                                `
                                :''
                        }

                        <strong>Fecha:</strong>
                        ${fechaERP(orden.fecha)}
                        <br>

                        <strong>Estado:</strong>
                        <span class="badge-status ${orden.estado}">
                            ${textoEstadoOrdenERP(orden.estado)}
                        </span>
                        <br>

                        <strong>Inventario:</strong>
                        ${
                            inventarioAplicado
                                ?`
                                    <span
                                        style="
                                            color:#2f6b46;
                                            font-weight:bold;
                                        "
                                    >
                                        Aplicado ✓
                                    </span>
                                `
                                :`
                                    <span
                                        style="
                                            color:#7a5b00;
                                            font-weight:bold;
                                        "
                                    >
                                        Pendiente
                                    </span>
                                `
                        }

                        ${
                            orden.fecha_procesado
                                ?`
                                    <br>
                                    <strong>Procesada:</strong>
                                    ${fechaERP(orden.fecha_procesado)}
                                `
                                :''
                        }
                    </div>

                    <div style="overflow-x:auto;">
                        <table
                            style="
                                width:100%;
                                border-collapse:collapse;
                                text-align:center;
                            "
                        >
                            <thead>
                                <tr style="border-bottom:1px solid #ddd;">
                                    <th style="padding:8px;text-align:left;">
                                        Producto
                                    </th>
                                    <th style="padding:8px;">Cant.</th>
                                    <th style="padding:8px;">Precio</th>
                                    <th style="padding:8px;">Subtotal</th>
                                </tr>
                            </thead>

                            <tbody>
                                ${productosHtml}
                            </tbody>
                        </table>
                    </div>

                    <div
                        style="
                            text-align:right;
                            margin-top:15px;
                            font-size:1.3rem;
                        "
                    >
                        <strong>
                            Total: $${Number(orden.total||0).toFixed(2)}
                        </strong>
                    </div>

                    <h3 style="margin-top:22px;">
                        Historial ERP
                    </h3>

                    ${historialHtml}
                </div>
            `,
            confirmButtonText:'Cerrar',
            confirmButtonColor:'#3c4a45'
        });

    }catch(error){
        Swal.fire({
            icon:'error',
            title:'No se pudo cargar la orden',
            text:error.message,
            confirmButtonColor:'#3c4a45'
        });
    }
}


// ============================================================
// AVANZAR ESTADO
// ============================================================

window.cambiarEstadoPedidoAdmin=
async function(ordenId){

    const orden=
        ordenesAdminCache.find(
            item=>
                Number(item.id)===
                Number(ordenId)
        );

    if(!orden){
        return Swal.fire({
            icon:'error',
            title:'Orden no encontrada',
            confirmButtonColor:'#3c4a45'
        });
    }

    // Pendiente -> procesamiento automático ERP.
    if(orden.estado==='pendiente'){
        return procesarOrdenERP(
            ordenId
        );
    }

    // Preparación -> entregado.
    if(orden.estado==='preparacion'){
        const confirmacion=
            await Swal.fire({
                icon:'question',
                title:`Entregar orden #${ordenId}`,
                text:'La orden se marcará como entregada al cliente.',
                showCancelButton:true,
                confirmButtonText:'Sí, entregar',
                cancelButtonText:'Cancelar',
                confirmButtonColor:'#3c4a45'
            });

        if(!confirmacion.isConfirmed){
            return;
        }

        try{
            await apiERP(
                `/api/ordenes/${ordenId}/estado`,
                {
                    method:'PUT',
                    body:JSON.stringify({
                        estado:'entregado',
                        usuario_id:
                            usuarioERPActual()?.id||
                            null
                    })
                }
            );

            await Swal.fire({
                icon:'success',
                title:'Orden entregada',
                text:`La orden #${ordenId} se marcó como entregada.`,
                confirmButtonColor:'#3c4a45'
            });

            await cargarOrdenesAdmin();

            if(
                document.getElementById(
                    'erp-resumen-panel'
                )
            ){
                await cargarResumenERP();
            }

        }catch(error){
            Swal.fire({
                icon:'error',
                title:'No se pudo actualizar la orden',
                text:error.message,
                confirmButtonColor:'#3c4a45'
            });
        }
    }
}


// ============================================================
// ERP - PROCESAMIENTO AUTOMÁTICO DE ORDEN
// ============================================================

window.procesarOrdenERP=
async function(ordenId){

    const confirmacion=
        await Swal.fire({
            icon:'question',
            title:`Iniciar preparación #${ordenId}`,
            html:`
                <div style="text-align:left;line-height:1.7;">
                    <p>
                        El ERP realizará automáticamente:
                    </p>

                    <div
                        style="
                            background:#f8f6f1;
                            padding:14px;
                            border-radius:10px;
                        "
                    >
                        ✓ Validar cliente CRM<br>
                        ✓ Consultar productos y recetas SCM<br>
                        ✓ Validar inventario completo<br>
                        ✓ Descontar insumos<br>
                        ✓ Registrar movimientos de salida<br>
                        ✓ Registrar la operación en CRM<br>
                        ✓ Recalcular disponibilidad<br>
                        ✓ Verificar reposición automática PUSH
                    </div>

                    <p
                        style="
                            color:#777;
                            margin-top:12px;
                        "
                    >
                        Si una validación falla, la transacción se revierte
                        y no se realizan descuentos parciales.
                    </p>
                </div>
            `,
            showCancelButton:true,
            confirmButtonText:'Procesar orden',
            cancelButtonText:'Cancelar',
            confirmButtonColor:'#3c4a45'
        });

    if(!confirmacion.isConfirmed){
        return;
    }

    Swal.fire({
        title:'Procesando orden...',
        html:`
            <div
                style="
                    text-align:left;
                    line-height:2;
                    margin-top:10px;
                "
            >
                <div>○ Validando cliente</div>
                <div>○ Consultando recetas</div>
                <div>○ Validando inventario</div>
                <div>○ Actualizando inventario</div>
                <div>○ Registrando movimientos</div>
                <div>○ Actualizando CRM</div>
                <div>○ Recalculando disponibilidad</div>
                <div>○ Finalizando operación</div>
            </div>
        `,
        allowOutsideClick:false,
        allowEscapeKey:false,
        showConfirmButton:false,
        didOpen:()=>{
            Swal.showLoading();
        }
    });

    try{
        const respuesta=
            await apiERP(
                `/api/ordenes/${ordenId}/procesar`,
                {
                    method:'POST',
                    body:JSON.stringify({
                        usuario_id:
                            usuarioERPActual()?.id||
                            null
                    })
                }
            );

        const pasos=
            (respuesta.pasos||[])
            .map(
                paso=>`
                    <div
                        style="
                            padding:6px 0;
                            border-bottom:1px solid #eee;
                        "
                    >
                        <span
                            style="
                                color:#2f6b46;
                                font-weight:bold;
                            "
                        >
                            ✓
                        </span>
                        ${escaparHtmlERP(paso.paso)}
                    </div>
                `
            )
            .join('');

        const insumos=
            (respuesta.insumos_descontados||[])
            .map(
                insumo=>`
                    <tr>
                        <td style="padding:6px;text-align:left;">
                            ${escaparHtmlERP(insumo.nombre)}
                        </td>
                        <td style="padding:6px;">
                            ${Number(insumo.stock_anterior)}
                        </td>
                        <td style="padding:6px;">
                            -${Number(insumo.utilizado)}
                        </td>
                        <td style="padding:6px;">
                            <strong>
                                ${Number(insumo.stock_actual)}
                            </strong>
                        </td>
                    </tr>
                `
            )
            .join('');

        const reposiciones=
            respuesta.reposiciones_automaticas||[];

        const reposicionHtml=
            reposiciones.length
                ?`
                    <div
                        style="
                            margin-top:15px;
                            padding:12px;
                            background:#f2ecfa;
                            border-radius:10px;
                        "
                    >
                        <strong>
                            Reposición automática SCM
                        </strong>
                        <br>
                        ${
                            reposiciones
                                .map(
                                    pedido=>
                                        `${escaparHtmlERP(pedido.insumo)} → pedido #${pedido.pedido_id}`
                                )
                                .join('<br>')
                        }
                    </div>
                `
                :'';

        await Swal.fire({
            icon:'success',
            title:'Operación exitosa',
            width:'780px',
            html:`
                <div style="text-align:left;">
                    <p>
                        La orden
                        <strong>#${respuesta.orden_id}</strong>
                        fue procesada correctamente.
                    </p>

                    <div
                        style="
                            background:#f1f5f2;
                            padding:14px;
                            border-radius:10px;
                            margin-bottom:15px;
                            line-height:1.7;
                        "
                    >
                        <strong>Estado:</strong>
                        En Preparación
                        <br>

                        <strong>Cliente:</strong>
                        ${escaparHtmlERP(respuesta.cliente?.nombre||'')}
                        <br>

                        <strong>Total:</strong>
                        $${Number(respuesta.total||0).toFixed(2)}
                    </div>

                    <h3>Proceso ERP</h3>
                    ${pasos}

                    <h3 style="margin-top:18px;">
                        Inventario utilizado
                    </h3>

                    <div style="overflow-x:auto;">
                        <table
                            style="
                                width:100%;
                                border-collapse:collapse;
                                text-align:center;
                            "
                        >
                            <thead>
                                <tr>
                                    <th style="padding:6px;text-align:left;">
                                        Insumo
                                    </th>
                                    <th style="padding:6px;">Antes</th>
                                    <th style="padding:6px;">Salida</th>
                                    <th style="padding:6px;">Ahora</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${insumos}
                            </tbody>
                        </table>
                    </div>

                    ${reposicionHtml}
                </div>
            `,
            confirmButtonText:'Aceptar',
            confirmButtonColor:'#3c4a45'
        });

        await cargarOrdenesAdmin();

        if(
            document.getElementById(
                'erp-resumen-panel'
            )
        ){
            await cargarResumenERP();
        }

    }catch(error){
        await Swal.fire({
            icon:'error',
            title:'No se pudo procesar la orden',
            html:`
                <div style="text-align:left;">
                    <p>
                        ${escaparHtmlERP(error.message)}
                    </p>

                    <div
                        style="
                            background:#fff3cd;
                            padding:12px;
                            border-radius:10px;
                            margin-top:12px;
                        "
                    >
                        No se realizaron cambios parciales en el inventario.
                    </div>
                </div>
            `,
            confirmButtonColor:'#3c4a45'
        });

        await cargarOrdenesAdmin();
    }
}


// ============================================================
// CANCELAR
// ============================================================

window.cancelarOrdenAdmin=
async function(ordenId){

    const confirmacion=
        await Swal.fire({

            icon:'warning',

            title:
                `Cancelar orden #${ordenId}`,

            text:
                'La orden permanecerá en el historial como cancelada.',

            showCancelButton:true,

            confirmButtonText:
                'Sí, cancelar',

            cancelButtonText:
                'Volver',

            confirmButtonColor:
                '#b7410e'
        });


    if(!confirmacion.isConfirmed){
        return;
    }


    try{
        await apiERP(
            `/api/ordenes/${ordenId}/estado`,
            {
                method:'PUT',

                body:
                    JSON.stringify({

                        estado:
                            'cancelado',

                        usuario_id:
                            usuarioERPActual()?.id||
                            null
                    })
            }
        );

        Swal.fire({
            toast:true,
            position:'top-end',
            icon:'success',
            title:'Orden cancelada',
            showConfirmButton:false,
            timer:1500
        });

        await cargarOrdenesAdmin();

    }catch(error){

        Swal.fire({
            icon:'error',
            title:'No se pudo cancelar',
            text:error.message,
            confirmButtonColor:'#3c4a45'
        });
    }
}

// ============================================================
// ERP - DASHBOARD EMPRESARIAL Y NIVEL DE IMPLEMENTACIÓN
// ============================================================

let graficaVentasERP=null;
let graficaProductosERP=null;

function monedaERP(valor){
    return Number(valor||0).toLocaleString(
        'es-MX',
        {
            style:'currency',
            currency:'MXN',
            minimumFractionDigits:2
        }
    );
}

function nombrePeriodoERP(periodo){
    if(!periodo){
        return '';
    }

    const [anio,mes]=
        String(periodo).split('-');

    const fecha=
        new Date(
            Number(anio),
            Number(mes)-1,
            1
        );

    return fecha.toLocaleDateString(
        'es-MX',
        {
            month:'short',
            year:'numeric'
        }
    );
}

function establecerTextoERP(id,valor){
    const elemento=
        document.getElementById(id);

    if(elemento){
        elemento.textContent=valor;
    }
}

window.cargarResumenERP=
async function(){

    if(
        !document.getElementById(
            'erp-resumen-panel'
        )
    ){
        return;
    }

    try{
        const [
            respuestaMetricas,
            respuestaEstado
        ]=await Promise.all([
            apiERP('/api/erp/metricas'),
            apiERP('/api/erp/estado')
        ]);

        const data=
            respuestaMetricas.data||{};

        const estado=
            respuestaEstado.data||{};

        establecerTextoERP(
            'erp-k-ventas',
            monedaERP(
                data.ventas_totales
            )
        );

        establecerTextoERP(
            'erp-k-procesadas',
            Number(
                data.ordenes_procesadas||0
            )
        );

        establecerTextoERP(
            'erp-k-productos-vendidos',
            Number(
                data.productos_vendidos||0
            )
        );

        establecerTextoERP(
            'erp-k-clientes',
            Number(
                data.clientes_activos||0
            )
        );

        establecerTextoERP(
            'erp-k-inventario',
            Number(
                data.inventario_disponible||0
            )
        );

        establecerTextoERP(
            'erp-k-ticket',
            monedaERP(
                data.ticket_promedio
            )
        );

        establecerTextoERP(
            'erp-k-pendientes',
            Number(
                data.ordenes?.pendientes||0
            )
        );

        establecerTextoERP(
            'erp-k-preparacion',
            Number(
                data.ordenes?.preparacion||0
            )
        );

        establecerTextoERP(
            'erp-k-entregadas',
            Number(
                data.ordenes?.entregadas||0
            )
        );

        establecerTextoERP(
            'erp-k-canceladas',
            Number(
                data.ordenes?.canceladas||0
            )
        );

        establecerTextoERP(
            'erp-k-stock-bajo',
            Number(
                data.inventario?.bajos||0
            )
        );

        establecerTextoERP(
            'erp-k-stock-agotado',
            Number(
                data.inventario?.agotados||0
            )
        );

        establecerTextoERP(
            'erp-k-productos-disponibles',
            Number(
                data.productos_disponibles||0
            )
        );

        const nivel=
            document.getElementById(
                'erp-nivel-actual-resumen'
            );

        if(nivel){
            nivel.textContent=
                estado.nivel||
                'Básico';
        }

        const sugerido=
            document.getElementById(
                'erp-nivel-sugerido-resumen'
            );

        if(sugerido){
            sugerido.textContent=
                estado.nivel_sugerido||
                'Básico';
        }

        const progreso=
            document.getElementById(
                'erp-progreso-resumen'
            );

        if(progreso){
            progreso.style.width=
                `${Number(
                    estado.progreso||25
                )}%`;
        }

        const progresoTexto=
            document.getElementById(
                'erp-progreso-texto-resumen'
            );

        if(progresoTexto){
            progresoTexto.textContent=
                `${Number(
                    estado.progreso||25
                )}%`;
        }

        renderIntegracionERP(
            data.integracion||{}
        );

        renderOrdenesRecientesERP(
            data.ordenes_recientes||[]
        );

        renderTopProductosTablaERP(
            data.productos_mas_vendidos||[]
        );

        renderGraficasERP(data);

    }catch(error){
        console.error(
            'Error cargando Dashboard ERP:',
            error
        );

        Swal.fire({
            icon:'error',
            title:'No se pudo cargar el Dashboard ERP',
            text:error.message,
            confirmButtonColor:'#3c4a45'
        });
    }
}

function renderIntegracionERP(integracion){
    const mapa={
        'erp-int-crm':integracion.crm,
        'erp-int-erp':integracion.erp,
        'erp-int-scm':integracion.scm,
        'erp-int-auto':integracion.automatizacion
    };

    Object.entries(mapa)
    .forEach(([id,activo])=>{
        const elemento=
            document.getElementById(id);

        if(!elemento){
            return;
        }

        elemento.innerHTML=
            activo
                ?'<span class="erp-ok">✓ Conectado</span>'
                :'<span class="erp-pendiente">○ Pendiente</span>';
    });
}

function renderOrdenesRecientesERP(ordenes){
    const tabla=
        document.getElementById(
            'erp-ordenes-recientes'
        );

    if(!tabla){
        return;
    }

    tabla.innerHTML=
        ordenes.length
            ?ordenes.map(
                orden=>`
                    <tr>
                        <td>
                            <strong>#${orden.id}</strong>
                        </td>

                        <td>
                            ${fechaERP(orden.fecha)}
                        </td>

                        <td>
                            ${escaparHtmlERP(
                                orden.cliente_nombre
                            )}
                        </td>

                        <td>
                            ${Number(
                                orden.productos_total||0
                            )}
                        </td>

                        <td>
                            <strong>
                                ${monedaERP(
                                    orden.total
                                )}
                            </strong>
                        </td>

                        <td>
                            <span
                                class="badge-status ${orden.estado}"
                            >
                                ${textoEstadoOrdenERP(
                                    orden.estado
                                )}
                            </span>
                        </td>
                    </tr>
                `
            ).join('')
            :`
                <tr>
                    <td
                        colspan="6"
                        style="
                            text-align:center;
                            padding:25px;
                            color:#777;
                        "
                    >
                        Aún no hay órdenes registradas.
                    </td>
                </tr>
            `;
}

function renderTopProductosTablaERP(productos){
    const tabla=
        document.getElementById(
            'erp-top-productos-tabla'
        );

    if(!tabla){
        return;
    }

    tabla.innerHTML=
        productos.length
            ?productos.map(
                (producto,index)=>`
                    <tr>
                        <td>${index+1}</td>
                        <td>
                            ${escaparHtmlERP(
                                producto.nombre
                            )}
                        </td>
                        <td>
                            ${Number(
                                producto.cantidad||0
                            )}
                        </td>
                        <td>
                            ${monedaERP(
                                producto.importe
                            )}
                        </td>
                    </tr>
                `
            ).join('')
            :`
                <tr>
                    <td
                        colspan="4"
                        style="
                            text-align:center;
                            padding:20px;
                            color:#777;
                        "
                    >
                        Aún no hay productos vendidos.
                    </td>
                </tr>
            `;
}

function renderGraficasERP(data){
    if(
        typeof Chart===
        'undefined'
    ){
        return;
    }

    const canvasVentas=
        document.getElementById(
            'erp-grafica-ventas'
        );

    const canvasProductos=
        document.getElementById(
            'erp-grafica-productos'
        );

    if(canvasVentas){
        if(graficaVentasERP){
            graficaVentasERP.destroy();
        }

        const ventasMes=
            data.ventas_por_mes||[];

        graficaVentasERP=
            new Chart(
                canvasVentas,
                {
                    type:'line',
                    data:{
                        labels:
                            ventasMes.length
                                ?ventasMes.map(
                                    item=>
                                        nombrePeriodoERP(
                                            item.periodo
                                        )
                                )
                                :['Sin ventas'],
                        datasets:[
                            {
                                label:'Ventas MXN',
                                data:
                                    ventasMes.length
                                        ?ventasMes.map(
                                            item=>
                                                Number(
                                                    item.ventas||0
                                                )
                                        )
                                        :[0],
                                borderColor:'#3c4a45',
                                backgroundColor:'rgba(60,74,69,.12)',
                                fill:true,
                                tension:.35
                            }
                        ]
                    },
                    options:{
                        responsive:true,
                        maintainAspectRatio:false,
                        plugins:{
                            legend:{
                                display:false
                            }
                        },
                        scales:{
                            y:{
                                beginAtZero:true
                            }
                        }
                    }
                }
            );
    }

    if(canvasProductos){
        if(graficaProductosERP){
            graficaProductosERP.destroy();
        }

        const productos=
            data.productos_mas_vendidos||[];

        graficaProductosERP=
            new Chart(
                canvasProductos,
                {
                    type:'bar',
                    data:{
                        labels:
                            productos.length
                                ?productos.map(
                                    item=>item.nombre
                                )
                                :['Sin ventas'],
                        datasets:[
                            {
                                label:'Unidades vendidas',
                                data:
                                    productos.length
                                        ?productos.map(
                                            item=>
                                                Number(
                                                    item.cantidad||0
                                                )
                                        )
                                        :[0],
                                backgroundColor:'rgba(85,114,104,.75)'
                            }
                        ]
                    },
                    options:{
                        responsive:true,
                        maintainAspectRatio:false,
                        indexAxis:'y',
                        plugins:{
                            legend:{
                                display:false
                            }
                        },
                        scales:{
                            x:{
                                beginAtZero:true,
                                ticks:{
                                    precision:0
                                }
                            }
                        }
                    }
                }
            );
    }
}

// ============================================================
// ERP - NIVEL DE IMPLEMENTACIÓN
// ============================================================

window.cargarNivelERP=
async function(){
    if(
        !document.getElementById(
            'erp-nivel-panel'
        )
    ){
        return;
    }

    try{
        const respuesta=
            await apiERP(
                '/api/erp/estado'
            );

        renderNivelERP(
            respuesta.data||{}
        );

    }catch(error){
        Swal.fire({
            icon:'error',
            title:'No se pudo cargar el nivel ERP',
            text:error.message,
            confirmButtonColor:'#3c4a45'
        });
    }
}

function renderNivelERP(data){
    establecerTextoERP(
        'erp-nivel-actual',
        data.nivel||'Básico'
    );

    establecerTextoERP(
        'erp-nivel-sugerido',
        data.nivel_sugerido||'Básico'
    );

    establecerTextoERP(
        'erp-nivel-porcentaje',
        `${Number(data.progreso||25)}%`
    );

    const barra=
        document.getElementById(
            'erp-nivel-barra'
        );

    if(barra){
        barra.style.width=
            `${Number(data.progreso||25)}%`;
    }

    const select=
        document.getElementById(
            'erp-nivel-select'
        );

    if(select){
        select.value=
            data.nivel||'Básico';
    }

    const niveles=[
        'Básico',
        'Integrado',
        'Automatizado',
        'Optimizado'
    ];

    const indiceActual=
        niveles.indexOf(
            data.nivel||'Básico'
        );

    niveles.forEach(
        (nivel,index)=>{
            const tarjeta=
                document.getElementById(
                    `erp-etapa-${index}`
                );

            if(!tarjeta){
                return;
            }

            tarjeta.classList.remove(
                'actual',
                'completa'
            );

            if(index===indiceActual){
                tarjeta.classList.add(
                    'actual'
                );
            }else if(index<indiceActual){
                tarjeta.classList.add(
                    'completa'
                );
            }
        }
    );

    const criterios=
        document.getElementById(
            'erp-criterios-lista'
        );

    if(criterios){
        const lista=
            data.criterios||[];

        criterios.innerHTML=
            lista.length
                ?lista.map(
                    criterio=>`
                        <div
                            class="erp-criterio ${
                                criterio.cumplido
                                    ?'cumplido'
                                    :'pendiente'
                            }"
                        >
                            <div class="erp-criterio-icono">
                                ${
                                    criterio.cumplido
                                        ?'✓'
                                        :'○'
                                }
                            </div>

                            <div>
                                <strong>
                                    ${escaparHtmlERP(
                                        criterio.nombre
                                    )}
                                </strong>

                                <p>
                                    ${escaparHtmlERP(
                                        criterio.descripcion
                                    )}
                                </p>
                            </div>
                        </div>
                    `
                ).join('')
                :'<p>No hay criterios disponibles.</p>';
    }

    const resumen=
        data.resumen||{};

    establecerTextoERP(
        'erp-nivel-ordenes',
        Number(
            resumen.ordenes_total||0
        )
    );

    establecerTextoERP(
        'erp-nivel-procesadas',
        Number(
            resumen.ordenes_procesadas||0
        )
    );

    establecerTextoERP(
        'erp-nivel-movimientos',
        Number(
            resumen.movimientos_venta||0
        )
    );

    establecerTextoERP(
        'erp-nivel-crm',
        Number(
            resumen.interacciones_venta||0
        )
    );
}

window.guardarNivelERP=
async function(){
    const select=
        document.getElementById(
            'erp-nivel-select'
        );

    if(!select){
        return;
    }

    const nivel=
        select.value;

    const confirmar=
        await Swal.fire({
            icon:'question',
            title:'Actualizar nivel ERP',
            text:`El nivel registrado cambiará a ${nivel}.`,
            showCancelButton:true,
            confirmButtonText:'Guardar',
            cancelButtonText:'Cancelar',
            confirmButtonColor:'#3c4a45'
        });

    if(!confirmar.isConfirmed){
        return;
    }

    try{
        const respuesta=
            await apiERP(
                '/api/erp/estado',
                {
                    method:'PUT',
                    body:JSON.stringify({
                        nivel,
                        usuario_id:
                            usuarioERPActual()?.id||null
                    })
                }
            );

        renderNivelERP(
            respuesta.data||{}
        );

        Swal.fire({
            toast:true,
            position:'top-end',
            icon:'success',
            title:'Nivel ERP actualizado',
            showConfirmButton:false,
            timer:1700
        });

    }catch(error){
        Swal.fire({
            icon:'error',
            title:'No se pudo actualizar',
            text:error.message,
            confirmButtonColor:'#3c4a45'
        });
    }
}

window.sincronizarNivelERP=
async function(){
    try{
        const evaluacion=
            await apiERP(
                '/api/erp/estado'
            );

        const nivel=
            evaluacion.data?.nivel_sugerido||
            'Básico';

        const respuesta=
            await apiERP(
                '/api/erp/estado',
                {
                    method:'PUT',
                    body:JSON.stringify({
                        nivel,
                        usuario_id:
                            usuarioERPActual()?.id||null
                    })
                }
            );

        renderNivelERP(
            respuesta.data||{}
        );

        Swal.fire({
            icon:'success',
            title:'Nivel sincronizado',
            text:`El nivel ERP se actualizó a ${nivel} según la evaluación actual del sistema.`,
            confirmButtonColor:'#3c4a45'
        });

    }catch(error){
        Swal.fire({
            icon:'error',
            title:'No se pudo sincronizar',
            text:error.message,
            confirmButtonColor:'#3c4a45'
        });
    }
}

// ============================================================
// ERP - NUEVA ORDEN
// ============================================================

let clientesNuevaOrdenERP=[];

let productosNuevaOrdenERP=[];

let nuevaOrdenERP={
    paso:1,
    cliente:null,
    items:[]
};


// ============================================================
// CARGAR DATOS
// ============================================================

window.cargarNuevaOrdenERP=
async function(){

    if(
        !document.getElementById(
            'erp-nueva-orden'
        )
    ){
        return;
    }


    try{

        const[
            respuestaClientes,
            respuestaProductos
        ]=await Promise.all([

            apiERP(
                '/api/clientes'
            ),

            apiERP(
                '/api/productos?todos=1'
            )

        ]);


        clientesNuevaOrdenERP=
            (
                respuestaClientes.data||
                []
            )
            .filter(
                cliente=>
                    cliente.estado===
                    'activo'
            );


        productosNuevaOrdenERP=
            (
                respuestaProductos.data||
                []
            )
            .filter(
                producto=>
                    producto.estado!==
                    'inactivo'
            );


        renderClientesNuevaOrdenERP();

        renderProductosNuevaOrdenERP();

        renderCarritoNuevaOrdenERP();

        actualizarPasosNuevaOrdenERP();


    }catch(error){

        console.error(
            'Error cargando nueva orden:',
            error
        );


        Swal.fire({

            icon:
                'error',

            title:
                'No se pudo preparar la orden',

            text:
                error.message,

            confirmButtonColor:
                '#3c4a45'

        });
    }
}


// ============================================================
// CLIENTES
// ============================================================

window.filtrarClientesNuevaOrdenERP=
function(){

    renderClientesNuevaOrdenERP();

}


function renderClientesNuevaOrdenERP(){

    const contenedor=
        document.getElementById(
            'erp-lista-clientes'
        );


    if(!contenedor){
        return;
    }


    const texto=
        normalizarTextoERP(
            document.getElementById(
                'erp-buscar-cliente'
            )?.value||''
        );


    const clientes=
        clientesNuevaOrdenERP.filter(
            cliente=>{

                const cadena=
                    normalizarTextoERP(`
                        ${cliente.nombre||''}
                        ${cliente.correo||''}
                        ${cliente.telefono||''}
                        ${cliente.empresa||''}
                    `);


                return(
                    !texto||
                    cadena.includes(texto)
                );
            }
        );


    if(!clientes.length){

        contenedor.innerHTML=`
            <p
                style="
                    color:#777;
                    grid-column:1/-1;
                "
            >
                No se encontraron clientes.
            </p>
        `;

        return;
    }


    contenedor.innerHTML=
        clientes.map(
            cliente=>{

                const seleccionado=
                    Number(
                        nuevaOrdenERP
                            .cliente?.id
                    )===
                    Number(
                        cliente.id
                    );


                return `
                    <div
                        class="
                            erp-cliente
                            ${
                                seleccionado
                                    ?'seleccionado'
                                    :''
                            }
                        "

                        onclick="
                            seleccionarClienteNuevaOrdenERP(
                                ${cliente.id}
                            )
                        "
                    >

                        <h3>
                            ${
                                escaparHtmlERP(
                                    cliente.nombre
                                )
                            }
                        </h3>


                        <p>
                            <strong>
                                Correo:
                            </strong>

                            ${
                                escaparHtmlERP(
                                    cliente.correo||
                                    'Sin correo'
                                )
                            }
                        </p>


                        <p>
                            <strong>
                                Teléfono:
                            </strong>

                            ${
                                escaparHtmlERP(
                                    cliente.telefono||
                                    'Sin teléfono'
                                )
                            }
                        </p>


                        ${
                            cliente.empresa
                                ?`
                                    <p>
                                        <strong>
                                            Empresa:
                                        </strong>

                                        ${
                                            escaparHtmlERP(
                                                cliente.empresa
                                            )
                                        }
                                    </p>
                                `
                                :''
                        }


                        ${
                            cliente.etapa_crm
                                ?`
                                    <p>
                                        <strong>
                                            CRM:
                                        </strong>

                                        ${
                                            escaparHtmlERP(
                                                cliente.etapa_crm
                                            )
                                        }
                                    </p>
                                `
                                :''
                        }

                    </div>
                `;
            }
        )
        .join('');
}


window.seleccionarClienteNuevaOrdenERP=
function(clienteId){

    const cliente=
        clientesNuevaOrdenERP.find(
            item=>
                Number(item.id)===
                Number(clienteId)
        );


    if(!cliente){
        return;
    }


    nuevaOrdenERP.cliente=
        cliente;


    renderClientesNuevaOrdenERP();


    const boton=
        document.getElementById(
            'erp-btn-cliente-siguiente'
        );


    if(boton){
        boton.disabled=
            false;
    }
}


// ============================================================
// PRODUCTOS
// ============================================================

window.filtrarProductosNuevaOrdenERP=
function(){

    renderProductosNuevaOrdenERP();

}


function renderProductosNuevaOrdenERP(){

    const contenedor=
        document.getElementById(
            'erp-lista-productos'
        );


    if(!contenedor){
        return;
    }


    const texto=
        normalizarTextoERP(
            document.getElementById(
                'erp-buscar-producto'
            )?.value||''
        );


    const productos=
        productosNuevaOrdenERP.filter(
            producto=>{

                const cadena=
                    normalizarTextoERP(`
                        ${producto.nombre||''}
                        ${producto.descripcion||''}
                        ${producto.categoria||''}
                    `);


                return(
                    !texto||
                    cadena.includes(texto)
                );
            }
        );


    if(!productos.length){

        contenedor.innerHTML=`
            <p
                style="
                    color:#777;
                    grid-column:1/-1;
                "
            >
                No se encontraron productos.
            </p>
        `;

        return;
    }


    contenedor.innerHTML=
        productos.map(
            producto=>{

                const disponibles=
                    Number(
                        producto.stock_actual||
                        0
                    );


                const agotado=
                    producto.estado!==
                        'disponible' ||
                    disponibles<=0;


                const imagen=
                    producto.imagen
                        ?escaparHtmlERP(
                            producto.imagen
                        )
                        :'';


                return `
                    <article
                        class="
                            erp-producto
                            ${
                                agotado
                                    ?'agotado'
                                    :''
                            }
                        "
                    >

                        ${
                            imagen
                                ?`
                                    <img
                                        src="${imagen}"
                                        alt="${
                                            escaparHtmlERP(
                                                producto.nombre
                                            )
                                        }"

                                        style="
                                            object-position:
                                                ${
                                                    escaparHtmlERP(
                                                        producto.imagen_posicion||
                                                        'center'
                                                    )
                                                };
                                        "
                                    >
                                `
                                :`
                                    <div
                                        style="
                                            height:145px;
                                            display:flex;
                                            align-items:center;
                                            justify-content:center;
                                            background:#eee;
                                            color:#777;
                                        "
                                    >
                                        Sin imagen
                                    </div>
                                `
                        }


                        <div class="erp-producto-info">

                            <h3>
                                ${
                                    escaparHtmlERP(
                                        producto.nombre
                                    )
                                }
                            </h3>


                            <div class="erp-producto-precio">

                                $${
                                    Number(
                                        producto.precio||
                                        0
                                    ).toFixed(2)
                                }

                            </div>


                            ${
                                agotado
                                    ?`
                                        <span class="erp-agotado">
                                            Agotado
                                        </span>
                                    `
                                    :`
                                        <div class="erp-stock">
                                            Disponibles:
                                            <strong>
                                                ${disponibles}
                                            </strong>
                                        </div>
                                    `
                            }


                            <button
                                class="erp-agregar"

                                ${
                                    agotado
                                        ?'disabled'
                                        :''
                                }

                                onclick="
                                    agregarProductoNuevaOrdenERP(
                                        ${producto.id}
                                    )
                                "
                            >
                                ${
                                    agotado
                                        ?'No disponible'
                                        :'Agregar'
                                }
                            </button>

                        </div>

                    </article>
                `;
            }
        )
        .join('');
}


// ============================================================
// AGREGAR PRODUCTO
// ============================================================

window.agregarProductoNuevaOrdenERP=
function(productoId){

    const producto=
        productosNuevaOrdenERP.find(
            item=>
                Number(item.id)===
                Number(productoId)
        );


    if(!producto){
        return;
    }


    const disponibles=
        Number(
            producto.stock_actual||
            0
        );


    if(
        producto.estado!==
            'disponible' ||
        disponibles<=0
    ){

        return Swal.fire({
            icon:'warning',
            title:'Producto no disponible',
            confirmButtonColor:'#3c4a45'
        });
    }


    const existente=
        nuevaOrdenERP.items.find(
            item=>
                Number(item.producto_id)===
                Number(productoId)
        );


    if(existente){

        if(
            existente.cantidad>=
            disponibles
        ){

            return Swal.fire({

                icon:'warning',

                title:'Límite disponible',

                text:
                    `Solo hay ${disponibles} unidad(es) disponibles de ${producto.nombre}.`,

                confirmButtonColor:
                    '#3c4a45'
            });
        }


        existente.cantidad++;

    }else{

        nuevaOrdenERP.items.push({

            producto_id:
                producto.id,

            nombre:
                producto.nombre,

            precio:
                Number(
                    producto.precio||
                    0
                ),

            disponibles,

            cantidad:
                1
        });
    }


    renderCarritoNuevaOrdenERP();
}


// ============================================================
// CAMBIAR CANTIDAD
// ============================================================

window.cambiarCantidadNuevaOrdenERP=
function(
    productoId,
    cambio
){

    const item=
        nuevaOrdenERP.items.find(
            producto=>
                Number(
                    producto.producto_id
                )===
                Number(productoId)
        );


    if(!item){
        return;
    }


    const nuevaCantidad=
        item.cantidad+
        Number(cambio);


    if(nuevaCantidad<=0){

        nuevaOrdenERP.items=
            nuevaOrdenERP.items.filter(
                producto=>
                    Number(
                        producto.producto_id
                    )!==
                    Number(productoId)
            );


        renderCarritoNuevaOrdenERP();

        return;
    }


    if(
        nuevaCantidad>
        item.disponibles
    ){

        return Swal.fire({

            icon:'warning',

            title:'No hay más disponibilidad',

            text:
                `El máximo disponible es ${item.disponibles}.`,

            confirmButtonColor:
                '#3c4a45'
        });
    }


    item.cantidad=
        nuevaCantidad;


    renderCarritoNuevaOrdenERP();
}


// ============================================================
// ELIMINAR PRODUCTO
// ============================================================

window.eliminarProductoNuevaOrdenERP=
function(productoId){

    nuevaOrdenERP.items=
        nuevaOrdenERP.items.filter(
            producto=>
                Number(
                    producto.producto_id
                )!==
                Number(productoId)
        );


    renderCarritoNuevaOrdenERP();
}


// ============================================================
// RENDER CARRITO
// ============================================================

function renderCarritoNuevaOrdenERP(){

    const contenedor=
        document.getElementById(
            'erp-carrito-items'
        );


    const totalElemento=
        document.getElementById(
            'erp-total-orden'
        );


    const btnSiguiente=
        document.getElementById(
            'erp-btn-productos-siguiente'
        );


    if(!contenedor){
        return;
    }


    if(!nuevaOrdenERP.items.length){

        contenedor.innerHTML=`
            <p style="color:#777;">
                No has agregado productos.
            </p>
        `;

    }else{

        contenedor.innerHTML=
            nuevaOrdenERP.items.map(
                item=>`

                    <div class="erp-item">

                        <div class="erp-item-titulo">

                            ${
                                escaparHtmlERP(
                                    item.nombre
                                )
                            }

                        </div>


                        <small style="color:#777;">

                            $${
                                Number(
                                    item.precio
                                ).toFixed(2)
                            }

                            c/u

                        </small>


                        <div class="erp-item-controles">


                            <div class="erp-cantidad">

                                <button
                                    class="erp-menos"

                                    onclick="
                                        cambiarCantidadNuevaOrdenERP(
                                            ${item.producto_id},
                                            -1
                                        )
                                    "
                                >
                                    −
                                </button>


                                <strong>
                                    ${item.cantidad}
                                </strong>


                                <button
                                    class="erp-mas"

                                    onclick="
                                        cambiarCantidadNuevaOrdenERP(
                                            ${item.producto_id},
                                            1
                                        )
                                    "
                                >
                                    +
                                </button>

                            </div>


                            <strong>

                                $${
                                    (
                                        item.precio*
                                        item.cantidad
                                    ).toFixed(2)
                                }

                            </strong>


                            <button
                                class="erp-eliminar"

                                onclick="
                                    eliminarProductoNuevaOrdenERP(
                                        ${item.producto_id}
                                    )
                                "
                            >
                                Quitar
                            </button>

                        </div>

                    </div>

                `
            )
            .join('');
    }


    const total=
        calcularTotalNuevaOrdenERP();


    if(totalElemento){

        totalElemento.textContent=
            `$${total.toFixed(2)}`;
    }


    if(btnSiguiente){

        btnSiguiente.disabled=
            nuevaOrdenERP.items.length===
            0;
    }
}


// ============================================================
// TOTAL
// ============================================================

function calcularTotalNuevaOrdenERP(){

    return nuevaOrdenERP.items.reduce(
        (total,item)=>
            total+
            (
                Number(item.precio)*
                Number(item.cantidad)
            ),
        0
    );
}


// ============================================================
// PASOS
// ============================================================

window.irPasoOrdenERP=
function(paso){

    const numero=
        Number(paso);


    if(
        numero===2 &&
        !nuevaOrdenERP.cliente
    ){

        return Swal.fire({

            icon:'warning',

            title:'Selecciona un cliente',

            confirmButtonColor:
                '#3c4a45'
        });
    }


    if(
        numero===3 &&
        !nuevaOrdenERP.items.length
    ){

        return Swal.fire({

            icon:'warning',

            title:'Agrega al menos un producto',

            confirmButtonColor:
                '#3c4a45'
        });
    }


    nuevaOrdenERP.paso=
        numero;


    actualizarPasosNuevaOrdenERP();


    if(numero===3){

        renderResumenNuevaOrdenERP();
    }


    window.scrollTo({
        top:0,
        behavior:'smooth'
    });
}


function actualizarPasosNuevaOrdenERP(){

    for(
        let paso=1;
        paso<=3;
        paso++
    ){

        const seccion=
            document.getElementById(
                `erp-paso-${paso}`
            );


        const indicador=
            document.getElementById(
                `erp-paso-indicador-${paso}`
            );


        if(seccion){

            seccion.style.display=
                paso===
                nuevaOrdenERP.paso
                    ?'block'
                    :'none';
        }


        if(indicador){

            indicador.classList.remove(
                'activo',
                'completado'
            );


            if(
                paso===
                nuevaOrdenERP.paso
            ){

                indicador.classList.add(
                    'activo'
                );

            }else if(
                paso<
                nuevaOrdenERP.paso
            ){

                indicador.classList.add(
                    'completado'
                );
            }
        }
    }
}


// ============================================================
// RESUMEN FINAL
// ============================================================

function renderResumenNuevaOrdenERP(){

    const cliente=
        nuevaOrdenERP.cliente;


    const contenedorCliente=
        document.getElementById(
            'erp-resumen-cliente'
        );


    const tabla=
        document.getElementById(
            'erp-resumen-productos'
        );


    const total=
        document.getElementById(
            'erp-resumen-total'
        );


    if(
        !cliente||
        !contenedorCliente||
        !tabla
    ){
        return;
    }


    contenedorCliente.innerHTML=`

        <h3>
            Cliente
        </h3>


        <strong>
            ${
                escaparHtmlERP(
                    cliente.nombre
                )
            }
        </strong>


        <p>

            ${
                escaparHtmlERP(
                    cliente.correo||
                    'Sin correo'
                )
            }

        </p>


        ${
            cliente.telefono
                ?`
                    <p>
                        ${
                            escaparHtmlERP(
                                cliente.telefono
                            )
                        }
                    </p>
                `
                :''
        }


        ${
            cliente.empresa
                ?`
                    <p>
                        <strong>
                            Empresa:
                        </strong>

                        ${
                            escaparHtmlERP(
                                cliente.empresa
                            )
                        }
                    </p>
                `
                :''
        }

    `;


    tabla.innerHTML=
        nuevaOrdenERP.items.map(
            item=>`

                <tr>

                    <td>

                        ${
                            escaparHtmlERP(
                                item.nombre
                            )
                        }

                    </td>

                    <td>
                        ${item.cantidad}
                    </td>

                    <td>

                        $${
                            Number(
                                item.precio
                            ).toFixed(2)
                        }

                    </td>

                    <td>

                        <strong>

                            $${
                                (
                                    item.precio*
                                    item.cantidad
                                ).toFixed(2)
                            }

                        </strong>

                    </td>

                </tr>

            `
        )
        .join('');


    if(total){

        total.textContent=
            `$${calcularTotalNuevaOrdenERP().toFixed(2)}`;
    }
}


// ============================================================
// CONFIRMAR ORDEN
// ============================================================

window.confirmarNuevaOrdenERP=
async function(){

    if(
        !nuevaOrdenERP.cliente||
        !nuevaOrdenERP.items.length
    ){

        return;
    }


    const boton=
        document.getElementById(
            'erp-btn-confirmar-orden'
        );


    const confirmacion=
        await Swal.fire({

            icon:'question',

            title:'Confirmar orden',

            html:`
                <p>
                    Cliente:
                    <strong>
                        ${
                            escaparHtmlERP(
                                nuevaOrdenERP
                                    .cliente
                                    .nombre
                            )
                        }
                    </strong>
                </p>

                <p>
                    Total:
                    <strong>
                        $${calcularTotalNuevaOrdenERP().toFixed(2)}
                    </strong>
                </p>

                <p>
                    La orden se registrará inicialmente como
                    <strong>Pendiente</strong>.
                </p>
            `,

            showCancelButton:true,

            confirmButtonText:
                'Registrar orden',

            cancelButtonText:
                'Revisar',

            confirmButtonColor:
                '#3c4a45'
        });


    if(!confirmacion.isConfirmed){
        return;
    }


    if(boton){

        boton.disabled=
            true;

        boton.textContent=
            'Registrando...';
    }


    try{

        const respuesta=
            await apiERP(
                '/api/ordenes',
                {
                    method:'POST',

                    body:
                        JSON.stringify({

                            cliente_id:
                                nuevaOrdenERP
                                    .cliente
                                    .id,

                            usuario_id:
                                usuarioERPActual()?.id||
                                null,

                            productos:
                                nuevaOrdenERP
                                    .items
                                    .map(
                                        item=>({

                                            producto_id:
                                                item.producto_id,

                                            cantidad:
                                                item.cantidad
                                        })
                                    )
                        })
                }
            );


        await Swal.fire({

            icon:'success',

            title:
                'Orden registrada',

            html:`
                <p>
                    La orden
                    <strong>
                        #${respuesta.id}
                    </strong>
                    se creó correctamente.
                </p>

                <p>
                    Total:
                    <strong>
                        $${Number(
                            respuesta.total||
                            0
                        ).toFixed(2)}
                    </strong>
                </p>

                <p>
                    Estado:
                    <strong>
                        Pendiente
                    </strong>
                </p>
            `,

            confirmButtonText:
                'Ver órdenes',

            confirmButtonColor:
                '#3c4a45'
        });


        window.location.href=
            'admin-ordenes.html';


    }catch(error){

        Swal.fire({

            icon:'error',

            title:
                'No se pudo registrar la orden',

            text:
                error.message,

            confirmButtonColor:
                '#3c4a45'
        });


        if(boton){

            boton.disabled=
                false;

            boton.textContent=
                'Confirmar Orden';
        }
    }
}


// ============================================================
// NORMALIZAR TEXTO
// ============================================================

function normalizarTextoERP(texto){

    return String(
        texto||
        ''
    )
    .toLowerCase()
    .normalize('NFD')
    .replace(
        /[\u0300-\u036f]/g,
        ''
    );
}

// ============================================================
// ERP / ADMINISTRACIÓN - ROLES Y ACCESOS
// ============================================================

window.cargarRolesERP = async function() {
    const panel = document.getElementById('erp-roles-panel');
    if (!panel) return;

    try {
        const [respuestaPersonal, respuestaRol] = await Promise.all([
            fetch('/api/personal', { cache: 'no-store' }),
            fetch('/api/usuarios/rol', { cache: 'no-store' })
        ]);

        const datosPersonal = await respuestaPersonal.json();
        const datosRol = await respuestaRol.json();

        if (!respuestaPersonal.ok) {
            throw new Error(datosPersonal.error || 'No se pudo cargar el personal.');
        }
        if (!respuestaRol.ok) {
            throw new Error(datosRol.error || 'No se pudo cargar el rol actual.');
        }

        const actual = datosRol.usuario || {};
        const etiqueta = document.getElementById('roles-usuario-actual');
        if (etiqueta) {
            etiqueta.textContent = `${actual.nombre || 'Usuario'} · ${actual.etiqueta_rol || etiquetaRolCasaBarro(actual.rol)}`;
        }

        renderTablaRolesERP(datosPersonal.data || [], actual);

    } catch (error) {
        Swal.fire({
            icon: 'error',
            title: 'No se pudieron cargar los roles',
            text: error.message,
            confirmButtonColor: '#3c4a45'
        });
    }
};

function renderTablaRolesERP(personal, usuarioActual) {
    const tabla = document.getElementById('tabla-roles-erp');
    if (!tabla) return;

    tabla.innerHTML = personal.length
        ? personal.map(persona => {
            const esActual = Number(persona.id) === Number(usuarioActual.id);
            const selectId = `rol-usuario-${persona.id}`;

            return `
                <tr>
                    <td><strong>${escaparHtmlERP(persona.nombre)}</strong></td>
                    <td>${escaparHtmlERP(persona.correo)}</td>
                    <td>
                        <span class="rol-badge rol-${persona.rol}">
                            ${escaparHtmlERP(etiquetaRolCasaBarro(persona.rol))}
                        </span>
                    </td>
                    <td>
                        <select
                            id="${selectId}"
                            class="rol-select"
                            ${esActual ? 'disabled' : ''}
                        >
                            <option value="admin" ${persona.rol === 'admin' ? 'selected' : ''}>Administrador</option>
                            <option value="vendedor" ${persona.rol === 'vendedor' ? 'selected' : ''}>Ventas</option>
                            <option value="logistica" ${persona.rol === 'logistica' ? 'selected' : ''}>Logística</option>
                            <option value="soporte" ${persona.rol === 'soporte' ? 'selected' : ''}>Soporte</option>
                        </select>
                    </td>
                    <td>
                        ${
                            esActual
                                ? '<small style="color:#777;">Sesión actual</small>'
                                : `
                                    <button
                                        class="btn-primary rol-btn"
                                        onclick="actualizarRolERP(${persona.id}, '${escaparHtmlERP(persona.nombre).replace(/'/g, "\\'")}')"
                                    >
                                        Guardar rol
                                    </button>
                                `
                        }
                    </td>
                </tr>
            `;
        }).join('')
        : `
            <tr>
                <td colspan="5" style="text-align:center;padding:25px;color:#777;">
                    No hay personal interno registrado.
                </td>
            </tr>
        `;
}

window.actualizarRolERP = async function(usuarioId, nombre) {
    const select = document.getElementById(`rol-usuario-${usuarioId}`);
    if (!select) return;

    const rol = select.value;
    const confirmacion = await Swal.fire({
        icon: 'question',
        title: 'Cambiar rol',
        text: `${nombre} tendrá el rol ${etiquetaRolCasaBarro(rol)}.`,
        showCancelButton: true,
        confirmButtonText: 'Guardar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#3c4a45'
    });

    if (!confirmacion.isConfirmed) return;

    try {
        const respuesta = await fetch('/api/usuarios/rol', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                usuario_id_objetivo: usuarioId,
                rol
            })
        });

        const datos = await respuesta.json();
        if (!respuesta.ok) {
            throw new Error(datos.error || 'No se pudo actualizar el rol.');
        }

        Swal.fire({
            toast: true,
            position: 'top-end',
            icon: 'success',
            title: 'Rol actualizado',
            showConfirmButton: false,
            timer: 1700
        });

        await cargarRolesERP();

    } catch (error) {
        Swal.fire({
            icon: 'error',
            title: 'No se pudo cambiar el rol',
            text: error.message,
            confirmButtonColor: '#3c4a45'
        });
    }
};

// INICIALIZADOR DE SEGURIDAD Y VISTAS
document.addEventListener('DOMContentLoaded', async () => {

    // 1. Cargar Navbar y Footer (Vista cliente)
    await cargarComponente(
        'navbar-container',
        'components/navbar.html'
    );

    await cargarComponente(
        'footer-container',
        'components/footer.html'
    );

    configurarMenuUsuarioTienda();


    // 2. Cargar Menú Lateral (Vista Admin)
    const adminSidebarContainer =
        document.getElementById(
            'admin-sidebar-container'
        );


    if (adminSidebarContainer) {

        await cargarComponente(
            'admin-sidebar-container',
            'components/admin-sidebar.html'
        );


        const acordeones =
            document.querySelectorAll(
                '.nav-accordion'
            );


        let menusAbiertos =
            JSON.parse(
                localStorage.getItem(
                    'casaBarro_menus_abiertos'
                )
            ) || [];


        acordeones.forEach(
            (btn, index) => {

                // Restaurar menús abiertos
                if (
                    menusAbiertos.includes(
                        index
                    )
                ) {

                    btn.classList.add(
                        'active'
                    );

                    btn.nextElementSibling.style.display =
                        'block';
                }


                // Abrir / cerrar acordeón
                btn.addEventListener(
                    'click',
                    function() {

                        this.classList.toggle(
                            'active'
                        );


                        const panel =
                            this.nextElementSibling;


                        if (
                            panel.style.display ===
                            'block'
                        ) {

                            panel.style.display =
                                'none';


                            menusAbiertos =
                                menusAbiertos.filter(
                                    i =>
                                        i !== index
                                );

                        } else {

                            panel.style.display =
                                'block';


                            if (
                                !menusAbiertos.includes(
                                    index
                                )
                            ) {

                                menusAbiertos.push(
                                    index
                                );
                            }
                        }


                        localStorage.setItem(
                            'casaBarro_menus_abiertos',
                            JSON.stringify(
                                menusAbiertos
                            )
                        );
                    }
                );
            }
        );


        // 3. Validar sesión y permisos del usuario
        let usuarioActual = usuarioCasaBarroActual();
        const tokenActual = localStorage.getItem('casaBarro_token');

        if (
            !usuarioActual ||
            !tokenActual ||
            !ROLES_UI_CASA_BARRO.includes(usuarioActual.rol)
        ) {
            localStorage.removeItem('casaBarro_usuario');
            localStorage.removeItem('casaBarro_token');
            window.location.href = 'login.html';
            return;
        }

        try {
            const usuarioServidor =
                await refrescarRolDesdeServidorCasaBarro(usuarioActual);

            if (!usuarioServidor) {
                localStorage.removeItem('casaBarro_usuario');
                localStorage.removeItem('casaBarro_token');

                await Swal.fire({
                    icon: 'warning',
                    title: 'Sesión expirada',
                    text: 'Inicia sesión nuevamente para continuar.',
                    confirmButtonColor: '#3c4a45'
                });

                window.location.href = 'login.html';
                return;
            }

            usuarioActual = usuarioServidor;

        } catch (error) {
            console.warn('No se pudo refrescar el rol desde el servidor:', error);
        }

        aplicarVisibilidadPorRolCasaBarro(
            usuarioActual.rol,
            adminSidebarContainer
        );

        aplicarVisibilidadPorRolCasaBarro(
            usuarioActual.rol,
            document
        );

        const spanUsuario =
            document.getElementById('admin-user-name');

        if (spanUsuario) {
            spanUsuario.innerText =
                `Hola, ${usuarioActual.nombre.split(' ')[0]} · ${etiquetaRolCasaBarro(usuarioActual.rol)}`;
        }

        if (!puedeEntrarPaginaCasaBarro(usuarioActual.rol)) {
            await Swal.fire({
                icon: 'error',
                title: 'Acceso denegado',
                text: 'Tu rol no tiene permiso para entrar a esta sección.',
                confirmButtonColor: '#3c4a45'
            });

            window.location.href = 'admin.html';
            return;
        }
    }


    // ========================================================
    // 4. FUNCIONES GENERALES
    // ========================================================

    activarAlertas();

    await verificarSesionTienda();
    await sincronizarCarritoSesion();

    actualizarUI();

    renderizarCarrito();

    cargarResumenCheckout();
    iniciarCheckoutTienda();
    cargarPerfilTienda();
    cargarComercializacionTienda();
    cargarPromocionesPublicas();


    const btnCarritoNav =
        document.getElementById(
            'btn-carrito-nav'
        );


    if (btnCarritoNav) {

        btnCarritoNav.addEventListener(
            'click',
            () => {

                window.location.href =
                    'carrito.html';
            }
        );
    }


    // ========================================================
    // 5. CARGAR VISTAS SEGÚN LA PÁGINA
    // ========================================================


    // CRM
    if (
        document.getElementById(
            'tabla-clientes-crm'
        )
    ) {

        cargarClientesCRM();
    }


    // PERSONAL
    if (
        document.getElementById(
            'tabla-personal'
        )
    ) {

        cargarPersonal();
    }


    // PRODUCTOS
    if (
        document.getElementById(
            'tabla-productos-admin'
        )
    ) {

        cargarProductosAdmin();

        cargarProveedoresEnProductos();
    }


    // PROVEEDORES
    if (
        document.getElementById(
            'tabla-proveedores'
        )
    ) {

        cargarProveedores();
    }


    // INSUMOS
    if (
        document.getElementById(
            'tabla-insumos'
        )
    ) {

        cargarInsumos();

        cargarProveedoresEnInsumos();
    }


    // INVENTARIO
    if (
        document.getElementById(
            'tabla-inventario'
        )
    ) {

        cargarInventario();

        cargarMovimientosInventario();
    }


    // CATÁLOGO PÚBLICO
    if (
        window.location.pathname.includes(
            'catalogo.html'
        ) &&
        typeof cargarProductosBD ===
            'function'
    ) {

        cargarProductosBD();
    }


    // ACTIVIDAD
    if (
        document.getElementById(
            'timeline-actividad'
        )
    ) {

        cargarMiActividad();
    }


    // ========================================================
    // ERP
    // ========================================================


    // ÓRDENES DE CLIENTES
    if (
        document.getElementById(
            'tabla-ordenes-admin'
        )
    ) {

        cargarOrdenesAdmin();
    }


    // DASHBOARD ERP
    if (
        document.getElementById(
            'erp-resumen-panel'
        )
    ) {

        await cargarResumenERP();
    }


    // NIVEL DE IMPLEMENTACIÓN ERP
    if (
        document.getElementById(
            'erp-nivel-panel'
        )
    ) {

        await cargarNivelERP();
    }


    // NUEVA ORDEN ERP
    if(
        document.getElementById(
            'erp-nueva-orden'
        )
    ){
        await cargarNuevaOrdenERP();
    }

    // ROLES Y ACCESOS
    if(
        document.getElementById(
            'erp-roles-panel'
        )
    ){
        await cargarRolesERP();
    }

});

window.cerrarSesionAdmin = async function(e) {
    if (e) e.preventDefault();
    await cerrarSesionTienda('index.html');
}

window.intentarPublicar = function(tipo) {
    const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));
    if (!usuarioActual) {
        Swal.fire({ title: 'Atención', text: 'Debes iniciar sesión para publicar en el mercado', icon: 'warning', confirmButtonColor: '#3c4a45' }); return;
    }
    if (!usuarioActual.empresa) {
        Swal.fire({
            title: 'Información Incompleta', text: 'Para garantizar la seguridad de la comunidad, necesitas registrar el nombre de tu empresa en tu perfil antes de publicar.', icon: 'info', showCancelButton: true, confirmButtonText: 'Ir a mi Perfil', cancelButtonText: 'Cancelar', confirmButtonColor: '#3c4a45'
        }).then((result) => { if (result.isConfirmed) window.location.href = 'perfil.html'; }); return;
    }
    if (tipo === 'subasta') abrirFormularioSubasta(); else abrirFormularioArticulo();
}

window.abrirFormularioArticulo = function() {
    Swal.fire({
        title: 'Publicar Artículo',
        html: `<form style="display:flex; flex-direction:column; gap:12px; text-align:left; margin-top: 15px;"><input type="text" class="swal2-input" style="margin:5px 0 0 0; width:100%;" placeholder="Nombre del producto"><input type="number" class="swal2-input" style="margin:5px 0 0 0; width:100%;" placeholder="Precio MXN"></form>`,
        showCancelButton: true, confirmButtonText: 'Publicar', confirmButtonColor: '#3c4a45'
    }).then((result) => { if (result.isConfirmed) Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Datos actualizados', showConfirmButton: false, timer: 1500 }); });
}

window.abrirFormularioSubasta = function() {
    Swal.fire({
        title: 'Crear Subasta',
        html: `<form style="display:flex; flex-direction:column; gap:12px; text-align:left; margin-top: 15px;"><input type="text" class="swal2-input" style="margin:5px 0 0 0; width:100%;" placeholder="Nombre del artículo"><input type="number" class="swal2-input" style="margin:5px 0 0 0; width:100%;" placeholder="Precio inicial"></form>`,
        showCancelButton: true, confirmButtonText: 'Iniciar Subasta', confirmButtonColor: '#3c4a45'
    }).then((result) => { if (result.isConfirmed) Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Datos actualizados', showConfirmButton: false, timer: 1500 }); });
}


// MÓDULO CRM (CLIENTES) Y FILTROS MEJORADOS
window.cargarClientesCRM = async function() {
    try {
        const respuesta = await fetch('http://localhost:3000/api/clientes');
        const resultado = await respuesta.json();
        
        if (resultado.mensaje === "Éxito") {
            const tabla = document.getElementById('tabla-clientes-crm');
            if (!tabla) return;
            
            let htmlFilas = '';
            resultado.data.forEach(cliente => {
                let colorEtapa = cliente.etapa_crm === 'Activo' || cliente.etapa_crm === 'Frecuente' ? '#557268' : '#b7410e';
                const clienteData = JSON.stringify(cliente).replace(/'/g, "\\'").replace(/"/g, "&quot;");

                htmlFilas += `
                    <tr class="crm-row" data-nombre="${cliente.nombre.toLowerCase()}" data-correo="${cliente.correo.toLowerCase()}" data-etapa="${cliente.etapa_crm}" data-estado="${cliente.estado}" style="border-bottom: 1px solid #eae5db;">
                        <td style="padding: 10px;">${cliente.id}</td>
                        <td style="padding: 10px;"><strong>${cliente.nombre}</strong><br><small>${cliente.correo}</small></td>
                        <td style="padding: 10px;">${cliente.empresa || '<span style="color:#aaa;">Sin registro</span>'}</td>
                        <td style="padding: 10px;"><span style="background:${colorEtapa}; color:white; padding:3px 8px; border-radius:12px; font-size:0.8rem;">${cliente.etapa_crm}</span></td>
                        <td class="admin-actions" style="padding: 10px; display:flex; gap:5px; align-items:center;">
                            <div class="action-icons">
                                <button class="btn-minimal" title="Registrar Llamada" onclick="registrarContactoFijo(${cliente.id}, '${cliente.nombre}', 'Llamada')">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>
                                </button>
                                <button class="btn-minimal" title="Registrar Mensaje" onclick="registrarContactoFijo(${cliente.id}, '${cliente.nombre}', 'Mensaje')">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path></svg>
                                </button>
                                <button class="btn-minimal" title="Registrar Correo" onclick="registrarContactoFijo(${cliente.id}, '${cliente.nombre}', 'Correo')">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>
                                </button>
                            </div>
                            <button style="background:#557268;" onclick="window.location.href='admin-detalle.html?id=${cliente.id}'">Detalle</button>
                            <button onclick='editarClienteCRM(${clienteData})'>Editar</button>
                            <button style="background:#b7410e; color:white; border:none; padding:5px 10px; border-radius:5px; cursor:pointer;" onclick="eliminarClienteCRM(${cliente.id}, '${cliente.nombre}')">Eliminar</button>
                        </td>
                    </tr>
                `;
            });
            tabla.innerHTML = htmlFilas;
        }
    } catch (error) { console.error("Error al cargar CRM:", error); }
}

window.filtrarClientesCRM = function() {
    let input = document.getElementById('crm-search');
    let filtroEtapa = document.getElementById('crm-filter-etapa');
    let filtroEstado = document.getElementById('crm-filter-estado');
    
    if(!input) return;
    
    let texto = input.value.toLowerCase();
    let etapaSeleccionada = filtroEtapa ? filtroEtapa.value : 'todos';
    let estadoSeleccionado = filtroEstado ? filtroEstado.value : 'todos';

    let filas = document.querySelectorAll('.crm-row');
    filas.forEach(fila => {
        let nombre = fila.getAttribute('data-nombre');
        let correo = fila.getAttribute('data-correo');
        let etapa = fila.getAttribute('data-etapa'); 
        let estado = fila.getAttribute('data-estado');

        let coincideTexto = nombre.includes(texto) || correo.includes(texto);
        let coincideEtapa = etapaSeleccionada === 'todos' || etapa === etapaSeleccionada;
        let coincideEstado = estadoSeleccionado === 'todos' || estado === estadoSeleccionado;

        if (coincideTexto && coincideEtapa && coincideEstado) {
            fila.style.display = '';
        } else {
            fila.style.display = 'none';
        }
    });
}

window.editarClienteCRM = function(cliente) {
    Swal.fire({
        title: 'Editar Cliente / Etapa',
        html: `
            <form id="form-editar-cliente" style="display:flex; flex-direction:column; gap:12px; text-align:left; margin-top: 15px;">
                <label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Nombre:</label>
                <input type="text" id="edit-nombre" class="swal2-input" style="margin:0;" value="${cliente.nombre}">
                <label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Correo:</label>
                <input type="email" id="edit-correo" class="swal2-input" style="margin:0;" value="${cliente.correo}">
                <div style="display:flex; gap:15px;">
                    <div style="flex:1;"><label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Teléfono:</label><input type="text" id="edit-telefono" class="swal2-input" style="margin:0; width:100%;" value="${cliente.telefono || ''}"></div>
                    <div style="flex:1;"><label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Empresa:</label><input type="text" id="edit-empresa" class="swal2-input" style="margin:0; width:100%;" value="${cliente.empresa || ''}"></div>
                </div>
                <div style="display:flex; gap:15px;">
                    <div style="flex:1;">
                        <label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Etapa CRM:</label>
                        <select id="edit-etapa" class="swal2-select" style="margin:0; width:100%;">
                            <option value="Prospecto" ${cliente.etapa_crm === 'Prospecto' ? 'selected' : ''}>Prospecto</option>
                            <option value="Activo" ${cliente.etapa_crm === 'Activo' ? 'selected' : ''}>Activo</option>
                            <option value="Frecuente" ${cliente.etapa_crm === 'Frecuente' ? 'selected' : ''}>Frecuente</option>
                            <option value="Inactivo" ${cliente.etapa_crm === 'Inactivo' ? 'selected' : ''}>Inactivo</option>
                        </select>
                    </div>
                    <div style="flex:1;">
                        <label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Estado:</label>
                        <select id="edit-estado" class="swal2-select" style="margin:0; width:100%;">
                            <option value="activo" ${cliente.estado === 'activo' ? 'selected' : ''}>Activo</option>
                            <option value="inactivo" ${cliente.estado === 'inactivo' ? 'selected' : ''}>Inactivo</option>
                        </select>
                    </div>
                </div>
            </form>
        `,
        showCancelButton: true, confirmButtonText: 'Actualizar', cancelButtonText: 'Cancelar', confirmButtonColor: '#3c4a45', width: '550px',
        preConfirm: () => {
            return {
                nombre: document.getElementById('edit-nombre').value, correo: document.getElementById('edit-correo').value, telefono: document.getElementById('edit-telefono').value, empresa: document.getElementById('edit-empresa').value, etapa_crm: document.getElementById('edit-etapa').value, estado: document.getElementById('edit-estado').value
            }
        }
    }).then(async (result) => {
        if (result.isConfirmed) {
            try {
                const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));
                result.value.usuario_id = usuarioActual ? usuarioActual.id : null;

                const res = await fetch(`http://localhost:3000/api/clientes/${cliente.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(result.value)
                });

                if (res.ok) {
                    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Datos actualizados', showConfirmButton: false, timer: 2000 });
                    cargarClientesCRM();
                    if (document.getElementById('timeline-actividad')) cargarMiActividad();
                }
            } catch (error) {
                Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Sin conexión', showConfirmButton: false, timer: 3000 });
            }
        }
    });
}

window.eliminarClienteCRM = function(id, nombre) {
    Swal.fire({
        title: `¿Eliminar a ${nombre}?`,
        text: "Esta acción no se puede deshacer.",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#b7410e',
        cancelButtonColor: '#8a8a8a',
        confirmButtonText: 'Sí, eliminar',
        cancelButtonText: 'Cancelar'
    }).then(async (result) => {
        if (result.isConfirmed) {
            try {
                const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));

                const res = await fetch(`http://localhost:3000/api/clientes/${id}`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        usuario_id: usuarioActual ? usuarioActual.id : null
                    })
                });

                if (res.ok) {
                    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Cliente eliminado', showConfirmButton: false, timer: 2000 });
                    cargarClientesCRM();
                    if (document.getElementById('timeline-actividad')) cargarMiActividad();
                }
            } catch (e) {
                Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Error de conexión', showConfirmButton: false, timer: 3000 });
            }
        }
    });
}

window.registrarContactoFijo = function(clienteId, clienteNombre, tipo) {
    Swal.fire({
        title: `Interacción por ${tipo}`,
        text: `Registrar en historial de ${clienteNombre}`,
        html: `<textarea id="desc-contacto-fijo" class="swal2-textarea" placeholder="¿Cuáles fueron los acuerdos o temas clave?..." style="width:100%; height:80px;"></textarea>`,
        showCancelButton: true, confirmButtonText: 'Guardar', cancelButtonText: 'Cancelar', confirmButtonColor: '#3c4a45',
        preConfirm: () => { 
            const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));
            const usuarioId = usuarioActual ? usuarioActual.id : null;
            return { cliente_id: clienteId, usuario_id: usuarioId, tipo: tipo, descripcion: document.getElementById('desc-contacto-fijo').value } 
        }
    }).then(async (result) => {
        if (result.isConfirmed) {
            await fetch('http://localhost:3000/api/interacciones', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result.value) });
            Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Guardado en historial', showConfirmButton: false, timer: 2000 });
        }
    });
}

window.guardarNuevoCliente = async function(event) {
    event.preventDefault();
    const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));

    const data = {
        nombre: document.getElementById('crm-nombre').value,
        correo: document.getElementById('crm-correo').value,
        telefono: document.getElementById('crm-telefono').value,
        empresa: document.getElementById('crm-empresa').value,
        password: document.getElementById('crm-password').value,
        usuario_id: usuarioActual ? usuarioActual.id : null // Enviamos quién hace el registro
    };

    try {
        const res = await fetch('http://localhost:3000/api/clientes', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
        });
        if (res.ok) {
            Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Cliente agregado', showConfirmButton: false, timer: 2000 });
            document.getElementById('form-alta-cliente').reset();
            cargarClientesCRM(); 
            if(document.getElementById('timeline-actividad')) cargarMiActividad(); // Recargar línea de tiempo
        } else {
            const error = await res.json();
            Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: error.error || 'Error al guardar', showConfirmButton: false, timer: 3000 });
        }
    } catch (e) {
        Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Sin conexión', showConfirmButton: false, timer: 3000 });
    }
}

// MÓDULO GESTIÓN DE PERSONAL (CRUD)
window.cargarPersonal = async function() {
    try {
        const respuesta = await fetch('http://localhost:3000/api/personal');
        const resultado = await respuesta.json();
        const tabla = document.getElementById('tabla-personal');
        if (!tabla) return;
        
        let htmlFilas = '';
        resultado.data.forEach(emp => {
            let badgeColor = emp.rol === 'admin' ? '#b7410e' : emp.rol === 'logistica' ? '#d9822b' : emp.rol === 'soporte' ? '#4a6fa5' : '#557268';
            const empData = JSON.stringify(emp).replace(/'/g, "\\'").replace(/"/g, "&quot;");

            htmlFilas += `
                <tr class="personal-row" data-nombre="${emp.nombre.toLowerCase()}" data-correo="${emp.correo.toLowerCase()}" style="border-bottom: 1px solid #eae5db;">
                    <td style="padding: 10px;">${emp.id}</td>
                    <td style="padding: 10px;"><strong>${emp.nombre}</strong><br><small>${emp.correo}</small></td>
                    <td style="padding: 10px;"><span style="background:${badgeColor}; color:white; padding:3px 8px; border-radius:12px; font-size:0.8rem; text-transform:uppercase;">${emp.rol}</span></td>
                    <td class="admin-actions" style="padding: 10px; display:flex; gap:5px; align-items:center;">
                        <button style="background:#557268;" onclick="window.location.href='admin-detalle-personal.html?id=${emp.id}'">Detalle</button>
                        <button onclick='editarPersonal(${empData})'>Editar</button>
                        <button style="background:#b7410e; color:white; border:none; padding:5px 10px; border-radius:5px; cursor:pointer;" onclick="eliminarPersonal(${emp.id}, '${emp.nombre}')">Eliminar</button>
                    </td>
                </tr>`;
        });
        tabla.innerHTML = htmlFilas;
    } catch (e) { console.error(e); }
}

window.filtrarPersonal = function() {
    let input = document.getElementById('personal-search');
    if(!input) return;
    let texto = input.value.toLowerCase();
    let filas = document.querySelectorAll('.personal-row');
    filas.forEach(fila => {
        let nombre = fila.getAttribute('data-nombre');
        let correo = fila.getAttribute('data-correo');
        if (nombre.includes(texto) || correo.includes(texto)) fila.style.display = ''; else fila.style.display = 'none';
    });
}

window.guardarPersonal = async function(event) {
    event.preventDefault();

    const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));

    const data = {
        nombre: document.getElementById('emp-nombre').value,
        correo: document.getElementById('emp-correo').value,
        password: document.getElementById('emp-pass').value,
        rol: document.getElementById('emp-rol').value,
        telefono: document.getElementById('emp-telefono').value,
        usuario_id_actor: usuarioActual ? usuarioActual.id : null
    };

    try {
        const res = await fetch('http://localhost:3000/api/personal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        const resultado = await res.json();

        if (res.ok) {
            Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Empleado Registrado', showConfirmButton: false, timer: 2000 });
            document.getElementById('form-alta-personal').reset();
            cargarPersonal();
            if (document.getElementById('timeline-actividad')) cargarMiActividad();
        } else {
            Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: resultado.error || 'Error al registrar', showConfirmButton: false, timer: 3000 });
        }
    } catch (error) {
        Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Error de conexión', showConfirmButton: false, timer: 3000 });
    }
}

window.editarPersonal = function(emp) {
    Swal.fire({
        title: 'Editar Empleado',
        html: `
            <form id="form-editar-emp" style="display:flex; flex-direction:column; gap:12px; text-align:left; margin-top: 15px;">
                <label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Nombre:</label>
                <input type="text" id="edit-emp-nombre" class="swal2-input" style="margin:0;" value="${emp.nombre}">
                <label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Correo:</label>
                <input type="email" id="edit-emp-correo" class="swal2-input" style="margin:0;" value="${emp.correo}">
                <label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Teléfono:</label>
                <input type="text" id="edit-emp-tel" class="swal2-input" style="margin:0;" value="${emp.telefono || ''}">
                <label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Contraseña:</label>
                <input type="text" id="edit-emp-pass" class="swal2-input" style="margin:0;" placeholder="Nueva contraseña">
                <label style="font-size:0.85rem; font-weight:bold; color:var(--verde-logo);">Rol:</label>
                <select id="edit-emp-rol" class="swal2-select" style="margin:0; width:100%;">
                    <option value="vendedor" ${emp.rol === 'vendedor' ? 'selected' : ''}>Vendedor</option>
                    <option value="logistica" ${emp.rol === 'logistica' ? 'selected' : ''}>Logística</option>
                    <option value="soporte" ${emp.rol === 'soporte' ? 'selected' : ''}>Soporte</option>
                    <option value="admin" ${emp.rol === 'admin' ? 'selected' : ''}>Administrador Maestro</option>
                </select>
            </form>
        `,
        showCancelButton: true, confirmButtonText: 'Actualizar', cancelButtonText: 'Cancelar', confirmButtonColor: '#3c4a45', width: '500px',
        preConfirm: () => {
            return {
                nombre: document.getElementById('edit-emp-nombre').value,
                correo: document.getElementById('edit-emp-correo').value,
                telefono: document.getElementById('edit-emp-tel').value,
                password: document.getElementById('edit-emp-pass').value,
                rol: document.getElementById('edit-emp-rol').value
            }
        }
    }).then(async (result) => {
        if (result.isConfirmed) {
            try {
                const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));
                result.value.usuario_id_actor = usuarioActual ? usuarioActual.id : null;

                const res = await fetch(`http://localhost:3000/api/usuarios/${emp.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(result.value)
                });

                const respuesta = await res.json();

                if (res.ok) {
                    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Empleado actualizado', showConfirmButton: false, timer: 2000 });
                    cargarPersonal();
                } else {
                    Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: respuesta.error || 'No se pudo actualizar', showConfirmButton: false, timer: 3000 });
                }
            } catch (e) {
                Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Error de conexión', showConfirmButton: false, timer: 3000 });
            }
        }
    });
}

window.eliminarPersonal = function(id, nombre) {
    Swal.fire({
        title: `¿Eliminar al empleado ${nombre}?`,
        text: "Perderá el acceso al panel administrativo.",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#b7410e',
        cancelButtonColor: '#8a8a8a',
        confirmButtonText: 'Sí, eliminar',
        cancelButtonText: 'Cancelar'
    }).then(async (result) => {
        if (result.isConfirmed) {
            try {
                const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));

                const res = await fetch(`http://localhost:3000/api/usuarios/${id}`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        usuario_id_actor: usuarioActual ? usuarioActual.id : null
                    })
                });

                const respuesta = await res.json();

                if (res.ok) {
                    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Empleado eliminado', showConfirmButton: false, timer: 2000 });
                    cargarPersonal();
                } else {
                    Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: respuesta.error || 'No se pudo eliminar', showConfirmButton: false, timer: 3000 });
                }
            } catch (e) {
                Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Error de conexión', showConfirmButton: false, timer: 3000 });
            }
        }
    });
}

// ============================================================
// CAPTCHA · CLOUDFLARE TURNSTILE
// La llave pública se pide al servidor (/api/config/captcha) y el
// script de Cloudflare se carga una sola vez, solo en las pantallas
// que lo usan. Cada formulario envía el token como captcha_token.
// ============================================================
let configCaptchaTienda = null;
let promesaScriptTurnstile = null;

async function obtenerConfigCaptchaTienda() {
    if (configCaptchaTienda) return configCaptchaTienda;

    try {
        const respuesta = await fetch(`${API_TIENDA_BASE}/config/captcha`, { cache: 'no-store' });
        configCaptchaTienda = respuesta.ok ? await respuesta.json() : { habilitado: false };
    } catch (error) {
        configCaptchaTienda = { habilitado: false };
    }

    return configCaptchaTienda;
}

function cargarScriptTurnstileTienda() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (promesaScriptTurnstile) return promesaScriptTurnstile;

    promesaScriptTurnstile = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.onload = () => resolve(window.turnstile);
        script.onerror = () => {
            promesaScriptTurnstile = null;
            reject(new Error('No se pudo cargar la verificación de seguridad. Revisa tu conexión.'));
        };
        document.head.appendChild(script);
    });

    return promesaScriptTurnstile;
}

// Dibuja el CAPTCHA dentro del contenedor y devuelve un control { token(), reiniciar() }
async function renderizarCaptchaTienda(contenedor) {
    const sinCaptcha = { token: () => '', reiniciar: () => {}, activo: false };
    if (!contenedor) return sinCaptcha;

    const config = await obtenerConfigCaptchaTienda();

    if (!config.habilitado || !config.site_key) {
        contenedor.hidden = true;
        return sinCaptcha;
    }

    try {
        const turnstile = await cargarScriptTurnstileTienda();
        contenedor.hidden = false;
        contenedor.innerHTML = '';

        const widgetId = turnstile.render(contenedor, {
            sitekey: config.site_key,
            language: 'es',
            theme: 'light'
        });

        return {
            activo: true,
            token: () => turnstile.getResponse(widgetId) || '',
            reiniciar: () => { try { turnstile.reset(widgetId); } catch (error) { /* sin acción */ } }
        };
    } catch (error) {
        contenedor.hidden = false;
        contenedor.textContent = error.message;
        contenedor.classList.add('captcha-error');
        return { ...sinCaptcha, activo: true };
    }
}

// Exige el token antes de enviar; muestra aviso si falta
function tokenCaptchaObligatorioTienda(captcha, enModal = false) {
    if (!captcha || !captcha.activo) return '';

    const token = captcha.token();

    if (!token) {
        const mensaje = 'Completa la verificación de seguridad (CAPTCHA).';
        if (enModal) Swal.showValidationMessage(mensaje);
        else Swal.fire({ icon: 'warning', title: 'Verificación pendiente', text: mensaje, confirmButtonColor: '#3c4a45' });
        return null;
    }

    return token;
}

const captchasFormularioTienda = {};

async function iniciarCaptchasFormulariosTienda() {
    for (const [formularioId, contenedorId] of [['form-login', 'captcha-login'], ['form-registro', 'captcha-registro']]) {
        if (document.getElementById(formularioId)) {
            captchasFormularioTienda[formularioId] = await renderizarCaptchaTienda(document.getElementById(contenedorId));
        }
    }
}

// MÓDULO AUTENTICACIÓN
window.iniciarSesion = async function(event) {
    event.preventDefault();
    const correoInput = document.getElementById('login-correo');
    const passwordInput = document.getElementById('login-password');
    if(!correoInput || !passwordInput) return;

    const captcha = captchasFormularioTienda['form-login'];
    const captchaToken = tokenCaptchaObligatorioTienda(captcha);
    if (captchaToken === null) return;

    const boton = event.target.querySelector('button[type="submit"]');
    if (boton) boton.disabled = true;

    try {
        const respuesta = await fetch(`${API_TIENDA_BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ correo: correoInput.value, password: passwordInput.value, captcha_token: captchaToken }) });
        const resultado = await respuesta.json();

        if (respuesta.ok && resultado.mensaje === "Éxito") {
            localStorage.setItem('casaBarro_usuario', JSON.stringify(resultado.usuario));
            localStorage.setItem('casaBarro_token', resultado.token || '');
            Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Sesión iniciada', showConfirmButton: false, timer: 1500 }).then(() => {
                const rol = resultado.usuario.rol;
                const esPersonalCasaBarro = ROLES_UI_CASA_BARRO.includes(rol);
                const volverA = localStorage.getItem('casaBarro_volver');
                localStorage.removeItem('casaBarro_volver');
                const destinosPermitidos = ['pago.html', 'carrito.html', 'monedero.html'];
                // Soporte entra directo a su panel de tickets
                const destinoPersonal = rol === 'soporte' ? 'admin-tickets.html' : 'admin.html';
                window.location.href = esPersonalCasaBarro ? destinoPersonal : (destinosPermitidos.includes(volverA) ? volverA : 'perfil.html');
            });
        } else {
            if (captcha) captcha.reiniciar();
            Swal.fire({
                icon: respuesta.status === 429 ? 'warning' : 'error',
                title: respuesta.status === 429 ? 'Demasiados intentos' : 'No se pudo iniciar sesión',
                text: resultado.error || 'Credenciales inválidas',
                confirmButtonColor: '#3c4a45'
            });
        }
    } catch (error) {
        if (captcha) captcha.reiniciar();
        Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Sin conexión', showConfirmButton: false, timer: 2500 });
    } finally {
        if (boton) boton.disabled = false;
    }
}

window.registrarUsuario = async function(event) {
    event.preventDefault();
    const inputs = event.target.querySelectorAll('input');
    const datos = {
        nombre: inputs[0] ? inputs[0].value.trim() : '',
        correo: inputs[1] ? inputs[1].value.trim() : '',
        password: inputs[2] ? inputs[2].value : '',
        empresa: document.getElementById('reg-empresa') ? document.getElementById('reg-empresa').value.trim() : ''
    };

    const problema = validarRegistroLocalTienda(datos);
    if (problema) {
        return Swal.fire({ icon: 'warning', title: 'Revisa tus datos', text: problema, confirmButtonColor: '#3c4a45' });
    }

    const captcha = captchasFormularioTienda['form-registro'];
    const captchaToken = tokenCaptchaObligatorioTienda(captcha);
    if (captchaToken === null) return;
    datos.captcha_token = captchaToken;

    const boton = event.target.querySelector('button[type="submit"]');
    if (boton) boton.disabled = true;

    try {
        const respuesta = await fetch(`${API_TIENDA_BASE}/auth/registro`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
        const resultado = await respuesta.json().catch(() => ({}));

        if (respuesta.ok) {
            await Swal.fire({ icon: 'success', title: '¡Cuenta creada!', text: 'Ya puedes iniciar sesión con tu correo y contraseña. Te enviamos un correo de bienvenida.', confirmButtonColor: '#3c4a45' });
            window.location.href = 'login.html';
        } else {
            if (captcha) captcha.reiniciar();
            Swal.fire({ icon: respuesta.status === 429 ? 'warning' : 'error', title: 'No se pudo crear la cuenta', text: resultado.error || 'Intenta de nuevo.', confirmButtonColor: '#3c4a45' });
        }
    } catch (e) {
        if (captcha) captcha.reiniciar();
        Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Sin conexión', showConfirmButton: false, timer: 3000 });
    } finally {
        if (boton) boton.disabled = false;
    }
}

// ============================================================
// RECUPERACIÓN DE CONTRASEÑA
// 1) login.html → "¿Olvidaste tu contraseña?" abre el formulario con CAPTCHA
// 2) El correo trae restablecer.html?token=... para guardar la nueva contraseña
// ============================================================
window.abrirRecuperacionPassword = async function(evento) {
    if (evento) evento.preventDefault();

    let captcha = null;
    const correoLogin = document.getElementById('login-correo')?.value.trim() || '';

    const resultado = await Swal.fire({
        title: 'Recuperar contraseña',
        html: `<div class="recuperar-modal">
            <p class="recuperar-texto">Escribe el correo de tu cuenta y te enviaremos un enlace para crear una nueva contraseña.</p>
            <input type="email" id="recuperar-correo" class="swal2-input recuperar-input" placeholder="Correo electrónico" maxlength="120" autocomplete="email" value="${escaparHtmlSCM(correoLogin)}">
            <div id="captcha-recuperar" class="captcha-contenedor captcha-modal"></div>
        </div>`,
        showCancelButton: true,
        confirmButtonText: 'Enviar enlace',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#3c4a45',
        showLoaderOnConfirm: true,
        didOpen: async () => {
            captcha = await renderizarCaptchaTienda(document.getElementById('captcha-recuperar'));
        },
        preConfirm: async () => {
            const correo = document.getElementById('recuperar-correo').value.trim();

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo)) {
                Swal.showValidationMessage('Escribe un correo electrónico válido.');
                return false;
            }

            const captchaToken = tokenCaptchaObligatorioTienda(captcha, true);
            if (captchaToken === null) return false;

            try {
                const respuesta = await fetch(`${API_TIENDA_BASE}/auth/recuperar`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ correo, captcha_token: captchaToken })
                });
                const datos = await respuesta.json().catch(() => ({}));

                if (!respuesta.ok) throw new Error(datos.error || 'No se pudo enviar el enlace.');
                return datos;
            } catch (error) {
                if (captcha) captcha.reiniciar();
                Swal.showValidationMessage(error.message === 'Failed to fetch' ? 'Sin conexión con el servidor.' : error.message);
                return false;
            }
        }
    });

    if (resultado.isConfirmed && resultado.value) {
        Swal.fire({ icon: 'success', title: 'Revisa tu correo', text: resultado.value.mensaje, confirmButtonColor: '#3c4a45' });
    }
};

async function iniciarRestablecerPasswordTienda() {
    const formulario = document.getElementById('form-restablecer');
    if (!formulario) return;

    const estado = document.getElementById('restablecer-estado');
    const token = new URLSearchParams(window.location.search).get('token') || '';

    const mostrarEnlaceInvalido = mensaje => {
        formulario.hidden = true;
        estado.hidden = false;
        estado.classList.add('restablecer-estado-error');
        estado.textContent = mensaje;
        document.getElementById('restablecer-solicitar').hidden = false;
    };

    // El token no se queda visible en la barra de direcciones ni en el historial
    window.history.replaceState(null, '', window.location.pathname);

    if (!/^[a-f0-9]{64}$/.test(token)) {
        return mostrarEnlaceInvalido('El enlace no es válido. Solicita uno nuevo desde "¿Olvidaste tu contraseña?".');
    }

    try {
        const respuesta = await fetch(`${API_TIENDA_BASE}/auth/recuperar/validar?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
        const datos = await respuesta.json().catch(() => ({}));
        if (!respuesta.ok) return mostrarEnlaceInvalido(datos.error || 'El enlace no es válido o ya expiró.');
    } catch (error) {
        return mostrarEnlaceInvalido('Sin conexión con el servidor. Intenta de nuevo en un momento.');
    }

    estado.hidden = true;
    formulario.hidden = false;

    formulario.addEventListener('submit', async evento => {
        evento.preventDefault();

        const password = document.getElementById('restablecer-password').value;
        const confirmacion = document.getElementById('restablecer-confirmar').value;
        const problema = validarPasswordLocalTienda(password);

        if (problema) {
            return Swal.fire({ icon: 'warning', title: 'Contraseña no válida', text: problema, confirmButtonColor: '#3c4a45' });
        }
        if (password !== confirmacion) {
            return Swal.fire({ icon: 'warning', title: 'Revisa tu contraseña', text: 'Las contraseñas no coinciden.', confirmButtonColor: '#3c4a45' });
        }

        const boton = formulario.querySelector('button[type="submit"]');
        boton.disabled = true;

        try {
            const respuesta = await fetch(`${API_TIENDA_BASE}/auth/restablecer`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token, password, password_confirmacion: confirmacion })
            });
            const datos = await respuesta.json().catch(() => ({}));

            if (!respuesta.ok) {
                boton.disabled = false;
                return Swal.fire({ icon: 'error', title: 'No se pudo cambiar la contraseña', text: datos.error || 'Intenta de nuevo.', confirmButtonColor: '#3c4a45' });
            }

            // Cualquier sesión local anterior ya no es válida
            localStorage.removeItem('casaBarro_token');
            localStorage.removeItem('casaBarro_usuario');

            await Swal.fire({ icon: 'success', title: '¡Contraseña actualizada!', text: datos.mensaje, confirmButtonColor: '#3c4a45' });
            window.location.href = 'login.html';
        } catch (error) {
            boton.disabled = false;
            Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Sin conexión', showConfirmButton: false, timer: 2500 });
        }
    });
}

window.guardarConfiguracion = async function(event) {
    event.preventDefault();
    const userLogueado = JSON.parse(localStorage.getItem('casaBarro_usuario'));
    if (!userLogueado) return;

    const nuevaPassword = document.getElementById('conf-pass') ? document.getElementById('conf-pass').value : '';
    const passwordActual = document.getElementById('conf-pass-actual') ? document.getElementById('conf-pass-actual').value : '';

    const nuevaData = {
        nombre: document.getElementById('conf-nombre').value.trim(),
        correo: document.getElementById('conf-correo').value.trim(),
        telefono: document.getElementById('conf-telefono').value.trim()
    };

    if (nuevaPassword) {
        const problema = validarPasswordLocalTienda(nuevaPassword);
        if (problema) return Swal.fire({ icon: 'warning', title: 'Contraseña no válida', text: problema, confirmButtonColor: '#3c4a45' });
        if (!passwordActual) return Swal.fire({ icon: 'warning', title: 'Falta tu contraseña actual', text: 'Escríbela para poder cambiar la contraseña.', confirmButtonColor: '#3c4a45' });

        nuevaData.password = nuevaPassword;
        nuevaData.password_actual = passwordActual;
    }

    try {
        const res = await fetch(`${API_TIENDA_BASE}/usuarios/${userLogueado.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(nuevaData) });
        const datos = await res.json().catch(() => ({}));

        if (res.ok) {
            userLogueado.nombre = nuevaData.nombre; userLogueado.correo = nuevaData.correo; userLogueado.telefono = nuevaData.telefono;
            delete userLogueado.password;
            localStorage.setItem('casaBarro_usuario', JSON.stringify(userLogueado));
            if (document.getElementById('admin-user-name')) document.getElementById('admin-user-name').innerText = `Hola, ${nuevaData.nombre.split(' ')[0]} ♡`;
            if (document.getElementById('conf-pass')) document.getElementById('conf-pass').value = '';
            if (document.getElementById('conf-pass-actual')) document.getElementById('conf-pass-actual').value = '';

            Swal.fire(nuevaPassword
                ? { icon: 'success', title: 'Contraseña actualizada', text: 'Por seguridad cerramos tus otras sesiones abiertas.', confirmButtonColor: '#3c4a45' }
                : { toast: true, position: 'top-end', icon: 'success', title: 'Datos actualizados', showConfirmButton: false, timer: 2000 });
        } else {
            Swal.fire({ icon: 'error', title: 'No se pudo guardar', text: datos.error || 'Intenta de nuevo.', confirmButtonColor: '#3c4a45' });
        }
    } catch(e) { Swal.fire({ toast: true, position: 'top-end', icon: 'error', title: 'Sin conexión', showConfirmButton: false, timer: 3000 }); }
}

// MI ACTIVIDAD: BITÁCORA GENERAL DEL SISTEMA
window.cargarMiActividad = async function() {
    const usuarioActual = JSON.parse(localStorage.getItem('casaBarro_usuario'));
    if (!usuarioActual) return;

    const contenedor = document.getElementById('timeline-actividad');
    if (!contenedor) return;

    contenedor.innerHTML = '<p style="color:#777; text-align:center; padding:20px;">Cargando actividad...</p>';

    try {
        const res = await fetch(`http://localhost:3000/api/mis-actividades/${usuarioActual.id}`);
        const resultado = await res.json();

        if (!res.ok) {
            throw new Error(resultado.error || 'No se pudo cargar la actividad');
        }

        if (!resultado.data || resultado.data.length === 0) {
            contenedor.innerHTML = `
                <div style="text-align:center; padding:40px 20px; color:#777;">
                    <h3 style="color:var(--verde-logo); margin-bottom:8px;">Sin actividad registrada</h3>
                    <p>Tus altas, ediciones, bajas y demás movimientos aparecerán aquí.</p>
                </div>
            `;
            return;
        }

        const configuracion = {
            ALTA:       { icono: '+', color: '#198754' },
            EDICION:    { icono: '✎', color: '#d39e00' },
            BAJA:       { icono: '−', color: '#b7410e' },
            CRM:        { icono: '☎', color: '#2980b9' },
            SESION:     { icono: '↪', color: '#6c757d' },
            PEDIDO:     { icono: '▣', color: '#6f42c1' },
            INVENTARIO: { icono: '▤', color: '#17a2b8' },
            LOGISTICA:  { icono: '➜', color: '#d9822b' }
        };

        let html = '';

        resultado.data.forEach(act => {
            const estilo = configuracion[act.accion] || { icono: '•', color: '#557268' };

            let fechaTexto = '';
            if (act.fecha) {
                // SQLite guarda CURRENT_TIMESTAMP en UTC.
                const fechaISO = act.fecha.includes('T') ? act.fecha : act.fecha.replace(' ', 'T') + 'Z';
                const fecha = new Date(fechaISO);

                if (!Number.isNaN(fecha.getTime())) {
                    fechaTexto = fecha.toLocaleString('es-MX', {
                        dateStyle: 'medium',
                        timeStyle: 'short'
                    });
                }
            }

            const rolTexto = act.rol === 'admin'
                ? 'Administrador'
                : act.rol === 'vendedor'
                    ? 'Vendedor'
                    : act.rol === 'logistica'
                        ? 'Logística'
                        : act.rol === 'soporte'
                            ? 'Soporte'
                            : act.rol;

            html += `
                <div class="actividad-item"
                     data-accion="${act.accion}"
                     data-modulo="${act.modulo}"
                     style="display:flex; gap:16px; align-items:flex-start;">

                    <div style="
                        width:42px;
                        height:42px;
                        min-width:42px;
                        border-radius:50%;
                        background:${estilo.color};
                        color:white;
                        display:flex;
                        justify-content:center;
                        align-items:center;
                        font-size:1.15rem;
                        font-weight:bold;
                        box-shadow:0 3px 8px rgba(0,0,0,0.12);">
                        ${estilo.icono}
                    </div>

                    <div style="
                        flex:1;
                        background:white;
                        border:1px solid #eae5db;
                        padding:16px 18px;
                        border-radius:12px;
                        box-shadow:0 2px 8px rgba(0,0,0,0.03);">

                        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:9px;">
                            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                                <span style="background:${estilo.color}; color:white; padding:4px 10px; border-radius:14px; font-size:0.75rem; font-weight:bold;">
                                    ${act.accion}
                                </span>
                                <strong style="color:var(--verde-logo);">${act.modulo}</strong>
                                <span style="color:#888; font-size:0.82rem;">${rolTexto || ''}</span>
                            </div>

                            <span style="color:#999; font-size:0.82rem;">${fechaTexto}</span>
                        </div>

                        <p style="margin:0; color:#444; line-height:1.5; font-size:0.95rem;">
                            ${act.descripcion}
                        </p>
                    </div>
                </div>
            `;
        });

        contenedor.innerHTML = html;
        filtrarMiActividad();

    } catch (error) {
        console.error('Error cargando actividad:', error);
        contenedor.innerHTML = `
            <p style="color:#b7410e; text-align:center; padding:25px;">
                No fue posible cargar la actividad.
            </p>
        `;
    }
}

window.filtrarMiActividad = function() {
    const filtro = document.getElementById('actividad-filtro');
    const modulo = document.getElementById('actividad-modulo');
    const texto = document.getElementById('actividad-busqueda');

    const accionSeleccionada = filtro ? filtro.value : 'todos';
    const moduloSeleccionado = modulo ? modulo.value : 'todos';
    const busqueda = texto ? texto.value.toLowerCase().trim() : '';

    document.querySelectorAll('.actividad-item').forEach(item => {
        const accion = item.dataset.accion || '';
        const moduloItem = item.dataset.modulo || '';
        const contenido = item.innerText.toLowerCase();

        const coincideAccion = accionSeleccionada === 'todos' || accion === accionSeleccionada;
        const coincideModulo = moduloSeleccionado === 'todos' || moduloItem === moduloSeleccionado;
        const coincideTexto = !busqueda || contenido.includes(busqueda);

        item.style.display = (coincideAccion && coincideModulo && coincideTexto) ? 'flex' : 'none';
    });
}

// ============================================================
// SCM: LOGÍSTICA, PUSH/PULL Y PEDIDOS A PROVEEDORES
// ============================================================

let scmSugerencias = [];
let scmPedidos = [];

function usuarioSCM() {
    try {
        return JSON.parse(localStorage.getItem('casaBarro_usuario') || 'null');
    } catch (_) {
        return null;
    }
}

function escaparHtmlLogistica(valor) {
    return String(valor ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function formatearFechaLogistica(valor) {
    if (!valor) return '—';
    const texto = String(valor);
    const fechaISO = texto.includes('T') ? texto : texto.replace(' ', 'T') + 'Z';
    const fecha = new Date(fechaISO);
    return Number.isNaN(fecha.getTime()) ? valor : fecha.toLocaleString('es-MX');
}

async function apiLogistica(ruta, opciones = {}) {
    const respuesta = await fetch(ruta, {
        cache: 'no-store',
        ...opciones,
        headers: {
            'Content-Type': 'application/json',
            ...(opciones.headers || {})
        }
    });

    let datos = {};
    try { datos = await respuesta.json(); } catch (_) {}

    if (!respuesta.ok) {
        const error = new Error(datos.error || `Error HTTP ${respuesta.status}`);
        error.status = respuesta.status;
        error.data = datos;
        throw error;
    }

    return datos;
}

function badgeEstrategiaLogistica(estrategia){
    const valor=String(estrategia||'').toUpperCase();

    if(!['PUSH','PULL'].includes(valor)){
        return escaparHtmlLogistica(valor||'—');
    }

    const color=valor==='PUSH'
        ?'#6f42c1'
        :'#2980b9';

    return `
        <span style="
            display:inline-block;
            background:${color};
            color:white;
            padding:3px 8px;
            border-radius:12px;
            font-size:.8rem;
            font-weight:bold;
        ">
            ${valor}
        </span>
    `;
}

function badgePedidoLogistica(estado) {
    const nombres = {
        pendiente: 'Pendiente',
        enviado: 'Enviado',
        parcial: 'Parcial',
        recibido: 'Recibido',
        cancelado: 'Cancelado'
    };

    const fondos = {
        pendiente: '#fff3cd',
        enviado: '#dbeafe',
        parcial: '#fde68a',
        recibido: '#dcfce7',
        cancelado: '#fee2e2'
    };

    return `<span style="display:inline-block;padding:5px 10px;border-radius:16px;background:${fondos[estado] || '#eee'};font-weight:700;font-size:.82rem;">${nombres[estado] || escaparHtmlLogistica(estado)}</span>`;
}

window.cargarLogisticaSCM = async function() {
    const error = document.getElementById('logistica-error');
    if (error) error.textContent = '';

    try {
        const [sugerenciasR, pedidosR, resumenR] = await Promise.all([
            apiLogistica('/api/scm/sugerencias'),
            apiLogistica('/api/scm/pedidos'),
            apiLogistica('/api/scm/resumen')
        ]);

        scmSugerencias = sugerenciasR.data || [];
        scmPedidos = pedidosR.data || [];

        const focoGuardado = localStorage.getItem('casaBarro_logistica_insumo');
        if (focoGuardado) {
            try {
                const foco = JSON.parse(focoGuardado);
                const encontrado = scmSugerencias.find(i => Number(i.insumo_id) === Number(foco.id));
                const buscador = document.getElementById('logistica-buscar-insumo');
                const filtro = document.getElementById('logistica-filtro-sugerencia');
                if (buscador && encontrado) buscador.value = encontrado.insumo_nombre || foco.nombre || '';
                if (filtro) filtro.value = 'todos';
            } catch (_) {}
            localStorage.removeItem('casaBarro_logistica_insumo');
        }

        renderResumenLogistica(resumenR.data || {});
        renderSugerenciasLogistica();
        renderPedidosLogistica();

        const ultima = document.getElementById('logistica-actualizado');
        if (ultima) ultima.textContent = 'Actualizado: ' + new Date().toLocaleString('es-MX');
    } catch (e) {
        console.error('Error cargando logística SCM:', e);
        if (error) error.textContent = 'No se pudieron cargar los datos: ' + e.message;
    }
};

function renderResumenLogistica(r) {
    const valores = {
        'logistica-k-sugerencias': r.sugerencias_reposicion ?? 0,
        'logistica-k-pendientes': r.pedidos_pendientes ?? 0,
        'logistica-k-transito': Number(r.pedidos_enviados || 0) + Number(r.pedidos_parciales || 0),
        'logistica-k-recibidos': r.recibidos_hoy ?? 0
    };

    Object.entries(valores).forEach(([id, valor]) => {
        const elemento = document.getElementById(id);
        if (elemento) elemento.textContent = valor;
    });
}

window.filtrarSugerenciasLogistica = function() {
    renderSugerenciasLogistica();
};

function renderSugerenciasLogistica() {
    const tbody = document.getElementById('logistica-tabla-sugerencias');
    if (!tbody) return;

    const texto = (document.getElementById('logistica-buscar-insumo')?.value || '').trim().toLowerCase();
    const filtro = document.getElementById('logistica-filtro-sugerencia')?.value || 'todos';

    const filas = scmSugerencias.filter(i => {
        const buscar = `${i.insumo_nombre || ''} ${i.proveedor_nombre || ''}`.toLowerCase();
        const coincideTexto = !texto || buscar.includes(texto);
        let coincideFiltro = true;

        if (filtro === 'reponer') coincideFiltro = !!i.necesita_reposicion;
        if (filtro === 'configurar') coincideFiltro = !!i.configuracion_pendiente;
        if (filtro === 'PUSH' || filtro === 'PULL') coincideFiltro = i.estrategia_reposicion === filtro;

        return coincideTexto && coincideFiltro;
    });

    if (!filas.length) {
        tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:25px;color:#777;">No hay insumos que coincidan con el filtro.</td></tr>`;
        return;
    }

    tbody.innerHTML = filas.map(i => {
        let estado;

        if (i.necesita_reposicion) {
            estado = `<span style="color:#b7410e;font-weight:700;">Reponer</span>`;
        } else if (i.configuracion_pendiente) {
            estado = `<span style="color:#9a6700;font-weight:700;">Configurar</span>`;
        } else {
            estado = `<span style="color:#2f6b46;font-weight:700;">Correcto</span>`;
        }
        
        return `
            <tr>
                <td><strong>${escaparHtmlLogistica(i.insumo_nombre)}</strong></td>
                <td>${escaparHtmlLogistica(i.proveedor_nombre || 'Sin proveedor')}</td>
                <td>${badgeEstrategiaLogistica(i.estrategia_reposicion)}</td>
                <td>${Number(i.stock_actual)}</td>
                <td>${Number(i.stock_minimo)}</td>
                <td>${Number(i.consumo_30d)}</td>
                <td>${Number(i.dias_cobertura)} días</td>
                <td>${Number(i.cantidad_sugerida)}</td>
                <td title="${escaparHtmlLogistica(i.motivo_sugerencia)}">${estado}</td>
                <td>
                    <div class="acciones-logistica-botones">
                        <button
                            class="btn-configurar-scm"
                            onclick="configurarReposicionInsumo(${i.insumo_id})"
                        >
                            Configurar
                        </button>
                        ${
                            i.estrategia_reposicion === 'PUSH'
                                ? `
                                    <span class="badge-auto-push">
                                        Automático
                                    </span>
                                `
                                : `
                                    <button
                                        class="btn-pedido-scm"
                                        onclick="crearPedidoReposicion(${i.insumo_id})"
                                        ${!i.proveedor_id ? 'disabled' : ''}
                                    >
                                        Pedido
                                    </button>
                                `
                        }
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

window.configurarReposicionInsumo = async function(insumoId) {
    const i = scmSugerencias.find(x => Number(x.insumo_id) === Number(insumoId));
    if (!i) return;

    const resultado = await Swal.fire({
        title: `Reposición: ${i.insumo_nombre}`,
        html: `
            <div style="text-align:left;display:grid;gap:10px;">
                <label>Estrategia
                    <select id="logistica-estrategia" class="swal2-select" style="width:100%;margin:4px 0 0 0;">
                        <option value="PUSH" ${i.estrategia_reposicion === 'PUSH' ? 'selected' : ''}>PUSH - reposición automática planificada</option>
                        <option value="PULL" ${i.estrategia_reposicion === 'PULL' ? 'selected' : ''}>PULL - reposición según demanda</option>
                    </select>
                </label>

                <label>Stock mínimo
                    <input id="logistica-minimo" type="number" min="0" step="1" class="swal2-input" value="${Number(i.stock_minimo)}" style="width:100%;margin:4px 0 0 0;">
                </label>

                <label>Días de cobertura para PUSH
                    <input id="logistica-dias" type="number" min="1" max="90" step="1" class="swal2-input" value="${Number(i.dias_cobertura || 7)}" style="width:100%;margin:4px 0 0 0;">
                </label>

                <small style="color:#777;">PUSH usa las salidas de los últimos 30 días y la cobertura para generar reposición automática. PULL usa la demanda real y el stock mínimo para sugerir un pedido manual.</small>
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: 'Guardar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#3c4a45',
        preConfirm: () => {
            const estrategia = document.getElementById('logistica-estrategia').value;
            const stock_minimo = Number(document.getElementById('logistica-minimo').value);
            const dias_cobertura = Number(document.getElementById('logistica-dias').value);

            if (!Number.isInteger(stock_minimo) || stock_minimo < 0) {
                Swal.showValidationMessage('El stock mínimo debe ser un entero mayor o igual que cero.');
                return false;
            }

            if (!Number.isInteger(dias_cobertura) || dias_cobertura < 1 || dias_cobertura > 90) {
                Swal.showValidationMessage('Los días deben estar entre 1 y 90.');
                return false;
            }

            return { estrategia_reposicion: estrategia, stock_minimo, dias_cobertura };
        }
    });

    if (!resultado.isConfirmed) return;

    try {
        await apiLogistica(`/api/scm/insumos/${insumoId}/configuracion`, {
            method: 'PUT',
            body: JSON.stringify({
                ...resultado.value,
                usuario_id: usuarioSCM()?.id || null
            })
        });

        await Swal.fire({
            icon: 'success',
            title: 'Configuración guardada',
            timer: 1200,
            showConfirmButton: false
        });

        await cargarLogisticaSCM();
    } catch (e) {
        Swal.fire({
            icon: 'error',
            title: 'No se pudo guardar',
            text: e.message,
            confirmButtonColor: '#3c4a45'
        });
    }
};

window.crearPedidoReposicion = async function(insumoId) {
    const i = scmSugerencias.find(x => Number(x.insumo_id) === Number(insumoId));
    if (!i) return;

    if (i.estrategia_reposicion === 'PUSH') return Swal.fire({icon:'info',title:'Reposición automática',text:'Los insumos PUSH generan el pedido automáticamente según consumo y cobertura.',confirmButtonColor:'#3c4a45'});

    if (!i.proveedor_id) {
        return Swal.fire({
            icon: 'warning',
            title: 'Sin proveedor',
            text: 'Asigna un proveedor antes de crear el pedido.'
        });
    }

    const sugerida = Math.max(1, Number(i.cantidad_sugerida || 1));

    const resultado = await Swal.fire({
        title: `Pedido: ${i.insumo_nombre}`,
        html: `
            <div style="text-align:left;line-height:1.6;">
                <p><strong>Proveedor:</strong> ${escaparHtmlLogistica(i.proveedor_nombre)}</p>
                <p><strong>Estrategia:</strong> ${escaparHtmlLogistica(i.estrategia_reposicion)}</p>
                <p><strong>Stock:</strong> ${Number(i.stock_actual)} · <strong>Mínimo:</strong> ${Number(i.stock_minimo)}</p>
                <p><strong>Sugerencia:</strong> ${Number(i.cantidad_sugerida)} porciones</p>

                <label>Cantidad a solicitar
                    <input id="logistica-cantidad-pedido" type="number" min="1" step="1" class="swal2-input" value="${sugerida}" style="width:100%;margin:4px 0 10px 0;">
                </label>

                <label>Observaciones
                    <textarea id="logistica-observaciones" class="swal2-textarea" placeholder="Opcional" style="width:100%;margin:4px 0 0 0;"></textarea>
                </label>
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: 'Crear pedido',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#3c4a45',
        preConfirm: () => {
            const cantidad = Number(document.getElementById('logistica-cantidad-pedido').value);
            if (!Number.isInteger(cantidad) || cantidad <= 0) {
                Swal.showValidationMessage('La cantidad debe ser un entero mayor que cero.');
                return false;
            }

            return {
                cantidad,
                observaciones: document.getElementById('logistica-observaciones').value.trim()
            };
        }
    });

    if (!resultado.isConfirmed) return;

    try {
        await apiLogistica('/api/scm/pedidos', {
            method: 'POST',
            body: JSON.stringify({
                insumo_id: insumoId,
                cantidad: resultado.value.cantidad,
                observaciones: resultado.value.observaciones,
                origen: Number(i.cantidad_sugerida) > 0 ? 'SUGERENCIA' : 'MANUAL',
                usuario_id: usuarioSCM()?.id || null
            })
        });

        await Swal.fire({
            icon: 'success',
            title: 'Pedido creado',
            timer: 1300,
            showConfirmButton: false
        });

        await cargarLogisticaSCM();
    } catch (e) {
        Swal.fire({
            icon: e.status === 409 ? 'info' : 'error',
            title: e.status === 409 ? 'Pedido ya abierto' : 'No se pudo crear',
            text: e.message,
            confirmButtonColor: '#3c4a45'
        });
    }
};

window.filtrarPedidosLogistica = function() {
    renderPedidosLogistica();
};

function renderPedidosLogistica() {
    const tbody = document.getElementById('logistica-tabla-pedidos');
    if (!tbody) return;

    const filtro = document.getElementById('logistica-filtro-pedidos')?.value || 'todos';
    const texto = (document.getElementById('logistica-buscar-pedido')?.value || '').trim().toLowerCase();

    const filas = scmPedidos.filter(p => {
        const coincideEstado = filtro === 'todos' || p.estado === filtro;
        const buscar = `#${p.id} ${p.insumo_nombre || ''} ${p.proveedor_nombre || ''}`.toLowerCase();
        const coincideTexto = !texto || buscar.includes(texto);
        return coincideEstado && coincideTexto;
    });

    if (!filas.length) {
        tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;padding:25px;color:#777;">No hay pedidos que coincidan con el filtro.</td></tr>`;
        return;
    }

    tbody.innerHTML = filas.map(p => {
        const restante = Number(
            p.cantidad_restante ?? (Number(p.cantidad) - Number(p.cantidad_recibida || 0))
        );

        const acciones = [];

        if (p.estado === 'pendiente') {
            acciones.push(`
                <button
                    class="btn-accion-pedido btn-enviar-pedido"
                    onclick="enviarPedidoReposicion(${p.id})"
                >
                    Enviar
                </button>
            `);
        }

        if (['enviado', 'parcial'].includes(p.estado) && restante > 0) {
            acciones.push(`
                <button
                    class="btn-accion-pedido btn-recibir-pedido"
                    onclick="recibirPedidoReposicion(${p.id})"
                >
                    Recibir
                </button>
            `);
        }

        if (['pendiente', 'enviado'].includes(p.estado)) {
            acciones.push(`
                <button
                    class="btn-accion-pedido btn-cancelar-pedido"
                    onclick="cancelarPedidoReposicion(${p.id})"
                >
                    Cancelar
                </button>
            `);
        }

        acciones.push(`
            <button
                class="btn-accion-pedido btn-historial-pedido"
                onclick="historialPedidoReposicion(${p.id})"
            >
                Historial
            </button>
        `);

        return `
            <tr>
                <td>#${p.id}</td>
                <td><strong>${escaparHtmlLogistica(p.insumo_nombre || '—')}</strong></td>
                <td>${escaparHtmlLogistica(p.proveedor_nombre || '—')}</td>
                <td>${badgeEstrategiaLogistica(p.tipo)}</td>
                <td>${Number(p.cantidad)}</td>
                <td>${Number(p.cantidad_recibida || 0)}</td>
                <td>${restante}</td>
                <td>$${Number(p.total_estimado || 0).toFixed(2)}</td>
                <td>${badgePedidoLogistica(p.estado)}</td>
                <td>${formatearFechaLogistica(p.fecha_creacion)}</td>

                <td>
                    <div class="acciones-pedido">
                        ${acciones.join('')}
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

window.enviarPedidoReposicion = async function(pedidoId) {
    const r = await Swal.fire({
        icon: 'question',
        title: `Enviar pedido #${pedidoId}`,
        text: 'Se marcará como enviado al proveedor.',
        showCancelButton: true,
        confirmButtonText: 'Sí, enviar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#3c4a45'
    });

    if (!r.isConfirmed) return;

    try {
        await apiLogistica(`/api/scm/pedidos/${pedidoId}/enviar`, {
            method: 'PUT',
            body: JSON.stringify({ usuario_id: usuarioSCM()?.id || null })
        });

        await cargarLogisticaSCM();
    } catch (e) {
        Swal.fire({ icon: 'error', title: 'Error', text: e.message });
    }
};

window.recibirPedidoReposicion = async function(pedidoId) {
    const p = scmPedidos.find(x => Number(x.id) === Number(pedidoId));
    if (!p) return;

    const restante = Number(
        p.cantidad_restante ?? (Number(p.cantidad) - Number(p.cantidad_recibida || 0))
    );

    const r = await Swal.fire({
        title: `Recibir pedido #${pedidoId}`,
        html: `
            <p style="text-align:left;"><strong>${escaparHtmlLogistica(p.insumo_nombre)}</strong></p>
            <p style="text-align:left;">Pendiente por recibir: <strong>${restante}</strong> porciones.</p>
            <input id="logistica-recibir-cantidad" class="swal2-input" type="number" min="1" max="${restante}" step="1" value="${restante}" style="width:100%;margin:5px 0 0 0;">
        `,
        showCancelButton: true,
        confirmButtonText: 'Registrar recepción',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#3c4a45',
        preConfirm: () => {
            const cantidad = Number(document.getElementById('logistica-recibir-cantidad').value);
            if (!Number.isInteger(cantidad) || cantidad <= 0 || cantidad > restante) {
                Swal.showValidationMessage(`Ingresa un entero entre 1 y ${restante}.`);
                return false;
            }
            return cantidad;
        }
    });

    if (!r.isConfirmed) return;

    try {
        const respuesta = await apiLogistica(`/api/scm/pedidos/${pedidoId}/recibir`, {
            method: 'PUT',
            body: JSON.stringify({
                cantidad_recibida: r.value,
                usuario_id: usuarioSCM()?.id || null
            })
        });

        await Swal.fire({
            icon: 'success',
            title: respuesta.estado === 'recibido' ? 'Pedido recibido' : 'Recepción parcial',
            text: `Inventario actualizado. Restante: ${respuesta.cantidad_restante}.`,
            confirmButtonColor: '#3c4a45'
        });

        await cargarLogisticaSCM();
    } catch (e) {
        Swal.fire({ icon: 'error', title: 'No se pudo recibir', text: e.message });
    }
};

window.cancelarPedidoReposicion = async function(pedidoId) {
    const r = await Swal.fire({
        icon: 'warning',
        title: `Cancelar pedido #${pedidoId}`,
        text: 'El pedido quedará registrado como cancelado.',
        showCancelButton: true,
        confirmButtonText: 'Sí, cancelar',
        cancelButtonText: 'Volver',
        confirmButtonColor: '#b7410e'
    });

    if (!r.isConfirmed) return;

    try {
        await apiLogistica(`/api/scm/pedidos/${pedidoId}/cancelar`, {
            method: 'PUT',
            body: JSON.stringify({ usuario_id: usuarioSCM()?.id || null })
        });
        await cargarLogisticaSCM();
    } catch (e) {
        Swal.fire({ icon: 'error', title: 'No se pudo cancelar', text: e.message });
    }
};

window.historialPedidoReposicion = async function(pedidoId) {
    try {
        const r = await apiLogistica(`/api/scm/pedidos/${pedidoId}/movimientos`);
        const filas = r.data || [];

        const html = filas.length
            ? filas.map(m => `
                <div style="text-align:left;border-bottom:1px solid #eee;padding:10px 0;">
                    <strong>${escaparHtmlLogistica(m.tipo || 'Movimiento')}</strong>
                    <div>${escaparHtmlLogistica(m.descripcion || '')}</div>
                    <small style="color:#777;">${formatearFechaLogistica(m.fecha)}${m.usuario_nombre ? ` · ${escaparHtmlLogistica(m.usuario_nombre)}` : ''}</small>
                </div>
            `).join('')
            : '<p>No hay movimientos.</p>';

        Swal.fire({
            title: `Historial pedido #${pedidoId}`,
            html,
            width: 650,
            confirmButtonColor: '#3c4a45'
        });
    } catch (e) {
        Swal.fire({ icon: 'error', title: 'Error', text: e.message });
    }
};

// La logística SCM se activa únicamente si existe su tabla en la página actual.
document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('logistica-tabla-sugerencias')) {
        cargarLogisticaSCM();
    }
});
// ============================================================
// SCM: ANALÍTICA, INDICADORES Y MADUREZ OPERATIVA
// ============================================================

function monedaSCM(valor) {
    return Number(valor || 0).toLocaleString('es-MX', {
        style: 'currency',
        currency: 'MXN',
        minimumFractionDigits: 2
    });
}

function porcentajeVisualSCM(valor) {
    const numero = Math.max(0, Math.min(100, Number(valor || 0)));
    return `${numero}%`;
}

function escaparAnaliticaSCM(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caracter => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[caracter]));
}

function textoEstadoStockSCM(item) {
    const actual = Number(item.stock_actual || 0);
    const minimo = Number(item.stock_minimo || 0);

    if (actual <= 0) return 'Agotado';
    if (actual <= minimo) return 'Stock bajo';
    if (item.configuracion_pendiente) return 'Configurar';
    if (item.necesita_reposicion) return 'Reponer';
    return 'Normal';
}

function colorEstadoStockSCM(item) {
    const actual = Number(item.stock_actual || 0);
    const minimo = Number(item.stock_minimo || 0);

    if (actual <= 0) return '#b7410e';
    if (actual <= minimo) return '#c9841d';
    if (item.configuracion_pendiente) return '#8b6f47';
    if (item.necesita_reposicion) return '#c9841d';
    return '#3c6e57';
}

window.cargarAnaliticaSCM = async function() {
    const error = document.getElementById('analitica-scm-error');
    const actualizado = document.getElementById('analitica-scm-actualizado');

    if (error) error.textContent = '';
    if (actualizado) actualizado.textContent = 'Actualizando...';

    try {
        const respuesta = await fetch('/api/scm/analitica', { cache: 'no-store' });
        const resultado = await respuesta.json();

        if (!respuesta.ok) {
            throw new Error(resultado.error || 'No se pudo cargar la analítica SCM.');
        }

        renderAnaliticaSCM(resultado.data || {});

        if (actualizado) {
            actualizado.textContent = `Actualizado: ${new Date().toLocaleString('es-MX')}`;
        }
    } catch (e) {
        console.error('Error cargando analítica SCM:', e);
        if (error) error.textContent = e.message;
        if (actualizado) actualizado.textContent = 'No se pudo actualizar';
    }
};

function renderAnaliticaSCM(data) {
    const k = data.kpis || {};
    const madurez = data.madurez || {};
    const estrategias = data.estrategias || {};
    const stock = data.stock || {};

    const setTexto = (id, valor) => {
        const elemento = document.getElementById(id);
        if (elemento) elemento.textContent = valor;
    };

    setTexto('scm-k-productos', Number(k.productos_total || 0));
    setTexto('scm-k-insumos', Number(k.insumos_activos || 0));
    setTexto('scm-k-valor', monedaSCM(k.valor_inventario));
    setTexto('scm-k-agotados', Number(k.agotados || 0));
    setTexto('scm-k-bajos', Number(k.bajos || 0));
    setTexto('scm-k-reposiciones', Number(k.sugerencias_reposicion || 0));
    setTexto('scm-k-transito', Number(k.pedidos_enviados || 0) + Number(k.pedidos_parciales || 0));
    setTexto('scm-k-madurez', `${Number(madurez.puntaje || 0)}/100`);

    setTexto('scm-madurez-nivel', madurez.nivel || 'Inicial');
    setTexto('scm-madurez-puntaje', `${Number(madurez.puntaje || 0)}%`);
    setTexto('scm-madurez-aclaracion', madurez.aclaracion || '');

    const barraMadurez = document.getElementById('scm-madurez-barra');
    if (barraMadurez) barraMadurez.style.width = porcentajeVisualSCM(madurez.puntaje);

    const criterios = document.getElementById('scm-tabla-criterios');
    if (criterios) {
        criterios.innerHTML = (madurez.criterios || []).length
            ? madurez.criterios.map(c => `
                <tr>
                    <td><strong>${escaparAnaliticaSCM(c.nombre)}</strong></td>
                    <td>${Number(c.porcentaje || 0).toFixed(1)}%</td>
                    <td>${Number(c.peso || 0)} pts</td>
                    <td>${Number(c.puntos || 0).toFixed(1)} pts</td>
                    <td>
                        <div class="scm-mini-barra">
                            <span style="width:${porcentajeVisualSCM(c.porcentaje)}"></span>
                        </div>
                    </td>
                </tr>
            `).join('')
            : '<tr><td colspan="5">Sin criterios disponibles.</td></tr>';
    }

    const recomendaciones = document.getElementById('scm-recomendaciones');
    if (recomendaciones) {
        recomendaciones.innerHTML = (madurez.recomendaciones || []).length
            ? madurez.recomendaciones.map(r => `<li>${escaparAnaliticaSCM(r)}</li>`).join('')
            : '<li>Sin recomendaciones pendientes.</li>';
    }

    const totalEstrategias = Number(estrategias.push || 0) + Number(estrategias.pull || 0);
    const pushPct = totalEstrategias ? (Number(estrategias.push || 0) / totalEstrategias) * 100 : 0;
    const pullPct = totalEstrategias ? (Number(estrategias.pull || 0) / totalEstrategias) * 100 : 0;

    setTexto('scm-push-total', Number(estrategias.push || 0));
    setTexto('scm-pull-total', Number(estrategias.pull || 0));
    setTexto('scm-push-pct', `${pushPct.toFixed(1)}%`);
    setTexto('scm-pull-pct', `${pullPct.toFixed(1)}%`);

    const pushBar = document.getElementById('scm-push-barra');
    const pullBar = document.getElementById('scm-pull-barra');
    if (pushBar) pushBar.style.width = `${pushPct}%`;
    if (pullBar) pullBar.style.width = `${pullPct}%`;

    const totalStock = Number(stock.agotados || 0) + Number(stock.bajos || 0) + Number(stock.normales || 0);
    const agotadoPct = totalStock ? (Number(stock.agotados || 0) / totalStock) * 100 : 0;
    const bajoPct = totalStock ? (Number(stock.bajos || 0) / totalStock) * 100 : 0;
    const normalPct = totalStock ? (Number(stock.normales || 0) / totalStock) * 100 : 0;

    setTexto('scm-stock-agotado', Number(stock.agotados || 0));
    setTexto('scm-stock-bajo', Number(stock.bajos || 0));
    setTexto('scm-stock-normal', Number(stock.normales || 0));

    const agotadoBar = document.getElementById('scm-stock-agotado-barra');
    const bajoBar = document.getElementById('scm-stock-bajo-barra');
    const normalBar = document.getElementById('scm-stock-normal-barra');
    if (agotadoBar) agotadoBar.style.width = `${agotadoPct}%`;
    if (bajoBar) bajoBar.style.width = `${bajoPct}%`;
    if (normalBar) normalBar.style.width = `${normalPct}%`;

    setTexto('scm-movimientos-30d', Number(k.movimientos_30d || 0));
    setTexto('scm-entradas-30d', Number(k.entradas_30d || 0));
    setTexto('scm-salidas-30d', Number(k.salidas_30d || 0));
    setTexto('scm-pedidos-pendientes', Number(k.pedidos_pendientes || 0));
    setTexto('scm-recibidos-30d', Number(k.recibidos_30d || 0));
    setTexto('scm-valor-pendiente', monedaSCM(k.valor_pendiente));
    setTexto('scm-compras-30d', monedaSCM(k.compras_recibidas_30d));

    const consumo = document.getElementById('scm-tabla-consumo');
    if (consumo) {
        consumo.innerHTML = (data.top_consumo || []).length
            ? data.top_consumo.map((item, indice) => `
                <tr>
                    <td>${indice + 1}</td>
                    <td><strong>${escaparAnaliticaSCM(item.insumo_nombre)}</strong></td>
                    <td>${Number(item.consumo_30d || 0)}</td>
                    <td>${Number(item.stock_actual || 0)}</td>
                    <td>${Number(item.stock_minimo || 0)}</td>
                </tr>
            `).join('')
            : '<tr><td colspan="5">Todavía no existen salidas de inventario suficientes para mostrar consumo.</td></tr>';
    }

    const proveedores = document.getElementById('scm-tabla-proveedores');
    if (proveedores) {
        proveedores.innerHTML = (data.proveedores || []).length
            ? data.proveedores.map(p => `
                <tr>
                    <td><strong>${escaparAnaliticaSCM(p.nombre)}</strong></td>
                    <td>${Number(p.insumos_asignados || 0)}</td>
                    <td>${Number(p.pedidos_abiertos || 0)}</td>
                    <td>${Number(p.porciones_pendientes || 0)}</td>
                </tr>
            `).join('')
            : '<tr><td colspan="4">No hay proveedores activos.</td></tr>';
    }

    const atencion = document.getElementById('scm-tabla-atencion');
    if (atencion) {
        atencion.innerHTML = (data.atencion || []).length
            ? data.atencion.map(item => {
                const estado = textoEstadoStockSCM(item);
                const color = colorEstadoStockSCM(item);
                const pedido = item.pedido_abierto_id
                    ? `#${item.pedido_abierto_id} · ${escaparAnaliticaSCM(item.pedido_estado)}<br><small>${Number(item.pedido_pendiente || 0)} pendientes</small>`
                    : '<span style="color:#777;">Sin pedido</span>';

                return `
                    <tr>
                        <td><strong>${escaparAnaliticaSCM(item.insumo_nombre)}</strong></td>
                        <td>${escaparAnaliticaSCM(item.proveedor_nombre || 'Sin proveedor')}</td>
                        <td>${escaparAnaliticaSCM(item.estrategia_reposicion || 'PUSH')}</td>
                        <td>${Number(item.stock_actual || 0)}</td>
                        <td>${Number(item.stock_minimo || 0)}</td>
                        <td>${Number(item.cantidad_sugerida || 0)}</td>
                        <td>${pedido}</td>
                        <td><strong style="color:${color};">${estado}</strong></td>
                    </tr>
                `;
            }).join('')
            : '<tr><td colspan="8">No hay insumos que requieran atención.</td></tr>';
    }
}

window.imprimirResumenSCM = function() {
    window.print();
};

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('scm-panel-analitica')) {
        cargarAnaliticaSCM();
    }
});