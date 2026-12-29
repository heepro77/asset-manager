// sync.js — Supabase 동기화 (jcwqckpeermclndcerqq · am_* 테이블)
// 오프라인이거나 전송에 실패한 변경은 localStorage 큐에 쌓아 두고,
// 연결되면(앱 시작 · online · 화면 복귀 · 수동 동기화) 순서대로 DB에 반영합니다.
import { store } from './store.js';

export const SB_URL = 'https://jcwqckpeermclndcerqq.supabase.co';
const SB_KEY = 'sb_publishable_g4AH8ZbBoj3STVdgnRPeuA_lMxAicek';

const QUEUE_KEY = 'asset-manager:queue:v1';
let queue = loadQueue();

function loadQueue() {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((x) => x && x.kind && x.item && x.item.id) : [];
  } catch {
    return [];
  }
}

function saveQueue() {
  try {
    if (queue.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    else localStorage.removeItem(QUEUE_KEY);
  } catch {}
}

export function pendingCount() {
  return queue.length;
}

export function isOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function emitState() {
  try {
    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('am-sync-state', { detail: { pending: queue.length, online: isOnline() } }));
    }
  } catch {}
}

function enqueue(kind, item) {
  if (!item || !item.id) return;
  queue = queue.filter((x) => !(x.kind === kind && x.item.id === item.id));
  queue.push({
    rid: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    kind,
    item: JSON.parse(JSON.stringify(item)),
    at: new Date().toISOString(),
  });
  saveQueue();
  emitState();
}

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

async function upsertOne(kind, item) {
  if (kind === 'collection') await upsertTable('am_collections', [colToRow(item)]);
  if (kind === 'asset') await upsertTable('am_assets', [assetToRow(item)]);
  if (kind === 'expense') await upsertTable('am_expenses', [expToRow(item)]);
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

/** 밀려 있는 변경을 오래된 것부터 차례로 올린다. 실패하면 그 자리에서 멈추고 큐에 남긴다. */
export async function flushQueue() {
  if (!queue.length) return 0;
  if (!isOnline()) {
    emitState();
    return 0;
  }
  let sent = 0;
  const snapshot = queue.slice();
  for (const q of snapshot) {
    try {
      await upsertOne(q.kind, q.item);
      const i = queue.findIndex((x) => x.rid === q.rid);
      if (i >= 0) {
        queue.splice(i, 1);
        saveQueue();
        sent += 1;
        emitState();
      }
    } catch {
      emitState();
      return sent;
    }
  }
  return sent;
}

export async function syncAll() {
  try {
    if (!isOnline()) throw new Error('오프라인');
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

    // 모든 로컬 항목을 서버에 올렸으니 기기에 쌓여 있던 대기 큐도 비운다.
    if (queue.length) {
      queue = [];
      saveQueue();
    }
    store.replaceAll({ collections: cols, assets, expenses, lastSyncAt: new Date().toISOString() });
    emitState();
    return { ok: true };
  } catch (err) {
    emitState();
    return { ok: false, error: String(err?.message || err) };
  }
}

export async function pushOne(kind, item) {
  if (!item || !item.id) return false;
  if (isOnline()) {
    try {
      await upsertOne(kind, item);
      // 이 항목의 예전 대기분은 성공한 새 값으로 대신되었으니 지운다.
      const before = queue.length;
      queue = queue.filter((x) => !(x.kind === kind && x.item.id === item.id));
      if (queue.length !== before) saveQueue();
      emitState();
      return true;
    } catch {
      /* 오프라인·네트워크 오류 → 아래 큐에 넣는다 */
    }
  }
  enqueue(kind, item);
  return false;
}
