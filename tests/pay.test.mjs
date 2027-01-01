// pay.js 단위 테스트 — 예정 전 미리 수금 / 다음 수취일 이월 / 선이월 차단
// 실행: node --experimental-default-type=module tests/pay.test.mjs
import assert from 'node:assert/strict';
import {
  collectionLockInfo,
  planCollectionPayment,
  planExpensePayment,
  expenseLockInfo,
  addOneMonth,
  suggestedColDue,
  EARLY_WINDOW_DAYS,
  loanAmtLabel,
  formatAbcdText,
} from '../pay.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

const colA = {
  id: 't_A',
  code: 'A',
  title: '3억 3.5부',
  kind: 'loan_interest',
  principal: 300000000,
  rateLabel: '3.5부',
  monthlyAmount: 10500000,
  nextDate: '2027-01-07',
  active: true,
  lastReceivedAt: '2026-12-07',
};

test('오늘이 예정일보다 전이어도 한 달 안이면 미리 수금 가능 (잠금 아님)', () => {
  const info = collectionLockInfo(colA, '2026-12-30');
  assert.equal(info.locked, false);
  assert.equal(info.early, true);
  assert.equal(info.nextTooFar, false);
  assert.equal(info.leadDays, 8);
});

test('예정일이 한 달(31일)보다 멀면 이미 다음 회차 → 선이월 잠금', () => {
  assert.equal(collectionLockInfo({ ...colA, nextDate: '2027-01-31' }, '2026-12-30').locked, true); // 32일
  assert.equal(collectionLockInfo({ ...colA, nextDate: '2027-01-31' }, '2026-12-30').nextTooFar, true);
  assert.equal(collectionLockInfo({ ...colA, nextDate: '2027-01-30' }, '2026-12-30').locked, false); // 31일
  assert.equal(EARLY_WINDOW_DAYS, 31);
});

test('예정일 당일과 지난 회차는 미리 수금이 아니라 일반 수금', () => {
  const dueToday = collectionLockInfo({ ...colA, nextDate: '2026-12-30' }, '2026-12-30');
  assert.equal(dueToday.early, false);
  assert.equal(dueToday.locked, false);
  const overdue = collectionLockInfo({ ...colA, nextDate: '2026-12-20' }, '2026-12-30');
  assert.equal(overdue.early, false);
  assert.equal(overdue.locked, false);
});

test('오늘 이미 수금한 항목은 같은 날 다시 잠금(중복 수금 방지)', () => {
  const info = collectionLockInfo({ ...colA, lastReceivedAt: '2026-12-30' }, '2026-12-30');
  assert.equal(info.collectedToday, true);
  assert.equal(info.locked, true);
  // 일부 받은 상태면 오늘 나머지 마저 받는 건 허용
  const partial = collectionLockInfo({ ...colA, paidAmount: 1000000, lastReceivedAt: '2026-12-30' }, '2026-12-30');
  assert.equal(partial.locked, false);
});

test('미리 수금: 1/7 예정분을 12/30에 받으면 최근 입금=12/30, 다음 수취일=2/7', () => {
  const plan = planCollectionPayment(colA, 10500000, 10500000, '2026-12-30');
  assert.equal(plan.ok, true);
  assert.equal(plan.full, true);
  assert.equal(plan.early, true);
  assert.equal(plan.cycleDueDate, '2027-01-07');
  assert.equal(plan.update.lastReceivedAt, '2026-12-30');
  assert.equal(plan.update.nextDate, '2027-02-07');
  assert.match(plan.update.memo, /12\/30 미리 입금\(1\/7분\) → 다음 2\/7/);
  assert.equal(suggestedColDue(plan.update), 10500000);
});

test('미리 수금 후에는 다음 회차(2/7)가 한 달 넘게 남아 잠기고, 1/7이 지나면 풀린다', () => {
  const plan = planCollectionPayment(colA, 10500000, 10500000, '2026-12-30');
  const after = plan.update;
  assert.equal(collectionLockInfo(after, '2026-12-30').locked, true); // 같은 날/다음 날
  assert.equal(collectionLockInfo(after, '2026-12-31').locked, true);
  assert.equal(collectionLockInfo(after, '2027-01-06').locked, true); // 32일 남음
  assert.equal(collectionLockInfo(after, '2027-01-07').locked, false); // 31일 → 미리 수금 가능
  assert.equal(collectionLockInfo(after, '2027-01-07').early, true);
});

test('예정일 전(같은 달) 수금: 12/30 예정분을 12/28에 받으면 다음은 1/30', () => {
  const item = { ...colA, nextDate: '2026-12-30', cycleDue: 8000000 };
  const plan = planCollectionPayment(item, 8000000, 8000000, '2026-12-28');
  assert.equal(plan.early, true);
  assert.equal(plan.update.lastReceivedAt, '2026-12-28');
  assert.equal(plan.update.nextDate, '2027-01-30');
  assert.equal(collectionLockInfo(plan.update, '2026-12-28').locked, true); // 33일 → 선이월 차단
});

test('예정일 당일 수금과 지난 날짜 수금도 예정일 기준으로 한 달 뒤로 이월', () => {
  const onDue = planCollectionPayment({ ...colA, nextDate: '2026-12-30' }, 8000000, 8000000, '2026-12-30');
  assert.equal(onDue.early, false);
  assert.equal(onDue.update.nextDate, '2027-01-30');
  assert.doesNotMatch(onDue.update.memo, /미리/);

  const late = planCollectionPayment({ ...colA, nextDate: '2026-11-30' }, 8000000, 8000000, '2026-12-30');
  assert.equal(late.early, false);
  assert.equal(late.update.nextDate, '2026-12-30');
});

test('미리 일부 수금 → 남은 금액 마저 받으면 그때 다음 수취일 이월', () => {
  const partial = planCollectionPayment(colA, 10500000, 5000000, '2026-12-30');
  assert.equal(partial.ok, true);
  assert.equal(partial.full, false);
  assert.equal(partial.update.paidAmount, 5000000);
  assert.equal(partial.update.nextDate, '2027-01-07');
  assert.equal(partial.update.lastReceivedAt, '2026-12-30');
  assert.equal(collectionLockInfo(partial.update, '2026-12-30').locked, false);

  const rest = planCollectionPayment(partial.update, 10500000, 5500000, '2026-12-30');
  assert.equal(rest.ok, true);
  assert.equal(rest.full, true);
  assert.equal(rest.update.nextDate, '2027-02-07');
  assert.equal(rest.update.paidAmount, 0);
  assert.equal(rest.update.payHistory.length, 2);
});

test('남은 금액보다 많이/0원/예정일 기준 잘못된 입력은 거절', () => {
  assert.equal(planCollectionPayment(colA, 10500000, 11000000, '2026-12-30').ok, false);
  assert.equal(planCollectionPayment(colA, 10500000, 0, '2026-12-30').ok, false);
  assert.equal(planCollectionPayment(colA, 10500000, 1000, '').ok, false);
  assert.equal(planCollectionPayment(colA, 0, 1000, '2026-12-30').ok, false);
});

test('addOneMonth는 말일 보정', () => {
  assert.equal(addOneMonth('2026-12-31'), '2027-01-31');
  assert.equal(addOneMonth('2027-01-31'), '2027-02-28');
  assert.equal(addOneMonth('2027-03-30'), '2027-04-30');
  assert.equal(addOneMonth('2027-01-07'), '2027-02-07');
});

test('지출 납부 로직은 그대로 동작', () => {
  const exp = { id: 'e1', amount: 600000, dueDay: 10, paidMonth: '', cycleDue: 0 };
  assert.equal(expenseLockInfo(exp, '2026-12').locked, false);
  const plan = planExpensePayment(exp, 600000, 600000, '2026-12', '2026-12-30');
  assert.equal(plan.ok, true);
  assert.equal(plan.full, true);
  assert.equal(plan.update.paidMonth, '2026-12');
  assert.equal(expenseLockInfo(plan.update, '2026-12').locked, true);
});

/* ---------- A~D 대여 수금 양식: 제목 뒤 월 이자(만원) 괄호 ---------- */

// 2027-01-01 시점 am_collections의 A~D 실제 값(읽기 전용 조회본)
const liveRows = [
  { id: 'col_D', code: 'D', title: '1억 4.5부', active: true, principal: 100000000, rateLabel: '4.5부', monthlyAmount: 4500000, cycleDue: 0, nextDate: '2027-01-29', maturityDate: '2027-03-29', interestOnly: false, lastReceivedAt: '2026-12-01' },
  { id: 'col_B', code: 'B', title: '2억 3.5부', active: true, principal: 200000000, rateLabel: '3.5부', monthlyAmount: 7000000, cycleDue: 7000000, nextDate: '2027-02-01', maturityDate: '2027-07-01', interestOnly: false, lastReceivedAt: '2026-12-30' },
  { id: 'col_RENT_KT', code: '월세3', title: '킨텍스 월세', active: true, principal: 0, rateLabel: '매월 19일', monthlyAmount: 2650000, cycleDue: 0, nextDate: '2027-01-19', maturityDate: '', interestOnly: false, lastReceivedAt: '2026-12-21' },
  { id: 'col_A', code: 'A', title: '3억 3.5부', active: true, principal: 300000000, rateLabel: '3.5부', monthlyAmount: 10500000, cycleDue: 10500000, nextDate: '2027-02-07', maturityDate: '2027-07-07', interestOnly: false, lastReceivedAt: '2026-12-30' },
  { id: 'col_C', code: 'C', title: '2억 4부', active: true, principal: 200000000, rateLabel: '4부', monthlyAmount: 8000000, cycleDue: 8000000, nextDate: '2027-01-30', maturityDate: '2027-03-30', interestOnly: true, lastReceivedAt: '2026-12-29' },
  { id: 'col_old', code: 'Z', title: '중지한 대여', active: false, principal: 50000000, rateLabel: '3부', monthlyAmount: 1500000, nextDate: '2027-01-05', maturityDate: '2027-06-05', interestOnly: false, lastReceivedAt: '2026-12-05' },
];

test('A~D 양식: 사용자가 요청한 형식 그대로 (제목 뒤 괄호 만원·입금 줄·다음 날짜)', () => {
  assert.equal(
    formatAbcdText(liveRows),
    [
      'A. 3억 3.5부(1050) 만기 7/7',
      '입금(12/30)',
      '2/7',
      'B. 2억 3.5부(700) 만기 7/1',
      '입금(12/30)',
      '2/1',
      'C. 2억 4부(800) 만기(이자만) 3/30',
      '입금(12/29)',
      '1/30',
      'D. 1억 4.5부(450) 만기 3/29',
      '입금(12/1)',
      '1/29',
    ].join('\n')
  );
});

test('loanAmtLabel: 월 수금액(만원) 우선, 없으면 이율×원금, 그다음 이번 회차 금액', () => {
  assert.equal(loanAmtLabel(colA), '1050'); // 10,500,000원 → 1050 (쉼표 없음)
  assert.equal(loanAmtLabel({ ...colA, monthlyAmount: 0 }), '1050'); // 3.5부 × 3억
  assert.equal(loanAmtLabel({ ...colA, monthlyAmount: 0, rateLabel: '' }), '');
  assert.equal(loanAmtLabel({ ...colA, monthlyAmount: 0, rateLabel: '', cycleDue: 5000000 }), '500');
  assert.equal(loanAmtLabel({ ...colA, monthlyAmount: 0, principal: 0, rateLabel: '' }), '');
  assert.equal(loanAmtLabel({ ...colA, monthlyAmount: 1234500 }), '123.5'); // 만원 미만은 소수 첫째 자리
  assert.equal(loanAmtLabel({ ...colA, monthlyAmount: 0, rateLabel: '4부', principal: 200000000 }), '800');
});

test('A~D 양식: 입금 이력 없으면 입금(-), 만기·다음 날짜 없으면 -', () => {
  const txt = formatAbcdText([{ code: 'A', title: '3억 3.5부', monthlyAmount: 10500000, nextDate: '', maturityDate: '', lastReceivedAt: '' }]);
  assert.equal(txt, 'A. 3억 3.5부(1050) 만기 -\n입금(-)\n-');
  assert.equal(formatAbcdText([{ code: 'B', title: 'x', monthlyAmount: 0, lastReceivedAt: null, nextDate: '2027-01-01', maturityDate: '2027-01-01' }]), 'B. x 만기 1/1\n입금(-)\n1/1');
});

test('A~D 양식: title에 같은 금액 괄호가 이미 있으면 두 번 붙이지 않는다', () => {
  const txt = formatAbcdText([{ code: 'A', title: '3억 3.5부(1050)', monthlyAmount: 10500000, nextDate: '2027-02-07', maturityDate: '2027-07-07', lastReceivedAt: '2026-12-30' }]);
  assert.equal(txt, 'A. 3억 3.5부(1050) 만기 7/7\n입금(12/30)\n2/7');
  // 다른 금액 괄호는 새 금액을 붙인다
  const other = formatAbcdText([{ code: 'A', title: '3억 3.5부(999)', monthlyAmount: 10500000, nextDate: '2027-02-07', maturityDate: '2027-07-07', lastReceivedAt: '2026-12-30' }]);
  assert.match(other, /^A\. 3억 3\.5부\(999\)\(1050\) 만기 7\/7/);
});

test('A~D 양식: A·B·C·D만, 비활성 제외, 코드 순 정렬, 빈 목록은 빈 문자열', () => {
  const txt = formatAbcdText(liveRows);
  assert.equal(txt.includes('월세3'), false);
  assert.equal(txt.includes('중지한 대여'), false);
  assert.deepEqual(txt.split('\n').filter((l) => /^[A-D]\. /.test(l)).map((l) => l[0]), ['A', 'B', 'C', 'D']);
  assert.equal(formatAbcdText([]), '');
  assert.equal(formatAbcdText(null), '');
});

console.log(`\n${passed} tests passed`);
