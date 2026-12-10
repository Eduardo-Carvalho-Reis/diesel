import { useEffect, useState } from 'react';
import { get } from '../api';
import { litros, pctSimples } from '../formato';

/** Listas usadas nos formulários (carregadas uma vez por obra). */
export function useReferencias(obraId) {
  const [ref, setRef] = useState(null);
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    let vivo = true;
    Promise.all([
      get(`/obras/${obraId}/reservatorios`), get(`/obras/${obraId}/saldos`), get(`/obras/${obraId}/equipamentos`),
      get(`/obras/${obraId}/fornecedores`), get('/motivos-correcao'), get(`/obras/${obraId}/operadores`), get(`/obras/${obraId}/centros-custo`),
    ]).then(([reservatorios, saldos, equipamentos, fornecedores, motivos, operadores, centros]) => {
      if (!vivo) return;
      const saldoPorId = new Map(saldos.map((s) => [s.reservatorio_id, s]));
      setRef({
        reservatorios: reservatorios.filter((r) => r.ativo).map((r) => ({ ...r, saldo: saldoPorId.get(r.id) })),
        equipamentos, fornecedores, motivos, operadores, centros,
      });
    }).catch(() => vivo && setRef({ erro: true }));
    return () => { vivo = false; };
  }, [obraId, versao]);
  return { ref, atualizar: () => setVersao((v) => v + 1) };
}

/** Caixa com saldo e espaço livre do reservatório escolhido. */
export function InfoReservatorio({ res }) {
  if (!res || !res.saldo) return null;
  const s = res.saldo;
  return (
    <div className="res-mini">
      <strong>{res.codigo}</strong>: saldo {litros(s.saldo_l)} · espaço livre {litros(s.espaco_livre_l)} · ocupação {pctSimples(s.ocupacao)} de {litros(s.capacidade_l)}
    </div>
  );
}

export function SelectReservatorio({ lista, valor, aoMudar, tipo, vazio = 'Selecione…' }) {
  const itens = tipo ? lista.filter((r) => r.tipo === tipo) : lista;
  return (
    <select value={valor} onChange={(e) => aoMudar(e.target.value ? Number(e.target.value) : '')}>
      <option value="">{vazio}</option>
      {itens.map((r) => <option key={r.id} value={r.id}>{r.codigo} — {r.descricao || (r.tipo === 'TANQUE' ? 'Tanque' : 'Comboio')}</option>)}
    </select>
  );
}
