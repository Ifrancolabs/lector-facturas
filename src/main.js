import { supabase } from './supabaseClient.js';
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
    guardarProveedor,
    obtenerTodosLosProveedores,
    eliminarProveedor,
} from './proveedoresService.js';
import { iniciarCamara, detenerCamara, reproducirBip } from './scanner.js';

let listaComprobantes = [];
const clavesEscaneadas = new Set();
let camaraActiva = false;
let filtrosActivos = {};
let proveedorPendiente = null;

// Referencias del DOM
const inputArchivo = document.getElementById('input-archivo');
const btnCamara = document.getElementById('btn-camara');
const btnExportar = document.getElementById('btn-exportar');
const btnExportarCSV = document.getElementById('btn-exportar-csv');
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

let usuarioActual = null;

const pantallaLogin = document.getElementById('pantalla-login');
const appPrincipal = document.getElementById('app-principal');
const formLogin = document.getElementById('form-login');
const inputLoginEmail = document.getElementById('login-email');
const inputLoginPassword = document.getElementById('login-password');
const textoLoginError = document.getElementById('login-error');
const btnLogin = document.getElementById('btn-login');
const btnLogout = document.getElementById('btn-logout');

function obtenerListaFiltrada() {
    const entradas = Object.entries(filtrosActivos).filter(([, valor]) => valor !== '');
    if (entradas.length === 0) return listaComprobantes;

    return listaComprobantes.filter((item) =>
        entradas.every(([columna, buscado]) => {
            if (columna === 'Estado') {
                return item.estado === buscado;
            }
            const valorCelda = String(item.filaOriginal?.[columna] ?? '').toLowerCase();
            return valorCelda.includes(buscado.toLowerCase());
        })
    );
}

function renderizarEncabezados() {
    if (!thead) return;
    thead.innerHTML = '';

    const trTitulos = document.createElement('tr');
    ['Estado', ...COLUMNAS_ARCA, 'Importe QR'].forEach((texto) => {
        const th = document.createElement('th');
        th.textContent = texto;
        trTitulos.appendChild(th);
    });

    const trFiltros = document.createElement('tr');
    trFiltros.className = 'fila-filtros';

    const thEstado = document.createElement('th');
    const selectEstado = document.createElement('select');
    selectEstado.innerHTML = `
    <option value="">Todos</option>
    <option value="PENDIENTE">PENDIENTE</option>
    <option value="COINCIDE">COINCIDE</option>
    <option value="DIFERENCIA">DIFERENCIA</option>
    <option value="NO_EN_AFIP">NO_EN_AFIP</option>
  `;
    selectEstado.addEventListener('change', (e) => {
        filtrosActivos['Estado'] = e.target.value;
        renderizarFilas();
    });
    thEstado.appendChild(selectEstado);
    trFiltros.appendChild(thEstado);

    COLUMNAS_ARCA.forEach((col) => {
        const th = document.createElement('th');
        const input = document.createElement('input');
        input.type = 'text';
        input.placeholder = 'Filtrar...';
        input.addEventListener('input', (e) => {
            filtrosActivos[col] = e.target.value.trim();
            renderizarFilas();
        });
        th.appendChild(input);
        trFiltros.appendChild(th);
    });

    trFiltros.appendChild(document.createElement('th'));

    thead.appendChild(trTitulos);
    thead.appendChild(trFiltros);
}

function renderizarFilas() {
    if (!tbody) return;
    tbody.innerHTML = '';
    const visibles = obtenerListaFiltrada();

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
            });

            tr.appendChild(td);
        });

        const tdImporteQR = document.createElement('td');
        tdImporteQR.textContent = item.importeQR !== null ? item.importeQR.toFixed(2) : '-';
        tr.appendChild(tdImporteQR);

        tbody.appendChild(tr);
    });
}

// 1. Cargar Excel / CSV
inputArchivo?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    try {
        listaComprobantes = await leerArchivoAFIP(file);
        clavesEscaneadas.clear();
        filtrosActivos = {};

        renderizarEncabezados();
        renderizarFilas();
        if (panelProveedores && !panelProveedores.hidden) renderizarProveedores();

        if (btnCamara) btnCamara.disabled = false;
        if (btnExportar) btnExportar.disabled = false;
        if (btnExportarCSV) btnExportarCSV.disabled = false;
        if (mensajeEstado) {
            mensajeEstado.textContent = `Cargados: ${listaComprobantes.length} comprobantes.`;
        }
    } catch (err) {
        console.error('Error al leer el archivo:', err);
        if (mensajeEstado) {
            mensajeEstado.textContent = `Error al cargar: ${err.message}`;
        }
    }
});

// 2. Prender / Apagar cámara
btnCamara?.addEventListener('click', async () => {
    btnCamara.disabled = true;
    try {
        if (!camaraActiva) {
            await iniciarCamara('lector-qr', (urlQR) => {
                try {
                    const datosQR = decodificarQR(urlQR);
                    const resultado = cruzarComprobante(listaComprobantes, datosQR, clavesEscaneadas);

                    if (resultado.tipo === 'DUPLICADO') {
                        reproducirBip(440, 150);
                        mensajeEstado.textContent = 'Factura ya escaneada.';
                        return;
                    }

                    reproducirBip(950, 100);
                    mensajeEstado.textContent = `Leído: ${datosQR.ptoVta}-${datosQR.nroCmp} → ${resultado.registro.estado}`;
                    renderizarFilas();

                    if (resultado.proveedorDesconocido) {
                        mostrarPanelNuevoProveedor(resultado.registro);
                    }
                } catch (err) {
                    reproducirBip(250, 200);
                    mensajeEstado.textContent = err.message;
                }
            });
            camaraActiva = true;
            btnCamara.textContent = 'Detener cámara';
        } else {
            await detenerCamara();
            camaraActiva = false;
            btnCamara.textContent = 'Iniciar cámara';
        }
    } catch (err) {
        console.error('Error con la cámara:', err);
        camaraActiva = false;
        btnCamara.textContent = 'Iniciar cámara';
        if (mensajeEstado) {
            mensajeEstado.textContent = `No se pudo abrir la cámara: ${err?.message || err}`;
        }
    } finally {
        btnCamara.disabled = false;
    }
});

// 3. Descargar Excel y CSV
btnExportar?.addEventListener('click', () => {
    exportarExcel(obtenerListaFiltrada());
});

btnExportarCSV?.addEventListener('click', () => {
    exportarCSV(obtenerListaFiltrada());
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

function confirmarNuevoProveedor() {
    if (!proveedorPendiente) return;
    const nombre = inputNombreProveedor?.value.trim();
    if (!nombre) return;

    const guardado = guardarProveedor({
        ...proveedorPendiente,
        nombre,
    });

    if (guardado) {
        sincronizarProveedorEnLista(listaComprobantes, guardado);
        renderizarFilas();
        if (panelProveedores && !panelProveedores.hidden) renderizarProveedores();
        if (mensajeEstado) {
            mensajeEstado.textContent = `Proveedor guardado: ${guardado.nombre} (${guardado.cuit}).`;
        }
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
        btnBorrar.addEventListener('click', () => {
            if (!confirm(`¿Eliminar a ${prov.nombre} (${prov.cuit}) de la agenda?`)) return;
            eliminarProveedor(prov.cuit);
            renderizarProveedores();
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

formProveedor?.addEventListener('submit', (e) => {
    e.preventDefault();

    const guardado = guardarProveedor({
        cuit: inputProvCuit?.value,
        tipoDoc: selectProvTipoDoc?.value,
        nombre: inputProvNombre?.value,
        notas: inputProvNotas?.value,
    });

    if (!guardado) {
        if (mensajeEstado) mensajeEstado.textContent = 'Ingresá un CUIT y un nombre válidos.';
        return;
    }

    if (listaComprobantes.length > 0) {
        sincronizarProveedorEnLista(listaComprobantes, guardado);
        renderizarFilas();
    }

    limpiarFormularioProveedor();
    renderizarProveedores();
});

// 6. Autenticación con Supabase
function actualizarSesionUI(session) {
    usuarioActual = session?.user ?? null;
    const logueado = Boolean(usuarioActual);

    if (pantallaLogin) pantallaLogin.hidden = logueado;
    if (appPrincipal) appPrincipal.hidden = !logueado;

    if (!logueado) {
        if (camaraActiva) {
            detenerCamara().catch(() => { });
            camaraActiva = false;
            if (btnCamara) btnCamara.textContent = 'Iniciar cámara';
        }
        listaComprobantes = [];
        clavesEscaneadas.clear();
        filtrosActivos = {};
        if (tbody) tbody.innerHTML = '';
        if (thead) thead.innerHTML = '';
        if (panelProveedores) panelProveedores.hidden = true;
        if (panelNuevoProveedor) panelNuevoProveedor.hidden = true;
        if (btnCamara) btnCamara.disabled = true;
        if (btnExportar) btnExportar.disabled = true;
        if (btnExportarCSV) btnExportarCSV.disabled = true;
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
            if (textoLoginError) {
                textoLoginError.textContent = 'Email o contraseña incorrectos.';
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
    await supabase.auth.signOut();
});

supabase.auth.getSession().then(({ data: { session } }) => {
    actualizarSesionUI(session);
});

supabase.auth.onAuthStateChange((_event, session) => {
    actualizarSesionUI(session);
});