'use strict';
const studio = (() => {
  const h = escapeHtml;
  const colors = ['#087654', '#c84d21', '#6556bd'];
  const color = (id) => colors[(id - 1) % colors.length];
  const coords = (p) => [p.latitude, p.longitude];
  const labels = ['Meals scheduled', 'Unplanned share', 'Total distance', 'Last delivery'];
  const units = ['', '%', ' km', ' min'];
  const keys = ['meals', 'waste', 'km', 'minutes'];
  const icon = (html, css, size) =>
    L.divIcon({ html, className: css, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  function routes(root, plan) {
    root.cleanup?.();
    if (!plan.routes.length) {
      root.innerHTML =
        '<div class="empty-map">No feasible trips in this plan. Check availability, capacity and delivery windows.</div>';
      return;
    }
    root.innerHTML = `<div class="route-grid"><div class="map-shell">
      <div class="fleet-map" aria-label="Simulated vehicle routes"></div>
      <div class="player">
        <button class="btn btn-primary btn-sm play">▶︎ Play</button>
        <input type="range" min="0" step="0.1" max="${plan.metrics.minutes}" value="0" aria-label="Simulated minute">
        <output>0 min</output><button class="reset rewind" aria-label="Restart simulation">↺</button>
      </div></div>
      <div class="itinerary"><div class="section-header"><b>Vehicle routes</b><small>${plan.routes.length} in use</small></div>
        ${plan.routes
          .map(
            (r) => `<details class="van" style="--van:${color(r.id)}" ${r === plan.routes[0] ? 'open' : ''}>
        <summary><span class="van-id">${h(r.name)}</span><small>${r.distance} km · ${r.minutes} min</small></summary>
        <div class="van-info">Peak load ${r.peak} / ${r.capacity} meals · ${r.stops.length} stops</div>
        <ol>${r.stops
          .map(
            (
              s,
              i,
            ) => `<li data-stop="${r.id}-${i}"><button><strong>${h(s.point.name)}</strong><small>+${Math.ceil(s.eta)}m</small></button>
        <small>${s.kind === 'pickup' ? 'Pick up' : 'Deliver'} ${s.meals} · ${h(s.food)} ${s.donation ? '#' + s.donation : ''}</small></li>`,
          )
          .join('')}</ol>
        </details>`,
          )
          .join('')}
      </div></div><p class="fine">Simulated positions · H = hub · K = kitchen · C = centre · Straight-line estimates at 30 km/h with 2 min per stop. Playback never updates delivery status.</p>`;
    const el = (sel) => root.querySelector(sel);
    const map = L.map(el('.fleet-map'), {
      scrollWheelZoom: false,
      zoomAnimation: false,
      zoomSnap: 0.25,
      attributionControl: true,
    });
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    L.control.layers({}, { 'Street map': tiles }, { collapsed: false, position: 'topright' }).addTo(map);
    const bounds = [],
      points = new Map(),
      markers = [];
    const atStart = new Map();
    let loaded = false;
    tiles.on('tileload', () => {
      loaded = true;
    });
    tiles.on('load', () => {
      queueMicrotask(() => { if (!loaded && map.hasLayer(tiles)) map.removeLayer(tiles); });
    });
    function pin(p, type) {
      const key = coords(p).join(',');
      if (points.has(key)) return points.get(key);
      const marker = L.marker(coords(p), { icon: icon(type, 'pin pin-' + type, 25), title: p.name }).addTo(
        map,
      );
      marker.bindTooltip(h(p.name), { direction: 'top', offset: [0, -10] });
      points.set(key, marker);
      return marker;
    }
    for (const r of plan.routes) {
      const path = [r.start, ...r.stops.map((s) => s.point)].map(coords);
      bounds.push(...path);
      L.polyline(path, { weight: 9, color: 'white', opacity: 0.9 }).addTo(map);
      L.polyline(path, { weight: 5, color: color(r.id), opacity: 0.93 })
        .addTo(map)
        .bindTooltip(h(r.name));
      pin(r.start, 'H');
      r.stops.forEach((s, i) => {
        const marker = pin(s.point, s.kind === 'pickup' ? 'K' : 'C');
        el('[data-stop="' + r.id + '-' + i + '"] button').onclick = () => {
          map.panTo(coords(s.point));
          marker.openTooltip();
        };
      });
      const key = path[0].join(',');
      const index = atStart.get(key) || 0;
      atStart.set(key, index + 1);
      const count = plan.routes.filter((other) => coords(other.start).join(',') === key).length;
      const offset = 'translate(' + (index - (count - 1) / 2) * 28 + 'px,-22px)';
      const vanIcon = icon(`<b style="background:${color(r.id)}">${r.id}</b>`, 'van-pin', 31);
      const van = L.marker(path[0], { icon: vanIcon, zIndexOffset: 900 }).addTo(map);
      van.bindTooltip(h(r.name) + ' · simulated');
      markers.push({ r, van, path, offset });
    }
    const fit = () => {
      map.invalidateSize();
      map.fitBounds(bounds, { padding: [45, 48], maxZoom: 14, animate: false });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el('.fleet-map'));
    let frame = 0,
      last = 0,
      time = 0;
    const slider = el('input[type=range]'),
      play = el('.play'),
      end = plan.metrics.minutes;
    function paint(t) {
      time = Math.min(end, t);
      slider.value = time;
      el('output').textContent = Math.floor(time) + ' min';
      for (const { r, van, path, offset } of markers) {
        van.getElement().firstChild.style.transform = time > 0 ? '' : offset;
        const i = r.stops.findIndex((s) => s.eta > time);
        if (i < 0) {
          van.setLatLng(path.at(-1));
          continue;
        }
        const from = i ? r.stops[i - 1].eta : 0;
        const pct = Math.min(1, (time - from) / Math.max(0.01, r.stops[i].eta - from - 2));
        van.setLatLng(path[i].map((v, j) => v + pct * (path[i + 1][j] - v)));
      }
    }
    paint(0);
    function pause() {
      cancelAnimationFrame(frame);
      frame = 0;
      play.textContent = time >= end ? '▶︎ Replay' : '▶︎ Play';
    }
    function tick(t) {
      paint(time + (t - last) / 850);
      last = t;
      if (time < end) frame = requestAnimationFrame(tick);
      else pause();
    }
    play.onclick = () => {
      if (frame) return pause();
      if (time >= end) paint(0);
      last = performance.now();
      frame = requestAnimationFrame(tick);
      play.textContent = 'Ⅱ Pause';
    };
    slider.oninput = () => {
      paint(+slider.value);
      pause();
    };
    el('.rewind').onclick = () => {
      paint(0);
      pause();
    };
    root.cleanup = () => {
      pause();
      observer.disconnect();
      map.remove();
      root.cleanup = null;
    };
  }
  function inputs(input) {
    return `<details class="card sample-inputs"><summary>Inspect inputs and constraints</summary>
    <div class="grid grid-2"><div><h3>Available batches</h3>
    ${input.foods.map((f) => `<p><b>${h(f.name)} · ${f.meals} meals</b><br>${h(f.from.name)} · ${h(f.diet)} · ${Math.floor(f.deadline)} min</p>`).join('') || 'No open batches.'}</div>
    <div><h3>Centres</h3>${input.centres.map((c) => `<p><b>${h(c.name)} · ${c.deadline > 0 ? c.meals : 0} meals</b><br>${h(c.preference)} · ${h(c.urgency)}${c.deadline <= 0 ? ' · closed' : ''}</p>`).join('')}</div></div>
    <p>Fleet · ${input.fleet.map((v) => h(v.name) + ' (' + (v.active ? v.capacity + ' meals' : 'offline') + ')').join(' · ')}</p>
    ${input.fixed?.length ? `<p>${input.fixed.length} accepted bookings reserved in both plans.</p>` : ''}</details>`;
  }
  function comparison(root, data) {
    root.cleanup?.();
    const { input, baseline, optimized } = data,
      a = baseline.metrics,
      b = optimized.metrics;
    const delta = b.meals - a.meals;
    const diff = delta > 0 ? '+' + delta : String(delta);
    root.innerHTML = `<div class="scoreboard">
      <div class="score"><small>Optimized plan</small><div>${b.meals}<span> / ${b.supply}</span></div>
        <p>meals scheduled on time</p><b>${diff} meals vs nearest-first</b></div>
      <div class="metric-panel"><div class="compare-row compare-head"><span>Projected results</span><span>Nearest-first</span><span>Optimized</span></div>
        ${keys
          .map(
            (key, i) => `<button data-index="${i}" class="compare-row" aria-pressed="${i === 0}">
          <span>${labels[i]}</span><span>${a[key]}${units[i]}</span><strong>${b[key]}${units[i]}</strong></button>`,
          )
          .join('')}</div>
      <div class="graph"><div class="chart-box"><canvas role="img" aria-label="Comparison of selected metric"></canvas></div></div>
    </div>
    <div class="section-header route-title"><div><h2>Dispatch map</h2><small>Choose a plan and press play</small></div>
    <div class="switch"><button data-plan="baseline">Nearest-first</button><button data-plan="optimized" aria-pressed="true">Optimized</button></div></div>
    <div class="map-view"></div>
    <details class="card allocations"><summary>Meal assignments</summary><div class="table-wrap"></div></details>
    ${inputs(input)}
    <p class="fine">Both plans use the same supply, fleet and deadlines. Unplanned share is the percentage of available meals left without a route. These estimates are separate from confirmed deliveries.</p>`;
    const mapView = root.querySelector('.map-view');
    let chart;
    function graph(i) {
      const k = keys[i];
      root
        .querySelectorAll('[data-index]')
        .forEach((el) => el.setAttribute('aria-pressed', +el.dataset.index === i));
      chart?.destroy();
      chart = new Chart(root.querySelector('canvas'), {
        type: 'bar',
        data: {
          labels: ['Nearest-first', 'Optimized'],
          datasets: [
            {
              label: labels[i],
              data: [a[k], b[k]],
              backgroundColor: ['#fdae72', '#198360'],
              borderRadius: 7,
              maxBarThickness: 56,
            },
          ],
        },
        options: {
          maintainAspectRatio: false,
          animation: { duration: 260 },
          plugins: {
            legend: { display: false },
            title: { display: true, text: labels[i] + (units[i] ? ' (' + units[i].trim() + ')' : '') },
          },
          scales: {
            x: { grid: { display: false } },
            y: { beginAtZero: true, suggestedMax: k === 'waste' ? 100 : 1 },
          },
        },
      });
    }
    function show(key) {
      root
        .querySelectorAll('[data-plan]')
        .forEach((el) => el.setAttribute('aria-pressed', el.dataset.plan === key));
      const plan = data[key];
      routes(mapView, plan);
      root.querySelector('.allocations .table-wrap').innerHTML =
        `<table><thead><tr><th>Dish</th><th>From</th><th>To</th><th>Meals</th><th>Vehicle</th><th>Stage</th></tr></thead><tbody>
      ${plan.assignments.map((a) => `<tr><td>${h(a.food)}</td><td>${h(a.from)}</td><td>${h(a.to)}</td><td>${a.meals}</td><td>Van 0${a.vehicle}</td><td>${h(a.status)}</td></tr>`).join('') || '<tr><td colspan="6">No assignments.</td></tr>'}
      </tbody></table>`;
    }
    root.querySelectorAll('[data-index]').forEach((el) => (el.onclick = () => graph(+el.dataset.index)));
    root.querySelectorAll('[data-plan]').forEach((el) => (el.onclick = () => show(el.dataset.plan)));
    root.cleanup = () => {
      mapView.cleanup?.();
      chart?.destroy();
    };
    graph(0);
    show('optimized');
  }
  return { comparison, routes };
})();
if (document.body.dataset.page === 'lab') {
  const form = document.getElementById('scenario'),
    statusEl = document.getElementById('lab-status');
  let runId = 0;
  const display = () =>
    form.querySelectorAll('output').forEach((out) => {
      const id = out.getAttribute('for');
      out.value = form.elements[id].value + (id === 'window' ? ' min' : ' meals');
    });
  async function run() {
    const id = ++runId;
    display();
    statusEl.textContent = 'Computing both plans…';
    try {
      const result = await apiFetch('/planning/lab?' + new URLSearchParams(new FormData(form)));
      if (id !== runId) return;
      studio.comparison(document.getElementById('results'), result);
      statusEl.textContent = '';
    } catch (err) {
      statusEl.textContent = err.message + ' Run the comparison again.';
    }
  }
  form.oninput = () => {
    runId++;
    display();
    statusEl.textContent = 'Inputs changed. Run both plans to update the results.';
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    run();
  };
  form.onreset = () => setTimeout(run, 0);
  run();
}
