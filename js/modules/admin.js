/**
 * Roles & access — the model, made visible.
 *
 * Normally this matrix lives in a seed file nobody reads, and the answer to
 * "can the warehouse see margin?" is found by grepping. Putting it on a screen
 * is worth it twice over: an administrator can answer the question, and a
 * reviewer can see that the application has exactly one source for it.
 *
 * Everything here is rendered from the contract. There is no second list of
 * roles, no hard-coded column headers, and no hand-written description of who
 * can do what — if it disagreed with the running system, the screen would be
 * the thing that was wrong.
 */

import { CAPABILITIES } from '../contract/capabilities.js';
import { ROLES, ROLE_IDS, effectiveCapabilities } from '../contract/roles.js';
import { FIELD_CAPABILITY } from '../contract/masking.js';
import { NAV } from '../contract/nav.js';
import { t, raw, esc } from '../lib/dom.js';
import { pill } from '../lib/table.js';

const GROUPS = [
  { label: 'Screens', test: (c) => c.startsWith('view:') },
  { label: 'Actions', test: (c) => !c.startsWith('view:') && !c.startsWith('field:') },
  { label: 'Fields', test: (c) => c.startsWith('field:') },
];

export async function render(root, { session }) {
  const caps = Object.fromEntries(ROLE_IDS.map((r) => [r, effectiveCapabilities({ role: r })]));

  const header = ROLE_IDS.map((r) => `<th>${esc(ROLES[r].label)}</th>`).join('');

  const body = GROUPS.map((group) => {
    const members = CAPABILITIES.filter(group.test);
    const head = `<tr class="group-head"><th>${esc(group.label)}</th>
      <td colspan="${ROLE_IDS.length}"></td></tr>`;
    const rows = members.map((cap) => {
      const cells = ROLE_IDS
        .map((r) => `<td class="${caps[r].has(cap) ? 'yes' : 'no'}">${caps[r].has(cap) ? '●' : '·'}</td>`)
        .join('');
      return `<tr><th style="text-align:left;font-weight:500;text-transform:none;letter-spacing:0">
        <span class="mono">${esc(cap)}</span>${describe(cap)}</th>${cells}</tr>`;
    });
    return head + rows.join('');
  }).join('');

  const fieldRows = Object.entries(
    Object.entries(FIELD_CAPABILITY).reduce((acc, [field, cap]) => {
      (acc[cap] ??= []).push(field);
      return acc;
    }, {}),
  ).map(([cap, fields]) => t`
    <tr>
      <td class="mono">${cap}</td>
      <td>${raw(fields.map((f) => `<span class="pill">${esc(f)}</span>`).join(' '))}</td>
      <td>${raw(session.can(cap) ? pill('visible to you', 'ok').value : pill('masked for you', 'bad').value)}</td>
    </tr>`);

  root.innerHTML = t`
    <div class="page-head">
      <div>
        <h1>Roles &amp; access</h1>
        <p class="sub">${CAPABILITIES.length} capabilities across ${ROLE_IDS.length}
          roles. This table is generated from the contract, not written out — there
          is no second list that could disagree with the running system.</p>
      </div>
    </div>

    <div class="card card--flush">
      <h2>Capability matrix</h2>
      <p class="hint">A role is nothing but a column of this table. No code in the
        application branches on a role name.</p>
      <div class="table-wrap"><table class="matrix">
        <thead><tr><th>Capability</th>${raw(header)}</tr></thead>
        <tbody>${raw(body)}</tbody>
      </table></div>
    </div>

    <div class="grid grid--2">
      <div class="card card--flush">
        <h2>Field masking registry</h2>
        <p class="hint">Which record fields each <span class="mono">field:*</span>
          capability unlocks. Masking removes the key from the record before a
          screen sees it, so a screen cannot render what it was never given.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>Capability</th><th>Fields</th><th>You</th></tr></thead>
          <tbody>${raw(fieldRows.join(''))}</tbody>
        </table></div>
      </div>

      <div class="card">
        <h2>Your effective access</h2>
        <p class="hint">Role <strong>${session.label}</strong> —
          ${session.capabilities.size} of ${CAPABILITIES.length} capabilities.</p>
        <p>${raw([...session.capabilities].sort()
            .map((c) => `<span class="pill pill--accent">${esc(c)}</span>`).join(' '))}</p>
        ${raw(session.maskedKeys.length ? t`
          <p class="hint" style="margin-top:12px">Fields removed from every record you
            receive:</p>
          <p>${raw(session.maskedKeys.map((k) => `<span class="pill">${esc(k)}</span>`).join(' '))}</p>` : '')}
      </div>
    </div>

    <div class="card">
      <h2>What this demo cannot show you</h2>
      <p class="hint">The mask runs in your browser here, because there is no server
        to run it in. That makes the role switcher a demonstration of the mechanism
        rather than a security boundary — anyone can open the console and read the
        store directly.</p>
      <p class="hint">The mechanism itself is unchanged by that. In the server
        version the same registry runs in the API's response serialiser, so the
        masked fields never reach the browser at all — which is the entire reason
        masking belongs on output rather than in the UI. The companion repository
        <span class="mono">rbac-field-masking</span> is that version, with tests
        asserting the bytes are absent from the HTTP response body.</p>
    </div>`;
}

function describe(cap) {
  const nav = NAV.find((n) => n.requires === cap);
  if (nav) return ` <span class="muted">— ${esc(nav.label)} screen</span>`;
  const notes = {
    'order:create': 'raise a sales order',
    'order:confirm': 'confirm an order',
    'doc:review': 'resolve document lines',
    'doc:post': 'commit a document to stock and the books',
    'stock:move': 'pick and receive',
    'field:cost': 'see what we paid',
    'field:margin': 'see what we made',
    'field:supplier': 'see who we buy from',
    'field:contact': 'see customer contact details',
  };
  return notes[cap] ? ` <span class="muted">— ${esc(notes[cap])}</span>` : '';
}
