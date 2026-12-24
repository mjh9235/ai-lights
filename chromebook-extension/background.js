/**
 * 인공지능 신호등 - 크롬북 학생용 백그라운드 서비스 워커 (Manifest V3)
 * ---------------------------------------------------------------------
 * - 최초 등록 후 로그인 없이 자동 백그라운드 실행
 * - 등록된 모든 클래스룸 수업코드를 Firebase Realtime DB(SSE + 폴링 폴백)로 실시간 감시
 * - 교사가 수업을 선택하는 순간 이미 열려 있던 모든 탭 + 새 탭 + 다른 창에 즉시 신호등 주입
 * - 타이머 종료(또는 교사 잠금) 시 전용 전체화면 잠금 창(lock.html)을 최상단에 고정하고,
 *   학생이 다른 탭/창을 열거나 잠금 창을 닫으려 해도 즉시 전체화면으로 강제 복귀
 */
importScripts('config.js');

const STORAGE_KEYS = {
  STUDENT: 'ext_student_profile_v1',
  THEME: 'ext_theme_v1',
  FB_URL: 'ext_firebase_url_v1'
};

let studentProfile = null;
let currentTheme = 'light';
let firebaseUrl = '';
let classStates = {};      // code -> classData
let streamAborts = {};     // code -> AbortController

// 전용 전체화면 잠금 창 관리 상태
let lockWindowId = null;
let isCreatingLockWindow = false;
let lockEndTimer = null;
let chimeConsumedForCurrentLock = false; // 현재 잠금 상태에서 종료음을 이미 1회 재생했는지 여부

function normalizeUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function normalizeCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function isInjectableUrl(url) {
  return Boolean(url && (url.startsWith('http://') || url.startsWith('https://')));
}

function setByPath(obj, path, value, merge = false) {
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 0) return value;
  let curr = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!curr[p] || typeof curr[p] !== 'object') curr[p] = {};
    curr = curr[p];
  }
  const last = parts[parts.length - 1];
  if (value === null) {
    delete curr[last];
  } else if (merge && curr[last] && typeof curr[last] === 'object' && typeof value === 'object') {
    curr[last] = { ...curr[last], ...value };
  } else {
    curr[last] = value;
  }
  return obj;
}

function getActiveClass() {
  const actives = Object.values(classStates)
    .filter((c) => c && c.active)
    .sort((a, b) => (b.selectedAt || 0) - (a.selectedAt || 0));
  return actives[0] || null;
}

function isClassLocked(activeClass) {
  if (!activeClass || !activeClass.active) return false;
  const timer = activeClass.timer || {};
  return Boolean(
    timer.isLocked || (timer.isRunning && timer.endTime && Date.now() >= timer.endTime)
  );
}

// 타이머 종료 예정 시각에 정확히 잠금 창을 띄우기 위한 예약 타이머
function scheduleLockCheck(activeClass) {
  if (lockEndTimer) {
    clearTimeout(lockEndTimer);
    lockEndTimer = null;
  }
  if (!activeClass || !activeClass.active) return;
  const timer = activeClass.timer || {};
  if (timer.isRunning && timer.endTime && !timer.isLocked) {
    const delayMs = timer.endTime - Date.now();
    if (delayMs > 0 && delayMs <= 4 * 60 * 60 * 1000) {
      lockEndTimer = setTimeout(() => {
        broadcastStateToAllTabs();
      }, delayMs + 80);
    }
  }
}

// ---------- 전용 전체화면 잠금 창(lock.html) 최상단 강제 유지 ----------
async function ensureLockWindowOpen() {
  const activeClass = getActiveClass();
  if (!isClassLocked(activeClass)) {
    await closeLockWindowIfOpen();
    return;
  }

  // 이미 잠금 창이 열려 있다면 최상단 전체화면으로 강제 포커스
  if (lockWindowId !== null) {
    try {
      await chrome.windows.update(lockWindowId, { focused: true, state: 'fullscreen' });
      return;
    } catch (_) {
      lockWindowId = null;
    }
  }

  if (isCreatingLockWindow) return;
  isCreatingLockWindow = true;
  try {
    const win = await chrome.windows.create({
      url: chrome.runtime.getURL('lock.html'),
      type: 'popup',
      state: 'fullscreen',
      focused: true
    });
    lockWindowId = win?.id ?? null;
  } catch (_) {
    lockWindowId = null;
  } finally {
    isCreatingLockWindow = false;
  }
}

async function closeLockWindowIfOpen() {
  chimeConsumedForCurrentLock = false;
  if (lockWindowId === null) return;
  const idToClose = lockWindowId;
  lockWindowId = null;
  try {
    await chrome.windows.remove(idToClose);
  } catch (_) {}
}

function updateExtensionBadge(activeClass) {
  if (!activeClass) {
    chrome.action.setBadgeText({ text: '' });
    return;
  }
  if (isClassLocked(activeClass)) {
    chrome.action.setBadgeText({ text: '잠금' });
    chrome.action.setBadgeBackgroundColor({ color: '#EA4335' });
    return;
  }
  const colorMap = {
    red: { text: '빨강', bg: '#EA4335' },
    yellow: { text: '노랑', bg: '#FBBC04' },
    green: { text: '초록', bg: '#34A853' }
  };
  const info = colorMap[activeClass.light] || { text: 'ON', bg: '#1A73E8' };
  chrome.action.setBadgeText({ text: info.text });
  chrome.action.setBadgeBackgroundColor({ color: info.bg });
}

// 특정 탭에 상태 전달 (기존에 열려 있어 content.js가 없는 탭이면 즉시 주입 후 재전송)
async function sendStateToTab(tab, payload) {
  if (!tab?.id || !isInjectableUrl(tab.url)) return;
  try {
    await chrome.tabs.sendMessage(tab.id, payload);
  } catch (_) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js']
      });
      await chrome.tabs.sendMessage(tab.id, payload);
    } catch (_) {}
  }
}

async function broadcastStateToAllTabs() {
  const activeClass = getActiveClass();
  updateExtensionBadge(activeClass);
  scheduleLockCheck(activeClass);

  const payload = {
    type: 'AI_TRAFFIC_STATE_UPDATE',
    activeClass,
    theme: currentTheme,
    student: studentProfile
  };

  // 잠금 여부에 따라 전용 전체화면 잠금 창 생성 또는 종료
  if (isClassLocked(activeClass)) {
    await ensureLockWindowOpen();
  } else {
    await closeLockWindowIfOpen();
  }

  try {
    const tabs = await chrome.tabs.query({});
    await Promise.all(tabs.map((tab) => sendStateToTab(tab, payload)));
  } catch (_) {}

  // 열려 있는 팝업 및 전용 잠금 창(lock.html)에도 상태 전달
  chrome.runtime.sendMessage(payload).catch(() => {});
  chrome.runtime.sendMessage({
    type: 'AI_TRAFFIC_POPUP_SYNC',
    classStates,
    activeClass
  }).catch(() => {});
}

// ---------- Firebase Realtime Database REST + SSE 스트리밍 ----------
async function fetchClassOnce(code) {
  if (!firebaseUrl) return null;
  try {
    const res = await fetch(`${firebaseUrl}/classes/${code}.json`);
    if (!res.ok) return null;
    const data = await res.json();
    classStates[code] = data || null;
    return data;
  } catch (_) {
    return null;
  }
}

async function startStreamForCode(code) {
  if (!firebaseUrl) return;
  stopStreamForCode(code);

  const controller = new AbortController();
  streamAborts[code] = controller;

  const applyEvent = (eventType, rawJson) => {
    try {
      const payload = JSON.parse(rawJson);
      const rel = (payload.path || '/').replace(/^\/+|\/+$/g, '');
      const isPatch = eventType === 'patch';
      if (!rel) {
        if (isPatch && classStates[code] && typeof classStates[code] === 'object' && payload.data && typeof payload.data === 'object') {
          classStates[code] = { ...classStates[code], ...payload.data };
        } else {
          classStates[code] = payload.data;
        }
      } else {
        if (!classStates[code] || typeof classStates[code] !== 'object') classStates[code] = {};
        const clone = JSON.parse(JSON.stringify(classStates[code]));
        setByPath(clone, rel, payload.data, isPatch);
        classStates[code] = clone;
      }
      broadcastStateToAllTabs();
    } catch (_) {}
  };

  try {
    const res = await fetch(`${firebaseUrl}/classes/${code}.json`, {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal
    });
    if (!res.ok || !res.body) throw new Error('Stream unavailable');

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let currentEvent = 'put';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('event:')) {
          currentEvent = trimmed.slice(6).trim();
        } else if (trimmed.startsWith('data:')) {
          const dataStr = trimmed.slice(5).trim();
          if (dataStr && dataStr !== 'null' && (currentEvent === 'put' || currentEvent === 'patch')) {
            applyEvent(currentEvent, dataStr);
          }
        }
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
  }

  // 연결이 끊겼을 경우 5초 후 자동 재연결
  if (streamAborts[code] === controller) {
    setTimeout(() => {
      if (studentProfile?.classCodes?.includes(code) && firebaseUrl) {
        startStreamForCode(code);
      }
    }, 5000);
  }
}

function stopStreamForCode(code) {
  if (streamAborts[code]) {
    try { streamAborts[code].abort(); } catch (_) {}
    delete streamAborts[code];
  }
}

function stopAllStreams() {
  Object.keys(streamAborts).forEach(stopStreamForCode);
}

function normalizeSeatNumber(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  const seatStr = digits.length === 4 ? digits.slice(2) : digits;
  const n = parseInt(seatStr, 10);
  return Number.isFinite(n) && n >= 1 && n <= 99 ? String(n) : '';
}

async function sendStudentHeartbeat() {
  if (!firebaseUrl || !studentProfile || !studentProfile.classCodes?.length) return;
  const seatNum = normalizeSeatNumber(studentProfile.studentNumber);
  if (!seatNum) return;
  const seatId = `seat_${seatNum}`;
  // 개인정보 보호를 위해 이름 없이 출석 번호와 접속 시각만 전송
  const payload = {
    studentNumber: seatNum,
    lastSeen: Date.now(),
    online: true
  };
  for (const code of studentProfile.classCodes) {
    fetch(`${firebaseUrl}/classes/${code}/students/${seatId}.json`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => {});
  }
}

async function syncSubscriptions() {
  const codes = new Set((studentProfile?.classCodes || []).map(normalizeCode).filter(Boolean));

  Object.keys(streamAborts).forEach((code) => {
    if (!codes.has(code)) {
      stopStreamForCode(code);
      delete classStates[code];
    }
  });

  if (!firebaseUrl || codes.size === 0) {
    broadcastStateToAllTabs();
    return;
  }

  for (const code of codes) {
    if (!streamAborts[code]) {
      await fetchClassOnce(code);
      startStreamForCode(code);
    }
  }
  sendStudentHeartbeat();
  broadcastStateToAllTabs();
}

async function loadStateFromStorage() {
  const data = await chrome.storage.local.get([STORAGE_KEYS.STUDENT, STORAGE_KEYS.THEME, STORAGE_KEYS.FB_URL]);
  studentProfile = data[STORAGE_KEYS.STUDENT] || null;
  currentTheme = data[STORAGE_KEYS.THEME] || 'light';
  firebaseUrl = normalizeUrl(
    data[STORAGE_KEYS.FB_URL] !== undefined
      ? data[STORAGE_KEYS.FB_URL]
      : EXT_DEFAULT_CONFIG.firebaseDatabaseURL
  );
  await syncSubscriptions();
}

// ---------- 서비스 워커 수명주기 & 주기적 알람(크롬북 절전/재시작 대응) ----------
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('aiTrafficKeepalive', { periodInMinutes: 0.5 });
  loadStateFromStorage();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('aiTrafficKeepalive', { periodInMinutes: 0.5 });
  loadStateFromStorage();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'aiTrafficKeepalive') return;
  if (!studentProfile) {
    await loadStateFromStorage();
    return;
  }
  if (firebaseUrl && studentProfile.classCodes?.length) {
    for (const code of studentProfile.classCodes) {
      await fetchClassOnce(code);
      if (!streamAborts[code]) startStreamForCode(code);
    }
    await sendStudentHeartbeat();
    await broadcastStateToAllTabs();
  }
});

// 스토리지 변경 감지 (팝업에서 학생 등록/수업코드 추가/테마/서버 변경 시)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  let needResync = false;
  if (changes[STORAGE_KEYS.STUDENT]) {
    studentProfile = changes[STORAGE_KEYS.STUDENT].newValue || null;
    needResync = true;
  }
  if (changes[STORAGE_KEYS.THEME]) {
    currentTheme = changes[STORAGE_KEYS.THEME].newValue || 'light';
    broadcastStateToAllTabs();
  }
  if (changes[STORAGE_KEYS.FB_URL]) {
    firebaseUrl = normalizeUrl(changes[STORAGE_KEYS.FB_URL].newValue || '');
    stopAllStreams();
    classStates = {};
    needResync = true;
  }
  if (needResync) syncSubscriptions();
});

// 새 탭 열림 / 페이지 이동 완료 시 즉시 신호등 주입 및 잠금 창 최상단 복귀
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const activeClass = getActiveClass();
  if (isClassLocked(activeClass)) {
    ensureLockWindowOpen();
  }
  if (changeInfo.status === 'complete' && isInjectableUrl(tab.url)) {
    sendStateToTab(tab, {
      type: 'AI_TRAFFIC_STATE_UPDATE',
      activeClass,
      theme: currentTheme,
      student: studentProfile
    });
  }
});

// 다른 탭으로 전환할 때마다 신호등 즉시 동기화 & 잠금 중이면 잠금 창 강제 복귀
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const activeClass = getActiveClass();
  if (isClassLocked(activeClass)) {
    await ensureLockWindowOpen();
    return;
  }
  try {
    const tab = await chrome.tabs.get(tabId);
    await sendStateToTab(tab, {
      type: 'AI_TRAFFIC_STATE_UPDATE',
      activeClass,
      theme: currentTheme,
      student: studentProfile
    });
  } catch (_) {}
});

// 잠금 중 새 탭을 열려고 하면 즉시 잠금 창을 다시 최상단으로 복귀
chrome.tabs.onCreated.addListener(() => {
  if (isClassLocked(getActiveClass())) {
    ensureLockWindowOpen();
  }
});

// 다른 크롬 창으로 포커스를 옮기면 신호등 동기화 또는 잠금 창 즉시 최상단 복귀
chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  const activeClass = getActiveClass();
  if (isClassLocked(activeClass)) {
    if (windowId !== lockWindowId) {
      await ensureLockWindowOpen();
    }
    return;
  }
  try {
    const tabs = await chrome.tabs.query({ active: true, windowId });
    for (const tab of tabs) {
      await sendStateToTab(tab, {
        type: 'AI_TRAFFIC_STATE_UPDATE',
        activeClass,
        theme: currentTheme,
        student: studentProfile
      });
    }
  } catch (_) {}
});

// 잠금 중 학생이 전용 잠금 창을 닫으려 하면 즉시 다시 전체화면으로 재생성
chrome.windows.onRemoved.addListener((closedWindowId) => {
  if (closedWindowId === lockWindowId) {
    lockWindowId = null;
    if (isClassLocked(getActiveClass())) {
      ensureLockWindowOpen();
    }
  }
});

// Content Script / Popup / lock.html 요청 응답
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'GET_CURRENT_STATE') {
    const activeClass = getActiveClass();
    let shouldPlayTimeUpChime = false;
    // 전용 잠금 창(lock.html)이 처음 열릴 때만 이번 잠금 세션의 종료음을 1회 허용
    if (msg.source === 'lock' && isClassLocked(activeClass) && !chimeConsumedForCurrentLock) {
      chimeConsumedForCurrentLock = true;
      shouldPlayTimeUpChime = true;
    }
    sendResponse({
      activeClass,
      classStates,
      theme: currentTheme,
      student: studentProfile,
      firebaseUrl,
      shouldPlayTimeUpChime
    });
    return true;
  }

  if (msg.type === 'FORCE_REFRESH') {
    loadStateFromStorage().then(() => {
      sendResponse({
        ok: true,
        activeClass: getActiveClass(),
        classStates
      });
    });
    return true;
  }

  return false;
});

// 서비스 워커 로드 시 즉시 초기화
loadStateFromStorage();
