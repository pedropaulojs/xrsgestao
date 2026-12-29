# Lista de testes

## Autenticação e proteção
1. Abrir o site sem login: aparece só a tela de entrada (menu e conteúdo ocultos).
2. Criar a primeira conta: vira administrador e entra.
3. Criar uma segunda conta: mensagem "Aguarde o administrador liberar"; não entra.
4. Admin muda a segunda conta para `consulta`: ela entra e vê tudo, mas qualquer gravação mostra "somente consulta".
5. Mudar para `editor`: consegue lançar/editar/excluir, mas não vê Configurações e não renomeia/remove opções.
6. Mudar para `bloqueado`: ao entrar aparece "acesso bloqueado".
7. Sair: volta à tela de entrada; recarregar a página não reabre o app.
8. "Esqueci a senha": recebe e-mail, abre o link e consegue definir nova senha.
9. Senha errada: mensagem "E-mail ou senha incorretos".
10. Tentar o último admin virar consulta: o banco recusa.

## RLS (no SQL Editor ou com a chave anon via curl)
11. Requisição com a chave anon sem login em `/rest/v1/lancamentos`: retorna vazio/erro (nunca dados).
12. Usuário `consulta` tentando `insert`/`update`/`delete` direto na API: negado.
13. Usuário `editor` tentando `update` em `app_config` ou `profiles`: negado.
14. Usuário `pendente` lendo qualquer tabela: vazio.
15. Só admin lê `log_atividades`.

## Dados
16. Importar os CSVs: contagens batem com o app antigo (155 lançamentos e 27 notas de faturamento na última importação).
17. Controle Financeiro: receitas, despesas, saldo, dívida de credores e "a pagar" iguais ao app antigo.
18. Lançar despesa com credor: o saldo do credor diminui; com natureza crédito (receita) vinculada: aumenta (créditos em azul).
19. Credor inexistente no lançamento: erro "não está cadastrado".
20. Renomear credor: lançamentos acompanham. Excluir credor com lançamentos: bloqueado.
21. Credores "Lucy Posto" e "Lucy Posto – Filha" continuam distintos.
22. Marcar pago: `pago = SIM`, `quando` = hoje, `valor pago` = valor.
23. Ensacamento: total = sacos × R$/saco (2 casas); fardos total idem.
24. Entrega: peso por saco calculado; localização nova cria o local de estoque.
25. Estoque: produzido, entregue e saldo iguais ao app antigo.
26. Dashboards (Lançamentos, Ensacamento, Entregas) com e sem filtro de datas.
27. Opções: adicionar, renomear (atualiza registros antigos e mostra a quantidade) e remover.

## Faturamento e anexos
28. Nota de entrada com emissão própria SIM e 100 sacos: 70 milho / 30 sorgo, inteiros (arredondamento matemático).
29. Nota repetida (mesmo sentido, número e código): bloqueada.
30. Data de pagamento sem marcar paga: erro; marcar "paga" preenche a data de hoje.
31. CPF com número de dígitos errado e CEP inválido: erros.
32. Anexar PDF, JPG e XML (até 8 MB): enviados e abrem pelo 📎 (link temporário).
33. Anexar arquivo de 9 MB ou `.exe`: recusado.
34. Anexo antigo do Drive ainda abre.

## Faturamento: colunas novas da saída
38. Cadastrar nota de saída com sacos entregues 1000, atestados 950 e valores: a coluna "+20%" sugere 1140 (950 × 1,2); alterar para 1150 e salvar mantém 1150.
39. Deixar atestados vazio e entregues 1000: sugestão 1200. Entregues 1001 e atestados vazio: 1201 (arredondamento matemático).
40. Valores negativos ou quantidades negativas: recusados.
41. Editar uma nota de saída antiga (sem as colunas novas): abre, salva e as colunas ficam vazias.
42. Tabela de saída mostra as 6 colunas novas e o rodapé soma cada uma; o relatório traz o quadro "sacos entregues, atestados e +20%".
43. Importar `stg_faturamento.csv` (com as 6 colunas novas vazias) e rodar `importar_dados()`: 29 notas, sem erro.
44. Notas de entrada ignoram essas colunas.

## Controle de Faturamento (aba nova)
45. Abrir a aba: tabela vazia ("Nenhuma nota cadastrada ainda"), sem dados pré-carregados.
46. Cadastrar nota (NR NF, cliente, emissão, valor): aparece na tabela; repetir o mesmo NR NF para o mesmo cliente é recusado.
47. "+ Adicionar data (A LIBERAR)": cria coluna no fim chamada A LIBERAR; escolher a data no cabeçalho troca o título pela data e reordena as colunas por data.
48. Digitar valor na célula de uma data e dar Enter: salva; apagar o valor remove a liberação. Liberado e Saldo atualizam na hora, junto com rodapé e cartões.
49. Liberar mais do que o valor da nota: aviso, saldo em vermelho.
50. Estrela destaca a linha em azul; ✕ exclui a nota (confirma antes); ✕ no cabeçalho remove a coluna e os valores dela.
51. Busca, ordem, "só com saldo", baixar .csv e imprimir.
52. "Trazer notas de saída do Faturamento": traz só NR NF, emissão e valor, sem repetir notas já existentes.
53. Perfil consulta: vê tudo e não consegue alterar nada.

## Publicação
35. Deploy no Cloudflare Pages abre em HTTPS e carrega `style.css`, `config.js` e `script.js` sem 404.
36. Console do navegador sem erros e sem a chave secreta do Supabase em nenhum arquivo (`grep -ri service_role .` deve voltar vazio).
37. Testar no celular (largura estreita) e em janela anônima.
