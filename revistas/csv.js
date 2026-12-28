const { exigir } = require('./calculos');
const { dataValida } = require('./servico');
const campos =
  'nota serie data periodo item codigo tipo descricao turma_sugerida versao quantidade unitario_bruto desconto_item total_liquido repasse custeio'.split(
    ' ',
  );

// CSV com ponto e vírgula e aspas duplicadas. Cada item ocupa uma linha.
function colunas(linha, n) {
  const valores = [];
  const campo = /(?:"((?:[^"]|"")*)"|([^";]*));/gy;
  const texto = linha + ';';
  while (campo.lastIndex < texto.length) {
    const m = campo.exec(texto);
    exigir(m, 'Aspas inválidas na linha ' + n);
    valores.push((m[1] ?? m[2]).replaceAll('""', '"').trim());
  }
  return valores;
}
function lerNota(csv) {
  exigir(
    typeof csv === 'string' && csv.length <= 40000,
    'CSV inválido ou maior que 40 mil caracteres',
  );
  const linhas = csv.trim().split(/\r?\n/);
  exigir(
    linhas.length >= 2 && linhas.length <= 81,
    'Informe entre 1 e 80 itens',
  );
  const cab = colunas(linhas.shift(), 1);
  exigir(
    new Set(cab).size === cab.length &&
      campos.every((k) => cab.includes(k)) &&
      cab.every((k) => [...campos, 'total_nota', 'pagamento'].includes(k)),
    'Cabeçalho inválido. Use o modelo CSV separado por ponto e vírgula.',
  );
  const numeros = new Set();
  let bruto = 0,
    total = 0,
    revistas = 0,
    materiais = 0,
    nota;
  const itens = linhas.map((linha, i) => {
    const v = colunas(linha, i + 2);
    const validar = (ok, msg) => exigir(ok, 'Linha ' + (i + 2) + ' · ' + msg);
    validar(
      v.length === cab.length && v.every((s) => s.length <= 120),
      'Confira as colunas e o tamanho dos campos',
    );
    const r = Object.fromEntries(cab.map((k, j) => [k, v[j]]));
    function centavos(k) {
      validar(/^\d{1,10}([.,]\d{1,2})?$/.test(r[k]), 'Valor inválido em ' + k);
      const [a, b = ''] = r[k].split(/[.,]/);
      return Number(a) * 100 + Number(b.padEnd(2, '0'));
    }
    validar(
      /^\d{1,9}$/.test(r.nota) &&
        +r.nota > 0 &&
        /^\d{1,3}$/.test(r.serie) &&
        /^20\d\d-[1-4]$/.test(r.periodo),
      'Confira nota, série e período',
    );
    const id = {
      numero: +r.nota,
      serie: +r.serie,
      data: r.data,
      periodo: r.periodo,
      forma: r.pagamento || '',
      declarado: r.total_nota ? centavos('total_nota') : null,
    };
    if (!nota) {
      nota = id;
      dataValida(r.data);
    }
    validar(
      JSON.stringify(nota) === JSON.stringify(id) &&
        ['', 'pix', 'dinheiro', 'pendente'].includes(id.forma),
      'Use uma única nota, data, período e forma de pagamento',
    );
    validar(
      /^\d{1,6}$/.test(r.item) && +r.item > 0 && !numeros.has(+r.item),
      'Item inválido ou repetido',
    );
    numeros.add(+r.item);
    const apoio = r.tipo === 'apoio';
    validar(
      r.descricao &&
        (apoio
          ? !r.versao
          : r.tipo === 'revista' && ['professor', 'aluno'].includes(r.versao)),
      'Descrição, tipo ou versão inválida',
    );
    const preco = r.repasse ? centavos('repasse') : null;
    const destino = apoio
      ? 'ebd'
      : r.versao === 'professor'
        ? 'individual'
        : r.custeio;
    validar(
      ['', 'individual', 'ebd'].includes(destino) &&
        (!r.custeio || r.custeio === destino) &&
        (!apoio || !preco),
      'Custeio ou repasse incompatível',
    );
    const quantidade = Number(r.quantidade);
    validar(
      /^\d+$/.test(r.quantidade) && quantidade > 0 && quantidade <= 100000,
      'Quantidade inválida',
    );
    const unitario = centavos('unitario_bruto'),
      desconto = centavos('desconto_item'),
      liquido = centavos('total_liquido');
    validar(
      unitario <= 10000000 &&
        liquido >= quantidade &&
        unitario * quantidade - desconto === liquido,
      'O bruto menos o desconto deve coincidir com o total líquido',
    );
    bruto += unitario * quantidade;
    total += liquido;
    if (apoio) materiais += quantidade;
    else revistas += quantidade;
    return {
      item: +r.item,
      codigo: r.codigo,
      titulo: r.descricao,
      turma: r.turma_sugerida,
      tipo: r.tipo,
      versao: r.versao || null,
      quantidade,
      unitario,
      desconto,
      total: liquido,
      preco,
      destino,
    };
  });
  exigir(
    nota.declarado === null || nota.declarado === total,
    'A soma dos itens difere do total da nota',
  );
  return {
    ...nota,
    itens,
    bruto,
    total,
    revistas,
    materiais,
    chave: nota.serie + '-' + nota.numero,
  };
}
module.exports = { lerNota };
