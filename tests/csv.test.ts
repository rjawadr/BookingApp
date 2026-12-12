import { describe, expect, it } from 'vitest';
import { auditChanges, humanizeAuditAction, humanizeAuditEntity, summarizeAudit } from '../shared/audit.ts';
import { toCsv } from '../src/lib/csv.ts';

describe('CSV export helpers', () => {
  it('builds RFC 4180 rows with CRLF separators', () => {
    const csv = toCsv(['Date', 'Orders'], [['2026-12-09', 4]]);
    expect(csv).toBe('Date,Orders\r\n2026-12-09,4');
  });

  it('quotes cells containing commas, quotes, or newlines', () => {
    const csv = toCsv(
      ['Name', 'Remarks'],
      [
        ['Al-Madina, Mart', 'He said "deliver late"'],
        ['Line break', 'first\nsecond'],
      ],
    );
    expect(csv).toBe(
      'Name,Remarks\r\n"Al-Madina, Mart","He said ""deliver late"""\r\nLine break,"first\nsecond"',
    );
  });

  it('renders nullish values as empty cells', () => {
    const csv = toCsv(['A', 'B', 'C'], [[null, undefined, '']]);
    expect(csv).toBe('A,B,C\r\n,,');
  });
});

describe('Audit log summaries', () => {
  it('summarizes order status changes with an optional note', () => {
    expect(summarizeAudit('ORDER_STATUS_CHANGED', { from: 'submitted', to: 'confirmed', note: null })).toBe(
      'Submitted → Confirmed',
    );
    expect(
      summarizeAudit('ORDER_STATUS_CHANGED', {
        from: 'confirmed',
        to: 'dispatched',
        note: 'Loaded on van 3',
      }),
    ).toBe('Confirmed → Dispatched · Loaded on van 3');
  });

  it('summarizes device revocation and user creation', () => {
    expect(summarizeAudit('DEVICES_REVOKED', { revokedCount: 2 })).toBe('2 phone(s) signed out');
    expect(summarizeAudit('USER_CREATED', { username: 'ali.raza', role: 'booker' })).toBe(
      'ali.raza (Booker)',
    );
  });

  it('summarizes updates by listing changed fields only', () => {
    expect(
      summarizeAudit('ITEM_UPDATED', {
        before: { name: 'Green Tea', listPrice: 340, active: true },
        after: { name: 'Green Tea Classic', listPrice: 360, active: true },
      }),
    ).toBe('Name: Green Tea → Green Tea Classic · List price: Rs. 340 → Rs. 360');

    expect(
      summarizeAudit('USER_UPDATED', {
        before: { name: 'Ali Raza', role: 'booker', active: true },
        after: { name: 'Ali Raza', role: 'booker', active: false, passwordReset: true },
      }),
    ).toBe('Status: Active → Inactive · Password: Reset');
  });

  it('summarizes settings changes from the after snapshot', () => {
    expect(
      summarizeAudit('SETTINGS_UPDATED', {
        after: { rateLimitDelta: 20, orderPrefix: 'GF', cutoffTime: '18:00' },
      }),
    ).toBe('Rate ±Rs.20 · Prefix GF · Cutoff 18:00');
  });

  it('returns an empty summary for unknown actions or malformed diffs', () => {
    expect(summarizeAudit('UNKNOWN_ACTION', { foo: 'bar' })).toBe('');
    expect(summarizeAudit('ORDER_STATUS_CHANGED', 'not-json')).toBe('');
    expect(summarizeAudit('ORDER_STATUS_CHANGED', {})).toBe('');
  });
});

describe('Audit change details', () => {
  it('shows only the changed item fields, not the full snapshots', () => {
    const changes = auditChanges('ITEM_UPDATED', {
      before: {
        name: 'Biscuit Family Box',
        sku: 'GF-BSC-12',
        barcode: '8961000100125',
        packLabel: '12 Packs Carton',
        listPrice: 580,
        active: true,
      },
      after: {
        name: 'Biscuit Family Box',
        sku: 'GF-BSC-12',
        barcode: '8961000100125',
        packLabel: '12 Packs Carton',
        listPrice: 580,
        active: false,
      },
    });

    expect(changes).toEqual([{ label: 'Status', before: 'Active', after: 'Inactive' }]);
  });

  it('formats price changes and order status notes', () => {
    expect(
      auditChanges('ITEM_UPDATED', {
        before: { listPrice: 580, active: true },
        after: { listPrice: 600, active: true },
      }),
    ).toEqual([{ label: 'List price', before: 'Rs. 580', after: 'Rs. 600' }]);

    expect(
      auditChanges('ORDER_STATUS_CHANGED', {
        from: 'confirmed',
        to: 'dispatched',
        note: 'Loaded on van 3',
      }),
    ).toEqual([
      { label: 'Status', before: 'Confirmed', after: 'Dispatched' },
      { label: 'Note', before: null, after: 'Loaded on van 3' },
    ]);
  });

  it('describes creates, revocations, and password resets as performed operations', () => {
    expect(
      auditChanges('USER_CREATED', {
        username: 'ali.raza',
        name: 'Ali Raza',
        role: 'booker',
        active: true,
      }),
    ).toEqual([
      { label: 'Name', before: null, after: 'Ali Raza' },
      { label: 'Username', before: null, after: 'ali.raza' },
      { label: 'Role', before: null, after: 'Booker' },
      { label: 'Status', before: null, after: 'Active' },
    ]);

    expect(auditChanges('DEVICES_REVOKED', { revokedCount: 2 })).toEqual([
      { label: 'Phones signed out', before: null, after: '2' },
    ]);

    expect(
      auditChanges('USER_UPDATED', {
        before: { name: 'Ali Raza', role: 'booker', active: true },
        after: { name: 'Ali Raza', active: true, passwordReset: true },
      }),
    ).toEqual([{ label: 'Password', before: null, after: 'Reset' }]);
  });

  it('filters unchanged settings and tolerates malformed diffs', () => {
    expect(
      auditChanges('SETTINGS_UPDATED', {
        before: { rateLimitDelta: 20, orderPrefix: 'GF', cutoffTime: '18:00' },
        after: { rateLimitDelta: 20, orderPrefix: 'GF', cutoffTime: '19:00' },
      }),
    ).toEqual([{ label: 'Cutoff', before: '18:00', after: '19:00' }]);

    expect(auditChanges('ITEM_UPDATED', 'not-json')).toEqual([]);
    expect(auditChanges('ORDER_STATUS_CHANGED', {})).toEqual([]);
  });

  it('uses plain-language labels for actions and record types', () => {
    expect(humanizeAuditAction('USER_CREATED')).toBe('Account created');
    expect(humanizeAuditAction('SOMETHING_NEW')).toBe('Something New');
    expect(humanizeAuditEntity('ORDER')).toBe('Order');
    expect(humanizeAuditEntity('USER')).toBe('Account');
  });
});
