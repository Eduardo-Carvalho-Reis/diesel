/**
 * Troca os números internos do banco (ids) da auditoria pelos códigos e nomes que as pessoas conhecem:
 * "EQUIPAMENTO 2" vira "CB-28 — Caminhão basculante"; "equipamento_id: 1" vira o código do equipamento.
 * Só lê; o registro de auditoria continua guardado exatamente como foi gravado.
 */
const db = require('../db');

// tabela, colunas para o nome e como montar o nome
const FONTES = {
  equipamentos: { cols: ['codigo', 'descricao'], nome: (r) => `${r.codigo} — ${r.descricao}` },
  reservatorios: { cols: ['codigo', 'tipo'], nome: (r) => `${r.codigo} (${r.tipo === 'TANQUE' ? 'tanque' : 'comboio'})` },
  fornecedores: { cols: ['nome'], nome: (r) => r.nome },
  operadores: { cols: ['nome'], nome: (r) => r.nome },
  terceiros: { cols: ['nome'], nome: (r) => r.nome },
  centros_custo: { cols: ['codigo', 'descricao'], nome: (r) => `${r.codigo} — ${r.descricao}` },
  motivos_correcao: { cols: ['descricao'], nome: (r) => r.descricao },
  usuarios: { cols: ['nome'], nome: (r) => r.nome },
  obras: { cols: ['codigo', 'nome'], nome: (r) => `${r.codigo} — ${r.nome}` },
  notas_fiscais: { cols: ['numero', 'serie'], nome: (r) => `NF ${r.numero}${r.serie && r.serie !== '1' ? `/${r.serie}` : ''}` },
  anexos: { cols: ['nome_arquivo'], nome: (r) => r.nome_arquivo },
  fechamentos_diarios: { cols: ['data', 'reservatorio_id'], nome: (r) => `dia ${String(r.data instanceof Date ? r.data.toISOString() : r.data).slice(0, 10).split('-').reverse().join('/')}` },
};

// Entidade da auditoria → tabela
const ENTIDADE = {
  EQUIPAMENTO: 'equipamentos', RESERVATORIO: 'reservatorios', FORNECEDOR: 'fornecedores', OPERADOR: 'operadores', TERCEIRO: 'terceiros',
  CENTRO_CUSTO: 'centros_custo', MOTIVO_CORRECAO: 'motivos_correcao', USUARIO: 'usuarios', OBRA: 'obras', NOTA_FISCAL: 'notas_fiscais',
  ANEXO: 'anexos', FECHAMENTO: 'fechamentos_diarios',
};

// Campo "..._id" dos detalhes → tabela
const CAMPO = {
  equipamento_id: 'equipamentos', reservatorio_id: 'reservatorios', reservatorio_origem_id: 'reservatorios', reservatorio_destino_id: 'reservatorios',
  origem_id: 'reservatorios', destino_id: 'reservatorios', fornecedor_id: 'fornecedores', operador_id: 'operadores', terceiro_id: 'terceiros',
  centro_custo_id: 'centros_custo', motivo_correcao_id: 'motivos_correcao', usuario_id: 'usuarios', criado_por_id: 'usuarios',
  decidido_por_id: 'usuarios', fechado_por_id: 'usuarios', reaberto_por_id: 'usuarios', obra_id: 'obras', obra_atual_id: 'obras',
  nota_fiscal_id: 'notas_fiscais',
};

const objeto = (v) => {
  if (!v) return null;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return null; } }
  return typeof v === 'object' ? v : null;
};

async function nomear(itens) {
  const pedidos = {}; // tabela → Set(ids)
  const pedir = (tabela, idv) => {
    const n = Number(idv);
    if (!tabela || !Number.isInteger(n) || n <= 0) return;
    (pedidos[tabela] ||= new Set()).add(n);
  };
  const lidos = itens.map((a) => {
    const antes = objeto(a.dados_antes); const depois = objeto(a.dados_depois);
    pedir(ENTIDADE[a.entidade], a.entidade_id);
    for (const d of [antes, depois]) {
      if (!d || Array.isArray(d)) continue;
      for (const [k, v] of Object.entries(d)) pedir(CAMPO[k], v);
    }
    // Perfis por obra: lista [{ obra_id, perfil }]
    for (const d of [antes, depois]) if (Array.isArray(d)) for (const x of d) if (x && x.obra_id) pedir('obras', x.obra_id);
    return { antes, depois };
  });

  const nomes = {}; // 'tabela:id' → nome
  await Promise.all(Object.entries(pedidos).map(async ([tabela, ids]) => {
    const f = FONTES[tabela];
    const linhas = await db(tabela).whereIn('id', [...ids]).select('id', ...f.cols);
    for (const r of linhas) nomes[`${tabela}:${r.id}`] = f.nome(r);
  }));

  return itens.map((a, i) => {
    const { antes, depois } = lidos[i];
    const refs = {};
    for (const d of [antes, depois]) {
      if (!d || Array.isArray(d)) continue;
      for (const [k, v] of Object.entries(d)) {
        const nome = CAMPO[k] && nomes[`${CAMPO[k]}:${Number(v)}`];
        if (nome) refs[`${k}:${v}`] = nome;
      }
    }
    for (const d of [antes, depois]) if (Array.isArray(d)) for (const x of d) if (x && nomes[`obras:${x.obra_id}`]) refs[`obra_id:${x.obra_id}`] = nomes[`obras:${x.obra_id}`];
    const tabela = ENTIDADE[a.entidade];
    const alvo = tabela ? nomes[`${tabela}:${Number(a.entidade_id)}`] || null : null;
    return { ...a, dados_antes: antes, dados_depois: depois, alvo, refs };
  });
}

module.exports = { nomear };
