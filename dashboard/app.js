// Token Launch Radar dashboard. Reads window.RADAR from ../data.js, which
// main.ts writes from the same board as board.json. No network: every byte
// shown is already on the page. Views: the ranked board, a detail panel per
// protocol (click a row, or open with #<slug>), and search / category /
// watchlist filters with five sort orders.
(function () {
  "use strict";
  var DATA = window.RADAR || { rows: [] };
  var rows = DATA.rows || [];
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  };
  var usd = function (v) {
    if (v >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
    if (v >= 1e3) return "$" + (v / 1e3).toFixed(0) + "K";
    return "$" + Math.round(v).toLocaleString("en-US");
  };
  var pct = function (v) {
    if (v === null || v === undefined) return "n/a";
    return (v >= 0 ? "+" : "") + Number(v).toFixed(1) + "%";
  };
  var selected = null;

  // Header: what was scanned, what was set aside, what the board claims.
  var boardTvl = rows.reduce(function (a, r) { return a + r.tvl_usd; }, 0);
  var boardImplied = rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
  $("sub").textContent =
    "Snapshot of " + DATA.as_of + ": " + DATA.protocols_scanned + " protocols scanned, " +
    DATA.live_token_count + " already record a token and are set aside, " +
    DATA.pre_token_count + " record no token. The board ranks the " + rows.length +
    " strongest pre-token protocols - every one of the " + DATA.watchlist_size +
    " watchlist protocols (TVL at or above " + usd(DATA.floor_usd) + ", no token recorded) plus " +
    DATA.early_rows + " early finds below that floor.";
  $("stats").innerHTML = [
    [rows.length, "board rows"],
    [DATA.watchlist_size + " / " + DATA.watchlist_size, "watchlist covered"],
    [usd(boardTvl), "board TVL"],
    [usd(boardImplied), "total implied value"],
    [rows.length ? usd(rows[0].implied_value_usd) : "-", rows.length ? "top: " + rows[0].name : "top protocol"],
  ].map(function (s) {
    return '<div class="stat"><b>' + esc(s[0]) + "</b><span>" + esc(s[1]) + "</span></div>";
  }).join("");
  $("model").innerHTML =
    "<b>The model, one function for every protocol:</b> implied value = TVL x the median " +
    "mcap/TVL of tokenized peers in the same category (clamped 0.15-3), nudged by 7-day TVL " +
    "momentum and by how long the protocol has run while recording no token. Rank 1 is the " +
    "board's most valuable launch claim; click any row for its farm plan.";

  // Category filter options from the board itself.
  var cats = [];
  rows.forEach(function (r) { if (cats.indexOf(r.category) < 0) cats.push(r.category); });
  cats.sort();
  $("cat").innerHTML = '<option value="">All categories</option>' +
    cats.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join("");

  function visible() {
    var q = $("q").value.trim().toLowerCase();
    var cat = $("cat").value;
    var watchOnly = $("watch").checked;
    var sort = $("sort").value;
    var out = rows.filter(function (r) {
      if (cat && r.category !== cat) return false;
      if (watchOnly && !r.watchlist) return false;
      if (q && (r.name + " " + r.slug + " " + r.category + " " + r.chains.join(" ")).toLowerCase().indexOf(q) < 0)
        return false;
      return true;
    });
    out.sort(function (a, b) {
      if (sort === "rank") return a.rank - b.rank;
      var av = a[sort] == null ? -Infinity : a[sort];
      var bv = b[sort] == null ? -Infinity : b[sort];
      return bv - av || a.rank - b.rank;
    });
    return out;
  }

  function render() {
    var list = visible();
    $("count").textContent = list.length + " of " + rows.length + " shown";
    $("empty").hidden = list.length > 0;
    $("tbody").innerHTML = list.map(function (r) {
      var badge = r.watchlist
        ? '<span class="badge">WATCHLIST</span>'
        : '<span class="badge early">EARLY</span>';
      var chg = r.change_7d_pct;
      return '<tr class="row' + (r.slug === selected ? " selected" : "") + '" data-slug="' + esc(r.slug) + '">' +
        '<td class="rank">' + r.rank + "</td>" +
        '<td class="name"><b>' + esc(r.name) + "</b>" + badge +
        "<small>" + esc(r.chains.slice(0, 3).join(", ")) + (r.chains.length > 3 ? " +" + (r.chains.length - 3) : "") + "</small></td>" +
        "<td>" + esc(r.category) + "</td>" +
        '<td class="num">' + usd(r.tvl_usd) + "</td>" +
        '<td class="num ' + (chg == null ? "" : chg >= 0 ? "pos" : "neg") + '">' + pct(chg) + "</td>" +
        '<td class="num implied">' + usd(r.implied_value_usd) + "</td>" +
        "<td>" + r.score + '<div class="scorebar"><i style="width:' + r.score + '%"></i></div></td></tr>';
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("tr.row"), function (tr) {
      tr.addEventListener("click", function () { detail(tr.getAttribute("data-slug"), true); });
    });
  }

  function detail(slug, pushHash) {
    var r = null;
    rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    selected = slug;
    if (pushHash && location.hash !== "#" + slug) history.replaceState(null, "", "#" + slug);
    var age = r.age_days === null ? "not recorded" : r.age_days + " days pre-token";
    $("detail").innerHTML =
      '<p class="rankline">RANK #' + r.rank + " - " + (r.watchlist ? "WATCHLIST" : "EARLY FIND") + "</p>" +
      "<h2>" + esc(r.name) + "</h2>" +
      '<p class="note">' + esc(r.category) + " - " + esc(r.why_pre_token) + "</p>" +
      '<div class="tags">' + r.chains.map(function (c) { return '<span class="tag">' + esc(c) + "</span>"; }).join("") + "</div>" +
      '<div class="kv">' +
      "<div><b>" + usd(r.implied_value_usd) + "</b><span>implied launch value</span></div>" +
      "<div><b>" + usd(r.tvl_usd) + "</b><span>TVL in snapshot</span></div>" +
      "<div><b>" + pct(r.change_7d_pct) + "</b><span>TVL change, 7 days</span></div>" +
      "<div><b>" + r.score + " / 100</b><span>radar score</span></div>" +
      "<div><b>" + r.category_multiple.toFixed(2) + "x</b><span>category multiple (" + r.peer_count + " peers, " + esc(r.confidence) + " confidence)</span></div>" +
      "<div><b>" + esc(age) + "</b><span>listed " + esc(r.listed_at || "date unknown") + "</span></div>" +
      "</div>" +
      '<p class="note">' + esc(r.model_note) + " This is an estimate, not a price and not a promise of a launch.</p>" +
      "<h3>Farm plan</h3><ol>" +
      r.farm_steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") +
      "</ol>" +
      (r.risks.length
        ? "<h3>Risks</h3><ul>" + r.risks.map(function (s) { return '<li class="risk">' + esc(s) + "</li>"; }).join("") + "</ul>"
        : "");
    render();
  }

  ["q", "cat", "sort", "watch"].forEach(function (id) {
    $(id).addEventListener("input", render);
    $(id).addEventListener("change", render);
  });

  // Deep links used by the screenshots and by readers sharing a protocol:
  // #<slug> opens that detail, ?q= ?cat= ?watch=1 preset the filter.
  var params = new URLSearchParams(location.search);
  if (params.get("q")) $("q").value = params.get("q");
  if (params.get("cat")) $("cat").value = params.get("cat");
  if (params.get("watch")) $("watch").checked = true;
  if (params.get("sort")) $("sort").value = params.get("sort");
  render();
  var fromHash = decodeURIComponent(location.hash.replace(/^#/, ""));
  detail(fromHash || (rows[0] && rows[0].slug), false);
})();
