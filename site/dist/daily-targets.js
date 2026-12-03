(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DAILY_TARGETS = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const TZ = 'America/Sao_Paulo';

  /** Convert DD/MM/YYYY to YYYY-MM-DD, returning null when invalid. */
  function brDateToIso(brDate) {
    const match = String(brDate || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!match) return null;
    return `${match[3]}-${match[2]}-${match[1]}`;
  }

  /** Convert YYYY-MM-DD to DD/MM/YYYY, preserving non-ISO strings. */
  function isoToBrDate(isoDate) {
    const match = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return String(isoDate || '');
    return `${match[3]}/${match[2]}/${match[1]}`;
  }

  /** Format a Date or timestamp as YYYY-MM-DD in America/Sao_Paulo. */
  function brDateIso(value = new Date()) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(value));
    const map = {};
    for (const part of parts) map[part.type] = part.value;
    return `${map.year}-${map.month}-${map.day}`;
  }

  /** Normalize an ISO date, BR date, or Date instance to YYYY-MM-DD in America/Sao_Paulo. */
  function normalizeDateKey(dateInput) {
    if (dateInput === undefined || dateInput === null || dateInput === '') {
      return brDateIso();
    }
    if (dateInput instanceof Date) {
      return Number.isNaN(dateInput.getTime()) ? null : brDateIso(dateInput);
    }
    const text = String(dateInput).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    return brDateToIso(text);
  }

  /** Official daily GMV targets (BRL) for November and December 2026. */
  const DAILY_TARGETS_SCHEDULE = Object.freeze([
    { data: '01/11/2026', dia: 'Domingo', meta: 82613 },
    { data: '02/11/2026', dia: 'Segunda-feira', meta: 124624 },
    { data: '03/11/2026', dia: 'Terça-feira', meta: 218938 },
    { data: '04/11/2026', dia: 'Quarta-feira', meta: 211385 },
    { data: '05/11/2026', dia: 'Quinta-feira', meta: 209791 },
    { data: '06/11/2026', dia: 'Sexta-feira', meta: 174402 },
    { data: '07/11/2026', dia: 'Sábado', meta: 91374 },
    { data: '08/11/2026', dia: 'Domingo', meta: 94590 },
    { data: '09/11/2026', dia: 'Segunda-feira', meta: 194365 },
    { data: '10/11/2026', dia: 'Terça-feira', meta: 218938 },
    { data: '11/11/2026', dia: 'Quarta-feira', meta: 416437 },
    { data: '12/11/2026', dia: 'Quinta-feira', meta: 209791 },
    { data: '13/11/2026', dia: 'Sexta-feira', meta: 174402 },
    { data: '14/11/2026', dia: 'Sábado', meta: 91374 },
    { data: '15/11/2026', dia: 'Domingo', meta: 73570 },
    { data: '16/11/2026', dia: 'Segunda-feira', meta: 212168 },
    { data: '17/11/2026', dia: 'Terça-feira', meta: 238629 },
    { data: '18/11/2026', dia: 'Quarta-feira', meta: 230026 },
    { data: '19/11/2026', dia: 'Quinta-feira', meta: 228465 },
    { data: '20/11/2026', dia: 'Sexta-feira', meta: 133433 },
    { data: '21/11/2026', dia: 'Sábado', meta: 101526 },
    { data: '22/11/2026', dia: 'Domingo', meta: 105100 },
    { data: '23/11/2026', dia: 'Segunda-feira', meta: 247775 },
    { data: '24/11/2026', dia: 'Terça-feira', meta: 278011 },
    { data: '25/11/2026', dia: 'Quarta-feira', meta: 267309 },
    { data: '26/11/2026', dia: 'Quinta-feira', meta: 321838 },
    { data: '27/11/2026', dia: 'Sexta-feira', meta: 717684 },
    { data: '28/11/2026', dia: 'Sábado', meta: 329960 },
    { data: '29/11/2026', dia: 'Domingo', meta: 262751 },
    { data: '30/11/2026', dia: 'Segunda-feira', meta: 247775 },
    { data: '01/12/2026', dia: 'Terça-feira', meta: 246717 },
    { data: '02/12/2026', dia: 'Quarta-feira', meta: 236363 },
    { data: '03/12/2026', dia: 'Quinta-feira', meta: 235446 },
    { data: '04/12/2026', dia: 'Sexta-feira', meta: 199176 },
    { data: '05/12/2026', dia: 'Sábado', meta: 93824 },
    { data: '06/12/2026', dia: 'Domingo', meta: 97127 },
    { data: '07/12/2026', dia: 'Segunda-feira', meta: 220630 },
    { data: '08/12/2026', dia: 'Terça-feira', meta: 246717 },
    { data: '09/12/2026', dia: 'Quarta-feira', meta: 236363 },
    { data: '10/12/2026', dia: 'Quinta-feira', meta: 235446 },
    { data: '11/12/2026', dia: 'Sexta-feira', meta: 199176 },
    { data: '12/12/2026', dia: 'Sábado', meta: 281474 },
    { data: '13/12/2026', dia: 'Domingo', meta: 97127 },
    { data: '14/12/2026', dia: 'Segunda-feira', meta: 187724 },
    { data: '15/12/2026', dia: 'Terça-feira', meta: 210323 },
    { data: '16/12/2026', dia: 'Quarta-feira', meta: 201909 },
    { data: '17/12/2026', dia: 'Quinta-feira', meta: 172579 },
    { data: '18/12/2026', dia: 'Sexta-feira', meta: 169201 },
    { data: '19/12/2026', dia: 'Sábado', meta: 46912 },
    { data: '20/12/2026', dia: 'Domingo', meta: 48564 },
    { data: '21/12/2026', dia: 'Segunda-feira', meta: 93862 },
    { data: '22/12/2026', dia: 'Terça-feira', meta: 105161 },
    { data: '23/12/2026', dia: 'Quarta-feira', meta: 100954 },
    { data: '24/12/2026', dia: 'Quinta-feira', meta: 34516 },
    { data: '25/12/2026', dia: 'Sexta-feira', meta: 59949 },
    { data: '26/12/2026', dia: 'Sábado', meta: 37530 },
    { data: '27/12/2026', dia: 'Domingo', meta: 38851 },
    { data: '28/12/2026', dia: 'Segunda-feira', meta: 72770 },
    { data: '29/12/2026', dia: 'Terça-feira', meta: 81294 },
    { data: '30/12/2026', dia: 'Quarta-feira', meta: 77800 },
    { data: '31/12/2026', dia: 'Quinta-feira', meta: 34516 }
  ].map(entry => Object.freeze({ ...entry, isoDate: brDateToIso(entry.data) })));

  const TARGETS_BY_ISO = new Map(DAILY_TARGETS_SCHEDULE.map(entry => [entry.isoDate, entry]));

  /** Look up the target record for a given date (defaults to current BRT date). */
  function getDailyTargetEntry(dateInput) {
    const key = normalizeDateKey(dateInput);
    return key ? (TARGETS_BY_ISO.get(key) || null) : null;
  }

  /** Return the numeric daily GMV target for a date, or null when unconfigured. */
  function getDailyTargetValue(dateInput) {
    const entry = getDailyTargetEntry(dateInput);
    return entry ? entry.meta : null;
  }

  return {
    TZ,
    DAILY_TARGETS_SCHEDULE,
    brDateIso,
    brDateToIso,
    isoToBrDate,
    normalizeDateKey,
    getDailyTargetEntry,
    getDailyTargetValue
  };
});

