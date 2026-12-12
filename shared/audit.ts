type Dict = Record<string, unknown>;

/** One field-level change extracted from an audit log diff. */
export interface AuditChange {
  label: string;
  before: string | null;
  after: string | null;
}

function asDict(value: unknown): Dict | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Dict;
}

function parseDiff(diff: unknown): Dict | null {
  let parsed = diff;
  if (typeof diff === 'string') {
    try {
      parsed = JSON.parse(diff);
    } catch {
      return null;
    }
  }
  return asDict(parsed);
}

function text(value: unknown): string | null {
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

/** Human-readable label for an audit action code. */
export function humanizeAuditAction(action: string): string {
  const labels: Record<string, string> = {
    ORDER_CREATED: 'Order created',
    ORDER_STATUS_CHANGED: 'Order status changed',
    ORDER_UPDATED: 'Order updated',
    ORDER_DISPATCHER_ASSIGNED: 'Dispatcher assigned',
    DEVICES_REVOKED: 'Phones signed out',
    USER_LOGIN: 'Signed in',
    USER_CREATED: 'Account created',
    USER_UPDATED: 'Account updated',
    ITEM_CREATED: 'Item added',
    ITEM_UPDATED: 'Item updated',
    SETTINGS_UPDATED: 'Settings updated',
  };
  if (labels[action]) return labels[action];
  return action
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ');
}

/** Human-readable label for the kind of record an audit entry belongs to. */
export function humanizeAuditEntity(entity: string): string {
  const labels: Record<string, string> = {
    ORDER: 'Order',
    USER: 'Account',
    ITEM: 'Item',
    SETTINGS: 'Settings',
  };
  if (labels[entity]) return labels[entity];
  return entity
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ');
}

function titleCase(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function statusLabel(value: string): string {
  return value.split('_').filter(Boolean).map(titleCase).join(' ');
}

function changeSummary(change: AuditChange): string {
  if (change.before !== null) {
    return `${change.label}: ${change.before} → ${change.after ?? '—'}`;
  }
  return `${change.label}: ${change.after ?? '—'}`;
}

/** Human-readable one-line summary for an audit log row. */
export function summarizeAudit(action: string, diff: unknown): string {
  const data = parseDiff(diff);
  if (!data) return '';

  switch (action) {
    case 'ORDER_CREATED': {
      const orderNo = text(data.orderNo);
      const total = text(data.grandTotal);
      const customer = text(data.customerName);
      return [orderNo, customer, total ? `Rs. ${total}` : ''].filter(Boolean).join(' · ');
    }
    case 'ORDER_STATUS_CHANGED': {
      const from = text(data.from);
      const to = text(data.to);
      const note = text(data.note);
      return [from && to ? `${statusLabel(from)} → ${statusLabel(to)}` : '', note].filter(Boolean).join(' · ');
    }
    case 'ORDER_DISPATCHER_ASSIGNED': {
      const after = asDict(data.after);
      const name = after ? text(after.dispatcherName) : null;
      return name ? `Assigned to ${name}` : 'Dispatcher removed';
    }
    case 'ORDER_UPDATED': {
      const before = asDict(data.before);
      const after = asDict(data.after);
      if (!before || !after) return '';
      return objectChanges(before, after, [
        'customerName',
        'deliveryDate',
        'paymentMethod',
        'remarks',
        'deliveryAddress',
        'contactPhone',
        'deliveryNotes',
        'codAmount',
        'grandTotal',
      ])
        .map(changeSummary)
        .join(' · ');
    }
    case 'DEVICES_REVOKED':
      return `${text(data.revokedCount) ?? '0'} phone(s) signed out`;
    case 'USER_LOGIN': {
      const username = text(data.username);
      const role = text(data.role);
      return [username, role ? `(${titleCase(role)})` : ''].filter(Boolean).join(' ');
    }
    case 'USER_CREATED': {
      const username = text(data.username);
      const role = text(data.role);
      const active = data.active === false ? 'inactive' : null;
      return [username, role ? `(${titleCase(role)})` : '', active].filter(Boolean).join(' ');
    }
    case 'USER_UPDATED': {
      const before = asDict(data.before);
      const after = asDict(data.after);
      if (!before || !after) return '';
      const parts = objectChanges(before, after, ['name', 'role', 'active']).map(changeSummary);
      if (after.passwordReset) parts.push('Password: Reset');
      return parts.join(' · ');
    }
    case 'SETTINGS_UPDATED': {
      const after = asDict(data.after);
      if (!after) return '';
      return [
        `Rate ±Rs.${text(after.rateLimitDelta) ?? '—'}`,
        `Prefix ${text(after.orderPrefix) ?? '—'}`,
        `Cutoff ${text(after.cutoffTime) ?? '—'}`,
      ].join(' · ');
    }
    case 'ITEM_CREATED': {
      const name = text(data.name);
      const sku = text(data.sku);
      const price = text(data.listPrice);
      return [name, sku ? `(${sku})` : '', price ? `Rs. ${price}` : ''].filter(Boolean).join(' · ');
    }
    case 'ITEM_UPDATED': {
      const before = asDict(data.before);
      const after = asDict(data.after);
      if (!before || !after) return '';
      return objectChanges(before, after, ['name', 'sku', 'barcode', 'packLabel', 'listPrice', 'active'])
        .map(changeSummary)
        .join(' · ');
    }
    default:
      return '';
  }
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  username: 'Username',
  role: 'Role',
  active: 'Status',
  sku: 'SKU',
  barcode: 'Barcode',
  packLabel: 'Pack',
  listPrice: 'List price',
  rateLimitDelta: 'Rate limit',
  orderPrefix: 'Order prefix',
  cutoffTime: 'Cutoff',
  customerName: 'Customer',
  deliveryDate: 'Delivery date',
  paymentMethod: 'Payment method',
  remarks: 'Remarks',
  deliveryAddress: 'Delivery address',
  contactPhone: 'Phone',
  deliveryNotes: 'Delivery notes',
  codAmount: 'Cash to collect',
  grandTotal: 'Grand total',
  dispatcherName: 'Dispatcher',
};

const ACTION_FIELDS: Record<string, string[]> = {
  USER_LOGIN: ['username', 'role'],
  USER_CREATED: ['name', 'username', 'role', 'active'],
  USER_UPDATED: ['name', 'role', 'active'],
  ITEM_CREATED: ['name', 'sku', 'barcode', 'packLabel', 'listPrice', 'active'],
  ITEM_UPDATED: ['name', 'sku', 'barcode', 'packLabel', 'listPrice', 'active'],
  SETTINGS_UPDATED: ['rateLimitDelta', 'orderPrefix', 'cutoffTime'],
  ORDER_UPDATED: [
    'customerName',
    'deliveryDate',
    'paymentMethod',
    'remarks',
    'deliveryAddress',
    'contactPhone',
    'deliveryNotes',
    'codAmount',
    'grandTotal',
  ],
};

function fieldLabel(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (char) => char.toUpperCase());
}

function formatFieldValue(key: string, value: unknown): string | null {
  const plain = text(value);
  if (plain === null) return null;
  if (key === 'active') return value === true ? 'Active' : 'Inactive';
  if (key === 'role') return titleCase(plain);
  if (key === 'listPrice') return `Rs. ${plain}`;
  if (key === 'rateLimitDelta') return `±Rs. ${plain}`;
  if (key === 'codAmount' || key === 'grandTotal') return `Rs. ${plain}`;
  return plain;
}

function objectChanges(before: Dict, after: Dict, keys?: string[]): AuditChange[] {
  const fields = keys ?? Object.keys(after);
  const changes: AuditChange[] = [];
  for (const key of fields) {
    if (!(key in after)) continue;
    const beforeValue = key in before ? before[key] : null;
    const afterValue = after[key];
    if (beforeValue === afterValue) continue;
    changes.push({
      label: fieldLabel(key),
      before: formatFieldValue(key, beforeValue),
      after: formatFieldValue(key, afterValue),
    });
  }
  return changes;
}

/** Field-level changes for an audit log row, for a readable details view instead of raw JSON. */
export function auditChanges(action: string, diff: unknown): AuditChange[] {
  const data = parseDiff(diff);
  if (!data) return [];

  const before = asDict(data.before);
  const after = asDict(data.after);

  switch (action) {
    case 'ORDER_STATUS_CHANGED': {
      const changes: AuditChange[] = [];
      const from = text(data.from);
      const to = text(data.to);
      if (from !== null || to !== null) {
        changes.push({
          label: 'Status',
          before: from ? statusLabel(from) : from,
          after: to ? statusLabel(to) : to,
        });
      }
      const note = text(data.note);
      if (note) changes.push({ label: 'Note', before: null, after: note });
      return changes;
    }
    case 'ORDER_DISPATCHER_ASSIGNED': {
      const before = asDict(data.before);
      const after = asDict(data.after);
      const beforeName = before ? text(before.dispatcherName) : null;
      const afterName = after ? text(after.dispatcherName) : null;
      if (beforeName === afterName) return [];
      return [{ label: 'Dispatcher', before: beforeName, after: afterName }];
    }
    case 'DEVICES_REVOKED': {
      const count = text(data.revokedCount);
      return count === null ? [] : [{ label: 'Phones signed out', before: null, after: count }];
    }
    case 'USER_UPDATED': {
      if (!before || !after) return [];
      const changes = objectChanges(before, after, ACTION_FIELDS.USER_UPDATED);
      if (after.passwordReset === true) changes.push({ label: 'Password', before: null, after: 'Reset' });
      return changes;
    }
    case 'USER_CREATED':
    case 'ITEM_CREATED':
      return objectChanges({}, data, ACTION_FIELDS[action]);
    case 'ITEM_UPDATED':
    case 'SETTINGS_UPDATED':
    case 'ORDER_UPDATED':
      if (!before || !after) return [];
      return objectChanges(before, after, ACTION_FIELDS[action]);
    default:
      if (before && after) return objectChanges(before, after);
      return objectChanges({}, data);
  }
}
