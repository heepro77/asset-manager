// app.js — 자산관리 앱 메인
import { store } from './store.js';
import { syncAll, pushOne, pendingCount } from './sync.js';
import { initLock, lockNow, changePassword, hasCustomPassword } from './lock.js';
import {
  colPaid,
  suggestedColDue,
  expPaidAt,
  suggestedExpDue,
  planCollectionPayment,
  planExpensePayment,
  addOneMonth,
  collectionLockInfo,
  expenseLockInfo,
} from './pay.js';

let currentTab = 'home';
let assetFilter = 'all';
let expenseFilter = 'all';

const CUSTOM_VALUE = '__custom__';

const $main = document.getElementById('mainView');
const $topTitle = document.getElementById('topTitle');
const $syncBadge = document.getElementById('syncBadge');
const $modalBackdrop = document.getElementById('modalBackdrop');
const $modalBody = document.getElementById('modalBody');
const $toast = document.getElementById('toast');

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtWon(n) {
  const num = Number(n || 0);
  if (!num) return '0원';
  return `${Math.round(num).toLocaleString('ko-KR')}원`;
}

function fmtShortWon(n) {
  const num = Number(n || 0);
  if (!num) return '0원';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 100000000) {
    const eok = Math.floor(abs / 100000000);
    const man = Math.round((abs % 100000000) / 10000);
    return man ? `${sign}${eok}억 ${man.toLocaleString('ko-KR')}만` : `${sign}${eok}억`;
  }
  if (abs >= 10000) {
    return `${sign}${Math.round(abs / 10000).toLocaleString('ko-KR')}만`;
  }
  return `${sign}${abs.toLocaleString('ko-KR')}원`;
}

function fmtMD(iso) {
  if (!iso) return '-';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

function monthLabel(iso) {
  if (!iso) return '';
  const parts = String(iso).split('-');
  if (parts.length < 2) return '';
  return `${Number(parts[1])}월`;
}

function todayLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dday(iso) {
  if (!iso) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${iso}T00:00:00`);
  return Math.round((target - today) / 86400000);
}

function ddayLabel(iso) {
  const d = dday(iso);
  if (d === null) return '';
  if (d === 0) return '오늘';
  if (d > 0) return `D-${d}`;
  return `D+${Math.abs(d)}`;
}

function currentYM() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.add('show');
  setTimeout(() => $toast.classList.remove('show'), 2200);
}

/* ---------- 히스토리 (안드로이드 뒤로가기) ---------- */

let pendingHistoryBacks = 0;
let modalOpenedAt = 0;
// 지출 완료/취소 버튼 연타로 상태가 뒤집히지 않게 막는 항목별 타임스탬프
const expToggleAt = new Map();

function pushHistory(state) {
  try {
    history.pushState(state, '');
  } catch {}
}

function isModalOpen() {
  return !$modalBackdrop.classList.contains('hidden');
}

function openModal(html, opts = {}) {
  $modalBody.innerHTML = html;
  $modalBackdrop.classList.remove('hidden');
  modalOpenedAt = Date.now();
  if (!opts.replace) pushHistory({ amView: 'modal', tab: currentTab });
}

// opts.fromHistory: 뒤로가기(popstate)로 닫히는 경우에는 히스토리를 되돌리지 않는다.
function closeModal(opts = {}) {
  const wasOpen = isModalOpen();
  $modalBackdrop.classList.add('hidden');
  $modalBody.innerHTML = '';
  if (wasOpen && !opts.fromHistory && history.state && history.state.amView === 'modal') {
    pendingHistoryBacks++;
    history.back();
  }
}

$modalBackdrop.addEventListener('click', (e) => {
  // 방금 열린 모달이 버튼 연타 두 번째 탭에 바로 닫히지 않도록 잠깐 무시
  if (e.target === $modalBackdrop && Date.now() - modalOpenedAt > 350) closeModal();
});

const ASSET_CATS = {
  realestate: '부동산',
  cash: '예금/대여',
  stock: '주식/투자',
  vehicle: '차량',
  debt: '대출/부채',
};

const EXP_CATS = {
  insurance: '보험',
  card_target: '카드실적',
  tax: '세금',
  fixed: '고정비',
  other: '기타',
};

// 수금 구분: 기본 선택지 + 직접 입력
const COLLECTION_KINDS = { loan_interest: '대여이자', rent: '월세' };
const KIND_OPTIONS = [
  ['loan_interest', '대여 수금/이자'],
  ['rent', '월세'],
];

function kindLabel(kind) {
  return COLLECTION_KINDS[kind] || String(kind || COLLECTION_KINDS.loan_interest);
}

// 기본 구분은 기존과 똑같이 계산하고, 직접 입력한 구분은 월 수금액이 있으면 수입(월세류),
// 없으면 원금(대여류)으로 본다.
function isLoanKind(kind, monthlyAmount) {
  if (kind === 'loan_interest') return true;
  if (kind === 'rent') return false;
  return !(Number(monthlyAmount || 0) > 0);
}

function assetCatLabel(cat) {
  return ASSET_CATS[cat] || String(cat || '기타');
}

function expCatLabel(cat) {
  return EXP_CATS[cat] || String(cat || '기타');
}

// 목록에 실제로 쓰인 직접 입력 값을 기본 선택지 뒤에 중복 없이 붙인다.
function extraValues(list, presetMap, key) {
  const out = [];
  for (const item of list) {
    if (item.deleted || item.active === false) continue;
    const v = item[key];
    if (!v || presetMap[v] || out.includes(v)) continue;
    out.push(v);
  }
  return out;
}

// 분류 선택 + "직접 입력..." 입력칸 마크업
function customSelectMarkup(id, options, current, placeholder) {
  const isCustom = Boolean(current) && !options.some(([k]) => k === current);
  return `
      <select id="${id}">
        ${options
          .map(([k, v]) => `<option value="${esc(k)}" ${current === k ? 'selected' : ''}>${esc(v)}</option>`)
          .join('')}
        <option value="${CUSTOM_VALUE}" ${isCustom ? 'selected' : ''}>직접 입력...</option>
      </select>
      <input id="${id}Custom" class="custom-input ${isCustom ? '' : 'hidden'}" maxlength="20"
        value="${isCustom ? esc(current) : ''}" placeholder="${esc(placeholder)}" />
      <div class="field-msg" id="${id}Msg" role="status"></div>`;
}

// 선택/입력값을 읽고, 직접 입력이 비어 있으면 안내 후 null을 돌려준다.
function bindCustomSelect(id) {
  const sel = document.getElementById(id);
  const input = document.getElementById(`${id}Custom`);
  const msg = document.getElementById(`${id}Msg`);
  sel.addEventListener('change', () => {
    const custom = sel.value === CUSTOM_VALUE;
    input.classList.toggle('hidden', !custom);
    msg.textContent = '';
    if (custom) input.focus();
  });
  input.addEventListener('input', () => {
    msg.textContent = '';
  });
  return {
    value() {
      if (sel.value !== CUSTOM_VALUE) return sel.value;
      const v = input.value.trim();
      if (!v) {
        input.classList.remove('hidden');
        msg.textContent = '직접 입력할 이름을 적어 주세요.';
        input.focus();
        return null;
      }
      return v;
    },
  };
}

// 대여 수금 양식(A~D)에는 기호가 A·B·C·D인 대여 항목만 넣는다. 월세·직접 추가한 다른 수금은 제외.
const ABCD_CODES = ['A', 'B', 'C', 'D'];

function isAbcdLoan(c) {
  if (!c || c.active === false) return false;
  return ABCD_CODES.includes(String(c.code || '').trim().toUpperCase());
}

function buildAbcdText(collections) {
  const loans = collections
    .filter(isAbcdLoan)
    .sort((a, b) => (a.code || '').localeCompare(b.code || ''));
  return loans
    .map((c) => {
      const mat = c.maturityDate ? fmtMD(c.maturityDate) : '-';
      const tag = c.interestOnly ? '만기(이자만)' : '만기';
      const next = c.nextDate ? fmtMD(c.nextDate) : '-';
      const paidLine = c.lastReceivedAt ? `입금(${fmtMD(c.lastReceivedAt)})\n` : '';
      return `${c.code}. ${c.title} ${tag} ${mat}\n${paidLine}${next}`;
    })
    .join('\n');
}

/* ---------- 렌더링 ---------- */

// 일부 수금·납부 요약 문구 (최근 일자·금액 + 누적/남은 금액)
function partialText(word, paid, due, logs) {
  const list = Array.isArray(logs) ? logs.filter((x) => x && Number(x.amount) > 0) : [];
  const last = list.length ? list[list.length - 1] : null;
  const tail = `${due ? ` / ${fmtWon(due)}` : ''}${due ? ` · 남은 ${fmtWon(Math.max(0, due - paid))}` : ''}`;
  if (last) {
    return `${fmtMD(last.date)} ${fmtWon(last.amount)} ${word} · 누적 ${fmtWon(paid)}${tail}`;
  }
  return `이번 회차 ${word} ${fmtWon(paid)}${tail}`;
}

function historyText(item, word) {
  const list = Array.isArray(item && item.payHistory)
    ? item.payHistory.filter((x) => x && x.date && Number(x.amount) > 0)
    : [];
  if (!list.length) return '';
  return `${word} 내역: ${list
    .slice(-5)
    .reverse()
    .map((x) => `${fmtMD(x.date)} ${fmtWon(x.amount)}`)
    .join(' · ')}`;
}

function renderHome(st) {
  const activeAssets = st.assets.filter((a) => !a.deleted);
  const totalGross = activeAssets
    .filter((a) => a.category !== 'debt')
    .reduce((s, a) => s + Number(a.amount || 0), 0);
  const totalDebt = activeAssets
    .filter((a) => a.category === 'debt')
    .reduce((s, a) => s + Number(a.amount || 0), 0);
  const netWorth = totalGross - totalDebt;

  const activeCols = st.collections.filter((c) => c.active !== false);
  const monthlyRent = activeCols
    .filter((c) => !isLoanKind(c.kind, c.monthlyAmount))
    .reduce((s, c) => s + Number(c.monthlyAmount || 0), 0);
  const totalPrincipal = activeCols
    .filter((c) => isLoanKind(c.kind, c.monthlyAmount))
    .reduce((s, c) => s + Number(c.principal || 0), 0);

  const monthlyExp = st.expenses
    .filter((e) => !e.deleted && e.cycle === 'monthly')
    .reduce((s, e) => s + Number(e.amount || 0), 0);

  const today = todayLocal();
  const upcoming = [];
  for (const c of activeCols) {
    if (c.nextDate) {
      const due = suggestedColDue(c);
      const paid = colPaid(c);
      const lockInfo = collectionLockInfo(c, today);
      upcoming.push({
        type: 'col',
        id: c.id,
        date: c.nextDate,
        kind: '수금',
        title: `${c.code ? c.code + '. ' : ''}${c.title}`,
        sub: c.monthlyAmount ? fmtWon(c.monthlyAmount) : c.rateLabel,
        partial:
          paid > 0 ? partialText('수금', paid, due, c.partialLog) : '',
        lastReceivedAt: c.lastReceivedAt || '',
        locked: lockInfo.locked,
        early: lockInfo.early,
        badgeClass: paid > 0 ? 'badge-blue' : 'badge-green',
      });
    }
  }
  const curYM = currentYM();
  const [curY, curM] = curYM.split('-').map(Number);
  for (const e of st.expenses.filter((x) => !x.deleted && (x.dueDate || x.dueDay))) {
    if (e.paidMonth === curYM) continue;
    if (e.category === 'insurance' || e.category === 'card_target') continue;
    const dStr = e.dueDate
      ? e.dueDate
      : `${curY}-${String(curM).padStart(2, '0')}-${String(e.dueDay).padStart(2, '0')}`;
    const due = suggestedExpDue(e);
    const paid = expPaidAt(e, curYM);
    const noAmount = !(Number(e.amount || 0) > 0) && !(due > 0);
    upcoming.push({
      type: 'exp',
      id: e.id,
      date: dStr,
      kind: expCatLabel(e.category),
      title: e.title,
      sub: e.amount ? fmtWon(e.amount) : '확인 필요',
      partial:
        paid > 0 ? partialText('납부', paid, due, e.partialLog) : '',
      noAmount,
      lastReceivedAt: '',
      badgeClass: paid > 0 ? 'badge-blue' : 'badge-gold',
    });
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date));

  return `
    <section class="card card-hero">
      <div class="label">순자산 (등록 기준)</div>
      <div class="big-num">${fmtShortWon(netWorth)}</div>
      <div class="item-meta" style="margin-top:4px;">총 자산 ${fmtShortWon(totalGross)} · 부채 ${fmtShortWon(totalDebt)}</div>
      <div class="sub-row">
        <div class="sub-col">
          <div class="label">월세 수금</div>
          <div class="sub-val pos">+${fmtShortWon(monthlyRent)}</div>
        </div>
        <div class="sub-col">
          <div class="label">대여 원금</div>
          <div class="sub-val gold">${fmtShortWon(totalPrincipal)}</div>
        </div>
        <div class="sub-col">
          <div class="label">월 고정 지출</div>
          <div class="sub-val neg">-${fmtShortWon(monthlyExp)}</div>
        </div>
      </div>
    </section>

    <section class="quick-grid">
      <button class="btn" id="qAddCol" type="button">+ 수금</button>
      <button class="btn" id="qAddAsset" type="button">+ 자산</button>
      <button class="btn" id="qAddExp" type="button">+ 지출</button>
    </section>

    <div class="section-head">
      <div class="section-title">다가오는 일정</div>
      <span class="section-hint">카드 탭 → 수정</span>
    </div>
    <div class="list">
      ${
        upcoming.length
          ? upcoming
              .slice(0, 8)
              .map(
                (u) => `
            <div class="item-card tappable" data-open-${u.type === 'col' ? 'col' : 'exp'}="${esc(u.id)}" tabindex="0">
              <div class="item-top">
                <div class="item-title">
                  <span class="badge ${u.badgeClass}">${esc(u.kind)}</span>${u.locked ? '<span class="badge badge-green">이번 회차 완료</span>' : ''}${esc(u.title)}
                </div>
                <div class="item-amount gold">${esc(ddayLabel(u.date))}</div>
              </div>
              <div class="item-meta">${esc(fmtMD(u.date))}${u.early ? ' 예정' : ''} · ${esc(u.sub)}${u.lastReceivedAt ? ` · 최근 입금 ${esc(fmtMD(u.lastReceivedAt))}` : ''}</div>
              ${u.partial ? `<div class="item-meta partial-line">${esc(u.partial)}</div>` : ''}
              <div class="item-actions">
                ${
                  u.type === 'col'
                    ? `<button class="btn btn-green btn-sm" data-col-pay="${esc(u.id)}" type="button">${u.early ? '미리 수금' : '수금 처리'}</button>
                       <button class="btn btn-sm" data-col-partial="${esc(u.id)}" type="button">일부 수금</button>`
                    : u.noAmount
                    ? `<button class="btn btn-green btn-sm" data-exp-toggle="${esc(u.id)}" type="button">납부 완료</button>`
                    : `<button class="btn btn-green btn-sm" data-exp-pay="${esc(u.id)}" type="button">납부 처리</button>
                       <button class="btn btn-sm" data-exp-partial="${esc(u.id)}" type="button">일부 납부</button>`
                }
              </div>
            </div>
          `
              )
              .join('')
          : '<div class="card item-meta">예정된 일정이 없습니다.</div>'
      }
    </div>
  `;
}

function renderCollections(st) {
  const cols = st.collections
    .filter((c) => c.active !== false)
    .sort((a, b) => (a.nextDate || '9999').localeCompare(b.nextDate || '9999'));
  const abcdText = buildAbcdText(cols);

  return `
    <div class="section-head">
      <div class="section-title">대여 수금 양식 (A~D)</div>
      <button class="btn btn-sm" id="btnCopyAbcd" type="button">양식 복사</button>
    </div>
    <div class="format-box">${esc(abcdText || '등록된 대여 수금이 없습니다.')}</div>

    <div class="section-head">
      <div class="section-title">수금 목록 (${cols.length}건)</div>
      <button class="btn btn-primary btn-sm" id="btnAddCol" type="button">+ 수금 추가</button>
    </div>
    <div class="list">
      ${cols
        .map((c) => {
          const badge = kindLabel(c.kind);
          const valStr = c.monthlyAmount ? fmtWon(c.monthlyAmount) : c.rateLabel || '-';
          const paid = colPaid(c);
          const due = suggestedColDue(c);
          const lockInfo = collectionLockInfo(c, todayLocal());
          return `
            <div class="item-card tappable" data-open-col="${esc(c.id)}" tabindex="0">
              <div class="item-top">
                <div class="item-title">
                  <span class="badge badge-gold">${esc(badge)}</span>${paid > 0 ? '<span class="badge badge-blue">일부 수금</span>' : ''}${lockInfo.locked ? '<span class="badge badge-green">이번 회차 완료</span>' : ''}${esc(c.code ? `${c.code}. ` : '')}${esc(c.title)}
                </div>
                <div class="item-amount pos">${esc(valStr)}</div>
              </div>
              <div class="item-meta">
                다음 수취일: <strong>${esc(fmtMD(c.nextDate))}</strong> (${esc(ddayLabel(c.nextDate))})
                ${c.lastReceivedAt ? ` · 최근 입금 <strong>${esc(fmtMD(c.lastReceivedAt))}</strong>` : ''}
                ${c.maturityDate ? ` · 만기 ${esc(fmtMD(c.maturityDate))}${c.interestOnly ? '(이자만)' : ''}` : ''}
                ${c.memo ? `<br/>${esc(c.memo)}` : ''}
              </div>
              ${paid > 0 ? `<div class="item-meta partial-line">${esc(partialText('수금', paid, due, c.partialLog))}</div>` : ''}
              ${lockInfo.locked ? `<div class="item-meta lock-line">이번 회차 수금 완료 · 다음 수취일 ${esc(fmtMD(c.nextDate))} (${esc(monthLabel(c.nextDate))}) 예정</div>` : ''}
              <div class="item-actions">
                <button class="btn btn-green btn-sm" data-col-pay="${esc(c.id)}" type="button">${lockInfo.early ? '미리 수금' : '수금 처리'}</button>
                <button class="btn btn-sm" data-col-partial="${esc(c.id)}" type="button">일부 수금</button>
                <button class="btn btn-sm" data-col-edit="${esc(c.id)}" type="button">수정</button>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderAssets(st) {
  const all = st.assets.filter((a) => !a.deleted);
  const extraCats = extraValues(all, ASSET_CATS, 'category');
  if (assetFilter !== 'all' && !ASSET_CATS[assetFilter] && !extraCats.includes(assetFilter)) {
    assetFilter = 'all';
  }
  const filtered = assetFilter === 'all' ? all : all.filter((a) => a.category === assetFilter);
  const gross = all.filter((a) => a.category !== 'debt').reduce((s, a) => s + Number(a.amount || 0), 0);
  const debt = all.filter((a) => a.category === 'debt').reduce((s, a) => s + Number(a.amount || 0), 0);

  return `
    <section class="card">
      <div class="sub-row" style="margin-top:0; padding-top:0; border-top:0;">
        <div class="sub-col">
          <div class="label">총 자산</div>
          <div class="sub-val pos">${fmtShortWon(gross)}</div>
        </div>
        <div class="sub-col">
          <div class="label">부채</div>
          <div class="sub-val neg">${fmtShortWon(debt)}</div>
        </div>
        <div class="sub-col">
          <div class="label">순자산</div>
          <div class="sub-val gold">${fmtShortWon(gross - debt)}</div>
        </div>
      </div>
    </section>

    <div class="chips">
      <button class="chip ${assetFilter === 'all' ? 'active' : ''}" data-af="all" type="button">전체</button>
      ${Object.entries(ASSET_CATS)
        .map(
          ([k, label]) =>
            `<button class="chip ${assetFilter === k ? 'active' : ''}" data-af="${k}" type="button">${esc(label)}</button>`
        )
        .join('')}
      ${extraCats
        .map(
          (k) =>
            `<button class="chip ${assetFilter === k ? 'active' : ''}" data-af="${esc(k)}" type="button">${esc(k)}</button>`
        )
        .join('')}
    </div>

    <div class="section-head">
      <div class="section-title">보유 항목 (${filtered.length}건)</div>
      <button class="btn btn-primary btn-sm" id="btnAddAsset" type="button">+ 자산/부채 추가</button>
    </div>

    <div class="list">
      ${
        filtered.length
          ? filtered
              .map(
                (a) => `
            <div class="item-card tappable" data-open-asset="${esc(a.id)}" tabindex="0">
              <div class="item-top">
                <div class="item-title">
                  <span class="badge ${a.category === 'debt' ? 'badge-red' : 'badge-gold'}">${esc(assetCatLabel(a.category))}</span>${esc(a.name)}
                </div>
                <div class="item-amount ${a.category === 'debt' ? 'neg' : ''}">${a.amount ? fmtShortWon(a.amount) : '미입력'}</div>
              </div>
              ${a.memo ? `<div class="item-meta">${esc(a.memo)}</div>` : ''}
              <div class="item-actions">
                <button class="btn btn-sm" data-asset-edit="${esc(a.id)}" type="button">수정</button>
              </div>
            </div>
          `
              )
              .join('')
          : '<div class="card item-meta">해당 항목이 없습니다.</div>'
      }
    </div>
  `;
}

function renderExpenses(st) {
  const ym = currentYM();
  const all = st.expenses.filter((e) => !e.deleted);
  const extraCats = extraValues(all, EXP_CATS, 'category');
  if (expenseFilter !== 'all' && !EXP_CATS[expenseFilter] && !extraCats.includes(expenseFilter)) {
    expenseFilter = 'all';
  }
  const filtered = expenseFilter === 'all' ? all : all.filter((e) => e.category === expenseFilter);
  const monthlySum = all
    .filter((e) => e.cycle === 'monthly')
    .reduce((s, e) => s + Number(e.amount || 0), 0);

  return `
    <section class="card">
      <div class="label">월 고정 지출 합계 (등록 기준)</div>
      <div class="big-num neg">${fmtWon(monthlySum)}</div>
      <div class="item-meta" style="margin-top:4px;">이번 달 (${esc(ym)}) 기준 납부·실적 달성 여부를 체크할 수 있어요.</div>
    </section>

    <div class="chips">
      <button class="chip ${expenseFilter === 'all' ? 'active' : ''}" data-ef="all" type="button">전체</button>
      ${Object.entries(EXP_CATS)
        .map(
          ([k, label]) =>
            `<button class="chip ${expenseFilter === k ? 'active' : ''}" data-ef="${k}" type="button">${esc(label)}</button>`
        )
        .join('')}
      ${extraCats
        .map(
          (k) =>
            `<button class="chip ${expenseFilter === k ? 'active' : ''}" data-ef="${esc(k)}" type="button">${esc(k)}</button>`
        )
        .join('')}
    </div>

    <div class="section-head">
      <div class="section-title">지출·일정 (${filtered.length}건)</div>
      <button class="btn btn-primary btn-sm" id="btnAddExp" type="button">+ 지출 추가</button>
    </div>

    <div class="list">
      ${
        filtered.length
          ? filtered
              .map((e) => {
                const done = e.paidMonth === ym;
                const paid = expPaidAt(e, ym);
                const due = suggestedExpDue(e);
                const rem = Math.max(0, due - paid);
                const canPay = due > 0 || Number(e.amount || 0) > 0 || paid > 0;
                const dueStr = e.dueDay
                  ? `매월 ${e.dueDay}일`
                  : e.dueDate
                  ? `${fmtMD(e.dueDate)} (${ddayLabel(e.dueDate)})`
                  : '수시';
                return `
                  <div class="item-card tappable" data-open-exp="${esc(e.id)}" tabindex="0">
                    <div class="item-top">
                      <div class="item-title">
                        <span class="badge ${done ? 'badge-green' : paid > 0 ? 'badge-blue' : 'badge-gold'}">${esc(expCatLabel(e.category))}</span>${esc(e.title)}
                      </div>
                      <div class="item-amount">${e.amount ? fmtWon(e.amount) : '-'}</div>
                    </div>
                    <div class="item-meta">
                      일정: ${esc(dueStr)} · 상태: <strong class="${done ? 'pos' : 'gold'}">${done ? '이번 달 완료' : paid > 0 ? '일부 납부' : '미완료'}</strong>
                      ${e.memo ? `<br/>${esc(e.memo)}` : ''}
                    </div>
                    ${paid > 0 && !done ? `<div class="item-meta partial-line">${esc(partialText('납부', paid, due, e.partialLog))}</div>` : ''}
                    <div class="item-actions">
                      ${done
                        ? `<button class="btn btn-sm" data-exp-toggle="${esc(e.id)}" type="button">완료 취소</button>`
                        : canPay
                        ? `<button class="btn btn-green btn-sm" data-exp-pay="${esc(e.id)}" type="button">납부 처리</button>
                           <button class="btn btn-sm" data-exp-partial="${esc(e.id)}" type="button">일부 납부</button>`
                        : `<button class="btn btn-green btn-sm" data-exp-toggle="${esc(e.id)}" type="button">이번 달 완료</button>`}
                      <button class="btn btn-sm" data-exp-edit="${esc(e.id)}" type="button">수정</button>
                    </div>
                  </div>
                `;
              })
              .join('')
          : '<div class="card item-meta">해당 항목이 없습니다.</div>'
      }
    </div>
  `;
}

function render() {
  const st = store.get();
  if (currentTab === 'home') {
    $topTitle.textContent = '자산관리';
    $main.innerHTML = renderHome(st);
  } else if (currentTab === 'collections') {
    $topTitle.textContent = '수금 · 이자';
    $main.innerHTML = renderCollections(st);
  } else if (currentTab === 'assets') {
    $topTitle.textContent = '부동산 · 자산';
    $main.innerHTML = renderAssets(st);
  } else if (currentTab === 'expenses') {
    $topTitle.textContent = '지출 · 세금 · 카드';
    $main.innerHTML = renderExpenses(st);
  }
  bindViewEvents();
}

/* ---------- 모달 폼 ---------- */

function showCollectionModal(existing, opts = {}) {
  const c = existing || {
    id: `col_${Date.now()}`,
    code: '',
    title: '',
    kind: 'loan_interest',
    principal: 0,
    rateLabel: '',
    monthlyAmount: 0,
    nextDate: todayLocal(),
    maturityDate: '',
    interestOnly: false,
    active: true,
    memo: '',
  };
  openModal(`
    <div class="modal-title">
      <span>${existing ? '수금 수정' : '수금 추가'}</span>
      <button class="btn btn-sm" id="mClose" type="button">닫기</button>
    </div>
    <div class="field"><label>구분</label>${customSelectMarkup(
      'fKind',
      KIND_OPTIONS,
      c.kind,
      '예: 전세, 상가 월세'
    )}
    </div>
    <div class="field"><label>기호/약칭 (예: A, B, 월세1)</label><input id="fCode" value="${esc(c.code)}" /></div>
    <div class="field"><label>항목명 (예: 3억 3.5부, 상도동 월세)</label><input id="fTitle" value="${esc(c.title)}" /></div>
    <div class="field"><label>원금 (원, 월세면 0)</label><input id="fPrincipal" type="number" value="${esc(c.principal)}" /></div>
    <div class="field"><label>월 수금액 (원)</label><input id="fMonthly" type="number" value="${esc(c.monthlyAmount)}" /></div>
    <div class="field"><label>다음 수취일</label><input id="fNext" type="date" value="${esc(c.nextDate)}" /></div>
    <div class="field"><label>만기일 (선택)</label><input id="fMat" type="date" value="${esc(c.maturityDate)}" /></div>
    <div class="field"><label>메모</label><textarea id="fMemo">${esc(c.memo)}</textarea></div>
    <label class="check-row"><input id="fInterestOnly" type="checkbox" ${c.interestOnly ? 'checked' : ''} /><span>이자만 (만기 원금 상환)</span></label>
    ${
      existing && colPaid(c) > 0
        ? `<div class="item-meta partial-line">이번 회차 수금 ${fmtWon(colPaid(c))}${
            suggestedColDue(c) ? ` / ${fmtWon(suggestedColDue(c))} · 남은 ${fmtWon(Math.max(0, suggestedColDue(c) - colPaid(c)))}` : ''
          }</div>`
        : ''
    }
    ${existing && historyText(c, '수금') ? `<div class="item-meta">${esc(historyText(c, '수금'))}</div>` : ''}
    <div class="modal-actions">
      ${existing ? '<button class="btn btn-danger" id="mDel" type="button">삭제</button>' : ''}
      <button class="btn" id="mCancel" type="button">취소</button>
      <button class="btn btn-primary" id="mSave" type="button">저장</button>
    </div>
  `, opts.replace ? { replace: true } : {});
  document.getElementById('mClose').onclick = () => closeModal();
  document.getElementById('mCancel').onclick = () => closeModal();
  const kindPicker = bindCustomSelect('fKind');
  document.getElementById('mSave').onclick = async () => {
    const kind = kindPicker.value();
    if (kind === null) return;
    const principal = Number(document.getElementById('fPrincipal').value || 0);
    const monthlyAmount = Number(document.getElementById('fMonthly').value || 0);
    const baseChanged = principal !== Number(c.principal || 0) || monthlyAmount !== Number(c.monthlyAmount || 0);
    const item = {
      ...c,
      kind,
      code: document.getElementById('fCode').value.trim(),
      title: document.getElementById('fTitle').value.trim() || '새 수금',
      principal,
      monthlyAmount,
      nextDate: document.getElementById('fNext').value,
      maturityDate: document.getElementById('fMat').value,
      interestOnly: document.getElementById('fInterestOnly').checked,
      cycleDue: baseChanged ? 0 : c.cycleDue,
      memo: document.getElementById('fMemo').value.trim(),
    };
    const saved = store.upsertCollection(item);
    closeModal();
    toast('저장했어요');
    await pushChange('collection', saved);
  };
  if (existing) {
    document.getElementById('mDel').onclick = async () => {
      const saved = store.upsertCollection({ ...c, active: false });
      closeModal();
      toast('삭제했어요');
      await pushChange('collection', saved);
    };
  }
}

function showAssetModal(existing) {
  const a = existing || {
    id: `ast_${Date.now()}`,
    name: '',
    category: 'realestate',
    amount: 0,
    deleted: false,
    memo: '',
  };
  openModal(`
    <div class="modal-title">
      <span>${existing ? '자산 수정' : '자산/부채 추가'}</span>
      <button class="btn btn-sm" id="mClose" type="button">닫기</button>
    </div>
    <div class="field"><label>분류</label>${customSelectMarkup(
      'fCat',
      Object.entries(ASSET_CATS),
      a.category,
      '예: 임대보증금, 골프회원권'
    )}
    </div>
    <div class="field"><label>자산/부채 이름</label><input id="fName" value="${esc(a.name)}" /></div>
    <div class="field"><label>금액 (원 단위)</label><input id="fAmount" type="number" value="${esc(a.amount)}" /></div>
    <div class="field"><label>메모</label><textarea id="fMemo">${esc(a.memo)}</textarea></div>
    <div class="modal-actions">
      ${existing ? '<button class="btn btn-danger" id="mDel" type="button">삭제</button>' : ''}
      <button class="btn" id="mCancel" type="button">취소</button>
      <button class="btn btn-primary" id="mSave" type="button">저장</button>
    </div>
  `);
  document.getElementById('mClose').onclick = () => closeModal();
  document.getElementById('mCancel').onclick = () => closeModal();
  const catPicker = bindCustomSelect('fCat');
  document.getElementById('mSave').onclick = async () => {
    const category = catPicker.value();
    if (category === null) return;
    const item = {
      ...a,
      category,
      name: document.getElementById('fName').value.trim() || '새 자산',
      amount: Number(document.getElementById('fAmount').value || 0),
      memo: document.getElementById('fMemo').value.trim(),
    };
    const saved = store.upsertAsset(item);
    closeModal();
    toast('저장했어요');
    await pushChange('asset', saved);
  };
  if (existing) {
    document.getElementById('mDel').onclick = async () => {
      const saved = store.upsertAsset({ ...a, deleted: true });
      closeModal();
      toast('삭제했어요');
      await pushChange('asset', saved);
    };
  }
}

function showExpenseModal(existing, opts = {}) {
  const e = existing || {
    id: `exp_${Date.now()}`,
    title: '',
    category: 'insurance',
    cycle: 'monthly',
    amount: 0,
    dueDay: null,
    dueDate: '',
    paidMonth: '',
    deleted: false,
    memo: '',
  };
  openModal(`
    <div class="modal-title">
      <span>${existing ? '지출 수정' : '지출/일정 추가'}</span>
      <button class="btn btn-sm" id="mClose" type="button">닫기</button>
    </div>
    <div class="field"><label>분류</label>${customSelectMarkup(
      'fCat',
      Object.entries(EXP_CATS),
      e.category,
      '예: 통신비, 관리비'
    )}
    </div>
    <div class="field"><label>항목명</label><input id="fTitle" value="${esc(e.title)}" /></div>
    <div class="field"><label>주기</label>
      <select id="fCycle">
        <option value="monthly" ${e.cycle === 'monthly' ? 'selected' : ''}>매월</option>
        <option value="yearly" ${e.cycle === 'yearly' ? 'selected' : ''}>매년</option>
        <option value="once" ${e.cycle === 'once' ? 'selected' : ''}>1회/만기</option>
      </select>
    </div>
    <div class="field"><label>금액 (원)</label><input id="fAmount" type="number" value="${esc(e.amount)}" /></div>
    <div class="field"><label>매월 납부일 (1~31, 선택)</label><input id="fDueDay" type="number" value="${esc(e.dueDay ?? '')}" /></div>
    <div class="field"><label>특정 기한일 (선택)</label><input id="fDueDate" type="date" value="${esc(e.dueDate)}" /></div>
    <div class="field"><label>메모</label><textarea id="fMemo">${esc(e.memo)}</textarea></div>
    ${existing && historyText(e, '납부') ? `<div class="item-meta">${esc(historyText(e, '납부'))}</div>` : ''}
    <div class="modal-actions">
      ${existing ? '<button class="btn btn-danger" id="mDel" type="button">삭제</button>' : ''}
      <button class="btn" id="mCancel" type="button">취소</button>
      <button class="btn btn-primary" id="mSave" type="button">저장</button>
    </div>
  `, opts.replace ? { replace: true } : {});
  document.getElementById('mClose').onclick = () => closeModal();
  document.getElementById('mCancel').onclick = () => closeModal();
  const catPicker = bindCustomSelect('fCat');
  document.getElementById('mSave').onclick = async () => {
    const category = catPicker.value();
    if (category === null) return;
    const dueDayRaw = document.getElementById('fDueDay').value;
    const amount = Number(document.getElementById('fAmount').value || 0);
    const item = {
      ...e,
      category,
      title: document.getElementById('fTitle').value.trim() || '새 지출',
      cycle: document.getElementById('fCycle').value,
      amount,
      dueDay: dueDayRaw ? Number(dueDayRaw) : null,
      dueDate: document.getElementById('fDueDate').value,
      cycleDue: amount !== Number(e.amount || 0) ? 0 : e.cycleDue,
      memo: document.getElementById('fMemo').value.trim(),
    };
    const saved = store.upsertExpense(item);
    closeModal();
    toast('저장했어요');
    await pushChange('expense', saved);
  };
  if (existing) {
    document.getElementById('mDel').onclick = async () => {
      const saved = store.upsertExpense({ ...e, deleted: true });
      closeModal();
      toast('삭제했어요');
      await pushChange('expense', saved);
    };
  }
}

function showSettingsModal() {
  const st = store.get();
  openModal(`
    <div class="modal-title">
      <span>설정 · 동기화</span>
      <button class="btn btn-sm" id="mClose" type="button">닫기</button>
    </div>
    <div class="item-meta">마지막 동기화: ${esc(st.lastSyncAt ? st.lastSyncAt.slice(0, 19).replace('T', ' ') : '아직 안 됨')}</div>
    <button class="btn btn-primary" id="sSync" type="button">Supabase 지금 동기화</button>
    <button class="btn" id="sExport" type="button">JSON 백업 파일 내려받기</button>
    <button class="btn btn-danger" id="sReset" type="button">초기 데이터로 되돌리기</button>

    <div class="settings-sec">
      <div class="settings-sec-title">비밀번호</div>
      <div class="item-meta">${hasCustomPassword() ? '지금은 직접 정한 비밀번호를 쓰고 있습니다.' : '앱을 열 때 쓰는 숫자 비밀번호입니다. 처음에는 <b>1234</b>입니다.'}</div>
      <div class="field">
        <label>현재 비밀번호</label>
        <input id="pOld" type="password" inputmode="numeric" maxlength="12" autocomplete="current-password" placeholder="현재 비밀번호" />
      </div>
      <div class="field">
        <label>새 비밀번호 (숫자 4~12자리)</label>
        <input id="pNew" type="password" inputmode="numeric" maxlength="12" autocomplete="new-password" placeholder="새 비밀번호" />
      </div>
      <div class="field">
        <label>새 비밀번호 확인</label>
        <input id="pNew2" type="password" inputmode="numeric" maxlength="12" autocomplete="new-password" placeholder="새 비밀번호 한 번 더" />
      </div>
      <div class="pw-msg" id="pwMsg" role="status"></div>
      <button class="btn btn-primary" id="pSave" type="button">비밀번호 변경</button>
    </div>
    <button class="btn" id="sLock" type="button">지금 잠금</button>
  `);
  document.getElementById('mClose').onclick = () => closeModal();
  document.getElementById('sSync').onclick = async () => {
    const r = await syncAll();
    updateSyncBadge(r.ok);
    toast(r.ok ? '동기화 완료' : '동기화 실패');
  };
  document.getElementById('sExport').onclick = () => {
    const blob = new Blob([JSON.stringify(store.get(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `asset-manager-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    toast('백업 파일을 내려받았어요');
  };
  document.getElementById('sReset').onclick = async () => {
    store.resetSeed();
    closeModal();
    toast('초기 데이터로 복원했어요');
    const r = await syncAll();
    updateSyncBadge(r.ok);
  };

  ['pOld', 'pNew', 'pNew2'].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => {
      const onlyDigits = el.value.replace(/[^0-9]/g, '').slice(0, 12);
      if (el.value !== onlyDigits) el.value = onlyDigits;
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.getElementById('pSave').click();
    });
  });

  document.getElementById('pSave').onclick = () => {
    const msg = document.getElementById('pwMsg');
    const r = changePassword(
      document.getElementById('pOld').value,
      document.getElementById('pNew').value,
      document.getElementById('pNew2').value
    );
    msg.textContent = r.msg;
    msg.classList.toggle('bad', !r.ok);
    if (r.ok) {
      ['pOld', 'pNew', 'pNew2'].forEach((id) => {
        document.getElementById(id).value = '';
      });
      toast('비밀번호를 바꿨어요');
    }
  };

  document.getElementById('sLock').onclick = () => {
    closeModal();
    lockNow();
  };
}

// 이미 이번 회차가 끝난 항목(오늘 수금 완료 / 다음 수취일이 다음 달 이후 / 이번 달 납부 완료)은
// 수금·납부 모달을 열지 않고 안내만 보여준다. (두 달치 선이월 원천 차단)
function showPaymentBlockedNotice(type, item, opts = {}) {
  const isCol = type === 'collection';
  const today = todayLocal();
  const ym = currentYM();
  const name = isCol ? `${item.code ? `${item.code}. ` : ''}${item.title}` : item.title;
  const colInfo = isCol ? collectionLockInfo(item, today) : null;
  let title = '수금 처리 안내';
  let badge = '이번 회차 완료';
  let main = '';
  let detail = '';
  if (isCol) {
    const parts = [];
    if (colInfo.collectedToday) parts.push(`오늘(${fmtMD(today)}) 수금 완료한 항목입니다.`);
    if (colInfo.nextTooFar) {
      parts.push(`다음 수취일은 ${fmtMD(colInfo.nextDate)} (${ddayLabel(colInfo.nextDate)}) 예정입니다.`);
    }
    main = parts.join(' ');
    detail = `다음 수취일 ${fmtMD(colInfo.nextDate)} (${colInfo.nextDate || '-'})${item.lastReceivedAt ? ` · 최근 입금 ${fmtMD(item.lastReceivedAt)}` : ''}`;
  } else {
    title = '납부 처리 안내';
    badge = '이번 달 완료';
    main = `이번 달(${monthLabel(`${ym}-01`)}) 이미 납부 완료된 항목입니다.`;
    detail = '완료를 취소하려면 카드의 [완료 취소]를 눌러 주세요.';
  }
  openModal(
    `
    <div class="modal-title">
      <span>${esc(title)}</span>
      <button class="btn btn-sm" id="lClose" type="button">닫기</button>
    </div>
    <div class="lock-notice">
      <div><span class="badge badge-green">${esc(badge)}</span><strong>${esc(name)}</strong></div>
      <div class="lock-msg-main">${esc(main)}</div>
      <div class="item-meta">${esc(detail)}</div>
      ${isCol ? `<div class="item-meta">다음 수취일이 한 달 안으로 들어오면 예정 전에도 미리 수금할 수 있어요.</div>` : ''}
      ${isCol ? '<div class="item-meta">날짜 변경이 필요하면 카드를 탭해 직접 수정해 주세요.</div>' : ''}
    </div>
    <div class="modal-actions">
      <button class="btn" id="lClose2" type="button">닫기</button>
      <button class="btn btn-primary" id="lEdit" type="button">카드 수정</button>
    </div>
  `,
    opts.replace ? { replace: true } : {}
  );
  document.getElementById('lClose').onclick = () => closeModal();
  document.getElementById('lClose2').onclick = () => closeModal();
  document.getElementById('lEdit').onclick = () => {
    const st = store.get();
    const latest = isCol ? st.collections.find((c) => c.id === item.id) : st.expenses.find((e) => e.id === item.id);
    if (!latest) {
      closeModal();
      return;
    }
    if (isCol) showCollectionModal(latest, { replace: true });
    else showExpenseModal(latest, { replace: true });
  };
}

function showPaymentModal(type, item, opts = {}) {
  const isCol = type === 'collection';
  const partialMode = Boolean(opts.partial);
  const ym = currentYM();
  const today = todayLocal();
  // 혹시라도 잠긴 항목이 들어오면 모달 대신 안내로 막는다.
  const preLock = isCol ? collectionLockInfo(item, today) : expenseLockInfo(item, ym);
  if (preLock.locked) {
    showPaymentBlockedNotice(type, item, { replace: Boolean(opts.replace) });
    return;
  }
  const paid = isCol ? colPaid(item) : expPaidAt(item, ym);
  const early = isCol ? Boolean(collectionLockInfo(item, today).early) : false;
  const initDue = isCol ? suggestedColDue(item) : suggestedExpDue(item);
  const initRemain = Math.max(0, initDue - paid);
  const label = isCol ? '수금' : '납부';
  const titleTxt = partialMode ? `일부 ${label}` : early ? `미리 ${label}` : `${label} 처리`;
  const name = isCol ? `${item.code ? `${item.code}. ` : ''}${item.title}` : item.title;
  const logs = Array.isArray(item.partialLog)
    ? item.partialLog.filter((x) => x && Number(x.amount) > 0)
    : [];
  const hint = isCol
    ? item.monthlyAmount
      ? `월 수금액 ${fmtWon(item.monthlyAmount)}`
      : item.rateLabel
      ? `이율 ${item.rateLabel}`
      : ''
    : item.dueDay
    ? `매월 ${item.dueDay}일`
    : item.dueDate
    ? `기한 ${fmtMD(item.dueDate)}`
    : '';
  const nextDate = isCol ? addOneMonth(item.nextDate) : '';
  const initAmt = partialMode ? '' : initRemain > 0 ? initRemain : '';
  // 모달을 연 시점의 항목 상태 스냅샷 — 저장 직전에 최신 상태와 비교해 이미 처리가 끝났으면 막는다.
  const snapshotUpdatedAt = item.updatedAt || '';
  const snapshotState = isCol
    ? `${item.nextDate || ''}|${colPaid(item)}|${item.lastReceivedAt || ''}`
    : `${item.paidMonth || ''}|${expPaidAt(item, ym)}|${Array.isArray(item.payHistory) ? item.payHistory.length : 0}`;

  openModal(`
    <div class="modal-title">
      <span>${titleTxt}</span>
      <button class="btn btn-sm" id="pClose" type="button">닫기</button>
    </div>
    <div class="item-meta"><strong>${esc(name)}</strong>${hint ? ` · ${esc(hint)}` : ''}</div>
    ${isCol && item.nextDate ? `<div class="item-meta">이번 회차 예정일 <strong>${esc(fmtMD(item.nextDate))}</strong> (${esc(ddayLabel(item.nextDate))})${early ? ' · 예정 전 미리 수금' : ''}</div>` : ''}
    <div class="pay-box">
      <div class="field">
        <label>이번 회차 ${label}액 (원)</label>
        <input id="pDue" type="number" inputmode="numeric" value="${initDue > 0 ? initDue : ''}" placeholder="총 ${label}액을 입력" />
      </div>
      <div class="pay-row">
        <div>이미 ${isCol ? '받은' : '낸'} 금액 <strong>${fmtWon(paid)}</strong></div>
        <div>남은 금액 <strong id="pRemain" class="gold">${fmtWon(initRemain)}</strong></div>
      </div>
      <div class="field">
        <label>${label} 일자</label>
        <input id="pDate" type="date" value="${today}" />
      </div>
      <div class="field">
        <label>처리 금액 (원)</label>
        <div class="pay-input-row">
          <input id="pAmt" type="number" inputmode="numeric" value="${initAmt}" placeholder="일부만 처리할 금액" />
          <button class="btn btn-green" id="pFull" type="button">전액</button>
        </div>
      </div>
      ${logs.length ? `<div class="item-meta">이번 회차 기록: ${esc(logs.map((x) => `${fmtMD(x.date)} ${fmtWon(x.amount)}`).join(' · '))}</div>` : ''}
      <div class="pay-preview" id="pPreview"></div>
      <div class="field-msg" id="pMsg" role="status"></div>
    </div>
    <div class="modal-actions">
      <button class="btn" id="pCancel" type="button">취소</button>
      <button class="btn btn-primary" id="pSave" type="button">${titleTxt}</button>
    </div>
  `);

  const $due = document.getElementById('pDue');
  const $amt = document.getElementById('pAmt');
  const $date = document.getElementById('pDate');
  const $remain = document.getElementById('pRemain');
  const $preview = document.getElementById('pPreview');
  const $msg = document.getElementById('pMsg');
  const readDue = () => Math.max(0, Math.round(Number($due.value || 0)));
  const readDate = () => String($date.value || '');

  function updatePreview() {
    const due = readDue();
    const amt = Math.max(0, Math.round(Number($amt.value || 0)));
    const date = readDate();
    const remain = Math.max(0, due - paid);
    $remain.textContent = fmtWon(remain);
    $msg.textContent = '';
    $preview.className = 'pay-preview';
    if (due <= 0) {
      $preview.textContent = `이번 회차 ${label}액을 입력해 주세요.`;
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      $preview.textContent = `${label} 일자를 입력해 주세요.`;
      $preview.classList.add('warn');
      return;
    }
    if (paid > 0 && due < paid) {
      $preview.textContent = `이미 ${isCol ? '받은' : '낸'} 금액(${fmtWon(paid)})보다 이번 회차 금액이 작습니다.`;
      $preview.classList.add('warn');
      return;
    }
    if (amt <= 0) {
      $preview.textContent = '처리 금액을 입력하거나 [전액]을 눌러 주세요.';
      return;
    }
    if (amt > remain) {
      $preview.textContent = `남은 금액(${fmtWon(remain)})보다 많습니다.`;
      $preview.classList.add('warn');
      return;
    }
    $preview.classList.add('ok');
    if (amt === remain) {
      $preview.textContent = isCol
        ? `${fmtMD(date)} ${date < item.nextDate ? '미리 ' : ''}수금 ${fmtWon(amt)} 완료 · ${monthLabel(item.nextDate)}분(${fmtMD(item.nextDate)}) → 다음 수취일 ${fmtMD(nextDate)}`
        : `${fmtMD(date)} ${fmtWon(amt)} 전액 완료 · 이번 달(${ym}) 납부 완료로 표시합니다.`;
    } else {
      $preview.textContent = `${fmtMD(date)} 일부 ${label} · 누적 ${fmtWon(paid + amt)} / ${fmtWon(due)} · 남은 ${fmtWon(due - paid - amt)}`;
    }
  }

  $due.addEventListener('input', updatePreview);
  $amt.addEventListener('input', updatePreview);
  $date.addEventListener('input', updatePreview);
  $date.addEventListener('change', updatePreview);
  document.getElementById('pFull').onclick = () => {
    const remain = Math.max(0, readDue() - paid);
    $amt.value = remain > 0 ? String(remain) : '';
    updatePreview();
  };
  document.getElementById('pClose').onclick = () => closeModal();
  document.getElementById('pCancel').onclick = () => closeModal();
  const $save = document.getElementById('pSave');
  let saving = false;
  $save.onclick = async () => {
    if (saving) return; // 연타(더블탭) 방지
    $msg.textContent = '';
    const payDate = readDate();
    // 클로저의 옛 item이 아니라 저장소의 최신 항목을 다시 읽어 판단한다.
    const snap = store.get();
    const latest = isCol
      ? snap.collections.find((c) => c.id === item.id)
      : snap.expenses.find((e) => e.id === item.id);
    if (!latest) {
      $msg.textContent = '항목을 찾을 수 없습니다.';
      return;
    }
    const latestState = isCol
      ? `${latest.nextDate || ''}|${colPaid(latest)}|${latest.lastReceivedAt || ''}`
      : `${latest.paidMonth || ''}|${expPaidAt(latest, ym)}|${Array.isArray(latest.payHistory) ? latest.payHistory.length : 0}`;
    if ((latest.updatedAt || '') !== snapshotUpdatedAt || latestState !== snapshotState) {
      $msg.textContent = '이미 처리되었거나 항목이 변경되었습니다. 창을 닫고 다시 확인해 주세요.';
      toast('이미 처리된 항목이에요');
      return;
    }
    const lock = isCol ? collectionLockInfo(latest, todayLocal()) : expenseLockInfo(latest, currentYM());
    if (lock.locked) {
      showPaymentBlockedNotice(type, latest, { replace: true });
      return;
    }
    const plan = isCol
      ? planCollectionPayment(latest, $due.value, $amt.value, payDate)
      : planExpensePayment(latest, $due.value, $amt.value, ym, payDate);
    if (!plan.ok) {
      $msg.textContent = plan.error;
      return;
    }
    // 저장이 끝날 때까지 버튼을 즉시 잠가 두 번 호출되지 않게 한다.
    saving = true;
    $save.disabled = true;
    $save.textContent = '처리 중...';
    try {
      if (isCol) {
        const saved = store.upsertCollection(plan.update);
        toast(
          plan.full
            ? `${fmtMD(payDate)} ${fmtMD(plan.cycleDueDate)}분${plan.early ? ' 미리' : ''} 수금 완료 · 다음 ${fmtMD(plan.nextDate)}`
            : `${fmtMD(payDate)} 부분 수금 ${fmtWon(plan.amount)} · 남은 ${fmtWon(plan.remaining)}`
        );
        closeModal();
        await pushChange('collection', saved);
      } else {
        const saved = store.upsertExpense(plan.update);
        toast(
          plan.full
            ? `${fmtMD(payDate)} 납부 완료`
            : `${fmtMD(payDate)} 부분 납부 ${fmtWon(plan.amount)} · 남은 ${fmtWon(plan.remaining)}`
        );
        closeModal();
        await pushChange('expense', saved);
      }
    } finally {
      saving = false;
    }
  };
  updatePreview();
}

// 항목 카드 탭 → 수정 모달. 카드 안 버튼을 누를 때는 열지 않는다.
function bindCardOpen(el, fn) {
  el.addEventListener('click', (e) => {
    if (e.target.closest('button, input, select, textarea, a')) return;
    fn();
  });
  el.addEventListener('keydown', (e) => {
    if (e.target !== el) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  });
}

function bindViewEvents() {
  const st = store.get();
  document.getElementById('qAddCol')?.addEventListener('click', () => showCollectionModal(null));
  document.getElementById('qAddAsset')?.addEventListener('click', () => showAssetModal(null));
  document.getElementById('qAddExp')?.addEventListener('click', () => showExpenseModal(null));
  document.getElementById('btnAddCol')?.addEventListener('click', () => showCollectionModal(null));
  document.getElementById('btnAddAsset')?.addEventListener('click', () => showAssetModal(null));
  document.getElementById('btnAddExp')?.addEventListener('click', () => showExpenseModal(null));

  document.getElementById('btnCopyAbcd')?.addEventListener('click', async () => {
    const txt = buildAbcdText(st.collections);
    try {
      await navigator.clipboard.writeText(txt);
      toast('양식을 복사했어요');
    } catch {
      toast('복사 권한이 없어 직접 선택해 주세요');
    }
  });

  document.querySelectorAll('[data-col-pay]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = store.get().collections.find((c) => c.id === btn.dataset.colPay);
      if (!item) return;
      // 이번 회차 완료(오늘 완료 / 다음 수취일이 다음 달 이후)면 모달 없이 안내로 막는다.
      if (collectionLockInfo(item, todayLocal()).locked) {
        showPaymentBlockedNotice('collection', item);
        return;
      }
      showPaymentModal('collection', item);
    });
  });

  document.querySelectorAll('[data-col-partial]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = store.get().collections.find((c) => c.id === btn.dataset.colPartial);
      if (!item) return;
      if (collectionLockInfo(item, todayLocal()).locked) {
        showPaymentBlockedNotice('collection', item);
        return;
      }
      showPaymentModal('collection', item, { partial: true });
    });
  });

  document.querySelectorAll('[data-exp-pay]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = store.get().expenses.find((e) => e.id === btn.dataset.expPay);
      if (!item) return;
      if (expenseLockInfo(item, currentYM()).locked) {
        showPaymentBlockedNotice('expense', item);
        return;
      }
      showPaymentModal('expense', item);
    });
  });

  document.querySelectorAll('[data-exp-partial]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = store.get().expenses.find((e) => e.id === btn.dataset.expPartial);
      if (!item) return;
      if (expenseLockInfo(item, currentYM()).locked) {
        showPaymentBlockedNotice('expense', item);
        return;
      }
      showPaymentModal('expense', item, { partial: true });
    });
  });

  document.querySelectorAll('[data-open-col]').forEach((el) => {
    bindCardOpen(el, () => {
      const item = st.collections.find((c) => c.id === el.dataset.openCol);
      if (item) showCollectionModal(item);
    });
  });

  document.querySelectorAll('[data-open-exp]').forEach((el) => {
    bindCardOpen(el, () => {
      const item = st.expenses.find((e) => e.id === el.dataset.openExp);
      if (item) showExpenseModal(item);
    });
  });

  document.querySelectorAll('[data-open-asset]').forEach((el) => {
    bindCardOpen(el, () => {
      const item = st.assets.find((a) => a.id === el.dataset.openAsset);
      if (item) showAssetModal(item);
    });
  });

  document.querySelectorAll('[data-col-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = st.collections.find((c) => c.id === btn.dataset.colEdit);
      if (item) showCollectionModal(item);
    });
  });

  document.querySelectorAll('[data-af]').forEach((btn) => {
    btn.addEventListener('click', () => {
      assetFilter = btn.dataset.af;
      render();
    });
  });

  document.querySelectorAll('[data-asset-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = st.assets.find((a) => a.id === btn.dataset.assetEdit);
      if (item) showAssetModal(item);
    });
  });

  document.querySelectorAll('[data-ef]').forEach((btn) => {
    btn.addEventListener('click', () => {
      expenseFilter = btn.dataset.ef;
      render();
    });
  });

  document.querySelectorAll('[data-exp-toggle]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.expToggle;
      const now = Date.now();
      // 같은 버튼 연타로 완료가 곧바로 취소/재처리로 뒤집히지 않게 한다.
      if (now - (expToggleAt.get(id) || 0) < 700) return;
      expToggleAt.set(id, now);
      const item = store.get().expenses.find((e) => e.id === id);
      if (!item) return;
      const ym = currentYM();
      const today = todayLocal();
      const nextPaid = item.paidMonth === ym ? '' : ym;
      const saved = store.upsertExpense({
        ...item,
        paidMonth: nextPaid,
        paidAmount: nextPaid ? Number(item.paidAmount || 0) : 0,
        memo: nextPaid ? `${fmtMD(today)} 납부 완료` : item.memo,
      });
      toast(nextPaid ? `${fmtMD(today)} 납부 완료로 표시했어요` : '완료 표시를 취소했어요');
      await pushChange('expense', saved);
    });
  });

  document.querySelectorAll('[data-exp-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = st.expenses.find((e) => e.id === btn.dataset.expEdit);
      if (item) showExpenseModal(item);
    });
  });
}

async function pushChange(kind, item) {
  const ok = await pushOne(kind, item);
  updateSyncBadge(ok);
  return ok;
}

function updateSyncBadge(ok) {
  const pending = pendingCount();
  const offline = !ok || navigator.onLine === false;
  if (offline) {
    $syncBadge.textContent = pending ? `오프라인 · 대기 ${pending}건` : '오프라인 · 기기 저장본';
    $syncBadge.className = 'sync-badge err';
    $syncBadge.title = '오프라인 · 기기에 저장한 내용을 표시 중입니다. 연결되면 자동으로 반영됩니다.';
  } else if (pending) {
    $syncBadge.textContent = `대기 ${pending}건`;
    $syncBadge.className = 'sync-badge';
    $syncBadge.title = `대기 ${pending}건 · 연결되면 자동 반영`;
  } else {
    $syncBadge.textContent = '동기화됨';
    $syncBadge.className = 'sync-badge ok';
    $syncBadge.title = 'DB와 맞춰진 상태';
  }
}

function applyTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  render();
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.tab === currentTab) return;
    applyTab(btn.dataset.tab);
    pushHistory({ amView: 'tab', tab: currentTab });
  });
});

document.getElementById('btnSettings').addEventListener('click', showSettingsModal);

/* ---------- 안드로이드 뒤로가기 ---------- */
window.addEventListener('popstate', (ev) => {
  if (pendingHistoryBacks > 0) {
    pendingHistoryBacks--;
    return;
  }
  if (!appStarted) return;
  const state = ev.state;
  // 1) 모달이 열려 있으면 모달만 닫기
  if (isModalOpen()) closeModal({ fromHistory: true });
  // 2) 하위 탭에 있으면 히스토리에 남은 직전 탭(없으면 홈)으로
  if (state && state.amView === 'tab' && state.tab) {
    if (state.tab !== currentTab) applyTab(state.tab);
  }
});

/* ---------- 잠금 해제 후 본 화면 시작 ---------- */
let appStarted = false;

function startApp() {
  if (appStarted) return;
  appStarted = true;
  store.subscribe(render);
  render();
  try {
    history.replaceState({ amView: 'tab', tab: currentTab }, '');
  } catch {}

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // 연결이 돌아오면 쌓아 둔 변경을 바로 반영하고, 화면으로 돌아오면 한 번 맞춘다.
  window.addEventListener('online', () => {
    updateSyncBadge(true);
    syncAll().then((r) => {
      updateSyncBadge(r.ok);
      if (r.ok) toast('연결됨 · 쌓아 둔 변경을 반영했어요');
    });
  });
  window.addEventListener('offline', () => updateSyncBadge(false));
  window.addEventListener('am-sync-state', (ev) => {
    const d = ev.detail || {};
    updateSyncBadge(d.online !== false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !appStarted) return;
    const st = store.get();
    const last = st.lastSyncAt ? Date.parse(st.lastSyncAt) : 0;
    if (Date.now() - last < 20000) return;
    syncAll().then((r) => updateSyncBadge(r.ok));
  });

  updateSyncBadge(navigator.onLine !== false);
  syncAll().then((r) => updateSyncBadge(r.ok));
}

initLock(startApp);
