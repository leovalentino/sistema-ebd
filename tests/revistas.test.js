const test = require('node:test');
const assert = require('node:assert/strict');
const { resumo, consolidar } = require('../revistas/calculos');
const { executar } = require('../revistas/servico');
test('Margem, subsídio e caixa de adultos e infantis', () => {
  const simular = (quantidade, custo, preco, pagos, pendentes) => {
    const itens = Array.from({ length: pagos + pendentes }, (_, i) => ({
      lote: 'a',
      entrega: true,
      custeio: preco ? 'individual' : 'ebd',
      preco,
      custo,
      recebido: i < pagos ? preco : 0,
    }));
    return resumo(
      { preco, destino: preco ? 'individual' : 'ebd' },
      [{ id: 'a', quantidade, custo, pago: true }],
      itens,
    );
  };
  const t = consolidar([
    simular(20, 1049, 1200, 15, 3),
    simular(10, 800, 0, 10, 0),
  ]);
  assert.deepEqual(
    [
      t.custo,
      t.recebido,
      t.receber,
      t.caixa,
      t.potencial,
      t.margem,
      t.projetada,
      t.subsidio,
      t.complemento,
      t.gratuitas,
    ],
    [28980, 18000, 3600, -10980, 2400, 2265, 3020, 8000, 4980, 10],
  );
});
test(
  'Operações atômicas no Firestore local',
  { skip: !process.env.FIRESTORE_EMULATOR_HOST },
  async (t) => {
    assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^127\.0\.0\.1:\d+$/);
    const { Firestore } = require('firebase-admin/firestore');
    const db = new Firestore({ projectId: 'demo-ebd-' + Date.now() });
    t.after(() => db.terminate());
    const doc = (nome, id) => db.collection(nome).doc(id);
    const turma = doc('turmas', 'a');
    await turma.set({ nome: 'Adultos', custeio_revista: 'individual' });
    for (const aluno of ['a', 'b', 'c', 'd', 'f'])
      await doc('alunos', aluno).set({ nome: aluno, turma_id: 'a' });
    const user = { uid: 'admin' };
    const base = { periodo: '2027-1', data: '2026-01-01', turma: 'a' };
    const nova = {
      ...base,
      id: crypto.randomUUID(),
      acao: 'edicao',
      titulo: 'Adultos',
      preco: 1200,
      versao: 'aluno',
      destino: 'individual',
    };
    await executar(db, nova, user);
    const edicao = nova.id;
    const dados = async (nome, id) =>
      (await doc('revistas_' + nome, id).get()).data();
    const lista = async (nome) =>
      (await db.collection(nome).get()).docs.map((d) => d.data());
    const pedido = async (acao, props) => ({
      ...base,
      id: crypto.randomUUID(),
      edicao,
      revisao: (await dados('edicoes', edicao)).revisao,
      acao,
      ...props,
    });
    async function enviar(acao, props) {
      const b = await pedido(acao, props);
      await executar(db, b, user);
      return b.id;
    }
    const lote = await enviar('compra', {
      quantidade: 3,
      custo: 1049,
      pago: false,
    });
    assert.equal((await lista('lancamentos_financeiros')).length, 0);
    await enviar('desembolso', { lote });
    await assert.rejects(enviar('desembolso', { lote }));
    const entrega = { entregar: true, custeio: 'individual', forma: 'pix' };
    const b = await pedido('distribuir', {
      ...entrega,
      aluno: 'a',
      valor: 1200,
    });
    await executar(db, b, user);
    await executar(db, b, user);
    assert.equal((await lista('lancamentos_financeiros')).length, 2);
    await assert.rejects(enviar('distribuir', { ...entrega, aluno: 'a' }));
    const item = await enviar('distribuir', { ...entrega, aluno: 'b' });
    await enviar('receber', { item, valor: 500, forma: 'dinheiro' });
    await assert.rejects(enviar('receber', { item, valor: 800, forma: 'pix' }));
    await enviar('receber', { item, valor: 700, forma: 'pix' });
    const reserva = await enviar('distribuir', {
      ...entrega,
      aluno: 'c',
      entregar: false,
      valor: 1200,
    });
    const painel = async () =>
      resumo(
        nova,
        await lista('revistas_aquisicoes'),
        await lista('revistas_distribuicoes'),
      );
    const r = await painel();
    assert.deepEqual([r.margem, r.estoque, r.livres], [453, 1, 0]);
    await assert.rejects(enviar('distribuir', { ...entrega, aluno: 'd' }));
    await enviar('entregar', { item: reserva });
    await enviar('compra', { custo: 1100, quantidade: 1, pago: true });
    const tentativas = await Promise.allSettled(
      ['d', 'f'].map((aluno) => enviar('distribuir', { ...entrega, aluno })),
    );
    assert.equal(tentativas.filter((x) => x.status === 'fulfilled').length, 1);
    const extra = tentativas.find((x) => x.value).value;
    assert.equal((await dados('distribuicoes', extra)).custo, 1100);
    await enviar('devolver', { item: extra, motivo: 'erro' });
    await enviar('devolver', {
      item: b.id,
      motivo: 'troca',
      reembolso: 'pendente',
    });
    await enviar('reembolsar', { item: b.id, forma: 'pix' });
    const gratis = await enviar('distribuir', {
      ...entrega,
      aluno: 'd',
      custeio: 'ebd',
      motivo: 'exceção',
    });
    await assert.rejects(
      enviar('receber', { item: gratis, valor: 100, forma: 'pix' }),
    );
    await turma.update({ custeio_revista: 'ebd' });
    await enviar('distribuir', { ...entrega, aluno: 'f', custeio: 'ebd' });
    await doc('alunos', 'b').update({ turma_id: 'outra' });
    assert.equal((await dados('distribuicoes', item)).turma, 'a');
    assert.equal((await painel()).gratuitas, 2);
    await enviar('reservarNovamente', { item, motivo: 'retirada posterior' });
    assert.equal((await painel()).reservadas, 1);
    await enviar('entregar', { item });
    await enviar('estornar', {
      item,
      valor: 500,
      forma: 'dinheiro',
      motivo: 'lançamento incorreto',
    });
    assert.equal((await painel()).receber, 500);
    await enviar('configurar', { destino: 'individual', preco: 1400 });
    assert.equal((await dados('distribuicoes', item)).preco, 1200);
    await enviar('compra', { custo: 1100, quantidade: 2, pago: false });
    const avulso = {
      ...entrega,
      avulso: true,
      nome: ' Maria   Luz ',
      motivo: 'Custeio individual',
    };
    await assert.rejects(enviar('distribuir', { ...avulso, nome: ' ' }));
    const matriculas = (await lista('alunos')).length;
    const retirada = await enviar('distribuir', avulso);
    const registro = await dados('distribuicoes', retirada);
    assert.equal(registro.nome, 'Maria Luz');
    assert.equal(registro.aluno, null);
    assert.equal(registro.avulso, true);
    assert.equal((await lista('alunos')).length, matriculas);
    assert.equal((await painel()).livres, 1);
    await assert.rejects(
      enviar('distribuir', { ...avulso, nome: 'maria luz' }),
      /já registrado/,
    );
    await enviar('receber', { item: retirada, valor: 1400, forma: 'pix' });
    assert.equal((await painel()).receber, 500);
    const caixa = (await lista('lancamentos_financeiros')).reduce(
      (s, l) => s + (l.tipo === 'entrada' ? 1 : -1) * l.valor_centavos,
      0,
    );
    assert.equal((await painel()).caixa, caixa);
  },
);
test('Todas as rotas de revistas exigem admin, inclusive para professor autenticado', async (t) => {
  const app = require('express')();
  const { exigirRole } = require('../authMiddleware')({}, {});
  require('../revistas/rotas')(app, {}, [
    (req, res, next) => {
      req.user = { role: 'professor' };
      next();
    },
    exigirRole('admin'),
  ]);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  for (const caminho of [
    '',
    '/pendencias',
    '/operacoes',
    '/importacao/previa',
    '/importacao/confirmar',
  ]) {
    const resposta = await fetch(
      'http://127.0.0.1:' + server.address().port + '/revistas' + caminho,
      {
        method:
          caminho === '/operacoes' || caminho.startsWith('/importacao/')
            ? 'POST'
            : 'GET',
      },
    );
    assert.equal(resposta.status, 403);
  }
});
test('PEPS por data com devolução ao lote original', () => {
  const { estoque } = require('../revistas/calculos');
  const lotes = [
    { id: 'novo', quantidade: 2, data: '2026-12-12' },
    { id: 'antigo', quantidade: 1, data: '2026-12-01' },
  ];
  const d = { lote: 'antigo' };
  assert.equal(estoque(lotes, [d]).find((l) => l.livres).id, 'novo');
  d.encerrada = '2026-12-14';
  assert.equal(estoque(lotes, [d]).find((l) => l.livres).id, 'antigo');
});

test('Nota com descontos e dois recursos visuais separados do estoque', () => {
  const nota = [
    [13, 10912],
    [7, 8815],
    [15, 12589],
    [3, 3778],
    [8, 5314, true],
    [2, 2169],
    [5, 3321, true],
    [2, 2169],
    [1, 2799, true, 'apoio'],
    [1, 2799, true, 'apoio'],
  ];
  const r = consolidar(
    nota.map(([quantidade, total, gratis, tipo]) =>
      resumo(
        { tipo, destino: gratis ? 'ebd' : 'individual', preco: 1200 },
        [{ quantidade, total, pago: true }],
        [],
      ),
    ),
  );
  assert.deepEqual(
    [
      r.adquiridas,
      r.livres,
      r.materiais,
      r.custoRevistas,
      r.custoMateriais,
      r.custo,
      r.caixa,
      r.subsidio,
      r.previsto,
    ],
    [55, 55, 2, 49067, 5598, 54665, -54665, 5598, 14233],
  );
});
test('Rateio exato do lote com devolução e redistribuição', () => {
  const { estoque } = require('../revistas/calculos');
  const lotes = [{ id: 'a', quantidade: 13, total: 10912 }];
  const itens = [];
  const retirar = () =>
    itens.push({ lote: 'a', custo: estoque(lotes, itens)[0].proximoCusto });
  for (let i = 0; i < 13; i++) retirar();
  assert.equal(
    itens.reduce((s, d) => s + d.custo, 0),
    10912,
  );
  itens[12].encerrada = true;
  retirar();
  assert.equal(itens[13].custo, 840);
  assert.equal(estoque(lotes, itens)[0].custoLivre, 0);
});
test(
  'Conversão preserva compras e caixa. Exclusão só sem vínculos ativos',
  { skip: !process.env.FIRESTORE_EMULATOR_HOST },
  async (t) => {
    assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^127\.0\.0\.1:\d+$/);
    const { Firestore } = require('firebase-admin/firestore');
    const db = new Firestore({ projectId: 'demo-apoio-' + Date.now() });
    t.after(() => db.terminate());
    await db.doc('turmas/t').set({ nome: 'Maternal' });
    const editar = async (acao, props) => {
      const b = {
        id: crypto.randomUUID(),
        periodo: '2026-4',
        data: '2026-09-11',
        turma: 't',
        acao,
        ...props,
      };
      await executar(db, b, { uid: 'admin' });
      return b.id;
    };
    const edicao = await editar('edicao', {
      titulo: 'Visual',
      versao: 'aluno',
      destino: 'ebd',
      preco: 0,
    });
    const lote = await editar('compra', {
      edicao,
      revisao: 0,
      quantidade: 1,
      total: 2799,
      pago: true,
    });
    await assert.rejects(
      editar('excluirEdicao', { edicao, revisao: 1 }),
      /compras ativas/,
    );
    await editar('converterApoio', { edicao, revisao: 1 });
    assert.equal(
      (await db.doc('revistas_edicoes/' + edicao).get()).get('tipo'),
      'apoio',
    );
    const caixa = await db.collection('lancamentos_financeiros').get();
    assert.equal(caixa.size, 1);
    assert.equal(caixa.docs[0].get('valor_centavos'), 2799);
    await assert.rejects(
      editar('distribuir', { edicao, revisao: 2 }),
      /diretamente/,
    );
    await editar('estornarCompra', {
      edicao,
      revisao: 2,
      lote,
      motivo: 'erro',
    });
    await editar('cancelarCompra', {
      edicao,
      revisao: 3,
      lote,
      motivo: 'erro',
    });
    await editar('excluirEdicao', { edicao, revisao: 4 });
    await assert.rejects(
      editar('compra', {
        edicao,
        revisao: 5,
        quantidade: 1,
        custo: 2799,
        pago: true,
      }),
      /excluída/,
    );
  },
);
