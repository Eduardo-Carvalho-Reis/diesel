import { useEffect, useRef, useState } from 'react';

/** Extrai o token do QR: aceita o link da etiqueta (…/celular/#eq=TOKEN) ou o token puro. */
export function tokenDoQR(texto) {
  const t = String(texto || '').trim();
  const m = t.match(/[#?&]eq=([a-f0-9]{16,64})/i);
  if (m) return m[1].toLowerCase();
  return /^[a-f0-9]{16,64}$/i.test(t) ? t.toLowerCase() : null;
}

export const leitorDisponivel = () => 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

/** Câmera traseira lendo QR code (BarcodeDetector do navegador). */
export function LeitorQR({ aoLer, aoFechar }) {
  const video = useRef(null);
  const [erro, setErro] = useState(null);

  useEffect(() => {
    let fluxo; let parar = false; let timer;
    (async () => {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (parar) return;
        video.current.srcObject = fluxo;
        await video.current.play();
        const procurar = async () => {
          if (parar) return;
          try {
            const achados = await detector.detect(video.current);
            const token = achados.map((a) => tokenDoQR(a.rawValue)).find(Boolean);
            if (token) { if (navigator.vibrate) navigator.vibrate(80); aoLer(token); return; }
          } catch { /* quadro sem imagem ainda */ }
          timer = setTimeout(procurar, 250);
        };
        procurar();
      } catch (e) {
        setErro(e && e.name === 'NotAllowedError' ? 'Permita o uso da câmera para ler o QR code.' : 'Não foi possível abrir a câmera.');
      }
    })();
    return () => { parar = true; clearTimeout(timer); if (fluxo) fluxo.getTracks().forEach((t) => t.stop()); };
  }, [aoLer]);

  return (
    <div className="qr-tela">
      {erro ? <div className="aviso erro">{erro}</div> : <video ref={video} playsInline muted />}
      <div className="qr-mira" />
      <p>Aponte para a etiqueta QR do equipamento</p>
      <button className="grande secundario" onClick={aoFechar}>Cancelar</button>
    </div>
  );
}
