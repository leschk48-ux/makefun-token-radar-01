// Token Launch Radar dashboard. Static, no network: everything renders from
// window.RADAR (data.js, written by main.ts from the sealed snapshot).
// The board is sortable and filterable; every row opens a detail view with
// the model arithmetic for that protocol and its full farm plan.
(function () {
  var D = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var money = function (n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  };
  var pct = function (n) {
    if (n === null || n === undefined) return '<span class="flat">—</span>';
    var cls = n > 0.05 ? 'up' : n < -0.05 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (n > 0 ? '+' : '') + n.toFixed(1) + '%</span>';
  };
  var tierLabel = { 'watchlist': 'WATCHLIST', 'above-floor': 'ABOVE FLOOR', 'early': 'EARLY' };

  // Header stats: coverage first — the watchlist is the floor, not the board.
  $('stats').innerHTML = [
    [D.board_size, 'protocols ranked'],
    [D.tiers.watchlist + ' / ' + D.watchlist_size, 'watchlist covered'],
    [D.tiers.above_floor, 'above-floor, house rule missed'],
    [D.tiers.early, 'early, below $50M floor'],
    [D.excluded_size, 'set aside with reason'],
  ].map(function (s) { return '<div class="stat"><b>' + s[0] + '</b><span>' + s[1] + '</span></div>'; }).join('');

  // The stated value model, in the open, with its assumptions.
  $('model').innerHTML =
    '<h2>The value model — stated, not hidden</h2>' +
    '<p class="formula"><code>implied value = TVL × category comp multiple × momentum × seasoning × breadth</code></p>' +
    '<p><b>Comp multiple</b> is the median market-cap/TVL of token-bearing peers in the same category ' +
    'in this snapshot (global median ' + D.global_comp.median + '× across ' + D.global_comp.peers +
    ' peers), shrunk toward that global median when a category has few peers and capped at 0.90×. ' +
    '<b>Momentum</b> = 1 + clamp(7d TVL change, −40%, +60%) × 0.35. ' +
    '<b>Seasoning</b> rewards years run with no token (0.75→1.10 over 3 years). ' +
    '<b>Breadth</b> adds up to +15% for multi-chain reach. The range widens when the comp set is thin. ' +
    '<b>Readiness</b> (0–100) is a separate timing score — age, momentum, scale, breadth — and never enters the value. ' +
    'This prices a token <i>if</i> one launched on today\'s record; it does not predict that one will.</p>';

  var params = new URLSearchParams(location.search);
  var state = {
    q: params.get('q') || '', tier: params.get('tier') || 'all',
    cat: params.get('cat') || 'all', sort: params.get('sort') || 'rank',
    shown: 40, selected: params.get('detail') || (D.rows[0] && D.rows[0].slug),
  };
  $('q').value = state.q;
  $('sort').value = state.sort;

  var tiers = [['all', 'All tiers'], ['watchlist', 'Watchlist'], ['above-floor', 'Above floor'], ['early', 'Early <$50M']];
  function renderTiers() {
    $('tiers').innerHTML = tiers.map(function (t) {
      return '<button type="button" class="chip' + (state.tier === t[0] ? ' on' : '') +
        '" data-tier="' + t[0] + '">' + t[1] + '</button>';
    }).join('');
    Array.prototype.forEach.call($('tiers').children, function (b) {
      b.onclick = function () { state.tier = b.getAttribute('data-tier'); state.shown = 40; render(); };
    });
  }
  var cats = ['all'].concat(Array.from(new Set(D.rows.map(function (r) { return r.category || 'Uncategorised'; }))).sort());
  $('cat').innerHTML = cats.map(function (c) {
    return '<option value="' + esc(c) + '"' + (state.cat === c ? ' selected' : '') + '>' +
      (c === 'all' ? 'All categories' : esc(c)) + '</option>';
  }).join('');
  $('q').oninput = function () { state.q = $('q').value; state.shown = 40; renderRows(); };
  $('cat').onchange = function () { state.cat = $('cat').value; state.shown = 40; renderRows(); };
  $('sort').onchange = function () { state.sort = $('sort').value; renderRows(); };
  $('more').onclick = function () { state.shown += 60; renderRows(); };

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var rows = D.rows.filter(function (r) {
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (state.cat !== 'all' && (r.category || 'Uncategorised') !== state.cat) return false;
      if (!q) return true;
      return (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
    var key = {
      rank: function (r) { return r.rank; },
      readiness: function (r) { return -r.readiness; },
      tvl: function (r) { return -r.tvl_usd; },
      growth: function (r) { return -(r.change_7d == null ? -999 : r.change_7d); },
      pool: function (r) { return -r.model.scenario_pool_per_1k_usd; },
    }[state.sort];
    return rows.sort(function (a, b) { return key(a) - key(b) || a.rank - b.rank; });
  }

  function renderRows() {
    var rows = filtered();
    $('count').textContent = rows.length + ' of ' + D.board_size + ' ranked protocols';
    $('rows').innerHTML = rows.slice(0, state.shown).map(function (r) {
      var readyCls = r.readiness >= 70 ? 'hi' : r.readiness >= 45 ? 'mid' : 'lo';
      return '<tr data-slug="' + esc(r.slug) + '"' + (r.slug === state.selected ? ' class="sel"' : '') + '>' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span><br><span class="cat">' +
          esc(r.category || 'Uncategorised') + ' · ' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + '</span></td>' +
        '<td><span class="tier ' + r.tier + '">' + tierLabel[r.tier] + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num val">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num range">' + money(r.value_range_usd[0]) + '–' + money(r.value_range_usd[1]) + '</td>' +
        '<td class="num"><span class="ready ' + readyCls + '">' + r.readiness + '</span></td>' +
        '<td class="rank">›</td></tr>';
    }).join('') || '<tr><td colspan="9">No protocol matches this filter.</td></tr>';
    Array.prototype.forEach.call($('rows').children, function (tr) {
      tr.onclick = function () { state.selected = tr.getAttribute('data-slug'); render(); };
    });
    $('more').style.display = rows.length > state.shown ? 'block' : 'none';
    $('more').textContent = 'Show more (' + (rows.length - state.shown) + ' remaining)';
  }

  function renderDetail() {
    var r = D.rows.find(function (x) { return x.slug === state.selected; }) || D.rows[0];
    if (!r) { $('detail').innerHTML = ''; return; }
    var m = r.model;
    var age = r.age_days === null ? 'not reported' :
      r.age_days >= 365 ? (r.age_days / 365).toFixed(1) + ' years tracked' : r.age_days + ' days tracked';
    $('detail').innerHTML =
      '<h2>#' + r.rank + ' ' + esc(r.name) + '</h2>' +
      '<div class="meta"><span class="tier ' + r.tier + '">' + tierLabel[r.tier] + '</span> ' +
        esc(r.category || 'Uncategorised') + ' · records no token · ' + age + '<br>' +
        esc(r.chains.slice(0, 8).join(', ')) + (r.chains.length > 8 ? ' +' + (r.chains.length - 8) + ' more' : '') + '</div>' +
      '<dl class="kv">' +
      '<dt>TVL</dt><dd>' + money(r.tvl_usd) + ' (' + (r.change_7d == null ? '7d n/a' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '% / 7d') + ')</dd>' +
      '<dt>Comp multiple</dt><dd>' + m.multiple_used + '× (' + esc(m.comp_category) + ', ' + m.comp_peers + ' peers, median ' + m.comp_median_mcap_tvl + '×)</dd>' +
      '<dt>Momentum × seasoning × breadth</dt><dd>' + m.momentum + ' × ' + m.seasoning + ' × ' + m.breadth + '</dd>' +
      '<dt>Implied value</dt><dd><b>' + money(r.implied_value_usd) + '</b> (' + money(r.value_range_usd[0]) + '–' + money(r.value_range_usd[1]) + ')</dd>' +
      '<dt>Launch readiness</dt><dd>' + r.readiness + ' / 100</dd></dl>' +
      '<div class="scenario">Scenario, not a promise: if 5% of supply went to users pro-rata to TVL, ' +
        'each $1,000 farmed here would claim about <b>$' + m.scenario_pool_per_1k_usd + '</b> of implied value.</div>' +
      '<h3>Farm plan</h3><ol>' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
  }

  // Comparable multiples table: the evidence behind the model.
  $('comps').innerHTML = '<h2>Category comps — where multiples come from</h2>' +
    '<p>Median market-cap/TVL of token-bearing peers in the same snapshot. Thin categories are shrunk toward the global ' +
    D.global_comp.median + '×; the multiple used is capped at 0.90×.</p>' +
    '<table><thead><tr><th>Category</th><th class="num">Peers</th><th class="num">Median</th><th class="num">P25–P75</th><th class="num">Used</th></tr></thead><tbody>' +
    D.comps.slice(0, 12).map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.peers + '</td><td class="num">' + c.median +
        '×</td><td class="num">' + c.p25 + '–' + c.p75 + '×</td><td class="num"><b>' + c.multiple + '×</b></td></tr>';
    }).join('') + '</tbody></table>';

  // Separation: what was set aside and what already trades.
  $('aside-panel').innerHTML = '<h2>Set aside — and live tokens</h2>' +
    '<p>' + D.excluded_size + ' no-token protocols are not ranked (exchanges, bridges, wrapped/staked products, versioned pools); ' +
    D.live_size + ' already trade and serve only as comps. Largest set-aside examples:</p>' +
    '<table><tbody>' + D.excluded.slice(0, 6).map(function (x) {
      return '<tr><td>' + esc(x.name) + '</td><td class="num">' + money(x.tvl_usd) + '</td><td class="cat">' + esc(x.reason) + '</td></tr>';
    }).join('') + '</tbody></table>' +
    '<p style="margin-top:12px">Largest live tokens (market value, never ranked): ' +
    D.live.slice(0, 5).map(function (x) { return esc(x.name) + ' ' + money(x.mcap_usd); }).join(' · ') + '</p>';

  $('foot').textContent = 'Snapshot ' + D.as_of + ' · ' + D.source + ' · ' + D.universe +
    ' protocols at or above $5M TVL. "Records no token" is DefiLlama\'s record, not proof none exists. ' +
    'Implied values are this board\'s claim under the stated model, not a prediction or financial advice.';

  function render() { renderTiers(); renderRows(); renderDetail(); }
  render();
})();
