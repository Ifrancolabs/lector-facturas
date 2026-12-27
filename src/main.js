import { supabase } from './supabaseClient.js';
import {
    enviarEscaneoRemoto,
    eliminarEscaneoRemoto,
    suscribirEscaneosRemotos,
    detenerEscuchaRemota,
} from './escaneosService.js';
import {
    COLUMNAS_ARCA,
    leerArchivoAFIP,
    decodificarQR,
    cruzarComprobante,
    actualizarCelda,
    sincronizarProveedorEnLista,
    exportarExcel,
    exportarCSV,
} from './afipService.js';
import {
    cargarProveedores,
    limpiarCacheProveedores,
    guardarProveedor,
    obtenerTodosLosProveedores,
    eliminarProveedor,
    eliminarTodosLosProveedores,
} from './proveedoresService.js';
import { iniciarCamara, detenerCamara, reproducirBip } from './scanner.js';

const STORAGE_PLANILLA_KEY = 'lector_planilla_activa';

let listaComprobantes = [];
const clavesEscaneadas = new Set();
let modoCamara = null;
let ordenActual = { columna: null, direccion: null };
let proveedorPendiente = null;
let usuarioActual = null;
let ultimoUserIdCargado = null;

// Referencias del DOM
const inputArchivo = document.getElementById('input-archivo');
const btnCamara = document.getElementById('btn-camara');
const btnEscanerRemoto = document.getElementById('btn-escaner-remoto');
const btnExportar = document.getElementById('btn-exportar');
const btnExportarCSV = document.getElementById('btn-exportar-csv');
const btnQuitarExcel = document.getElementById('btn-quitar-excel');
const tbody = document.getElementById('tabla-body');
const thead = tbody?.closest('table')?.querySelector('thead');
const mensajeEstado = document.getElementById('estado');

const panelNuevoProveedor = document.getElementById('panel-nuevo-proveedor');
const textoNuevoProveedor = document.getElementById('texto-nuevo-proveedor');
const inputNombreProveedor = document.getElementById('input-nombre-proveedor');
const btnGuardarProveedor = document.getElementById('btn-guardar-proveedor');
const btnOmitirProveedor = document.getElementById('btn-omitir-proveedor');

const btnProveedores = document.getElementById('btn-proveedores');
const panelProveedores = document.getElementById('panel-proveedores');
const btnCerrarProveedores = document.getElementById('btn-cerrar-proveedores');
const btnEliminarTodosProveedores = document.getElementById('btn-eliminar-todos-proveedores');
const contadorProveedores = document.getElementById('contador-proveedores');
const formProveedor = document.getElementById('form-proveedor');
const inputProvCuit = document.getElementById('prov-cuit');
const selectProvTipoDoc = document.getElementById('prov-tipo-doc');
const inputProvNombre = document.getElementById('prov-nombre');
const inputProvNotas = document.getElementById('prov-notas');
const btnSubmitProveedor = document.getElementById('btn-submit-proveedor');
const btnCancelarEdicion = document.getElementById('btn-cancelar-edicion');
const inputBuscarProveedor = document.getElementById('buscar-proveedor');
const tbodyProveedores = document.getElementById('tabla-proveedores-body');

const pantallaLogin = document.getElementById('pantalla-login');
const appPrincipal = document.getElementById('app-principal');
const formLogin = document.getElementById('form-login');
const inputLoginEmail = document.getElementById('login-email');
const inputLoginPassword = document.getElementById('login-password');
const textoLoginError = document.getElementById('login-error');
const btnLogin = document.getElementById('btn-login');
const btnLogout = document.getElementById('btn-logout');

// Persistencia en sessionStorage (sobrevive a F5, se borra al cerrar la pestaña)
function guardarPlanillaEnSesion() {
    if (!usuarioActual || listaComprobantes.length === 0) return;
    try {
        sessionStorage.setItem(
            STORAGE_PLANILLA_KEY,
            JSON.stringify({
                userId: usuarioActual.id,
                lista: listaComprobantes,
                claves: Array.from(clavesEscaneadas),
                orden: ordenActual,
            })
        );
    } catch (err) {
        console.warn('No se pudo guardar la planilla en la sesión (archivo muy grande):', err);
    }
}

function limpiarPlanillaEnSesion() {
    sessionStorage.removeItem(STORAGE_PLANILLA_KEY);
}

function activarEscuchaRemotaPC() {
    if (!usuarioActual || listaComprobantes.length === 0) return;

    let avisoConexionMostrado = false;

    suscribirEscaneosRemotos(
        usuarioActual.id,
        async (escaneo) => {
            // Evita que un dispositivo en modo celular consuma sus propios envíos
            if (modoCamara === 'REMOTO' || listaComprobantes.length === 0) return;
            procesarQRLocal(escaneo.url_qr, 'desde celular');
            await eliminarEscaneoRemoto(escaneo.id);
        },
        (status) => {
            if (status === 'SUBSCRIBED' && !avisoConexionMostrado && mensajeEstado && listaComprobantes.length > 0) {
                avisoConexionMostrado = true;
                const escaneados = clavesEscaneadas.size;
                mensajeEstado.textContent =
                    escaneados > 0
                        ? `Planilla activa: ${listaComprobantes.length} comprobantes (${escaneados} escaneados). Lista para recibir desde el celular.`
                        : `Cargados: ${listaComprobantes.length} comprobantes. Lista para recibir desde el celular.`;
            }
        }
    );
}

function restaurarPlanillaDeSesion() {
    if (!usuarioActual) return;

    try {
        const raw = sessionStorage.getItem(STORAGE_PLANILLA_KEY);
        if (!raw) return;

        const datos = JSON.parse(raw);
        if (
            datos.userId !== usuarioActual.id ||
            !Array.isArray(datos.lista) ||
            datos.lista.length === 0
        ) {
            return;
        }

        listaComprobantes = datos.lista;
        clavesEscaneadas.clear();
        (datos.claves || []).forEach((clave) => clavesEscaneadas.add(clave));

        if (datos.orden && typeof datos.orden === 'object') {
            ordenActual = {
                columna: datos.orden.columna ?? null,
                direccion: datos.orden.direccion ?? null,
            };
        } else {
            ordenActual = { columna: null, direccion: null };
        }

        renderizarEncabezados();
        renderizarFilas();

        if (btnCamara) btnCamara.disabled = false;
        if (btnExportar) btnExportar.disabled = false;
        if (btnExportarCSV) btnExportarCSV.disabled = false;
        if (btnQuitarExcel) btnQuitarExcel.disabled = false;

        if (mensajeEstado) {
            const escaneados = clavesEscaneadas.size;
            mensajeEstado.textContent =
                escaneados > 0
                    ? `Planilla restaurada: ${listaComprobantes.length} comprobantes (${escaneados} escaneados). Conectando con celular...`
                    : `Planilla restaurada: ${listaComprobantes.length} comprobantes. Conectando con celular...`;
        }

        activarEscuchaRemotaPC();
    } catch (err) {
        console.error('Error al restaurar la planilla:', err);
        limpiarPlanillaEnSesion();
    }
}

// Ordenamiento de la tabla
function parsearFechaOrden(valor) {
    const txt = String(valor ?? '').trim();
    let m = txt.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime();

    m = txt.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();

    return null;
}

function parsearNumeroOrden(valor) {
    if (typeof valor === 'number' && !Number.isNaN(valor)) return valor;
    const txt = String(valor ?? '').trim().replace(/\s+/g, '');
    if (!txt || !/^-?[\d.,]+$/.test(txt)) return null;

    if (txt.includes(',')) {
        const n = Number(txt.replace(/\./g, '').replace(',', '.'));
        return Number.isNaN(n) ? null : n;
    }

    if ((txt.match(/\./g) || []).length > 1) {
        const n = Number(txt.replace(/\./g, ''));
        return Number.isNaN(n) ? null : n;
    }

    const n = Number(txt);
    return Number.isNaN(n) ? null : n;
}

function obtenerValorColumna(item, columna) {
    if (columna === 'Estado') return item.estado ?? '';
    if (columna === 'Importe QR') return item.importeQR;
    return item.filaOriginal?.[columna] ?? '';
}

function compararValores(a, b, direccion) {
    const vacioA = a === null || a === undefined || String(a).trim() === '';
    const vacioB = b === null || b === undefined || String(b).trim() === '';

    if (vacioA && vacioB) return 0;
    if (vacioA) return 1;
    if (vacioB) return -1;

    const factor = direccion === 'desc' ? -1 : 1;

    const fechaA = parsearFechaOrden(a);
    const fechaB = parsearFechaOrden(b);
    if (fechaA !== null && fechaB !== null) {
        return (fechaA - fechaB) * factor;
    }

    const numA = parsearNumeroOrden(a);
    const numB = parsearNumeroOrden(b);
    if (numA !== null && numB !== null) {
        return (numA - numB) * factor;
    }

    return (
        String(a).localeCompare(String(b), 'es', { numeric: true, sensitivity: 'base' }) * factor
    );
}

function obtenerListaOrdenada() {
    if (!ordenActual.columna || !ordenActual.direccion) {
        return listaComprobantes;
    }

    const { columna, direccion } = ordenActual;
    return [...listaComprobantes].sort((itemA, itemB) =>
        compararValores(
            obtenerValorColumna(itemA, columna),
            obtenerValorColumna(itemB, columna),
            direccion
        )
    );
}

function alternarOrden(columna) {
    if (ordenActual.columna !== columna) {
        ordenActual = { columna, direccion: 'asc' };
    } else if (ordenActual.direccion === 'asc') {
        ordenActual = { columna, direccion: 'desc' };
    } else {
        ordenActual = { columna: null, direccion: null };
    }

    renderizarEncabezados();
    renderizarFilas();
    guardarPlanillaEnSesion();
}

function renderizarEncabezados() {
    if (!thead) return;
    thead.innerHTML = '';

    const trTitulos = document.createElement('tr');
    ['Estado', ...COLUMNAS_ARCA, 'Importe QR'].forEach((columna) => {
        const th = document.createElement('th');
        th.className = 'th-ordenable';

        const activo = ordenActual.columna === columna && ordenActual.direccion !== null;
        if (activo) th.classList.add('orden-activo');

        const icono = !activo ? '↕' : ordenActual.direccion === 'asc' ? '↑' : '↓';

        th.innerHTML = `<span class="th-contenido">${columna}<span class="icono-orden">${icono}</span></span>`;
        th.title = `Ordenar por ${columna}`;
        th.addEventListener('click', () => alternarOrden(columna));

        trTitulos.appendChild(th);
    });

    thead.appendChild(trTitulos);
}

function renderizarFilas() {
    if (!tbody) return;
    tbody.innerHTML = '';
    const visibles = obtenerListaOrdenada();

    visibles.forEach((item) => {
        const tr = document.createElement('tr');
        tr.dataset.estado = item.estado;

        const tdEstado = document.createElement('td');
        tdEstado.textContent = item.estado;
        tr.appendChild(tdEstado);

        COLUMNAS_ARCA.forEach((col) => {
            const td = document.createElement('td');
            td.contentEditable = 'true';
            td.textContent = item.filaOriginal?.[col] ?? '';

            td.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    td.blur();
                }
            });

            td.addEventListener('blur', () => {
                actualizarCelda(item, col, td.textContent);
                tr.dataset.estado = item.estado;
                tdEstado.textContent = item.estado;
                if (col === 'Denominación Emisor' && panelProveedores && !panelProveedores.hidden) {
                    renderizarProveedores();
                }
                guardarPlanillaEnSesion();
            });

            tr.appendChild(td);
        });

        const tdImporteQR = document.createElement('td');
        tdImporteQR.textContent = item.importeQR !== null ? item.importeQR.toFixed(2) : '-';
        tr.appendChild(tdImporteQR);

        tbody.appendChild(tr);
    });
}

function procesarQRLocal(urlQR, origen = '') {
    try {
        const datosQR = decodificarQR(urlQR);
        const resultado = cruzarComprobante(listaComprobantes, datosQR, clavesEscaneadas);

        if (resultado.tipo === 'DUPLICADO') {
            reproducirBip(440, 150);
            if (mensajeEstado) mensajeEstado.textContent = 'Factura ya escaneada.';
            return;
        }

        reproducirBip(950, 100);
        const sufijo = origen ? ` (${origen})` : '';
        if (mensajeEstado) {
            mensajeEstado.textContent = `Leído${sufijo}: ${datosQR.ptoVta}-${datosQR.nroCmp} → ${resultado.registro.estado}`;
        }
        renderizarFilas();
        guardarPlanillaEnSesion();

        if (resultado.proveedorDesconocido) {
            mostrarPanelNuevoProveedor(resultado.registro);
        }
    } catch (err) {
        reproducirBip(250, 200);
        if (mensajeEstado) mensajeEstado.textContent = err.message;
    }
}

// 1. Cargar Excel / CSV
inputArchivo?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    try {
        listaComprobantes = await leerArchivoAFIP(file);
        clavesEscaneadas.clear();
        ordenActual = { columna: null, direccion: null };

        renderizarEncabezados();
        renderizarFilas();
        if (panelProveedores && !panelProveedores.hidden) renderizarProveedores();

        if (btnCamara) btnCamara.disabled = false;
        if (btnExportar) btnExportar.disabled = false;
        if (btnExportarCSV) btnExportarCSV.disabled = false;
        if (btnQuitarExcel) btnQuitarExcel.disabled = false;
        if (mensajeEstado) {
            mensajeEstado.textContent = `Cargados: ${listaComprobantes.length} comprobantes.`;
        }

        guardarPlanillaEnSesion();
        activarEscuchaRemotaPC();
    } catch (err) {
        console.error('Error al leer el archivo:', err);
        if (mensajeEstado) {
            mensajeEstado.textContent = `Error al cargar: ${err.message}`;
        }
    }
});

// 2A. Cámara local (en la misma PC o dispositivo con el Excel cargado)
btnCamara?.addEventListener('click', async () => {
    btnCamara.disabled = true;
    try {
        if (modoCamara !== 'LOCAL') {
            if (modoCamara === 'REMOTO') {
                await detenerCamara();
                if (btnEscanerRemoto) btnEscanerRemoto.textContent = 'Escanear hacia PC';
            }

            await iniciarCamara('lector-qr', (urlQR) => {
                procesarQRLocal(urlQR);
            });

            modoCamara = 'LOCAL';
            btnCamara.textContent = 'Detener cámara';
            if (btnEscanerRemoto) btnEscanerRemoto.disabled = true;
        } else {
            await detenerCamara();
            modoCamara = null;
            btnCamara.textContent = 'Iniciar cámara';
            if (btnEscanerRemoto) btnEscanerRemoto.disabled = false;
        }
    } catch (err) {
        console.error('Error con la cámara:', err);
        modoCamara = null;
        btnCamara.textContent = 'Iniciar cámara';
        if (btnEscanerRemoto) btnEscanerRemoto.disabled = false;
        if (mensajeEstado) {
            mensajeEstado.textContent = `No se pudo abrir la cámara: ${err?.message || err}`;
        }
    } finally {
        btnCamara.disabled = listaComprobantes.length === 0 && modoCamara !== 'LOCAL';
    }
});

// 2B. Modo celular (envía los QR escaneados en vivo a la PC)
const ultimosEnvios = new Map();
let enviandoQR = false;

btnEscanerRemoto?.addEventListener('click', async () => {
    if (!usuarioActual) return;
    btnEscanerRemoto.disabled = true;

    try {
        if (modoCamara !== 'REMOTO') {
            if (modoCamara === 'LOCAL') {
                await detenerCamara();
                if (btnCamara) btnCamara.textContent = 'Iniciar cámara';
            }

            ultimosEnvios.clear();
            await iniciarCamara('lector-qr', async (urlQR) => {
                const ahora = Date.now();
                const ultimo = ultimosEnvios.get(urlQR) ?? 0;
                if (enviandoQR || ahora - ultimo < 4000) return;

                enviandoQR = true;
                try {
                    const datosQR = decodificarQR(urlQR);
                    await enviarEscaneoRemoto(usuarioActual.id, urlQR);
                    ultimosEnvios.set(urlQR, Date.now());
                    reproducirBip(1100, 100);
                    if (mensajeEstado) {
                        mensajeEstado.textContent = `Enviado a la PC: ${datosQR.ptoVta}-${datosQR.nroCmp} ($${Number(datosQR.importe || 0).toFixed(2)})`;
                    }
                } catch (err) {
                    reproducirBip(250, 200);
                    if (mensajeEstado) {
                        mensajeEstado.textContent = err?.message || 'Error al enviar el QR.';
                    }
                } finally {
                    enviandoQR = false;
                }
            });

            modoCamara = 'REMOTO';
            btnEscanerRemoto.textContent = 'Detener escáner PC';
            if (btnCamara) btnCamara.disabled = true;
            if (mensajeEstado) {
                mensajeEstado.textContent = 'Modo celular activo: apuntá a una factura para enviarla a tu PC.';
            }
        } else {
            await detenerCamara();
            modoCamara = null;
            btnEscanerRemoto.textContent = 'Escanear hacia PC';
            if (btnCamara) btnCamara.disabled = listaComprobantes.length === 0;
            if (mensajeEstado) {
                mensajeEstado.textContent = 'Escáner remoto detenido.';
            }
        }
    } catch (err) {
        console.error('Error con la cámara remota:', err);
        modoCamara = null;
        btnEscanerRemoto.textContent = 'Escanear hacia PC';
        if (btnCamara) btnCamara.disabled = listaComprobantes.length === 0;
        if (mensajeEstado) {
            mensajeEstado.textContent = `No se pudo abrir la cámara: ${err?.message || err}`;
        }
    } finally {
        btnEscanerRemoto.disabled = false;
    }
});

// 3. Descargar Excel y CSV / Quitar Excel cargado
btnExportar?.addEventListener('click', () => {
    exportarExcel(obtenerListaOrdenada());
});

btnExportarCSV?.addEventListener('click', () => {
    exportarCSV(obtenerListaOrdenada());
});

btnQuitarExcel?.addEventListener('click', async () => {
    if (listaComprobantes.length === 0) return;

    const aviso =
        clavesEscaneadas.size > 0
            ? `Ya escaneaste ${clavesEscaneadas.size} comprobante(s). ¿Seguro que querés quitar el archivo y limpiar la tabla?`
            : '¿Quitar el archivo cargado y limpiar la tabla actual?';

    if (!confirm(aviso)) return;

    detenerEscuchaRemota();

    if (modoCamara === 'LOCAL') {
        await detenerCamara().catch(() => { });
        modoCamara = null;
        if (btnCamara) btnCamara.textContent = 'Iniciar cámara';
        if (btnEscanerRemoto) btnEscanerRemoto.disabled = false;
    }

    listaComprobantes = [];
    clavesEscaneadas.clear();
    ordenActual = { columna: null, direccion: null };
    limpiarPlanillaEnSesion();

    if (inputArchivo) inputArchivo.value = '';
    if (thead) thead.innerHTML = '';
    if (tbody) tbody.innerHTML = '';
    cerrarPanelNuevoProveedor();

    if (btnCamara) btnCamara.disabled = true;
    if (btnExportar) btnExportar.disabled = true;
    if (btnExportarCSV) btnExportarCSV.disabled = true;
    btnQuitarExcel.disabled = true;

    if (mensajeEstado) {
        mensajeEstado.textContent =
            'Archivo quitado. Subí un archivo de Mis Comprobantes (Excel o CSV) para comenzar.';
    }
});

// 4. Panel rápido para proveedor nuevo detectado por QR
function mostrarPanelNuevoProveedor(registro) {
    const cuit = registro.filaOriginal?.['Nro. Doc. Emisor'] ?? '';
    proveedorPendiente = {
        cuit,
        tipoDoc: registro.filaOriginal?.['Tipo Doc. Emisor'] || 'CUIT',
        ultimoTipoCmp: registro.tipoTexto || '',
    };

    if (textoNuevoProveedor) {
        textoNuevoProveedor.textContent = `Proveedor nuevo detectado (CUIT ${cuit}). Asignale un nombre:`;
    }
    if (inputNombreProveedor) {
        inputNombreProveedor.value = '';
    }
    if (panelNuevoProveedor) {
        panelNuevoProveedor.hidden = false;
    }
    inputNombreProveedor?.focus();
}

function cerrarPanelNuevoProveedor() {
    proveedorPendiente = null;
    if (panelNuevoProveedor) panelNuevoProveedor.hidden = true;
    if (inputNombreProveedor) inputNombreProveedor.value = '';
}

async function confirmarNuevoProveedor() {
    if (!proveedorPendiente) return;
    const nombre = inputNombreProveedor?.value.trim();
    if (!nombre) return;

    const guardado = await guardarProveedor({
        ...proveedorPendiente,
        nombre,
    });

    if (guardado) {
        sincronizarProveedorEnLista(listaComprobantes, guardado);
        renderizarFilas();
        guardarPlanillaEnSesion();
        if (panelProveedores && !panelProveedores.hidden) renderizarProveedores();
        if (mensajeEstado) {
            mensajeEstado.textContent = `Proveedor guardado: ${guardado.nombre} (${guardado.cuit}).`;
        }
    } else if (mensajeEstado) {
        mensajeEstado.textContent = 'No se pudo guardar el proveedor en la base de datos.';
    }

    cerrarPanelNuevoProveedor();
}

btnGuardarProveedor?.addEventListener('click', confirmarNuevoProveedor);
btnOmitirProveedor?.addEventListener('click', cerrarPanelNuevoProveedor);

inputNombreProveedor?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        confirmarNuevoProveedor();
    }
});

// 5. Apartado de Agenda de Proveedores
function limpiarFormularioProveedor() {
    formProveedor?.reset();
    if (inputProvCuit) inputProvCuit.readOnly = false;
    if (btnSubmitProveedor) btnSubmitProveedor.textContent = 'Guardar';
    if (btnCancelarEdicion) btnCancelarEdicion.hidden = true;
}

function cargarProveedorEnFormulario(prov) {
    if (inputProvCuit) {
        inputProvCuit.value = prov.cuit;
        inputProvCuit.readOnly = true;
    }
    if (selectProvTipoDoc) selectProvTipoDoc.value = prov.tipoDoc || 'CUIT';
    if (inputProvNombre) inputProvNombre.value = prov.nombre;
    if (inputProvNotas) inputProvNotas.value = prov.notas || '';
    if (btnSubmitProveedor) btnSubmitProveedor.textContent = 'Actualizar';
    if (btnCancelarEdicion) btnCancelarEdicion.hidden = false;
    inputProvNombre?.focus();
}

function renderizarProveedores() {
    if (!tbodyProveedores) return;
    const todos = obtenerTodosLosProveedores();

    if (contadorProveedores) contadorProveedores.textContent = String(todos.length);
    if (btnEliminarTodosProveedores) {
        btnEliminarTodosProveedores.disabled = todos.length === 0;
    }

    const filtro = (inputBuscarProveedor?.value ?? '').trim().toLowerCase();
    const filtrados = filtro
        ? todos.filter(
            (p) =>
                p.cuit.includes(filtro) ||
                p.nombre.toLowerCase().includes(filtro) ||
                (p.notas || '').toLowerCase().includes(filtro)
        )
        : todos;

    tbodyProveedores.innerHTML = '';

    if (filtrados.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 6;
        td.textContent =
            todos.length === 0
                ? 'Todavía no hay proveedores guardados. Subí un Excel/CSV o agregá uno.'
                : 'No hay proveedores que coincidan con la búsqueda.';
        tr.appendChild(td);
        tbodyProveedores.appendChild(tr);
        return;
    }

    filtrados.forEach((prov) => {
        const tr = document.createElement('tr');

        [prov.cuit, prov.tipoDoc, prov.nombre, prov.ultimoTipoCmp || '-', prov.notas || '-'].forEach(
            (texto) => {
                const td = document.createElement('td');
                td.textContent = texto;
                tr.appendChild(td);
            }
        );

        const tdAcciones = document.createElement('td');

        const btnEditar = document.createElement('button');
        btnEditar.type = 'button';
        btnEditar.textContent = 'Editar';
        btnEditar.addEventListener('click', () => cargarProveedorEnFormulario(prov));

        const btnBorrar = document.createElement('button');
        btnBorrar.type = 'button';
        btnBorrar.textContent = 'Eliminar';
        btnBorrar.addEventListener('click', async () => {
            if (!confirm(`¿Eliminar a ${prov.nombre} (${prov.cuit}) de la agenda?`)) return;
            const ok = await eliminarProveedor(prov.cuit);
            if (ok) {
                renderizarProveedores();
            }
        });

        tdAcciones.append(btnEditar, btnBorrar);
        tr.appendChild(tdAcciones);
        tbodyProveedores.appendChild(tr);
    });
}

btnProveedores?.addEventListener('click', () => {
    if (!panelProveedores) return;
    panelProveedores.hidden = !panelProveedores.hidden;
    if (!panelProveedores.hidden) renderizarProveedores();
});

btnCerrarProveedores?.addEventListener('click', () => {
    if (panelProveedores) panelProveedores.hidden = true;
    limpiarFormularioProveedor();
});

btnCancelarEdicion?.addEventListener('click', limpiarFormularioProveedor);
inputBuscarProveedor?.addEventListener('input', renderizarProveedores);

formProveedor?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const guardado = await guardarProveedor({
        cuit: inputProvCuit?.value,
        tipoDoc: selectProvTipoDoc?.value,
        nombre: inputProvNombre?.value,
        notas: inputProvNotas?.value,
    });

    if (!guardado) {
        if (mensajeEstado) {
            mensajeEstado.textContent = 'Ingresá un CUIT y un nombre válidos (o revisá la conexión).';
        }
        return;
    }

    if (listaComprobantes.length > 0) {
        sincronizarProveedorEnLista(listaComprobantes, guardado);
        renderizarFilas();
        guardarPlanillaEnSesion();
    }

    limpiarFormularioProveedor();
    renderizarProveedores();
});

btnEliminarTodosProveedores?.addEventListener('click', async () => {
    const total = obtenerTodosLosProveedores().length;
    if (total === 0) return;

    if (
        !confirm(
            `¿Eliminar los ${total} proveedores guardados en la agenda? Esta acción los borra de la base de datos y no se puede deshacer.`
        )
    ) {
        return;
    }

    btnEliminarTodosProveedores.disabled = true;
    btnEliminarTodosProveedores.textContent = 'Eliminando...';

    try {
        const ok = await eliminarTodosLosProveedores();
        if (ok) {
            limpiarFormularioProveedor();
            renderizarProveedores();
            if (mensajeEstado) {
                mensajeEstado.textContent = 'Se eliminaron todos los proveedores de la agenda.';
            }
        } else if (mensajeEstado) {
            mensajeEstado.textContent = 'No se pudieron eliminar los proveedores. Revisá tu conexión.';
        }
    } finally {
        btnEliminarTodosProveedores.textContent = 'Eliminar todos';
        btnEliminarTodosProveedores.disabled = obtenerTodosLosProveedores().length === 0;
    }
});

// 6. Autenticación con Supabase
async function actualizarSesionUI(session) {
    usuarioActual = session?.user ?? null;
    const logueado = Boolean(usuarioActual);

    if (pantallaLogin) pantallaLogin.hidden = logueado;
    if (appPrincipal) appPrincipal.hidden = !logueado;

    if (logueado) {
        if (ultimoUserIdCargado !== usuarioActual.id) {
            ultimoUserIdCargado = usuarioActual.id;
            await cargarProveedores(usuarioActual.id);
            if (panelProveedores && !panelProveedores.hidden) {
                renderizarProveedores();
            }
            restaurarPlanillaDeSesion();
        }
        return;
    }

    ultimoUserIdCargado = null;
    limpiarCacheProveedores();
    limpiarPlanillaEnSesion();
    detenerEscuchaRemota();

    if (modoCamara) {
        detenerCamara().catch(() => { });
        modoCamara = null;
        if (btnCamara) btnCamara.textContent = 'Iniciar cámara';
        if (btnEscanerRemoto) {
            btnEscanerRemoto.textContent = 'Escanear hacia PC';
            btnEscanerRemoto.disabled = false;
        }
    }

    listaComprobantes = [];
    clavesEscaneadas.clear();
    ordenActual = { columna: null, direccion: null };
    if (inputArchivo) inputArchivo.value = '';
    if (tbody) tbody.innerHTML = '';
    if (thead) thead.innerHTML = '';
    if (panelProveedores) panelProveedores.hidden = true;
    if (panelNuevoProveedor) panelNuevoProveedor.hidden = true;
    if (btnCamara) btnCamara.disabled = true;
    if (btnExportar) btnExportar.disabled = true;
    if (btnExportarCSV) btnExportarCSV.disabled = true;
    if (btnQuitarExcel) btnQuitarExcel.disabled = true;
    if (mensajeEstado) {
        mensajeEstado.textContent = 'Subí un archivo de Mis Comprobantes (Excel o CSV) para comenzar.';
    }
}

formLogin?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (textoLoginError) textoLoginError.textContent = '';
    if (btnLogin) {
        btnLogin.disabled = true;
        btnLogin.textContent = 'Ingresando...';
    }

    try {
        const email = inputLoginEmail?.value.trim() ?? '';
        const password = inputLoginPassword?.value ?? '';

        const { error } = await supabase.auth.signInWithPassword({ email, password });

        if (error) {
            console.error('Error real de Supabase:', error);
            if (textoLoginError) {
                textoLoginError.textContent = `Error: ${error.message}`;
            }
            return;
        }

        if (inputLoginPassword) inputLoginPassword.value = '';
    } catch (err) {
        if (textoLoginError) {
            textoLoginError.textContent = `Error de conexión: ${err.message}`;
        }
    } finally {
        if (btnLogin) {
            btnLogin.disabled = false;
            btnLogin.textContent = 'Ingresar';
        }
    }
});

btnLogout?.addEventListener('click', async () => {
    limpiarPlanillaEnSesion();
    await supabase.auth.signOut();
});

supabase.auth.getSession().then(({ data: { session } }) => {
    actualizarSesionUI(session);
});

supabase.auth.onAuthStateChange((_event, session) => {
    actualizarSesionUI(session);
});