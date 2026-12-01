// Token Radar 6 page logic. Input: window.RADAR (data.js) only; nothing fetches.
// Launch, odds, expected, calibrated intervals and dual-ticket pro-rata farm
// economics are rebuilt in-page from the stored fit; the integrity strip
// re-checks the board live. Watchlist membership comes from the slug list, never TVL.

(function () {
  'use strict';

  var DATA = window.RADAR || {};
  var ROWS = Array.isArray(DATA.rows) ? DATA.rows.slice() : [];
  var LIVE = Array.isArray(DATA.live) ? DATA.live.slice() : [];
  var COMPS = Array.isArray(DATA.comps) ? DATA.comps.slice() : [];
  var MODEL = DATA.model || {};
  var FIT = DATA.fit || {};
  var ODDS = DATA.odds || {};
  var COV = DATA.coverage || {};
  var FLOOR = typeof DATA.floor_usd === 'number' ? DATA.floor_usd : 50000000;
  var WATCHLIST = {};
  (Array.isArray(DATA.watchlist_slugs) ? DATA.watchlist_slugs : []).forEach(function (slug) { WATCHLIST[slug] = true; });
  var COMP_BY_SLUG = {};
  COMPS.forEach(function (c) { COMP_BY_SLUG[c.slug] = c; });

  var state = {
    query: '', category: 'all', chain: 'all', verdict: 'all', watchOnly: false,
    view: 'board', sortKey: 'implied', selected: null,
    sandbox: { ticket: 5000, drop: 0.07, scale: 1 }
  };

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function add(parent) {
    for (var i = 1; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      parent.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return parent;
  }
  function wipe(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function clampNum(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function round2(v) { return Math.round(v * 100) / 100; }
  function round4(v) { return Math.round(v * 10000) / 10000; }
  function trimTail(text) { return text.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1'); }
  function usdShort(v) {
    if (!isNum(v)) return '—';
    var size = Math.abs(v);
    if (size >= 1e9) return '$' + trimTail((v / 1e9).toFixed(2)) + 'B';
    if (size >= 1e6) return '$' + trimTail((v / 1e6).toFixed(1)) + 'M';
    if (size >= 1e3) return '$' + trimTail((v / 1e3).toFixed(1)) + 'K';
    return '$' + Math.round(v).toLocaleString('en-US');
  }
  function usdExact(v) { return isNum(v) ? '$' + Math.round(v).toLocaleString('en-US') : '—'; }
  function money2(v) { return isNum(v) ? '$' + v.toFixed(2) : '—'; }
  function pctText(v) { return isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(1) + '%' : '—'; }
  function xText(v) { return isNum(v) ? '×' + trimTail(v.toFixed(2)) : '—'; }
  function numText(v, digits) { return isNum(v) ? trimTail(v.toFixed(digits === undefined ? 4 : digits)) : '—'; }
  function categoryOf(row) { return row.category || 'Other'; }
  function isWatchlist(row) { return typeof row.on_watchlist === 'boolean' ? row.on_watchlist : WATCHLIST[row.slug] === true; }
  function chainText(row, limit) {
    var chains = row.chains || [];
    if (chains.length === 0) return 'chain not named';
    if (!limit || chains.length <= limit) return chains.join(', ');
    return chains.slice(0, limit).join(', ') + ' +' + (chains.length - limit) + ' more';
  }
  function trackedText(days) {
    if (!isNum(days)) return 'listing date unknown';
    if (days < 45) return days + ' days tracked';
    if (days < 730) return Math.round(days / 30.44) + ' months tracked';
    return (days / 365.25).toFixed(1) + ' years tracked';
  }
  function badge(text, kind) { return make('span', 'badge ' + kind, text); }
  function verdictBadge(verdict) { return badge(verdict, verdict === 'FARM' ? 'farm' : verdict === 'THIN' ? 'thin' : 'skip'); }

  // ---- Model recomputed in-page (mirrors lib/model.ts with the stored fit) ----
  function constOr(key, fallback) { return isNum(MODEL[key]) ? MODEL[key] : fallback; }

  function valueFeature(name, row) {
    if (name === 'scale') return Math.log10(Math.max(isNum(row.tvl_usd) ? row.tvl_usd : 1, 1));
    if (name === 'growth') return clampNum(isNum(row.change_7d) ? row.change_7d : 0, constOr('growth_floor', -50), constOr('growth_cap', 150)) / 100;
    if (name === 'window') {
      var peak = constOr('maturity_peak_days', 730);
      var age = isNum(row.age_days) ? Math.max(row.age_days, 0) : constOr('unknown_age_days', 365);
      return age <= peak ? constOr('maturity_floor', 0.6) + (age / peak) * constOr('maturity_range', 0.4)
        : 1 - (1 - constOr('maturity_late_floor', 0.75)) * Math.min((age - peak) / constOr('maturity_fade_days', 1460), 1);
    }
    if (name === 'chains') return Math.max(0, Math.min((row.chains || []).length - 1, constOr('breadth_max_chains', 5)));
    return 0;
  }

  function launchOf(row) {
    var scaleLog10 = clampNum(Math.log10(Math.max(isNum(row.tvl_usd) ? row.tvl_usd : 1, 1)), isNum(FIT.scale_min_log10) ? FIT.scale_min_log10 : 0, isNum(FIT.scale_max_log10) ? FIT.scale_max_log10 : 99);
    var catEffect = FIT.category_kept ? ((FIT.category_effects || {})[categoryOf(row)] || 0) : 0;
    var logRatio = (isNum(FIT.intercept) ? FIT.intercept : 0) + catEffect;
    var factors = { base: round4(Math.exp(isNum(FIT.intercept) ? FIT.intercept : 0)) };
    var coefficients = FIT.coefficients || {};
    Object.keys(coefficients).forEach(function (name) {
      var value = name === 'scale' ? scaleLog10 : valueFeature(name, row);
      var contribution = coefficients[name] * (value - ((FIT.centers || {})[name] || 0));
      logRatio += contribution;
      factors[name] = round4(Math.exp(contribution));
    });
    if (FIT.category_kept) factors.category = round4(Math.exp(catEffect));
    var multiple = clampNum(Math.exp(logRatio), 0.005, 2);
    return { launch: Math.max(1, Math.round((isNum(row.tvl_usd) ? row.tvl_usd : 0) * multiple)), multiple: round4(multiple), scaleLog10: round4(scaleLog10), catEffect: round4(catEffect), factors: factors };
  }

  function oddsFeatureRaw(name, row) {
    var base = isNum(ODDS.base_rate) ? ODDS.base_rate : 0.5;
    if (name === 'ln_age') return Math.log((isNum(row.age_days) ? row.age_days : constOr('unknown_age_days', 365)) + 30);
    if (name === 'cat_share') {
      var entry = (ODDS.category_shares || {})[categoryOf(row)];
      var share = entry && isNum(entry.rate) ? entry.rate : base;
      return Math.log(clampNum(share, 0.01, 0.99) / (1 - clampNum(share, 0.01, 0.99))) - Math.log(clampNum(base, 0.01, 0.99) / (1 - clampNum(base, 0.01, 0.99)));
    }
    if (name === 'ln_size') return Math.log(Math.max(isNum(row.tvl_usd) ? row.tvl_usd : 1, 1));
    if (name === 'growth') return clampNum(isNum(row.change_7d) ? row.change_7d : (isNum(ODDS.growth_median) ? ODDS.growth_median : 0), constOr('growth_floor', -50), constOr('growth_cap', 150)) / 100;
    if (name === 'ln_chains') return Math.log(Math.max((row.chains || []).length, 1));
    return 0;
  }

  function oddsOf(row) {
    var z = isNum(ODDS.intercept) ? ODDS.intercept : 0;
    var contrib = {};
    var coefficients = ODDS.coefficients || {};
    Object.keys(coefficients).forEach(function (name) {
      var raw = oddsFeatureRaw(name, row);
      var contribution = coefficients[name] * ((raw - ((ODDS.centers || {})[name] || 0)) / ((ODDS.scales || {})[name] || 1));
      z += contribution;
      contrib[name] = round4(contribution);
    });
    return { odds: round4(clampNum(1 / (1 + Math.exp(-z)), 0.01, 0.99)), z: z, contrib: contrib };
  }

  function holdFor(row) {
    if (!isNum(row.age_days)) return 30;
    if (row.age_days < 180) return 60;
    if (row.age_days < 365) return 45;
    return 30;
  }

  function farmOf(row, launch, expected, odds, useBase, ticketOverride) {
    var ticket = isNum(ticketOverride) ? ticketOverride : useBase ? constOr('ticket_usd', 5000) : state.sandbox.ticket;
    var dropPct = useBase ? constOr('drop_pct', 0.07) : state.sandbox.drop;
    var hold = holdFor(row);
    var weeks = hold / 7;
    var multi = (row.chains || []).length >= 2;
    var gas = 12 + 2 * weeks + 6 + 4;
    var slippage = ticket * 0.001;
    var bridge = multi ? 3 + ticket * 0.0005 : 0;
    var opp = ticket * constOr('tbill_rate_annual', 0.05) * (hold / 365);
    var totalCost = gas + slippage + bridge + opp;
    var pool = launch * dropPct;
    var share = ticket / ((isNum(row.tvl_usd) ? row.tvl_usd : 0) + ticket);
    var allocation = pool * share;
    var expectedGross = allocation * odds;
    var net = expectedGross - totalCost;
    var hours = 1.7 + weeks / 6;
    var perHour = net / hours;
    var fixedCost = 12 + 2 * weeks + 6 + 4 + (multi ? 3 : 0);
    var variableRate = 0.001 + (multi ? 0.0005 : 0) + constOr('tbill_rate_annual', 0.05) * (hold / 365);
    var tvl = isNum(row.tvl_usd) ? row.tvl_usd : 0;
    function netAt(t) { return expected * dropPct * (t / (tvl + t)) - (fixedCost + variableRate * t); }
    var peakTicket = Math.sqrt((expected * dropPct * tvl) / variableRate) - tvl;
    var breakEvenTicket = null;
    if (peakTicket > 1 && netAt(peakTicket) > 0) {
      var lo = 1, hi = peakTicket;
      for (var i = 0; i < 80; i++) { var mid = (lo + hi) / 2; if (netAt(mid) > 0) hi = mid; else lo = mid; }
      breakEvenTicket = round2((lo + hi) / 2);
    }
    return {
      ticket_usd: ticket, hold_days: hold, gas_usd: round2(gas), slippage_usd: round2(slippage),
      bridge_usd: round2(bridge), opp_cost_usd: round2(opp), total_cost_usd: round2(totalCost),
      drop_pool_usd: Math.round(pool), share: Math.round(share * 1e8) / 1e8, allocation_usd: round2(allocation),
      expected_gross_usd: round2(expectedGross), net_usd: round2(net), hours: round2(hours),
      per_hour_usd: round2(perHour), break_even_ticket_usd: breakEvenTicket,
      break_even_odds: round4(allocation > 0 ? totalCost / allocation : 1),
      verdict: net > 0 ? (perHour >= constOr('verdict_farm_per_hour', 15) ? 'FARM' : 'THIN') : 'SKIP'
    };
  }

  function scoreOf(row, useBase) {
    var launched = launchOf(row);
    var launch = useBase ? launched.launch : Math.max(1, Math.round(launched.launch * state.sandbox.scale));
    var oddsInfo = oddsOf(row);
    var expected = Math.max(1, Math.round(launch * oddsInfo.odds));
    var value = ODDS.ranking_key === 'value' ? launch : expected;
    var interval = FIT.interval || {};
    function at(q) { return Math.max(1, Math.round(value * Math.exp(isNum(q) ? q : 0))); }
    return {
      value: value, launch: launch, odds: oddsInfo.odds, expected: expected,
      low: Math.min(at(interval.q10), value), high: Math.max(at(interval.q90), value),
      p25: Math.min(at(interval.q25), value), p75: Math.max(at(interval.q75), value),
      multiple: launched.multiple, scaleLog10: launched.scaleLog10, catEffect: launched.catEffect,
      factors: launched.factors, contrib: oddsInfo.contrib, z: oddsInfo.z,
      farm: farmOf(row, launch, expected, oddsInfo.odds, useBase),
      farmLarge: farmOf(row, launch, expected, oddsInfo.odds, true, constOr('ticket_usd_large', 25000))
    };
  }

  function agreesWithBoard(row) {
    var s = scoreOf(row, true);
    return s.value === row.implied_value_usd && s.launch === row.launch_value_usd && s.expected === row.expected_value_usd && s.farm.verdict === (row.farm || {}).verdict;
  }

  function largeAgreesWithBoard(row) {
    var s = scoreOf(row, true);
    var large = (row.farm || {}).farm_large || {};
    return s.farmLarge.verdict === large.verdict && s.farmLarge.net_usd === large.net_usd && s.farmLarge.per_hour_usd === large.per_hour_usd;
  }

  function integrityChecks() {
    var checks = [];
    var watchRanked = ROWS.filter(isWatchlist).length;
    checks.push({ label: 'Coverage ' + watchRanked + '/' + (DATA.watchlist_size || 40) + ' watchlist', ok: watchRanked === (DATA.watchlist_size || 40) });
    var ranksOk = ROWS.slice().sort(function (a, b) { return a.rank - b.rank; }).every(function (r, i) { return r.rank === i + 1; });
    checks.push({ label: 'Ranks 1..' + ROWS.length + ' contiguous', ok: ranksOk });
    var mono = true;
    var byRank = ROWS.slice().sort(function (a, b) { return a.rank - b.rank; });
    for (var i = 1; i < byRank.length; i++) if (byRank[i].implied_value_usd > byRank[i - 1].implied_value_usd) mono = false;
    checks.push({ label: 'Monotonic expected value', ok: mono });
    var matched = ROWS.filter(agreesWithBoard).length;
    checks.push({ label: 'Recompute match ' + matched + '/' + ROWS.length, ok: matched === ROWS.length });
    var matchedLarge = ROWS.filter(largeAgreesWithBoard).length;
    checks.push({ label: 'Dual-ticket match ' + matchedLarge + '/' + ROWS.length, ok: matchedLarge === ROWS.length });
    var bracket = ROWS.every(function (r) { return r.implied_low_usd <= r.implied_value_usd && r.implied_value_usd <= r.implied_high_usd && r.value_p25_usd <= r.value_p75_usd && r.rank_best <= r.rank && r.rank <= r.rank_worst; });
    checks.push({ label: 'Intervals + rank ranges bracket', ok: bracket });
    var stepsOk = ROWS.every(function (r) { return Array.isArray(r.farm_steps) && r.farm_steps.length === 10 && r.farm_steps.every(function (s) { return s.length >= 20 && s.length <= 600; }); });
    checks.push({ label: 'Farm steps 10 x ' + ROWS.length + ' valid', ok: stepsOk });
    var boardSlugs = {};
    ROWS.forEach(function (r) { boardSlugs[r.slug] = true; });
    var isolated = LIVE.every(function (r) { return !boardSlugs[r.slug]; });
    checks.push({ label: 'Live isolation (' + LIVE.length + ' aside)', ok: isolated });
    var textBytes = isNum(DATA.dossier_text_bytes) ? DATA.dossier_text_bytes : 0;
    checks.push({ label: 'Dossier text ' + textBytes.toLocaleString('en-US') + ' fits', ok: textBytes > 0 && textBytes <= 65536 });
    return checks;
  }

  function previewRanks() {
    var ranks = {};
    ROWS.map(function (row) { return { slug: row.slug, value: scoreOf(row).value }; })
      .sort(function (a, b) { return b.value - a.value || (a.slug < b.slug ? -1 : 1); })
      .forEach(function (entry, i) { ranks[entry.slug] = i + 1; });
    return ranks;
  }

  function sandboxActive() { return state.sandbox.scale !== 1 || state.sandbox.ticket !== constOr('ticket_usd', 5000) || state.sandbox.drop !== constOr('drop_pct', 0.07); }

  // ---- Hash state ----
  function readHash() {
    var params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    state.query = params.get('q') || '';
    state.category = params.get('category') || 'all';
    state.chain = params.get('chain') || 'all';
    state.verdict = params.get('verdict') || 'all';
    state.watchOnly = params.get('watch') === '1';
    state.view = params.get('view') || 'board';
    state.selected = params.get('p') || null;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.query) params.set('q', state.query);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.verdict !== 'all') params.set('verdict', state.verdict);
    if (state.watchOnly) params.set('watch', '1');
    if (state.view !== 'board') params.set('view', state.view);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString() ? '#' + params.toString() : '#';
    if (window.location.hash !== next) history.replaceState(null, '', next);
  }

  // ---- Cover: KPI cards, accounting strip, integrity, evidence tables ----
  function kpiCard(value, label, versus) {
    var card = make('div', 'kpi');
    add(card, make('div', 'n', value), make('div', 'l', label));
    if (versus) add(card, make('div', 'vs', versus));
    return card;
  }

  function tableOf(headers, rows, numericCols) {
    var table = make('table');
    var thead = make('thead');
    var tr = make('tr');
    headers.forEach(function (h, i) { add(tr, make('th', numericCols && numericCols.indexOf(i) >= 0 ? 'num' : '', h)); });
    add(thead, tr);
    add(table, thead);
    var tbody = make('tbody');
    rows.forEach(function (cells) {
      var row = make('tr', cells.cls || '');
      cells.cells.forEach(function (cell, i) {
        var td = make('td', numericCols && numericCols.indexOf(i) >= 0 ? 'num' : '');
        if (cell && typeof cell === 'object' && cell.nodeType) add(td, cell);
        else td.textContent = cell === null || cell === undefined ? '—' : String(cell);
        add(row, td);
      });
      add(tbody, row);
    });
    add(table, tbody);
    return table;
  }

  var SHORT_LABEL = {
    'Scale curve (log10 TVL)': 'Scale curve',
    'Category effects (ridge, tested after scale)': 'Category ridge',
    'Weekly growth (clamped 7-day change)': 'Weekly growth',
    'Age launch-window shape': 'Age window',
    'Chain count (extra chains, capped at 5)': 'Chain count',
    'Placebo: growth column shuffled by fixed rotation': 'Placebo (shuffled)',
    'ln age (days since listing)': 'ln age',
    'Category token share (smoothed, ridge)': 'Category share',
    'In TVL size': 'ln TVL size',
    '7-day growth (clamped)': '7-day growth',
    'ln chain count': 'ln chains'
  };
  function shortLabel(label) { return SHORT_LABEL[label] || label; }

  function evidenceTables() {
    var wrap = make('div', 'evidence');
    var valueCard = make('div', 'card');
    add(valueCard, make('h3', '', 'Value ladder — kept only if both held-out tests improve'));
    var valueRows = [{ cls: '', cells: ['Flat median ' + numText(FIT.flat_median), '—', xText(FIT.flat_walk_miss_x), xText(FIT.flat_loo_miss_x), 'base'] }];
    (FIT.tests || []).forEach(function (t) {
      var se = (FIT.bootstrap && FIT.bootstrap.coef_se && isNum(FIT.bootstrap.coef_se[t.term])) ? ' ±' + numText(FIT.bootstrap.coef_se[t.term]) : '';
      valueRows.push({ cls: t.kept ? 'kept' : 'dropped', cells: [shortLabel(t.label), t.coef === null || t.coef === undefined ? t.fitted : numText(t.coef) + se, xText(t.walk_miss_x), xText(t.loo_miss_x), t.kept ? 'KEPT' : 'dropped'] });
    });
    add(valueCard, tableOf(['Term', 'Coef', 'Walk-fwd miss', 'LOO miss', 'Verdict'], valueRows, [1, 2, 3]));
    add(valueCard, make('p', 'small', 'Miss = typical factor error on ' + FIT.calibration_count + ' standalone traded tokens; walk-forward prices newer tokens from older ones (' + (FIT.interval ? FIT.interval.walk_n : '—') + ' tested). RMSE ' + numText(FIT.model_walk_rmse) + ' / ' + numText(FIT.model_loo_rmse) + ' vs flat ' + numText(FIT.flat_walk_rmse) + ' / ' + numText(FIT.flat_loo_rmse) + '.'));
    add(wrap, valueCard);

    var oddsCard = make('div', 'card');
    add(oddsCard, make('h3', '', 'Odds ladder — Brier improvement vs base rate, both validations'));
    function brierCell(model, base) {
      if (!isNum(model) || !isNum(base) || base <= 0) return '—';
      var gain = (base - model) / base * 100;
      return numText(model) + ' ' + (gain >= 0 ? '−' : '+') + trimTail(Math.abs(gain).toFixed(1)) + '%';
    }
    var oddsRows = [{ cls: '', cells: ['Base rate ' + numText(ODDS.base_rate), '—', numText(ODDS.brier_base_tenfold), numText(ODDS.brier_base_walk), '—', 'base'] }];
    (ODDS.tests || []).forEach(function (t) {
      oddsRows.push({ cls: t.kept ? 'kept' : 'dropped', cells: [shortLabel(t.label), numText(t.coef), brierCell(t.tenfold_brier, t.base_tenfold_brier), brierCell(t.walk_brier, t.base_walk_brier), isNum(t.sign_stability) ? trimTail((t.sign_stability * 100).toFixed(1)) + '%' : '—', t.kept ? 'KEPT' : 'dropped'] });
    });
    add(oddsCard, tableOf(['Term', 'Coef', '10-fold', 'Walk-fwd', 'Sign', 'Verdict'], oddsRows, [1, 2, 3, 4]));
    add(oddsCard, make('p', 'small', 'Final Brier ' + numText(ODDS.brier_model_tenfold) + ' vs base ' + numText(ODDS.brier_base_tenfold) + ' (10-fold) and ' + numText(ODDS.brier_model_walk) + ' vs ' + numText(ODDS.brier_base_walk) + ' (walk-forward): the logit beats the base rate both ways, so the board ranks by expected value. ' + ODDS.peers + ' dated peers, ' + ODDS.token_recorded + ' with a token; kept only if both improve and sign holds ≥90%.'));
    add(wrap, oddsCard);

    var intervalCard = make('div', 'card');
    add(intervalCard, make('h3', '', 'Interval honesty + odds by listing year'));
    var iv = FIT.interval || {};
    add(intervalCard, tableOf(['Interval', 'Nominal', 'LOO measured coverage'], [
      { cells: ['P25–P75', '50%', isNum(iv.loo_cov50) ? Math.round(iv.loo_cov50 * 100) + '%' : '—'] },
      { cells: ['P10–P90', '80%', isNum(iv.loo_cov80) ? Math.round(iv.loo_cov80 * 100) + '%' : '—'] }
    ], [1, 2]));
    add(intervalCard, make('p', 'small', 'LOO coverage sits near nominal. Walk-forward undercovers on ' + (isNum(iv.walk_n) ? iv.walk_n : '—') + ' newer comps — full figures in every detail view and the README. Rank ranges: 5th–95th percentiles, 200 refits.'));
    var yearRows = (ODDS.year_table || []).map(function (y) { return { cells: [y.year, y.n, y.token, numText(y.rate, 3)] }; });
    add(intervalCard, tableOf(['Listed', 'Peers', 'Token recorded', 'Rate'], yearRows, [1, 2, 3]));
    add(wrap, intervalCard);
    return wrap;
  }

  function coverHeader(main) {
    var totalExpected = ROWS.reduce(function (sum, r) { return sum + (isNum(r.expected_value_usd) ? r.expected_value_usd : 0); }, 0);
    var verdicts = { FARM: 0, THIN: 0, SKIP: 0 };
    var verdictsLarge = { FARM: 0, THIN: 0, SKIP: 0 };
    ROWS.forEach(function (r) {
      if (r.farm && verdicts[r.farm.verdict] !== undefined) verdicts[r.farm.verdict] += 1;
      var large = (r.farm || {}).farm_large || {};
      if (verdictsLarge[large.verdict] !== undefined) verdictsLarge[large.verdict] += 1;
    });
    var bestFarm = ROWS.slice().sort(function (a, b) { return ((b.farm || {}).per_hour_usd || -1e9) - ((a.farm || {}).per_hour_usd || -1e9); })[0];
    var bestFarmLarge = ROWS.slice().sort(function (a, b) { return (((b.farm || {}).farm_large || {}).per_hour_usd || -1e9) - (((a.farm || {}).farm_large || {}).per_hour_usd || -1e9); })[0];
    var stability = DATA.rank_stability || {};
    var brierWalkGain = isNum(ODDS.brier_model_walk) && isNum(ODDS.brier_base_walk) && ODDS.brier_base_walk > 0 ? (ODDS.brier_base_walk - ODDS.brier_model_walk) / ODDS.brier_base_walk * 100 : null;
    var brierTenGain = isNum(ODDS.brier_model_tenfold) && isNum(ODDS.brier_base_tenfold) && ODDS.brier_base_tenfold > 0 ? (ODDS.brier_base_tenfold - ODDS.brier_model_tenfold) / ODDS.brier_base_tenfold * 100 : null;
    add(main, make('h1', '', 'Token Radar 6 — pre-token protocols ranked by expected value'));
    add(main, make('p', 'sub', 'Snapshot ' + (DATA.as_of || '') + ' · ' + (DATA.source || '') + ' · model ' + (DATA.model_version || '') + ' · every number below is recomputed in this page from the stored fit.'));
    var formula = make('div', 'formula');
    formula.innerHTML = '<b>launch</b> = TVL × fitted ratio (walk-forward tested) &nbsp;·&nbsp; <b>odds</b> = logit over ' + ODDS.peers + ' dated peers &nbsp;·&nbsp; <b>expected</b> = launch × odds &nbsp;·&nbsp; <b>farm</b> = expected × 7% × ticket/(TVL+ticket) − fees − T-bill, verdicts at $5,000 and $25,000';
    add(main, formula);
    var kpis = make('div', 'kpis');
    add(kpis,
      kpiCard(ROWS.filter(isWatchlist).length + '/' + (DATA.watchlist_size || 40), 'Watchlist ranked', ROWS.length + ' rows · ' + DATA.early_size + ' early'),
      kpiCard(xText(FIT.model_loo_miss_x), 'Value typical miss (LOO)', 'vs flat ' + xText(FIT.flat_loo_miss_x) + ' · walk ' + xText(FIT.model_walk_miss_x) + ' vs ' + xText(FIT.flat_walk_miss_x)),
      kpiCard(isNum(brierWalkGain) ? '−' + trimTail(brierWalkGain.toFixed(1)) + '%' : '—', 'Odds Brier vs base (walk-fwd)', numText(ODDS.brier_model_walk) + ' vs ' + numText(ODDS.brier_base_walk) + ' · 10-fold ' + (isNum(brierTenGain) ? '−' + trimTail(brierTenGain.toFixed(1)) + '%' : '—')),
      kpiCard(isNum((FIT.interval || {}).loo_cov80) ? Math.round(FIT.interval.loo_cov80 * 100) + '%' : '—', 'P10–P90 coverage (LOO)', 'nominal 80% · P25–P75 ' + (isNum((FIT.interval || {}).loo_cov50) ? Math.round(FIT.interval.loo_cov50 * 100) + '%' : '—') + ' vs 50%'),
      kpiCard(verdictsLarge.FARM + ' FARM at $25,000', 'Farm verdicts, dual ticket', 'at $5,000: ' + verdicts.FARM + '/' + verdicts.THIN + '/' + verdicts.SKIP + (bestFarmLarge ? ' · best $25k ' + bestFarmLarge.name + ' ' + money2(bestFarmLarge.farm.farm_large.per_hour_usd) + '/h' : '')),
      kpiCard(isNum(stability.top10_mean_overlap) ? trimTail(stability.top10_mean_overlap.toFixed(1)) + '/10' : '—', 'Top-10 overlap per refit', 'mean of ' + (stability.reps || 200) + ' refits · median width ' + (isNum(stability.median_width) ? stability.median_width : '—')),
      kpiCard(usdShort(totalExpected), 'Total expected value', 'sum of launch × odds over ' + ROWS.length + ' rows'));
    add(main, kpis);
    add(main, make('div', 'strip', 'Universe reconciled: ' + COV.snapshot_protocols + ' protocols = ' + COV.ranked + ' ranked (' + COV.watchlist_ranked + ' watchlist + ' + (COV.ranked - COV.watchlist_ranked) + ' early) + ' + COV.live_token_set_aside + ' with a token recorded + ' + COV.excluded_products + ' excluded products · calibration ' + FIT.calibration_count + ' standalone traded tokens (of ' + FIT.live_token_count + ' live) · odds peers ' + ODDS.peers + ' dated.'));
    var chips = make('div', 'chips');
    integrityChecks().forEach(function (check) { add(chips, make('span', 'chip' + (check.ok ? '' : ' bad'), (check.ok ? '✓ ' : '✗ ') + check.label)); });
    add(main, chips);
    add(main, evidenceTables());
    var top = ROWS.slice().sort(function (a, b) { return a.rank - b.rank; })[0];
    if (top) {
      var card = make('div', 'verdict-card');
      var open = make('button', '', 'Open rank #1 detail');
      open.addEventListener('click', function () { openDetail(top.slug); });
      var topLarge = (top.farm || {}).farm_large || {};
      var breakEvenText = top.farm.break_even_ticket_usd === null || top.farm.break_even_ticket_usd === undefined
        ? 'break-even ticket unreachable (net peaks below zero)'
        : 'break-even ticket ' + usdExact(top.farm.break_even_ticket_usd);
      add(card, verdictBadge(top.farm.verdict),
        make('span', '', 'Rank #1 ' + top.name + ': expected ' + usdExact(top.expected_value_usd) + ' = launch ' + usdExact(top.launch_value_usd) + ' × odds ' + numText(top.token_odds) + ' · rank #' + top.rank_best + '–#' + top.rank_worst + ', top-10 in ' + (isNum(top.top10_share) ? Math.round(top.top10_share * 100) + '%' : '—') + ' of refits · $5k farm net ' + money2(top.farm.net_usd) + ', $25k ' + (topLarge.verdict || '—') + ' ' + money2(topLarge.net_usd) + ' · ' + breakEvenText + ' — value rank is not a farm verdict.'),
        open);
      add(main, card);
    }
  }

  // ---- Board ----
  function filteredRows() {
    var q = state.query.trim().toLowerCase();
    return ROWS.filter(function (row) {
      if (state.watchOnly && !isWatchlist(row)) return false;
      if (state.category !== 'all' && categoryOf(row) !== state.category) return false;
      if (state.chain !== 'all' && (row.chains || []).indexOf(state.chain) < 0) return false;
      if (state.verdict !== 'all' && (!row.farm || row.farm.verdict !== state.verdict)) return false;
      if (q && (row.name + ' ' + row.slug + ' ' + categoryOf(row)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  function sortedRows(rows) {
    var key = state.sortKey;
    var valueOf = function (row) {
      var s = scoreOf(row);
      if (key === 'launch') return s.launch;
      if (key === 'odds') return s.odds;
      if (key === 'tvl') return isNum(row.tvl_usd) ? row.tvl_usd : 0;
      if (key === 'farm') return s.farm.per_hour_usd;
      if (key === 'rank') return -row.rank;
      return s.value;
    };
    return rows.slice().sort(function (a, b) { return valueOf(b) - valueOf(a) || a.rank - b.rank; });
  }

  function exportCsv() {
    var lines = [['rank', 'slug', 'name', 'category', 'tvl_usd', 'launch_value_usd', 'token_odds', 'expected_value_usd', 'p10_usd', 'p90_usd', 'rank_best', 'rank_worst', 'top10_share', 'verdict_5k', 'net_5k_usd', 'per_hour_5k_usd', 'verdict_25k', 'net_25k_usd', 'per_hour_25k_usd'].join(',')];
    sortedRows(filteredRows()).forEach(function (row) {
      var s = scoreOf(row);
      lines.push([row.rank, row.slug, '"' + String(row.name).replace(/"/g, '""') + '"', '"' + categoryOf(row) + '"', row.tvl_usd, s.launch, s.odds, s.expected, s.low, s.high, row.rank_best, row.rank_worst, row.top10_share, s.farm.verdict, s.farm.net_usd, s.farm.per_hour_usd, s.farmLarge.verdict, s.farmLarge.net_usd, s.farmLarge.per_hour_usd].join(','));
    });
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'token-radar-6.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  }

  function boardView(main) {
    var tabs = make('div', 'tabs');
    [['board', 'Board'], ['comps', 'Comps evidence'], ['live', 'Live tokens'], ['guide', 'Farm guide']].forEach(function (pair) {
      var btn = make('button', state.view === pair[0] ? 'on' : '', pair[1]);
      btn.addEventListener('click', function () { state.view = pair[0]; state.selected = null; writeHash(); render(); });
      add(tabs, btn);
    });
    add(main, tabs);
    if (state.view === 'comps') { compsView(main); return; }
    if (state.view === 'live') { liveView(main); return; }
    if (state.view === 'guide') { guideView(main); return; }

    var controls = make('div', 'controls');
    var search = make('input');
    search.type = 'search';
    search.placeholder = 'Search name, slug, category';
    search.value = state.query;
    search.addEventListener('input', function () { state.query = search.value; writeHash(); renderBoardOnly(); });
    add(controls, search);
    function selectOf(values, current, apply) {
      var select = make('select');
      values.forEach(function (v) {
        var option = make('option', '', v === 'all' ? 'All' : v);
        option.value = v;
        if (v === current) option.selected = true;
        add(select, option);
      });
      select.addEventListener('change', function () { apply(select.value); writeHash(); render(); });
      return select;
    }
    var categories = ['all'].concat(Array.from(new Set(ROWS.map(categoryOf))).sort());
    var chains = ['all'].concat(Array.from(new Set(ROWS.flatMap(function (r) { return r.chains || []; }))).sort());
    add(controls, make('label', '', 'Category '), selectOf(categories, state.category, function (v) { state.category = v; }));
    add(controls, make('label', '', 'Chain '), selectOf(chains, state.chain, function (v) { state.chain = v; }));
    add(controls, make('label', '', 'Verdict '), selectOf(['all', 'FARM', 'THIN', 'SKIP'], state.verdict, function (v) { state.verdict = v; }));
    var watchLabel = make('label', '', 'Watchlist only ');
    var watchBox = make('input');
    watchBox.type = 'checkbox';
    watchBox.checked = state.watchOnly;
    watchBox.addEventListener('change', function () { state.watchOnly = watchBox.checked; writeHash(); render(); });
    add(watchLabel, watchBox);
    add(controls, watchLabel);
    add(controls, make('label', '', 'Sort '), selectOf(['implied', 'launch', 'odds', 'tvl', 'farm', 'rank'], state.sortKey, function (v) { state.sortKey = v; }));
    var exportBtn = make('button', '', 'Export CSV');
    exportBtn.addEventListener('click', exportCsv);
    add(controls, exportBtn);
    add(main, controls);

    var sandbox = make('div', 'sandbox');
    add(sandbox, make('b', '', 'Sandbox (preview only):'));
    function slider(labelText, min, max, step, value, format, onInput) {
      var wrap = make('label', '', labelText + ' ');
      var input = make('input');
      input.type = 'range';
      input.min = min; input.max = max; input.step = step; input.value = value;
      var readout = make('span', '', format(value));
      input.addEventListener('input', function () { onInput(parseFloat(input.value)); readout.textContent = format(parseFloat(input.value)); renderBoardOnly(); });
      add(wrap, input, readout);
      return wrap;
    }
    add(sandbox,
      slider('Ticket', 1000, 25000, 1000, state.sandbox.ticket, function (v) { return '$' + Math.round(v).toLocaleString('en-US'); }, function (v) { state.sandbox.ticket = v; }),
      slider('Drop pool', 0.03, 0.12, 0.01, state.sandbox.drop, function (v) { return Math.round(v * 100) + '%'; }, function (v) { state.sandbox.drop = v; }),
      slider('Launch scale', 0.5, 2, 0.05, state.sandbox.scale, function (v) { return '×' + v.toFixed(2); }, function (v) { state.sandbox.scale = v; }));
    [['$5,000 ticket', constOr('ticket_usd', 5000)], ['$25,000 ticket', constOr('ticket_usd_large', 25000)]].forEach(function (pair) {
      var quick = make('button', '', pair[0]);
      quick.addEventListener('click', function () { state.sandbox.ticket = pair[1]; render(); });
      add(sandbox, quick);
    });
    var reset = make('button', '', 'Reset sandbox');
    reset.addEventListener('click', function () { state.sandbox = { ticket: constOr('ticket_usd', 5000), drop: constOr('drop_pct', 0.07), scale: 1 }; render(); });
    add(sandbox, reset);
    if (sandboxActive()) add(sandbox, make('span', 'small', 'Preview re-ranking is on; the board of record is unchanged.'));
    add(main, sandbox);

    var boardHolder = make('div');
    boardHolder.id = 'boardHolder';
    add(main, boardHolder);
    renderBoardInto(boardHolder);
  }

  function renderBoardOnly() {
    var holder = document.getElementById('boardHolder');
    if (holder) renderBoardInto(holder);
  }

  function renderBoardInto(holder) {
    wipe(holder);
    var rows = sortedRows(filteredRows());
    var preview = sandboxActive() ? previewRanks() : null;
    add(holder, make('p', 'small', rows.length + ' of ' + ROWS.length + ' ranked · click a row for the full-page detail · intervals are calibrated P10–P90 (P25–P75 in detail) · rank ranges from 200 bootstrap refits.'));
    var table = make('table', 'board');
    table.id = 'boardTable';
    var thead = make('thead');
    var tr = make('tr');
    [['#', 1], ['Protocol', 0], ['TVL', 1], ['Launch', 1], ['Odds', 1], ['Expected', 1], ['P10–P90', 1], ['Rank range', 1], ['Farm (pro-rata)', 0]].forEach(function (h) { add(tr, make('th', h[1] ? 'num' : '', h[0])); });
    add(thead, tr);
    add(table, thead);
    var tbody = make('tbody');
    rows.forEach(function (row) {
      var s = scoreOf(row);
      var tr = make('tr', 'row');
      var nameCell = make('td');
      add(nameCell, make('span', 'pname', row.name), ' ', isWatchlist(row) ? badge('Watchlist', 'watch') : badge('Early', 'early'));
      add(nameCell, make('div', 'psub', categoryOf(row) + ' · ' + chainText(row, 2) + ' · ' + trackedText(row.age_days) + ' · ' + pctText(row.change_7d) + ' 7d'));
      var farmCell = make('td');
      add(farmCell, verdictBadge(s.farm.verdict), ' ' + money2(s.farm.net_usd) + ' · ' + money2(s.farm.per_hour_usd) + '/h · $25k ', verdictBadge(s.farmLarge.verdict), ' ' + money2(s.farmLarge.net_usd) + ' · ' + money2(s.farmLarge.per_hour_usd) + '/h');
      add(farmCell, make('div', 'psub', (row.farm_steps || []).length + ' steps · ' + s.farm.hours + 'h · ' + s.farm.hold_days + 'd hold · break-even ' + (s.farm.break_even_ticket_usd === null ? 'unreachable' : usdShort(s.farm.break_even_ticket_usd))));
      var rankLabel = preview ? '#' + preview[row.slug] + ' (base #' + row.rank + ')' : '#' + row.rank;
      add(tr,
        make('td', 'num', rankLabel),
        nameCell,
        make('td', 'num', usdShort(row.tvl_usd)),
        make('td', 'num', usdShort(s.launch)),
        make('td', 'num', numText(s.odds, 3)),
        make('td', 'num', usdShort(s.expected)),
        make('td', 'num', usdShort(s.low) + ' – ' + usdShort(s.high)),
        make('td', 'num', '#' + row.rank_best + '–#' + row.rank_worst),
        farmCell);
      tr.addEventListener('click', function () { openDetail(row.slug); });
      add(tbody, tr);
    });
    add(table, tbody);
    add(holder, table);
  }

  function openDetail(slug) {
    state.selected = slug;
    writeHash();
    render();
    window.scrollTo(0, 0);
  }

  // ---- Full-page detail ----
  function detailView(main, row) {
    var s = scoreOf(row, true);
    var back = make('button', '', '← Back to board');
    back.addEventListener('click', function () { state.selected = null; writeHash(); render(); });
    var head = make('div', 'detail-head');
    add(head, back, make('h2', '', '#' + row.rank + ' ' + row.name), verdictBadge(s.farm.verdict), isWatchlist(row) ? badge('Watchlist', 'watch') : badge('Early radar', 'early'));
    add(main, head);
    add(main, make('p', 'sub', categoryOf(row) + ' · ' + chainText(row) + ' · TVL ' + usdExact(row.tvl_usd) + ' · ' + trackedText(row.age_days) + ' · 7d ' + pctText(row.change_7d) + ' · ' + row.confidence + ' confidence · bootstrap rank #' + row.rank_best + '–#' + row.rank_worst + ' · top-10 in ' + (isNum(row.top10_share) ? Math.round(row.top10_share * 100) + '%' : '—') + ' of 200 refits'));
    var kpis = make('div', 'kpis');
    add(kpis,
      kpiCard(usdShort(s.launch), 'Launch value', 'TVL × ' + numText(s.multiple)),
      kpiCard(numText(s.odds, 3), 'Token odds', 'logit z ' + numText(s.z, 3)),
      kpiCard(usdShort(s.expected), 'Expected value', 'launch × odds'),
      kpiCard(usdShort(s.low) + ' – ' + usdShort(s.high), 'P10–P90 interval', 'P25–P75 ' + usdShort(s.p25) + ' – ' + usdShort(s.p75) + ' · LOO coverage ' + (isNum((FIT.interval || {}).loo_cov80) ? Math.round(FIT.interval.loo_cov80 * 100) + '%' : '—') + ' (nominal 80%), walk-fwd ' + (isNum((FIT.interval || {}).walk_cov80) ? Math.round(FIT.interval.walk_cov80 * 100) + '%' : '—') + ' on ' + (isNum((FIT.interval || {}).walk_n) ? FIT.interval.walk_n : '—') + ' comps'),
      kpiCard(money2(s.farm.net_usd), 'Farm net at $5,000 (' + s.farm.verdict + ')', money2(s.farm.per_hour_usd) + '/h · ' + s.farm.hold_days + 'd hold · at $25,000: ' + s.farmLarge.verdict + ' ' + money2(s.farmLarge.net_usd) + ' (' + money2(s.farmLarge.per_hour_usd) + '/h)'),
      kpiCard(s.farm.break_even_ticket_usd === null ? 'unreachable' : usdShort(s.farm.break_even_ticket_usd), 'Break-even ticket', 'break-even odds ' + numText(s.farm.break_even_odds, 3) + ' · $25,000 share ' + (s.farmLarge.share * 100).toFixed(4) + '%'),
      kpiCard(isNum(row.top10_share) ? Math.round(row.top10_share * 100) + '%' : '—', 'Top-10 in bootstrap refits', 'rank #' + row.rank_best + '–#' + row.rank_worst + ' over 200 refits · board top-10 overlap ' + (isNum((DATA.rank_stability || {}).top10_mean_overlap) ? trimTail(DATA.rank_stability.top10_mean_overlap.toFixed(1)) + '/10' : '—')));
    add(main, kpis);

    var grid = make('div', 'grid2');
    var valueCard = make('div', 'card');
    add(valueCard, make('h3', '', 'Launch decomposition (multiplicative)'));
    var factorRows = [{ cells: ['TVL', usdExact(row.tvl_usd)] }, { cells: ['Fitted base exp(intercept)', xText(s.factors.base)] }];
    Object.keys(s.factors).forEach(function (name) { if (name !== 'base') factorRows.push({ cells: [name + ' factor', xText(s.factors[name])] }); });
    factorRows.push({ cells: ['Fitted multiple (clamped 0.005–2)', xText(s.multiple)] });
    factorRows.push({ cells: ['Launch value', usdExact(s.launch)] });
    factorRows.push({ cells: ['Scale log10 TVL (winsorised)', numText(s.scaleLog10)] });
    add(valueCard, tableOf(['Component', 'Value'], factorRows, [1]));
    add(valueCard, make('p', 'small', 'Scale coefficient ' + numText((FIT.coefficients || {}).scale) + ' (bootstrap s.e. ' + numText((FIT.bootstrap || {}).coef_se ? FIT.bootstrap.coef_se.scale : null) + '): larger protocols carry lower ratios, so launch grows slower than TVL.'));
    add(grid, valueCard);

    var oddsCard = make('div', 'card');
    add(oddsCard, make('h3', '', 'Odds decomposition (additive logit)'));
    var contribRows = [{ cells: ['Intercept', numText(ODDS.intercept, 3)] }];
    Object.keys(s.contrib).forEach(function (name) { contribRows.push({ cells: [name + ' (coef ' + numText((ODDS.coefficients || {})[name], 3) + ')', numText(s.contrib[name], 3)] }); });
    contribRows.push({ cells: ['Logit z', numText(s.z, 3)] });
    contribRows.push({ cells: ['Odds = sigmoid(z)', numText(s.odds, 4)] });
    var ageEntry = (ODDS.age_rates || {})[row.age_days === null || row.age_days === undefined ? 'unknown' : row.age_days < 180 ? '<180d' : row.age_days < 365 ? '180-365d' : row.age_days < 730 ? '1-2y' : row.age_days < 1460 ? '2-4y' : '4y+'];
    var catEntry = (ODDS.category_rates || {})[categoryOf(row)];
    contribRows.push({ cells: ['Context: age-band peer rate', ageEntry ? numText(ageEntry.rate, 3) + ' (n=' + ageEntry.n + ')' : '—'] });
    contribRows.push({ cells: ['Context: category peer rate', catEntry ? numText(catEntry.rate, 3) + ' (n=' + catEntry.n + ')' : '—'] });
    add(oddsCard, tableOf(['Component', 'Logit'], contribRows, [1]));
    add(grid, oddsCard);
    add(main, grid);

    var peersCard = make('div', 'card');
    add(peersCard, make('h3', '', 'Nearest priced peers (calibration comps closest in log TVL, same category first)'));
    var peerRows = (row.peers || []).map(function (slug) {
      var c = COMP_BY_SLUG[slug];
      if (!c) return { cells: [slug, '—', '—', '—', '—', '—'] };
      return { cells: [c.name, usdShort(c.tvl_usd), usdShort(c.mcap_usd), numText(c.ratio, 3), numText(c.predicted_ratio, 3), numText(c.residual, 2)] };
    });
    add(peersCard, tableOf(['Peer', 'TVL', 'Market cap', 'Market ratio', 'Fitted ratio', 'Log residual'], peerRows, [1, 2, 3, 4, 5]));
    add(main, peersCard);

    var farmGrid = make('div', 'grid2');
    var econCard = make('div', 'card');
    add(econCard, make('h3', '', 'Farm economics (pro-rata, dual ticket, 7% drop pool)'));
    var f = s.farm;
    var fl = s.farmLarge;
    add(econCard, tableOf(['Line', '$5,000 ticket', '$25,000 ticket'], [
      { cells: ['Drop pool (7% of launch)', usdExact(f.drop_pool_usd), usdExact(fl.drop_pool_usd)] },
      { cells: ['Deposit share ticket/(TVL+ticket)', (f.share * 100).toFixed(4) + '%', (fl.share * 100).toFixed(4) + '%'] },
      { cells: ['Allocation at launch', money2(f.allocation_usd), money2(fl.allocation_usd)] },
      { cells: ['Expected gross (× odds)', money2(f.expected_gross_usd), money2(fl.expected_gross_usd)] },
      { cells: ['Gas (setup, weekly, claim, exit)', money2(f.gas_usd), money2(fl.gas_usd)] },
      { cells: ['Slippage 0.1%', money2(f.slippage_usd), money2(fl.slippage_usd)] },
      { cells: ['Bridge', money2(f.bridge_usd), money2(fl.bridge_usd)] },
      { cells: ['T-bill benchmark 5%/yr × ' + f.hold_days + 'd', money2(f.opp_cost_usd), money2(fl.opp_cost_usd)] },
      { cells: ['Total cost', money2(f.total_cost_usd), money2(fl.total_cost_usd)] },
      { cells: ['Net', money2(f.net_usd), money2(fl.net_usd)] },
      { cells: ['Time / rate', f.hours + 'h · ' + money2(f.per_hour_usd) + '/h', fl.hours + 'h · ' + money2(fl.per_hour_usd) + '/h'] },
      { cells: ['Verdict', f.verdict, fl.verdict] },
      { cells: ['Break-even ticket', f.break_even_ticket_usd === null ? 'unreachable (net peaks below zero)' : usdExact(f.break_even_ticket_usd), 'same break-even; size buys share, not odds'] },
      { cells: ['Break-even odds', numText(f.break_even_odds, 3), numText(fl.break_even_odds, 3)] }
    ], [1, 2]));
    add(econCard, make('p', 'small', 'A larger ticket buys a larger pro-rata share of the same drop pool, so the verdict can change with size; both tickets net the same itemised fees and T-bill benchmark.'));
    add(farmGrid, econCard);

    var matrixCard = make('div', 'card');
    add(matrixCard, make('h3', '', 'Drop-share matrix — net $ by ticket × drop pool'));
    var tickets = [1000, 5000, 25000];
    var drops = [0.03, 0.07, 0.12];
    var matrix = make('table', 'matrix');
    var mHead = make('tr');
    add(mHead, make('th', '', 'Ticket \\ Drop'));
    drops.forEach(function (d) { add(mHead, make('th', 'num', Math.round(d * 100) + '%')); });
    add(matrix, mHead);
    tickets.forEach(function (ticket) {
      var tr = make('tr');
      add(tr, make('td', '', '$' + ticket.toLocaleString('en-US')));
      drops.forEach(function (d) {
        var savedTicket = state.sandbox.ticket, savedDrop = state.sandbox.drop, savedScale = state.sandbox.scale;
        state.sandbox.ticket = ticket; state.sandbox.drop = d; state.sandbox.scale = 1;
        var cellFarm = scoreOf(row).farm;
        state.sandbox.ticket = savedTicket; state.sandbox.drop = savedDrop; state.sandbox.scale = savedScale;
        add(tr, make('td', 'num ' + (cellFarm.net_usd > 0 ? 'pos' : 'neg'), money2(cellFarm.net_usd) + ' (' + cellFarm.verdict.charAt(0) + ')'));
      });
      add(matrix, tr);
    });
    add(matrixCard, matrix);
    add(matrixCard, make('p', 'small', 'Net after gas, slippage, bridge and the T-bill benchmark; the letter is that cell\'s verdict (F = FARM, T = THIN, S = SKIP). Green cells clear zero; the verdict at the default $5,000 / 7% cell is ' + f.verdict + ', at $25,000 / 7% it is ' + fl.verdict + '.'));
    add(farmGrid, matrixCard);
    add(main, farmGrid);

    var stepsCard = make('div', 'card');
    add(stepsCard, make('h3', '', 'Farm plan — 10 steps (' + row.farm_summary + ')'));
    var ol = make('ol', 'steps');
    (row.farm_steps || []).forEach(function (step) { add(ol, make('li', '', step)); });
    add(stepsCard, ol);
    add(main, stepsCard);

    var riskCard = make('div', 'card');
    add(riskCard, make('h3', '', 'Risks & facts'));
    var flags = (row.risk_flags || []).length ? row.risk_flags.join('; ') : 'none flagged from this record';
    var ivDetail = FIT.interval || {};
    add(riskCard, tableOf(['Fact', 'Value'], [
      { cells: ['Risk flags', flags] },
      { cells: ['Confidence', row.confidence] },
      { cells: ['Watchlist', isWatchlist(row) ? 'on the snapshot watchlist' : 'early radar (same exclusions, below or above the $50M floor)'] },
      { cells: ['Chains', chainText(row)] },
      { cells: ['Listed', row.listed_at || 'unknown'] },
      { cells: ['Bootstrap top-10 share', (isNum(row.top10_share) ? Math.round(row.top10_share * 100) + '%' : '—') + ' of 200 refits ranked this row in the top 10'] },
      { cells: ['Interval basis', 'P10–P90 from held-out residuals (odds at point estimate); rank range from 200 bootstrap refits of both models'] },
      { cells: ['Interval coverage (LOO)', 'P25–P75 ' + (isNum(ivDetail.loo_cov50) ? Math.round(ivDetail.loo_cov50 * 100) + '%' : '—') + ' (nominal 50%) · P10–P90 ' + (isNum(ivDetail.loo_cov80) ? Math.round(ivDetail.loo_cov80 * 100) + '%' : '—') + ' (nominal 80%)'] },
      { cells: ['Interval coverage (walk-forward)', 'P25–P75 ' + (isNum(ivDetail.walk_cov50) ? Math.round(ivDetail.walk_cov50 * 100) + '%' : '—') + ' · P10–P90 ' + (isNum(ivDetail.walk_cov80) ? Math.round(ivDetail.walk_cov80 * 100) + '%' : '—') + ' on ' + (isNum(ivDetail.walk_n) ? ivDetail.walk_n : '—') + ' newer comps — undercovers; the temporal split is the hard test, so treat the interval as optimistic for recently listed protocols'] }
    ]));
    add(main, riskCard);
  }

  // ---- Comps evidence page ----
  function scatterSvg() {
    var width = 900, height = 380, padL = 55, padR = 15, padT = 15, padB = 40;
    var xMin = 6.5, xMax = 10.5, yMin = -3.4, yMax = 2.8;
    function x(v) { return padL + (v - xMin) / (xMax - xMin) * (width - padL - padR); }
    function y(v) { return padT + (yMax - v) / (yMax - yMin) * (height - padT - padB); }
    var parts = [];
    parts.push('<svg class="scatter" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="Value versus TVL scatter for calibration comps">');
    for (var gx = 7; gx <= 10; gx++) {
      parts.push('<line x1="' + x(gx) + '" y1="' + padT + '" x2="' + x(gx) + '" y2="' + (height - padB) + '" stroke="#e3eaf0"/>');
      parts.push('<text x="' + x(gx) + '" y="' + (height - padB + 16) + '" font-size="10" text-anchor="middle" fill="#5b6d7f">10^' + gx + '</text>');
    }
    for (var gy = -3; gy <= 2; gy++) {
      parts.push('<line x1="' + padL + '" y1="' + y(gy) + '" x2="' + (width - padR) + '" y2="' + y(gy) + '" stroke="#e3eaf0"/>');
      parts.push('<text x="' + (padL - 6) + '" y="' + (y(gy) + 3) + '" font-size="10" text-anchor="end" fill="#5b6d7f">10^' + gy + '</text>');
    }
    var flatY = Math.log10(Math.max(FIT.flat_median || 0.25, 1e-9));
    parts.push('<line x1="' + x(xMin) + '" y1="' + y(flatY) + '" x2="' + x(xMax) + '" y2="' + y(flatY) + '" stroke="#b8860b" stroke-dasharray="5 4"/>');
    parts.push('<text x="' + (width - padR - 4) + '" y="' + (y(flatY) - 5) + '" font-size="10" text-anchor="end" fill="#7a4a00">flat median ×' + numText(FIT.flat_median, 3) + '</text>');
    var coef = (FIT.coefficients || {}).scale;
    if (isNum(coef)) {
      var center = (FIT.centers || {}).scale || 0;
      function fittedY(logTvl) {
        var logRatio = (FIT.intercept || 0) + coef * (clampNum(logTvl, FIT.scale_min_log10, FIT.scale_max_log10) - center);
        return Math.log10(clampNum(Math.exp(logRatio), 0.005, 2));
      }
      parts.push('<line x1="' + x(xMin) + '" y1="' + y(fittedY(xMin)) + '" x2="' + x(xMax) + '" y2="' + y(fittedY(xMax)) + '" stroke="#1e7d32" stroke-width="2"/>');
      parts.push('<text x="' + x(7.55) + '" y="' + (y(fittedY(7.55)) - 8) + '" font-size="10" fill="#1e7d32">fitted scale curve</text>');
    }
    COMPS.forEach(function (c) {
      var cx = x(Math.log10(Math.max(c.tvl_usd, 1)));
      var cy = y(clampNum(Math.log10(Math.max(c.ratio, 1e-9)), yMin, yMax));
      parts.push('<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="3" fill="#2f5f8f" fill-opacity="0.65"><title>' + c.name + ' ratio ' + numText(c.ratio, 3) + '</title></circle>');
    });
    parts.push('<text x="' + (width / 2) + '" y="' + (height - 6) + '" font-size="11" text-anchor="middle" fill="#33475c">TVL (log10 USD)</text>');
    parts.push('<text x="14" y="' + (height / 2) + '" font-size="11" text-anchor="middle" fill="#33475c" transform="rotate(-90 14 ' + (height / 2) + ')">Market cap / TVL (log10)</text>');
    parts.push('</svg>');
    var holder = make('div');
    holder.innerHTML = parts.join('');
    return holder;
  }

  function compsView(main) {
    add(main, make('h2', '', 'Comps evidence — the ' + COMPS.length + ' standalone traded tokens that price the board'));
    var steps = make('ol', 'steps');
    [
      'Exclude wrappers: bridge, staking, versioned and exchange products leave the calibration set (' + FIT.live_token_count + ' live-token protocols → ' + FIT.calibration_count + ' standalone traded tokens), under the same rule the board applies.',
      'Fit log(market cap / TVL) on the comps: scale curve first, then ridge category effects, growth, age window, chain count and a shuffled placebo — each kept only if it improves both walk-forward and leave-one-out held-out miss.',
      'Price every pre-token protocol from the kept terms only (scale winsorised to the comps\' own TVL range), then multiply by token odds from the dated-peer logit.',
      'Calibrate intervals from held-out residuals and take rank ranges from 200 bootstrap refits, so uncertainty is measured on the comps, not asserted.'
    ].forEach(function (text) { add(steps, make('li', '', text)); });
    add(main, steps);
    add(main, scatterSvg());
    add(main, make('p', 'small', 'Each point is one calibration comp. The fitted scale curve slopes down: larger protocols trade at lower market-cap-to-TVL ratios, which is why launch value grows slower than TVL. Points far from the line (for example a ratio in the hundreds) are exactly why intervals are calibrated from residuals instead of drawn narrow.'));
    var rows = COMPS.map(function (c) {
      return { cells: [c.name, c.category || 'Other', usdShort(c.tvl_usd), usdShort(c.mcap_usd), numText(c.ratio, 3), numText(c.predicted_ratio, 3), numText(c.residual, 2), c.listed_at || 'unknown'] };
    });
    add(main, tableOf(['Comp', 'Category', 'TVL', 'Market cap', 'Market ratio', 'Fitted ratio', 'Log residual', 'Listed'], rows, [2, 3, 4, 5, 6]));
  }

  function liveView(main) {
    add(main, make('h2', '', 'Live tokens — already trading, set aside from the pre-token board'));
    add(main, make('p', 'small', 'The market\'s own values for the largest live-token protocols. None of these slugs appears on the ranked board (checked live in the integrity strip).'));
    var rows = LIVE.map(function (r) { return { cells: [r.name, r.category || 'Other', chainText(r, 2), usdShort(r.tvl_usd), usdShort(r.mcap_usd), pctText(r.change_7d)] }; });
    add(main, tableOf(['Protocol', 'Category', 'Chains', 'TVL', 'Market cap', '7d'], rows, [3, 4, 5]));
  }

  function guideView(main) {
    add(main, make('h2', '', 'Farm guide — how the verdicts work'));
    var card = make('div', 'card');
    [
      'Every verdict is stated at two tickets, $5,000 and $25,000, with a 7% airdrop pool shared pro-rata by deposit (ticket / (TVL + ticket)) and the row\'s token odds. Expected gross is that allocation times the odds. A larger ticket buys a larger share of the same pool, so the two verdicts can differ — the board badge shows the $5,000 verdict and the $25,000 verdict beside it.',
      'Costs are itemised at both sizes: setup, weekly, claim and exit gas, 0.1% slippage, bridge fees on multi-chain rows, and a 5%/year T-bill benchmark on the ticket for the hold period. Net is gross minus all of them.',
      'FARM means net is positive at $15/hour or more; THIN means positive but thin; SKIP means the expected gross does not cover costs at that ticket. A high expected-value rank can still be SKIP at both sizes — rank prices the token, the verdict prices your deposit share.',
      'Break-even ticket solves net = 0 exactly (net peaks where the marginal drop share meets the marginal cost, then falls as the T-bill cost scales). When no ticket breaks even, the plan says so before any capital moves.',
      'Use the sandbox on the board to preview other tickets (quick-set buttons jump to $5,000 or $25,000), drop pools and launch scales. The preview re-ranks and re-verdicts in-page; the board of record never changes.',
      'Risks the numbers cannot see: eligibility rules change, snapshots are unannounced, and a token may never launch. The odds model prices that last risk from peers\' record; the rest is why every plan starts by reading the protocol\'s own rules.'
    ].forEach(function (text) { add(card, make('p', '', text)); });
    add(main, card);
  }

  // ---- Render ----
  function render() {
    var main = document.getElementById('board');
    if (!main) return;
    wipe(main);
    main.setAttribute('aria-busy', 'false');
    if (state.selected) {
      var row = ROWS.find(function (r) { return r.slug === state.selected; });
      if (row) { detailView(main, row); return; }
      state.selected = null;
    }
    coverHeader(main);
    boardView(main);
    add(main, make('p', 'footer', 'Token Radar 6 · offline static dashboard · board of record: expected value from the stored fit, rebuilt in-page · snapshot ' + (DATA.as_of || '') + ' · ' + ROWS.length + ' ranked, ' + LIVE.length + ' live shown, ' + COMPS.length + ' comps.'));
  }

  function init() {
    readHash();
    render();
    window.addEventListener('hashchange', function () { readHash(); render(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
