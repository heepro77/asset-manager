// sync.js — Supabase 동기화 (jcwqckpeermclndcerqq · am_* 테이블)
import { store } from './store.js';

export const SB_URL = 'https://jcwqckpeermclndcerqq.supabase.co';
const SB_KEY = 'sb_publishable_g4AH8ZbBoj3STVdgnRPeuA_lMxAicek';

const headers = {
  apikey: SB_KEY,
  Authorization: `Bearer ${SB_KEY}`,
  'Content-Type': 'application/json',
  Prefer: 'resolution=merge-duplicates,return=representation',
};

function colToRow(c) {
  return {
    id: c.id,
    code: c.code || '',
    title: c.title || '',
    kind: c.kind || 'loan_interest',
    principal: Number(c.principal || 0),
    rate_label: c.rateLabel || '',
    monthly_amount: Number(c.monthlyAmount || 0),
    next_date: c.nextDate || null,
    maturity_date: c.maturityDate || null,
    interest_only: Boolean(c.interestOnly),
    active: c.active !== false,
    data: c,
    updated_at: c.updatedAt || new Date().toISOString(),
  };
}

function rowToCol(r) {
  const d = r.data && typeof r.data === 'object' ? r.data : {};
  return {
    ...d,
    id: r.id,
    code: r.code ?? d.code ?? '',
    title: r.title ?? d.title ?? '',
    kind: r.kind ?? d.kind ?? 'loan_interest',
    principal: Number(r.principal ?? d.principal ?? 0),
    rateLabel: r.rate_label ?? d.rateLabel ?? '',
    monthlyAmount: Number(r.monthly_amount ?? d.monthlyAmount ?? 0),
    nextDate: r.next_date ?? d.nextDate ?? '',
    maturityDate: r.maturity_date ?? d.maturityDate ?? '',
    interestOnly: Boolean(r.interest_only ?? d.interestOnly),
    active: r.active !== false,
    updatedAt: d.updatedAt || r.updated_at || '',
  };
}

function assetToRow(a) {
  return {
    id: a.id,
    name: a.name || '',
    category: a.category || 'realestate',
    amount: Number(a.amount || 0),
    deleted: Boolean(a.deleted),
    data: a,
    updated_at: a.updatedAt || new Date().toISOString(),
  };
}

function rowToAsset(r) {
  const d = r.data && typeof r.data === 'object' ? r.data : {};
  return {
    ...d,
    id: r.id,
    name: r.name ?? d.name ?? '',
    category: r.category ?? d.category ?? 'realestate',
    amount: Number(r.amount ?? d.amount ?? 0),
    deleted: Boolean(r.deleted ?? d.deleted),
    updatedAt: d.updatedAt || r.updated_at || '',
  };
}

function expToRow(e) {
  return {
    id: e.id,
    title: e.title || '',
    category: e.category || 'insurance',
    cycle: e.cycle || 'monthly',
    amount: Number(e.amount || 0),
    due_day: e.dueDay === null || e.dueDay === undefined || e.dueDay === '' ? null : Number(e.dueDay),
    due_date: e.dueDate || null,
    paid_month: e.paidMonth || '',
    deleted: Boolean(e.deleted),
    data: e,
    updated_at: e.updatedAt || new Date().toISOString(),
  };
}

function rowToExp(r) {
  const d = r.data && typeof r.data === 'object' ? r.data : {};
  return {
    ...d,
    id: r.id,
    title: r.title ?? d.title ?? '',
    category: r.category ?? d.category ?? 'insurance',
    cycle: r.cycle ?? d.cycle ?? 'monthly',
    amount: Number(r.amount ?? d.amount ?? 0),
    dueDay: r.due_day ?? d.dueDay ?? null,
    dueDate: r.due_date ?? d.dueDate ?? '',
    paidMonth: r.paid_month ?? d.paidMonth ?? '',
    deleted: Boolean(r.deleted ?? d.deleted),
    updatedAt: d.updatedAt || r.updated_at || '',
  };
}

async function fetchTable(table) {
  const res = await fetch(`${SB_URL}/rest/v1/${table}?select=*`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } });
  if (!res.ok) throw new Error(`${table} ${res.status}`);
  return res.json();
}

async function upsertTable(table, rows) {
  if (!rows.length) return;
  const res = await fetch(`${SB_URL}/rest/v1/${table}?on_conflict=id`, {
    method: 'POST',
    headers,
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`${table} upsert ${res.status}`);
}

function mergeByUpdated(localList, remoteList) {
  const map = new Map();
  for (const item of localList) map.set(item.id, item);
  for (const r of remoteList) {
    const l = map.get(r.id);
    if (!l || (r.updatedAt || '') > (l.updatedAt || '')) {
      map.set(r.id, r);
    }
  }
  return Array.from(map.values());
}

export async function syncAll() {
  try {
    const [rCols, rAssets, rExps] = await Promise.all([
      fetchTable('am_collections'),
      fetchTable('am_assets'),
      fetchTable('am_expenses'),
    ]);
    const st = store.get();
    const cols = mergeByUpdated(st.collections, rCols.map(rowToCol));
    const assets = mergeByUpdated(st.assets, rAssets.map(rowToAsset));
    const expenses = mergeByUpdated(st.expenses, rExps.map(rowToExp));

    await Promise.all([
      upsertTable('am_collections', cols.map(colToRow)),
      upsertTable('am_assets', assets.map(assetToRow)),
      upsertTable('am_expenses', expenses.map(expToRow)),
    ]);

    store.replaceAll({ collections: cols, assets, expenses, lastSyncAt: new Date().toISOString() });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export async function pushOne(kind, item) {
  try {
    if (kind === 'collection') await upsertTable('am_collections', [colToRow(item)]);
    if (kind === 'asset') await upsertTable('am_assets', [assetToRow(item)]);
    if (kind === 'expense') await upsertTable('am_expenses', [expToRow(item)]);
    return true;
  } catch {
    return false;
  }
}
