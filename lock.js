// lock.js — 잠금 화면 · 비밀번호 관리
// - 첫 비밀번호는 1234. 바꾼 비밀번호는 localStorage에 SHA-256 해시로만 저장한다.
// - 한 번 풀면 sessionStorage에 표시해 앱을 쓰는 동안은 그대로 두고,
//   앱을 새로 열면(새 세션) 다시 잠긴다. 설정에서 '지금 잠금'도 가능하다.

const PASS_KEY = 'asset-manager:lock:v1';
const SESSION_KEY = 'asset-manager:unlocked';
const PEPPER = 'am-lock-v1';
const DEFAULT_PASS = '1234';
const MIN_LEN = 4;
const MAX_LEN = 12;

/* ---------- SHA-256 (외부 라이브러리 없이) ---------- */
function sha256Utf8Bytes(s) {
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const c2 = s.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) {
        const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
        i++;
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
  }
  return out;
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256Hex(str) {
  const bytes = sha256Utf8Bytes(String(str == null ? '' : str));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
  bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = ((bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) |
              (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => ('00000000' + x.toString(16)).slice(-8))
    .join('');
}

/* ---------- 비밀번호 저장 · 확인 ---------- */
function passHash(pass) {
  return sha256Hex(`${PEPPER}|${String(pass == null ? '' : pass)}`);
}

function loadPass() {
  try {
    const raw = localStorage.getItem(PASS_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (o && typeof o.hash === 'string' && o.hash) {
      const len = Number(o.len) || MIN_LEN;
      return { hash: o.hash, len };
    }
  } catch {
    /* 손상된 값은 첫 비밀번호로 */
  }
  return null;
}

function savePass(pass) {
  const o = {
    hash: passHash(pass),
    len: String(pass).length,
    updatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(PASS_KEY, JSON.stringify(o));
  } catch {
    /* 저장 실패해도 이번 세션은 열려 있다 */
  }
  return o;
}

function currentPass() {
  return loadPass() || { hash: passHash(DEFAULT_PASS), len: DEFAULT_PASS.length };
}

function isNumericPass(pass) {
  return /^\d+$/.test(String(pass == null ? '' : pass));
}

export function hasCustomPassword() {
  return !!loadPass();
}

export function passwordLength() {
  return currentPass().len;
}

export function verifyPassword(pass) {
  return currentPass().hash === passHash(pass);
}

export function changePassword(current, next, confirm) {
  if (!verifyPassword(current)) {
    return { ok: false, msg: '현재 비밀번호가 맞지 않습니다' };
  }
  if (!isNumericPass(next) || String(next).length < MIN_LEN || String(next).length > MAX_LEN) {
    return { ok: false, msg: `새 비밀번호는 숫자 ${MIN_LEN}~${MAX_LEN}자리로 정해 주세요` };
  }
  if (String(next) !== String(confirm)) {
    return { ok: false, msg: '새 비밀번호 확인이 서로 다릅니다' };
  }
  if (verifyPassword(next)) {
    return { ok: false, msg: '지금 쓰는 비밀번호와 같습니다' };
  }
  savePass(next);
  const hint = document.getElementById('lockHint');
  if (hint) hint.classList.add('hidden');
  renderDots();
  return { ok: true, msg: '비밀번호를 바꿨어요' };
}

/* ---------- 세션 잠금 상태 ---------- */
export function isUnlocked() {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function markUnlocked() {
  try {
    sessionStorage.setItem(SESSION_KEY, '1');
  } catch {}
}

function clearUnlocked() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {}
}

/* ---------- 잠금 화면 ---------- */
let locked = true;
let entered = '';
let onUnlock = () => {};
let bound = false;

function $id(id) {
  return document.getElementById(id);
}

function renderDots() {
  const dots = $id('lockDots');
  if (!dots) return;
  const slots = Math.max(passwordLength(), entered.length, MIN_LEN);
  let html = '';
  for (let i = 0; i < slots; i++) {
    html += `<i class="${i < entered.length ? 'on' : ''}"></i>`;
  }
  dots.innerHTML = html;
}

function setMsg(text, bad) {
  const el = $id('lockMsg');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('bad', !!bad);
}

function shake() {
  const card = $id('lockCard');
  if (!card) return;
  card.classList.remove('shake');
  void card.offsetWidth;
  card.classList.add('shake');
}

function unlockApp() {
  locked = false;
  entered = '';
  markUnlocked();
  setMsg('');
  document.body.classList.remove('locked');
  window.scrollTo(0, 0);
  onUnlock();
}

function submitEntry() {
  if (!locked) return;
  if (!entered) {
    setMsg('비밀번호를 입력해 주세요');
    return;
  }
  if (verifyPassword(entered)) {
    unlockApp();
    return;
  }
  setMsg('비밀번호가 맞지 않습니다', true);
  shake();
  entered = '';
  renderDots();
}

function pressKey(key) {
  if (!locked) return;
  if (key === 'del') {
    entered = entered.slice(0, -1);
    setMsg('');
    renderDots();
    return;
  }
  if (key === 'ok') {
    submitEntry();
    return;
  }
  if (!/^[0-9]$/.test(key)) return;
  if (entered.length >= MAX_LEN) return;
  entered += key;
  setMsg('');
  renderDots();
  if (entered.length === passwordLength()) {
    setTimeout(submitEntry, 140);
  }
}

function bindOnce() {
  if (bound) return;
  bound = true;

  const screen = $id('lockScreen');
  if (screen) {
    screen.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-key]');
      if (!btn) return;
      pressKey(String(btn.dataset.key || ''));
    });
  }

  document.addEventListener('keydown', (e) => {
    if (!locked) return;
    if (/^[0-9]$/.test(e.key)) pressKey(e.key);
    else if (e.key === 'Backspace') pressKey('del');
    else if (e.key === 'Enter') pressKey('ok');
    else return;
    e.preventDefault();
  });
}

export function lockNow() {
  clearUnlocked();
  entered = '';
  locked = true;
  document.body.classList.add('locked');
  setMsg('');
  renderDots();
  window.scrollTo(0, 0);
}

export function initLock(callback) {
  onUnlock = typeof callback === 'function' ? callback : () => {};
  bindOnce();

  const hint = $id('lockHint');
  if (hint) hint.classList.toggle('hidden', hasCustomPassword());

  if (isUnlocked()) {
    locked = false;
    document.body.classList.remove('locked');
    onUnlock();
    return;
  }

  locked = true;
  document.body.classList.add('locked');
  renderDots();
  setMsg('');
}
