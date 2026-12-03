const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

const ROOT = path.resolve(__dirname, '..');
const classifier = require(path.join(ROOT, 'site', 'dist', 'order-classifier.js'));
const dashboardData = require(path.join(ROOT, 'site', 'dist', 'dashboard-data.js'));
const { brDateIso } = require(path.join(ROOT, 'site', 'dist', 'daily-targets.js'));

function brTodayDdMmYyyy() {
  const [yyyy, mm, dd] = brDateIso().split('-');
  return `${dd}/${mm}/${yyyy}`;
}

test('TC-401: buildAccounts registra OficialColombo via TINY_CD_COLOMBO_TOKEN sem filtro de marcadores', () => {
  const accounts = classifier.buildAccounts({
    TINY_OFICIAL_TOKEN: 'tok_of',
    TINY_PRIORIZA_TOKEN: 'tok_pr',
    TINY_OFICIALSP_TOKEN: 'tok_sp1',
    TINY_OFICIALSP2_TOKEN: 'tok_sp2',
    TINY_CD_COLOMBO_TOKEN: '  tok_colombo  '
  });

  assert.equal(accounts.length, 5);
  const colombo = accounts.find(acc => acc.empresa === 'OficialColombo');
  assert.ok(colombo);
  assert.equal(colombo.envKey, 'TINY_CD_COLOMBO_TOKEN');
  assert.equal(colombo.token, 'tok_colombo');
  assert.deepEqual(colombo.requiredMarkers, []);
  assert.ok(classifier.KNOWN_COMPANIES.includes('OficialColombo'));
  assert.equal(classifier.getCompanyConfig('oficialcolombo')?.envKey, 'TINY_CD_COLOMBO_TOKEN');
});

test('TC-402: OficialColombo segue mesma regra de Oficial/Prioriza para Vendas Diretas, Martins, marketplaces e Fulfillment', () => {
  // Vendedores de Vendas Diretas
  for (const vendedor of ['Gabriel Barbosa', 'Camila Walesko', 'Andreia Otto', 'Isabel Lara']) {
    const order = {
      id: '1',
      numero: '91001',
      situacao: 'Aprovado',
      valor: '350.00',
      nome_vendedor: vendedor
    };
    assert.equal(classifier.shouldIncludeOrder(order, 'OficialColombo'), true);
    assert.equal(classifier.channel(order, 'OficialColombo'), 'Vendas Diretas');
    const row = classifier.analyticRow(order, 'OficialColombo', true);
    assert.equal(row.empresa, 'OficialColombo');
    assert.equal(row.canal, 'Vendas Diretas');
    assert.equal(row.fulfillment, false);
    assert.equal(row.modalidade, 'Padrão');
    assert.equal(row.contabilizado, true);
  }

  // Termos Venda Direta / VD em observações ou marcadores
  assert.equal(
    classifier.channel({ id: '2', situacao: 'Faturado', obs: 'Pedido VD balcão Colombo' }, 'OficialColombo'),
    'Vendas Diretas'
  );
  assert.equal(
    classifier.channel(
      { id: '3', situacao: 'Faturado', marcadores: [{ marcador: { descricao: 'Vendas Diretas' } }] },
      'OficialColombo'
    ),
    'Vendas Diretas'
  );

  // Martins e marketplaces padrão
  assert.equal(
    classifier.channel({ nome_vendedor: 'Martins', ecommerce: { nomeEcommerce: 'Shopee' } }, 'OficialColombo'),
    'Martins'
  );
  assert.equal(
    classifier.channel({ ecommerce: { nomeEcommerce: 'Shopee' } }, 'OficialColombo'),
    'Shopee'
  );
  assert.equal(
    classifier.channel({ ecommerce: { nomeEcommerce: 'Tray' } }, 'OficialColombo'),
    'Site'
  );

  // Amazon FBA Classic segue regra da Oficial (Fulfillment)
  const fbaRow = classifier.analyticRow(
    { id: '4', numero: '91004', situacao: 'Faturado', valor: '500.00', ecommerce: { nomeEcommerce: 'Amazon FBA Classic' } },
    'OficialColombo',
    true
  );
  assert.equal(fbaRow.canal, 'Amazon');
  assert.equal(fbaRow.fulfillment, true);
  assert.equal(fbaRow.fulfillmentOrigem, 'Amazon FBA Classic');
  assert.equal(fbaRow.modalidade, 'Fulfillment');

  // Pedido sem vendedor/marketplace conhecido cai em A identificar (sem descarte)
  const unknownOrder = { id: '5', numero: '91005', situacao: 'Em aberto', valor: '120.00' };
  assert.equal(classifier.shouldIncludeOrder(unknownOrder, 'OficialColombo'), true);
  assert.equal(classifier.channel(unknownOrder, 'OficialColombo'), 'A identificar');

  // Cancelado não contabiliza
  assert.equal(classifier.countableSale({ situacao: 'Cancelado' }), false);
});

test('TC-403: dashboard-data soma OficialColombo em Consolidado, Oficial Total e Principal (Oficial Core) sem contaminar Prioriza ou Full', () => {
  const payload = {
    dataDate: '2026-12-03',
    target: 1000,
    updatedAt: '2026-12-03T15:00:00Z',
    currentChannels: { Meli: 200, 'Vendas Diretas': 300, Amazon: 100, Shopee: 50 },
    previousChannels: { Meli: 200 },
    metrics: { totalGmv: 650, totalOrders: 4, ticket: 650 / 4 },
    series: [
      { channel: 'Meli', hours: [{ hour: '10:00', value: 200 }] },
      { channel: 'Vendas Diretas', hours: [{ hour: '12:00', value: 300 }] },
      { channel: 'Amazon', hours: [{ hour: '12:00', value: 100 }] },
      { channel: 'Shopee', hours: [{ hour: '12:00', value: 50 }] }
    ],
    snapshotHistory: [
      {
        slot: '10:00',
        at: '2026-12-03T13:00:00Z',
        business: [{ empresa: 'Oficial', canal: 'Meli', gmv: 200, fullGmv: 0, pedidos: 1 }]
      },
      {
        slot: '12:00',
        at: '2026-12-03T15:00:00Z',
        business: [
          { empresa: 'Oficial', canal: 'Meli', gmv: 200, fullGmv: 0, pedidos: 1 },
          { empresa: 'OficialColombo', canal: 'Vendas Diretas', gmv: 300, fullGmv: 0, pedidos: 1 },
          { empresa: 'Oficial', canal: 'Amazon', gmv: 100, fullGmv: 100, pedidos: 1 },
          { empresa: 'Prioriza', canal: 'Shopee', gmv: 50, fullGmv: 0, pedidos: 1 }
        ]
      }
    ],
    analytics: [
      { empresa: 'Oficial', canal: 'Meli', valor: 200, fulfillment: false, contabilizado: true },
      { empresa: 'OficialColombo', canal: 'Vendas Diretas', valor: 300, fulfillment: false, contabilizado: true },
      { empresa: 'Oficial', canal: 'Amazon', valor: 100, fulfillment: true, contabilizado: true },
      { empresa: 'Prioriza', canal: 'Shopee', valor: 50, fulfillment: false, contabilizado: true }
    ]
  };

  const normalized = dashboardData.normalize(payload);
  const byGroup = Object.fromEntries(normalized.management.map(row => [row.grupo, row]));

  assert.equal(byGroup.Consolidado.gmv, 650);
  assert.equal(byGroup.Oficial.gmv, 600);
  assert.equal(byGroup['Oficial Core'].gmv, 500, 'Oficial Core (Principal) soma Oficial + OficialColombo não-Full');
  assert.equal(byGroup['Full Oficial'].gmv, 100);
  assert.equal(byGroup.Prioriza.gmv, 50);
  assert.equal(
    byGroup['Oficial Core'].gmv + byGroup['Full Oficial'].gmv,
    byGroup.Oficial.gmv,
    'Invariante: Oficial Core + Full Oficial === Oficial'
  );

  const officialView = normalized.views.find(v => v.scope === 'Oficial');
  const fullView = normalized.views.find(v => v.scope === 'Full');
  const priorizaView = normalized.views.find(v => v.scope === 'Prioriza');
  assert.equal(officialView.currentChannels['Vendas Diretas'], 300);
  assert.equal(officialView.series.find(row => row.channel === 'Vendas Diretas').hours[12].value, 300);
  assert.equal(fullView.currentChannels['Vendas Diretas'], undefined);
  assert.equal(priorizaView.currentChannels['Vendas Diretas'], undefined);

  // Comparação D-1 e atingimento da meta incluem OficialColombo em Oficial e Consolidado
  const prevDay = {
    dataDate: '2026-12-02',
    at: '2026-12-02T23:59:00-03:00',
    channels: { 'Vendas Diretas': 400, Shopee: 100 },
    business: [
      { empresa: 'OficialColombo', canal: 'Vendas Diretas', gmv: 400, fullGmv: 0 },
      { empresa: 'Prioriza', canal: 'Shopee', gmv: 100, fullGmv: 0 }
    ]
  };
  const cmp = dashboardData.dayComparison([prevDay], '2026-12-03');
  assert.equal(cmp.byScope.Consolidado.previousDayGmv, 500);
  assert.equal(cmp.byScope.Oficial.previousDayGmv, 400);
  assert.equal(cmp.byScope.Prioriza.previousDayGmv, 100);
  assert.equal(cmp.byScope.Full.previousDayGmv, 0);
});

test('TC-404: frontend exibe OficialColombo no filtro da Tabela Analítica e reflete totais nos cards', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'site', 'dist', 'index.html'), 'utf8');
  const elements = new Map(
    [...html.matchAll(/id="([^"]+)"/g)].map(m => [
      '#' + m[1],
      {
        textContent: '',
        innerHTML: '',
        value: 'all',
        style: {},
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        open: false,
        showModal() { this.open = true; },
        close() { this.open = false; },
        addEventListener() {}
      }
    ])
  );
  elements.get('#analyticSearch').value = '';
  const health = { classList: { toggle() {} }, querySelector: () => ({ textContent: '' }) };
  const payload = {
    dataDate: '2026-12-03',
    today: '2026-12-03',
    target: null,
    updatedAt: '2026-12-03T15:00:00Z',
    currentChannels: { 'Vendas Diretas': 450, Meli: 150 },
    previousChannels: {},
    metrics: { totalGmv: 600, totalOrders: 2, ticket: 300 },
    series: [
      { channel: 'Vendas Diretas', hours: [{ hour: '12:00', value: 450 }] },
      { channel: 'Meli', hours: [{ hour: '12:00', value: 150 }] }
    ],
    snapshotHistory: [{ slot: '12:00', gmv: 600 }],
    analytics: [
      {
        empresa: 'OficialColombo',
        pedido: 'CB-101',
        canal: 'Vendas Diretas',
        modalidade: 'Padrão',
        ecommerce: 'Sem e-commerce',
        situacao: 'Faturado',
        detalhe: 'Completo',
        valor: 450,
        fulfillment: false,
        contabilizado: true
      },
      {
        empresa: 'Oficial',
        pedido: 'OF-102',
        canal: 'Meli',
        modalidade: 'Padrão',
        ecommerce: 'Mercado Livre',
        situacao: 'Aprovado',
        detalhe: 'Completo',
        valor: 150,
        fulfillment: false,
        contabilizado: true
      }
    ]
  };

  const context = vm.createContext({
    Intl,
    Date,
    console,
    document: {
      body: { classList: { toggle() {} } },
      querySelector: s => (s === '.stream-health' ? health : elements.get(s) || null),
      querySelectorAll: () => []
    },
    localStorage: { getItem: () => null, setItem() {} },
    setInterval() {},
    setTimeout() {},
    fetch: async () => ({ ok: true, json: async () => payload })
  });
  for (const file of ['financial-report.js', 'dashboard-data.js', 'goal-reveal.js', 'app.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'site', 'dist', file), 'utf8'), context);
  }

  assert.equal(await vm.runInContext('loadBigQuery(false)', context), true);
  assert.match(elements.get('#analyticCompany').innerHTML, /<option>OficialColombo<\/option>/);
  assert.equal(elements.get('#officialGmv').textContent, 'R$ 600');
  assert.equal(elements.get('#officialCoreGmv').textContent, 'R$ 600');
  assert.equal(elements.get('#fullOfficialGmv').textContent, 'R$ 0');

  elements.get('#analyticCompany').value = 'OficialColombo';
  vm.runInContext('renderAnalytics()', context);
  assert.match(elements.get('#analyticsRows').innerHTML, /CB-101/);
  assert.match(elements.get('#analyticsRows').innerHTML, /Vendas Diretas/);
  assert.doesNotMatch(elements.get('#analyticsRows').innerHTML, /OF-102/);
});

test('TC-405: integração HTTP de server.js coleta OficialColombo via TINY_CD_COLOMBO_TOKEN (bootstrap + incremental) e falha explicitamente se token ausente', async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-req004-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const todayBr = brTodayDdMmYyyy();
  const searchLog = [];
  let phase = 'bootstrap';

  const mockTiny = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += String(chunk); });
    req.on('end', () => {
      const params = new URLSearchParams(body);
      const token = params.get('token');
      const marcador = params.get('marcador') || '';
      const dataAtualizacao = params.get('dataAtualizacao') || '';

      if (req.url === '/pesquisa') {
        searchLog.push({ phase, token, marcador, dataAtualizacao });
        let pedidos = [];
        if (phase === 'bootstrap' && token === 'tok_colombo') {
          pedidos = [
            { pedido: { id: '901', numero: 'COL-901', data_pedido: todayBr, situacao: 'Faturado', valor: '800.00' } }
          ];
        } else if (phase === 'incremental' && token === 'tok_colombo') {
          pedidos = [
            { pedido: { id: '902', numero: 'COL-902', data_pedido: todayBr, situacao: 'Em aberto', valor: '250.00' } }
          ];
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          retorno: pedidos.length
            ? { status: 'OK', numero_paginas: 1, pedidos }
            : { status: 'Erro', codigo_erro: 20, erros: [{ erro: 'A consulta não retornou registros' }] }
        }));
        return;
      }

      if (req.url === '/obter') {
        const id = params.get('id');
        const details = {
          '901': {
            id: '901',
            numero: 'COL-901',
            data_pedido: todayBr,
            situacao: 'Faturado',
            total_pedido: '800.00',
            nome_vendedor: 'Gabriel Barbosa',
            marcadores: []
          },
          '902': {
            id: '902',
            numero: 'COL-902',
            data_pedido: todayBr,
            situacao: 'Em aberto',
            total_pedido: '250.00',
            obs: 'Pedido Venda Direta balcão',
            marcadores: []
          }
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ retorno: { status: 'OK', pedido: details[id] } }));
      }
    });
  });

  await new Promise(resolve => mockTiny.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => mockTiny.close(resolve)));
  const tinyEndpoint = `http://127.0.0.1:${mockTiny.address().port}`;

  async function spawnServer(extraEnv, dirSuffix) {
    const subDir = path.join(tmpDir, dirSuffix);
    fs.mkdirSync(subDir, { recursive: true });
    const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PORT: '0',
        DISABLE_AUTO_UPDATE: '1',
        READ_ONLY_PREVIEW: '0',
        SNAPSHOTS_FILE: path.join(subDir, 'snapshots.json'),
        SQLITE_FILE: path.join(subDir, 'dashboard.sqlite'),
        DETAIL_CACHE_FILE: path.join(subDir, 'cache.json'),
        DAILY_STATE_FILE: path.join(subDir, 'daily-state.json'),
        TINY_PESQUISA_ENDPOINT: `${tinyEndpoint}/pesquisa`,
        TINY_OBTER_ENDPOINT: `${tinyEndpoint}/obter`,
        TINY_OFICIAL_TOKEN: 'tok_of',
        TINY_PRIORIZA_TOKEN: 'tok_pr',
        TINY_OFICIALSP_TOKEN: 'tok_sp1',
        TINY_OFICIALSP2_TOKEN: 'tok_sp2',
        TINY_DETAIL_DELAY_MS: '0',
        TINY_RETRY_MAX_ATTEMPTS: '1',
        TINY_RETRY_BASE_MS: '5000',
        ...extraEnv
      }
    });
    let stderr = '';
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(stderr || 'Timeout iniciando server.js')), 15000);
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.stdout.on('data', chunk => {
        const match = String(chunk).match(/localhost:(\d+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`server.js saiu (${code}): ${stderr}`)); });
    });
    return {
      baseUrl: `http://127.0.0.1:${port}`,
      stop: async () => {
        if (child.exitCode === null) {
          child.kill();
          await once(child, 'exit');
        }
      }
    };
  }

  // 1. Cenário positivo: bootstrap + incremental com TINY_CD_COLOMBO_TOKEN configurado
  const okSrv = await spawnServer({ TINY_CD_COLOMBO_TOKEN: 'tok_colombo' }, 'ok');
  t.after(okSrv.stop);

  const bootRes = await fetch(`${okSrv.baseUrl}/api/update-data`);
  assert.equal(bootRes.status, 200);
  const bootBody = await bootRes.json();
  assert.match(bootBody.source, /OficialColombo/);
  assert.equal(bootBody.currentChannels['Vendas Diretas'], 800);
  assert.equal(bootBody.metrics.totalGmv, 800);
  assert.equal(bootBody.financial.metrics.totalGmv, 800);
  assert.ok(bootBody.accounts.some(acc => acc.empresa === 'OficialColombo' && acc.pedidos === 1));
  assert.equal(bootBody.analytics[0].empresa, 'OficialColombo');
  assert.equal(bootBody.analytics[0].canal, 'Vendas Diretas');

  // 2. Sync incremental via dataAtualizacao adiciona pedido Em aberto (entra no executivo, não no financeiro)
  phase = 'incremental';
  const incRes = await fetch(`${okSrv.baseUrl}/api/update-data`);
  assert.equal(incRes.status, 200);
  const incBody = await incRes.json();
  assert.equal(incBody.currentChannels['Vendas Diretas'], 1050);
  assert.equal(incBody.metrics.totalGmv, 1050);
  assert.equal(incBody.metrics.totalOrders, 2);
  assert.equal(incBody.financial.metrics.totalGmv, 800);
  assert.equal(incBody.financial.metrics.totalOrders, 1);
  assert.ok(
    searchLog.some(entry => entry.phase === 'incremental' && entry.token === 'tok_colombo' && Boolean(entry.dataAtualizacao)),
    'OficialColombo deve ser consultada via dataAtualizacao no modo incremental'
  );

  // 3. Cenário negativo: ausência de TINY_CD_COLOMBO_TOKEN gera erro explícito
  const missingSrv = await spawnServer({ TINY_CD_COLOMBO_TOKEN: '' }, 'missing');
  t.after(missingSrv.stop);
  const missingRes = await fetch(`${missingSrv.baseUrl}/api/update-data`);
  assert.equal(missingRes.status, 500);
  const missingBody = await missingRes.json();
  assert.match(missingBody.error, /Token Tiny não configurado para OficialColombo/);
});
