/**
 * Boot and routing.
 *
 * The routing rule that matters: every screen is resolved through the SAME
 * capability that reveals its menu entry (`guardFor`), so a screen reached by
 * typing its hash is refused exactly as it would be by not appearing in the
 * nav. A menu that hides a screen is not access control.
 */

import * as db from './db.js';
import * as seed from './seed.js';
import * as session from './lib/session.js';
import { ROLES, ROLE_IDS } from './contract/roles.js';
import { navFor, guardFor, landingFor } from './contract/nav.js';
import { $, h, clear, toast, t, raw, esc } from './lib/dom.js';

const SCREENS = {
  dashboard: () => import('./modules/dashboard.js'),
  orders: () => import('./modules/orders.js'),
  customers: () => import('./modules/customers.js'),
  products: () => import('./modules/products.js'),
  purchasing: () => import('./modules/purchasing.js'),
  intake: () => import('./modules/intake.js'),
  warehouse: () => import('./modules/warehouse.js'),
  ledger: () => import('./modules/ledger.js'),
  admin: () => import('./modules/admin.js'),
};

const main = () => $('#main');

/* ── Routing ────────────────────────────────────────────────────────────── */

function currentRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [screen, ...rest] = raw.split('/');
  return { screen: screen || null, params: rest };
}

async function render() {
  const s = session.get();
  let { screen, params } = currentRoute();

  if (!screen || !SCREENS[screen]) {
    const landing = landingFor(s.can);
    if (!landing) return renderNoAccess();
    location.replace(`#/${landing}`);
    return;
  }

  const required = guardFor(screen);
  if (required && !s.can(required)) {
    // Refused the same way whether you clicked or typed the URL.
    renderDenied(screen, required);
    renderNav();
    return;
  }

  renderNav();
  try {
    const mod = await SCREENS[screen]();
    clear(main());
    await mod.render(main(), { session: s, params, navigate });
    main().focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  } catch (err) {
    console.error(err);
    main().innerHTML = t`<div class="denied"><strong>That screen failed to load.</strong>
      <p>${String(err && err.message || err)}</p></div>`;
  }
}

const navigate = (hash) => { location.hash = hash.startsWith('#') ? hash : `#/${hash}`; };

function renderDenied(screen, capability) {
  const s = session.get();
  main().innerHTML = t`
    <div class="denied">
      <strong>Not available to the ${s.label} role.</strong>
      <p>This screen requires the capability <code>${capability}</code>, which
         ${s.label} does not hold. The refusal happens on the route — hiding the
         menu entry is presentation, not access control.</p>
      <p class="muted">Switch role in the header to see it. “Roles &amp; access”
         (as Owner) shows the full matrix.</p>
    </div>`;
}

function renderNoAccess() {
  main().innerHTML = t`<div class="denied"><strong>This role has no screens at all.</strong>
    <p>Pick another role in the header.</p></div>`;
}

/* ── Chrome ─────────────────────────────────────────────────────────────── */

async function renderNav() {
  const s = session.get();
  const { screen } = currentRoute();
  const nav = $('#sidebar');
  clear(nav);

  // The review count is a capability-aware badge: a role that cannot see
  // intake is not told how much work is waiting on it.
  let reviewCount = 0;
  if (s.can('view:intake')) {
    const { summarise } = await import('./matcher.js');
    const { matchDocument } = await import('./matcher.js');
    const docs = await db.listRaw('documents');
    const products = await db.listRaw('products');
    reviewCount = docs
      .filter((d) => d.status !== 'posted')
      .reduce((n, d) => n + summarise(matchDocument(d, products)).needsReview, 0);
  }

  for (const item of navFor(s.can)) {
    const active = item.id === screen;
    const badge = item.badge === 'review' && reviewCount
      ? h('span', { class: 'count', text: String(reviewCount) })
      : null;
    nav.append(h('a', {
      href: `#/${item.id}`,
      'aria-current': active ? 'page' : null,
    },
      h('span', { class: 'ico', 'aria-hidden': 'true', text: item.icon }),
      h('span', { text: item.label }),
      badge,
    ));
  }

  nav.append(h('div', { class: 'sidebar__foot' },
    h('div', { text: `${s.capabilities.size} of 21 capabilities` }),
    h('div', { text: s.maskedGroups.length ? `${s.maskedGroups.length} field group(s) masked` : 'nothing masked' }),
  ));
}

function renderRoleBar() {
  const select = $('#role');
  clear(select);
  for (const id of ROLE_IDS) {
    select.append(h('option', { value: id, text: ROLES[id].label }));
  }
  select.value = session.get().role;
  select.addEventListener('change', () => {
    const next = session.setRole(select.value);
    toast(`Now viewing as ${next.label}`);
  });
}

function renderRoleNote() {
  const s = session.get();
  $('#role-blurb').textContent = s.blurb;
}

function renderConn() {
  const el = $('#conn');
  const update = () => {
    el.textContent = navigator.onLine ? 'local · no server' : 'offline · still working';
  };
  update();
  addEventListener('online', update);
  addEventListener('offline', update);
}

/* ── Start ──────────────────────────────────────────────────────────────── */

async function start() {
  session.init();

  await db.open();
  const fresh = await seed.seed();

  renderRoleBar();
  renderRoleNote();
  renderConn();

  session.onChange(() => {
    renderRoleNote();
    const s = session.get();
    const { screen } = currentRoute();
    const required = screen ? guardFor(screen) : null;
    // Switching to a role that cannot see the current screen lands on
    // something it can, rather than on a refusal.
    if (required && !s.can(required)) {
      const landing = landingFor(s.can);
      if (landing) { navigate(landing); return; }
    }
    render();
  });

  addEventListener('hashchange', render);

  $('#burger').addEventListener('click', (e) => {
    const open = $('#sidebar').classList.toggle('is-open');
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });
  $('#sidebar').addEventListener('click', (e) => {
    if (e.target.closest('a')) $('#sidebar').classList.remove('is-open');
  });

  $('#reset').addEventListener('click', async () => {
    if (!confirm('Restore the demo to its starting state? Anything you changed here is discarded.')) return;
    await seed.seed({ force: true });
    toast('Demo reset', 'ok');
    render();
  });

  $('#boot').hidden = true;
  $('#app').hidden = false;

  await render();
  if (fresh) toast('Demo data loaded', 'ok');

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {
      // Offline support is an enhancement; failing to register is not fatal.
    });
  }
}

start().catch((err) => {
  console.error(err);
  $('#boot').innerHTML = t`<div style="max-width:30rem;text-align:center">
    <p><strong>Could not start.</strong></p>
    <p class="muted">${String(err && err.message || err)}</p>
    <p class="muted">If this browser blocks site data, IndexedDB is unavailable
       and this app cannot store its demo data.</p></div>`;
});
