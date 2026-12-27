(function () {
  'use strict';

  var DATA_URL = 'assets/archive-data.json';
  var DAY_MS = 86400000;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var archive = null;

  function byId(id) {
    return document.getElementById(id);
  }

  function setText(id, value) {
    var el = byId(id);
    if (el) el.textContent = value;
  }

  function formatNumber(value) {
    return Number(value).toLocaleString('en-US');
  }

  function formatMoney(value) {
    return formatNumber(value) + 'g';
  }

  function formatPercent(value) {
    var pct = Number(value) * 100;
    if (!Number.isFinite(pct)) return '';
    if (pct === 0) return '0.00%';
    return (pct > 0 ? '+' : '−') + Math.abs(pct).toFixed(2) + '%';
  }

  function unitsLabel(value) {
    if (value === null || value === undefined) return '';
    var n = Number(value);
    return formatNumber(n) + ' ' + (n === 1 ? 'unit' : 'units');
  }

  function parseDay(day) {
    var ms = Date.parse(day + 'T00:00:00Z');
    return Number.isFinite(ms) ? ms : null;
  }

  function formatDayLong(day) {
    var ms = parseDay(day);
    if (ms === null) return day;
    var d = new Date(ms);
    return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  }

  function formatDayShort(day) {
    var ms = parseDay(day);
    if (ms === null) return day;
    var d = new Date(ms);
    return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()];
  }

  function formatUtcDateTime(value) {
    var d = new Date(value);
    if (!Number.isFinite(d.getTime())) return value;
    var hh = String(d.getUTCHours()).padStart(2, '0');
    var mm = String(d.getUTCMinutes()).padStart(2, '0');
    return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ', ' + hh + ':' + mm + ' UTC';
  }

  function formatSnapshotTime(value) {
    var d = new Date(value);
    if (!Number.isFinite(d.getTime())) return value;
    var hh = String(d.getUTCHours()).padStart(2, '0');
    var mm = String(d.getUTCMinutes()).padStart(2, '0');
    return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ' at ' + hh + ':' + mm + ' UTC';
  }

  function niceStep(raw) {
    if (!Number.isFinite(raw) || raw <= 0) return 1;
    var magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
    var norm = raw / magnitude;
    var factor = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    return factor * magnitude;
  }

  function setFigure(id, value, subId, sub) {
    var el = byId(id);
    if (!el) return;
    if (value === null || value === undefined) {
      el.textContent = 'No snapshot';
    } else {
      el.innerHTML = formatNumber(value) + '<small>g</small>';
    }
    if (subId) setText(subId, sub);
  }

  function renderQuote(item) {
    var latest = item.latest;
    var stamp = latest ? latest.snapshotAt : null;
    var stampLabel = stamp ? 'snapshot ' + formatSnapshotTime(stamp) : 'at the archive export time';

    setText('archive-item-name', item.name);
    setText('archive-item-cover', item.storedDays + ' of ' + archive.window.days + ' UTC days stored');

    if (!latest) {
      var sellEl = byId('archive-sell');
      var buyEl = byId('archive-buy');
      if (sellEl) sellEl.textContent = 'No snapshot';
      if (buyEl) buyEl.textContent = 'No snapshot';
      setText('archive-sell-sub', 'at the archive export time');
      setText('archive-buy-sub', 'at the archive export time');
    } else {
      if (latest.sellPrice === null) {
        setText('archive-sell', 'No sell order');
        setText('archive-sell-sub', stampLabel);
      } else {
        setFigure('archive-sell', latest.sellPrice, 'archive-sell-sub',
          (latest.sellUnits !== null ? unitsLabel(latest.sellUnits) + ' · ' : '') + stampLabel);
      }
      if (latest.buyOrder === null) {
        setText('archive-buy', 'No buy order');
        setText('archive-buy-sub', stampLabel);
      } else {
        setFigure('archive-buy', latest.buyOrder, 'archive-buy-sub',
          (latest.buyUnits !== null ? unitsLabel(latest.buyUnits) + ' · ' : '') + stampLabel);
      }
    }

    var last = item.days.length > 0 ? item.days[item.days.length - 1] : null;
    if (last) {
      setFigure('archive-last-close', last.close, 'archive-last-close-sub', 'sell price · ' + formatDayLong(last.day));
    } else {
      var closeEl = byId('archive-last-close');
      if (closeEl) closeEl.textContent = 'No stored close';
      setText('archive-last-close-sub', 'no daily sell price in this window');
    }

    setText('archive-record-title', item.name + ' — ' + item.storedDays + ' ' + (item.storedDays === 1 ? 'day' : 'days') + ' on record.');
    setText('archive-chart-caption',
      'Coverage: ' + item.storedDays + ' of ' + archive.window.days + ' days stored · ' +
      formatDayLong(archive.window.start) + '–' + formatDayLong(archive.window.end) + ' UTC · ' +
      'gaps are left empty, not interpolated. Source: ' + archive.source + '.');
    setText('archive-window-note',
      'The daily chart covers ' + archive.window.days + ' completed UTC days, ' +
      formatDayLong(archive.window.start) + ' to ' + formatDayLong(archive.window.end) +
      '. The latest snapshot is shown separately and is never folded into the daily line.');
    setText('archive-generated', 'Static public record · generated ' + formatUtcDateTime(archive.generatedAt));
    setText('archive-disclaimer', 'Static public archive · generated ' + formatUtcDateTime(archive.generatedAt) + ' from read-only data.');

    var select = byId('archive-item');
    if (select) select.value = String(item.id);
    document.title = item.name + ' — market archive — Dee IdleClans Market';
    setStatus('', false);
  }

  function setStatus(text, isError) {
    var el = byId('archive-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-error', Boolean(isError));
    el.hidden = text.length === 0;
  }

  function renderChart(item) {
    var container = byId('archive-chart');
    if (!container) return;
    if (!item.days.length) {
      container.innerHTML = '<p class="archive-loading">No stored daily sell-price closes for this item in the window.</p>';
      return;
    }

    var startMs = parseDay(archive.window.start);
    var daysCount = archive.window.days;
    var L = 58;
    var R = 726;
    var T = 26;
    var B = 232;
    var xSpan = R - L;
    var xDenom = daysCount - 1;

    function x(dayMs) {
      return L + ((dayMs - startMs) / DAY_MS) * xSpan / xDenom;
    }

    var values = item.days.map(function (d) { return d.close; });
    var lo = Math.min.apply(null, values);
    var hi = Math.max.apply(null, values);
    if (lo === hi) {
      var pad = Math.max(1, Math.ceil(Math.abs(lo) * 0.05));
      lo = Math.max(0, lo - pad);
      hi = hi + pad;
    }
    var step = niceStep((hi - lo) / 4);
    var yMin = Math.max(0, Math.floor(lo / step) * step);
    var yMax = Math.ceil(hi / step) * step;
    if (yMax === yMin) yMax = yMin + step;

    function y(value) {
      return B - ((value - yMin) / (yMax - yMin)) * (B - T);
    }

    var parts = [];
    for (var value = yMin; value <= yMax + step / 2; value += step) {
      var gy = y(value).toFixed(1);
      parts.push('<line class="archive-chart-grid" x1="' + L + '" y1="' + gy + '" x2="' + R + '" y2="' + gy + '"/>');
      parts.push('<text class="archive-chart-axis" x="' + (L - 10) + '" y="' + (Number(gy) + 3.5).toFixed(1) + '" text-anchor="end">' + formatNumber(value) + 'g</text>');
    }

    var tickIndexes = [];
    for (var tick = 0; tick < 5; tick += 1) {
      var index = Math.round((xDenom * tick) / 4);
      if (tickIndexes.indexOf(index) === -1) tickIndexes.push(index);
    }
    tickIndexes.forEach(function (index) {
      var day = new Date(startMs + index * DAY_MS).toISOString().slice(0, 10);
      parts.push('<text class="archive-chart-axis" x="' + x(startMs + index * DAY_MS).toFixed(1) + '" y="266" text-anchor="middle">' + formatDayShort(day) + '</text>');
    });

    var segments = [];
    var segment = [];
    var previousMs = null;
    item.days.forEach(function (d) {
      var at = parseDay(d.day);
      var px = x(at);
      var py = y(d.close);
      if (previousMs !== null && at - previousMs > DAY_MS) {
        if (segment.length) segments.push(segment);
        segment = [];
      }
      segment.push({ x: px, y: py });
      previousMs = at;
      parts.push('<circle class="archive-chart-dot" cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="2.1"><title>' + formatDayLong(d.day) + ': ' + formatMoney(d.close) + '</title></circle>');
    });
    if (segment.length) segments.push(segment);
    segments.forEach(function (points) {
      var path = points.map(function (p, i) {
        return (i === 0 ? 'M ' : 'L ') + p.x.toFixed(1) + ' ' + p.y.toFixed(1);
      }).join(' ');
      if (points.length > 1) parts.push('<path class="archive-chart-line" d="' + path + '"/>');
    });

    var last = item.days[item.days.length - 1];
    var lastX = x(parseDay(last.day));
    var lastY = y(last.close);
    parts.push('<text class="archive-chart-end" x="' + (lastX - 5).toFixed(1) + '" y="' + (lastY - 11).toFixed(1) + '" text-anchor="end">' + formatDayShort(last.day) + ' · ' + formatMoney(last.close) + '</text>');

    container.innerHTML = '<svg class="archive-chart-svg" viewBox="0 0 760 292" role="img" aria-hidden="true" focusable="false">' +
      '<g>' + parts.join('') + '</g></svg>';
    var svg = container.querySelector('svg');
    if (svg) {
      svg.removeAttribute('aria-hidden');
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', item.name + ': daily sell price, last stored value per UTC day, ' +
        formatDayLong(archive.window.start) + ' to ' + formatDayLong(archive.window.end) + '; ' +
        item.storedDays + ' of ' + archive.window.days + ' days stored; gaps are not interpolated.');
    }
  }

  function renderPulse() {
    var list = byId('archive-pulse-list');
    if (!list) return;
    var pulse = archive.marketPulse || [];
    if (!pulse.length) {
      list.innerHTML = '<li class="archive-loading">No recorded market pulse days in this window.</li>';
      setText('archive-pulse-sub', 'Daily median return of contributing items');
      setText('archive-pulse-foot', 'No stored market_index_daily rows in the window. Missing days are not filled.');
      return;
    }

    var maxAbs = 0;
    var minContributors = Infinity;
    var maxContributors = 0;
    var methods = [];
    pulse.forEach(function (row) {
      maxAbs = Math.max(maxAbs, Math.abs(row.dailyMedianReturn));
      minContributors = Math.min(minContributors, row.contributors);
      maxContributors = Math.max(maxContributors, row.contributors);
      if (methods.indexOf(row.methodVersion) === -1) methods.push(row.methodVersion);
    });
    if (maxAbs <= 0) maxAbs = 0.01;

    list.innerHTML = '';
    pulse.forEach(function (row) {
      var value = Number(row.dailyMedianReturn);
      var width = Math.min(50, Math.abs(value) / maxAbs * 50);
      var left = value < 0 ? 50 - width : 50;
      var li = document.createElement('li');
      li.className = 'archive-pulse-row';

      var date = document.createElement('span');
      date.className = 'archive-pulse-date';
      date.appendChild(document.createTextNode(formatDayShort(row.day)));
      var small = document.createElement('small');
      small.textContent = formatNumber(row.contributors) + ' contributors';
      date.appendChild(small);

      var track = document.createElement('span');
      track.className = 'archive-pulse-bar-track';
      track.setAttribute('aria-hidden', 'true');
      var bar = document.createElement('span');
      bar.className = 'archive-pulse-bar' + (value < 0 ? ' is-negative' : '');
      bar.style.left = left.toFixed(2) + '%';
      bar.style.width = width.toFixed(2) + '%';
      bar.title = formatPercent(value);
      track.appendChild(bar);

      var val = document.createElement('span');
      val.className = 'archive-pulse-val';
      val.textContent = formatPercent(value);

      li.appendChild(date);
      li.appendChild(track);
      li.appendChild(val);
      list.appendChild(li);
    });

    var methodText = methods.map(function (method) { return 'method ' + method; }).join(', ');
    setText('archive-pulse-sub', 'Daily median return of contributing items · ' + methodText);
    var contributorText = minContributors === maxContributors
      ? formatNumber(minContributors) + ' contributors per day'
      : formatNumber(minContributors) + '–' + formatNumber(maxContributors) + ' contributors per day';
    setText('archive-pulse-foot',
      pulse.length + ' recorded ' + (pulse.length === 1 ? 'day' : 'days') + ' · ' + contributorText +
      '. Daily median return of contributing items; ' + methodText +
      '. Days without a record are gaps. This is a return, not an index level or a forecast.');
  }

  function showError(message) {
    setStatus(message, true);
    var chart = byId('archive-chart');
    if (chart) chart.innerHTML = '<p class="archive-loading">The archive could not be loaded from its static data file.</p>';
    var list = byId('archive-pulse-list');
    if (list) list.innerHTML = '<li class="archive-loading">Market pulse unavailable.</li>';
    var select = byId('archive-item');
    if (select) {
      select.disabled = true;
      select.innerHTML = '<option>Archive unavailable</option>';
    }
  }

  function chooseItem(items, wanted) {
    var byIdMap = Object.create(null);
    items.forEach(function (item) { byIdMap[String(item.id)] = item; });
    if (wanted !== null && Object.prototype.hasOwnProperty.call(byIdMap, wanted)) return byIdMap[wanted];
    for (var i = 0; i < items.length; i += 1) {
      if (items[i].name === 'Teak log') return items[i];
    }
    return items[0] || null;
  }

  function writeItemToUrl(id) {
    try {
      var url = new URL(window.location.href);
      url.searchParams.set('item', String(id));
      window.history.replaceState(null, '', url.toString());
    } catch (err) {
      // A file:// preview or an unusual browser may not allow history updates.
    }
  }

  function init(data) {
    if (!data || !data.window || !Array.isArray(data.items) || data.items.length === 0) {
      throw new Error('The archive data is empty or malformed.');
    }
    archive = data;
    var select = byId('archive-item');
    if (!select) return;

    var sorted = data.items.slice().sort(function (a, b) {
      return a.name.localeCompare(b.name, 'en') || a.id - b.id;
    });
    select.innerHTML = '';
    sorted.forEach(function (item) {
      var option = document.createElement('option');
      option.value = String(item.id);
      option.textContent = item.name;
      select.appendChild(option);
    });
    select.disabled = false;

    var params = new URLSearchParams(window.location.search);
    var chosen = chooseItem(sorted, params.get('item'));
    if (!chosen) throw new Error('No archive item is available.');

    select.addEventListener('change', function () {
      var next = chooseItem(sorted, select.value);
      if (!next) return;
      renderQuote(next);
      renderChart(next);
      writeItemToUrl(next.id);
    });

    renderPulse();
    renderQuote(chosen);
    renderChart(chosen);
    select.value = String(chosen.id);
  }

  function load() {
    if (!window.fetch) {
      showError('This browser cannot load the static archive data file.');
      return;
    }
    fetch(DATA_URL)
      .then(function (response) {
        if (!response.ok) throw new Error('Archive data request failed with ' + response.status);
        return response.json();
      })
      .then(function (data) {
        init(data);
      })
      .catch(function () {
        showError('The archive data could not be loaded. Its static file may be unavailable.');
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', load);
  } else {
    load();
  }
})();
