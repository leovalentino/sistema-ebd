'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;')
    .replaceAll('>', '&gt;');
const moeda = (v) =>
  (v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const hoje = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(),
  );
const periodo = () => $('ano').value + '-' + $('tri').value;
const areas = ['Aquisições', 'Distribuição', 'Pendências', 'Conciliação'];
let aba = 1,
  turma = '',
  edicao = '',
  dados,
  turmas = [],
  alunos = [],
  pendencias = [],
  todos = false,
  busca = '',
  forma = 'pix',
  ocupado = false;
const classe = () => turmas.find((t) => t.id === turma);
const ficha = (id) => dados.edicoes.find((e) => e.id === id);
const nomeEdicao = (e) =>
  e.titulo +
  ' · ' +
  (e.tipo === 'apoio'
    ? 'Apoio pedagógico · ' +
      (turmas.find((t) => t.id === e.turma)?.nome || 'EBD')
    : e.versao);
const acoes = [];
function botao(label, fn, principal = false) {
  const indice = acoes.push(fn) - 1;
  return (
    '<button class="' +
    (principal ? '' : 'outline') +
    '" data-acao="' +
    indice +
    '">' +
    esc(label) +
    '</button>'
  );
}
function opcoes(pares, valor) {
  return pares
    .map(
      ([k, v]) =>
        '<option value="' +
        esc(k) +
        '" ' +
        (valor === k ? 'selected' : '') +
        '>' +
        esc(v) +
        '</option>',
    )
    .join('');
}
const politicas = [
  ['individual', 'Individual'],
  ['ebd', 'EBD'],
];
const formas = [
  ['pix', 'Pix'],
  ['dinheiro', 'Dinheiro'],
];
const listaTurmas = () => [
  ['', 'Todas as classes'],
  ...turmas.map((t) => [t.id, t.nome]),
];
const campo = (label, name, valor = '', tipo = 'text', extra = '') =>
  '<label>' +
  esc(label) +
  '<input required name="' +
  name +
  '" value="' +
  esc(valor) +
  '" type="' +
  tipo +
  '" ' +
  extra +
  '></label>';
const dinheiro = (label, name, v) =>
  campo(
    label + ' (R$)',
    name,
    (v / 100).toFixed(2),
    'number',
    'min="0" step="0.01"',
  );
const escolha = (label, name, lista, v) =>
  '<label>' +
  label +
  '<select name="' +
  name +
  '">' +
  opcoes(lista, v) +
  '</select></label>';
const motivo = () => campo('Justificativa', 'motivo');
const meio = () => escolha('Forma', 'forma', formas, forma);
const dataCampo = () =>
  campo('Data', 'data', hoje(), 'date', 'max="' + hoje() + '"');
async function api(url, b) {
  const r = await apiFetch(
    url,
    b
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(b),
        }
      : {},
  );
  const importar = url.startsWith('/revistas/importacao/');
  if (importar && r.status === 404) {
    throw Error('Importação indisponível (HTTP 404). Reinicie a API com a versão atual e recarregue a página.');
  }
  if (r.status === 413) throw Error('Arquivo grande demais para o servidor. Envie uma nota por vez.');
  let json;
  try {
    json = await r.json();
  } catch {
    throw Error('Resposta inválida do servidor (HTTP ' + r.status + '). Verifique se a API está atualizada.');
  }
  if (!r.ok) throw Error(json?.erro || 'Erro da API (HTTP ' + r.status + ').');
  return json;
}
async function carregar() {
  ocupado = true;
  $('aviso').textContent = 'Atualizando…';
  $('lista').innerHTML = $('filtros').innerHTML = '';
  const p = periodo();
  try {
    [dados, turmas] = await Promise.all([
      api('/revistas?periodo=' + encodeURIComponent(p)),
      api('/turmas'),
    ]);
    turmas.sort((a, b) => a.nome.localeCompare(b.nome));
    if (aba === 1 && !classe()) turma = turmas[0]?.id || '';
    alunos =
      aba === 1 && turma
        ? (await api('/turmas/' + encodeURIComponent(turma) + '/alunos'))
            .filter((a) => a.ativo !== false)
            .sort((a, b) => a.nome.localeCompare(b.nome))
        : [];
    pendencias =
      aba === 2 && todos ? await api('/revistas/pendencias') : dados.itens;
    $('aviso').textContent = '';
    render();
  } catch (err) {
    $('aviso').textContent = err.message + ' · Recarregue a página.';
  } finally {
    ocupado = false;
    if (p !== periodo() && /^\d{4}-[1-4]$/.test(periodo())) carregar();
  }
}
async function salvar(acao, obj = {}, e) {
  if (ocupado) return;
  ocupado = true;
  const posicao = window.scrollY;
  $('filtros').inert = true;
  const b = {
    id:
      crypto.randomUUID?.() ||
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join(''),
    acao,
    periodo: periodo(),
    data: hoje(),
    ...obj,
  };
  if (e) Object.assign(b, { edicao: e.id, revisao: e.revisao });
  $('aviso').textContent = 'Salvando…';
  try {
    try {
      await api('/revistas/operacoes', b);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      await api('/revistas/operacoes', b);
    }
    if (acao === 'edicao') edicao = b.id;
  } catch (err) {
    alert(err.message + ' Confira os registros antes de repetir.');
  }
  await carregar();
  $('filtros').inert = false;
  window.scrollTo(0, posicao);
}
function modal(titulo, html, fn) {
  $('titulo').textContent = titulo;
  $('campos').innerHTML = html;
  $('formulario').onsubmit = (event) => {
    event.preventDefault();
    const v = Object.fromEntries(new FormData(event.target));
    for (const k of ['valor', 'preco', 'custo', 'total'])
      if (k in v) v[k] = Math.round(Number(v[k]) * 100);
    if ('quantidade' in v) v.quantidade = Number(v.quantidade);
    if ('pago' in v) v.pago = v.pago === 'sim';
    $('janela').close();
    fn(v);
  };
  $('janela').showModal();
}
$('fechar').onclick = () => $('janela').close();
$('revistas').addEventListener('click', (ev) => {
  const k = ev.target.closest('button')?.dataset.acao;
  if (k !== undefined && !ocupado) acoes[k]();
});
$('ano').onchange = $('tri').onchange = () => {
  if (!ocupado) carregar();
};
function mudar(i) {
  aba = i;
  busca = '';
  turma = '';
  carregar();
}
function novaEdicao() {
  modal(
    'Nova edição',
    escolha('Tipo de material', 'tipo', [
      ['revista', 'Revista'],
      ['apoio', 'Material de apoio pedagógico'],
    ]) +
      campo('Descrição', 'titulo') +
      '<div id="opcoesEdicao"></div>',
    (v) => salvar('edicao', v),
  );
  const tipo = $('formulario').elements.tipo;
  function atualizar() {
    $('opcoesEdicao').innerHTML =
      tipo.value === 'apoio'
        ? escolha('Classe atendida', 'turma', listaTurmas().slice(1)) +
          '<small>Custeado pela EBD e destinado à classe na aquisição.</small>'
        : escolha('Versão', 'versao', [
            ['aluno', 'Aluno'],
            ['professor', 'Professor'],
          ]) +
          escolha('Classe atendida', 'turma', listaTurmas()) +
          escolha('Custeio previsto do estoque livre', 'destino', politicas) +
          dinheiro('Repasse sugerido', 'preco', 0);
  }
  tipo.onchange = atualizar;
  atualizar();
}
function registrarCompra(e) {
  const apoio = e.tipo === 'apoio';
  modal(
    nomeEdicao(e),
    campo(
      apoio ? 'Quantidade' : 'Exemplares',
      'quantidade',
      1,
      'number',
      'min="1" max="100000"',
    ) +
      escolha('Informar custo por', 'modoCusto', [
        ['custo', 'Custo unitário'],
        ['total', 'Total líquido do item'],
      ]) +
      '<div id="custoCompra"></div>' +
      (apoio
        ? ''
        : dinheiro('Repasse para novas distribuições', 'preco', e.preco)) +
      dataCampo() +
      escolha('Compra já paga?', 'pago', [
        ['nao', 'Não'],
        ['sim', 'Sim, na data da compra'],
      ]),
    (v) => salvar('compra', v, e),
  );
  const modo = $('formulario').elements.modoCusto;
  function atualizar() {
    $('custoCompra').innerHTML =
      modo.value === 'total'
        ? dinheiro('Total líquido do item após desconto', 'total', 0) +
          '<small>Informe o total deste item para todas as unidades.</small>'
        : dinheiro('Custo unitário', 'custo', 0);
  }
  modo.onchange = atualizar;
  atualizar();
}
function corrigirEdicao(e) {
  if (dados.itens.some((d) => d.edicao === e.id))
    return '<small>O histórico de distribuição impede excluir ou converter esta edição.</small>';
  const converter =
    e.tipo === 'apoio'
      ? ''
      : botao('Converter em material de apoio', () =>
          modal(
            'Converter ' + e.titulo,
            '<p>A EBD assumirá o custo. As compras e os lançamentos existentes serão preservados.</p>' +
              escolha(
                'Classe atendida',
                'turma',
                [['', 'Selecione a classe'], ...listaTurmas().slice(1)],
                e.turma,
              ).replace('<select ', '<select required '),
            (v) => salvar('converterApoio', v, e),
          ),
        );
  const excluir = dados.lotes.some((l) => l.edicao === e.id && !l.cancelado)
    ? '<small>Compras ativas impedem a exclusão.</small>'
    : botao('Excluir edição', () =>
        modal(
          'Excluir ' + nomeEdicao(e) + '?',
          '<p>A edição sairá das listas deste trimestre. O histórico será preservado.</p>',
          () => salvar('excluirEdicao', {}, e),
        ),
      );
  return (
    '<details><summary>Corrigir cadastro</summary><div class="linha">' +
    converter +
    excluir +
    '</div></details>'
  );
}
function compras() {
  const nova = botao('+ Nova edição', novaEdicao, true);
  return (
    '<div class="linha">' +
    nova +
    botao('Importar nota CSV', abrirImportacao) +
    '<a href="modelo-revistas.csv" download>Baixar modelo CSV</a></div>' +
    dados.edicoes
      .map((e) => {
        const apoio = e.tipo === 'apoio';
        const configurar = apoio
          ? ''
          : botao('Alterar repasse e previsão', () =>
              modal(
                'Apenas para novos exemplares',
                escolha(
                  'Custeio previsto do estoque livre',
                  'destino',
                  politicas,
                  e.destino,
                ) + dinheiro('Repasse sugerido', 'preco', e.preco),
                (v) => salvar('configurar', v, e),
              ),
            );
        const compra = botao(
          '+ Registrar compra',
          () => registrarCompra(e),
          true,
        );
        const lotes = dados.lotes
          .filter((l) => l.edicao === e.id)
          .map((l) => {
            const total = l.total ?? l.custo * l.quantidade;
            const acao = (label, tipo, justificar) =>
              botao(label, () =>
                modal(
                  label + ' · ' + moeda(total),
                  dataCampo() + (justificar ? motivo() : ''),
                  (v) => salvar(tipo, { lote: l.id, ...v }, e),
                ),
              );
            return (
              '<hr>' +
              l.data +
              (l.nota ? ' · NF ' + esc(l.nota) + ' · Item ' + l.itemNota : '') +
              ' · ' +
              l.quantidade +
              (total % l.quantidade
                ? ' un. · Total líquido '
                : ' × ' + moeda(l.custo) + ' = ') +
              '<b>' +
              moeda(total) +
              '</b><small>' +
              (apoio ? '' : 'Repasse ' + moeda(l.preco) + ' · ') +
              (l.cancelado
                ? 'Cancelada'
                : l.pago
                  ? 'Paga em ' + l.pago
                  : 'Fornecedor a pagar') +
              '</small><div class="linha">' +
              (l.cancelado
                ? ''
                : l.pago
                  ? acao(
                      'Estornar desembolso incorreto',
                      'estornarCompra',
                      true,
                    )
                  : acao('Pagar fornecedor', 'desembolso') +
                    acao('Cancelar compra', 'cancelarCompra', true)) +
              '</div>'
            );
          })
          .join('');
        return (
          '<article><h2>' +
          esc(nomeEdicao(e)) +
          '</h2>' +
          esc(
            turmas.find((t) => t.id === e.turma)?.nome || 'Todas as classes',
          ) +
          ' · ' +
          esc(e.destino) +
          ' · ' +
          (apoio
            ? e.resumo.materiais + ' destinados à classe'
            : e.resumo.livres + ' livres') +
          '<div class="linha">' +
          compra +
          configurar +
          '</div>' +
          lotes +
          corrigirEdicao(e) +
          '</article>'
        );
      })
      .join('')
  );
}
function situacao(d) {
  if (d.encerrada)
    return d.recebido ? 'Reembolsar ' + moeda(d.recebido) : 'Encerrada';
  if (d.custeio === 'ebd') return '🟣 Distribuída pela EBD';
  if (d.preco === d.recebido)
    return d.entrega ? '🟢 Entregue e quitada' : '🔵 Paga antecipadamente';
  return (
    (d.entrega ? '🟠 Entregue' : 'Reservada') +
    ' · ' +
    (d.recebido ? 'Parcial' : 'Pendente') +
    ' · Falta ' +
    moeda(d.preco - d.recebido)
  );
}
function registro(d) {
  const e = ficha(d.edicao);
  const bot = (label, tipo, html = '', principal = false) =>
    botao(
      label,
      () =>
        modal(label + ' · ' + d.nome, html + dataCampo(), (v) =>
          salvar(tipo, { item: d.id, ...v }, e),
        ),
      principal,
    );
  let botoes = '';
  if (!e)
    botoes = botao('Abrir trimestre', () => {
      [$('ano').value, $('tri').value] = d.periodo.split('-');
      todos = false;
      carregar();
    });
  else if (d.encerrada && d.recebido)
    botoes = bot('Reembolsar', 'reembolsar', meio());
  else if (!d.encerrada) {
    if (!d.entrega)
      botoes += botao(
        'Entregar',
        () => salvar('entregar', { item: d.id }, e),
        true,
      );
    if (d.preco > d.recebido)
      botoes += bot(
        'Receber',
        'receber',
        dinheiro('Valor', 'valor', d.preco - d.recebido) + meio(),
        true,
      );
  }
  const retiradas = (d.retiradasAnteriores || [])
    .map(
      (r) =>
        '<small>Entrega ' +
        r.entrega +
        ' · Devolução ' +
        r.devolucao +
        ' · ' +
        esc(r.motivo) +
        '</small>',
    )
    .join('');
  const pagamentos = dados.pagamentos
    .filter((p) => p.item === d.id)
    .map(
      (p) =>
        '<small>' +
        p.data +
        ' · ' +
        esc(p.categoria) +
        ' · ' +
        p.forma +
        ' · ' +
        moeda(p.valor) +
        '</small>',
    )
    .join('');
  let extras = '';
  if (e && !d.encerrada) {
    extras = bot(
      d.entrega ? 'Devolver / corrigir' : 'Cancelar reserva',
      'devolver',
      motivo() +
        (d.recebido
          ? escolha('Reembolso', 'reembolso', [
              ['', 'Escolha'],
              ['agora', 'Reembolsar agora'],
              ['pendente', 'Reembolsar depois'],
            ]) + meio()
          : ''),
    );
    if (d.recebido && d.entrega)
      extras += bot('Devolver e manter reserva', 'reservarNovamente', motivo());
    if (d.recebido)
      extras += bot(
        'Estornar recebimento',
        'estornar',
        dinheiro('Valor', 'valor', d.recebido) + meio() + motivo(),
      );
  }
  return (
    (d.avulso ? '<small>Aluno avulso · sem matrícula</small>' : '') +
    '<div>' +
    situacao(d) +
    '<div class="linha">' +
    botoes +
    '</div><details><summary>Histórico e correções</summary><small>' +
    d.data +
    ' · ' +
    esc(d.turma_nome) +
    ' · ' +
    moeda(d.preco) +
    ' · ' +
    esc(d.motivo) +
    '</small>' +
    (d.entrega ? 'Entrega ' + d.entrega : '') +
    ' ' +
    esc(d.justificativa) +
    retiradas +
    pagamentos +
    '<div class="linha">' +
    extras +
    '</div></details></div>'
  );
}
function novo(e, a, adicional = false) {
  const prof = e.versao === 'professor';
  const custeio = prof ? 'individual' : classe().custeio_revista;
  const base = {
    turma,
    aluno: a?.id,
    avulso: !a && !prof,
    custeio,
    entregar: true,
  };
  const rapido = (label, pagar) =>
    botao(
      label,
      () =>
        salvar(
          'distribuir',
          { ...base, ...(pagar ? { valor: e.preco, forma } : {}) },
          e,
        ),
      true,
    );
  const completo = () =>
    modal(
      a?.nome || (prof ? 'Professor' : 'Aluno avulso'),
      (!a
        ? campo(
            prof ? 'Nome do professor' : 'Nome completo do aluno sem matrícula',
            'nome',
          ) +
          '<label><input type="checkbox" name="extra"> Exemplar adicional</label>'
        : '') +
        (prof ? '' : escolha('Custeio', 'custeio', politicas, custeio)) +
        escolha('Operação', 'modo', [
          ['entregar', 'Entregar'],
          ['ambos', 'Entregar e receber'],
          ['reservar', 'Receber antecipadamente'],
        ]) +
        dinheiro('Preço individual', 'preco', e.preco) +
        dinheiro('Valor se receber', 'valor', e.preco) +
        meio() +
        dataCampo() +
        (adicional
          ? motivo()
          : '<label>Justificativa se houver exceção<input name="motivo"></label>'),
      (v) => {
        if (v.modo === 'entregar') delete v.valor;

        salvar(
          'distribuir',
          {
            ...base,
            ...v,
            adicional: adicional || !!v.extra,
            entregar: v.modo !== 'reservar',
          },
          e,
        );
      },
    );
  if (adicional || !a)
    return botao(
      adicional
        ? '+ Exemplar adicional'
        : prof
          ? '+ Professor sem cadastro'
          : '+ Aluno avulso',
      completo,
    );
  return (
    rapido('Entregar') +
    (custeio === 'individual' && e.preco
      ? rapido('Entregar + ' + forma, true)
      : '') +
    botao('Outras opções', completo)
  );
}
function distribuicao(e) {
  if (!classe()) return 'Cadastre uma turma.';
  const politica = classe().custeio_revista;
  const setup = botao(
    politica ? 'Custeio · ' + politica : 'Configurar custeio da turma',
    () =>
      modal(
        classe().nome,
        escolha('Custeio padrão', 'custeio', politicas, politica),
        (v) => salvar('politica', { turma, ...v }),
      ),
  );
  if (!politica) return setup;
  if (!e) return setup + ' ' + botao('Ver aquisições', () => mudar(0));
  const r = e.resumo;
  const itens = dados.itens.filter(
    (d) => d.edicao === e.id && d.turma === turma,
  );
  let html =
    setup +
    '<article><b>Edição · ' +
    r.estoque +
    ' em estoque · ' +
    r.livres +
    ' livres</b><br>' +
    r.entregues +
    ' entregues · ' +
    r.reservadas +
    ' reservas';
  if (politica === 'individual' || e.versao === 'professor')
    html +=
      '<small>Repasse ' +
      moeda(e.preco) +
      ' · ' +
      r.pendentes +
      ' pendentes · Recebido ' +
      moeda(r.recebido) +
      '</small><label>Pagamento rápido<select id="forma">' +
      opcoes(formas, forma) +
      '</select></label>';
  html += '</article>';
  html += novo(e, null);
  const cartao = (nome, conteudo) =>
    '<article data-nome="' +
    esc(nome) +
    '"><strong>' +
    esc(nome) +
    '</strong>' +
    conteudo +
    '</article>';
  for (const a of alunos) {
    const registros = itens.filter((d) => d.aluno === a.id);
    const ativo = dados.itens.some(
      (d) => d.edicao === e.id && d.aluno === a.id && !d.encerrada,
    );
    const outraTurma = ativo && !registros.some((d) => !d.encerrada);
    html += cartao(
      a.nome,
      registros.map(registro).join('') +
        (outraTurma
          ? '<small>Exemplar registrado na turma anterior</small>'
          : !ativo
            ? '<small>Não retirou</small>'
            : '') +
        '<div class="linha">' +
        novo(e, a, ativo) +
        '</div>',
    );
  }
  for (const d of itens.filter((d) => !alunos.some((a) => a.id === d.aluno)))
    html += cartao(d.nome, registro(d));
  return html;
}
function filtrar() {
  let soma = 0,
    n = 0;
  for (const el of document.querySelectorAll('[data-nome]')) {
    el.hidden = !el.dataset.nome.toLowerCase().includes(busca.toLowerCase());
    if (!el.hidden) {
      n++;
      soma += Number(el.dataset.saldo || 0);
    }
  }
  if ($('soma'))
    $('soma').textContent = n + ' registros · A receber ' + moeda(soma);
}
function atrasos() {
  return (
    '<b id="soma"></b>' +
    pendencias
      .filter(
        (d) =>
          (!turma || d.turma === turma) &&
          (d.encerrada ? d.recebido : !d.entrega || d.preco > d.recebido),
      )
      .map(
        (d) =>
          '<article data-nome="' +
          esc(d.nome) +
          '" data-saldo="' +
          (d.encerrada ? 0 : d.preco - d.recebido) +
          '"><strong>' +
          esc(d.nome) +
          '</strong><small>' +
          esc(d.turma_nome) +
          ' · ' +
          d.periodo +
          ' · ' +
          esc(ficha(d.edicao) ? nomeEdicao(ficha(d.edicao)) : '') +
          '</small>' +
          registro(d) +
          '</article>',
      )
      .join('')
  );
}
function indicadores(r, apoio = false) {
  r = { ...r, fornecedor: r.custo - r.desembolso };
  const blocos = [
    [
      'Revistas e materiais',
      {
        adquiridas: 'Revistas adquiridas',
        materiais: 'Materiais pedagógicos',
        entregas: 'Entregas brutas',
        devolvidas: 'Devoluções',
        entregues: 'Entregues líquidas',
        estoque: 'Estoque físico',
        reservadas: 'Reservadas',
        livres: 'Livres',
        quitadas: 'Quitadas',
        pendentes: 'Pagamento pendente',
        gratuitas: 'Gratuitas',
      },
    ],
    [
      'Aquisições e caixa',
      {
        custoRevistas: 'Custo das revistas',
        custoMateriais: 'Custo dos materiais',
        custo: 'Custo total de aquisição',
        desembolso: 'Desembolsado',
        fornecedor: 'A pagar ao fornecedor',
        recebido: 'Recebido líquido',
        caixa: 'Resultado de caixa',
        receber: 'A receber',
        reembolsar: 'A reembolsar',
      },
    ],
    [
      'Realizado',
      {
        margem: 'Margem das quitadas',
        subsidio: 'Custo subsidiado',
        coberto: 'Coberto pela margem',
      },
    ],
    [
      'Projeção',
      {
        potencial: 'Receita do estoque livre',
        projetada: 'Margem total prevista',
        previsto: 'Subsídio previsto',
        complemento: 'Complemento por ofertas',
        deficit: 'Necessidade total com prejuízos',
      },
    ],
  ];
  if (apoio) {
    blocos.splice(2);
    blocos[0][1] = { materiais: 'Unidades destinadas à classe' };
    blocos[1][1] = {
      custoMateriais: 'Custo pela EBD',
      desembolso: 'Desembolsado',
      fornecedor: 'A pagar ao fornecedor',
    };
  }
  return blocos
    .map(
      ([titulo, campos], i) =>
        '<article><h2>' +
        titulo +
        '</h2>' +
        Object.entries(campos)
          .filter(([k]) => k in r)
          .map(
            ([k, label]) =>
              '<div class="metrica">' +
              label +
              '<strong>' +
              (i ? moeda(r[k]) : r[k]) +
              '</strong></div>',
          )
          .join('') +
        '</article>',
    )
    .join('');
}
function render() {
  acoes.length = 0;
  $('abas').innerHTML = areas
    .map((a, i) => botao(a, () => mudar(i), aba === i))
    .join('');
  const edicoes = dados.edicoes.filter(
    (e) => e.tipo !== 'apoio' && (!e.turma || e.turma === turma),
  );
  const e = edicoes.find((e) => e.id === edicao) || edicoes[0];
  edicao = e?.id;
  let filtros = '';
  if (aba === 1 || aba === 2) {
    filtros =
      '<label>Classe<select id="turma">' +
      opcoes(listaTurmas().slice(aba === 1 ? 1 : 0), turma) +
      '</select></label>';
    if (aba === 1)
      filtros +=
        '<label>Edição<select id="edicao">' +
        opcoes(
          edicoes.map((x) => [x.id, nomeEdicao(x)]),
          edicao,
        ) +
        '</select></label>';
    else
      filtros +=
        '<label><input id="todos" type="checkbox" ' +
        (todos ? 'checked' : '') +
        '> Todos os trimestres</label>';
    filtros +=
      '<label>Buscar beneficiário<input id="busca" type="search" value="' +
      esc(busca) +
      '"></label>';
  }
  $('filtros').innerHTML = filtros;
  $('lista').innerHTML = [
    compras,
    () => distribuicao(e),
    atrasos,
    () =>
      indicadores(dados.total) +
      dados.edicoes
        .map(
          (x) =>
            '<details><summary>' +
            esc(nomeEdicao(x)) +
            '</summary>' +
            indicadores(x.resumo, x.tipo === 'apoio') +
            '</details>',
        )
        .join(''),
  ][aba]();
  if ($('turma'))
    $('turma').onchange = (ev) => {
      turma = ev.target.value;
      busca = '';
      carregar();
    };
  if ($('edicao'))
    $('edicao').onchange = (ev) => {
      edicao = ev.target.value;
      render();
    };
  if ($('forma'))
    $('forma').onchange = (ev) => {
      forma = ev.target.value;
      render();
    };
  if ($('todos'))
    $('todos').onchange = (ev) => {
      todos = ev.target.checked;
      carregar();
    };
  if ($('busca'))
    $('busca').oninput = (ev) => {
      busca = ev.target.value;
      filtrar();
    };
  filtrar();
}
verificarAcesso().then((perfil) => {
  if (perfil) carregar();
});
