import * as XLSX from 'xlsx';
import {
    aprenderProveedoresDeLista,
    buscarProveedor,
    guardarProveedor,
    limpiarCuit,
} from './proveedoresService.js';
// Encabezados del Excel de ARCA (se usan para la tabla en pantalla y para exportar .xlsx)
export const COLUMNAS_ARCA = [
    'Fecha',
    'Tipo',
    'Punto de Venta',
    'Número Desde',
    'Número Hasta',
    'Cód. Autorización',
    'Tipo Doc. Emisor',
    'Nro. Doc. Emisor',
    'Denominación Emisor',
    'Tipo Doc. Receptor',
    'Nro. Doc. Receptor',
    'Tipo Cambio',
    'Moneda',
    'Neto Grav. IVA 0%',
    'IVA 2,5%',
    'Neto Grav. IVA 2,5%',
    'IVA 5%',
    'Neto Grav. IVA 5%',
    'IVA 10,5%',
    'Neto Grav. IVA 10,5%',
    'IVA 21%',
    'Neto Grav. IVA 21%',
    'IVA 27%',
    'Neto Grav. IVA 27%',
    'Neto Gravado Total',
    'Neto No Gravado',
    'Op. Exentas',
    'Otros Tributos',
    'Total IVA',
    'Imp. Total',
];

// Equivalencia exacta: encabezado Excel -> encabezado CSV oficial de ARCA
const EXCEL_A_CSV_HEADER = {
    Fecha: 'Fecha de Emisión',
    Tipo: 'Tipo de Comprobante',
    'Neto Grav. IVA 0%': 'Imp. Neto Gravado IVA 0%',
    'Neto Grav. IVA 2,5%': 'Imp. Neto Gravado IVA 2,5%',
    'Neto Grav. IVA 5%': 'Imp. Neto Gravado IVA 5%',
    'Neto Grav. IVA 10,5%': 'Imp. Neto Gravado IVA 10,5%',
    'Neto Grav. IVA 21%': 'Imp. Neto Gravado IVA 21%',
    'Neto Grav. IVA 27%': 'Imp. Neto Gravado IVA 27%',
    'Neto Gravado Total': 'Imp. Neto Gravado Total',
    'Neto No Gravado': 'Imp. Neto No Gravado',
    'Op. Exentas': 'Imp. Op. Exentas',
};

const COLUMNAS_IMPORTE_CSV = new Set([
    'Tipo Cambio',
    'Neto Grav. IVA 0%',
    'IVA 2,5%',
    'Neto Grav. IVA 2,5%',
    'IVA 5%',
    'Neto Grav. IVA 5%',
    'IVA 10,5%',
    'Neto Grav. IVA 10,5%',
    'IVA 21%',
    'Neto Grav. IVA 21%',
    'IVA 27%',
    'Neto Grav. IVA 27%',
    'Neto Gravado Total',
    'Neto No Gravado',
    'Op. Exentas',
    'Otros Tributos',
    'Total IVA',
    'Imp. Total',
]);

const MAPA_COD_A_TIPO_DOC = {
    80: 'CUIT',
    86: 'CUIL',
    96: 'DNI',
    99: 'Sin identificar',
};

const MAPA_TIPO_DOC_A_COD = {
    CUIT: '80',
    CUIL: '86',
    DNI: '96',
    'SIN IDENTIFICAR': '99',
};

function parsearImporte(valor) {
    if (typeof valor === 'number') return valor;
    const limpio = String(valor ?? '').trim();
    if (!limpio) return 0;
    if (limpio.includes(',')) {
        return Number(limpio.replace(/\./g, '').replace(',', '.')) || 0;
    }
    return Number(limpio) || 0;
}

function formatearDecimalARCA(valor) {
    return parsearImporte(valor).toFixed(2).replace('.', ',');
}

function fechaAFormatoExcel(fecha) {
    const texto = String(fecha ?? '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
        const [anio, mes, dia] = texto.split('-');
        return `${dia}/${mes}/${anio}`;
    }
    return texto;
}

function fechaAFormatoISO(fecha) {
    const texto = String(fecha ?? '').trim();
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(texto)) {
        const [dia, mes, anio] = texto.split('/');
        return `${anio}-${mes}-${dia}`;
    }
    return texto;
}

function tipoDocACodigo(valor) {
    const texto = String(valor ?? '').trim();
    if (!texto) return '';
    return MAPA_TIPO_DOC_A_COD[texto.toUpperCase()] ?? texto;
}

function extraerCodigoTipo(valor) {
    return String(valor ?? '').split('-')[0].trim();
}

function parsearLineaCSV(linea, separador) {
    const resultado = [];
    let actual = '';
    let enComillas = false;

    for (let i = 0; i < linea.length; i++) {
        const ch = linea[i];
        if (ch === '"') {
            if (enComillas && linea[i + 1] === '"') {
                actual += '"';
                i++;
            } else {
                enComillas = !enComillas;
            }
        } else if (ch === separador && !enComillas) {
            resultado.push(actual.trim());
            actual = '';
        } else {
            actual += ch;
        }
    }
    resultado.push(actual.trim());
    return resultado;
}

function leerFilasDesdeCSV(texto) {
    const lineas = texto
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .filter((l) => l.trim() !== '');

    if (lineas.length === 0) return [];

    const separador = lineas[0].includes(';') ? ';' : ',';
    const encabezados = parsearLineaCSV(lineas[0], separador);

    return lineas.slice(1).map((linea) => {
        const celdas = parsearLineaCSV(linea, separador);
        const fila = {};
        encabezados.forEach((col, idx) => {
            fila[col] = celdas[idx] ?? '';
        });
        return fila;
    });
}

function normalizarFilaEntrada(filaCruda) {
    const normalizada = {};
    COLUMNAS_ARCA.forEach((colExcel) => {
        const colCSV = EXCEL_A_CSV_HEADER[colExcel];
        const valor =
            filaCruda[colExcel] !== undefined
                ? filaCruda[colExcel]
                : colCSV && filaCruda[colCSV] !== undefined
                    ? filaCruda[colCSV]
                    : '';
        normalizada[colExcel] = valor;
    });

    if (normalizada['Cód. Autorización'] !== '') {
        normalizada['Cód. Autorización'] = String(normalizada['Cód. Autorización']).trim();
    }
    return normalizada;
}

export async function leerArchivoAFIP(file) {
    const esCSV = file.name.toLowerCase().endsWith('.csv');
    let filasCrudas = [];

    if (esCSV) {
        filasCrudas = leerFilasDesdeCSV(await file.text());
    } else {
        const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        const hoja = workbook.Sheets[workbook.SheetNames[0]];
        const matriz = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: '' });
        const filaHeader = matriz.findIndex((fila) =>
            fila.some((celda) => {
                const t = String(celda).trim().toLowerCase();
                return t === 'fecha' || t === 'fecha de emisión' || t === 'fecha de emision';
            })
        );
        const range = filaHeader >= 0 ? filaHeader : 0;
        filasCrudas = XLSX.utils.sheet_to_json(hoja, { range, defval: '' });
    }

    const lista = filasCrudas
        .map(normalizarFilaEntrada)
        .filter((f) => f['Fecha'] !== '' || f['Cód. Autorización'] !== '')
        .map((fila) => {
            const tipoTexto = String(fila['Tipo'] ?? '').trim();
            const tipoCmp = extraerCodigoTipo(tipoTexto);
            const ptoVta = String(fila['Punto de Venta'] ?? '').trim().padStart(5, '0');
            const nroCmp = String(fila['Número Desde'] ?? '').trim().padStart(8, '0');
            const cae = String(fila['Cód. Autorización'] ?? '').trim();

            return {
                fecha: String(fila['Fecha'] ?? ''),
                tipoTexto,
                tipoCmp,
                ptoVta,
                nroCmp,
                cae,
                emisor: String(fila['Denominación Emisor'] ?? ''),
                importe: parsearImporte(fila['Imp. Total']),
                importeQR: null,
                estado: 'PENDIENTE',
                claveRespaldo: `${tipoCmp}-${ptoVta}-${nroCmp}`,
                filaOriginal: fila,
            };
        });
    await aprenderProveedoresDeLista(lista);
    return lista;
}

export function decodificarQR(urlQR) {
    if (!urlQR || !urlQR.includes('?p=')) {
        throw new Error('El QR no corresponde a un comprobante válido de AFIP/ARCA.');
    }

    const base64 = urlQR.split('?p=')[1].trim();
    const datos = JSON.parse(atob(base64));

    return {
        fecha: fechaAFormatoExcel(datos.fecha),
        cuit: String(datos.cuit ?? ''),
        ptoVtaNum: datos.ptoVta ?? '',
        ptoVta: String(datos.ptoVta ?? '').padStart(5, '0'),
        tipoCmp: String(datos.tipoCmp ?? ''),
        nroCmpNum: datos.nroCmp ?? '',
        nroCmp: String(datos.nroCmp ?? '').padStart(8, '0'),
        importe: Number(datos.importe) || 0,
        moneda: datos.moneda === 'PES' ? '$' : (datos.moneda ?? '$'),
        tipoCambio: Number(datos.ctz) || 1,
        tipoDocRec: MAPA_COD_A_TIPO_DOC[datos.tipoDocRec] ?? String(datos.tipoDocRec ?? ''),
        nroDocRec: String(datos.nroDocRec ?? ''),
        cae: String(datos.codAut ?? '').trim(),
    };
}

export function cruzarComprobante(lista, datosQR, clavesEscaneadas) {
    const claveUnica = datosQR.cae || `${datosQR.tipoCmp}-${datosQR.ptoVta}-${datosQR.nroCmp}`;

    if (clavesEscaneadas.has(claveUnica)) {
        return { tipo: 'DUPLICADO', registro: null };
    }
    clavesEscaneadas.add(claveUnica);

    const claveRespaldoQR = `${datosQR.tipoCmp}-${datosQR.ptoVta}-${datosQR.nroCmp}`;

    const coincidencia = lista.find(
        (item) =>
            (datosQR.cae && item.cae === datosQR.cae) ||
            item.claveRespaldo === claveRespaldoQR
    );

    if (coincidencia) {
        coincidencia.importeQR = datosQR.importe;
        const diferencia = Math.abs(coincidencia.importe - datosQR.importe);
        coincidencia.estado = diferencia <= 0.05 ? 'COINCIDE' : 'DIFERENCIA';
        return { tipo: 'ACTUALIZADO', registro: coincidencia };
    }

    const proveedor = buscarProveedor(datosQR.cuit);
    const cuitLimpio = limpiarCuit(datosQR.cuit);
    const nombreEmisor = proveedor
        ? proveedor.nombre
        : `Sin nombre (CUIT ${cuitLimpio})`;
    const tipoDocEmisor = proveedor?.tipoDoc || 'CUIT';

    const filaNueva = Object.fromEntries(
        COLUMNAS_ARCA.map((col) => [col, COLUMNAS_IMPORTE_CSV.has(col) ? 0 : ''])
    );
    filaNueva['Fecha'] = datosQR.fecha;
    filaNueva['Tipo'] = datosQR.tipoCmp;
    filaNueva['Punto de Venta'] = datosQR.ptoVtaNum;
    filaNueva['Número Desde'] = datosQR.nroCmpNum;
    filaNueva['Número Hasta'] = datosQR.nroCmpNum;
    filaNueva['Cód. Autorización'] = datosQR.cae;
    filaNueva['Tipo Doc. Emisor'] = tipoDocEmisor;
    filaNueva['Nro. Doc. Emisor'] = cuitLimpio;
    filaNueva['Denominación Emisor'] = nombreEmisor;
    filaNueva['Tipo Doc. Receptor'] = datosQR.tipoDocRec;
    filaNueva['Nro. Doc. Receptor'] = datosQR.nroDocRec;
    filaNueva['Tipo Cambio'] = datosQR.tipoCambio;
    filaNueva['Moneda'] = datosQR.moneda;
    filaNueva['Imp. Total'] = datosQR.importe;

    const nuevo = {
        fecha: datosQR.fecha,
        tipoTexto: datosQR.tipoCmp,
        tipoCmp: datosQR.tipoCmp,
        ptoVta: datosQR.ptoVta,
        nroCmp: datosQR.nroCmp,
        cae: datosQR.cae,
        emisor: nombreEmisor,
        importe: 0,
        importeQR: datosQR.importe,
        estado: 'NO_EN_AFIP',
        claveRespaldo: claveRespaldoQR,
        filaOriginal: filaNueva,
    };

    lista.push(nuevo);
    return {
        tipo: 'NUEVO',
        registro: nuevo,
        proveedorDesconocido: !proveedor,
    };
}

export function exportarExcel(
    lista,
    nombreArchivo = 'comprobantes_verificados.xlsx',
    incluirControl = true
) {
    const filas = lista.map((item) => {
        const fila = {};
        COLUMNAS_ARCA.forEach((col) => {
            fila[col] = item.filaOriginal?.[col] ?? '';
        });
        if (incluirControl) {
            fila['Estado'] = item.estado;
            fila['Importe QR'] = item.importeQR ?? '';
            fila['Diferencia'] =
                item.importeQR !== null ? Number((item.importe - item.importeQR).toFixed(2)) : '';
        }
        return fila;
    });

    const encabezados = incluirControl
        ? [...COLUMNAS_ARCA, 'Estado', 'Importe QR', 'Diferencia']
        : [...COLUMNAS_ARCA];

    const hoja = XLSX.utils.json_to_sheet(filas, { header: encabezados });
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, 'Comprobantes');
    XLSX.writeFile(libro, nombreArchivo);
}

/**
 * Exporta un CSV idéntico al formato oficial de ARCA (listo para importar en Holistor):
 * - incluirControl = false (por defecto): solo las 30 columnas exactas de ARCA.
 * - incluirControl = true: agrega Estado, Importe QR y Diferencia al final.
 */
export function exportarCSV(
    lista,
    nombreArchivo = 'comprobantes_verificados.csv',
    separador = ';',
    incluirControl = false
) {
    const encabezadosBase = COLUMNAS_ARCA.map((col) => EXCEL_A_CSV_HEADER[col] ?? col);
    const encabezados = incluirControl
        ? [...encabezadosBase, 'Estado', 'Importe QR', 'Diferencia']
        : encabezadosBase;

    const limpiarValor = (val) => String(val ?? '').replace(/[\r\n;]/g, ' ').trim();

    // Encabezados entre comillas dobles, igual que ARCA
    const lineas = [encabezados.map((h) => `"${h}"`).join(separador)];

    lista.forEach((item) => {
        const valores = COLUMNAS_ARCA.map((col) => {
            const raw = item.filaOriginal?.[col] ?? '';
            if (col === 'Fecha') return fechaAFormatoISO(raw);
            if (col === 'Tipo') return extraerCodigoTipo(raw);
            if (col === 'Tipo Doc. Emisor' || col === 'Tipo Doc. Receptor') return tipoDocACodigo(raw);
            if (col === 'Cód. Autorización') return String(raw).trim();
            if (COLUMNAS_IMPORTE_CSV.has(col)) return formatearDecimalARCA(raw);
            return limpiarValor(raw);
        });

        if (incluirControl) {
            valores.push(
                item.estado,
                item.importeQR !== null ? formatearDecimalARCA(item.importeQR) : '',
                item.importeQR !== null ? formatearDecimalARCA(item.importe - item.importeQR) : ''
            );
        }

        lineas.push(valores.join(separador));
    });

    const blob = new Blob([lineas.join('\n') + '\n'], {
        type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = nombreArchivo;
    link.click();

    URL.revokeObjectURL(url);
}

export function actualizarCelda(item, columna, nuevoValor) {
    const limpio = String(nuevoValor ?? '').trim();

    // Si es una columna numérica, la guarda como número para no romper Excel ni el formato CSV
    if (COLUMNAS_IMPORTE_CSV.has(columna)) {
        item.filaOriginal[columna] = limpio === '' ? 0 : parsearImporte(limpio);
    } else {
        item.filaOriginal[columna] = limpio;
    }

    // Sincroniza los campos que usa el lector QR
    if (columna === 'Fecha') item.fecha = limpio;
    if (columna === 'Tipo') {
        item.tipoTexto = limpio;
        item.tipoCmp = extraerCodigoTipo(limpio);
    }
    if (columna === 'Punto de Venta') item.ptoVta = limpio.padStart(5, '0');
    if (columna === 'Número Desde') item.nroCmp = limpio.padStart(8, '0');
    if (columna === 'Cód. Autorización') item.cae = limpio;
    if (columna === 'Denominación Emisor') {
        item.emisor = limpio;
        guardarProveedor({
            cuit: item.filaOriginal?.['Nro. Doc. Emisor'],
            tipoDoc: item.filaOriginal?.['Tipo Doc. Emisor'],
            nombre: limpio,
            ultimoTipoCmp: item.tipoTexto,
        });
    }

    item.claveRespaldo = `${item.tipoCmp}-${item.ptoVta}-${item.nroCmp}`;

    // Si ya tenía QR y editás el Imp. Total, recalcula si ahora coincide
    if (columna === 'Imp. Total') {
        item.importe = parsearImporte(limpio);
        if (item.importeQR !== null) {
            const diferencia = Math.abs(item.importe - item.importeQR);
            item.estado = diferencia <= 0.05 ? 'COINCIDE' : 'DIFERENCIA';
        }
    }
}

export function sincronizarProveedorEnLista(lista, proveedor) {
    if (!proveedor?.cuit) return;
    const cuitBuscado = limpiarCuit(proveedor.cuit);

    lista.forEach((item) => {
        const cuitItem = limpiarCuit(item.filaOriginal?.['Nro. Doc. Emisor']);
        if (cuitItem === cuitBuscado) {
            item.emisor = proveedor.nombre;
            item.filaOriginal['Denominación Emisor'] = proveedor.nombre;
            if (proveedor.tipoDoc) {
                item.filaOriginal['Tipo Doc. Emisor'] = proveedor.tipoDoc;
            }
        }
    });
}