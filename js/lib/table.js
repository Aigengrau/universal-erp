/**
 * Tables that disappear a column when the viewer cannot see its field.
 *
 * This is where masking becomes visible, and it needs no per-screen logic. A
 * column declares which record field it renders; if the masked record has no
 * such key, the column is not drawn. Screens therefore do not check
 * capabilities to decide their columns — they describe every column, and the
 * data decides.
 *
 * The practical consequence: a developer adding a screen cannot forget to hide
 * a sensitive column, because they never had the value in the first place.
 */

import { t, raw, esc } from './dom.js';

/**
 * @param {object[]} rows  already-masked records
 * @param {object[]} columns  { key, label, render?, align?, field?, hint? }
 *   `key`    the record field this column renders
 *   `field`  override, when the column renders a different field from its key
 *            (e.g. a computed margin column guarded by the `margin` field)
 *   `render` (row) => string, pre-escaped or wrapped in raw()
 */
export function table(rows, columns, { empty = 'Nothing here.', footer = null } = {}) {
  // A column survives if ANY row still carries its field — masking removes the
  // key entirely, so its absence across the board is the signal.
  const probe = rows[0];
  const visible = columns.filter((col) => {
    if (col.always) return true;
    const field = col.field ?? col.key;
    if (!field) return true;
    return probe == null || Object.prototype.hasOwnProperty.call(probe, field);
  });

  const hidden = columns.length - visible.length;

  if (!rows.length) {
    return t`<div class="empty">${empty}</div>`;
  }

  const head = visible
    .map((c) => `<th${c.align === 'right' ? ' class="r"' : ''}${c.hint ? ` title="${esc(c.hint)}"` : ''}>${esc(c.label)}</th>`)
    .join('');

  const body = rows
    .map((row) => {
      const cells = visible
        .map((c) => {
          const value = c.render ? c.render(row) : esc(row[c.key] ?? '—');
          const text = value && value.__raw ? value.value : value;
          return `<td${c.align === 'right' ? ' class="r"' : ''}>${text}</td>`;
        })
        .join('');
      return `<tr${row.id ? ` data-id="${esc(row.id)}"` : ''}>${cells}</tr>`;
    })
    .join('');

  const foot = footer ? `<tfoot>${footer(visible)}</tfoot>` : '';

  return t`
    <div class="table-wrap">
      <table>
        <thead><tr>${raw(head)}</tr></thead>
        <tbody>${raw(body)}</tbody>
        ${raw(foot)}
      </table>
    </div>
    ${raw(hidden ? maskedNote(hidden) : '')}
  `;
}

const maskedNote = (count) => `
  <p class="masked-note">
    <span class="lock">🔒</span>
    ${count} column${count === 1 ? '' : 's'} hidden for this role — the underlying
    field was removed from the record before this screen received it, not hidden here.
  </p>`;

/** A coloured pill. Used for statuses and confidence tiers. */
export const pill = (text, kind = '') =>
  raw(`<span class="pill${kind ? ` pill--${kind}` : ''}">${esc(text)}</span>`);

/** A small inline bar, 0–1. Communicates a score faster than a number does. */
export const bar = (value, kind = '') =>
  raw(`<span class="bar${kind ? ` bar--${kind}` : ''}" style="--v:${Math.max(0, Math.min(1, value || 0))}">
        <i></i></span>`);
