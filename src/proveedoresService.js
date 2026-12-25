const STORAGE_PROVEEDORES = 'lector_qr_proveedores_v2';

let cacheAgenda = null;

export function limpiarCuit(valor) {
    return String(valor ?? '').replace(/\D/g, '');
}

function esNombreValido(nombre) {
    const limpio = String(nombre ?? '').trim();
    if (!limpio) return false;
    if (limpio === 'No encontrado en AFIP') return false;
    if (limpio.startsWith('Sin nombre')) return false;
    return true;
}

function leerAgenda() {
    if (cacheAgenda) return cacheAgenda;

    try {
        const guardado = JSON.parse(localStorage.getItem(STORAGE_PROVEEDORES) || '{}');
        cacheAgenda = guardado && typeof guardado === 'object' ? guardado : {};
    } catch {
        cacheAgenda = {};
    }

    return cacheAgenda;
}

function persistirAgenda(agenda) {
    cacheAgenda = agenda;
    localStorage.setItem(STORAGE_PROVEEDORES, JSON.stringify(agenda));
}

/**
 * Devuelve el objeto completo del proveedor o null si no existe.
 */
export function buscarProveedor(cuit) {
    const clave = limpiarCuit(cuit);
    if (!clave) return null;
    return leerAgenda()[clave] ?? null;
}

/**
 * Devuelve todos los proveedores como lista ordenada alfabéticamente por nombre.
 */
export function obtenerTodosLosProveedores() {
    const agenda = leerAgenda();
    return Object.values(agenda).sort((a, b) =>
        a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' })
    );
}

/**
 * Crea o actualiza un proveedor conservando los datos previos que no se pasen.
 */
export function guardarProveedor({ cuit, tipoDoc, nombre, ultimoTipoCmp, notas }) {
    const clave = limpiarCuit(cuit);
    if (!clave || !esNombreValido(nombre)) return null;

    const agenda = leerAgenda();
    const existente = agenda[clave] || {};

    const registro = {
        cuit: clave,
        tipoDoc: String(tipoDoc ?? existente.tipoDoc ?? 'CUIT').trim() || 'CUIT',
        nombre: String(nombre).trim(),
        ultimoTipoCmp: String(ultimoTipoCmp ?? existente.ultimoTipoCmp ?? '').trim(),
        notas: notas !== undefined ? String(notas).trim() : (existente.notas ?? ''),
    };

    agenda[clave] = registro;
    persistirAgenda(agenda);
    return registro;
}

/**
 * Elimina un proveedor de la agenda por su CUIT.
 */
export function eliminarProveedor(cuit) {
    const clave = limpiarCuit(cuit);
    if (!clave) return false;

    const agenda = leerAgenda();
    if (!agenda[clave]) return false;

    delete agenda[clave];
    persistirAgenda(agenda);
    return true;
}

/**
 * Recorre todas las filas de un Excel/CSV recién cargado y guarda los emisores en una sola escritura.
 */
export function aprenderProveedoresDeLista(lista) {
    const agenda = leerAgenda();
    let huboCambios = false;

    lista.forEach((item) => {
        const fila = item.filaOriginal || {};
        const clave = limpiarCuit(fila['Nro. Doc. Emisor']);
        const nombre = String(fila['Denominación Emisor'] ?? item.emisor ?? '').trim();

        if (!clave || !esNombreValido(nombre)) return;

        const tipoDoc = String(fila['Tipo Doc. Emisor'] ?? '').trim() || 'CUIT';
        const ultimoTipoCmp = String(fila['Tipo'] ?? item.tipoTexto ?? '').trim();
        const existente = agenda[clave];

        const cambio =
            !existente ||
            existente.nombre !== nombre ||
            existente.tipoDoc !== tipoDoc ||
            (ultimoTipoCmp && existente.ultimoTipoCmp !== ultimoTipoCmp);

        if (cambio) {
            agenda[clave] = {
                cuit: clave,
                tipoDoc,
                nombre,
                ultimoTipoCmp: ultimoTipoCmp || existente?.ultimoTipoCmp || '',
                notas: existente?.notas ?? '',
            };
            huboCambios = true;
        }
    });

    if (huboCambios) {
        persistirAgenda(agenda);
    }
}