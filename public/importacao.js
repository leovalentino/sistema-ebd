'use strict';

// A prévia é descartada ao trocar de área. O servidor relê o CSV na confirmação.
function abrirImportacao() {
  const arquivo = document.createElement('input');
  arquivo.type = 'file';
  arquivo.accept = '.csv,text/csv';
  arquivo.onchange = async () => {
    const f = arquivo.files[0];
    if (!f || ocupado) return;
    ocupado = true;
    $('aviso').textContent = 'Conferindo arquivo…';
    $('ano').disabled = $('tri').disabled = true;
    try {
      if (f.size > 80000)
        throw Error('Arquivo muito grande. Use uma nota por arquivo.');
      const csv = new TextDecoder('utf-8', { fatal: true }).decode(
        await f.arrayBuffer(),
      );
      const nota = await api('/revistas/importacao/previa', { csv });
      $('aviso').textContent = '';
      revisarImportacao(nota, csv);
    } catch (err) {
      $('aviso').textContent = err.message;
    } finally {
      ocupado = false;
      $('ano').disabled = $('tri').disabled = false;
    }
  };
  arquivo.click();
}
function revisarImportacao(n, csv) {
  const painel = $('lista');
  const [ano, tri] = n.periodo.split('-');
  $('ano').value = ano;
  $('tri').value = tri;
  const titulo = 'NF ' + n.numero + ' · Série ' + n.serie;
  painel.innerHTML =
    '<form id="notaCSV"><article><h2>' +
    titulo +
    '</h2>' +
    n.data +
    ' · ' +
    tri +
    'º trimestre de ' +
    ano +
    '<small>' +
    n.revistas +
    ' revistas · ' +
    n.materiais +
    ' materiais de apoio</small>' +
    '<small>Bruto ' +
    moeda(n.bruto) +
    ' · Desconto ' +
    moeda(n.bruto - n.total) +
    '</small><strong>Total líquido ' +
    moeda(n.total) +
    '</strong>' +
    '<p>Confira os vínculos e o repasse de cada item. Edições existentes mantêm o preço cadastrado.</p></article>' +
    n.itens
      .map(
        (x, i) =>
          '<article id="linha' +
          i +
          '"><h2>' +
          x.item +
          ' · ' +
          esc(x.titulo) +
          ' · ' +
          (x.versao || 'Apoio') +
          '</h2>' +
          '<small>' +
          esc(x.codigo) +
          ' · ' +
          x.quantidade +
          ' un. · ' +
          moeda(x.total) +
          '</small>' +
          escolha(
            'Classe',
            'classe' + i,
            [['', 'Selecione'], ...listaTurmas().slice(1)],
            x.classe,
          ) +
          '<div class="vinculo"></div><div class="config"></div></article>',
      )
      .join('') +
    '<article><h2>Conferência do caixa</h2>' +
    escolha(
      'Pagamento da nota',
      'pagamento',
      [
        ['', 'Selecione'],
        ['pendente', 'Manter em aberto os lotes ainda não pagos'],
        ['pix', 'Pix na data da nota'],
        ['dinheiro', 'Dinheiro na data da nota'],
      ],
      n.forma,
    ) +
    '<div id="resumoCSV"></div><div class="linha"><button type="button" id="sairCSV" class="outline">Cancelar</button><button>Revisar e confirmar</button></div><div role="alert" id="erroCSV"></div></article></form>';
  const form = $('notaCSV');
  const el = (k) => form.elements.namedItem(k);
  const selecionada = (x, i) =>
    x.opcoes.find((o) => o.id === el('vinculo' + i).value);
  function escolher(x, i, inicial) {
    const linha = $('linha' + i);
    const classe = el('classe' + i).value;
    const opcoes = x.opcoes.filter((o) => !o.turma || o.turma === classe);
    const nomes = {
      corrigir: 'Corrigir lote',
      vincular: 'Vincular',
      comprar: 'Comprar na edição',
    };
    const alternativas = opcoes.map((o) => [
      o.id,
      (o.converter ? 'Converter em apoio + ' : '') +
        nomes[o.acao] +
        ' · ' +
        o.titulo +
        (o.quantidade
          ? ' · ' + o.data + ' · ' + o.quantidade + ' un. · ' + moeda(o.total)
          : ''),
    ]);
    linha.querySelector('.vinculo').innerHTML = escolha(
      'Ação',
      'vinculo' + i,
      [
        ['', 'Escolha a ação'],
        ...alternativas,
        ['nova', 'Criar edição e compra'],
      ],
      inicial ? x.sugestao : opcoes.length ? '' : 'nova',
    );
    el('vinculo' + i).required = true;
    configurar(x, i);
  }
  function configurar(x, i) {
    const o = selecionada(x, i);
    const classe = el('classe' + i).value;
    const nova = el('vinculo' + i).value === 'nova';
    let html = '';
    if (nova && x.tipo !== 'apoio') {
      const destino =
        x.versao === 'professor'
          ? 'individual'
          : (classe === x.classe ? x.destino : '') ||
            turmas.find((t) => t.id === classe)?.custeio_revista ||
            '';
      html =
        (x.versao === 'professor'
          ? '<small>Professor · Individual</small>'
          : escolha(
              'Custeio previsto',
              'destino' + i,
              [['', 'Selecione'], ...politicas],
              destino,
            )) +
        campo(
          'Repasse sugerido (R$)',
          'preco' + i,
          x.preco === null ? '' : (x.preco / 100).toFixed(2),
          'number',
          'step="0.01" min="0"',
        );
    } else if (o && x.tipo !== 'apoio')
      html =
        '<small>Repasse atual ' +
        moeda(o.preco) +
        ' · ' +
        esc(o.destino) +
        '</small>';
    if (x.tipo === 'apoio') html += '<small>Material custeado pela EBD</small>';
    if (o?.quantidade)
      html +=
        '<small>Cadastro atual · ' +
        esc(o.titulo) +
        ' · ' +
        o.data +
        ' · ' +
        o.quantidade +
        ' un. · ' +
        moeda(o.total) +
        '</small>';
    if (o?.pago) html += '<small>Já pago ' + moeda(o.pago) + '</small>';
    const avisos = [];
    if (o?.converter)
      avisos.push('Converter a edição de revista em apoio pedagógico.');
    if (o?.acao === 'corrigir')
      avisos.push(
        'Substituir data, quantidade e total deste lote pelos dados do CSV.' +
          (o.pago && x.total !== o.total
            ? ' Ajuste na despesa de ' + moeda(x.total - o.total) + '.'
            : ''),
      );
    if (
      o?.risco ||
      (nova &&
        x.opcoes.some(
          (a) =>
            (a.risco || a.acao !== 'comprar') &&
            (!a.turma || a.turma === classe),
        ))
    )
      avisos.push(
        'Há compra manual para conferir. Estou registrando outra compra.',
      );
    if (avisos.length)
      html +=
        '<label><input name="autorizar' +
        i +
        '" type="checkbox" required> ' +
        avisos.join(' ') +
        '</label>';
    $('linha' + i).querySelector('.config').innerHTML = html;
    if (el('destino' + i)) el('destino' + i).required = true;
    if (
      el('preco' + i) &&
      el('destino' + i)?.value === 'ebd' &&
      x.preco === null
    )
      el('preco' + i).value = '0.00';
  }
  function conferirCaixa() {
    let registrados = 0,
      ajustes = 0;
    n.itens.forEach((x, i) => {
      const o = selecionada(x, i);
      registrados += o?.pago || 0;
      if (o?.acao === 'corrigir' && o.pago) ajustes += x.total - o.total;
    });
    const compras = n.total - registrados - ajustes;
    const consolidar =
      el('pagamento').value !== 'pendente' && n.total >= registrados;
    const saldo =
      el('pagamento').value === 'pendente'
        ? 0
        : consolidar
          ? n.total - registrados
          : compras;
    return { saldo, registrados, compras, ajustes, consolidar };
  }
  function caixa() {
    const { saldo, registrados, compras, ajustes, consolidar } =
      conferirCaixa();
    const saidas = n.saidas.filter((l) => l.valor === saldo);
    let html =
      '<small>Já desembolsado ' +
      moeda(registrados) +
      ' · Itens a pagar ' +
      moeda(compras) +
      ' · Ajustes de despesa ' +
      moeda(ajustes) +
      '</small><p>' +
      (consolidar
        ? 'Saída líquida a lançar ou vincular'
        : 'Saldo a lançar ou vincular') +
      ' <strong>' +
      moeda(saldo) +
      '</strong></p>';
    if (saldo && saidas.length)
      html += escolha(
        'Saída já registrada na data da nota',
        'manual',
        [
          ['', 'Selecione'],
          ...saidas.map((l) => [
            l.id,
            'Vincular · ' + l.descricao + ' · ' + moeda(l.valor),
          ]),
          ['nova', 'Registrar outra saída'],
        ],
        '',
      );
    if (
      saldo &&
      n.saidas.some((l) => [saldo, compras, n.total].includes(l.valor))
    ) {
      html +=
        '<label id="avisoDuplicado"><input type="checkbox" name="separado" required> Existe saída manual de mesmo valor da nota ou do saldo. Confirmo que é outra despesa.</label>';
    }
    $('resumoCSV').innerHTML = html;
    if (el('manual')) el('manual').required = true;
  }
  n.itens.forEach((x, i) => {
    el('classe' + i).required = true;
    escolher(x, i, true);
  });
  el('pagamento').required = true;
  caixa();
  form.onchange = (ev) => {
    const k = ev.target.name;
    const i = Number(k.match(/\d+$/)?.[0]);
    if (k.startsWith('classe')) escolher(n.itens[i], i, false);
    if (k.startsWith('vinculo')) configurar(n.itens[i], i);
    if (k.startsWith('destino') && ev.target.value === 'ebd')
      el('preco' + i).value = '0.00';
    if (/^(classe|vinculo|pagamento)/.test(k)) caixa();
    if (k === 'manual') {
      const vincular = ev.target.value !== 'nova';
      $('avisoDuplicado').hidden = vincular;
      el('separado').disabled = vincular;
    }
  };
  $('sairCSV').onclick = () => carregar();
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (ocupado) return;
    const escolhas = n.itens.map((x, i) => ({
      item: x.item,
      turma: el('classe' + i).value,
      opcao: el('vinculo' + i).value,
      destino: el('destino' + i)?.value || x.destino,
      preco: Math.round(Number(el('preco' + i)?.value || 0) * 100),
      autorizar: !!el('autorizar' + i)?.checked,
    }));
    const restante = conferirCaixa().saldo,
      manual = el('manual')?.value;
    const lancamento = manual && manual !== 'nova' ? manual : null;
    const efeito = lancamento
      ? 'Vincular saída existente'
      : restante
        ? 'Criar uma saída'
        : 'Sem novo desembolso';
    const contagem = {};
    for (const [i, x] of n.itens.entries()) {
      const o = selecionada(x, i);
      const rotulo = o
        ? {
            comprar: 'Compras em edições existentes',
            vincular: 'Vínculos',
            corrigir: 'Correções',
          }[o.acao]
        : 'Novas edições';
      contagem[rotulo] = (contagem[rotulo] || 0) + 1;
    }
    const conversoes = n.itens.filter(
      (x, i) => selecionada(x, i)?.converter,
    ).length;
    if (conversoes) contagem['Conversões em apoio'] = conversoes;
    const resumo = Object.entries(contagem)
      .map(([k, v]) => k + ' · ' + v)
      .join('\n');
    if (
      !confirm(
        resumo +
          '\n' +
          titulo +
          ' · ' +
          n.periodo +
          '\nTotal ' +
          moeda(n.total) +
          '\n' +
          efeito +
          ' · ' +
          moeda(restante) +
          '\nConfirma as ações selecionadas?',
      )
    )
      return;
    ocupado = true;
    $('revistas').inert = true;
    $('erroCSV').textContent = 'Importando…';
    try {
      await api('/revistas/importacao/confirmar', {
        csv,
        revisao: n.revisao,
        escolhas,
        forma: el('pagamento').value,
        restante,
        lancamento,
        separado: !!el('separado')?.checked,
      });
      await carregar();
      if (!$('aviso').textContent)
        $('aviso').textContent = titulo + ' importada · ' + moeda(n.total);
      window.scrollTo(0, 0);
    } catch (err) {
      $('erroCSV').textContent = err.message;
    } finally {
      ocupado = false;
      $('revistas').inert = false;
    }
  };
}
