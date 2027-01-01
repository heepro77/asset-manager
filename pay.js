// pay.js — 부분 수금·부분 납부 계산 (화면과 분리된 순수 함수)
// 누적 금액은 DB 스키마 변경 없이 item 객체(= am_* 테이블의 data jsonb) 안에 저장한다.
//   수금/지출 공통: cycleDue(이번 회차 금액), paidAmount(이번 회차 누적), partialLog(이번 회차 기록),
//                   payHistory(최근 처리 내역 [{ date, amount }] 마지막 40건)
//   지출: paidPeriod(누적 기준 월 YYYY-MM), paidMonth(완료한 달 YYYY-MM)

export function won(n) {
  const num = Number(n || 0);
  if (!num) return '0원';
  return `${Math.round(num).toLocaleString('ko-KR')}원`;
}

export function md(iso) {
  if (!iso) return '-';
  const parts = String(iso).split('-');
  if (parts.length !== 3) return String(iso);
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

/* ---------- 중복 수금 · 선이월 차단 + 예정 전 미리 수금 ---------- */

// 예정일까지 남은 일수 (자정 기준, toIso - fromIso)
function daysUntil(fromIso, toIso) {
  const [y1, m1, d1] = String(fromIso).split('-').map(Number);
  const [y2, m2, d2] = String(toIso).split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

// 한 회차만 미리 받을 수 있는 최대 여유(일). 이보다 먼 다음 수취일은 이미 한 회차를
// 미리 처리해 다음 회차로 넘어간 상태이므로 '두 달치 선이월'을 막는다.
export const EARLY_WINDOW_DAYS = 31;

// 수금 항목의 이번 회차 상태 판정.
//  - collectedToday: 오늘 이미 완료함(paidAmount 0 + lastReceivedAt === 오늘).
//    일부만 받은 상태(paidAmount > 0)는 오늘 나머지를 마저 받는 정상 흐름이므로 막지 않는다.
//  - nextTooFar: 다음 수취일이 오늘부터 EARLY_WINDOW_DAYS(31일)보다 멀다 → 이미 이번 회차를
//    처리해 다음 회차로 넘어간 상태. (두 달치 선이월 금지)
//  - early: 예정일이 아직 오지 않았지만(nextDate > today) 한 달 안쪽이라 '미리 수금' 가능.
export function collectionLockInfo(item, todayIso) {
  const today = String(todayIso || '');
  const paid = colPaid(item);
  const last = String((item && item.lastReceivedAt) || '');
  const nextDate = String((item && item.nextDate) || '');
  const todayValid = isIsoDate(today);
  const collectedToday = todayValid && paid === 0 && last === today;
  const lead = todayValid && isIsoDate(nextDate) ? daysUntil(today, nextDate) : 0;
  const nextTooFar = todayValid && isIsoDate(nextDate) && lead > EARLY_WINDOW_DAYS;
  const early = todayValid && isIsoDate(nextDate) && lead > 0 && !nextTooFar;
  return {
    locked: collectedToday || nextTooFar,
    collectedToday,
    nextTooFar,
    early,
    leadDays: lead,
    paid,
    lastReceivedAt: last,
    nextDate,
  };
}

// 지출 항목이 이번 달(ym) 이미 납부 완료 상태인지 판정.
export function expenseLockInfo(item, ym) {
  const paidMonth = String((item && item.paidMonth) || '');
  const locked = Boolean(paidMonth) && paidMonth === String(ym || '');
  return { locked, paidMonth };
}

export function addOneMonth(iso) {
  if (!iso) return '';
  const [y, m, day] = String(iso).split('-').map(Number);
  if (!y || !m) return '';
  const nextM = m === 12 ? 1 : m + 1;
  const nextY = m === 12 ? y + 1 : y;
  const lastDay = new Date(nextY, nextM, 0).getDate();
  const safeDay = Math.min(day || 1, lastDay);
  return `${nextY}-${String(nextM).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function isIsoDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
}

function historyOf(item) {
  return Array.isArray(item && item.payHistory) ? item.payHistory.filter((x) => x && isIsoDate(x.date) && Number(x.amount) > 0) : [];
}

function pushHistory(item, date, amount) {
  return historyOf(item).concat([{ date, amount }]).slice(-40);
}

function logOf(item) {
  return Array.isArray(item && item.partialLog) ? item.partialLog.filter((x) => x && Number(x.amount) > 0) : [];
}

/* ---------- 수금 ---------- */

export function colPaid(item) {
  return Math.max(0, Math.round(Number((item && item.paidAmount) || 0)));
}

// 이번 회차 수금액 기본값: 저장한 회차 금액 → 월 수금액 → "3.5부" 같은 이율 × 원금
export function suggestedColDue(c) {
  if (!c) return 0;
  const saved = Math.round(Number(c.cycleDue || 0));
  if (saved > 0) return saved;
  const monthly = Math.round(Number(c.monthlyAmount || 0));
  if (monthly > 0) return monthly;
  const m = String(c.rateLabel || '').match(/(\d+(?:\.\d+)?)\s*부/);
  const principal = Number(c.principal || 0);
  if (m && principal > 0) {
    return Math.round((principal * Number(m[1])) / 100);
  }
  return 0;
}

export function planCollectionPayment(item, dueInput, amountInput, payDate) {
  const due = Math.max(0, Math.round(Number(dueInput) || 0));
  const amount = Math.max(0, Math.round(Number(amountInput) || 0));
  const date = String(payDate || '');
  const paid = colPaid(item);

  if (due <= 0) return { ok: false, error: '이번 회차 수금액을 입력해 주세요.' };
  if (!isIsoDate(date)) return { ok: false, error: '수금 일자를 입력해 주세요.' };
  if (paid > 0 && due < paid) {
    return { ok: false, error: `이미 받은 금액(${won(paid)})보다 이번 회차 수금액이 작습니다.` };
  }
  const remaining = due - paid;
  if (amount <= 0) return { ok: false, error: '처리 금액을 입력해 주세요.' };
  if (amount > remaining) {
    return { ok: false, error: `남은 금액(${won(remaining)})보다 많습니다.` };
  }

  const newPaid = paid + amount;
  const full = newPaid >= due;
  const payHistory = pushHistory(item, date, amount);

  if (full) {
    // 다음 수취일은 언제 받았든 '예정일(nextDate)' 기준으로 한 달 뒤로 넘긴다.
    // (오늘 날짜 기준으로 넘기면 예정 전에 미리 받았을 때 그 달을 건너뛰게 된다)
    const cycleDue = String(item.nextDate || '');
    const next = addOneMonth(cycleDue);
    const earlyPaid = isIsoDate(cycleDue) && date < cycleDue;
    return {
      ok: true,
      full: true,
      due,
      amount,
      date,
      newPaid: due,
      remaining: 0,
      cycleDueDate: cycleDue,
      early: earlyPaid,
      nextDate: next,
      update: {
        ...item,
        cycleDue: due,
        paidAmount: 0,
        partialLog: [],
        payHistory,
        lastReceivedAt: date,
        nextDate: next,
        memo: `${md(date)} ${earlyPaid ? '미리 ' : ''}입금(${md(cycleDue)}분) → 다음 ${md(next)}`,
      },
    };
  }

  const log = logOf(item).concat([{ date, amount }]).slice(-20);
  return {
    ok: true,
    full: false,
    due,
    amount,
    date,
    newPaid,
    remaining: due - newPaid,
    update: {
      ...item,
      cycleDue: due,
      paidAmount: newPaid,
      partialLog: log,
      payHistory,
      lastReceivedAt: date,
    },
  };
}

/* ---------- 대여 수금 양식 (A~D) ---------- */

// 대여 수금 양식(A~D)에는 기호가 A·B·C·D인 대여 항목만 넣는다. 월세·직접 추가한 다른 수금은 제외.
const ABCD_CODES = ['A', 'B', 'C', 'D'];

function isAbcdLoan(c) {
  if (!c || c.active === false) return false;
  return ABCD_CODES.includes(String(c.code || '').trim().toUpperCase());
}

// 원 → 만원 표기. 정수면 소수점 없이(1050), 아니면 소수 첫째 자리까지(123.5). 천 단위 쉼표 없음.
function manwon(wonAmount) {
  const num = Number(wonAmount || 0);
  if (!(num > 0)) return '';
  const man = Math.round(num / 1000) / 10;
  return Number.isInteger(man) ? String(man) : man.toFixed(1);
}

// 괄호 안에 들어갈 월 이자(만원) 숫자 문자열. 월 수금액 → 이율("3.5부") × 원금 → 이번 회차 금액 순.
//   예: 3억 3.5부(1050), 2억 4부(800). 금액이 없으면 ''.
export function loanAmtLabel(c) {
  if (!c) return '';
  const monthly = Math.round(Number(c.monthlyAmount || 0));
  if (monthly > 0) return manwon(monthly);
  const m = String(c.rateLabel || '').match(/(\d+(?:\.\d+)?)\s*부/);
  const principal = Number(c.principal || 0);
  if (m && principal > 0) return manwon(Math.round((principal * Number(m[1])) / 100));
  return manwon(Math.round(Number(c.cycleDue || 0)));
}

// A~D 대여 수금 양식 문자열.
//   A. 3억 3.5부(1050) 만기 7/7
//   입금(12/30)
//   2/7
// title에 이미 같은 금액 괄호가 붙어 있으면 두 번 붙이지 않는다.
export function formatAbcdText(collections) {
  const loans = (Array.isArray(collections) ? collections : [])
    .filter(isAbcdLoan)
    .sort((a, b) => String(a.code || '').localeCompare(String(b.code || '')));
  return loans
    .map((c) => {
      const man = loanAmtLabel(c);
      const title = String(c.title ?? '').trimEnd();
      const already = man && new RegExp(`\\(\\s*${man.replace('.', '\\.')}\\s*\\)\\s*$`).test(title);
      const amtPart = man && !already ? `(${man})` : '';
      const mat = md(c.maturityDate);
      const tag = c.interestOnly ? '만기(이자만)' : '만기';
      const next = md(c.nextDate);
      const lastPaid = md(c.lastReceivedAt);
      return `${c.code}. ${title}${amtPart} ${tag} ${mat}\n입금(${lastPaid})\n${next}`;
    })
    .join('\n');
}

/* ---------- 지출 ---------- */

// 이번 달(ym)에 이미 낸 누적 금액. 완료된 달이거나 다른 달 기록이면 0.
export function expPaidAt(e, ym) {
  if (!e) return 0;
  if (e.paidMonth === ym) return 0;
  if (e.paidPeriod !== ym) return 0;
  return Math.max(0, Math.round(Number(e.paidAmount || 0)));
}

export function suggestedExpDue(e) {
  if (!e) return 0;
  const saved = Math.round(Number(e.cycleDue || 0));
  if (saved > 0) return saved;
  return Math.max(0, Math.round(Number(e.amount || 0)));
}

export function planExpensePayment(item, dueInput, amountInput, ym, payDate) {
  const due = Math.max(0, Math.round(Number(dueInput) || 0));
  const amount = Math.max(0, Math.round(Number(amountInput) || 0));
  const date = String(payDate || '');
  const paid = expPaidAt(item, ym);

  if (due <= 0) return { ok: false, error: '이번 회차 납부액을 입력해 주세요.' };
  if (!isIsoDate(date)) return { ok: false, error: '납부 일자를 입력해 주세요.' };
  if (paid > 0 && due < paid) {
    return { ok: false, error: `이미 낸 금액(${won(paid)})보다 이번 회차 납부액이 작습니다.` };
  }
  const remaining = due - paid;
  if (amount <= 0) return { ok: false, error: '처리 금액을 입력해 주세요.' };
  if (amount > remaining) {
    return { ok: false, error: `남은 금액(${won(remaining)})보다 많습니다.` };
  }

  const newPaid = paid + amount;
  const full = newPaid >= due;
  const payHistory = pushHistory(item, date, amount);

  if (full) {
    return {
      ok: true,
      full: true,
      due,
      amount,
      date,
      newPaid: due,
      remaining: 0,
      update: {
        ...item,
        cycleDue: due,
        paidAmount: 0,
        paidPeriod: ym,
        paidMonth: ym,
        partialLog: [],
        payHistory,
        memo: `${md(date)} 납부 완료`,
      },
    };
  }

  const log = logOf(item).concat([{ date, amount }]).slice(-20);
  return {
    ok: true,
    full: false,
    due,
    amount,
    date,
    newPaid,
    remaining: due - newPaid,
    update: {
      ...item,
      cycleDue: due,
      paidAmount: newPaid,
      paidPeriod: ym,
      paidMonth: '',
      partialLog: log,
      payHistory,
    },
  };
}
