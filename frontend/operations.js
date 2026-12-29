'use strict';
async function startOperations(view) {
  const $ = (id) => document.getElementById(id),
    h = escapeHtml;
  const role = currentUser.role,
    admin = role === 'admin',
    operator = admin || role === 'collection_staff',
    centre = role === 'centre';
  const tabs = [],
    sections = [...view.children];
  const tab = (name, ...nodes) => tabs.push({ name, nodes });
  if (centre) {
    tab('Meal request', $('demand'), sections[0]);
    tab('Offers', sections[1], sections[2]);
  } else if (role === 'canteen_staff') {
    tab('New batch', sections[0]);
    tab('NGO demand', $('demand'));
    tab('My records', sections[1], sections[2]);
  } else {
    tab('Fleet dispatch', $('dispatch'), ...(!admin ? sections : []));
    if (admin) {
      tab('Compare plans', $('compare'));
      tab('NGO demand', $('demand'));
      tab('Impact', sections[0], sections[1]);
      tab('Donations', sections[2]);
      tab('Network', sections[3], sections[4]);
    }
  }
  tab('Directions', $('logistics-panel'));
  let mapStarted = false,
    active,
    dispatchData,
    loadedDay,
    editing = false,
    timer,
    requestId = 0,
    rendered = null;
  const nav = $('dashboard-nav');
  $('dashboard-subtitle').textContent = {
    centre: 'Set today’s needs and review matching offers.',
    canteen_staff: 'Share surplus meals and check where they go.',
    collection_staff: 'Coordinate pickups and confirm each delivery.',
    admin: 'Coordinate the fleet and compare redistribution plans.',
  }[role];
  function toast(message) {
    clearTimeout(timer);
    $('toast').textContent = message;
    $('toast').classList.remove('hidden');
    timer = setTimeout(() => $('toast').classList.add('hidden'), 4800);
  }
  function error(err) {
    if (err.status === 401) location.href = 'login.html';
    else showAlert($('global-alert'), 'error', err.message);
  }
  function showPlan(force = false) {
    if (!operator || !dispatchData || (!force && rendered === active)) return;
    const { plan, comparison, overdue } = dispatchData;
    if (active === 'Compare plans') {
      if (!comparison.optimized.metrics.supply) {
        $('live-results').cleanup?.();
        $('live-results').innerHTML =
          '<div class="empty-map">No active supply. Submit a batch or <a href="lab.html">open the sample simulation ↗</a></div>';
      } else studio.comparison($('live-results'), comparison);
    } else if (active === 'Fleet dispatch') {
      const issues = [
        ...plan.issues.map(
          (i) =>
            'No feasible trip for #' +
            i.donation +
            ' · ' +
            h(i.food) +
            ' (' +
            i.meals +
            ' meals). Check fleet and deadline.',
        ),
        ...overdue.map(
          (i) =>
            'Expired #' +
            i.donation +
            ' · ' +
            h(i.food) +
            '. Stop distribution and contact the administrator.',
        ),
      ];
      $('issues').innerHTML = issues.map((m) => '<div class="alert alert-error">' + m + '</div>').join('');
      if (plan.routes.length) studio.routes($('trips'), plan);
      else {
        $('trips').cleanup?.();
        $('trips').innerHTML =
          '<div class="empty-map"><b>No active routes</b><p>Accepted, feasible pickups will appear here.</p><a class="btn btn-secondary" href="lab.html">Explore sample routes ↗</a></div>';
      }
    }
    rendered = active;
  }
  function select(t) {
    tabs.forEach((p) => {
      p.nodes.forEach((n) => (n.hidden = p !== t));
      p.button.setAttribute('aria-pressed', p === t);
    });
    if (t.name !== active) {
      $('trips').cleanup?.();
      $('live-results').cleanup?.();
      hideAlert($('global-alert'));
    }
    active = t.name;
    if (active === 'Directions' && !mapStarted) {
      mapStarted = true;
      initLogisticsMap().catch(error);
    } else if (active === 'Directions') $('map-refresh').click();
    showPlan();
  }
  for (const t of tabs) {
    const btn = document.createElement('button');
    btn.textContent = t.name;
    btn.onclick = () => select(t);
    t.button = btn;
    nav.append(btn);
  }
  select(tabs[0]);
  function fleet(data) {
    dispatchData = data;
    if (!$('fleet').contains(document.activeElement) || !document.activeElement.matches('input')) {
      $('fleet').innerHTML = data.fleet
        .map((v) => {
          const r = data.plan.routes.find((r) => r.id === v.id);
          return `<div class="card vehicle"><div class="section-header"><strong>${h(v.name)}</strong>
          <span class="badge ${v.active ? 'badge-active' : 'badge-inactive'}">${!v.active ? 'Offline' : r ? 'Assigned' : 'Ready'}</span></div>
          <p>${r ? r.stops.length + ' stops · ' + r.distance + ' km · ' + r.minutes + ' min' : 'Capacity · ' + v.capacity + ' meals'}</p>
          <div class="inline-actions"><button class="btn btn-sm btn-secondary" data-van="${v.id}" data-toggle="yes">${v.active ? 'Take offline' : 'Bring online'}</button>
          ${admin ? `<label><input aria-label="${h(v.name)} capacity" type="number" value="${v.capacity}" min="1" max="1000"> meals</label><button class="btn btn-sm btn-secondary" data-van="${v.id}">Save</button>` : ''}</div></div>`;
        })
        .join('');
    }
    showPlan(true);
  }
  $('fleet').onclick = async (e) => {
    const btn = e.target.closest('[data-van]');
    if (!btn) return;
    const v = dispatchData.fleet.find((v) => v.id === +btn.dataset.van);
    const body = btn.dataset.toggle
      ? { active: !v.active }
      : { active: !!v.active, capacity: +btn.parentNode.querySelector('input').value };
    btn.disabled = true;
    try {
      const result = await apiFetch('/planning/vehicles/' + v.id, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      toast(result.message);
      await reload();
    } catch (err) {
      error(err);
    } finally {
      btn.disabled = false;
    }
  };
  const istTime = (iso) => new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(11, 16);
  function needs(data) {
    const own = data.items[0];
    if (!centre && own) loadedDay = own.day;
    if (centre && own) {
      $('request-box').hidden = false;
      if (!editing || loadedDay !== own.day) {
        loadedDay = own.day;
        $('beneficiaries').value = own.beneficiaries ?? '';
        $('preference').value = own.preference;
        $('urgency').value = own.urgency === 'standby' ? 'normal' : own.urgency;
        $('cutoff').value = own.until ? istTime(own.until) : '23:59';
      }
    }
    $('needs').innerHTML = data.items
      .map(
        (c) => `<article class="card need">
      <span class="badge ${c.urgency === 'critical' ? 'badge-inactive' : c.urgency === 'high' ? 'badge-pending' : 'badge-active'}">${h(c.urgency)}</span>
      <h3>${h(c.name)}</h3>
      <strong>${c.deadline <= 0 ? 0 : c.meals}</strong> meals open
      <p>${c.beneficiaries === null ? 'No request today' : c.committed + ' accepted of ' + c.beneficiaries + ' requested'} · ${c.capacity} capacity</p>
      <small>${h(c.preference)}${c.until ? ' · ' + istTime(c.until) + ' IST' : ''}${c.deadline <= 0 ? ' · Closed' : ''}</small>
      </article>`,
      )
      .join('');
  }
  $('request-form').oninput = () => (editing = true);
  $('request-form').onsubmit = async (e) => {
    e.preventDefault();
    hideAlert($('global-alert'));
    const body = {
      beneficiaries: +$('beneficiaries').value,
      preference: $('preference').value,
      urgency: $('urgency').value,
      deadline: loadedDay + 'T' + $('cutoff').value + ':00+05:30',
    };
    try {
      const result = await apiFetch('/planning/demand', { method: 'PUT', body: JSON.stringify(body) });
      editing = false;
      toast(result.message);
      await reload();
    } catch (err) {
      error(err);
    }
  };
  function countdown() {
    const offerTab = tabs.find((t) => t.name === 'Offers');
    if (offerTab) {
      const n = document.querySelectorAll('#centre-pending-body [data-action=accept]:not(:disabled)').length;
      offerTab.button.textContent = n ? 'Offers (' + n + ')' : 'Offers';
    }
    const soon = new Set(),
      expired = new Set();
    for (const el of view.querySelectorAll('[data-due]')) {
      const s = Math.ceil((+el.dataset.due - Date.now()) / 1000),
        m = Math.floor(s / 60);
      el.className = 'deadline ' + (s <= 0 ? 'expired' : s <= 3600 ? 'urgent' : '');
      el.textContent =
        s <= 0
          ? 'Window closed'
          : m >= 60
            ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm left'
            : m + 'm ' + String(s % 60).padStart(2, '0') + 's left';
      if (s <= 0) {
        el.closest('tr')
          ?.querySelectorAll('[data-action="accept"],[data-next]')
          .forEach((btn) => (btn.disabled = true));
      }
      if (s <= 3600 && (!el.closest('#canteen-surplus-body') || s > 0))
        (s <= 0 ? expired : soon).add(el.dataset.batch);
    }
    const messages = [];
    if (soon.size)
      messages.push(soon.size + (soon.size === 1 ? ' batch' : ' batches') + ' due within an hour');
    if (expired.size) messages.push(expired.size + ' past deadline. Stop distribution and review.');
    const msg = messages.join(' · ');
    if ($('urgent').textContent !== msg) $('urgent').textContent = msg;
    $('urgent').className = msg ? 'alert ' + (expired.size ? 'alert-error' : 'alert-warning') : 'hidden';
  }
  async function reload(initial = false) {
    const id = ++requestId;
    try {
      const [dispatch, requests] = await Promise.all([
        operator ? apiFetch('/planning/dispatch') : null,
        role !== 'collection_staff' ? apiFetch('/planning/demand') : null,
        initial ? null : refreshRole(),
      ]);
      if (id !== requestId) return;
      if (dispatch) fleet(dispatch);
      if (requests) needs(requests);
      countdown();
    } catch (err) {
      error(err);
    }
  }
  $('reload-plan').onclick = () => reload();
  const notices = {
    fleet: 'Fleet availability changed. Routes recalculated.',
    demand: 'Centre demand updated. Offers recalculated.',
    surplus: 'New surplus logged. Check your offers.',
    rejected: 'Offer declined. Remaining meals reconsidered.',
    accepted: 'Donation accepted. Dispatch updated.',
    pickup: 'Pickup status changed.',
    plan: 'Network plan updated.',
  };
  let connected = false,
    debounce;
  if (window.io) {
    const socket = io();
    const offline = () => {
      connected = false;
      $('sync').textContent = 'Polling';
    };
    socket.on('connect', () => {
      connected = true;
      $('sync').textContent = '● Live';
      reload();
    });
    socket.on('disconnect', offline);
    socket.on('connect_error', offline);
    socket.on('change', (topic) => {
      if (!notices[topic]) return;
      toast(notices[topic]);
      clearTimeout(debounce);
      debounce = setTimeout(() => reload(), 160);
    });
  } else $('sync').textContent = 'Polling';
  setInterval(() => {
    if (!connected) reload();
  }, 15000);
  // A deadline or an IST day change can occur without a database write.
  setInterval(() => {
    if (!connected || document.hidden) return;
    const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const due = [...view.querySelectorAll('[data-due]')].some(
      (el) => Math.abs(+el.dataset.due - Date.now()) < 65000,
    );
    if (due || (loadedDay && loadedDay !== day)) reload();
  }, 60000);
  setInterval(countdown, 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) reload();
  });
  await reload(true);
}
