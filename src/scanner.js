import { Html5Qrcode } from 'html5-qrcode';

let html5QrCode = null;
let ultimoTexto = '';
let bloqueoRebote = false;

export function reproducirBip(frecuencia = 880, duracionMs = 120) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = frecuencia;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
        osc.stop();
        ctx.close();
    }, duracionMs);
}

export async function iniciarCamara(elementId, onLectura) {
    if (!html5QrCode) {
        html5QrCode = new Html5Qrcode(elementId);
    }

    await html5QrCode.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        (textoLeido) => {
            if (bloqueoRebote && textoLeido === ultimoTexto) return;

            ultimoTexto = textoLeido;
            bloqueoRebote = true;
            onLectura(textoLeido);

            // Pausa de 2s para no leer la misma factura varias veces seguidas
            setTimeout(() => {
                bloqueoRebote = false;
                ultimoTexto = '';
            }, 2000);
        },
        () => {
            // Errores por frame sin QR se ignoran
        }
    );
}

export async function detenerCamara() {
    if (html5QrCode && html5QrCode.isScanning) {
        await html5QrCode.stop();
    }
}