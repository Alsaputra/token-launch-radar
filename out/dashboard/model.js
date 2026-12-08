/* The token radar's valuation model, in one file, read by both runtimes.
 *
 * main.ts loads this file when it builds board.json, and dashboard/index.html loads it as a plain
 * script before app.js. It is a classic script on purpose: the page is opened from disk, where an ES
 * module import is a network request the gate refuses. Every function hangs off the single global
 * `RadarModel`, so Node and the browser run the same lines.
 *
 * Why the number is measured and not typed in:
 *
 * A protocol that already trades records both its token's market cap and its TVL. Their ratio is the
 * market's own answer to "what is one dollar of this kind of protocol worth as a token". A pre-token
 * protocol in the same category is therefore valued with the median ratio of its launched peers. Two
 * guards keep a thin category honest: a category's median is shrunk toward the whole market's median
 * in proportion to how few peers it has, and the result is held inside a band of half to twice that
 * market median, so one expensive peer cannot lift a whole board.
 *
 * Growth and maturity are bounded nudges on top of the measured multiple: more TVL momentum is worth a
 * little more, and a protocol that has run longer with no token has had longer to launch, so its value
 * is discounted a little. TVL, seven-day growth and age are the snapshot's own figures, so the board is
 * a function of the input and nothing else. No protocol name is special-cased.
 */
(function (root) {
  'use strict';

  /** The version the page names and the arithmetic is pinned to. */
  var MODEL_VERSION = 'radar-2-comps';

  /** The constants. The multiple itself is measured per category; these shape the two nudges. */
  var MODEL = {
    /** The multiple used when a category has no launched peer at all. */
    base_multiple: 0.22,
    growth_weight: 0.5,
    growth_floor: -60,
    growth_cap: 120,
    maturity_floor: 0.85,
    maturity_range: 0.15,
    maturity_days: 1095,
    unknown_age_days: 365
  };

  /** The prior weight, in peers, of the whole market's median when a category's own set is thin. */
  var PRIOR_PEERS = 6;

  /** A category's multiple is held inside this band of the whole market's median: x0.5 to x2. */
  var BAND_LOW = 0.5;
  var BAND_HIGH = 2;

  /** Hard clamps, so no category can invent a valuation past these. */
  var MULTIPLE_FLOOR = 0.02;
  var MULTIPLE_CEILING = 3;

  /** The share of a launch the farm plan assumes reaches early users, and the wallets it is split across. */
  var COMMUNITY_SHARE = 0.02;
  var FARM_WALLETS = 10000;

  var DAY_MS = 86400000;

  /** The median of a list of finite numbers, or null when it is empty. */
  function median(values) {
    if (values.length === 0) return null;
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  /** A launched protocol's market cap per dollar of TVL, or null when its record cannot give one. */
  function mcapPerTvl(p) {
    if (p.mcap_usd === null || p.mcap_usd === undefined || p.mcap_usd <= 0) return null;
    if (!(p.tvl_usd > 0)) return null;
    var ratio = p.mcap_usd / p.tvl_usd;
    return isFinite(ratio) && ratio > 0 ? ratio : null;
  }

  function round4(n) {
    return Math.round(n * 1e4) / 1e4;
  }

  /**
   * The peer table: every category's launched protocols, the multiple each is valued at, and the whole
   * market's fallback. Deterministic: an ascending category order and no floating-point accumulation.
   */
  function peerTable(protocols) {
    var ratios = {};
    var all = [];
    for (var i = 0; i < protocols.length; i++) {
      var p = protocols[i];
      var ratio = mcapPerTvl(p);
      if (ratio === null) continue;
      all.push(ratio);
      if (p.category === null || p.category === undefined) continue;
      if (!ratios[p.category]) ratios[p.category] = [];
      ratios[p.category].push(ratio);
    }
    var globalMedian = median(all);
    if (globalMedian === null) globalMedian = MULTIPLE_FLOOR;
    var bandLow = globalMedian * BAND_LOW;
    var bandHigh = globalMedian * BAND_HIGH;
    var categories = Object.keys(ratios).sort();
    var multiples = [];
    var byCategory = {};
    for (var c = 0; c < categories.length; c++) {
      var category = categories[c];
      var sorted = ratios[category].slice().sort(function (a, b) { return a - b; });
      var half = Math.floor(sorted.length / 2);
      var p25 = median(sorted.slice(0, Math.max(1, half)));
      var p75 = median(sorted.slice(Math.max(0, Math.ceil(sorted.length / 2))));
      var own = median(sorted);
      if (p25 === null) p25 = globalMedian;
      if (p75 === null) p75 = globalMedian;
      if (own === null) own = globalMedian;
      // James-Stein shrinkage: a category's own median pulled toward the market's by its peer count.
      var shrunk = (sorted.length * own + PRIOR_PEERS * globalMedian) / (sorted.length + PRIOR_PEERS);
      var banded = Math.min(bandHigh, Math.max(bandLow, shrunk));
      var multiple = Math.min(MULTIPLE_CEILING, Math.max(MULTIPLE_FLOOR, banded));
      var row = {
        category: category,
        count: sorted.length,
        median: round4(own),
        p25: round4(p25),
        p75: round4(p75),
        multiple: round4(multiple),
        band_low: round4(bandLow),
        band_high: round4(bandHigh)
      };
      multiples.push(row);
      byCategory[category] = row;
    }
    var globalMultiple = Math.min(MULTIPLE_CEILING, Math.max(MULTIPLE_FLOOR, globalMedian));
    return {
      global_count: all.length,
      global_median: round4(globalMedian),
      prior_peers: PRIOR_PEERS,
      multiples: multiples,
      multipleFor: function (category) {
        if (category !== null && category !== undefined && byCategory[category]) {
          return { multiple: byCategory[category].multiple, count: byCategory[category].count, category: category };
        }
        return { multiple: round4(globalMultiple), count: all.length, category: null };
      }
    };
  }

  /** A whole day count between the snapshot's date and a listing day, clamped at zero; null when unknown. */
  function ageDays(asOf, listedAt) {
    if (listedAt === null || listedAt === undefined) return null;
    var a = Date.parse(asOf + 'T00:00:00Z');
    var b = Date.parse(listedAt + 'T00:00:00Z');
    if (!isFinite(a) || !isFinite(b)) return null;
    return Math.max(0, Math.floor((a - b) / DAY_MS));
  }

  /** One protocol's three multipliers and the implied value they give at `multiple`. */
  function impliedValue(protocol, asOf, model, multiple) {
    var age = ageDays(asOf, protocol.listed_at);
    var rawGrowth = typeof protocol.change_7d === 'number' && isFinite(protocol.change_7d) ? protocol.change_7d : 0;
    var growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
    var growthMult = 1 + (growthPct / 100) * model.growth_weight;
    var ageForModel = age === null ? model.unknown_age_days : age;
    var maturityMult =
      model.maturity_floor +
      (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var m = isFinite(multiple) && multiple > 0 ? multiple : model.base_multiple;
    var base = protocol.tvl_usd * m;
    var implied = Math.max(1, Math.round(base * growthMult * maturityMult));
    return { implied: implied, growthPct: growthPct, growthMult: growthMult, maturityMult: maturityMult, age: age };
  }

  /** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
  var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

  /** Whether a protocol records no token at all. That is the only claim this file makes. */
  function isPreToken(p) {
    return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
  }

  /** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
  function isRankable(p) {
    return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
  }

  /** A dollar figure in the page's compact form: $1.4B, $86M, $2.1K, $7. */
  function usd(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'K';
    return '$' + Math.max(1, Math.round(n));
  }

  /** The first chain a protocol names, or a neutral phrase. */
  function chainOf(p) {
    return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain';
  }

  /** How much capital one farm position needs, from the protocol's own TVL. */
  function capitalFor(p) {
    if (p.tvl_usd >= 5000000000) return 250;
    if (p.tvl_usd >= 1000000000) return 150;
    if (p.tvl_usd >= 100000000) return 100;
    return 50;
  }

  /** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  /** The category's one action: the venue, the asset and the thing a farmer actually does there. */
  function actionFor(p, capital, chain) {
    var c = (p.category === null || p.category === undefined ? '' : p.category).toLowerCase();
    var name = p.name;
    var cash = '$' + capital;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0)
      return 'Supply ' + cash + ' of USDC to ' + name + ' on ' + chain + ', borrow about a third of it back against the collateral, and keep both legs open so the wallet shows supply and borrow activity.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0)
      return 'Provide ' + cash + ' of liquidity, two thirds USDC to one third ETH or the chain\'s gas token, to ' + name + '\'s deepest pool on ' + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0)
      return 'Bridge ' + cash + ' of USDC to ' + chain + ' through ' + name + ', then use the bridged funds in its own app so the volume counts against the bridge, not only the transfer.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0)
      return 'Stake ' + cash + ' of ' + chain + '\'s staking asset through ' + name + ' and keep the receipt token in the wallet rather than re-staking it elsewhere.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0)
      return 'Deposit ' + cash + ' of USDC as margin on ' + name + ' and open one small hedge with a stop, then leave the margin in place.';
    if (c.indexOf('prediction') >= 0)
      return 'Fund ' + cash + ' on ' + name + ' and place one position on a market that resolves within a month, then a second after it settles.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0)
      return 'Deposit ' + cash + ' into a ' + name + ' vault on ' + chain + ' and keep the vault shares, not the underlying, so the deposit is visible in the vault\'s own accounting.';
    if (c.indexOf('stable') >= 0)
      return 'Mint or deposit ' + cash + ' of the stable asset through ' + name + ' on ' + chain + ' and hold it rather than routing it back out.';
    if (c.indexOf('rwa') >= 0)
      return 'Mint ' + cash + ' of the protocol\'s yield asset on ' + chain + ' and hold it through at least one interest payment.';
    if (c.indexOf('insurance') >= 0)
      return 'Buy ' + cash + ' of cover from ' + name + ' on ' + chain + ' and keep the policy open to its expiry.';
    if (c.indexOf('index') >= 0 || c.indexOf('etf') >= 0)
      return 'Buy ' + cash + ' of the ' + name + ' index on ' + chain + ' and hold it; the position is the product, so leave it in the index rather than redeeming.';
    return 'Deposit ' + cash + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open across several weeks.';
  }

  /** What a launch is worth to one farming wallet: capital at risk, the model's payoff, and the multiple. */
  function farmEconomics(p, implied) {
    var capital = capitalFor(p);
    var perWallet = Math.max(1, Math.round((implied * COMMUNITY_SHARE) / FARM_WALLETS));
    return {
      capital_usd: capital,
      per_wallet_usd: perWallet,
      payoff_x: Math.round((perWallet / capital) * 100) / 100
    };
  }

  /**
   * A protocol's farm plan: the steps a farmer takes, each with what it costs and how long it takes.
   * Derived from the protocol's own record and from the value the board put on its launch, never from a
   * hand-written list of names. The fifth step prices the farm: if the launch lands at the board's
   * implied value and hands its community the share this model assumes, what one wallet is worth. That
   * is the sentence a reader acts on.
   */
  function farmSteps(p, age, implied) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(age);
    var action = actionFor(p, capital, chain);
    var perWallet = Math.max(1, Math.round((implied * COMMUNITY_SHARE) / FARM_WALLETS));
    var payoff = perWallet / capital;
    var since = p.listed_at === null || p.listed_at === undefined ? 'its first recorded day' : p.listed_at;
    return [
      {
        text: 'Open a fresh wallet on ' + chain + ' that holds only the $' + capital + ' you plan to farm with, keep its seed phrase offline, and never reuse a wallet that already holds other positions.',
        cost: 'under $3 of gas for the first transaction on ' + chain,
        time: '5 minutes'
      },
      {
        text: action,
        cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas',
        time: '15 minutes to set up'
      },
      {
        text: 'Repeat one qualifying action every week (a deposit, a borrow, a swap or a vote on ' + p.name + '), and vary the size a little so the wallet reads as a user rather than a script.',
        cost: 'about $2 of gas a week',
        time: '10 minutes a week'
      },
      {
        text: 'Keep the position open until ' + p.name + ' records at least ' + hold + ' more days of activity, so its volume covers more than one snapshot window; DefiLlama has tracked it since ' + since + '.',
        cost: 'the $' + capital + ' stays in the position',
        time: hold + ' days'
      },
      {
        text: 'Price the farm before you commit: if ' + p.name + ' launches at the board\'s implied ' + usd(implied) + ', a ' + Math.round(COMMUNITY_SHARE * 100) + '% community allocation split across ' + FARM_WALLETS.toLocaleString('en-US') + ' farmers is about ' + usd(perWallet) + ' a wallet, roughly ' + (payoff >= 1 ? payoff.toFixed(0) + 'x' : (1 / payoff).toFixed(0) + 'x less than') + ' the $' + capital + ' you put at risk.',
        cost: 'no fee; this is the decision, not an action',
        time: '2 minutes to read'
      },
      {
        text: 'When the launch is announced, claim only from the link ' + p.name + ' publishes on its own site or its own X account, and never sign a transaction a stranger sends you.',
        cost: 'no fee to check, and never pay to claim',
        time: '10 minutes'
      },
      {
        text: 'Write the wallet, the dates, every transaction and the ' + usd(perWallet) + ' payoff estimate into a farm log, so you can repeat the position, size the next one, or unwind it cleanly.',
        cost: 'nothing but the log',
        time: '5 minutes'
      }
    ];
  }

  /** A plan step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + ' Hold the position and check the protocol\'s own page.';
    return s;
  }

  root.RadarModel = {
    MODEL_VERSION: MODEL_VERSION,
    MODEL: MODEL,
    PRIOR_PEERS: PRIOR_PEERS,
    BAND_LOW: BAND_LOW,
    BAND_HIGH: BAND_HIGH,
    COMMUNITY_SHARE: COMMUNITY_SHARE,
    FARM_WALLETS: FARM_WALLETS,
    median: median,
    mcapPerTvl: mcapPerTvl,
    peerTable: peerTable,
    ageDays: ageDays,
    impliedValue: impliedValue,
    isPreToken: isPreToken,
    isRankable: isRankable,
    usd: usd,
    capitalFor: capitalFor,
    farmEconomics: farmEconomics,
    farmSteps: farmSteps,
    stepText: stepText
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);