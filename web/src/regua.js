import { litrosPelaRegua } from './arqueamento';
import { lerNumero, litros } from './formato';

/** Aceita a unidade escrita junto: "100 cm", "100CM", "2.500 L", "2500 litros". */
const semUnidade = (txt, unidade) => String(txt ?? '').replace(unidade, '').trim();
const CM = /s*(cm|cent[ií]metros?)s*$/i;
const LITROS = /s*(l|lt|lts|litros?)s*$/i;

export const temFormato = (res) => !!res && !!res.formato && res.formato !== 'NENHUM';

/**
 * Lê os campos "litros" e "altura na régua" de uma medição.
 * Litros digitados valem mais que a conta; sem eles, o reservatório com formato cadastrado calcula pela régua.
 * Devolve { corpo: { volume_medido_l?, regua_cm? }, litros, aviso, erro }.
 */
export function lerMedicao(res, volumeTxt, cmTxt) {
  const v = lerNumero(semUnidade(volumeTxt, LITROS)); const cm = lerNumero(semUnidade(cmTxt, CM));
  if (Number.isNaN(cm) || (cm !== null && cm < 0)) return { erro: 'Altura da régua inválida.' };
  if (Number.isNaN(v) || (v !== null && v < 0)) return { erro: 'Litros inválidos.' };
  const conta = res && cm !== null && temFormato(res) ? litrosPelaRegua(res, cm) : null;
  if (conta?.erro) return { erro: conta.erro };
  if (v !== null) return { corpo: { volume_medido_l: v, regua_cm: cm ?? undefined }, litros: v };
  if (conta) return { corpo: { regua_cm: cm }, litros: conta.litros };
  if (cm !== null && res && !temFormato(res)) {
    return { erro: `O ${res.codigo} ainda não tem o formato cadastrado, então o sistema não sabe converter centímetros em litros. Informe os litros, ou cadastre o formato em Cadastros → Reservatórios.` };
  }
  return { erro: temFormato(res) ? 'Informe a altura na régua (ou os litros medidos).' : 'Informe os litros medidos.' };
}

/** Texto curto mostrado embaixo do campo da régua: "= 12.657 L pela régua do TQ-01". */
export function textoDaRegua(res, cmTxt) {
  const cm = lerNumero(semUnidade(cmTxt, CM));
  if (!temFormato(res) || cm === null || Number.isNaN(cm)) return null;
  const r = litrosPelaRegua(res, cm);
  return r.erro ? { erro: r.erro } : { texto: `= ${litros(r.litros)} pela régua` };
}
