# REQ-004 — Integração da Conta Tiny `OficialColombo` (`TINY_CD_COLOMBO_TOKEN`)

- **ID:** REQ-004
- **Classificação:** Integração multiempresa e ajuste de agrupamento gerencial (*integration* / *feature*)
- **Modo solicitado:** `Implement` (Implementação autorizada pelo usuário)
- **Status atual:** `READY FOR RELEASE` (implementado, testes da demanda 5/5 `PASSED`; aguardando validação com token real na VPS após deploy)
- **Data da revisão:** 2026-12-03
- **Branch Git:** `main` (commit base observado: `e1f45e9`)

---

## 1. Request Intake e Escopo (`request-intake`)

- **Objetivo de negócio:**
  Integrar a nova conta Tiny ERP **`OficialColombo`** utilizando a variável de ambiente `TINY_CD_COLOMBO_TOKEN`, aplicando as mesmas regras de captura e classificação das contas `Oficial` e `Prioriza` — com destaque para o canal **Vendas Diretas** — e consolidando seu faturamento nos indicadores gerenciais do painel.
- **Comportamento anterior (verificado no código-fonte):**
  - [site/dist/order-classifier.js](../../site/dist/order-classifier.js) declarava 4 contas em `COMPANY_CONFIGS` (`Oficial`, `Prioriza`, `OFICIALSP`, `OFICIALSP2`).
  - [site/dist/dashboard-data.js](../../site/dist/dashboard-data.js) calculava o subgrupo `Oficial Core` (`PRINCIPAL` no card `OFICIAL TOTAL`) apenas para `row.empresa === 'Oficial' && !full(row)`, o que deixaria qualquer nova empresa do grupo Oficial fora do subgrupo `Principal` (quebrando a soma `Principal + Full === Oficial Total`).
  - [site/dist/app.js](../../site/dist/app.js) inicializava a lista fixa de opções do filtro `#analyticCompany` com as 4 empresas anteriores.
- **Decisões confirmadas pelo solicitante:**
  1. **Variável de ambiente:** `TINY_CD_COLOMBO_TOKEN`.
  2. **Classificação de canais / Vendas Diretas:** Mesma regra vigente de `Oficial` e `Prioriza` (vendedores `Gabriel Barbosa`, `Camila Walesko`, `Andreia Otto`, `Isabel Lara`; termos `Venda Direta`/`VD`; `Martins`; marketplaces padrão; demais em `A identificar`; sem filtro restritivo de marcadores).
  3. **Agrupamento gerencial:** Somar em **Consolidado** e em **Oficial Total** (subgrupo **Principal / `Oficial Core`**), mantendo **Prioriza** isolada e listando **`OficialColombo`** como empresa própria no filtro da Tabela Analítica.
- **Escopo implementado:**
  - Registro de `OficialColombo` (`TINY_CD_COLOMBO_TOKEN`, `requiredMarkers: []`) e suporte a `Amazon FBA Classic` em [site/dist/order-classifier.js](../../site/dist/order-classifier.js).
  - Ajuste de `Oficial Core` em [site/dist/dashboard-data.js](../../site/dist/dashboard-data.js) para `row.empresa !== 'Prioriza' && !full(row)`.
  - Atualização de `SOURCE_LABEL` em [server.js](../../server.js) (a sincronização bootstrap, incremental de 3 min via `dataAtualizacao`, reconciliação completa, fila `syncQueue`, reconciliação histórica e [enrich-today.js](../../enrich-today.js) herdam automaticamente de `buildAccounts`).
  - Inclusão de `OficialColombo` no filtro `#analyticCompany` em [site/dist/app.js](../../site/dist/app.js).
  - Inclusão do placeholder `TINY_CD_COLOMBO_TOKEN=` em [deploy/setup-vps.sh](../../deploy/setup-vps.sh).
  - Suíte dedicada [tests/oficial-colombo.test.js](../../tests/oficial-colombo.test.js) e atualização dos mocks de 5 contas na suíte de regressão.
  - Sincronização de [README.md](../../README.md) e criação deste registro `REQ-004`.
- **Fora de escopo:**
  - Painel `raio-x/` (BigQuery D-1).
  - Alteração de novos vendedores ou regras de fallback de `Vendas Diretas`.
  - Criação de card/botão exclusivo no carrossel para `OficialColombo`.
  - Correção de 3 testes legados pré-existentes com falha no repositório (`TC-006/007`, `TC-203` e `TC-301`).
  - Operações de commit, push, deploy ou alteração de `.env`/`.env.local` em produção.

---

## 2. Requisitos e Regras de Negócio (`requirements-engineering`)

### Requisitos Funcionais (`FR`)
- **FR-001:** Carregar a conta `OficialColombo` a partir da variável de ambiente `TINY_CD_COLOMBO_TOKEN` via `buildAccounts(env)` sem marcadores obrigatórios (`requiredMarkers: []`).
- **FR-002:** Incluir todos os pedidos do dia retornados pela conta `OficialColombo` (exceto cancelados/excluídos), aplicando o mesmo ciclo de bootstrap, sync incremental (`dataAtualizacao`), reconciliação completa e reconciliação histórica das demais contas.
- **FR-003:** Classificar pedidos de `OficialColombo` com as mesmas regras de `Oficial`/`Prioriza`: `Martins` (prioridade), `Amazon FBA Classic` como `Amazon` + `Fulfillment`, vendedores de Vendas Diretas (`Gabriel Barbosa`, `Camila Walesko`, `Andreia Otto`, `Isabel Lara`), termos `Venda Direta`/`VD`, marketplaces padrão e `A identificar` como fallback.
- **FR-004:** Totalizar pedidos contabilizados de `OficialColombo` em `Consolidado`, `Oficial` (`OFICIAL TOTAL`) e `Oficial Core` (`PRINCIPAL` quando não-Fulfillment; `Full Oficial` se Fulfillment), preservando a invariante `Oficial === Oficial Core + Full Oficial` e mantendo `Prioriza` isolada.
- **FR-005:** Exibir `OficialColombo` como opção própria no filtro de empresa (`#analyticCompany`) da Tabela Analítica e preservar a identificação da empresa em cada linha de `analytics`.
- **FR-006:** Atualizar `SOURCE_LABEL` no payload da API e documentar `TINY_CD_COLOMBO_TOKEN` em `deploy/setup-vps.sh` e `README.md`.
- **FR-007:** Falhar explicitamente com `CONFIG_ERROR` (`Token Tiny não configurado para OficialColombo`) se `TINY_CD_COLOMBO_TOKEN` não estiver definido durante a sincronização.

### Regras de Negócio (`BR`)

| ID | Escopo | Condição | Resultado | Camada |
|---|---|---|---|---|
| **BR-001** | `OficialColombo` | Qualquer pedido válido do dia | `included = true`; `requiredMarkers = []` | `order-classifier.js` / `server.js` |
| **BR-002** | `OficialColombo` | Vendedor em `{Gabriel Barbosa, Camila Walesko, Andreia Otto, Isabel Lara}` ou metadados com `Venda(s) Direta(s)` / `VD` (após checagens prioritárias de `Martins`, `Amazon FBA Classic` e marketplaces) | `canal = 'Vendas Diretas'`, `fulfillment = false`, `modalidade = 'Padrão'` | `order-classifier.js` |
| **BR-003** | `OficialColombo` | `nomeEcommerce === 'Amazon FBA Classic'` | `canal = 'Amazon'`, `fulfillment = true`, `fulfillmentOrigem = 'Amazon FBA Classic'` | `order-classifier.js` |
| **BR-004** | Painel gerencial | `empresa === 'OficialColombo'` e `fulfillment === false` | Soma em `Consolidado`, `Oficial` e `Oficial Core` (`PRINCIPAL`); excluído de `Prioriza` e `Full Oficial` | `dashboard-data.js` |
| **BR-005** | Segurança / Config | `TINY_CD_COLOMBO_TOKEN` vazio ou ausente | Erro explícito `Token Tiny não configurado para OficialColombo` sem pular silenciosamente a conta | `server.js` |

---

## 3. Análise de Impacto Arquitetural (`architecture-impact-analysis`)

| Componente | Caminho | Tipo de Mudança | Risco | Compatibilidade / Observação |
|---|---|---|---|---|
| Classificador compartilhado | [site/dist/order-classifier.js](../../site/dist/order-classifier.js) | Modificado | Baixo | Adicionada ao final de `COMPANY_CONFIGS` preservando índices `0..3` |
| Totalizador gerencial | [site/dist/dashboard-data.js](../../site/dist/dashboard-data.js) | Modificado | Médio | Corrige `Oficial Core` para `row.empresa !== 'Prioriza' && !full(row)` garantindo soma consistente |
| Backend HTTP e Sincronização | [server.js](../../server.js) | Modificado | Baixo | Atualiza `SOURCE_LABEL`; coleta/fila/cache/SQLite operam dinamicamente sobre `accounts` |
| Scripts auxiliares | [enrich-today.js](../../enrich-today.js), [rebuild-confirmed-snapshots.js](../../rebuild-confirmed-snapshots.js) | Sem alteração direta | Baixo | Herdam `OficialColombo` automaticamente via `order-classifier.js` |
| Frontend JS | [site/dist/app.js](../../site/dist/app.js) | Modificado | Baixo | Inclui `OficialColombo` na lista padrão de `#analyticCompany` |
| Provisionamento VPS | [deploy/setup-vps.sh](../../deploy/setup-vps.sh) | Modificado | Baixo | Adiciona `TINY_CD_COLOMBO_TOKEN=` no fallback de criação de `.env.local` |
| Suíte de testes | [tests/oficial-colombo.test.js](../../tests/oficial-colombo.test.js) + 6 testes existentes | Criado / Modificado | Baixo | Cobertura unitária, VM frontend e HTTP E2E; mocks atualizados para 5 contas |
| Documentação | [README.md](../../README.md), [REQ-004](REQ-004-integracao-oficial-colombo.md) | Modificado / Criado | Baixo | Documenta 5 contas e variável `TINY_CD_COLOMBO_TOKEN` sem segredos |

---

## 4. Plano de Implementação (`implementation-planning`)

- `TASK-001` (`FR-001`, `FR-003`, `BR-001`–`BR-003`): Adicionar `OficialColombo` (`TINY_CD_COLOMBO_TOKEN`) em `site/dist/order-classifier.js`. — **Concluída**
- `TASK-002` (`FR-004`, `BR-004`): Ajustar `Oficial Core` em `site/dist/dashboard-data.js`. — **Concluída**
- `TASK-003` (`FR-002`, `FR-006`, `FR-007`, `BR-005`): Atualizar `SOURCE_LABEL` em `server.js`. — **Concluída**
- `TASK-004` (`FR-005`): Incluir `OficialColombo` no filtro `#analyticCompany` em `site/dist/app.js`. — **Concluída**
- `TASK-005` (`FR-006`): Incluir `TINY_CD_COLOMBO_TOKEN` em `deploy/setup-vps.sh`. — **Concluída**
- `TASK-006` (QA): Criar `tests/oficial-colombo.test.js` (`TC-401`–`TC-405`) e atualizar mocks dos testes existentes. — **Concluída**
- `TASK-007` (`documentation-as-code`, `release-management`): Atualizar `README.md` e registrar `REQ-004`. — **Concluída**

---

## 5. Garantia da Qualidade (`quality-assurance`)

- **Ambiente:** Windows local, Node.js `v26.13.1`, npm `11.20.0` (2026-12-03).

| Caso / Comando | Requisitos / Regras | Resultado | Evidência |
|---|---|---|---|
| `node --test tests/oficial-colombo.test.js` (`TC-401` a `TC-405`) | `FR-001`–`FR-007`, `BR-001`–`BR-005` | `PASSED` | 5/5 testes passaram (unitário `buildAccounts`/canais/Vendas Diretas, totalização `dashboard-data`, VM frontend `app.js`, integração HTTP bootstrap + incremental + erro de token ausente) |
| `npm test` (suíte completa, 47 testes) | Regressão geral | `44 PASSED / 3 FAILED (pré-existentes)` | Todos os testes de regressão impactados (incluindo `cancel-refresh`, `dashboard-data`, `financial-report`, `fulfillment-queue` `TC-201/202/204`, `goal-reveal`, `historical-reconciliation`, `incremental-sync` `TC-302/303/304/305`, `martins-channel`, `snapshot-store`) passaram. As 3 falhas (`TC-006/007`, `TC-203` e `TC-301`) já existiam no commit base `e1f45e9` antes de qualquer edição. |
| Chamada real à API Tiny da conta `OficialColombo` | `FR-001`, `FR-002` | `NOT EXECUTED` | Não há `.env`/`.env.local` com tokens reais neste workspace local; requer validação após deploy/reload na VPS onde `TINY_CD_COLOMBO_TOKEN` está configurado. |

---

## 6. Prontidão para Release e Handover (`release-management`)

- **Decisão de prontidão:** `READY WITH ACCEPTED RISKS` (código e testes da demanda 100% validados localmente; riscos aceitos: validação com token real somente na VPS e presença de 3 testes legados pré-existentes desatualizados em `main`).
- **Pré-requisitos antes de deploy em produção:**
  1. Confirmar que `TINY_CD_COLOMBO_TOKEN` está preenchido com o token válido em `/var/www/faturamento-diario/.env.local` (ou `.env`) na VPS **antes** do `pm2 reload bi-vendas`, pois `server.js` aborta a sincronização se qualquer token configurado em `COMPANY_CONFIGS` estiver ausente (`CONFIG_ERROR`).
  2. Autorizar explicitamente commit e push para `main` (o push em `main` dispara `.github/workflows/deploy.yml`).
  3. Após reload do PM2 na VPS, executar smoke test em `GET /api/queue` e `GET /api/update-data?mode=full` confirmando a presença de `OficialColombo` com status `completed` e pedidos de Vendas Diretas refletidos na Tabela Analítica e em `OFICIAL TOTAL` (`PRINCIPAL`).
- **Plano de rollback:** Reverter o commit em `main` (`git revert <commit>`) e executar reload do PM2 (`deploy/update.sh`). Snapshots no SQLite e `data/hourly-snapshots.json` são puramente aditivos e permanecem retrocompatíveis.
- **Aceite de negócio:** `PENDING` (aguardando validação do solicitante em produção).
