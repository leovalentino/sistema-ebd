function exigir(ok, mensagem = 'Dados inválidos') {
  if (!ok) throw Object.assign(new Error(mensagem), { status: 400 });
}
function saldo(d) {
  return d.encerrada ? 0 : d.preco - d.recebido;
}
function totalLote(l) {
  return l.total ?? l.quantidade * l.custo;
}
function estoque(lotes, distribuicoes) {
  return lotes
    .filter((l) => !l.cancelado)
    .sort((a, b) => a.data.localeCompare(b.data) || a.ordem - b.ordem)
    .map((l) => {
      const itens = distribuicoes.filter(
        (d) => d.lote === l.id && !d.encerrada,
      );
      const livres = l.quantidade - itens.length;
      exigir(livres >= 0, 'Lote inconsistente');
      // O saldo do lote inclui os centavos dos exemplares devolvidos.
      const custoLivre = totalLote(l) - itens.reduce((s, d) => s + d.custo, 0);
      const proximoCusto = livres ? Math.floor(custoLivre / livres) : null;
      return { ...l, livres, custoLivre, proximoCusto };
    });
}
function resumo(e, lotes, distribuicoes) {
  const r = {
    materiais: 0,
    custoMateriais: 0,
    custoRevistas: 0,
    adquiridas: 0,
    entregas: 0,
    devolvidas: 0,
    entregues: 0,
    estoque: 0,
    reservadas: 0,
    livres: 0,
    quitadas: 0,
    pendentes: 0,
    gratuitas: 0,
    custo: 0,
    desembolso: 0,
    recebido: 0,
    receber: 0,
    reembolsar: 0,
    potencial: 0,
    margem: 0,
    projetada: 0,
    subsidio: 0,
    previsto: 0,
    caixa: 0,
  };
  for (const l of estoque(lotes, distribuicoes)) {
    const total = totalLote(l);
    r.custo += total;
    if (l.pago) r.desembolso += total;
    if (e.tipo === 'apoio') {
      r.materiais += l.quantidade;
      r.custoMateriais += total;
      r.subsidio += total;
      continue;
    }
    r.custoRevistas += total;
    r.adquiridas += l.quantidade;
    r.livres += l.livres;
    if (e.destino === 'individual') {
      r.potencial += e.preco * l.livres;
      r.projetada += e.preco * l.livres - l.custoLivre;
    } else r.previsto += l.custoLivre;
  }
  for (const d of distribuicoes) {
    r.recebido += d.recebido;
    r.entregas += d.retiradasAnteriores?.length || 0;
    r.devolvidas += d.retiradasAnteriores?.length || 0;
    if (d.entrega) r.entregas++;
    if (d.encerrada) {
      if (d.entrega) r.devolvidas++;
      r.reembolsar += d.recebido;
      continue;
    }
    if (d.entrega) r.entregues++;
    else r.reservadas++;
    if (d.custeio === 'ebd') {
      r.gratuitas++;
      r.subsidio += d.custo;
    } else {
      const margem = d.preco - d.custo;
      r.projetada += margem;
      if (saldo(d)) {
        r.pendentes++;
        r.receber += saldo(d);
      } else {
        r.quitadas++;
        r.margem += margem;
      }
    }
  }
  r.estoque = r.adquiridas - r.entregues;
  r.caixa = r.recebido - r.desembolso;
  r.previsto += r.subsidio;
  return r;
}
function consolidar(lista) {
  const total = resumo({}, [], []);
  for (const r of lista) for (const k of Object.keys(total)) total[k] += r[k];
  total.coberto = Math.min(total.subsidio, Math.max(0, total.margem));
  total.complemento = Math.max(
    0,
    total.previsto - Math.max(0, total.projetada),
  );
  total.deficit = Math.max(0, total.previsto - total.projetada);
  return total;
}
module.exports = { totalLote, exigir, estoque, saldo, resumo, consolidar };
