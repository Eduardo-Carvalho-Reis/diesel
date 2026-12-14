import { useState } from 'react';

/*
 * Gráficos simples em SVG, sem biblioteca. Uma série por gráfico (o título diz o que é; sem legenda).
 * Cores validadas para daltonismo e contraste contra fundo branco: azul #3b74d1, âmbar #c98316.
 * Barras finas com ponta arredondada, 2 px de espaço entre barras, grade discreta, dica ao passar o mouse.
 */
export const COR_SERIE = '#3b74d1';

function escalaBonita(max) {
  if (max <= 0) return { topo: 1, passos: [0, 1] };
  const bruto = max / 4;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * pot).find((p) => p >= bruto);
  const topo = Math.ceil(max / passo) * passo;
  const passos = []; for (let v = 0; v <= topo + 1e-9; v += passo) passos.push(v);
  return { topo, passos };
}

/** Barra vertical com cantos arredondados só em cima (ancorada na base). */
function caminhoBarra(x, y, w, h, r = 4) {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

/**
 * Colunas por dia. dados: [{ rotulo, valor, dica }], formatar(v) para eixo e dica.
 */
export function Colunas({ dados, formatar, altura = 220, cor = COR_SERIE, rotuloX }) {
  const [foco, setFoco] = useState(null);
  const L = 980; const margemE = 64; const margemD = 8; const margemT = 12; const margemB = 26;
  const larguraPlot = L - margemE - margemD; const alturaPlot = altura - margemT - margemB;
  const { topo, passos } = escalaBonita(Math.max(0, ...dados.map((d) => d.valor)));
  const passoX = larguraPlot / Math.max(1, dados.length);
  const larguraBarra = Math.max(2, Math.min(28, passoX - 2)); // 2 px de espaço entre barras
  const y = (v) => margemT + alturaPlot - (v / topo) * alturaPlot;
  const cadaRotulo = Math.ceil(dados.length / 10);
  const f = dados[foco];
  return (
    <div className="grafico" onMouseLeave={() => setFoco(null)}>
      <svg viewBox={`0 0 ${L} ${altura}`} role="img" aria-label="Gráfico de colunas" style={{ width: '100%', height: 'auto' }}>
        {passos.map((p) => (
          <g key={p}>
            <line x1={margemE} x2={L - margemD} y1={y(p)} y2={y(p)} stroke="var(--grade-grafico)" strokeWidth="1" />
            <text x={margemE - 8} y={y(p) + 4} textAnchor="end" className="eixo">{formatar(p)}</text>
          </g>
        ))}
        {dados.map((d, i) => {
          const x = margemE + i * passoX + (passoX - larguraBarra) / 2;
          return (
            <g key={i} onMouseEnter={() => setFoco(i)}>
              {/* área de toque maior que a barra */}
              <rect x={margemE + i * passoX} y={margemT} width={passoX} height={alturaPlot} fill={foco === i ? 'var(--foco-grafico)' : 'transparent'} />
              <path d={caminhoBarra(x, y(d.valor), larguraBarra, alturaPlot + margemT - y(d.valor))} fill={cor} />
              {i % cadaRotulo === 0 && <text x={margemE + i * passoX + passoX / 2} y={altura - 8} textAnchor="middle" className="eixo">{rotuloX ? rotuloX(d) : d.rotulo}</text>}
            </g>
          );
        })}
        <line x1={margemE} x2={L - margemD} y1={margemT + alturaPlot} y2={margemT + alturaPlot} stroke="var(--eixo-grafico)" strokeWidth="1" />
      </svg>
      {f && (
        <div className="dica-grafico" style={{ left: `${((margemE + foco * passoX + passoX / 2) / L) * 100}%` }}>
          <strong>{f.dica || f.rotulo}</strong>
          <span><i style={{ background: cor }} />{formatar(f.valor)}</span>
          {f.extra && <span>{f.extra}</span>}
        </div>
      )}
    </div>
  );
}

/** Barras horizontais com rótulo e valor escritos (para listas como "litros por equipamento"). */
export function Barras({ dados, formatar, cor = COR_SERIE }) {
  const max = Math.max(0, ...dados.map((d) => d.valor)) || 1;
  return (
    <div className="barras-h">
      {dados.map((d) => (
        <div key={d.rotulo} className="barra-h" title={d.dica || ''}>
          <span className="rot">{d.rotulo}</span>
          <span className="trilho"><span style={{ width: `${(d.valor / max) * 100}%`, background: cor }} /></span>
          <span className="val num">{formatar(d.valor)}</span>
        </div>
      ))}
    </div>
  );
}
