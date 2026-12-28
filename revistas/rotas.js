const { importar } = require('./importacao');
const { executar } = require('./servico');
const { exigir, resumo, consolidar } = require('./calculos');
module.exports = function registrar(app, db, adminOnly) {
  function tratar(fn) {
    return async (req, res) => {
      try {
        res.json(await fn(req));
      } catch (err) {
        if (!err.status) console.error('Revistas', err);
        res.status(err.status || 500).json({
          erro: err.status ? err.message : 'Falha ao processar revistas',
        });
      }
    };
  }
  for (const etapa of ['previa', 'confirmar'])
    app.post(
      '/revistas/importacao/' + etapa,
      ...adminOnly,
      tratar((req) => importar(db, req.body, req.user, etapa === 'confirmar')),
    );
  app.post(
    '/revistas/operacoes',
    ...adminOnly,
    tratar(async (req) => {
      exigir(req.body);
      await executar(db, req.body, req.user);
      return { sucesso: true };
    }),
  );
  app.get(
    '/revistas',
    ...adminOnly,
    tratar(async (req) => {
      const { periodo } = req.query;
      exigir(typeof periodo === 'string' && /^20\d\d-[1-4]$/.test(periodo));
      return db.runTransaction(
        async (tx) => {
          const listar = async (nome) =>
            (
              await tx.get(
                db
                  .collection('revistas_' + nome)
                  .where('periodo', '==', periodo),
              )
            ).docs.map((d) => d.data());
          const [todas, lotes, itens, pagamentos] = await Promise.all(
            ['edicoes', 'aquisicoes', 'distribuicoes', 'pagamentos'].map(
              listar,
            ),
          );
          const edicoes = todas.filter((e) => !e.excluida);
          for (const e of edicoes)
            e.resumo = resumo(
              e,
              lotes.filter((l) => l.edicao === e.id),
              itens.filter((d) => d.edicao === e.id),
            );
          return {
            edicoes,
            lotes,
            itens,
            pagamentos,
            total: consolidar(edicoes.map((e) => e.resumo)),
          };
        },
        { readOnly: true },
      );
    }),
  );
  app.get(
    '/revistas/pendencias',
    ...adminOnly,
    tratar(async () => {
      const itens = await db.collection('revistas_distribuicoes').get();
      return itens.docs
        .map((d) => d.data())
        .filter((d) =>
          d.encerrada ? d.recebido : !d.entrega || d.preco > d.recebido,
        );
    }),
  );
};
