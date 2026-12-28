# Revistas da EBD

A página `/revistas.html` abre em Distribuição no piloto de janeiro a março de 2027. Apenas administradores podem consultar ou alterar os registros. O acesso de professor à chamada continua igual.

## Primeiro uso

1. Em Distribuição, selecione cada classe e confirme o custeio padrão. A política vale para as próximas distribuições de alunos. Professores sempre pagam, mesmo em classe subsidiada.
2. Em Aquisições, crie uma edição por revista e versão. Informe o destino previsto dos exemplares livres e o repasse. Uma edição sem turma pode atender várias classes. Se houver estoques com destinos diferentes, cadastre edições separadas para projetá-los.
3. Registre a compra. Marque como paga apenas se o desembolso ocorreu na data da compra. Caso contrário, use Pagar fornecedor na data correspondente. O desembolso é integral. Para um lote complementar, use a mesma edição.
4. Na distribuição, selecione turma e edição. Confira a forma rápida antes de entregar e receber em um toque. Em Outras opções, registre pagamentos parciais, antecipações, datas passadas ou exceções justificadas. Para professor sem cadastro, informe o nome completo. Homônimos na mesma turma precisam de identificação distinta.
5. Em Pendências, consulte o período selecionado ou todos os trimestres. Abra o trimestre de origem para operar uma pendência antiga. A data de caixa pode ser posterior ao trimestre da edição.
6. Confira a Conciliação e expanda cada edição para revisar o estoque.

Os lançamentos manuais antigos são preservados. Não há importação, associação automática ou detecção de equivalência por valor. Para o piloto, confira o que já foi lançado antes de registrar as movimentações. Repetir uma despesa manual como compra paga duplicaria a saída.

## Retirada sem matrícula

Em Distribuição, escolha a classe de referência e uma edição de aluno. Toque em **+ Aluno avulso**, informe o nome completo e confira o custeio da classe. Escolha **Entregar** ou **Entregar e receber** e confirme. Para um pagamento posterior, busque o nome em Pendências. A retirada fica na turma escolhida, sem criar matrícula ou alterar a chamada. O sistema verifica nomes repetidos na mesma turma e edição. Para homônimos, inclua um identificador que diferencie as pessoas.

## Correções

Use Histórico e correções no exemplar. Devolver encerra a cobrança e libera o lote. Para pagamentos existentes, escolha reembolso imediato, reembolso pendente ou devolução mantendo a reserva. Nesta última opção o exemplar volta ao estoque físico e permanece comprometido. Um reembolso pendente só reduz o caixa quando realizado.

Estorne recebimentos incorretos com motivo, valor e forma. Para desfazer integralmente uma reserva use Cancelar reserva. Para corrigir beneficiário, lote ou política, reverta a operação e registre novamente. Compras pagas exigem estorno do desembolso incorreto antes do cancelamento. Lotes com exemplares ativos não podem ser cancelados. Estornos compensam o lançamento na data informada. Não edite diretamente o Firestore.

## Dados e cálculos

- O campo opcional `turmas.custeio_revista` recebe `individual` ou `ebd`. A configuração é obrigatória para distribuir.
- `revistas_edicoes` guarda título, versão, turma opcional, preço atual, destino, revisão e período no formato AAAA-T. O trimestre da edição independe das datas de caixa.
- `revistas_aquisicoes` guarda quantidade, custo unitário, preço sugerido e datas de aquisição e desembolso. PEPS usa data e, no empate, ordem de cadastro.
- `revistas_distribuicoes` guarda um exemplar, beneficiário, turma histórica, custeio, preço, custo e lote. A primeira entrega ou antecipação, inclusive parcial, compromete o lote. Novas compras não recalculam atribuições anteriores. Registre os eventos em ordem cronológica. Incluir um lote retroativo não reprocessa o histórico.
- `revistas_pagamentos` registra movimentos assinados e forma. O campo recebido da distribuição é atualizado na mesma transação. Valores monetários do módulo usam centavos inteiros.
- `revistas_operacoes` registra UID, instante e pedido original. Reenvios usam o mesmo identificador e conteúdo. Uma revisão desatualizada da edição exige conferir os dados novamente.
- `lancamentos_financeiros` recebe um documento por evento de caixa com origem revistas, identificador da operação, vínculo, valor_centavos e valor em reais para compatibilidade. Nenhuma margem ou gratuidade gera lançamento.
- Estoque físico é a quantidade adquirida menos as entregas líquidas. Reservas reduzem apenas o estoque livre. A margem realizada soma preço menos custo das unidades individuais quitadas, inclusive reservas. Devoluções encerradas saem dessa margem. O caixa líquido inclui pagamentos parciais e desconta reembolsos e desembolsos.
- A projeção soma a margem de todos os exemplares individuais ativos e a margem estimada do estoque livre para cobrança. O custo subsidiado previsto inclui as gratuidades e o estoque livre destinado à EBD. O complemento por ofertas é a parcela sem cobertura por margem positiva. A necessidade total também inclui eventual prejuízo das revistas cobradas.

## API e operação local

O Express aplica o middleware adminOnly a todas as rotas. O cliente usa apiFetch. GET /revistas?periodo=2027-1 consolida o período. GET /revistas/pendencias consulta todos os períodos. POST /revistas/operacoes recebe id, acao, periodo, data e os campos da ação. Operações de uma edição existente incluem edicao e revisao. O serviço valida tudo em uma transação.

Sem dependências novas, migração ou índices compostos previstos. As consultas usam índices automáticos. A revisão é por edição. As operações leem os lotes e distribuições da edição e a consulta global de pendências percorre todas as distribuições. Esse desenho prioriza o volume do piloto. É preciso conexão com o servidor. As regras de acesso direto ao Firestore devem impedir acesso dos clientes às coleções privadas. A API usa o Admin SDK. As regras remotas não foram verificadas.

Execute os testes puros com `npm test`. Para incluir o teste de integração, inicie um emulador local do Firestore e execute, ajustando a porta se necessário,

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8876 npm test
```

O teste usa projeto descartável com prefixo demo-ebd e exige endereço de loopback. Sem a variável, a integração é pulada. O teste não inicializa o servidor da aplicação nem lê suas chaves.

## Material de apoio e descontos

Em Aquisições → Nova edição, escolha Material de apoio pedagógico, informe a descrição e selecione a turma. Registre a compra no cartão criado. O custo entra no subsídio da EBD na aquisição. O desembolso só afeta o caixa quando pago. O material fica fora da distribuição e do estoque de revistas.

Se cadastrou um recurso visual como revista, abra Corrigir cadastro → Converter em material de apoio e confirme a classe. A conversão mantém compras e lançamentos originais, inclusive a descrição histórica. Para cadastros sem compras ativas, Excluir edição oculta a ficha e preserva a auditoria. Ambas as opções exigem ausência de histórico de distribuição.

Em Registrar compra, escolha Total líquido do item para informar o valor após descontos de toda a linha da nota. Cada lote gera uma única saída quando pago. O campo total registra os centavos exatos. Lotes antigos usam quantidade multiplicada pelo custo unitário. O custo do próximo exemplar é a divisão inteira do custo livre pela quantidade livre. Os centavos restantes ficam para os últimos exemplares. Uma devolução libera o custo atribuído originalmente.

## Importar uma nota em CSV

Em **Revistas → Aquisições**, baixe o [modelo CSV](../public/modelo-revistas.csv). Substitua os exemplos pelos dados da nota antes de importar. A foto precisa ser convertida em CSV previamente. O arquivo real da compra deve ficar fora da pasta pública.

1. Clique em **Importar nota CSV** e selecione o arquivo. A prévia usa o período do arquivo, mesmo se a data de pagamento pertencer a outro trimestre.
2. Compare quantidades, bruto, desconto e total com o documento original. Confira as turmas sugeridas por nome e versão. Em uma edição nova, o preço pode ser sugerido pelo trimestre anterior quando houver uma única correspondência. Revise os valores e o custeio. A importação não altera a configuração das classes.
3. Para uma compra já cadastrada, escolha **Vincular**. O sistema compara quantidade, data e valor líquido, inclusive a soma dos lotes manuais da mesma edição e data. Verifique se a sugestão corresponde à nota. Para uma edição existente sem a compra, use **Comprar na edição**. Só escolha **Criar edição e compra** se precisar de uma edição nova.
4. Se um lote divergir, **Corrigir lote** exige confirmação e mantém o registro anterior na auditoria. Só é possível corrigir um lote sem histórico de distribuição e sem pagamento anterior à nova data de aquisição. Para uma nota quitada com saldo não negativo, a diferença de lote pago compõe o complemento líquido. A nota guarda os ajustes por item. Para uma nota pendente ou com excesso já pago, os ajustes dos lotes pagos são registrados separadamente na data dos desembolsos. Se o cadastro da pasta visual contiver “visual”, “pasta” ou “apoio”, procure **Converter em apoio + Vincular**. A conversão exige ausência de distribuições e abrangência de todos os lotes ativos da edição. Caso contrário, revise o cadastro original antes de prosseguir.
5. Confira o caixa. Para Pix ou dinheiro, o saldo exclui lotes já pagos. Se houver uma saída manual do mesmo valor na data da nota, selecione-a para preservar a descrição, a data e o valor. Essa saída passa a ser protegida pelo módulo. Se o registro manual tiver outra data ou cobrir valores diferentes, confira a situação antes de confirmar. Pendente mantém em aberto os lotes ainda sem desembolso.
6. Clique em **Revisar e confirmar**. O servidor valida novamente a nota, vínculos e revisões, e grava tudo em uma transação. Com pagamento imediato e sem saída preexistente, registra uma única saída complementar quando o total da nota supera os desembolsos anteriores. Por exemplo, R$ 135,70 de itens restantes com ajuste de −R$ 0,22 geram uma saída de R$ 135,48. Lotes em aberto podem ser pagos individualmente depois. As aquisições mostram a referência da nota e o item.

### Formato e limites

CSV UTF-8 com ou sem BOM, delimitador ponto e vírgula, uma linha por item, até 80 itens e 40 mil caracteres. Para incluir ponto e vírgula em um texto, envolva o campo em aspas duplas e duplique aspas internas. Use valores em reais sem símbolo ou separador de milhar, com vírgula ou ponto e até duas casas decimais.

- Repita nota, serie, data (AAAA-MM-DD) e periodo (AAAA-T) em todas as linhas. A data é a da aquisição. Use item numérico único, codigo, descricao e turma_sugerida.
- tipo aceita revista ou apoio. versao aceita aluno ou professor e fica vazia para apoio.
- quantidade deve ser inteira. O produto de quantidade por unitario_bruto menos desconto_item deve ser igual a total_liquido.
- repasse e custeio podem ficar em branco para conferência. custeio aceita individual ou ebd. Professor é individual e apoio é ebd.
- As colunas total_nota e pagamento são opcionais. Se presentes, repita o total e a forma (pix, dinheiro ou pendente) em todas as linhas. Recomenda-se total_nota para detectar linhas ausentes.

Os endpoints POST /revistas/importacao/previa e POST /revistas/importacao/confirmar usam adminOnly. A coleção revistas_notas armazena a nota, vínculos e autoria. A chave única usa série e número, considerando um único fornecedor. Documentos de fornecedores diferentes com a mesma série e número conflitam. Cada edição existente pode ser selecionada uma única vez na nota. Não há exclusão ou reimportação automática de uma nota confirmada. Os estornos individuais permanecem disponíveis.
