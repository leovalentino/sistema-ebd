const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { lerNota } = require('../revistas/csv');
const { importar } = require('../revistas/importacao');
const { executar } = require('../revistas/servico');
const csv = fs.readFileSync(
  require.resolve('../public/modelo-revistas.csv'),
  'utf8',
);
test('CSV em português aceita BOM, aspas e colunas opcionais', () => {
  const n = lerNota(
    '\ufeff' + csv.replace('Revista Adultos', '"Adultos; ""Aluno"""'),
  );
  assert.equal(n.itens[0].titulo, 'Adultos; "Aluno"');
  assert.deepEqual(
    [n.total, n.bruto, n.materiais, n.revistas],
    [4478, 6397, 1, 2],
  );
});
test('Recusa divergências na linha, total da nota, números repetidos e arquivo misto', () => {
  for (const invalido of [
    csv.replace('16,79', '16,80'),
    csv.replaceAll('44,78', '45,78'),
    csv.replace(';2;102;', ';1;102;'),
    csv.replace('123;', '111;'),
    csv
      .replace('Adultos;aluno', 'Adultos;professor')
      .replace('individual', 'ebd'),
    csv.replace('16,79', '-16,79'),
    csv.replace('16,79', '16,790'),
    csv.replace('nota;', ''),
    csv.replace('2026-12-17', '2026-02-31'),
  ])
    assert.throws(() => lerNota(invalido));
});
const user = { uid: 'teste' };
const local = (titulo, fn) =>
  test(titulo, { skip: !process.env.FIRESTORE_EMULATOR_HOST }, async (t) => {
    assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^127\.0\.0\.1:\d+$/);
    const { Firestore } = require('firebase-admin/firestore');
    const db = new Firestore({
      projectId: 'demo-csv-' + crypto.randomUUID().slice(0, 10),
    });
    t.after(() => db.terminate());
    for (const [id, nome] of [
      ['a', 'Adultos'],
      ['p', 'Primários'],
    ])
      await db
        .doc('turmas/' + id)
        .set({ nome, custeio_revista: id === 'a' ? 'individual' : 'ebd' });
    const manual = async (acao, props) => {
      const b = {
        id: crypto.randomUUID(),
        acao,
        data: '2026-12-17',
        periodo: '2027-1',
        turma: 'a',
        ...props,
      };
      await executar(db, b, user);
      return b.id;
    };
    const listar = async (nome) =>
      (await db.collection(nome).get()).docs.map((d) => ({
        ...d.data(),
        id: d.id,
      }));
    const previa = () => importar(db, { csv }, user, false);
    const confirmar = (b) => importar(db, b, user, true);
    const pedido = (n) => ({
      csv,
      forma: 'pix',
      restante: n.total,
      revisao: n.revisao,
      escolhas: n.itens.map((x) => ({
        item: x.item,
        turma: x.classe,
        opcao: x.sugestao,
        destino: x.destino,
        preco: x.preco,
      })),
    });
    await fn({ db, manual, listar, previa, confirmar, pedido });
  });
local(
  'Lotes pagos divididos e conversão de Visual mantêm o caixa anterior',
  async ({ manual, listar, previa, confirmar, pedido }) => {
    const edicao = await manual('edicao', {
      titulo: 'Adultos',
      versao: 'aluno',
      destino: 'individual',
      preco: 1200,
    });
    await manual('compra', {
      edicao,
      revisao: 0,
      quantidade: 1,
      custo: 839,
      pago: true,
    });
    await manual('compra', {
      edicao,
      revisao: 1,
      quantidade: 1,
      custo: 840,
      pago: true,
    });
    const visual = await manual('edicao', {
      titulo: 'Visual',
      versao: 'aluno',
      turma: 'p',
      destino: 'ebd',
      preco: 0,
    });
    await manual('compra', {
      edicao: visual,
      revisao: 0,
      quantidade: 1,
      custo: 2799,
      pago: false,
    });
    const n = await previa();
    const b = pedido(n);
    const conv = n.itens[1].opcoes.find(
      (o) => o.converter && o.acao === 'vincular',
    );
    b.escolhas[1].opcao = conv.id;
    b.restante = 2799;
    await assert.rejects(confirmar(b), /Confirme/);
    assert.equal((await listar('revistas_notas')).length, 0);
    b.escolhas[1].autorizar = true;
    await confirmar(b);
    assert.equal((await listar('revistas_aquisicoes')).length, 3);
    assert.equal(
      (await listar('revistas_edicoes')).find((x) => x.id === visual).tipo,
      'apoio',
    );
    assert.equal(
      (await listar('lancamentos_financeiros')).reduce(
        (s, l) => s + l.valor_centavos,
        0,
      ),
      4478,
    );
    await assert.rejects(confirmar(b), /já importada/);
  },
);
local(
  'A saída manual é vinculada sem nova despesa',
  async ({ db, listar, previa, confirmar, pedido }) => {
    await db.doc('lancamentos_financeiros/pix').set({
      tipo: 'saida',
      valor: 44.78,
      descricao: 'Livraria',
      data: new Date('2026-12-17T15:00Z'),
    });
    const b = pedido(await previa());
    await assert.rejects(confirmar(b), /saída manual/);
    assert.equal((await listar('revistas_edicoes')).length, 0);
    await confirmar({ ...b, lancamento: 'pix' });
    const ls = await listar('lancamentos_financeiros');
    assert.deepEqual(
      [ls.length, ls[0].nota, ls[0].descricao],
      [1, '1-123', 'Livraria'],
    );
  },
);
local(
  'Correção exige nova prévia se uma retirada ocorreu e preserva o histórico',
  async ({ manual, previa, confirmar, pedido }) => {
    const edicao = await manual('edicao', {
      titulo: 'Adultos',
      versao: 'aluno',
      destino: 'individual',
      preco: 1200,
    });
    await manual('compra', {
      edicao,
      revisao: 0,
      quantidade: 2,
      custo: 840,
      pago: true,
    });
    const n = await previa();
    const b = pedido(n);
    b.escolhas[0].opcao = n.itens[0].opcoes.find(
      (o) => o.acao === 'corrigir',
    ).id;
    b.escolhas[0].autorizar = true;
    await manual('distribuir', {
      edicao,
      revisao: 1,
      avulso: true,
      nome: 'João',
      custeio: 'individual',
      entregar: true,
    });
    await assert.rejects(confirmar(b), /alterado/);
    assert.ok(
      !(await previa()).itens[0].opcoes.some((o) => o.acao === 'corrigir'),
    );
  },
);
local(
  'Corrigir lote pago ajusta somente a diferença e não duplica o lote',
  async ({ manual, listar, previa, confirmar, pedido }) => {
    const edicao = await manual('edicao', {
      titulo: 'Adultos',
      versao: 'aluno',
      destino: 'individual',
      preco: 1200,
    });
    await manual('compra', {
      edicao,
      revisao: 0,
      quantidade: 2,
      custo: 840,
      pago: true,
    });
    const n = await previa(),
      b = pedido(n);
    b.escolhas[0].opcao = n.itens[0].opcoes.find(
      (o) => o.acao === 'corrigir',
    ).id;
    b.escolhas[0].autorizar = true;
    b.restante = 2798;
    await confirmar(b);
    assert.equal((await listar('revistas_aquisicoes')).length, 2);
    assert.equal(
      (await listar('lancamentos_financeiros')).reduce(
        (s, l) => s + (l.tipo === 'saida' ? 1 : -1) * l.valor_centavos,
        0,
      ),
      4478,
    );
  },
);
local(
  'Duas confirmações simultâneas geram uma nota e uma única saída',
  async ({ listar, previa, confirmar, pedido }) => {
    const b = pedido(await previa());
    const tentativas = await Promise.allSettled([confirmar(b), confirmar(b)]);
    assert.equal(tentativas.filter((t) => t.status === 'fulfilled').length, 1);
    assert.equal((await listar('lancamentos_financeiros')).length, 1);
    assert.equal((await listar('revistas_notas')).length, 1);
  },
);

local(
  'Seis compras pagas e quatro itens da EBD geram uma única saída líquida de R$ 135,48',
  async ({ db, manual, listar }) => {
    const linhas = [
      ['Adultos', 'aluno', 15, 1199, 12589, 840],
      ['Adultos', 'professor', 7, 1799, 8815, 1260],
      ['Juvenis', 'aluno', 10, 1199, 8393, 840],
      ['Juvenis', 'professor', 2, 1799, 2519, 1260],
      ['Primários', 'aluno', 7, 949, 4650],
      ['Primários', 'professor', 2, 1549, 2169, 1084],
      ['Primários', '', 1, 3999, 2799],
      ['Maternal', 'aluno', 5, 949, 3322],
      ['Maternal', 'professor', 2, 1549, 2169, 1084],
      ['Maternal', '', 1, 3999, 2799],
    ];
    const arquivo = [csv.split('\n')[0]];
    for (const [
      i,
      [nome, versao, quantidade, bruto, total, custo],
    ] of linhas.entries()) {
      const turma = nome[0].toLowerCase();
      await db
        .doc('turmas/' + turma)
        .set({
          nome,
          custeio_revista: ['p', 'm'].includes(turma) ? 'ebd' : 'individual',
        });
      if (custo) {
        const edicao = await manual('edicao', {
          titulo: nome,
          turma,
          versao,
          preco: 1800,
          destino: 'individual',
        });
        await manual('compra', {
          edicao,
          revisao: 0,
          data: i === 0 || i === 3 ? '2026-12-28' : '2026-12-17',
          quantidade,
          custo,
          pago: true,
        });
      }
      arquivo.push(
        [
          111,
          1,
          '2026-12-17',
          '2027-1',
          i + 1,
          i + 1,
          versao ? 'revista' : 'apoio',
          nome,
          nome,
          versao,
          quantidade,
          bruto / 100,
          (bruto * quantidade - total) / 100,
          total / 100,
          '',
          '',
          502.24,
          'pix',
        ].join(';'),
      );
    }
    const entrada = { csv: arquivo.join('\n') };
    const n = await importar(db, entrada, user, false);
    const escolhas = n.itens.map((x) => ({
      item: x.item,
      turma: x.classe,
      opcao:
        x.opcoes.find((o) => o.turma === x.classe && o.acao === 'corrigir')
          ?.id || 'nova',
      autorizar: true,
      destino: 'ebd',
      preco: 0,
    }));
    await importar(
      db,
      {
        ...entrada,
        escolhas,
        revisao: n.revisao,
        restante: 13548,
        forma: 'pix',
      },
      user,
      true,
    );
    const caixa = await listar('lancamentos_financeiros');
    assert.equal(caixa.length, 7);
    assert.ok(caixa.every((l) => l.tipo === 'saida'));
    assert.equal(caixa.find((l) => l.nota).valor_centavos, 13548);
    assert.equal(
      caixa.reduce((s, l) => s + l.valor_centavos, 0),
      50224,
    );
    assert.equal((await listar('revistas_aquisicoes')).length, 10);
  },
);
