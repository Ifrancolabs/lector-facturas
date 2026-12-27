import { supabase } from './supabaseClient.js';

let canalActual = null;

export async function enviarEscaneoRemoto(userId, urlQr) {
    const { error } = await supabase.from('escaneos').insert({
        user_id: userId,
        url_qr: urlQr,
    });

    if (error) throw error;
}

export async function eliminarEscaneoRemoto(id) {
    const { error } = await supabase.from('escaneos').delete().eq('id', id);
    if (error) {
        console.error('No se pudo limpiar el escaneo remoto:', error);
    }
}

export function suscribirEscaneosRemotos(userId, onNuevoEscaneo, onEstado) {
    detenerEscuchaRemota();

    canalActual = supabase
        .channel(`escaneos-${userId}`)
        .on(
            'postgres_changes',
            {
                event: 'INSERT',
                schema: 'public',
                table: 'escaneos',
                filter: `user_id=eq.${userId}`,
            },
            (payload) => {
                if (payload?.new) {
                    onNuevoEscaneo(payload.new);
                }
            }
        )
        .subscribe((status) => {
            onEstado?.(status);
        });
}

export function detenerEscuchaRemota() {
    if (canalActual) {
        supabase.removeChannel(canalActual);
        canalActual = null;
    }
}