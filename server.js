const http = require('http');
const fs = require('fs');
const path = require('path');
const { openSnapshotStore, validDate } = require('./snapshot-store');
const { brDateIso, getDailyTargetValue } = require('./site/dist/daily-targets.js');
const { goalState, dayComparison, retainDayClosings } = require('./site/dist/dashboard-data.js');
const { financialSale, summarize: summarizeFinancial, projectSnapshot: financialSnapshot } = require('./site/dist/financial-report.js');
const {
  GOAL_LOCK_THRESHOLD,
  isGoalRevealActive,
  createEmptyGoalRevealState,
  recordPreGoalSnapshots,
  resolveGoalReveal,
  canTriggerGoalReveal
} = require('./site/dist/goal-reveal.js');
const {
  buildAccounts,
  num,
  cancelled,
  countableSale,
  sellerName,
  shouldIncludeOrder,
  channel,
  orderValue,
  analyticRow,
  formatTinyDateTimeBrt,
  computeIncrementalSinceDate,
  isOrderFromDate
} = require('./site/dist/order-classifier.js');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'site', 'dist');

function loadEnv(rootDir = ROOT, targetEnv = process.env) {
  for (const fileName of ['.env.local', '.env']) {
    const file = path.join(rootDir, fileName);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = trimmed.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && !targetEnv[match[1]]) {
        targetEnv[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, '');
      }
    }
  }
}
loadEnv();

const SNAPSHOTS = process.env.SNAPSHOTS_FILE || path.join(ROOT, 'data', 'hourly-snapshots.json');
const SQLITE_FILE = process.env.SQLITE_FILE || path.join(path.dirname(SNAPSHOTS), 'dashboard.sqlite');
let snapshotStore;
const snapshotStoreReady = openSnapshotStore(SQLITE_FILE, SNAPSHOTS).then(store => { snapshotStore = store; });
const DETAIL_CACHE = process.env.DETAIL_CACHE_FILE || path.join(ROOT, 'data', 'tiny-order-cache.json');
const DAILY_STATE_FILE = process.env.DAILY_STATE_FILE || path.join(path.dirname(SNAPSHOTS), 'daily-orders-state.json');
const GOAL_REVEAL_STATE_FILE = process.env.GOAL_REVEAL_STATE_FILE || path.join(path.dirname(SNAPSHOTS), 'goal-reveal-state.json');
let previewGoalRevealState = null;
const PORT = Number(process.env.PORT || 8787);
const TZ = 'America/Sao_Paulo';
const PESQUISA_ENDPOINT = process.env.TINY_PESQUISA_ENDPOINT || 'https://api.tiny.com.br/api2/pedidos.pesquisa.php';
const OBTER_ENDPOINT = process.env.TINY_OBTER_ENDPOINT || 'https://api.tiny.com.br/api2/pedido.obter.php';
const DETAIL_DELAY_MS = Number(process.env.TINY_DETAIL_DELAY_MS || 1200);
const RETRY_BASE_MS = Number(process.env.TINY_RETRY_BASE_MS || 5000);
const RETRY_MAX_MS = Number(process.env.TINY_RETRY_MAX_MS || 300000);
const RETRY_MAX_ATTEMPTS = Number(process.env.TINY_RETRY_MAX_ATTEMPTS || 6);
const INCREMENTAL_INTERVAL_MS = Number(process.env.TINY_INCREMENTAL_INTERVAL_MS || 180000);
const INCREMENTAL_WINDOW_SEC = Number(process.env.TINY_INCREMENTAL_WINDOW_SEC || 180);
const INCREMENTAL_OVERLAP_SEC = Number(process.env.TINY_INCREMENTAL_OVERLAP_SEC ?? 30);
const FULL_RECONCILE_INTERVAL_MS = Number(process.env.TINY_FULL_RECONCILE_INTERVAL_MS ?? 3600000);
const SOURCE_LABEL = 'Tiny API Oficial + Prioriza + OFICIALSP + OFICIALSP2 + OficialColombo';

const accounts = buildAccounts(process.env);

const brDate = brDateIso;
const brHour = iso => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
function apiDate(value = new Date()) { const [y, m, d] = brDate(value).split('-'); return `${d}/${m}/${y}`; }
function slotKey(iso) { const [h, m] = brHour(iso).split(':').map(Number); return `${String(h).padStart(2, '0')}:${m < 30 ? '00' : '30'}`; }
function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJson(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.tmp`; fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file); }
function readDetailCache() { const cache = readJson(DETAIL_CACHE, {}); for (const item of Object.values(cache)) item.valor = item.valor || item.total_pedido || item.totalVenda || 0; return cache; }

function createEmptyDailyState(dataDate = brDate()) {
  return {
    dataDate,
    bootstrapped: false,
    lastFullReconcileAt: null,
    lastIncrementalAt: null,
    watermarks: {},
    lastSinceByAccount: {},
    ordersByAccount: {}
  };
}

function readDailyState(today = brDate()) {
  const raw = readJson(DAILY_STATE_FILE, null);
  if (!raw || typeof raw !== 'object' || raw.dataDate !== today) {
    return createEmptyDailyState(today);
  }
  return {
    dataDate: today,
    bootstrapped: Boolean(raw.bootstrapped),
    lastFullReconcileAt: raw.lastFullReconcileAt || null,
    lastIncrementalAt: raw.lastIncrementalAt || null,
    watermarks: raw.watermarks && typeof raw.watermarks === 'object' ? { ...raw.watermarks } : {},
    lastSinceByAccount: raw.lastSinceByAccount && typeof raw.lastSinceByAccount === 'object' ? { ...raw.lastSinceByAccount } : {},
    ordersByAccount: raw.ordersByAccount && typeof raw.ordersByAccount === 'object' ? raw.ordersByAccount : {}
  };
}

function writeDailyState(state) {
  writeJson(DAILY_STATE_FILE, state);
}

function readGoalRevealState(dataDate = brDate()) {
  if (
    process.env.READ_ONLY_PREVIEW === '1' &&
    previewGoalRevealState?.dataDate === dataDate &&
    Number(previewGoalRevealState?.lockThreshold || 0) === GOAL_LOCK_THRESHOLD
  ) {
    return previewGoalRevealState;
  }
  const raw = readJson(GOAL_REVEAL_STATE_FILE, null);
  if (!raw || typeof raw !== 'object' || raw.dataDate !== dataDate || Number(raw.lockThreshold || 0) !== GOAL_LOCK_THRESHOLD) {
    return createEmptyGoalRevealState(dataDate, GOAL_LOCK_THRESHOLD);
  }
  return {
    dataDate,
    lockThreshold: GOAL_LOCK_THRESHOLD,
    revealed: Boolean(raw.revealed),
    revealedAt: raw.revealedAt || null,
    preGoalSnapshots: Array.isArray(raw.preGoalSnapshots) ? raw.preGoalSnapshots : []
  };
}

function writeGoalRevealState(state) {
  if (process.env.READ_ONLY_PREVIEW === '1') {
    previewGoalRevealState = state;
    return;
  }
  writeJson(GOAL_REVEAL_STATE_FILE, state);
}

function persistPreGoalSnapshotsIfNeeded(daySnapshots, dataDate = brDate()) {
  const today = brDate();
  const target = getDailyTargetValue(dataDate);
  if (!isGoalRevealActive(dataDate, today) || !(Number(target) > 0)) return;
  const recorded = recordPreGoalSnapshots(daySnapshots, {
    dataDate,
    todayDate: today,
    target,
    state: readGoalRevealState(dataDate)
  });
  if (recorded.stateChanged && recorded.nextState) {
    writeGoalRevealState(recorded.nextState);
  }
}

function resolveSyncMode(requestedMode, dailyState, nowMs = Date.now(), today = brDate()) {
  if (!dailyState?.bootstrapped || dailyState.dataDate !== today) {
    return 'bootstrap';
  }
  if (requestedMode === 'full') return 'full';
  if (requestedMode === 'incremental') return 'incremental';
  if (FULL_RECONCILE_INTERVAL_MS > 0) {
    const lastFullMs = dailyState.lastFullReconcileAt ? Date.parse(dailyState.lastFullReconcileAt) : NaN;
    if (!Number.isFinite(lastFullMs) || (nowMs - lastFullMs) >= FULL_RECONCILE_INTERVAL_MS) {
      return 'full';
    }
  }
  return 'incremental';
}

let updating = null;
let updatingDate = null;
let activeRun = null;
let cancelGeneration = 0;
const historicalRefreshes = new Map();
let recoveryTimer = null;
let scheduleTimer = null;
let cancelActiveDelay = null;
let reconciliationState = { status: 'ok', pending: 0, message: '' };
let cycleDate = null;
let activeCycleMode = null;
const cycleCompletedByEmpresa = new Map();

const initialDailyState = readDailyState();

const syncQueue = {
  status: 'idle',
  mode: initialDailyState.bootstrapped ? 'incremental' : 'bootstrap',
  paused: false,
  pausedAt: null,
  pausedReason: null,
  attempt: 0,
  maxAttempts: RETRY_MAX_ATTEMPTS,
  backoffMs: null,
  nextRetryAt: null,
  lastError: null,
  startedAt: null,
  updatedAt: null,
  lastIncrementalAt: initialDailyState.lastIncrementalAt,
  lastFullReconcileAt: initialDailyState.lastFullReconcileAt,
  incrementalIntervalMs: INCREMENTAL_INTERVAL_MS,
  fullReconcileIntervalMs: FULL_RECONCILE_INTERVAL_MS,
  currentTask: null,
  accounts: accounts.map(acc => ({
    empresa: acc.empresa,
    requiredMarkers: [...acc.requiredMarkers],
    status: 'idle',
    foundOrders: 0,
    changedOrders: 0,
    activeOrders: Object.keys(initialDailyState.ordersByAccount?.[acc.empresa] || {}).length,
    pendingOrders: 0,
    processedOrders: 0,
    pendingOrderIds: [],
    lastSyncAt: initialDailyState.watermarks?.[acc.empresa] || null,
    lastSince: initialDailyState.lastSinceByAccount?.[acc.empresa] || null,
    lastError: null
  }))
};

function getAccountQueueEntry(empresa) {
  return syncQueue.accounts.find(a => a.empresa === empresa);
}

function getTotalPending() {
  return syncQueue.accounts.reduce((sum, acc) => sum + Number(acc.pendingOrders || 0), 0);
}

function getQueueSnapshot() {
  return {
    status: syncQueue.status,
    mode: syncQueue.mode,
    paused: syncQueue.paused,
    pausedAt: syncQueue.pausedAt,
    pausedReason: syncQueue.pausedReason,
    attempt: syncQueue.attempt,
    maxAttempts: syncQueue.maxAttempts,
    backoffMs: syncQueue.backoffMs,
    nextRetryAt: syncQueue.nextRetryAt,
    lastError: syncQueue.lastError,
    startedAt: syncQueue.startedAt,
    updatedAt: syncQueue.updatedAt,
    lastIncrementalAt: syncQueue.lastIncrementalAt,
    lastFullReconcileAt: syncQueue.lastFullReconcileAt,
    incrementalIntervalMs: syncQueue.incrementalIntervalMs,
    fullReconcileIntervalMs: syncQueue.fullReconcileIntervalMs,
    currentTask: syncQueue.currentTask ? { ...syncQueue.currentTask } : null,
    pendingTotal: getTotalPending(),
    accounts: syncQueue.accounts.map(acc => ({
      empresa: acc.empresa,
      requiredMarkers: [...acc.requiredMarkers],
      status: acc.status,
      foundOrders: acc.foundOrders,
      changedOrders: acc.changedOrders,
      activeOrders: acc.activeOrders,
      pendingOrders: acc.pendingOrders,
      processedOrders: acc.processedOrders,
      pendingOrderIds: [...acc.pendingOrderIds],
      lastSyncAt: acc.lastSyncAt,
      lastSince: acc.lastSince,
      lastError: acc.lastError
    }))
  };
}

function computeBackoffMs(attempt) {
  const exp = Math.max(0, Number(attempt || 1) - 1);
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * (2 ** exp));
}

function createPausedError(reason = syncQueue.pausedReason || 'Fila de consultas pausada pelo usuário') {
  const error = new Error(reason);
  error.code = 'QUEUE_PAUSED';
  error.retryable = false;
  return error;
}

function createCancelledError(reason = 'Atualização cancelada pelo usuário') {
  const error = new Error(reason);
  error.code = 'UPDATE_CANCELLED';
  error.retryable = false;
  return error;
}

function createRunContext(date) {
  return {
    id: Symbol('sync-run'),
    date,
    cancelled: false,
    cancelReason: null,
    controller: new AbortController()
  };
}

function ensureRunActive(run = activeRun) {
  if (run?.cancelled) {
    throw createCancelledError(run.cancelReason || 'Atualização cancelada pelo usuário');
  }
  if (syncQueue.paused) {
    throw createPausedError();
  }
}

function ensureNotPaused() {
  ensureRunActive(activeRun);
}

function combineAbortSignals(timeoutMs, signal) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([timeoutSignal, signal]);
  }
  const controller = new AbortController();
  const forward = src => {
    if (!controller.signal.aborted) controller.abort(src.reason);
  };
  if (signal.aborted) {
    controller.abort(signal.reason);
    return controller.signal;
  }
  if (timeoutSignal.aborted) {
    controller.abort(timeoutSignal.reason);
    return controller.signal;
  }
  signal.addEventListener('abort', () => forward(signal), { once: true });
  timeoutSignal.addEventListener('abort', () => forward(timeoutSignal), { once: true });
  return controller.signal;
}

function interruptibleDelay(ms, run = activeRun) {
  ensureRunActive(run);
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const signal = run?.controller?.signal;
    const onAbort = () => {
      clearTimeout(timer);
      if (cancelActiveDelay === abortHandler) cancelActiveDelay = null;
      try { ensureRunActive(run); } catch (err) { reject(err); return; }
      reject(createCancelledError());
    };
    const abortHandler = () => {
      signal?.removeEventListener('abort', onAbort);
      onAbort();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      if (cancelActiveDelay === abortHandler) cancelActiveDelay = null;
      try { ensureRunActive(run); } catch (err) { reject(err); return; }
      resolve();
    }, ms);
    cancelActiveDelay = abortHandler;
    if (signal) {
      if (signal.aborted) {
        abortHandler();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function pauseQueue(reason = 'Fila pausada pelo usuário') {
  syncQueue.paused = true;
  syncQueue.pausedAt = new Date().toISOString();
  syncQueue.pausedReason = String(reason || 'Fila pausada pelo usuário').trim() || 'Fila pausada pelo usuário';
  syncQueue.status = 'paused';
  syncQueue.nextRetryAt = null;
  syncQueue.backoffMs = null;
  syncQueue.currentTask = null;
  syncQueue.updatedAt = syncQueue.pausedAt;
  if (recoveryTimer) {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }
  for (const acc of syncQueue.accounts) {
    if (['searching', 'enriching', 'retrying', 'pending'].includes(acc.status)) {
      acc.status = 'paused';
    }
  }
  reconciliationState = {
    status: 'paused',
    pending: getTotalPending(),
    message: syncQueue.pausedReason
  };
  if (activeRun && !activeRun.controller.signal.aborted) {
    activeRun.controller.abort(createPausedError(syncQueue.pausedReason));
  }
  if (cancelActiveDelay) cancelActiveDelay();
  return getQueueSnapshot();
}

async function cancelUpdateEvents({ reason = 'Eventos de atualização cancelados pelo usuário' } = {}) {
  const cleanReason = String(reason || 'Eventos de atualização cancelados pelo usuário').trim() || 'Eventos de atualização cancelados pelo usuário';
  cancelGeneration += 1;
  const myCancelGeneration = cancelGeneration;

  const hadActiveUpdate = Boolean(updating);
  const hadPendingRetry = Boolean(recoveryTimer);
  const wasPaused = Boolean(syncQueue.paused);

  if (recoveryTimer) {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }
  if (scheduleTimer) {
    clearTimeout(scheduleTimer);
    scheduleTimer = null;
  }

  let cancelledHistoricalJobs = 0;
  for (const job of historicalRefreshes.values()) {
    if (job?.status === 'pending') {
      job.status = 'failed';
      job.cancelled = true;
      job.error = cleanReason;
      cancelledHistoricalJobs += 1;
    }
  }

  const previousRun = activeRun;
  const previousUpdating = updating;
  if (previousRun) {
    previousRun.cancelled = true;
    previousRun.cancelReason = cleanReason;
    if (!previousRun.controller.signal.aborted) {
      previousRun.controller.abort(createCancelledError(cleanReason));
    }
  }
  if (cancelActiveDelay) cancelActiveDelay();

  if (previousUpdating) {
    try { await previousUpdating; } catch {}
  }

  cycleCompletedByEmpresa.clear();
  activeCycleMode = null;
  syncQueue.paused = false;
  syncQueue.pausedAt = null;
  syncQueue.pausedReason = null;
  syncQueue.status = 'idle';
  syncQueue.attempt = 0;
  syncQueue.lastError = null;
  syncQueue.backoffMs = null;
  syncQueue.nextRetryAt = null;
  syncQueue.currentTask = null;
  syncQueue.updatedAt = new Date().toISOString();
  for (const acc of syncQueue.accounts) {
    acc.status = 'idle';
    acc.foundOrders = 0;
    acc.changedOrders = 0;
    acc.pendingOrders = 0;
    acc.processedOrders = 0;
    acc.pendingOrderIds = [];
    acc.lastError = null;
  }
  reconciliationState = {
    status: 'ok',
    pending: 0,
    message: cleanReason
  };

  if (process.env.DISABLE_AUTO_UPDATE !== '1') {
    schedule();
  }

  return {
    cancelled: true,
    cancelGeneration: myCancelGeneration,
    hadActiveUpdate,
    hadPendingRetry,
    wasPaused,
    cancelledHistoricalJobs
  };
}

function resumeQueue({ triggerNow = true } = {}) {
  syncQueue.paused = false;
  syncQueue.pausedAt = null;
  syncQueue.pausedReason = null;
  syncQueue.attempt = 0;
  syncQueue.lastError = null;
  syncQueue.nextRetryAt = null;
  syncQueue.backoffMs = null;
  syncQueue.updatedAt = new Date().toISOString();
  for (const acc of syncQueue.accounts) {
    if (['paused', 'retrying', 'failed'].includes(acc.status)) {
      acc.status = 'pending';
      acc.lastError = null;
    }
  }
  syncQueue.status = updating ? 'running' : 'idle';
  reconciliationState = {
    status: updating ? 'updating' : 'ok',
    pending: getTotalPending(),
    message: 'Fila retomada'
  };
  if (triggerNow && !updating && process.env.READ_ONLY_PREVIEW !== '1') {
    updateData({ mode: 'auto' }).catch(error => console.error(`Retomada da fila: ${error.message}`));
  }
  return getQueueSnapshot();
}

function tinyError(root, context) {
  if (root?.status === 'OK') return null;
  const code = Number(root?.codigo_erro || 0);
  const message = (root?.erros || []).map(x => x.erro).filter(Boolean).join('; ') || `Falha na API Tiny (${context})`;
  if (code === 20 || /não retornou registros/i.test(message)) return 'EMPTY';
  return new Error(`${context}: ${message}`);
}

async function tinyPost(endpoint, token, params = {}, run = activeRun) {
  ensureRunActive(run);
  const signal = combineAbortSignals(30000, run?.controller?.signal);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, formato: 'JSON', ...params }),
      signal
    });
  } catch (error) {
    if (run?.cancelled) throw createCancelledError(run.cancelReason || 'Atualização cancelada pelo usuário');
    if (syncQueue.paused) throw createPausedError();
    throw error;
  }
  ensureRunActive(run);
  if (!response.ok) throw new Error(`Tiny HTTP ${response.status}`);
  const data = await response.json();
  ensureRunActive(run);
  return data;
}

async function searchOrdersByQuery(account, extraParams = {}, options = {}) {
  const run = options.run || activeRun;
  const isIncremental = options.mode === 'incremental' && Boolean(options.dataAtualizacao);
  const date = options.date || apiDate();
  const found = [];
  let page = 1, pages = 1;
  do {
    ensureRunActive(run);
    const queryParams = isIncremental
      ? { dataAtualizacao: String(options.dataAtualizacao), pagina: String(page), ...extraParams }
      : { dataInicial: date, dataFinal: date, pagina: String(page), ...extraParams };
    const json = await tinyPost(PESQUISA_ENDPOINT, account.token, queryParams, run);
    const root = json?.retorno || {}, error = tinyError(root, `${account.empresa} pesquisa`);
    if (error === 'EMPTY') return found;
    if (error) throw error;
    found.push(...(root.pedidos || []).map(x => x.pedido || x).filter(Boolean));
    pages = Number(root.numero_paginas || 1);
    page += 1;
  } while (page <= pages);
  return found;
}

async function searchOrders(account, options = {}) {
  const run = options.run || activeRun;
  ensureRunActive(run);
  if (!account.token) {
    const error = new Error(`Token Tiny não configurado para ${account.empresa}`);
    error.code = 'CONFIG_ERROR';
    throw error;
  }
  if (Array.isArray(account.requiredMarkers) && account.requiredMarkers.length > 0) {
    const byId = new Map();
    for (const marker of account.requiredMarkers) {
      const orders = await searchOrdersByQuery(account, { marcador: marker }, { ...options, run });
      for (const order of orders) {
        const key = String(order.id || order.numero || '');
        if (key && !byId.has(key)) byId.set(key, order);
      }
    }
    return [...byId.values()];
  }
  return searchOrdersByQuery(account, {}, { ...options, run });
}

async function getOrder(account, summary, run = activeRun) {
  ensureRunActive(run);
  const json = await tinyPost(OBTER_ENDPOINT, account.token, { id: String(summary.id) }, run);
  const root = json?.retorno || {}, error = tinyError(root, `${account.empresa} pedido ${summary.id}`);
  if (error === 'EMPTY') return { ...summary, _tinyDetail: false };
  if (error) throw error;
  const detail = root.pedido || summary;
  return { ...detail, valor: detail.valor || detail.total_pedido || detail.totalVenda || 0, _tinyDetail: true };
}

function buildPayload(all, includeFinancial = true, requestedDate = brDate()) {
  const today = brDate(), snapshots = all.filter(s => s.dataDate === requestedDate).sort((a, b) => new Date(a.at) - new Date(b.at));
  const names = [...new Set(snapshots.flatMap(s => Object.keys(s.channels || {})))];
  const series = names.map(canal => {
    let previous = 0;
    return {
      channel: canal,
      hours: snapshots.map(s => {
        const current = num(s.channels[canal]), value = Math.max(0, current - previous);
        previous = current;
        return { hour: s.slot || slotKey(s.at), value };
      })
    };
  });
  const latest = snapshots.at(-1) || {};
  const dataDate = latest.dataDate || requestedDate;
  const totalGmv = Object.values(latest.channels || {}).reduce((sum, value) => sum + num(value), 0);
  const totalOrders = Object.values(latest.orders || {}).reduce((sum, value) => sum + num(value), 0);
  let previousGmv = null, previousOrders = null;
  const snapshotHistory = snapshots.map((snapshot, index) => {
    const gmv = Object.values(snapshot.channels || {}).reduce((sum, value) => sum + num(value), 0);
    const orderCount = Object.values(snapshot.orders || {}).reduce((sum, value) => sum + num(value), 0);
    const item = {
      at: snapshot.at,
      slot: snapshot.slot || slotKey(snapshot.at),
      business: (snapshot.business || []).map(row => ({
        ...row,
        ...(Array.isArray(snapshot.analytics) ? {
          fullGmv: snapshot.analytics.filter(item => item.empresa === row.empresa && item.canal === row.canal && item.contabilizado && item.fulfillment).reduce((sum, item) => sum + num(item.valor), 0)
        } : {})
      })),
      gmv,
      orders: orderCount,
      isBaseline: index === 0,
      deltaGmv: index === 0 ? null : Math.max(0, gmv - previousGmv),
      deltaOrders: index === 0 ? null : Math.max(0, orderCount - previousOrders)
    };
    previousGmv = gmv;
    previousOrders = orderCount;
    return item;
  });
  const payload = {
    updatedAt: latest.reconciledAt || latest.at || null,
    dataDate,
    today,
    isHistorical: dataDate !== today,
    target: getDailyTargetValue(dataDate),
    goalReachedAt: goalState(snapshots, getDailyTargetValue(dataDate), dataDate).reachedAt,
    comparisons: dayComparison(all, dataDate),
    series,
    currentChannels: latest.channels || {},
    previousChannels: snapshots.at(-2)?.channels || {},
    snapshotHistory,
    snapshots: snapshots.length,
    source: SOURCE_LABEL,
    accounts: latest.accounts || [],
    business: latest.business || [],
    analytics: latest.analytics || [],
    metrics: { totalGmv, totalOrders, ticket: totalOrders ? totalGmv / totalOrders : 0 }
  };
  if (includeFinancial) payload.financial = buildPayload(all.map(financialSnapshot).filter(Boolean), false, requestedDate);
  return payload;
}

function hasFullDetail(order) {
  return order?._tinyDetail === true || Array.isArray(order?.itens) || Object.prototype.hasOwnProperty.call(order || {}, 'total_pedido');
}

function hasUsableCache(account, cachedOrder) {
  if (!hasFullDetail(cachedOrder)) return false;
  if (Array.isArray(account.requiredMarkers) && account.requiredMarkers.length > 0) {
    return shouldIncludeOrder(cachedOrder, account.empresa);
  }
  return true;
}

function mergeCurrentOrder(summary, detail) {
  const order = { ...summary, ...(detail || {}) };
  for (const field of ['id', 'numero', 'situacao', 'valor', 'total_pedido', 'data_pedido', 'data_prevista']) {
    if (summary?.[field] !== undefined && summary[field] !== null && summary[field] !== '') order[field] = summary[field];
  }
  if (!sellerName(order) && sellerName(summary)) order.nome_vendedor = sellerName(summary);
  return order;
}

function buildResponsePayload(all, requestedDate = brDate()) {
  const today = brDate();
  const target = getDailyTargetValue(requestedDate);
  const resolved = resolveGoalReveal(all, {
    requestedDate,
    todayDate: today,
    target,
    state: readGoalRevealState(requestedDate),
    summarizeFinancial
  });
  if (resolved.stateChanged && resolved.nextState) {
    writeGoalRevealState(resolved.nextState);
  }
  return {
    ...buildPayload(resolved.snapshotsForPayload, true, requestedDate),
    goalReveal: resolved.goalReveal
  };
}

async function enrichAccount(account, cache, summaries, { forceRefresh = false, requireFresh = false, run = activeRun } = {}) {
  const qAcc = getAccountQueueEntry(account.empresa);
  const pending = summaries.filter(summary => forceRefresh || !hasUsableCache(account, cache[`${account.empresa}:${summary.id}`]));
  if (qAcc) {
    qAcc.status = pending.length ? 'enriching' : 'completed';
    qAcc.foundOrders = summaries.length;
    qAcc.pendingOrders = pending.length;
    qAcc.processedOrders = summaries.length - pending.length;
    qAcc.pendingOrderIds = pending.slice(0, 50).map(s => String(s.numero || s.id));
  }
  reconciliationState = {
    status: 'updating',
    pending: getTotalPending(),
    message: pending.length
      ? `Conferindo pedidos de ${account.empresa} (${pending.length} pendente(s))`
      : `Conferindo pedidos de ${account.empresa}`
  };

  let cacheDirty = false;
  const refreshed = new Set();
  for (let i = 0; i < pending.length; i++) {
    ensureRunActive(run);
    const summary = pending[i];
    syncQueue.currentTask = {
      empresa: account.empresa,
      stage: 'detalhe',
      pedidoId: String(summary.numero || summary.id)
    };
    syncQueue.updatedAt = new Date().toISOString();
    try {
      const detail = await getOrder(account, summary, run);
      if (hasFullDetail(detail)) {
        cache[`${account.empresa}:${summary.id}`] = detail;
        refreshed.add(String(summary.id));
        cacheDirty = true;
        if (qAcc) {
          qAcc.processedOrders += 1;
          qAcc.pendingOrders = Math.max(0, qAcc.pendingOrders - 1);
          qAcc.pendingOrderIds = pending.slice(i + 1, i + 51).map(s => String(s.numero || s.id));
        }
        reconciliationState.pending = getTotalPending();
      }
      if (i < pending.length - 1) {
        await interruptibleDelay(DETAIL_DELAY_MS, run);
      }
    } catch (error) {
      if (cacheDirty) writeJson(DETAIL_CACHE, cache);
      if (error.code === 'QUEUE_PAUSED' || error.code === 'UPDATE_CANCELLED') throw error;
      if (!/Excedido o número de acessos/i.test(error.message)) throw error;
      break;
    }
  }
  if (cacheDirty) writeJson(DETAIL_CACHE, cache);

  ensureRunActive(run);
  const unresolved = summaries.filter(summary => requireFresh
    ? !refreshed.has(String(summary.id))
    : (countableSale(summary) || financialSale(summary)) && !hasFullDetail(cache[`${account.empresa}:${summary.id}`]));
  if (unresolved.length) {
    if (qAcc) {
      qAcc.pendingOrders = unresolved.length;
      qAcc.pendingOrderIds = unresolved.slice(0, 50).map(s => String(s.numero || s.id));
    }
    const error = new Error(`Reconciliação pendente em ${account.empresa}: ${unresolved.length} pedido(s) aguardando detalhe da API`);
    error.code = 'RECONCILIATION_PENDING';
    error.pending = unresolved.length;
    error.empresa = account.empresa;
    throw error;
  }

  if (qAcc) {
    qAcc.status = 'completed';
    qAcc.pendingOrders = 0;
    qAcc.pendingOrderIds = [];
    qAcc.lastError = null;
  }

  return summaries
    .map(summary => {
      const detail = cache[`${account.empresa}:${summary.id}`];
      return { order: mergeCurrentOrder(summary, detail), detailed: hasFullDetail(detail) };
    })
    .filter(item => !cancelled(item.order) && shouldIncludeOrder(item.order, account.empresa));
}

function aggregateDay(ordersByAccount, currentDay) {
  const channels = {}, orders = {}, business = [], analytics = [], accountStatus = [];
  for (const account of accounts) {
    const accountMap = ordersByAccount[account.empresa] || {};
    const items = Object.values(accountMap).filter(
      item => item?.order && isOrderFromDate(item.order, currentDay) && !cancelled(item.order) && shouldIncludeOrder(item.order, account.empresa)
    );
    accountStatus.push({ empresa: account.empresa, pedidos: items.length });
    const company = {};
    for (const item of items) {
      const canal = channel(item.order, account.empresa), gmv = orderValue(item.order);
      analytics.push(analyticRow(item.order, account.empresa, item.detailed));
      if (!countableSale(item.order)) continue;
      channels[canal] = (channels[canal] || 0) + gmv;
      orders[canal] = (orders[canal] || 0) + 1;
      company[canal] = (company[canal] || 0) + gmv;
    }
    for (const [canal, gmv] of Object.entries(company)) {
      business.push({
        empresa: account.empresa,
        canal,
        gmv,
        fullGmv: analytics.filter(row => row.empresa === account.empresa && row.canal === canal && row.contabilizado && row.fulfillment).reduce((sum, row) => sum + num(row.valor), 0),
        pedidos: items.filter(x => countableSale(x.order) && channel(x.order, account.empresa) === canal).length
      });
    }
  }
  analytics.sort((a, b) => b.valor - a.valor);

  return { channels, orders, business, analytics, accounts: accountStatus };
}

async function reconcileHistoricalDate(dataDate) {
  const myGeneration = cancelGeneration;
  if (syncQueue.paused) throw createPausedError();
  if (updating) {
    if (updatingDate === dataDate) return updating;
    const pendingPromise = updating;
    try { await pendingPromise; } catch {}
    if (cancelGeneration !== myGeneration) throw createCancelledError();
    return reconcileHistoricalDate(dataDate);
  }
  const run = createRunContext(dataDate);
  activeRun = run;
  updatingDate = dataDate;
  syncQueue.status = 'running';
  syncQueue.startedAt = new Date().toISOString();
  for (const account of syncQueue.accounts) {
    account.status = 'pending';
    account.foundOrders = 0;
    account.processedOrders = 0;
    account.pendingOrders = 0;
  }
  reconciliationState = { status: 'updating', pending: 0, message: `Reconciliando ${dataDate} com o Tiny` };
  updating = (async () => {
    const cache = readDetailCache();
    const ordersByAccount = {};
    const date = dataDate.split('-').reverse().join('/');
    for (const account of accounts) {
      ensureRunActive(run);
      const summaries = (await searchOrders(account, { mode: 'full', date, run }))
        .filter(order => isOrderFromDate(order, dataDate));
      // A historical reconciliation must refresh details even when a cached copy exists.
      const items = await enrichAccount(account, cache, summaries, { forceRefresh: true, requireFresh: true, run });
      ordersByAccount[account.empresa] = Object.fromEntries(items.map(item => [String(item.order.id || item.order.numero), item]));
    }
    ensureRunActive(run);
    const saved = snapshotStore.readForDate(dataDate);
    const previous = saved.filter(snapshot => snapshot.dataDate === dataDate).at(-1);
    // Correct the saved closing without adding a capture to another day or changing earlier captures.
    const snapshot = {
      ...previous,
      dataDate,
      at: previous?.at || `${dataDate}T23:59:59.000-03:00`,
      slot: previous?.slot || (previous ? slotKey(previous.at) : '23:30'),
      reconciledAt: new Date().toISOString(),
      ...aggregateDay(ordersByAccount, dataDate)
    };
    snapshot.financial = { ...summarizeFinancial(snapshot.analytics), goalReached: previous?.financial?.goalReached };
    snapshotStore.save([snapshot]);
    writeJson(SNAPSHOTS, retainDayClosings(readJson(SNAPSHOTS, []), dataDate,
      saved.filter(item => item.dataDate === dataDate && item.at !== previous?.at).concat(snapshot)));
    reconciliationState = { status: 'ok', pending: 0, message: `Data ${date} reconciliada com o Tiny` };
    syncQueue.status = 'idle';
    syncQueue.lastError = null;
    syncQueue.currentTask = null;
    syncQueue.updatedAt = snapshot.reconciledAt;
    return buildPayload(snapshotStore.readForDate(dataDate), true, dataDate);
  })();
  try {
    return await updating;
  } catch (error) {
    if (activeRun === run) {
      syncQueue.currentTask = null;
      syncQueue.updatedAt = new Date().toISOString();
      if (error.code !== 'UPDATE_CANCELLED' && !run.cancelled) {
        syncQueue.status = syncQueue.paused ? 'paused' : 'failed';
        syncQueue.lastError = error.message;
        reconciliationState = { status: syncQueue.status, pending: Number(error.pending || 0), message: error.message };
      }
    }
    throw error;
  } finally {
    if (activeRun === run) {
      updating = null;
      updatingDate = null;
      activeRun = null;
    }
  }
}

async function updateData({ mode: requestedMode = 'auto' } = {}) {
  const myGeneration = cancelGeneration;
  if (syncQueue.paused) throw createPausedError();
  if (updating) {
    if (updatingDate === brDate()) return updating;
    const pendingPromise = updating;
    try { await pendingPromise; } catch {}
    if (cancelGeneration !== myGeneration) throw createCancelledError();
    return updateData({ mode: requestedMode });
  }

  if (recoveryTimer) {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }

  const today = brDate();
  const dailyState = readDailyState(today);
  if (cycleDate !== today) {
    cycleDate = today;
    activeCycleMode = null;
    cycleCompletedByEmpresa.clear();
  }

  let effectiveMode;
  if (cycleCompletedByEmpresa.size > 0 && activeCycleMode && (requestedMode === 'auto' || requestedMode === activeCycleMode)) {
    effectiveMode = activeCycleMode;
  } else {
    effectiveMode = resolveSyncMode(requestedMode, dailyState, Date.now(), today);
    if (effectiveMode !== activeCycleMode) {
      cycleCompletedByEmpresa.clear();
      activeCycleMode = effectiveMode;
    }
  }

  syncQueue.status = 'running';
  syncQueue.mode = effectiveMode;
  syncQueue.startedAt = new Date().toISOString();
  syncQueue.updatedAt = syncQueue.startedAt;
  syncQueue.nextRetryAt = null;
  syncQueue.backoffMs = null;

  for (const acc of syncQueue.accounts) {
    if (!cycleCompletedByEmpresa.has(acc.empresa)) {
      acc.status = 'pending';
    }
  }

  reconciliationState = {
    status: 'updating',
    pending: getTotalPending(),
    message: effectiveMode === 'incremental'
      ? 'Sincronizando alterações recentes (janela 3 min)'
      : 'Conferindo todos os pedidos do dia'
  };

  const run = createRunContext(today);
  activeRun = run;
  updatingDate = today;
  updating = (async () => {
    const cache = readDetailCache();
    let activeAccount = null;

    try {
      for (const account of accounts) {
        ensureRunActive(run);
        activeAccount = account;
        const qAcc = getAccountQueueEntry(account.empresa);

        if (cycleCompletedByEmpresa.has(account.empresa)) {
          if (qAcc) qAcc.status = 'completed';
          continue;
        }

        const accountWatermark = dailyState.watermarks?.[account.empresa] || null;
        const accountMode = (effectiveMode === 'incremental' && accountWatermark) ? 'incremental' : (effectiveMode === 'bootstrap' ? 'bootstrap' : 'full');
        const queryStartedIso = new Date().toISOString();
        let dataAtualizacao = null;

        if (accountMode === 'incremental') {
          const sinceDate = computeIncrementalSinceDate({
            watermarkIso: accountWatermark,
            nowMs: Date.parse(queryStartedIso),
            windowSec: INCREMENTAL_WINDOW_SEC,
            overlapSec: INCREMENTAL_OVERLAP_SEC
          });
          dataAtualizacao = formatTinyDateTimeBrt(sinceDate);
        }

        if (qAcc) {
          qAcc.status = 'searching';
          qAcc.lastError = null;
          qAcc.lastSince = dataAtualizacao;
        }
        syncQueue.currentTask = {
          empresa: account.empresa,
          stage: 'pesquisa',
          mode: accountMode,
          dataAtualizacao,
          pedidoId: null
        };
        syncQueue.updatedAt = new Date().toISOString();

        const rawSummaries = await searchOrders(account, {
          mode: accountMode === 'incremental' ? 'incremental' : 'full',
          dataAtualizacao,
          run
        });

        const existingAccountOrders = (
          dailyState.ordersByAccount[account.empresa] &&
          typeof dailyState.ordersByAccount[account.empresa] === 'object'
        )
          ? { ...dailyState.ordersByAccount[account.empresa] }
          : {};

        if (accountMode === 'incremental') {
          // Descarta pedidos de dias anteriores antes mesmo de consultar pedido.obter.php
          for (const summary of rawSummaries) {
            const key = String(summary.id || summary.numero || '');
            if (key && !isOrderFromDate(summary, today)) {
              delete existingAccountOrders[key];
            }
          }
          const relevantSummaries = rawSummaries.filter(s => isOrderFromDate(s, today));
          if (qAcc) qAcc.changedOrders = relevantSummaries.length;

          await enrichAccount(account, cache, relevantSummaries, { forceRefresh: true, run });

          for (const summary of relevantSummaries) {
            const key = String(summary.id || summary.numero || '');
            if (!key) continue;
            const detail = cache[`${account.empresa}:${summary.id}`];
            const merged = mergeCurrentOrder(summary, detail);
            const detailed = hasFullDetail(detail);
            if (isOrderFromDate(merged, today) && !cancelled(merged) && shouldIncludeOrder(merged, account.empresa)) {
              existingAccountOrders[key] = { order: merged, detailed };
            } else {
              delete existingAccountOrders[key];
            }
          }

          dailyState.ordersByAccount[account.empresa] = existingAccountOrders;
        } else {
          const todaySummaries = rawSummaries.filter(s => isOrderFromDate(s, today));
          if (qAcc) qAcc.changedOrders = todaySummaries.length;

          await enrichAccount(account, cache, todaySummaries, { forceRefresh: false, run });

          const nextAccountOrders = {};
          for (const summary of todaySummaries) {
            const key = String(summary.id || summary.numero || '');
            if (!key) continue;
            const detail = cache[`${account.empresa}:${summary.id}`];
            const merged = mergeCurrentOrder(summary, detail);
            const detailed = hasFullDetail(detail);
            if (isOrderFromDate(merged, today) && !cancelled(merged) && shouldIncludeOrder(merged, account.empresa)) {
              nextAccountOrders[key] = { order: merged, detailed };
            }
          }
          dailyState.ordersByAccount[account.empresa] = nextAccountOrders;
        }

        ensureRunActive(run);
        dailyState.watermarks[account.empresa] = queryStartedIso;
        dailyState.lastSinceByAccount[account.empresa] = dataAtualizacao;
        writeDailyState(dailyState);

        if (qAcc) {
          qAcc.lastSyncAt = queryStartedIso;
          qAcc.lastSince = dataAtualizacao;
          qAcc.activeOrders = Object.keys(dailyState.ordersByAccount[account.empresa] || {}).length;
        }

        cycleCompletedByEmpresa.set(account.empresa, true);
      }
    } catch (error) {
      if (activeAccount && activeRun === run && error.code !== 'UPDATE_CANCELLED' && !run.cancelled) {
        const qAcc = getAccountQueueEntry(activeAccount.empresa);
        if (qAcc) {
          qAcc.lastError = error.message;
          qAcc.status = error.code === 'QUEUE_PAUSED' ? 'paused' : 'retrying';
        }
      }
      throw error;
    }

    ensureRunActive(run);
    const now = new Date().toISOString();
    const currentDay = brDate(now);
    const slot = slotKey(now);

    if (effectiveMode === 'bootstrap' || effectiveMode === 'full') {
      dailyState.bootstrapped = true;
      dailyState.lastFullReconcileAt = now;
      syncQueue.lastFullReconcileAt = now;
    }
    dailyState.lastIncrementalAt = now;
    syncQueue.lastIncrementalAt = now;
    writeDailyState(dailyState);

    const totals = aggregateDay(dailyState.ordersByAccount, currentDay);

    const savedSnapshots = snapshotStore.readForDate(currentDay);
    for (const saved of savedSnapshots) {
      if (!saved.financial && Array.isArray(saved.analytics)) saved.financial = summarizeFinancial(saved.analytics);
    }
    let snapshots = savedSnapshots.filter(s => s.dataDate === currentDay);
    persistPreGoalSnapshotsIfNeeded(snapshots, currentDay);
    const snapshot = { at: now, dataDate: currentDay, slot, ...totals };
    snapshot.goalReached = goalState([...snapshots, snapshot], getDailyTargetValue(currentDay), currentDay);
    snapshot.financial = summarizeFinancial(totals.analytics);
    const financialHistory = [...snapshots, snapshot].map(financialSnapshot).filter(Boolean);
    snapshot.financial.goalReached = goalState(financialHistory, getDailyTargetValue(currentDay), currentDay);
    const existing = snapshots.findIndex(s => (s.slot || slotKey(s.at)) === slot);
    if (existing >= 0) snapshots[existing] = snapshot; else snapshots.push(snapshot);
    snapshots = snapshots.sort((a, b) => new Date(a.at) - new Date(b.at)).slice(-48);
    for (let i = 0; i < snapshots.length - 1; i++) {
      if (snapshots[i].analytics) delete snapshots[i].analytics;
      if (snapshots[i].financial?.analytics) delete snapshots[i].financial.analytics;
    }
    const storedSnapshots = retainDayClosings(readJson(SNAPSHOTS, []), currentDay, snapshots);
    snapshotStore.save(snapshots);
    writeJson(SNAPSHOTS, storedSnapshots);
    persistPreGoalSnapshotsIfNeeded(snapshots, currentDay);

    cycleCompletedByEmpresa.clear();
    activeCycleMode = null;
    syncQueue.status = 'idle';
    syncQueue.mode = 'incremental';
    syncQueue.attempt = 0;
    syncQueue.lastError = null;
    syncQueue.backoffMs = null;
    syncQueue.nextRetryAt = null;
    syncQueue.currentTask = null;
    syncQueue.updatedAt = now;
    reconciliationState = { status: 'ok', pending: 0, message: 'Carga reconciliada sem pendências' };
    return buildResponsePayload(storedSnapshots, currentDay);
  })();

  try {
    return await updating;
  } catch (error) {
    if (error.code === 'UPDATE_CANCELLED' || run.cancelled) {
      if (activeRun === run) {
        syncQueue.currentTask = null;
        syncQueue.updatedAt = new Date().toISOString();
      }
      throw error;
    }

    if (activeRun !== run) throw error;

    syncQueue.currentTask = null;
    syncQueue.updatedAt = new Date().toISOString();

    if (error.code === 'QUEUE_PAUSED' || syncQueue.paused) {
      syncQueue.status = 'paused';
      syncQueue.backoffMs = null;
      syncQueue.nextRetryAt = null;
      reconciliationState = {
        status: 'paused',
        pending: getTotalPending(),
        message: syncQueue.pausedReason || error.message
      };
      throw error;
    }

    syncQueue.attempt += 1;
    syncQueue.lastError = error.message;

    if (syncQueue.attempt <= RETRY_MAX_ATTEMPTS) {
      const delayMs = computeBackoffMs(syncQueue.attempt);
      const nextRetryIso = new Date(Date.now() + delayMs).toISOString();
      syncQueue.status = 'waiting_retry';
      syncQueue.backoffMs = delayMs;
      syncQueue.nextRetryAt = nextRetryIso;
      reconciliationState = {
        status: 'retrying',
        pending: Number(error.pending || getTotalPending() || 0),
        attempt: syncQueue.attempt,
        maxAttempts: RETRY_MAX_ATTEMPTS,
        backoffMs: delayMs,
        nextRetryAt: nextRetryIso,
        message: `${error.message} (retry #${syncQueue.attempt} em ${Math.max(1, Math.round(delayMs / 1000))}s)`
      };
      queueRecovery(delayMs);
    } else {
      syncQueue.status = 'failed';
      syncQueue.backoffMs = null;
      syncQueue.nextRetryAt = null;
      for (const acc of syncQueue.accounts) {
        if (acc.status === 'retrying') acc.status = 'failed';
      }
      reconciliationState = {
        status: 'failed',
        pending: Number(error.pending || getTotalPending() || 0),
        attempt: syncQueue.attempt,
        maxAttempts: RETRY_MAX_ATTEMPTS,
        message: `Limite de tentativas atingido (${RETRY_MAX_ATTEMPTS}): ${error.message}`
      };
    }
    throw error;
  } finally {
    if (activeRun === run) {
      updating = null;
      updatingDate = null;
      activeRun = null;
    }
  }
}

function queueRecovery(delayMs = RETRY_BASE_MS) {
  if (recoveryTimer || syncQueue.paused) return;
  recoveryTimer = setTimeout(async () => {
    recoveryTimer = null;
    if (syncQueue.paused) return;
    try {
      await updateData({ mode: activeCycleMode || 'auto' });
      console.log('Reconciliação automática concluída');
    } catch (error) {
      if (error.code !== 'UPDATE_CANCELLED') {
        console.error(`Reconciliação automática: ${error.message}`);
      }
    }
  }, Math.max(10, Number(delayMs || RETRY_BASE_MS)));
  recoveryTimer.unref?.();
}

function schedule() {
  if (scheduleTimer) {
    clearTimeout(scheduleTimer);
    scheduleTimer = null;
  }
  const delay = Math.max(2000, INCREMENTAL_INTERVAL_MS);
  scheduleTimer = setTimeout(async () => {
    scheduleTimer = null;
    if (!syncQueue.paused && process.env.READ_ONLY_PREVIEW !== '1') {
      try {
        await updateData({ mode: 'auto' });
        console.log(`Snapshot Tiny atualizado (${syncQueue.mode}): ${brHour(new Date())}`);
      } catch (error) {
        if (error.code !== 'UPDATE_CANCELLED') {
          console.error(`Atualização Tiny: ${error.message}`);
        }
      }
    }
    if (process.env.DISABLE_AUTO_UPDATE !== '1') schedule();
  }, delay);
  scheduleTimer.unref?.();
}

function startBackgroundHistoricalReconciliation(targetDate) {
  let job = historicalRefreshes.get(targetDate);
  if (job?.status !== 'pending') {
    const nextJob = { status: 'pending' };
    historicalRefreshes.set(targetDate, nextJob);
    job = nextJob;
    reconcileHistoricalDate(targetDate).then(() => {
      if (historicalRefreshes.get(targetDate) === nextJob) {
        nextJob.status = 'completed';
      }
    }, error => {
      if (historicalRefreshes.get(targetDate) === nextJob) {
        nextJob.status = 'failed';
        if (error.code === 'UPDATE_CANCELLED') nextJob.cancelled = true;
        nextJob.error = error.message;
      }
    });
  }
  return job;
}

function readRequestBody(req) {
  return new Promise(resolve => {
    let raw = '';
    req.on('data', chunk => {
      if (raw.length < 16384) raw += String(chunk);
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

function checkQueueControlAuth(req) {
  const required = process.env.QUEUE_CONTROL_TOKEN;
  if (!required) return true;
  return req.headers['x-queue-token'] === required;
}

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function serve(req, res) {
  const url = new URL(req.url, 'http://localhost'),
    file = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1)),
    target = path.resolve(PUBLIC, file);
  if (!target.startsWith(path.resolve(PUBLIC))) return json(res, 403, { error: 'Acesso negado' });
  fs.readFile(target, (error, data) => {
    if (error) return json(res, 404, { error: 'Não encontrado' });
    const type = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.png': 'image/png'
    }[path.extname(target)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const requestedDate = url.searchParams.get('date') || brDate();
  if (['/api/data', '/api/update-data'].includes(url.pathname) && !validDate(requestedDate)) {
    return json(res, 400, { error: 'Data inválida. Use AAAA-MM-DD.' });
  }

  if (url.pathname === '/api/queue' && req.method === 'GET') {
    return json(res, 200, {
      ...getQueueSnapshot(),
      updating: Boolean(updating),
      reconciliation: reconciliationState
    });
  }

  if (url.pathname === '/api/queue/pause' && req.method === 'POST') {
    if (process.env.READ_ONLY_PREVIEW === '1') {
      return json(res, 409, { error: 'Prévia local protegida: controle de fila desativado' });
    }
    if (!checkQueueControlAuth(req)) {
      return json(res, 403, { error: 'Token de controle de fila inválido' });
    }
    const body = await readRequestBody(req);
    const queue = pauseQueue(body.reason);
    return json(res, 200, { ok: true, queue, reconciliation: reconciliationState });
  }

  if (url.pathname === '/api/queue/resume' && req.method === 'POST') {
    if (process.env.READ_ONLY_PREVIEW === '1') {
      return json(res, 409, { error: 'Prévia local protegida: controle de fila desativado' });
    }
    if (!checkQueueControlAuth(req)) {
      return json(res, 403, { error: 'Token de controle de fila inválido' });
    }
    const body = await readRequestBody(req);
    const triggerNow = body.triggerNow !== false;
    const queue = resumeQueue({ triggerNow });
    return json(res, 200, { ok: true, queue, reconciliation: reconciliationState });
  }

  if (url.pathname === '/api/queue/cancel' && req.method === 'POST') {
    if (process.env.READ_ONLY_PREVIEW === '1') {
      return json(res, 409, { error: 'Prévia local protegida: controle de fila desativado' });
    }
    if (!checkQueueControlAuth(req)) {
      return json(res, 403, { error: 'Token de controle de fila inválido' });
    }
    const body = await readRequestBody(req);
    const forceRefresh = body.forceRefresh === true || url.searchParams.get('forceRefresh') === '1';
    const targetDate = url.searchParams.get('date') || body.date || brDate();
    if (!validDate(targetDate)) {
      return json(res, 400, { error: 'Data inválida. Use AAAA-MM-DD.' });
    }
    if (forceRefresh && targetDate > brDate()) {
      return json(res, 400, { error: 'Não é possível reconciliar uma data futura.' });
    }
    const requestedMode = url.searchParams.get('mode') || body.mode || 'auto';
    const background = url.searchParams.get('background') === '1' || body.background === true;
    const cancelSummary = await cancelUpdateEvents({ reason: body.reason });
    const { cancelGeneration: myCancelGeneration, ...publicCancelSummary } = cancelSummary;
    if (!forceRefresh) {
      return json(res, 200, {
        ok: true,
        ...publicCancelSummary,
        queue: getQueueSnapshot(),
        reconciliation: reconciliationState
      });
    }
    if (cancelGeneration !== myCancelGeneration) {
      return json(res, 409, {
        error: 'Atualização cancelada por uma nova solicitação',
        ...publicCancelSummary,
        queue: getQueueSnapshot(),
        reconciliation: reconciliationState
      });
    }
    if (targetDate !== brDate() && background) {
      const job = startBackgroundHistoricalReconciliation(targetDate);
      return json(res, 202, {
        ok: true,
        ...publicCancelSummary,
        dataDate: targetDate,
        historicalReconciliation: job,
        queue: getQueueSnapshot(),
        reconciliation: reconciliationState
      });
    }
    try {
      return json(res, 200, {
        ...await (targetDate === brDate() ? updateData({ mode: requestedMode }) : reconcileHistoricalDate(targetDate)),
        ok: true,
        ...publicCancelSummary,
        reconciliation: reconciliationState,
        queue: getQueueSnapshot()
      });
    } catch (error) {
      console.error(error);
      const statusCode = (error.code === 'QUEUE_PAUSED' || error.code === 'UPDATE_CANCELLED') ? 409 : 500;
      return json(res, statusCode, {
        error: error.message,
        ...publicCancelSummary,
        reconciliation: reconciliationState,
        queue: getQueueSnapshot()
      });
    }
  }

  if (url.pathname === '/api/update-data') {
    if (requestedDate > brDate()) {
      return json(res, 400, { error: 'Não é possível reconciliar uma data futura.' });
    }
    if (process.env.READ_ONLY_PREVIEW === '1') {
      return json(res, 409, { error: 'Prévia local protegida: atualização da API desativada' });
    }
    if (syncQueue.paused) {
      return json(res, 409, {
        error: 'Fila pausada: retome a fila antes de atualizar os dados',
        reconciliation: reconciliationState,
        queue: getQueueSnapshot()
      });
    }
    const body = req.method === 'POST' ? await readRequestBody(req) : {};
    const requestedMode = url.searchParams.get('mode') || body.mode || 'auto';
    if (requestedDate !== brDate() && url.searchParams.get('background') === '1') {
      const job = startBackgroundHistoricalReconciliation(requestedDate);
      return json(res, 202, { dataDate: requestedDate, historicalReconciliation: job });
    }
    try {
      return json(res, 200, {
        ...await (requestedDate === brDate() ? updateData({ mode: requestedMode }) : reconcileHistoricalDate(requestedDate)),
        reconciliation: reconciliationState,
        queue: getQueueSnapshot()
      });
    } catch (error) {
      console.error(error);
      const statusCode = (error.code === 'QUEUE_PAUSED' || error.code === 'UPDATE_CANCELLED') ? 409 : 500;
      return json(res, statusCode, {
        error: error.message,
        reconciliation: reconciliationState,
        queue: getQueueSnapshot()
      });
    }
  }

  if (url.pathname === '/api/goal-reveal' && req.method === 'POST') {
    const body = await readRequestBody(req);
    const targetDate = url.searchParams.get('date') || body.date || brDate();
    if (!validDate(targetDate)) {
      return json(res, 400, { error: 'Data inválida. Use AAAA-MM-DD.' });
    }
    const today = brDate();
    if (!isGoalRevealActive(targetDate, today)) {
      return json(res, 409, { error: 'A liberação da meta batida está disponível somente hoje (27/11/2026).' });
    }
    const all = snapshotStore.readForDate(targetDate);
    const target = getDailyTargetValue(targetDate);
    const check = canTriggerGoalReveal(all, { requestedDate: targetDate, todayDate: today, target });
    const currentState = readGoalRevealState(targetDate);
    if (!currentState.revealed && !check.lockReached) {
      return json(res, 409, { error: 'O travamento ainda não foi acionado (faturamento abaixo de R$ 700.000).' });
    }
    if (!currentState.revealed) {
      writeGoalRevealState({
        ...currentState,
        dataDate: targetDate,
        lockThreshold: GOAL_LOCK_THRESHOLD,
        revealed: true,
        revealedAt: new Date().toISOString()
      });
    }
    return json(res, 200, {
      ok: true,
      ...buildResponsePayload(all, targetDate),
      historicalReconciliation: historicalRefreshes.get(targetDate) || null,
      updating: Boolean(updating),
      reconciliation: reconciliationState,
      queue: getQueueSnapshot()
    });
  }

  if (url.pathname === '/api/data') {
    return json(res, 200, {
      ...buildResponsePayload(snapshotStore.readForDate(requestedDate), requestedDate),
      historicalReconciliation: historicalRefreshes.get(requestedDate) || null,
      updating: Boolean(updating),
      reconciliation: reconciliationState,
      queue: getQueueSnapshot()
    });
  }

  serve(req, res);
});
snapshotStoreReady.then(() => server.listen(PORT, () => {
  console.log(`Black Friday BI Tiny: http://localhost:${server.address().port}`);
  if (process.env.DISABLE_AUTO_UPDATE !== '1') schedule();
})).catch(error => {
  console.error('Falha ao abrir o histórico SQLite:', error.message);
  process.exitCode = 1;
});
