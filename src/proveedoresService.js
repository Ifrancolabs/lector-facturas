import { supabase } from './supabaseClient.js';

const agendaCache = new Map();
let userIdActual = null;

export function limpiarCuit(valor) {
    return String(valor ?? '').replace(/\D/g, '');
}

async function obtenerUserId() {
    if (userIdActual) return userIdActual;
    const { data } = await supabase.auth.getSession();
    userIdActual = data.session?.user?.id ?? null;
    return userIdActual;
}

function filaAProveedor(row) {
    return {
        cuit: row.cuit,
        tipoDoc: row.tipo_doc || 'CUIT',
        nombre: row.nombre || '',
        ultimoTipoCmp: row.ultimo_tipo_cmp || '',
        notas: row.notas || '',
    };
}

export function limpiarCacheProveedores() {
    agendaCache.clear();
    userIdActual = null;
}

export async function cargarProveedores(userId = null) {
    if (userId) userIdActual = userId;
    const uid = await obtenerUserId();
    if (!uid) {
        agendaCache.clear();
        return [];
    }

    const { data, error } = await supabase
        .from('proveedores')
        .select('cuit, tipo_doc, nombre, ultimo_tipo_cmp, notas')
        .eq('user_id', uid)
        .order('nombre', { ascending: true });

    if (error) {
        console.error('Error al cargar proveedores desde Supabase:', error);
        return obtenerTodosLosProveedores();
    }

    agendaCache.clear();
    (data || []).forEach((row) => {
        const prov = filaAProveedor(row);
        agendaCache.set(prov.cuit, prov);
    });

    return obtenerTodosLosProveedores();
}

export function buscarProveedor(cuit) {
    const clave = limpiarCuit(cuit);
    if (!clave) return null;
    return agendaCache.get(clave) ?? null;
}

export function obtenerTodosLosProveedores() {
    return Array.from(agendaCache.values()).sort((a, b) =>
        a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' })
    );
}

export async function guardarProveedor({
    cuit,
    tipoDoc,
    nombre,
    ultimoTipoCmp,
    notas,
}) {
    const cuitLimpio = limpiarCuit(cuit);
    const nombreLimpio = String(nombre ?? '').trim();
    if (!cuitLimpio || !nombreLimpio) return null;

    const uid = await obtenerUserId();
    if (!uid) {
        console.error('No hay sesión activa para guardar el proveedor.');
        return null;
    }

    const existente = agendaCache.get(cuitLimpio);
    const registro = {
        cuit: cuitLimpio,
        tipoDoc: String(tipoDoc || existente?.tipoDoc || 'CUIT').trim(),
        nombre: nombreLimpio,
        ultimoTipoCmp:
            ultimoTipoCmp !== undefined
                ? String(ultimoTipoCmp).trim()
                : existente?.ultimoTipoCmp || '',
        notas:
            notas !== undefined ? String(notas).trim() : existente?.notas || '',
    };

    // Actualiza en memoria de inmediato para que la UI responda al instante
    agendaCache.set(cuitLimpio, registro);

    const { error } = await supabase.from('proveedores').upsert(
        {
            user_id: uid,
            cuit: registro.cuit,
            tipo_doc: registro.tipoDoc,
            nombre: registro.nombre,
            ultimo_tipo_cmp: registro.ultimoTipoCmp,
            notas: registro.notas,
            updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,cuit' }
    );

    if (error) {
        console.error('Error al guardar proveedor en Supabase:', error);
        if (existente) {
            agendaCache.set(cuitLimpio, existente);
        } else {
            agendaCache.delete(cuitLimpio);
        }
        return null;
    }

    return registro;
}

export async function eliminarProveedor(cuit) {
    const cuitLimpio = limpiarCuit(cuit);
    if (!cuitLimpio) return false;

    const uid = await obtenerUserId();
    if (!uid) return false;

    const { error } = await supabase
        .from('proveedores')
        .delete()
        .eq('user_id', uid)
        .eq('cuit', cuitLimpio);

    if (error) {
        console.error('Error al eliminar proveedor en Supabase:', error);
        return false;
    }

    agendaCache.delete(cuitLimpio);
    return true;
}

export async function eliminarTodosLosProveedores() {
    const uid = await obtenerUserId();
    if (!uid) return false;

    const { error } = await supabase
        .from('proveedores')
        .delete()
        .eq('user_id', uid);

    if (error) {
        console.error('Error al eliminar todos los proveedores en Supabase:', error);
        return false;
    }

    agendaCache.clear();
    return true;
}

export async function aprenderProveedoresDeLista(lista) {
    if (!Array.isArray(lista) || lista.length === 0) return;

    const uid = await obtenerUserId();
    if (!uid) return;

    // Deduplica por CUIT antes de hacer upsert (Postgres rechaza CUITs repetidos en el mismo lote)
    const lote = new Map();
    const ahora = new Date().toISOString();

    lista.forEach((item) => {
        const cuit = limpiarCuit(item.filaOriginal?.['Nro. Doc. Emisor']);
        const nombreEntrante = String(
            item.emisor || item.filaOriginal?.['Denominación Emisor'] || ''
        ).trim();

        if (!cuit || !nombreEntrante || nombreEntrante.startsWith('Sin nombre (CUIT')) {
            return;
        }

        const existente = agendaCache.get(cuit);
        const tipoDoc =
            String(item.filaOriginal?.['Tipo Doc. Emisor'] || existente?.tipoDoc || 'CUIT').trim();
        const ultimoTipoCmp =
            String(item.tipoTexto || item.filaOriginal?.['Tipo'] || existente?.ultimoTipoCmp || '').trim();

        // Si ya tenías un nombre personalizado y notas, los respeta
        const nombreExistente = existente?.nombre?.trim() || '';
        const nombreFinal =
            nombreExistente && !nombreExistente.startsWith('Sin nombre (CUIT')
                ? nombreExistente
                : nombreEntrante;
        const notasFinal = existente?.notas || '';

        const cambio =
            !existente ||
            existente.nombre !== nombreFinal ||
            existente.tipoDoc !== tipoDoc ||
            existente.ultimoTipoCmp !== ultimoTipoCmp;

        if (!cambio) return;

        const prov = {
            cuit,
            tipoDoc,
            nombre: nombreFinal,
            ultimoTipoCmp,
            notas: notasFinal,
        };

        agendaCache.set(cuit, prov);
        lote.set(cuit, {
            user_id: uid,
            cuit: prov.cuit,
            tipo_doc: prov.tipoDoc,
            nombre: prov.nombre,
            ultimo_tipo_cmp: prov.ultimoTipoCmp,
            notas: prov.notas,
            updated_at: ahora,
        });
    });

    if (lote.size === 0) return;

    const { error } = await supabase
        .from('proveedores')
        .upsert(Array.from(lote.values()), { onConflict: 'user_id,cuit' });

    if (error) {
        console.error('Error al sincronizar proveedores del archivo:', error);
    }
}