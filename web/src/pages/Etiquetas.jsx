import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import { Cabecalho, Carregando, ErroMsg, useCarregar } from '../components/comum';
import { useSessao } from '../sessao';

/**
 * Etiquetas QR dos equipamentos. O QR leva ao app do comboio já com o equipamento escolhido
 * (…/celular/#eq=TOKEN); a câmera comum do celular também abre o link.
 */
export function Etiquetas() {
  const { obra } = useSessao();
  const lista = useCarregar(`/obras/${obra.id}/equipamentos`, [obra.id]);
  const [qrs, setQrs] = useState({});
  const [base, setBase] = useState(window.location.origin);

  useEffect(() => {
    if (!lista.dados) return;
    let vivo = true;
    Promise.all(lista.dados.map(async (e) => [e.id, await QRCode.toDataURL(`${base}/celular/#eq=${e.qr_token}`, { margin: 1, width: 360, errorCorrectionLevel: 'M' })]))
      .then((pares) => vivo && setQrs(Object.fromEntries(pares)));
    return () => { vivo = false; };
  }, [lista.dados, base]);

  if (lista.carregando && !lista.dados) return <Carregando />;
  if (lista.erro) return <ErroMsg erro={lista.erro} />;
  const local = /localhost|127\.0\.0\.1/.test(base);
  return (
    <>
      <Cabecalho titulo="Etiquetas QR dos equipamentos" sub={<Link to="/cadastros">← Voltar aos cadastros</Link>}>
        <button onClick={() => window.print()}>Imprimir</button>
      </Cabecalho>
      <div className="cartao filtros nao-imprimir">
        <div className="campo" style={{ maxWidth: 520 }}>
          <label>Endereço do sistema que o celular acessa</label>
          <input value={base} onChange={(e) => setBase(e.target.value.replace(/\/+$/, ''))} />
          <span className="dica" style={{ color: local ? 'var(--alerta)' : 'var(--texto-2)', fontSize: 12 }}>
            {local ? 'Atenção: "localhost" só funciona neste computador. Troque pelo endereço que o celular usa antes de imprimir.' : 'Imprima em papel adesivo e cole perto do tanque de cada máquina, protegido de sol e óleo.'}
          </span>
        </div>
      </div>
      <div className="etiquetas">
        {lista.dados.map((e) => (
          <div key={e.id} className="etiqueta">
            {qrs[e.id] ? <img src={qrs[e.id]} alt={`QR ${e.codigo}`} /> : <div className="qr-vazio" />}
            <div><strong>{e.codigo}</strong><span>{e.descricao}</span><small>{{ HORIMETRO: 'Horímetro', ODOMETRO: 'Odômetro', NENHUM: 'Sem medidor' }[e.medidor]}{e.placa ? ` · ${e.placa}` : ''}</small></div>
          </div>
        ))}
      </div>
    </>
  );
}
