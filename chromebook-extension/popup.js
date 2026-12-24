/**
 * 인공지능 신호등 - 학생 전용 크롬북 확장 앱 팝업 컨트롤러
 */
(() => {
  const STORAGE_KEYS = {
    STUDENT: 'ext_student_profile_v1',
    THEME: 'ext_theme_v1'
  };

  const $ = (id) => document.getElementById(id);

  let student = null;
  let theme = 'light';
  let firebaseUrl = '';
  let classStates = {};
  let activeClass = null;

  function encodeKey(str) {
    return btoa(unescape(encodeURIComponent(String(str).trim())))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }

  function normalizeCode(code) {
    return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  }

  function normalizeUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function formatClassRoom(code3) {
    const s = String(code3 || '').trim();
    if (/^\d{3}$/.test(s)) {
      return `${parseInt(s[0], 10)}학년 ${parseInt(s.slice(1), 10)}반`;
    }
    return s;
  }

  function applyTheme(t) {
    theme = t === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    $('themeToggleBtn').textContent = theme === 'dark' ? '☀️' : '🌙';
    chrome.storage.local.set({ [STORAGE_KEYS.THEME]: theme });
  }

  function updateServerStatus() {
    const connected = Boolean(firebaseUrl);
    $('serverDot').classList.toggle('online', connected);
    $('serverStatusText').textContent = connected
      ? '학교 실시간 수업 서버 연결됨'
      : '서버 주소가 설정되지 않았습니다 (관리자 문의)';
  }

  function showSection(id) {
    ['viewStudentRegister', 'viewStudentHome'].forEach((s) => {
      $(s).classList.toggle('hidden', s !== id);
    });
  }

  function normalizeSeatNumber(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    // 구버전 4자리 학번(예: 2105)이 남아 있으면 뒤 2자리 번호(5)로 정리
    const seatStr = digits.length === 4 ? digits.slice(2) : digits;
    const n = parseInt(seatStr, 10);
    return Number.isFinite(n) && n >= 1 && n <= 99 ? String(n) : '';
  }

  function renderStudentHome() {
    if (!student) {
      showSection('viewStudentRegister');
      return;
    }
    showSection('viewStudentHome');
    $('studentProfileTitle').textContent = `${student.studentNumber}번`;

    const banner = $('liveClassBanner');
    if (activeClass && activeClass.active) {
      banner.classList.remove('hidden');
      $('liveClassTitle').textContent = `🚦 ${formatClassRoom(activeClass.classRoom)} · ${activeClass.subject} 수업 진행 중`;
      $('liveClassSub').textContent = activeClass.timer?.isLocked
        ? '🔒 시간이 종료되어 전체화면 잠금 중입니다.'
        : '모든 크롬 탭 우측 상단에 인공지능 신호등이 고정되어 있습니다.';
    } else {
      banner.classList.add('hidden');
    }

    const listEl = $('codeList');
    const codes = student.classCodes || [];
    if (codes.length === 0) {
      listEl.innerHTML = `<div style="text-align:center; padding:16px 8px; font-size:12px; color:var(--text-sub);">등록된 수업코드가 없습니다.<br><strong>＋ 수업코드</strong> 버튼을 눌러 추가해주세요.</div>`;
      return;
    }

    listEl.innerHTML = '';
    codes.forEach((code) => {
      const cls = classStates[code];
      const isAct = Boolean(cls?.active);
      const item = document.createElement('div');
      item.className = `code-item${isAct ? ' active' : ''}`;
      item.innerHTML = `
        <div>
          <div class="code-title">${cls ? `${formatClassRoom(cls.classRoom)} · ${cls.subject}` : '수업코드 연동 대기'}</div>
          <div class="code-sub">코드: <strong>${code}</strong> ${isAct ? '· 🟢 실행 중' : '· 대기 중'}</div>
        </div>
        <button class="del-btn" type="button" title="삭제">✕</button>
      `;

      item.querySelector('.del-btn').addEventListener('click', async () => {
        student.classCodes = student.classCodes.filter((c) => c !== code);
        await chrome.storage.local.set({ [STORAGE_KEYS.STUDENT]: student });
        renderStudentHome();
      });

      listEl.appendChild(item);
    });
  }

  async function init() {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.STUDENT,
      STORAGE_KEYS.THEME
    ]);

    student = stored[STORAGE_KEYS.STUDENT] || null;
    // 구버전 저장 데이터에 이름(개인정보)이 남아 있으면 즉시 제거하고 번호 전용으로 정리
    if (student && (student.name || !String(student.studentId || '').startsWith('seat_'))) {
      const seatNum = normalizeSeatNumber(student.studentNumber);
      if (seatNum) {
        student = {
          role: 'student',
          studentId: `seat_${seatNum}`,
          studentNumber: seatNum,
          classCodes: Array.isArray(student.classCodes) ? student.classCodes : []
        };
        await chrome.storage.local.set({ [STORAGE_KEYS.STUDENT]: student });
      } else {
        student = null;
        await chrome.storage.local.remove(STORAGE_KEYS.STUDENT);
      }
    }
    theme = stored[STORAGE_KEYS.THEME] || 'light';
    firebaseUrl = normalizeUrl(EXT_DEFAULT_CONFIG.firebaseDatabaseURL);

    applyTheme(theme);
    updateServerStatus();

    chrome.runtime.sendMessage({ type: 'GET_CURRENT_STATE' }, (resp) => {
      if (!chrome.runtime.lastError && resp) {
        classStates = resp.classStates || {};
        activeClass = resp.activeClass || null;
      }
      if (student) {
        renderStudentHome();
      } else {
        showSection('viewStudentRegister');
        setTimeout(() => $('studentNumberInput').focus(), 40);
      }
    });
  }

  // ---------- 이벤트 바인딩 ----------
  $('themeToggleBtn').addEventListener('click', () => {
    applyTheme(theme === 'dark' ? 'light' : 'dark');
  });

  $('studentNumberInput').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '');
  });

  $('studentRegisterForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawNum = $('studentNumberInput').value.trim();
    const errEl = $('studentRegError');
    errEl.textContent = '';

    const seatNum = normalizeSeatNumber(rawNum);
    if (!seatNum) {
      errEl.textContent = '번호는 1~99 사이의 숫자로 입력해주세요.';
      return;
    }

    student = {
      role: 'student',
      studentId: `seat_${seatNum}`,
      studentNumber: seatNum,
      classCodes: []
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.STUDENT]: student });
    renderStudentHome();
  });

  $('resetStudentBtn').addEventListener('click', async () => {
    if (!confirm('등록된 번호를 변경하시겠습니까?')) return;
    student = null;
    await chrome.storage.local.remove(STORAGE_KEYS.STUDENT);
    showSection('viewStudentRegister');
    $('studentNumberInput').value = '';
  });

  $('openAddCodeModalBtn').addEventListener('click', () => {
    $('addCodeError').textContent = '';
    $('newClassCodeInput').value = '';
    $('addCodeModal').classList.remove('hidden');
    $('newClassCodeInput').focus();
  });

  $('cancelAddCodeBtn').addEventListener('click', () => {
    $('addCodeModal').classList.add('hidden');
  });

  $('addCodeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = normalizeCode($('newClassCodeInput').value);
    const errEl = $('addCodeError');
    errEl.textContent = '';

    if (!code || code.length < 3) {
      errEl.textContent = '올바른 클래스룸 수업코드를 입력해주세요.';
      return;
    }
    if (!student.classCodes) student.classCodes = [];
    if (student.classCodes.includes(code)) {
      errEl.textContent = '이미 등록된 수업코드입니다.';
      return;
    }

    student.classCodes.push(code);
    await chrome.storage.local.set({ [STORAGE_KEYS.STUDENT]: student });
    $('addCodeModal').classList.add('hidden');
    chrome.runtime.sendMessage({ type: 'FORCE_REFRESH' }, (resp) => {
      if (!chrome.runtime.lastError && resp) {
        classStates = resp.classStates || {};
        activeClass = resp.activeClass || null;
      }
      renderStudentHome();
    });
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'AI_TRAFFIC_POPUP_SYNC') {
      classStates = msg.classStates || {};
      activeClass = msg.activeClass || null;
      if (student) renderStudentHome();
    }
  });

  document.addEventListener('DOMContentLoaded', init);
})();
