// store.js — 로컬 상태 저장소 (localStorage + 변경 알림)
import { SEED_COLLECTIONS, SEED_ASSETS, SEED_EXPENSES } from './seed.js';

const KEY = 'asset-manager:v1';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function loadRaw() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function defaultState() {
  return {
    collections: clone(SEED_COLLECTIONS),
    assets: clone(SEED_ASSETS),
    expenses: clone(SEED_EXPENSES),
    seeded: true,
    lastSyncAt: '',
  };
}

let state = loadRaw() || defaultState();
const listeners = new Set();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
  listeners.forEach((fn) => {
    try { fn(state); } catch {}
  });
}

export const store = {
  get() { return state; },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  replaceAll(next) {
    state = { ...state, ...next };
    save();
  },
  resetSeed() {
    state = defaultState();
    save();
  },
  upsertCollection(item) {
    const now = new Date().toISOString();
    const row = { ...item, updatedAt: now, createdAt: item.createdAt || now };
    const idx = state.collections.findIndex((c) => c.id === row.id);
    if (idx >= 0) state.collections[idx] = row;
    else state.collections.push(row);
    save();
    return row;
  },
  upsertAsset(item) {
    const now = new Date().toISOString();
    const row = { ...item, updatedAt: now, createdAt: item.createdAt || now };
    const idx = state.assets.findIndex((a) => a.id === row.id);
    if (idx >= 0) state.assets[idx] = row;
    else state.assets.push(row);
    save();
    return row;
  },
  upsertExpense(item) {
    const now = new Date().toISOString();
    const row = { ...item, updatedAt: now, createdAt: item.createdAt || now };
    const idx = state.expenses.findIndex((e) => e.id === row.id);
    if (idx >= 0) state.expenses[idx] = row;
    else state.expenses.push(row);
    save();
    return row;
  },
};
