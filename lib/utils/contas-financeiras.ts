// Contas da empresa (bancos e caixa em dinheiro) — regras puras e testáveis.
// O saldo de uma conta é o saldo inicial mais as entradas menos as saídas
// lançadas nela (do extrato ou à mão), contando todas as linhas: até as
// ignoradas e as transferências mexeram no dinheiro da conta, só não entram
// no resultado.

export type TipoContaFinanceira = "BANCO" | "CAIXA";

export const ROTULO_TIPO_CONTA: Record<TipoContaFinanceira, string> = {
  BANCO: "Banco",
  CAIXA: "Caixa (dinheiro)",
};

const DIA_MS = 24 * 60 * 60 * 1000;

/** "AAAA-MM-DD" → meio-dia em Brasília, como o leitor de OFX grava (a data não vira o dia anterior por causa do fuso). */
export function dataDoLancamento(dia: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw new Error("Data inválida.");
  const data = new Date(`${dia}T12:00:00-03:00`);
  if (Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== dia) throw new Error("Data inválida.");
  return data;
}

export type MovimentoParaSaldo = { tipo: "ENTRADA" | "SAIDA"; valorCentavos: number };

export function saldoDaConta(saldoInicialCentavos: number, movimentos: MovimentoParaSaldo[]): number {
  return movimentos.reduce((saldo, m) => saldo + (m.tipo === "ENTRADA" ? m.valorCentavos : -m.valorCentavos), saldoInicialCentavos);
}

export type DadosLancamento = {
  tipo: "ENTRADA" | "SAIDA";
  dia: string;
  valorCentavos: number;
  descricao: string;
};

/** Confere o que vem da tela antes de gravar; devolve a descrição limpa. */
export function validarLancamento(dados: DadosLancamento, hoje: string): string {
  if (dados.tipo !== "ENTRADA" && dados.tipo !== "SAIDA") throw new Error("Diga se é entrada ou saída.");
  if (!Number.isInteger(dados.valorCentavos) || dados.valorCentavos <= 0) throw new Error("Informe um valor maior que zero.");
  dataDoLancamento(dados.dia);
  if (dados.dia > hoje) throw new Error("A data não pode ser depois de hoje.");
  const descricao = dados.descricao.trim().replace(/\s+/g, " ");
  if (!descricao) throw new Error("Escreva uma descrição.");
  if (descricao.length > 200) throw new Error("A descrição pode ter até 200 letras.");
  return descricao;
}

/** Só os dígitos; vazio vira null. */
export function soDigitos(valor: string | null | undefined): string | null {
  const digitos = (valor ?? "").replace(/\D/g, "");
  return digitos || null;
}

/** Número da conta do OFX (ACCTID) bate com o cadastrado? Compara só os dígitos e ignora zeros à esquerda e o dígito verificador grudado. */
export function mesmaContaBancaria(cadastrado: string | null, doExtrato: string | null): boolean {
  const a = soDigitos(cadastrado)?.replace(/^0+/, "");
  const b = soDigitos(doExtrato)?.replace(/^0+/, "");
  if (!a || !b) return false;
  return a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 1);
}

export type LinhaDoExtratoParaPar = { indice: number; data: Date; tipo: "ENTRADA" | "SAIDA"; valorCentavos: number };
export type LancamentoManualParaPar = { id: string; data: Date; tipo: "ENTRADA" | "SAIDA"; valorCentavos: number };

/** Até quantos dias de diferença uma linha do extrato ainda é o mesmo lançamento feito à mão (depósito no dia seguinte, fim de semana). */
export const JANELA_DIAS_PAR_MANUAL = 3;

/**
 * Linha do extrato que já tinha sido lançada à mão na mesma conta (mesmo
 * tipo e valor, até 3 dias de diferença): não vira uma linha nova, só
 * confirma a manual. Cada manual casa com uma linha só, a de data mais
 * próxima. Devolve índice da linha do extrato → id do lançamento manual.
 */
export function paresComLancamentosManuais(linhas: LinhaDoExtratoParaPar[], manuais: LancamentoManualParaPar[]): Map<number, string> {
  const candidatos: { indice: number; id: string; distancia: number }[] = [];
  for (const l of linhas) {
    for (const m of manuais) {
      if (m.tipo !== l.tipo || m.valorCentavos !== l.valorCentavos) continue;
      const distancia = Math.abs(m.data.getTime() - l.data.getTime());
      if (distancia <= JANELA_DIAS_PAR_MANUAL * DIA_MS + DIA_MS / 2) candidatos.push({ indice: l.indice, id: m.id, distancia });
    }
  }
  candidatos.sort((a, b) => a.distancia - b.distancia || a.indice - b.indice);
  const pares = new Map<number, string>();
  const usados = new Set<string>();
  for (const c of candidatos) {
    if (pares.has(c.indice) || usados.has(c.id)) continue;
    pares.set(c.indice, c.id);
    usados.add(c.id);
  }
  return pares;
}

export type ContaParaExtrato = { id: string; nome: string; banco: string | null; numeroConta: string | null };
/** Como a conta do extrato foi achada — só "escolhida" e "banco" deixam completar agência e número no cadastro. */
export type MotivoContaDoExtrato = "escolhida" | "numero" | "banco" | "padrao";

/** Código do banco no OFX (BANKID) → nome como fica no cadastro. */
const BANCO_DO_CODIGO: Record<string, RegExp> = { "748": /sicredi/i };

/**
 * Em qual conta entra o extrato: a escolhida na tela; senão a de mesmo
 * número de conta; senão a única do mesmo banco; senão a primeira da lista.
 * Se a escolhida tem outro número e outra conta tem o número do extrato,
 * recusa — é extrato de outra conta.
 */
export function contaParaOExtrato<C extends ContaParaExtrato>(
  contas: C[],
  doExtrato: { bancoId: string | null; numero: string | null },
  escolhidaId?: string | null,
): { conta: C; motivo: MotivoContaDoExtrato } {
  const porNumero = contas.find((c) => mesmaContaBancaria(c.numeroConta, doExtrato.numero));
  if (escolhidaId) {
    const escolhida = contas.find((c) => c.id === escolhidaId);
    if (!escolhida) throw new Error("Escolha uma conta de banco ativa.");
    if (porNumero && porNumero.id !== escolhida.id) {
      throw new Error(`Esse extrato é da conta ${porNumero.nome}, não da ${escolhida.nome}.`);
    }
    return { conta: escolhida, motivo: "escolhida" };
  }
  if (porNumero) return { conta: porNumero, motivo: "numero" };
  const padraoDoBanco = doExtrato.bancoId ? BANCO_DO_CODIGO[soDigitos(doExtrato.bancoId)?.replace(/^0+/, "") ?? ""] : undefined;
  const doBanco = padraoDoBanco ? contas.filter((c) => c.banco && padraoDoBanco.test(c.banco)) : [];
  if (doBanco.length === 1) return { conta: doBanco[0], motivo: "banco" };
  if (contas.length === 0) throw new Error("Cadastre uma conta de banco em Financeiro → Contas e saldos.");
  return { conta: contas[0], motivo: "padrao" };
}
