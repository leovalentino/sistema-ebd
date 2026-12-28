const { Timestamp } = require('firebase-admin/firestore');
const { lerNota } = require('./csv');
const { exigir, totalLote } = require('./calculos');

const soma = (lista, fn) => lista.reduce((n, x) => n + fn(x), 0);
const nome = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
const valorSaida = (l) => l.valor_centavos ?? Math.round(l.valor * 100);

function alternativas(item, nota, base) {
  const opcoes = [];
  const apoio = item.tipo === 'apoio';
  const classes = base.turmas.filter((t) => nome(t.nome) === nome(item.turma));
  const classe = classes.length === 1 ? classes[0] : null;
  for (const e of base.edicoes) {
    const converter = apoio && e.tipo !== 'apoio';
    const lotes = base.lotes.filter((l) => l.edicao === e.id && !l.cancelado);
    if (converter) {
      if (
        base.itens.some((d) => d.edicao === e.id) ||
        lotes.some((l) => l.nota) ||
        !/visual|apoio|pasta/i.test(e.titulo)
      )
        continue;
    } else if ((e.tipo ?? 'revista') !== item.tipo || e.versao !== item.versao)
      continue;
    const candidatos = lotes.filter((l) => !l.nota);
    const grupos = candidatos.map((l) => [l]);
    const doDia = candidatos.filter((l) => l.data === nota.data);
    if (doDia.length > 1) grupos.push(doDia);
    if (!converter || !lotes.length) grupos.push([]);
    for (const grupo of grupos) {
      if (converter && grupo.length !== lotes.length) continue;
      const quantidade = soma(grupo, (l) => l.quantidade),
        total = soma(grupo, totalLote);
      const corrigir =
        grupo.length > 0 &&
        (total !== item.total ||
          quantidade !== item.quantidade ||
          grupo.some((l) => l.data !== nota.data));
      if (
        corrigir &&
        (grupo.length !== 1 ||
          base.itens.some((d) => d.lote === grupo[0].id) ||
          (grupo[0].pago && grupo[0].pago < nota.data))
      )
        continue;
      const acao = corrigir
        ? 'corrigir'
        : grupo.length
          ? 'vincular'
          : 'comprar';
      const ids = grupo.map((l) => l.id);
      opcoes.push({
        id: [acao, e.id, ...ids].join(':'),
        acao,
        edicao: e.id,
        lotes: ids,
        converter,
        titulo: e.titulo,
        turma: e.turma,
        preco: e.preco,
        destino: e.destino,
        quantidade,
        total,
        data: grupo[0]?.data || null,
        pago: soma(
          grupo.filter((l) => l.pago),
          totalLote,
        ),
        risco: !grupo.length && !!candidatos.length,
      });
    }
  }
  const anteriores = base.anteriores.filter(
    (e) => e.turma === classe?.id && e.versao === item.versao && !e.excluida,
  );
  const compativeis = opcoes.filter(
    (o) => classe && o.turma === classe.id && !o.converter,
  );
  const exatas = compativeis.filter((o) => o.acao === 'vincular');
  let sugestao = '';
  if (exatas.length === 1) sugestao = exatas[0].id;
  else if (
    compativeis.length === 1 &&
    compativeis[0].acao === 'comprar' &&
    !compativeis[0].risco
  )
    sugestao = compativeis[0].id;
  else if (classe && !opcoes.some((o) => !o.turma || o.turma === classe.id))
    sugestao = 'nova';
  return {
    ...item,
    classe: classe?.id || '',
    destino: item.destino || classe?.custeio_revista || '',
    preco: item.preco ?? (anteriores.length === 1 ? anteriores[0].preco : null),
    sugestao,
    opcoes,
  };
}

async function importar(db, b, user, confirmar) {
  const nota = lerNota(b?.csv);
  const { periodo, data, chave } = nota;
  const [ano, tri] = periodo.split('-').map(Number);
  const anterior = tri === 1 ? ano - 1 + '-4' : ano + '-' + (tri - 1);
  const notas = db.collection('revistas_notas');
  const financeiro = db.collection('lancamentos_financeiros');
  const ref = (tipo, id) => db.collection('revistas_' + tipo).doc(id);
  const documento = notas.doc(chave);
  return db.runTransaction(async (tx) => {
    exigir(
      !(await tx.get(documento)).exists,
      'Nota já importada (série e número). Nenhum lançamento criado.',
    );
    async function listar(q) {
      return (await tx.get(q)).docs.map((d) => ({ ...d.data(), id: d.id }));
    }
    const consulta = (tipo, p = periodo) =>
      listar(db.collection('revistas_' + tipo).where('periodo', '==', p));
    const [todas, lotes, itens, turmas, anteriores, saidas] = await Promise.all(
      [
        consulta('edicoes'),
        consulta('aquisicoes'),
        consulta('distribuicoes'),
        listar(db.collection('turmas')),
        consulta('edicoes', anterior),
        listar(
          financeiro
            .where('data', '>=', new Date(data + 'T00:00:00-03:00'))
            .where('data', '<=', new Date(data + 'T23:59:59.999-03:00')),
        ),
      ],
    );
    const edicoes = todas.filter((e) => !e.excluida);
    const manuais = saidas.filter(
      (l) => l.tipo === 'saida' && !l.origem && !l.nota,
    );
    const revisao = JSON.stringify(
      edicoes.map((e) => [e.id, e.revisao]).sort(),
    );
    const base = { edicoes, lotes, itens, turmas, anteriores };
    const linhas = nota.itens.map((item) => alternativas(item, nota, base));
    if (!confirmar)
      return {
        ...nota,
        itens: linhas,
        revisao,
        saidas: manuais.map((l) => ({
          id: l.id,
          descricao: l.descricao || '',
          valor: valorSaida(l),
        })),
      };
    exigir(
      revisao === b.revisao,
      'O trimestre foi alterado. Reabra o CSV e confira os vínculos.',
    );
    exigir(
      Array.isArray(b.escolhas) && b.escolhas.length === linhas.length,
      'Confira todos os itens',
    );
    exigir(
      ['pix', 'dinheiro', 'pendente'].includes(b.forma),
      'Informe o pagamento',
    );
    const pago = b.forma !== 'pendente';
    const meta = { periodo, criado_em: Timestamp.now(), uid: user.uid };
    const usados = new Set(),
      historico = [];
    let restante = 0;
    const ajustes = [];
    let jaPago = 0;
    for (const [i, item] of linhas.entries()) {
      const v = b.escolhas[i],
        erro = (msg) => 'Item ' + item.item + ' · ' + msg;
      exigir(
        v && v.item === item.item && turmas.some((t) => t.id === v.turma),
        erro('Escolha uma turma'),
      );
      const nova = v.opcao === 'nova';
      const o = nova
        ? { acao: 'nova', lotes: [], pago: 0 }
        : item.opcoes.find((x) => x.id === v.opcao);
      exigir(
        o && (!o.turma || o.turma === v.turma),
        erro('Escolha uma edição compatível'),
      );
      const edicao = nova ? 'nf_' + chave + '_' + item.item : o.edicao;
      exigir(!usados.has(edicao), erro('Edição já selecionada em outra linha'));
      usados.add(edicao);
      const e = edicoes.find((e) => e.id === edicao);
      const apoio = item.tipo === 'apoio';
      const destino = apoio ? 'ebd' : nova ? v.destino : e.destino;
      const preco = apoio ? 0 : nova ? v.preco : e.preco;
      exigir(
        ['individual', 'ebd'].includes(destino) &&
          (item.versao !== 'professor' || destino === 'individual'),
        erro('Custeio inválido'),
      );
      exigir(
        Number.isSafeInteger(preco) &&
          preco <= 10000000 &&
          (preco > 0 || (preco === 0 && destino === 'ebd')),
        erro('Confira o preço de repasse'),
      );
      const risco =
        o.risco ||
        (nova &&
          item.opcoes.some(
            (x) =>
              (x.risco || x.acao !== 'comprar') &&
              (!x.turma || x.turma === v.turma),
          ));
      if (risco || o.converter || o.acao === 'corrigir')
        exigir(
          v.autorizar === true,
          erro('Confirme a alteração ou possível duplicidade'),
        );
      jaPago += o.pago;
      const novos = {
        tipo: item.tipo,
        versao: item.versao,
        turma: v.turma,
        preco,
        destino,
      };
      if (nova)
        tx.create(ref('edicoes', edicao), {
          ...meta,
          ...novos,
          id: edicao,
          titulo: item.titulo,
          revisao: 1,
        });
      else {
        const alteracao = { revisao: e.revisao + 1 };
        if (o.converter)
          Object.assign(alteracao, novos, {
            anterior: {
              tipo: 'revista',
              turma: e.turma,
              versao: e.versao,
              preco: e.preco,
              destino: e.destino,
            },
          });
        tx.update(ref('edicoes', edicao), alteracao);
      }
      const vinculo = { nota: chave, itemNota: item.item };
      const custos = {
        quantidade: item.quantidade,
        total: item.total,
        custo: Math.floor(item.total / item.quantidade),
        data,
      };
      const ids = o.lotes.slice();
      if (!ids.length) {
        const id = 'nf_' + chave + '_' + item.item;
        ids.push(id);
        tx.create(ref('aquisicoes', id), {
          ...meta,
          ...custos,
          ...vinculo,
          id,
          edicao,
          ordem: e?.revisao ?? 0,
          preco,
          pago: pago ? data : null,
        });
        if (pago) restante += item.total;
      } else {
        for (const id of ids) {
          const lote = lotes.find((l) => l.id === id);
          const patch = { ...vinculo };
          if (o.acao === 'corrigir') {
            Object.assign(patch, custos, {
              antesDaImportacao: {
                quantidade: lote.quantidade,
                total: totalLote(lote),
                data: lote.data,
              },
            });
            if (lote.pago) {
              const diferenca = item.total - totalLote(lote);
              if (diferenca)
                ajustes.push({
                  diferenca,
                  id,
                  edicao,
                  item: item.item,
                  titulo: item.titulo,
                  data: lote.pago,
                });
            }
          }
          if (pago && !lote.pago) {
            patch.pago = data;
            restante += patch.total ?? totalLote(lote);
          }
          tx.update(ref('aquisicoes', id), patch);
        }
      }
      historico.push({
        item: item.item,
        turma: v.turma,
        preco,
        destino,
        edicao,
        lotes: ids,
        acao: o.acao,
        converter: !!o.converter,
      });
    }
    // Em uma nota quitada, a saída complementar corresponde ao líquido da
    // nota menos o que já está no caixa. Os ajustes ficam detalhados na nota.
    const ajusteTotal = soma(ajustes, (a) => a.diferenca);
    const consolidar = pago && restante + ajusteTotal >= 0;
    const comprasNovas = restante;
    if (consolidar) {
      restante += ajusteTotal;
      exigir(restante + jaPago === nota.total, 'Saldo da nota inconsistente');
    } else {
      for (const a of ajustes) {
        tx.create(financeiro.doc('ajuste_' + chave + '_' + a.item), {
          ...meta,
          origem: 'revistas',
          nota: chave,
          vinculo: a.id,
          edicao: a.edicao,
          categoria: 'Correção de compra',
          tipo: a.diferenca > 0 ? 'saida' : 'entrada',
          valor_centavos: Math.abs(a.diferenca),
          valor: Math.abs(a.diferenca) / 100,
          descricao: 'Correção de compra · NF ' + chave + ' · ' + a.titulo,
          data: Timestamp.fromDate(new Date(a.data + 'T12:00:00-03:00')),
        });
      }
    }
    exigir(
      b.restante === restante,
      'O valor do desembolso mudou. Refaça a conferência.',
    );
    const registro = {
      origem: 'revistas',
      nota: chave,
      periodo,
      categoria: 'Compra',
      forma_pagamento: b.forma,
    };
    let lancamento = null;
    if (b.lancamento) {
      const l = manuais.find((l) => l.id === b.lancamento);
      exigir(
        restante > 0 && l && valorSaida(l) === restante,
        'Saída indisponível ou diferente do saldo da nota',
      );
      lancamento = l.id;
      tx.update(financeiro.doc(l.id), {
        ...registro,
        valor_centavos: restante,
      });
    } else if (restante) {
      exigir(
        !manuais.some((l) =>
          [restante, comprasNovas, nota.total].includes(valorSaida(l)),
        ) || b.separado === true,
        'Confira a saída manual já existente',
      );
      lancamento = 'nota_' + chave;
      tx.create(financeiro.doc(lancamento), {
        ...meta,
        ...registro,
        tipo: 'saida',
        valor_centavos: restante,
        valor: restante / 100,
        descricao:
          (jaPago
            ? 'Complemento de revistas e materiais'
            : 'Compra de revistas e materiais') +
          ' · NF ' +
          nota.numero +
          ' · Série ' +
          nota.serie +
          ' (' +
          periodo +
          ')',
        data: Timestamp.fromDate(new Date(data + 'T12:00:00-03:00')),
      });
    }
    tx.create(documento, {
      ...meta,
      ...nota,
      forma: b.forma,
      historico,
      jaPago,
      comprasNovas,
      ajustes,
      ajusteTotal,
      lancamento,
      restante,
    });
    return { periodo, numero: nota.numero, total: nota.total, restante };
  });
}
module.exports = { importar };
