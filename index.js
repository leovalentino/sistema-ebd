// 1. Carrega as variáveis do arquivo ..env
require('dotenv').config();

const express = require('express');
const admin = require("firebase-admin");
const cors = require('cors');

// 2. Lê a variável de ambiente (Se não tiver nada, assume 'development')
const AMBIENTE = process.env.NODE_ENV || 'development';

// Verifica se é produção
const isProduction = AMBIENTE === 'production';

let serviceAccount;

if (isProduction) {
  console.log("🔴 AMBIENTE: PRODUÇÃO (DADOS REAIS)");
  // Em produção (no servidor), o arquivo deve existir lá
  try {
    serviceAccount = require("./ebd-803-firebase-key.json");
  } catch (e) {
    console.error("ERRO CRÍTICO: Arquivo de credenciais de produção não encontrado!");
    process.exit(1);
  }
} else {
  console.log("🟢 AMBIENTE: DESENVOLVIMENTO (TESTE)");
  serviceAccount = require("./ebd-803-firebase-key-test.json");
}

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});
const db = admin.firestore(); // Conecta no banco de dados
const { autenticar, exigirRole } = require('./authMiddleware')(admin, db);
const adminOnly = [autenticar, exigirRole('admin')];
const authenticated = [autenticar, exigirRole('admin', 'professor')];

// --- CONFIGURAÇÕES DO SERVIDOR (EXPRESS) ---
const app = express();
app.use(cors());          // Libera acesso para navegadores
app.use(express.json());  // Permite receber dados em JSON

// Diz para o servidor entregar os arquivos da pasta 'public' (index.html, etc)
app.use(express.static('public')); 

require('./revistas/rotas')(app, db, adminOnly);

// Rota 1: Teste
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.get('/api/firebase-config', (req, res) => res.json({
  apiKey: process.env.FIREBASE_API_KEY,
  authDomain: process.env.FIREBASE_AUTH_DOMAIN,
  projectId: process.env.FIREBASE_PROJECT_ID,
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.FIREBASE_APP_ID
}));
app.get('/api/me', autenticar, (req, res) => res.json(req.user));

// Rota 2: Listar Turmas
app.get('/turmas', ...authenticated, async (req, res) => {
  const snapshot = await db.collection('turmas').get();
  const lista = [];
  snapshot.forEach(doc => lista.push({ id: doc.id, ...doc.data() }));
  res.json(lista);
});

// Rota 3: Cadastrar Aluno
app.post('/alunos', ...adminOnly, async (req, res) => {
  try {
    // Recebe a data junto com os outros dados
    const { nome, turma_id, ativo, data_nascimento } = req.body;
    
    await db.collection('alunos').add({
      nome: nome,
      turma_id: turma_id,
      ativo: ativo,
      data_nascimento: data_nascimento || null, // Salva null se não preencher
      criado_em: new Date().toISOString()
    });
    res.json({ sucesso: true });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Rota 4: BUSCAR ALUNOS DA TURMA
app.get('/turmas/:turmaId/alunos', ...authenticated, async (req, res) => {
  try {
    const turmaId = req.params.turmaId;

    const snapshot = await db.collection('alunos')
      .where('turma_id', '==', turmaId)
      .get();

    const listaAlunos = [];
    snapshot.forEach(doc => {
      listaAlunos.push({
        id: doc.id,
        ...doc.data()
      });
    });

    res.json(listaAlunos);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Rota 5: PAINEL FINANCEIRO (Agrupado por TRIMESTRE)
// --- CATEGORIAS FINANCEIRAS ---
// Lista fixa. Lançamentos manuais guardam a escolha em categoria_financeira.
// Lançamentos do módulo de revistas recebem a categoria por derivação, sem gravação.
const CATEGORIAS_FINANCEIRAS = ['Itens para café da manhã', 'Recebimento de revistas', 'Compra de revistas'];
const CATEGORIA_POR_MOVIMENTO_REVISTAS = {
  Recebimento: 'Recebimento de revistas',
  Estorno: 'Recebimento de revistas',
  Reembolso: 'Recebimento de revistas',
  Compra: 'Compra de revistas',
  'Estorno de desembolso': 'Compra de revistas',
  'Correção de compra': 'Compra de revistas',
};
function categoriaFinanceira(lancamento) {
  if (lancamento.origem === 'revistas') return CATEGORIA_POR_MOVIMENTO_REVISTAS[lancamento.categoria] || null;
  return CATEGORIAS_FINANCEIRAS.includes(lancamento.categoria_financeira) ? lancamento.categoria_financeira : null;
}

app.get('/financeiro/categorias', ...adminOnly, (req, res) => res.json({ categorias: CATEGORIAS_FINANCEIRAS }));

app.get('/financeiro/resumo', ...adminOnly, async (req, res) => {
  try {
    const snapshot = await db.collection('relatorios_aula')
        .where('oferta_total', '>', 0)
        .orderBy('oferta_total', 'desc')
        .get();

    const dadosPorTrimestre = {};
    let totalGeral = 0;

    // Nomes bonitos para exibir
    const nomesTrimestres = {
      1: "Jan-Mar",
      2: "Abr-Jun",
      3: "Jul-Set",
      4: "Out-Dez"
    };

    snapshot.forEach(doc => {
      const data = doc.data();
      const valor = data.oferta_total;

      const dataJS = data.data_aula.toDate();
      const mes = dataJS.getMonth(); // 0 a 11
      const ano = dataJS.getFullYear();

      // CÁLCULO MÁGICO DO TRIMESTRE
      const numTrimestre = Math.floor(mes / 3) + 1;

      // Cria a chave ex: "Jan-Mar/2024"
      const chave = `${nomesTrimestres[numTrimestre]}/${ano}`;

      if (!dadosPorTrimestre[chave]) {
        dadosPorTrimestre[chave] = { entradas_aulas: 0, entradas_avulsas: 0, saidas: 0 };
      }

      dadosPorTrimestre[chave].entradas_aulas += valor;
      totalGeral += valor;
    });

    // Transforma em array inicial
    const relatorioFinal = Object.keys(dadosPorTrimestre).map(chave => ({
      periodo: chave,
      entradas_aulas: dadosPorTrimestre[chave].entradas_aulas,
      entradas_avulsas: dadosPorTrimestre[chave].entradas_avulsas,
      saidas: dadosPorTrimestre[chave].saidas,
      total: dadosPorTrimestre[chave].entradas_aulas + dadosPorTrimestre[chave].entradas_avulsas - dadosPorTrimestre[chave].saidas
    }));

    // --- LANÇAMENTOS AVULSOS (Novos) ---
    const snapshotLancamentos = await db.collection('lancamentos_financeiros')
        .orderBy('data', 'desc')
        .get();

    const listaLancamentos = [];
    snapshotLancamentos.forEach(doc => {
      const data = doc.data();
      const valor = (data.valor_centavos ?? Math.round((data.valor || 0) * 100)) / 100;
      const tipo = data.tipo; // 'entrada' ou 'saida'
      const dataJS = data.data.toDate();
      
      const mes = dataJS.getMonth();
      const ano = dataJS.getFullYear();
      const numTrimestre = Math.floor(mes / 3) + 1;
      const chave = `${nomesTrimestres[numTrimestre]}/${ano}`;

      // Adiciona ao total geral
      totalGeral += (tipo === 'entrada' ? valor : -valor);

      // Adiciona ao histórico por trimestre
      let itemExistente = relatorioFinal.find(r => r.periodo === chave);
      if (!itemExistente) {
        itemExistente = { periodo: chave, entradas_aulas: 0, entradas_avulsas: 0, saidas: 0, total: 0 };
        relatorioFinal.push(itemExistente);
      }

      if (tipo === 'entrada') {
        itemExistente.entradas_avulsas += valor;
      } else {
        itemExistente.saidas += valor;
      }
      itemExistente.total = itemExistente.entradas_aulas + itemExistente.entradas_avulsas - itemExistente.saidas;

      listaLancamentos.push({ id: doc.id, ...data, categoria_financeira: categoriaFinanceira(data), data_formatada: dataJS.toLocaleDateString('pt-BR') });
    });

    // --- SALDO TRANSPORTADO ENTRE TRIMESTRES (a partir de Jan-Mar/2027) ---
    // Só cálculo de exibição: nenhum lançamento é gravado.
    // O saldo inicial de 2027-1 é o resultado de Out-Dez/2026, que já inclui o
    // saldo remanescente lançado manualmente até 2026.
    const ordemTri = { 'Jan-Mar': 1, 'Abr-Jun': 2, 'Jul-Set': 3, 'Out-Dez': 4 };
    const indice = chave => { const [n, a] = chave.split('/'); return Number(a) * 4 + ordemTri[n] - 1; };
    const chaveDe = idx => `${nomesTrimestres[(idx % 4) + 1]}/${Math.floor(idx / 4)}`;
    const centavosDe = v => Math.round(v * 100);
    const INICIO_TRANSPORTE = indice('Jan-Mar/2027');

    const hoje = new Date();
    const idxAtual = hoje.getFullYear() * 4 + Math.floor(hoje.getMonth() / 3);
    const idxMax = Math.max(idxAtual, ...relatorioFinal.map(r => indice(r.periodo)));

    // Trimestres sem movimento também recebem o saldo transportado.
    for (let idx = INICIO_TRANSPORTE; idx <= idxMax; idx++) {
      const chave = chaveDe(idx);
      if (!relatorioFinal.some(r => r.periodo === chave)) {
        relatorioFinal.push({ periodo: chave, entradas_aulas: 0, entradas_avulsas: 0, saidas: 0, total: 0 });
      }
    }

    const porIndice = {};
    relatorioFinal.forEach(r => { porIndice[indice(r.periodo)] = r; });
    let saldoCentavos = centavosDe(porIndice[INICIO_TRANSPORTE - 1]?.total || 0);
    for (let idx = INICIO_TRANSPORTE; idx <= idxMax; idx++) {
      const r = porIndice[idx];
      r.saldo_anterior = saldoCentavos / 100;
      saldoCentavos += centavosDe(r.total);
      r.saldo_final = saldoCentavos / 100;
    }

    // Lançamento manual de saldo anterior a partir de 2027 duplicaria o transporte automático.
    const padraoSaldoManual = /saldo\s+(remanescente|anterior|transportado)|remanescente/i;
    listaLancamentos.forEach(l => {
      if (l.origem || l.estorno || l.tipo !== 'entrada' || !padraoSaldoManual.test(l.descricao || '')) return;
      const dataJS = l.data.toDate();
      const idx = dataJS.getFullYear() * 4 + Math.floor(dataJS.getMonth() / 3);
      if (idx < INICIO_TRANSPORTE) return;
      l.possivel_saldo_duplicado = true;
      const r = porIndice[idx];
      if (r) r.saldo_manual_duplicado = (r.saldo_manual_duplicado || 0) + 1;
    });

    // Recebimentos, estornos e reembolsos de revistas apontam para o exemplar (vinculo).
    // Só leitura: anexa nome e turma de quem pagou para exibição no relatório.
    try {
      const comPagador = listaLancamentos.filter(l =>
        l.origem === 'revistas' &&
        ['Recebimento', 'Estorno', 'Reembolso'].includes(l.categoria) &&
        typeof l.vinculo === 'string' && l.vinculo && !l.vinculo.includes('/'));
      const ids = [...new Set(comPagador.map(l => l.vinculo))];
      const pagadores = {};
      for (let i = 0; i < ids.length; i += 100) {
        const refs = ids.slice(i, i + 100).map(id => db.collection('revistas_distribuicoes').doc(id));
        const docs = await db.getAll(...refs);
        docs.forEach(d => {
          if (d.exists) pagadores[d.id] = { nome: d.get('nome') || null, turma: d.get('turma_nome') || null };
        });
      }
      comPagador.forEach(l => { if (pagadores[l.vinculo]) l.pagador = pagadores[l.vinculo]; });
    } catch (erroPagador) {
      console.error('Falha ao identificar pagadores de revistas:', erroPagador);
    }

    res.json({
      total_acumulado: totalGeral,
      historico: relatorioFinal,
      lancamentos: listaLancamentos
    });

  } catch (erro) {
    console.error(erro);
    res.status(500).json({ erro: erro.message });
  }
});

// --- NOVAS ROTAS FINANCEIRAS ---
app.post('/financeiro/lancamentos', ...adminOnly, async (req, res) => {
  try {
    const { valor, tipo, descricao, data, categoria } = req.body;
    if (categoria && !CATEGORIAS_FINANCEIRAS.includes(categoria)) {
      return res.status(400).json({ erro: 'Categoria inválida' });
    }
    
    // Valor deve ser número positivo (convertido de string no frontend se necessário)
    const valorNum = parseFloat(valor);
    if (isNaN(valorNum)) return res.status(400).json({ erro: "Valor inválido" });

    const dataObj = data ? new Date(data + "T12:00:00") : new Date();

    const novoLancamento = {
      ...(categoria ? { categoria_financeira: categoria } : {}),
      valor: valorNum,
      tipo, // 'entrada' ou 'saida'
      descricao,
      data: admin.firestore.Timestamp.fromDate(dataObj),
      criado_em: admin.firestore.Timestamp.now()
    };

    const docRef = await db.collection('lancamentos_financeiros').add(novoLancamento);
    res.json({ sucesso: true, id: docRef.id });

  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.delete('/financeiro/lancamentos/:id', ...adminOnly, async (req, res) => {
  try {
    const { id } = req.params;
    const ref = db.collection('lancamentos_financeiros').doc(id);
    const atual = await ref.get();
    if (!atual.exists) return res.status(404).json({ erro: 'Lançamento não encontrado' });
    if (atual.get('origem') === 'revistas') {
      return res.status(409).json({ erro: 'Corrija pelo módulo de revistas' });
    }
    if (atual.get('estorno')) {
      return res.status(409).json({ erro: 'Lançamento anulado não pode ser alterado' });
    }
    await ref.delete({ lastUpdateTime: atual.updateTime });
    res.json({ sucesso: true });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Classifica um lançamento manual. Categoria vazia remove a classificação.
app.patch('/financeiro/lancamentos/:id/categoria', ...adminOnly, async (req, res) => {
  try {
    const categoria = req.body?.categoria || null;
    if (categoria !== null && !CATEGORIAS_FINANCEIRAS.includes(categoria)) {
      return res.status(400).json({ erro: 'Categoria inválida' });
    }
    const ref = db.collection('lancamentos_financeiros').doc(req.params.id);
    const atual = await ref.get();
    if (!atual.exists) return res.status(404).json({ erro: 'Lançamento não encontrado' });
    if (atual.get('origem') === 'revistas') {
      return res.status(409).json({ erro: 'A categoria de lançamentos de revistas é automática' });
    }
    if (atual.get('estorno')) {
      return res.status(409).json({ erro: 'Lançamento anulado não pode ser alterado' });
    }
    await ref.update(
      { categoria_financeira: categoria === null ? admin.firestore.FieldValue.delete() : categoria },
      { lastUpdateTime: atual.updateTime },
    );
    res.json({ sucesso: true });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

app.patch('/financeiro/lancamentos/:id', ...adminOnly, async (req, res) => {
  try {
    const { id } = req.params;
    const { valor } = req.body;
    if (valor === undefined || isNaN(parseFloat(valor))) {
      return res.status(400).json({ erro: 'Valor inválido' });
    }
    const ref = db.collection('lancamentos_financeiros').doc(id);
    const atual = await ref.get();
    if (!atual.exists) return res.status(404).json({ erro: 'Lançamento não encontrado' });
    if (atual.get('origem') === 'revistas') {
      return res.status(409).json({ erro: 'Corrija pelo módulo de revistas' });
    }
    if (atual.get('estorno')) {
      return res.status(409).json({ erro: 'Lançamento anulado não pode ser alterado' });
    }
    await ref.update({ valor: parseFloat(valor) }, { lastUpdateTime: atual.updateTime });
    res.json({ sucesso: true });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Rota: Criar Nova Turma
app.post('/turmas', ...adminOnly, async (req, res) => {
  try {
    const doc = await db.collection('turmas').add(req.body);
    res.json({ id: doc.id, sucesso: true });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Rota 6: Listar Relatórios (Para o Dashboard)
app.get('/relatorios', ...adminOnly, async (req, res) => {
  try {
    // Busca ordenado por data (do mais recente para o antigo)
    const snapshot = await db.collection('relatorios_aula')
      .orderBy('data_aula', 'desc')
      .get();

    const relatorios = [];
    snapshot.forEach(doc => {
      const data = doc.data();
      // Converte o Timestamp do Firebase para data legível
      const dataFormatada = data.data_aula.toDate().toLocaleDateString('pt-BR');
      
      relatorios.push({
        id: doc.id,
        ...data,
        data_formatada: dataFormatada
      });
    });

    res.json(relatorios);
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Rota: Editar Aluno
app.put('/alunos/:id', ...adminOnly, async (req, res) => {
  try {
    const { id } = req.params;
    const dadosAtualizados = req.body; // Pega tudo que vier (nome, data, etc)
    
    await db.collection('alunos').doc(id).update(dadosAtualizados);
    res.json({ sucesso: true });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Rota: Transferir aluno de turma
// Muda só a turma atual. Chamadas e revistas anteriores guardam a turma da época e não mudam.
app.post('/alunos/:id/transferir', ...adminOnly, async (req, res) => {
  try {
    const destino = req.body?.turma_id;
    if (typeof destino !== 'string' || !destino || destino.includes('/')) {
      return res.status(400).json({ erro: 'Turma de destino inválida' });
    }
    const alunoRef = db.collection('alunos').doc(req.params.id);
    const resultado = await db.runTransaction(async (tx) => {
      const aluno = await tx.get(alunoRef);
      if (!aluno.exists) return { status: 404, erro: 'Aluno não encontrado' };
      const origem = aluno.get('turma_id') || null;
      if (origem === destino) return { status: 409, erro: 'O aluno já está nesta turma' };
      const [turmaDestino, turmaOrigem] = await Promise.all([
        tx.get(db.collection('turmas').doc(destino)),
        origem && !origem.includes('/') ? tx.get(db.collection('turmas').doc(origem)) : null,
      ]);
      if (!turmaDestino.exists) return { status: 404, erro: 'Turma de destino não encontrada' };
      const registro = {
        de: origem,
        de_nome: turmaOrigem?.exists ? turmaOrigem.get('nome') : null,
        para: destino,
        para_nome: turmaDestino.get('nome'),
        em: new Date().toISOString(),
        uid: req.user?.uid || null,
      };
      tx.update(alunoRef, {
        turma_id: destino,
        transferencias: admin.firestore.FieldValue.arrayUnion(registro),
      });
      return { status: 200, registro };
    });
    if (resultado.erro) return res.status(resultado.status).json({ erro: resultado.erro });
    res.json({ sucesso: true, transferencia: resultado.registro });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// Rota: Excluir Relatório (Para corrigir chamadas erradas)
app.delete('/relatorios/:id', ...adminOnly, async (req, res) => {
  try {
    const { id } = req.params;
    await db.collection('relatorios_aula').doc(id).delete();
    res.json({ sucesso: true });
  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// --- NOVO: Rota para verificar se já tem chamada no dia ---
app.get('/relatorios/medias', ...adminOnly, async (req, res) => {
  try {
    const { data_inicio, data_fim } = req.query;

    let query = db.collection('relatorios_aula');

    if (data_inicio && data_fim) {
      const start = admin.firestore.Timestamp.fromDate(new Date(data_inicio + "T00:00:00"));
      const end = admin.firestore.Timestamp.fromDate(new Date(data_fim + "T23:59:59"));
      query = query.where('data_aula', '>=', start).where('data_aula', '<=', end);
    }

    const snapshotRelatorios = await query.get();
    const snapshotTurmas = await db.collection('turmas').get();

    const mapaTurmas = {};
    snapshotTurmas.forEach(doc => {
      mapaTurmas[doc.id] = doc.data().nome;
    });

    const totaisPorTurma = {}; // { turmaId: { somaPres: 0, somaMatr: 0, somaAus: 0, somaVis: 0, somaTotal: 0, somaOferta: 0, somaBib: 0, somaRev: 0, qtd: 0 } }
    const datasUnicas = new Set();

    snapshotRelatorios.forEach(doc => {
      const data = doc.data();
      const turmaId = data.turma_id;
      
      // Adiciona a data ao Set para contar domingos únicos
      if (data.data_aula) {
        datasUnicas.add(data.data_aula.toDate().toLocaleDateString('pt-BR'));
      }
      
      const matriculados = data.detalhes_alunos ? data.detalhes_alunos.length : 0;
      const presentes = data.resumo ? data.resumo.presentes : 0;
      const ausentes = matriculados - presentes;
      const visitantes = data.resumo && data.resumo.visitantes ? (data.resumo.visitantes.quantidade || 0) : 0;
      const totalPessoas = presentes + visitantes;
      const oferta = data.oferta_total || 0;
      
      const bibMembros = data.resumo ? (data.resumo.biblias || 0) : 0;
      const revMembros = data.resumo ? (data.resumo.revistas || 0) : 0;
      const bibVis = data.resumo && data.resumo.visitantes ? (data.resumo.visitantes.biblias || 0) : 0;
      const revVis = data.resumo && data.resumo.visitantes ? (data.resumo.visitantes.revistas || 0) : 0;
      
      const totalBib = bibMembros + bibVis;
      const totalRev = revMembros + revVis;

      if (!totaisPorTurma[turmaId]) {
        totaisPorTurma[turmaId] = { 
          somaPres: 0, somaMatr: 0, somaAus: 0, somaVis: 0, 
          somaTotal: 0, somaOferta: 0, somaBib: 0, somaRev: 0, qtd: 0 
        };
      }

      totaisPorTurma[turmaId].somaPres += presentes;
      totaisPorTurma[turmaId].somaMatr += matriculados;
      totaisPorTurma[turmaId].somaAus += ausentes;
      totaisPorTurma[turmaId].somaVis += visitantes;
      totaisPorTurma[turmaId].somaTotal += totalPessoas;
      totaisPorTurma[turmaId].somaOferta += oferta;
      totaisPorTurma[turmaId].somaBib += totalBib;
      totaisPorTurma[turmaId].somaRev += totalRev;
      totaisPorTurma[turmaId].qtd += 1;
    });

    const medias = Object.keys(totaisPorTurma).map(turmaId => {
      const info = totaisPorTurma[turmaId];
      return {
        turma_id: turmaId,
        nome_turma: mapaTurmas[turmaId] || "Turma Desconhecida",
        total_aulas: info.qtd,
        media_presentes: info.somaPres / info.qtd,
        media_matriculados: info.somaMatr / info.qtd,
        media_ausentes: info.somaAus / info.qtd,
        media_visitantes: info.somaVis / info.qtd,
        media_total: info.somaTotal / info.qtd,
        media_oferta: info.somaOferta / info.qtd,
        media_biblias: info.somaBib / info.qtd,
        media_revistas: info.somaRev / info.qtd,
        percentual_frequencia: info.somaMatr > 0 ? (info.somaPres / info.somaMatr) * 100 : 0
      };
    });

    // Calcula as médias gerais
    let somaGeralPres = 0, somaGeralMatr = 0, somaGeralAus = 0, somaGeralVis = 0;
    let somaGeralTotal = 0, somaGeralOferta = 0, somaGeralBib = 0, somaGeralRev = 0;
    let qtdGeral = 0;

    Object.values(totaisPorTurma).forEach(info => {
      somaGeralPres += info.somaPres;
      somaGeralMatr += info.somaMatr;
      somaGeralAus += info.somaAus;
      somaGeralVis += info.somaVis;
      somaGeralTotal += info.somaTotal;
      somaGeralOferta += info.somaOferta;
      somaGeralBib += info.somaBib;
      somaGeralRev += info.somaRev;
      qtdGeral += info.qtd;
    });

    // O divisor para a média geral agora é o número de domingos (datas únicas)
    const divisorGeral = datasUnicas.size || 1;

    res.json({
      medias,
      geral: {
        media_presentes: somaGeralPres / divisorGeral,
        media_matriculados: somaGeralMatr / divisorGeral,
        media_ausentes: somaGeralAus / divisorGeral,
        media_visitantes: somaGeralVis / divisorGeral,
        media_total: somaGeralTotal / divisorGeral,
        media_oferta: somaGeralOferta / divisorGeral,
        media_biblias: somaGeralBib / divisorGeral,
        media_revistas: somaGeralRev / divisorGeral,
        percentual_frequencia: somaGeralMatr > 0 ? (somaGeralPres / somaGeralMatr) * 100 : 0
      },
      total_geral_aulas: qtdGeral,
      total_domingos: datasUnicas.size
    });

  } catch (erro) {
    console.error(erro);
    res.status(500).json({ erro: erro.message });
  }
});

function buildChamadaDocId(turmaId, dataAula) {
  return `${String(turmaId)}_${String(dataAula)}`.replace(/\//g, '-');
}

async function buscarChamadaPorTurmaEData(turmaId, data) {
  const docId = buildChamadaDocId(turmaId, data);
  const docRef = db.collection('relatorios_aula').doc(docId);
  const doc = await docRef.get();

  if (doc.exists) {
    return { id: doc.id, ref: docRef, data: doc.data() };
  }

  const timestamp = admin.firestore.Timestamp.fromDate(new Date(data + "T12:00:00"));
  const snapshot = await db.collection('relatorios_aula')
    .where('turma_id', '==', turmaId)
    .where('data_aula', '==', timestamp)
    .limit(1)
    .get();

  if (snapshot.empty) {
    return null;
  }

  const legacyDoc = snapshot.docs[0];
  return { id: legacyDoc.id, ref: legacyDoc.ref, data: legacyDoc.data() };
}

// --- NOVO: Rota para verificar se já tem chamada no dia ---
app.get('/chamada/verificar', ...authenticated, async (req, res) => {
  try {
    const { turma_id, data } = req.query;
    const chamada = await buscarChamadaPorTurmaEData(turma_id, data);

    if (!chamada) {
      return res.json({ encontrada: false });
    }

    return res.json({ encontrada: true, id: chamada.id, ...chamada.data });

  } catch (erro) {
    res.status(500).json({ erro: erro.message });
  }
});

// ATUALIZADO: Rota de Salvar com idempotencia por turma/data
app.post('/chamada', ...authenticated, async (req, res) => {
  try {
    const { turma_id, oferta, alunos, data_aula, visitantes, professor, observacoes } = req.body;

    if (!turma_id || !data_aula || !Array.isArray(alunos)) {
      return res.status(400).json({ erro: "Payload invalido para salvar chamada." });
    }

    // Prepara dados para salvar
    const timestampPadrao = admin.firestore.Timestamp.fromDate(new Date(data_aula + "T12:00:00"));

    const total_presentes = alunos.filter(a => a.presente).length;
    const total_biblias = alunos.filter(a => a.trouxe_biblia).length;
    const total_revistas = alunos.filter(a => a.trouxe_revista).length;

    const dadosRelatorio = {
      turma_id,
      data_aula: timestampPadrao,
      oferta_total: parseFloat(oferta) || 0,
      professor: professor || "",
      observacoes: observacoes || "",
      resumo: {
        presentes: total_presentes,
        biblias: total_biblias,
        revistas: total_revistas,
        visitantes: visitantes || { quantidade: 0, biblias: 0, revistas: 0 }
      },
      detalhes_alunos: alunos
    };

    const chamadaExistente = await buscarChamadaPorTurmaEData(turma_id, data_aula);
    const docId = chamadaExistente ? chamadaExistente.id : buildChamadaDocId(turma_id, data_aula);

    await db.collection('relatorios_aula').doc(docId).set(dadosRelatorio, { merge: true });
    res.json({
      sucesso: true,
      id: docId,
      mensagem: chamadaExistente ? "Chamada atualizada!" : "Nova chamada salva!"
    });

  } catch (erro) {
    console.error("ERRO NO CATCH:", erro);
    res.status(500).json({ erro: erro.message });
  }
});

//Salvar informações do dia (Clima, Secretário...)
app.post('/diario', ...adminOnly, async (req, res) => {
  try {
    const { data, clima, observacoes } = req.body;

    // Transforma "30/01/2025" em "30-01-2025" para usar como ID único
    const docId = data.replace(/\//g, '-');

    await db.collection('diario_geral').doc(docId).set({
      data,
      secretario: req.user.nome,
      clima,
      observacoes,
      ultima_atualizacao: new Date()
    }, { merge: true });

    res.json({ sucesso: true });
  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});

// 2. Ler todas as informações
app.get('/diario', ...adminOnly, async (req, res) => {
  try {
    const snapshot = await db.collection('diario_geral').get();
    const dados = [];
    snapshot.forEach(doc => dados.push(doc.data()));
    res.json(dados);
  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});

// Rota: Relatório de Frequência por Aluno (Ranking)
app.get('/relatorios/frequencia', ...adminOnly, async (req, res) => {
  try {
    const { data_inicio, data_fim } = req.query;

    if (!data_inicio || !data_fim) {
      return res.status(400).json({ erro: "Parâmetros data_inicio e data_fim são obrigatórios" });
    }

    // Converte para Timestamps do Firebase
    const startTimestamp = admin.firestore.Timestamp.fromDate(new Date(data_inicio + "T00:00:00"));
    const endTimestamp = admin.firestore.Timestamp.fromDate(new Date(data_fim + "T23:59:59"));

    // Busca relatórios no intervalo de datas
    const snapshot = await db.collection('relatorios_aula')
      .where('data_aula', '>=', startTimestamp)
      .where('data_aula', '<=', endTimestamp)
      .orderBy('data_aula', 'asc') // Ordena por data para calcular faltas consecutivas
      .get();

    // Busca turmas para mapear nomes
    const turmasSnapshot = await db.collection('turmas').get();
    const mapaTurmas = {};
    turmasSnapshot.forEach(doc => mapaTurmas[doc.id] = doc.data().nome);

    // Agrega dados por aluno
    const frequenciaPorAluno = {};
    const datasDistintas = new Set();
    const aulasPorTurma = {}; // Para contar aulas por turma

    snapshot.forEach(doc => {
      const data = doc.data();
      const turmaId = data.turma_id;

      // Conta datas distintas (domingos únicos)
      if (data.data_aula) {
        datasDistintas.add(data.data_aula.toDate().toISOString().split('T')[0]);
      }

      // Conta aulas por turma
      if (!aulasPorTurma[turmaId]) {
        aulasPorTurma[turmaId] = 0;
      }
      aulasPorTurma[turmaId]++;

      // Processa cada aluno
      if (data.detalhes_alunos && Array.isArray(data.detalhes_alunos)) {
        data.detalhes_alunos.forEach(aluno => {
          const chave = aluno.id;

          if (!frequenciaPorAluno[chave]) {
            frequenciaPorAluno[chave] = {
              id: aluno.id,
              nome: aluno.nome,
              turma_id: turmaId,
              turma_nome: mapaTurmas[turmaId] || 'Turma Desconhecida',
              presencas: 0,
              faltas: 0,
              faltas_justificadas: 0,
              total_aulas: 0,
              faltas_consecutivas: 0,
              _faltas_atuais: 0 // Auxiliar para cálculo
            };
          }

          frequenciaPorAluno[chave].total_aulas++;

          if (aluno.presente) {
            frequenciaPorAluno[chave].presencas++;
            frequenciaPorAluno[chave]._faltas_atuais = 0; // Reseta consecutivas se estiver presente
          } else if (aluno.falta_justificada) {
            // Falta justificada: neutra no cálculo de percentual
            frequenciaPorAluno[chave].faltas_justificadas++;
            // Se quiser que falta justificada TAMBÉM quebre a sequência de faltas, descomente:
            // frequenciaPorAluno[chave]._faltas_atuais = 0; 
          } else {
            // Falta normal
            frequenciaPorAluno[chave].faltas++;
            frequenciaPorAluno[chave]._faltas_atuais++;
            
            // Atualiza o recorde de faltas consecutivas se as atuais forem maiores
            if (frequenciaPorAluno[chave]._faltas_atuais > frequenciaPorAluno[chave].faltas_consecutivas) {
              frequenciaPorAluno[chave].faltas_consecutivas = frequenciaPorAluno[chave]._faltas_atuais;
            }
          }
        });
      }
    });

    // Converte para array e calcula percentual
    // Justificadas não afetam o cálculo: presencas / total_aulas
    const ranking = Object.values(frequenciaPorAluno)
      .map(aluno => {
        const { _faltas_atuais, ...dadosAluno } = aluno; // Remove campo auxiliar
        return {
          ...dadosAluno,
          percentual: dadosAluno.total_aulas > 0
            ? ((dadosAluno.presencas / dadosAluno.total_aulas) * 100).toFixed(2)
            : "0.00"
        };
      })
      .sort((a, b) => b.presencas - a.presencas); // Ordena por número de presenças (desc)

    res.json({
      periodo: { inicio: data_inicio, fim: data_fim },
      total_relatorios: datasDistintas.size,
      ranking: ranking
    });

  } catch (erro) {
    console.error("Erro ao gerar relatório de frequência:", erro);
    res.status(500).json({ erro: erro.message });
  }
});

// --- O LISTEN FICA NO FINAL DE TUDO ---
const PORTA = process.env.PORT || 3000;
app.listen(PORTA, () => {
  console.log(`Servidor rodando na porta ${PORTA}`);
});
