const { exigir, estoque, saldo, totalLote } = require('./calculos');
const { Timestamp } = require('firebase-admin/firestore');
const idValido = (id) =>
  typeof id === 'string' &&
  id.length > 0 &&
  id.length <= 256 &&
  !id.includes('/') &&
  id !== '.' &&
  id !== '..';
const politica = (p) => ['individual', 'ebd'].includes(p);
const inteiro = (n) => Number.isSafeInteger(n) && n > 0 && n <= 10000000;
function texto(s) {
  exigir(
    typeof s === 'string' && s.trim() && s.length <= 120,
    'Informe um texto de até 120 caracteres',
  );
  return s.trim();
}
function dataValida(s) {
  exigir(
    typeof s === 'string' &&
      /^20\d\d-\d\d-\d\d$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s &&
      Date.parse(s + 'T00:00:00-03:00') <= Date.now(),
    'Data inválida ou futura',
  );
}
const colecao = (nome) => 'revistas_' + nome;
async function executar(db, b, user) {
  const { id, acao, edicao, data, periodo } = b;
  exigir(
    idValido(id) &&
      /^[\w-]{16,128}$/.test(id) &&
      /^20\d\d-[1-4]$/.test(periodo) &&
      typeof periodo === 'string',
  );
  dataValida(data);
  const agora = Timestamp.now();
  return db.runTransaction(async (tx) => {
    const ref = (nome, chave) => db.collection(colecao(nome)).doc(chave);
    async function ler(r) {
      const doc = await tx.get(r);
      exigir(doc.exists, 'Registro inexistente');
      return doc.data();
    }
    const op = ref('operacoes', id);
    const anterior = await tx.get(op);
    const pedido = JSON.stringify(b);
    if (anterior.exists) {
      exigir(
        anterior.data().pedido === pedido && anterior.data().uid === user.uid,
        'Operação já utilizada',
      );
      return;
    }
    const meta = { uid: user.uid, criado_em: agora, periodo };
    const criar = (nome, obj) =>
      tx.create(ref(nome, id), { ...meta, ...obj, id });
    const turma = async () => {
      exigir(idValido(b.turma));
      return ler(db.collection('turmas').doc(b.turma));
    };
    if (acao === 'politica') {
      exigir(politica(b.custeio));
      await turma();
      tx.update(db.collection('turmas').doc(b.turma), {
        custeio_revista: b.custeio,
      });
    } else if (acao === 'edicao') {
      const tipo = b.tipo ?? 'revista';
      exigir(['revista', 'apoio'].includes(tipo));
      const apoio = tipo === 'apoio';
      if (apoio || b.turma) await turma();
      if (apoio) {
        exigir(
          b.versao == null &&
            (b.destino ?? 'ebd') === 'ebd' &&
            (b.preco ?? 0) === 0,
          'Material de apoio é custeado pela EBD',
        );
      } else {
        exigir(
          ['aluno', 'professor'].includes(b.versao) && politica(b.destino),
        );
        exigir(
          b.versao !== 'professor' || b.destino === 'individual',
          'Professor paga pela revista',
        );
        exigir(
          inteiro(b.preco) || (b.preco === 0 && b.destino === 'ebd'),
          'Preço inválido',
        );
      }
      criar('edicoes', {
        tipo,
        titulo: texto(b.titulo),
        versao: apoio ? null : b.versao,
        turma: b.turma || null,
        destino: apoio ? 'ebd' : b.destino,
        preco: apoio ? 0 : b.preco,
        revisao: 0,
      });
    } else {
      exigir(idValido(edicao));
      const ficha = ref('edicoes', edicao);
      const e = await ler(ficha);
      exigir(
        e.periodo === periodo && e.revisao === b.revisao,
        'Edição atualizada por outra operação. Recarregue e confira.',
      );
      exigir(!e.excluida, 'Edição excluída');
      const apoio = e.tipo === 'apoio';
      if (apoio)
        exigir(
          [
            'compra',
            'desembolso',
            'cancelarCompra',
            'estornarCompra',
            'excluirEdicao',
          ].includes(acao),
          'Material de apoio é destinado diretamente à classe',
        );
      const listar = async (nome) =>
        (
          await tx.get(
            db.collection(colecao(nome)).where('edicao', '==', edicao),
          )
        ).docs.map((doc) => doc.data());
      // A revisão serializa disputas pelo mesmo estoque, mesmo quando a consulta ainda está vazia.
      const [lotes, itens] = await Promise.all([
        listar('aquisicoes'),
        listar('distribuicoes'),
      ]);
      const motivo = () => texto(b.motivo);
      function caixa(tipo, categoria, valor, vinculo) {
        tx.create(
          db.collection('lancamentos_financeiros').doc('revistas_' + id),
          {
            ...meta,
            origem: 'revistas',
            referencia_id: id,
            forma_pagamento: ['Recebimento', 'Reembolso', 'Estorno'].includes(
              categoria,
            )
              ? b.forma
              : null,
            vinculo,
            edicao,
            tipo,
            categoria,
            valor_centavos: valor,
            valor: valor / 100,
            descricao:
              (apoio ? 'Material pedagógico · ' : 'Revistas · ') +
              categoria +
              ' · ' +
              e.titulo +
              ' (' +
              periodo +
              ')',
            data: Timestamp.fromDate(new Date(data + 'T12:00:00-03:00')),
          },
        );
      }
      if (acao === 'excluirEdicao') {
        exigir(
          !itens.length && lotes.every((l) => l.cancelado),
          'Não é possível excluir uma edição com compras ativas ou histórico de distribuição',
        );
        tx.update(ficha, { excluida: agora, excluidaPor: user.uid });
      } else if (acao === 'converterApoio') {
        exigir(!itens.length, 'Edição com histórico de distribuição');
        await turma();
        tx.update(ficha, {
          tipo: 'apoio',
          turma: b.turma,
          versao: null,
          preco: 0,
          destino: 'ebd',
          anterior: {
            versao: e.versao,
            turma: e.turma,
            preco: e.preco,
            destino: e.destino,
          },
        });
      } else if (acao === 'configurar') {
        exigir(
          politica(b.destino) &&
            (e.versao !== 'professor' || b.destino === 'individual'),
        );
        exigir(inteiro(b.preco) || (b.preco === 0 && b.destino === 'ebd'));
        tx.update(ficha, {
          preco: b.preco,
          destino: b.destino,
          revisao: e.revisao + 1,
        });
      } else if (acao === 'compra') {
        exigir(
          inteiro(b.quantidade) &&
            b.quantidade <= 100000 &&
            typeof b.pago === 'boolean',
          'Quantidade ou custo inválido',
        );
        exigir(
          (b.custo === undefined) !== (b.total === undefined),
          'Informe custo unitário ou total líquido',
        );
        if (b.custo !== undefined)
          exigir(inteiro(b.custo), 'Custo unitário inválido');
        const total = b.total === undefined ? b.quantidade * b.custo : b.total;
        exigir(
          Number.isSafeInteger(total) &&
            total >= b.quantidade &&
            total <= 10000000 * b.quantidade,
          'Total líquido inválido',
        );
        const preco = b.preco ?? e.preco;
        if (apoio) exigir(preco === 0, 'Material sem repasse');
        exigir(inteiro(preco) || (preco === 0 && e.destino === 'ebd'));
        criar('aquisicoes', {
          edicao,
          ordem: e.revisao,
          data,
          quantidade: b.quantidade,
          total,
          custo: Math.floor(total / b.quantidade),
          preco,
          pago: b.pago ? data : null,
        });
        if (b.pago) caixa('saida', 'Compra', total, id);
        tx.update(ficha, { preco, revisao: e.revisao + 1 });
      } else if (
        ['desembolso', 'cancelarCompra', 'estornarCompra'].includes(acao)
      ) {
        const l = lotes.find((l) => l.id === b.lote);
        exigir(l && !l.cancelado && data >= l.data, 'Compra inválida');
        const alvo = ref('aquisicoes', l.id);
        if (acao === 'desembolso') {
          exigir(!l.pago);
          tx.update(alvo, { pago: data });
          caixa('saida', 'Compra', totalLote(l), l.id);
        } else if (acao === 'estornarCompra') {
          exigir(l.pago && data >= l.pago);
          tx.update(alvo, { pago: null, motivo: motivo() });
          caixa('entrada', 'Estorno de desembolso', totalLote(l), l.id);
        } else {
          exigir(
            !l.pago && !itens.some((d) => d.lote === l.id && !d.encerrada),
            'Estorne o desembolso e libere os exemplares antes de cancelar',
          );
          tx.update(alvo, { cancelado: data, motivo: motivo() });
        }
      } else {
        let d = itens.find((x) => x.id === b.item);
        const nova = acao === 'distribuir';
        if (nova) {
          const t = await turma();
          exigir(!e.turma || e.turma === b.turma, 'Turma incompatível');
          exigir(politica(t.custeio_revista), 'Configure a turma primeiro');
          const professor = e.versao === 'professor';
          let nome,
            aluno = null;
          if (b.aluno) {
            exigir(idValido(b.aluno));
            const a = await ler(db.collection('alunos').doc(b.aluno));
            exigir(
              a.ativo !== false && a.turma_id === b.turma,
              'Aluno inativo ou transferido',
            );
            aluno = b.aluno;
            nome = a.nome;
          } else {
            exigir(
              professor || b.avulso === true,
              'Selecione o aluno ou informe uma retirada avulsa',
            );
            nome = texto(b.nome).replace(/\s+/g, ' ');
          }
          const duplicado = itens.some(
            (i) =>
              !i.encerrada &&
              (aluno && i.aluno
                ? i.aluno === aluno
                : i.turma === b.turma &&
                  i.nome.trim().toLowerCase() === nome.toLowerCase()),
          );
          exigir(!duplicado || b.adicional === true, 'Exemplar já registrado');
          const padrao = professor ? 'individual' : t.custeio_revista;
          exigir(
            politica(b.custeio) && (!professor || b.custeio === 'individual'),
            'Professor paga pela revista',
          );
          const lote = estoque(lotes, itens).find(
            (l) => l.livres && l.data <= data,
          );
          exigir(lote, 'Sem estoque livre na data');
          const preco = b.custeio === 'ebd' ? 0 : (b.preco ?? e.preco);
          exigir(
            b.custeio === 'ebd' || inteiro(preco),
            'Informe o preço de repasse',
          );
          exigir(
            typeof b.entregar === 'boolean' && (b.entregar || b.valor),
            'Reserva exige recebimento',
          );
          d = {
            edicao,
            nome,
            aluno,
            avulso: !professor && aluno === null,
            turma: b.turma,
            turma_nome: t.nome,
            data,
            custeio: b.custeio,
            preco,
            recebido: 0,
            lote: lote.id,
            custo: lote.proximoCusto,
            entrega: b.entregar ? data : null,
            motivo:
              duplicado || b.custeio !== padrao || (preco && preco !== e.preco)
                ? motivo()
                : null,
          };
        } else
          exigir(
            d && data >= d.atualizado,
            'Confira o exemplar e a data da última operação',
          );
        function movimentar(valor, categoria) {
          exigir(
            ['pix', 'dinheiro'].includes(b.forma) && d.custeio === 'individual',
          );
          const item = nova ? id : d.id;
          criar('pagamentos', {
            edicao,
            item,
            aluno: d.aluno,
            turma: d.turma,
            data,
            valor,
            forma: b.forma,
            categoria,
          });
          caixa(
            valor > 0 ? 'entrada' : 'saida',
            categoria,
            Math.abs(valor),
            item,
          );
          d.recebido += valor;
        }
        if (acao === 'reembolsar') {
          exigir(d.encerrada && d.recebido > 0);
          movimentar(-d.recebido, 'Reembolso');
        } else {
          exigir(!d.encerrada);
          if (acao === 'reservarNovamente') {
            exigir(d.entrega && d.recebido > 0);
            d.justificativa = motivo();
            d.retiradasAnteriores = [
              ...(d.retiradasAnteriores || []),
              { entrega: d.entrega, devolucao: data, motivo: d.justificativa },
            ];
            d.entrega = null;
          } else if (acao === 'entregar') {
            exigir(!d.entrega);
            d.entrega = data;
          } else if (acao === 'devolver') {
            d.encerrada = data;
            d.justificativa = motivo();
            if (d.recebido) {
              exigir(
                ['agora', 'pendente'].includes(b.reembolso),
                'Escolha o tratamento do reembolso',
              );
              if (b.reembolso === 'agora') movimentar(-d.recebido, 'Reembolso');
            }
          } else if (acao === 'estornar') {
            exigir(
              inteiro(b.valor) &&
                b.valor <= d.recebido &&
                (d.entrega || b.valor < d.recebido),
              'Para cancelar toda a reserva use a devolução',
            );
            d.justificativa = motivo();
            movimentar(-b.valor, 'Estorno');
          } else exigir(nova || acao === 'receber');
          if (acao === 'receber' || (nova && b.valor !== undefined)) {
            exigir(
              inteiro(b.valor) && b.valor <= saldo(d),
              'Valor superior ao saldo ou cobrança indevida',
            );
            movimentar(b.valor, 'Recebimento');
          }
        }
        d.atualizado = data;
        if (nova) criar('distribuicoes', d);
        else tx.set(ref('distribuicoes', d.id), d);
      }
      if (!['compra', 'configurar'].includes(acao))
        tx.update(ficha, { revisao: e.revisao + 1 });
    }
    criar('operacoes', { acao, pedido, edicao: edicao || null });
  });
}
module.exports = { executar, dataValida };
