/**
 * 인공지능 신호등 - 교사 전용 웹사이트 핵심 로직
 */
(() => {
  const SESSION_KEY = 'ai_traffic_teacher_session_v2';
  const HAS_REGISTERED_KEY = 'ai_traffic_teacher_registered_once_v1';
  const INVITE_ACCESS_KEY = 'ai_traffic_teacher_invite_access_v1';
  const THEME_KEY = 'ai_traffic_theme_v1';
  // 교사 전용 초대 링크 키(?access=...)의 SHA-256 해시값
  const TEACHER_INVITE_HASH =
    '22fdef0960cf27e89baf3d64e5faf1549bfaa5929c70982a867c72177f64fc31';
  // 교사 신규 등록 암호의 SHA-256 해시값 (소스 코드에 평문 암호를 노출하지 않기 위함)
  const TEACHER_REG_CODE_HASH =
    '6eb4aa327c71ee8f9a7b4000adf5fab46e2c769f28ac03fab1aed85f39651982';
  const LIGHT_LABELS = window.AI_TRAFFIC_CONFIG?.defaultLightLabels || {
    red: 'AI 사용 금지 · 스스로 생각해요',
    yellow: '제한적 AI 활용 · 아이디어/피드백만',
    green: '자유로운 AI 활용 · 창의적으로 탐구해요'
  };

  // ---------- 앱 상태 ----------
  const state = {
    session: null,          // { role: 'teacher', teacherId, name, subject, pin }
    teacherData: null,      // DB의 현재 교사 데이터
    activeClassCode: null,  // 교사가 현재 선택/실행 중인 수업코드
    activeClassData: null,  // 구독 중인 교사 활성 수업 데이터
    selectedGradeFilter: 'all', // 수업 목록 학년 필터 ('all' | '1' | '2' | '3' ...)
    teacherUnsub: null,
    teacherTimerTick: null
  };

  // ---------- DOM 유틸 ----------
  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  function formatClassRoom(code3) {
    const s = String(code3 || '').trim();
    if (/^\d{3}$/.test(s)) {
      const grade = parseInt(s[0], 10);
      const cls = parseInt(s.slice(1), 10);
      return `${grade}학년 ${cls}반 (${s})`;
    }
    return s;
  }

  function formatSeconds(sec) {
    const safe = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function computeRemainingSec(timer) {
    if (!timer) return 0;
    if (timer.isRunning && timer.endTime) {
      return Math.max(0, Math.ceil((timer.endTime - Date.now()) / 1000));
    }
    return Math.max(0, Math.floor(timer.remainingSec || 0));
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---------- 테마 (라이트/다크모드) ----------
  function applyTheme(theme) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem(THEME_KEY, t);

    const icon = $('themeToggleIcon');
    if (icon) icon.textContent = t === 'dark' ? '☀️' : '🌙';
    const toggleBtn = $('themeToggleBtn');
    if (toggleBtn) {
      const nextLabel = t === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환';
      toggleBtn.setAttribute('title', nextLabel);
      toggleBtn.setAttribute('aria-label', nextLabel);
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) {
      applyTheme(saved);
    } else {
      const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      applyTheme(prefersDark ? 'dark' : 'light');
    }
  }

  // ---------- 연결 상태 배지 ----------
  function updateSyncBadge() {
    const isFb = SyncEngine.isFirebaseMode();
    $('syncSettingsBtn').classList.toggle('online', isFb);
    $('syncDot').classList.toggle('online', isFb);
    $('syncModeLabel').textContent = isFb ? '실시간 동기화' : '로컬 데모 모드';
  }

  // ---------- 세션 저장/불러오기 ----------
  function saveSession(session) {
    state.session = session;
    if (session) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
  }

  function loadSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && parsed.role === 'teacher' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  // ---------- 화면 전환 (교사 전용) ----------
  function showView(viewId) {
    ['view-teacher-locked', 'view-teacher-auth', 'view-teacher-dashboard'].forEach((v) => {
      const el = $(v);
      if (el) el.classList.toggle('hidden', v !== viewId);
    });

    const accBtn = $('headerAccountBtn');
    if (viewId === 'view-teacher-dashboard' && state.session) {
      accBtn.classList.remove('hidden');
      accBtn.textContent = `👩‍🏫 ${state.session.name} · 로그아웃`;
      accBtn.title = `${state.session.name} (${state.session.subject}) 선생님 · 클릭하여 로그아웃`;
    } else {
      accBtn.classList.add('hidden');
    }
  }

  // =========================================================================
  // 교사 인증 (최초 신규 등록 / 이후 이름+핀넘버 로그인)
  // =========================================================================
  function switchTeacherAuthTab(mode) {
    const isReg = mode === 'register';
    $('tabTeacherRegister').classList.toggle('active', isReg);
    $('tabTeacherLogin').classList.toggle('active', !isReg);
    $('teacherRegisterForm').classList.toggle('hidden', !isReg);
    $('teacherLoginForm').classList.toggle('hidden', isReg);
    $('teacherRegError').textContent = '';
    $('teacherLoginError').textContent = '';
  }

  // 문자열을 SHA-256 16진수 해시로 변환 (교사 등록 코드 검증용)
  async function sha256Hex(text) {
    const encoded = new TextEncoder().encode(String(text || ''));
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  async function handleTeacherRegister(e) {
    e.preventDefault();
    const subject = $('regTeacherSubject').value.trim();
    const name = $('regTeacherName').value.trim();
    const pin = $('regTeacherPin').value.trim();
    const regCode = $('regTeacherCode') ? $('regTeacherCode').value.trim() : '';
    const errEl = $('teacherRegError');
    errEl.textContent = '';

    if (!subject || !name) {
      errEl.textContent = '과목명과 이름을 모두 입력해주세요.';
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      errEl.textContent = '핀넘버는 4자리 숫자로 입력해주세요.';
      return;
    }
    if (!regCode) {
      errEl.textContent = '교사 등록 코드를 입력해주세요.';
      if ($('regTeacherCode')) $('regTeacherCode').focus();
      return;
    }

    // 입력한 등록 코드를 SHA-256으로 해싱하여 지정된 등록 코드와 일치하는지 검증
    const enteredHash = await sha256Hex(regCode);
    if (enteredHash !== TEACHER_REG_CODE_HASH) {
      errEl.textContent = '등록 코드가 올바르지 않습니다. 교사 등록 코드를 다시 확인해주세요.';
      if ($('regTeacherCode')) {
        $('regTeacherCode').value = '';
        $('regTeacherCode').focus();
      }
      return;
    }

    const teacherId = SyncEngine.encodeKey(`${name}__${pin}`);
    try {
      const existing = await SyncEngine.get(`teachers/${teacherId}`);
      if (existing) {
        errEl.textContent = '이미 등록된 교사 계정입니다. [로그인] 탭에서 로그인해주세요.';
        return;
      }

      const teacherObj = {
        id: teacherId,
        name,
        subject,
        pin,
        createdAt: Date.now(),
        classCodes: {}
      };
      await SyncEngine.set(`teachers/${teacherId}`, teacherObj);

      localStorage.setItem(HAS_REGISTERED_KEY, '1');
      saveSession({ role: 'teacher', teacherId, name, subject, pin });
      showToast(`${name} 선생님, 등록이 완료되었습니다!`);
      await enterTeacherDashboard();
    } catch (err) {
      errEl.textContent = `저장 오류: ${err.message}`;
    }
  }

  async function handleTeacherLogin(e) {
    e.preventDefault();
    const name = $('loginTeacherName').value.trim();
    const pin = $('loginTeacherPin').value.trim();
    const errEl = $('teacherLoginError');
    errEl.textContent = '';

    if (!name || !/^\d{4}$/.test(pin)) {
      errEl.textContent = '이름과 4자리 숫자 핀넘버를 입력해주세요.';
      return;
    }

    const teacherId = SyncEngine.encodeKey(`${name}__${pin}`);
    try {
      const teacher = await SyncEngine.get(`teachers/${teacherId}`);
      if (!teacher) {
        errEl.textContent = '일치하는 교사 정보가 없습니다. 이름과 핀넘버를 확인하거나 [신규 등록]을 이용해주세요.';
        return;
      }

      localStorage.setItem(HAS_REGISTERED_KEY, '1');
      saveSession({
        role: 'teacher',
        teacherId,
        name: teacher.name,
        subject: teacher.subject,
        pin: teacher.pin
      });
      showToast(`${teacher.name} 선생님, 환영합니다!`);
      await enterTeacherDashboard();
    } catch (err) {
      errEl.textContent = `로그인 오류: ${err.message}`;
    }
  }

  // =========================================================================
  // 교사 대시보드 & 수업코드 관리
  // =========================================================================
  async function enterTeacherDashboard() {
    showView('view-teacher-dashboard');

    const teacher = await SyncEngine.get(`teachers/${state.session.teacherId}`);
    if (!teacher) {
      const recreated = {
        id: state.session.teacherId,
        name: state.session.name,
        subject: state.session.subject,
        pin: state.session.pin,
        createdAt: Date.now(),
        classCodes: {}
      };
      await SyncEngine.set(`teachers/${recreated.id}`, recreated);
      state.teacherData = recreated;
    } else {
      state.teacherData = teacher;
    }

    renderTeacherClassList();
    renderTeacherControlStage();

    // 새로고침·재접속 시 서버에 '실행 중(active: true)'으로 남아 있는 수업이 있으면 자동 복원
    await restoreActiveClassIfAny();
  }

  async function restoreActiveClassIfAny() {
    const entries = Object.values(state.teacherData?.classCodes || {});
    if (entries.length === 0) return;

    const results = await Promise.all(
      entries.map(async (item) => {
        try {
          const data = await SyncEngine.get(`classes/${item.code}`);
          return data && data.active ? { item, data } : null;
        } catch (_) {
          return null;
        }
      })
    );

    const activeList = results
      .filter(Boolean)
      .sort((a, b) => (b.data.selectedAt || 0) - (a.data.selectedAt || 0));

    if (activeList.length === 0) return;
    const latest = activeList[0];
    await selectAndStartClass(latest.item, { restore: true, existingData: latest.data });
  }

  // 학반 세자리 숫자(예: 201)에서 짧은 표기(예: 2학년 1반) 및 학년('2') 추출
  function formatClassRoomShort(code3) {
    const s = String(code3 || '').trim();
    if (/^\d{3}$/.test(s)) {
      return `${parseInt(s[0], 10)}학년 ${parseInt(s.slice(1), 10)}반`;
    }
    return s;
  }

  function extractGrade(code3) {
    const s = String(code3 || '').trim();
    return /^\d{3}$/.test(s) ? s[0] : 'etc';
  }

  function renderTeacherClassList() {
    const listEl = $('teacherClassList');
    const filterEl = $('gradeFilterTabs');
    const codesObj = state.teacherData?.classCodes || {};
    // 1차: 학반 오름차순(숫자 자연 정렬), 2차: 과목명 오름차순(한글 가나다순)
    const entries = Object.values(codesObj).sort((a, b) => {
      const roomA = String(a.classRoom || '').trim();
      const roomB = String(b.classRoom || '').trim();
      const roomCmp = roomA.localeCompare(roomB, 'ko', { numeric: true });
      if (roomCmp !== 0) return roomCmp;

      const subjA = String(a.subject || '').trim();
      const subjB = String(b.subject || '').trim();
      return subjA.localeCompare(subjB, 'ko');
    });

    if (entries.length === 0) {
      if (filterEl) {
        filterEl.innerHTML = '';
        filterEl.classList.add('hidden');
      }
      listEl.innerHTML = `
        <div style="text-align:center; padding:28px 14px; border-radius:18px; background:var(--surface-subtle); border:1px dashed var(--border-strong); color:var(--text-secondary); font-size:0.86rem;">
          아직 등록된 수업코드가 없습니다.<br>우측 상단 <strong>＋ 수업코드</strong> 버튼을 눌러 추가해보세요.
        </div>`;
      return;
    }

    // 학년별 개수 집계 및 필터 탭 렌더링 (2개 이상 학년이 등록된 경우에만 표시)
    const gradeCounts = {};
    entries.forEach((item) => {
      const g = extractGrade(item.classRoom);
      gradeCounts[g] = (gradeCounts[g] || 0) + 1;
    });
    const grades = Object.keys(gradeCounts).sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));

    if (state.selectedGradeFilter !== 'all' && !gradeCounts[state.selectedGradeFilter]) {
      state.selectedGradeFilter = 'all';
    }

    if (filterEl) {
      if (grades.length >= 2) {
        filterEl.classList.remove('hidden');
        filterEl.innerHTML = '';

        const tabs = [{ key: 'all', label: `전체 ${entries.length}` }].concat(
          grades.map((g) => ({
            key: g,
            label: g === 'etc' ? `기타 ${gradeCounts[g]}` : `${g}학년 ${gradeCounts[g]}`
          }))
        );

        tabs.forEach((tab) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.role = 'tab';
          btn.className = `grade-tab${state.selectedGradeFilter === tab.key ? ' active' : ''}`;
          btn.textContent = tab.label;
          btn.addEventListener('click', () => {
            state.selectedGradeFilter = tab.key;
            renderTeacherClassList();
          });
          filterEl.appendChild(btn);
        });
      } else {
        filterEl.innerHTML = '';
        filterEl.classList.add('hidden');
      }
    }

    const visibleEntries =
      state.selectedGradeFilter === 'all'
        ? entries
        : entries.filter((item) => extractGrade(item.classRoom) === state.selectedGradeFilter);

    listEl.innerHTML = '';
    visibleEntries.forEach((item) => {
      const isActive = state.activeClassCode === item.code;
      const card = document.createElement('div');
      card.className = `class-card compact${isActive ? ' active' : ''}`;
      card.title = `${formatClassRoom(item.classRoom)} · ${item.subject} (수업코드: ${item.code})`;
      card.innerHTML = `
        <div class="class-compact-left">
          <span class="class-badge compact-badge">${escapeHtml(formatClassRoomShort(item.classRoom))}</span>
          <span class="class-subject-inline">${escapeHtml(item.subject)}</span>
        </div>
        <div class="class-compact-right">
          ${isActive ? '<span class="live-badge compact-live"><span class="live-pulse"></span>실행 중</span>' : ''}
          <button class="delete-class-btn" type="button" title="수업코드 삭제" data-del="${item.code}">🗑️</button>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-del]')) return;
        selectAndStartClass(item);
      });

      card.querySelector('[data-del]').addEventListener('click', async (e) => {
        e.stopPropagation();
        await deleteTeacherClassCode(item.code);
      });

      listEl.appendChild(card);
    });
  }

  function openTeacherAddClassModal() {
    $('teacherAddClassError').textContent = '';
    $('teacherClassCodeInput').value = '';
    $('teacherClassRoomInput').value = '';
    $('teacherClassSubjectInput').value = state.session?.subject || '';
    $('classRoomPreview').textContent = '예시: 2학년 1반 → 201';
    $('teacherAddClassModal').classList.remove('hidden');
    setTimeout(() => $('teacherClassCodeInput').focus(), 40);
  }

  function closeTeacherAddClassModal() {
    $('teacherAddClassModal').classList.add('hidden');
  }

  async function handleTeacherAddClass(e) {
    e.preventDefault();
    const rawCode = $('teacherClassCodeInput').value;
    const code = SyncEngine.normalizeClassCode(rawCode);
    const classRoom = $('teacherClassRoomInput').value.trim();
    const subject = $('teacherClassSubjectInput').value.trim();
    const errEl = $('teacherAddClassError');
    errEl.textContent = '';

    if (!code || code.length < 3) {
      errEl.textContent = '올바른 클래스룸 수업코드를 입력해주세요. (영문/숫자 3자 이상)';
      return;
    }
    if (!/^\d{3}$/.test(classRoom)) {
      errEl.textContent = '학반은 세자리 숫자로 입력해주세요. (예: 2학년 1반 → 201)';
      return;
    }
    if (!subject) {
      errEl.textContent = '과목명을 입력해주세요.';
      return;
    }

    const entry = {
      code,
      classRoom,
      subject,
      addedAt: Date.now()
    };

    try {
      await SyncEngine.set(`teachers/${state.session.teacherId}/classCodes/${code}`, entry);

      const existingClass = await SyncEngine.get(`classes/${code}`);
      await SyncEngine.patch(`classes/${code}`, {
        code,
        classRoom,
        subject,
        teacherName: state.session.name,
        teacherId: state.session.teacherId,
        active: existingClass?.active || false,
        light: existingClass?.light || 'green',
        lightLabels: existingClass?.lightLabels || LIGHT_LABELS,
        timer: existingClass?.timer || {
          durationSec: 0,
          remainingSec: 0,
          isRunning: false,
          endTime: null,
          isLocked: false,
          updatedAt: Date.now()
        }
      });

      if (!state.teacherData.classCodes) state.teacherData.classCodes = {};
      state.teacherData.classCodes[code] = entry;
      renderTeacherClassList();
      closeTeacherAddClassModal();
      showToast(`${formatClassRoom(classRoom)} ${subject} 수업이 등록되었습니다.`);
    } catch (err) {
      errEl.textContent = `등록 오류: ${err.message}`;
    }
  }

  async function deleteTeacherClassCode(code) {
    if (!confirm(`수업코드 [${code}]를 목록에서 삭제할까요?`)) return;
    if (state.activeClassCode === code) {
      await stopActiveClassSession();
    }
    await SyncEngine.remove(`teachers/${state.session.teacherId}/classCodes/${code}`);
    if (state.teacherData?.classCodes) {
      delete state.teacherData.classCodes[code];
    }
    renderTeacherClassList();
    showToast(`수업코드 [${code}]가 삭제되었습니다.`);
  }

  async function selectAndStartClass(item, options = {}) {
    const isRestore = Boolean(options.restore);
    if (!isRestore) {
      await TrafficAudio.initAudio();
    }

    if (state.activeClassCode && state.activeClassCode !== item.code) {
      const prevCode = state.activeClassCode;
      await SyncEngine.patch(`classes/${prevCode}`, { active: false }).catch(() => {});
      await SyncEngine.patch(`classes/${prevCode}/timer`, {
        isLocked: false,
        isRunning: false,
        endTime: null
      }).catch(() => {});
      // 개인정보 보호: 이전 수업의 접속 기록 자동 삭제
      await SyncEngine.remove(`classes/${prevCode}/students`).catch(() => {});
    }

    if (state.teacherUnsub) {
      state.teacherUnsub();
      state.teacherUnsub = null;
    }
    if (state.teacherTimerTick) {
      clearInterval(state.teacherTimerTick);
      state.teacherTimerTick = null;
    }

    state.activeClassCode = item.code;

    if (isRestore && options.existingData) {
      // 자동 복원 시에는 서버의 기존 신호등·타이머·잠금 상태를 덮어쓰지 않고 그대로 이어받음
      state.activeClassData = options.existingData;
      renderTeacherControlStage();
    } else {
      const existing = await SyncEngine.get(`classes/${item.code}`);
      const initialLight = existing?.light || 'green';
      const initialTimer = existing?.timer || {
        durationSec: 0,
        remainingSec: 0,
        isRunning: false,
        endTime: null,
        isLocked: false,
        updatedAt: Date.now()
      };

      await SyncEngine.patch(`classes/${item.code}`, {
        code: item.code,
        classRoom: item.classRoom,
        subject: item.subject,
        teacherName: state.session.name,
        teacherId: state.session.teacherId,
        active: true,
        selectedAt: Date.now(),
        light: initialLight,
        lightLabels: LIGHT_LABELS,
        timer: initialTimer
      });
    }

    state.teacherUnsub = SyncEngine.subscribe(`classes/${item.code}`, (classData) => {
      if (!classData) return;
      state.activeClassData = classData;
      renderTeacherControlStage();
    });

    state.teacherTimerTick = setInterval(async () => {
      const cls = state.activeClassData;
      if (!cls || !cls.timer) return;
      const rem = computeRemainingSec(cls.timer);
      updateTeacherTimerUI(rem, cls.timer);

      if (cls.timer.isRunning && rem <= 0 && !cls.timer.isLocked) {
        const updatedTimer = {
          ...cls.timer,
          remainingSec: 0,
          isRunning: false,
          endTime: null,
          isLocked: true,
          lockedAt: Date.now(),
          updatedAt: Date.now()
        };
        cls.timer = updatedTimer;
        await SyncEngine.set(`classes/${state.activeClassCode}/timer`, updatedTimer);
        TrafficAudio.playTimeUpChime();
        $('teacherTimeUpModal').classList.remove('hidden');
      }
    }, 250);

    renderTeacherClassList();
    showToast(
      isRestore
        ? `[${formatClassRoom(item.classRoom)} · ${item.subject}] 실행 중이던 수업을 자동으로 복원했습니다.`
        : `[${formatClassRoom(item.classRoom)} · ${item.subject}] 학생 크롬북에 신호등이 고정되었습니다!`
    );
  }

  async function stopActiveClassSession() {
    if (!state.activeClassCode) return;
    const code = state.activeClassCode;
    if (state.teacherUnsub) {
      state.teacherUnsub();
      state.teacherUnsub = null;
    }
    if (state.teacherTimerTick) {
      clearInterval(state.teacherTimerTick);
      state.teacherTimerTick = null;
    }

    const currTimer = state.activeClassData?.timer || {};
    await SyncEngine.patch(`classes/${code}`, {
      active: false,
      timer: {
        ...currTimer,
        isRunning: false,
        endTime: null,
        isLocked: false,
        updatedAt: Date.now()
      }
    });
    // 개인정보 보호: 수업 종료 시 서버에 남은 학생 접속 기록을 즉시 삭제
    await SyncEngine.remove(`classes/${code}/students`).catch(() => {});

    closePresentationMode();
    state.activeClassCode = null;
    state.activeClassData = null;
    renderTeacherClassList();
    renderTeacherControlStage();
    showToast('수업을 종료했습니다. 학생 크롬북의 신호등이 해제되었습니다.');
  }

  function renderTeacherControlStage() {
    const cls = state.activeClassData;
    const hasActive = Boolean(state.activeClassCode && cls);
    $('noClassSelectedState').classList.toggle('hidden', hasActive);
    $('activeClassControl').classList.toggle('hidden', !hasActive);
    if (!hasActive) return;

    $('activeClassRoomBadge').textContent = formatClassRoom(cls.classRoom);
    $('activeClassHeading').textContent = cls.subject;
    $('activeClassCodeText').textContent = cls.code;

    const light = cls.light || '';
    ['red', 'yellow', 'green'].forEach((c) => {
      const el = $(`teacher${c[0].toUpperCase() + c.slice(1)}Light`);
      el.classList.toggle('active', light === c);
      const presentEl = $(`present${c[0].toUpperCase() + c.slice(1)}Light`);
      if (presentEl) presentEl.classList.toggle('active', light === c);
    });

    const bannerText = light ? LIGHT_LABELS[light] : '신호등을 클릭해 단계를 선택하세요';
    const banner = $('teacherLightBanner');
    banner.className = `light-status-banner ${light}`;
    banner.textContent = bannerText;

    // 전자칠판 크게 보기 모드 동기화
    const presentBadge = $('presentClassBadge');
    if (presentBadge) presentBadge.textContent = formatClassRoom(cls.classRoom);
    const presentSubject = $('presentSubject');
    if (presentSubject) presentSubject.textContent = cls.subject;
    const presentCode = $('presentCodeText');
    if (presentCode) presentCode.textContent = cls.code;
    const presentBanner = $('presentLightBanner');
    if (presentBanner) {
      presentBanner.className = `light-status-banner presentation-light-banner ${light}`;
      presentBanner.textContent = bannerText;
    }

    const rem = computeRemainingSec(cls.timer);
    updateTeacherTimerUI(rem, cls.timer || {});

    const isLocked = Boolean(cls.timer?.isLocked);
    $('lockStatusBar').classList.toggle('locked', isLocked);
    $('lockStatusTitle').textContent = isLocked
      ? '🔒 학생 크롬북 전체화면 잠금 중 ("시간이 종료되었습니다")'
      : '🔓 학생 화면 정상 활동 중';
    $('lockStatusDesc').textContent = isLocked
      ? '학생들은 다른 활동을 할 수 없습니다. 아래 버튼 또는 초기화로 해제하세요.'
      : '타이머가 종료되면 학생 크롬북이 전체화면으로 잠깁니다.';

    const lockBtn = $('manualLockToggleBtn');
    const presentLockBtn = $('presentLockToggleBtn');
    if (isLocked) {
      lockBtn.textContent = '🔓 잠금 해제';
      lockBtn.className = 'btn btn-success';
      if (presentLockBtn) {
        presentLockBtn.textContent = '🔓 잠금 해제';
        presentLockBtn.className = 'btn btn-success';
      }
    } else {
      lockBtn.textContent = '🔒 즉시 잠금';
      lockBtn.className = 'btn btn-danger';
      if (presentLockBtn) {
        presentLockBtn.textContent = '🔒 즉시 잠금';
        presentLockBtn.className = 'btn btn-danger';
      }
    }

    const studentsObj = cls.students || {};
    const now = Date.now();
    const activeStudents = Object.values(studentsObj)
      .filter((s) => s && s.lastSeen && now - s.lastSeen < 65000 && s.studentNumber)
      .sort((a, b) => Number(a.studentNumber) - Number(b.studentNumber));

    $('connectedStudentCount').textContent = String(activeStudents.length);
    const rosterEl = $('studentRosterList');
    if (activeStudents.length === 0) {
      rosterEl.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">아직 접속한 학생이 없습니다. 학생 크롬북 앱에 수업코드 <strong>${escapeHtml(cls.code)}</strong> 등록을 안내해주세요.</span>`;
    } else {
      rosterEl.innerHTML = activeStudents
        .map((s) => `<span class="student-chip"><span class="live-pulse"></span>${escapeHtml(String(s.studentNumber))}번</span>`)
        .join('');
    }
  }

  function updateTeacherTimerUI(remSec, timer) {
    const isUrgent = Boolean(timer.isRunning && remSec > 0 && remSec <= 10);
    const isWarning = Boolean(timer.isRunning && remSec > 10 && remSec <= 30);
    const formatted = formatSeconds(remSec);

    const disp = $('teacherTimerDisplay');
    disp.textContent = formatted;
    disp.classList.toggle('urgent', isUrgent);

    const presentDisp = $('presentTimerDisplay');
    if (presentDisp) {
      presentDisp.textContent = formatted;
      presentDisp.classList.toggle('urgent', isUrgent);
    }

    // 남은 시간 진행률 바 계산 및 색상 반영
    const dur = Math.max(0, Number(timer.durationSec || 0));
    const pct = dur > 0 ? Math.max(0, Math.min(100, (remSec / dur) * 100)) : 0;
    [$('teacherTimerProgress'), $('presentTimerProgress')].forEach((bar) => {
      if (!bar) return;
      bar.style.width = `${timer.isLocked ? 0 : pct}%`;
      bar.classList.toggle('urgent', Boolean(timer.isLocked || isUrgent));
      bar.classList.toggle('warning', Boolean(!timer.isLocked && isWarning));
    });

    const startBtn = $('timerStartBtn');
    const presentStartBtn = $('presentTimerStartBtn');
    const badge = $('timerStateBadge');
    const presentBadge = $('presentTimerBadge');

    let badgeText = remSec > 0 ? '준비 완료' : '대기 중';
    let badgeColor = 'var(--text-muted)';
    let btnText = '시작';
    let btnClass = 'btn btn-primary';

    if (timer.isLocked) {
      badgeText = '⏰ 시간 종료 (잠금됨)';
      badgeColor = '#ea4335';
    } else if (timer.isRunning) {
      badgeText = '▶ 진행 중';
      badgeColor = '#34a853';
      btnText = '일시정지';
      btnClass = 'btn btn-danger';
    } else if (remSec > 0 && dur > 0 && remSec < dur) {
      badgeText = '⏸ 일시정지됨';
      badgeColor = '#fbbc04';
      btnText = '계속';
    }

    badge.textContent = badgeText;
    badge.style.color = badgeColor;
    startBtn.textContent = btnText;
    startBtn.className = btnClass;

    if (presentBadge) {
      presentBadge.textContent = badgeText;
      presentBadge.style.color = badgeColor;
    }
    if (presentStartBtn) {
      presentStartBtn.textContent = btnText;
      presentStartBtn.className = btnClass;
    }
  }

  // ---------- 전자칠판용 전체화면(크게 보기) 모드 ----------
  function openPresentationMode() {
    if (!state.activeClassCode) return;
    const overlay = $('presentationOverlay');
    if (!overlay) return;
    overlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }

  function closePresentationMode() {
    const overlay = $('presentationOverlay');
    if (overlay) overlay.classList.add('hidden');
    document.body.style.overflow = '';
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  async function handleTeacherChangeLight(color) {
    if (!state.activeClassCode) return;
    TrafficAudio.playClickChime();

    ['red', 'yellow', 'green'].forEach((c) => {
      $(`teacher${c[0].toUpperCase() + c.slice(1)}Light`).classList.remove('active');
    });
    setTimeout(async () => {
      await SyncEngine.patch(`classes/${state.activeClassCode}`, {
        light: color,
        lightUpdatedAt: Date.now()
      });
    }, 45);
  }

  async function setTeacherTimerSeconds(totalSec) {
    if (!state.activeClassCode) return;
    await TrafficAudio.initAudio();
    const sec = Math.max(0, Math.floor(totalSec));
    const timer = {
      durationSec: sec,
      remainingSec: sec,
      isRunning: false,
      endTime: null,
      isLocked: false,
      updatedAt: Date.now()
    };
    await SyncEngine.set(`classes/${state.activeClassCode}/timer`, timer);
  }

  async function toggleTeacherTimer() {
    if (!state.activeClassCode || !state.activeClassData) return;
    await TrafficAudio.initAudio();
    const timer = state.activeClassData.timer || {};
    const rem = computeRemainingSec(timer);

    if (timer.isRunning) {
      await SyncEngine.set(`classes/${state.activeClassCode}/timer`, {
        ...timer,
        remainingSec: rem,
        isRunning: false,
        endTime: null,
        isLocked: false,
        updatedAt: Date.now()
      });
    } else {
      if (rem <= 0) {
        showToast('먼저 타이머 시간을 설정해주세요.');
        return;
      }
      await SyncEngine.set(`classes/${state.activeClassCode}/timer`, {
        ...timer,
        durationSec: timer.durationSec || rem,
        remainingSec: rem,
        isRunning: true,
        endTime: Date.now() + rem * 1000,
        isLocked: false,
        updatedAt: Date.now()
      });
    }
  }

  async function addOneMinuteToTimer() {
    if (!state.activeClassCode || !state.activeClassData) return;
    await TrafficAudio.initAudio();
    const timer = state.activeClassData.timer || {};
    const rem = computeRemainingSec(timer);
    const nextRem = rem + 60;
    const nextDuration = Math.max(timer.durationSec || 0, nextRem);

    if (timer.isLocked) {
      // 잠금 상태에서 +1분을 누르면 잠금을 해제하고 1분 연장 카운트다운 즉시 시작
      await SyncEngine.set(`classes/${state.activeClassCode}/timer`, {
        ...timer,
        durationSec: nextDuration,
        remainingSec: nextRem,
        isRunning: true,
        endTime: Date.now() + nextRem * 1000,
        isLocked: false,
        lockedAt: null,
        updatedAt: Date.now()
      });
      $('teacherTimeUpModal').classList.add('hidden');
      showToast('타이머를 1분 연장하고 학생 화면 잠금을 해제했습니다.');
      return;
    }

    if (timer.isRunning) {
      await SyncEngine.set(`classes/${state.activeClassCode}/timer`, {
        ...timer,
        durationSec: nextDuration,
        remainingSec: nextRem,
        isRunning: true,
        endTime: Date.now() + nextRem * 1000,
        isLocked: false,
        updatedAt: Date.now()
      });
    } else {
      await SyncEngine.set(`classes/${state.activeClassCode}/timer`, {
        ...timer,
        durationSec: nextDuration,
        remainingSec: nextRem,
        isRunning: false,
        endTime: null,
        isLocked: false,
        updatedAt: Date.now()
      });
    }
    showToast('타이머에 1분을 추가했습니다.');
  }

  async function resetTeacherTimer() {
    if (!state.activeClassCode || !state.activeClassData) return;
    await TrafficAudio.initAudio();
    const prevDur = state.activeClassData.timer?.durationSec || 0;
    await SyncEngine.set(`classes/${state.activeClassCode}/timer`, {
      durationSec: prevDur,
      remainingSec: prevDur,
      isRunning: false,
      endTime: null,
      isLocked: false,
      updatedAt: Date.now()
    });
    $('teacherTimeUpModal').classList.add('hidden');
    showToast('타이머를 초기화하고 학생 화면 잠금을 해제했습니다.');
  }

  async function setStudentLockState(shouldLock) {
    if (!state.activeClassCode || !state.activeClassData) return;
    const timer = state.activeClassData.timer || {};
    const rem = computeRemainingSec(timer);
    await SyncEngine.set(`classes/${state.activeClassCode}/timer`, {
      ...timer,
      remainingSec: shouldLock ? rem : (rem > 0 ? rem : timer.durationSec || 0),
      isRunning: false,
      endTime: null,
      isLocked: shouldLock,
      lockedAt: shouldLock ? Date.now() : null,
      updatedAt: Date.now()
    });
    if (!shouldLock) {
      $('teacherTimeUpModal').classList.add('hidden');
      showToast('모든 학생 크롬북의 화면 잠금을 해제했습니다.');
    } else {
      showToast('모든 학생 크롬북 화면을 잠갔습니다.');
    }
  }

  // ---------- 정리 & 로그아웃 ----------
  function cleanupTeacherMode() {
    if (state.teacherUnsub) { state.teacherUnsub(); state.teacherUnsub = null; }
    if (state.teacherTimerTick) { clearInterval(state.teacherTimerTick); state.teacherTimerTick = null; }
    state.activeClassCode = null;
    state.activeClassData = null;
  }

  async function handleLogout() {
    const msg = state.activeClassCode
      ? '현재 실행 중인 수업을 종료하고 로그아웃할까요?'
      : '로그아웃하고 로그인 화면으로 돌아갈까요?';
    if (!confirm(msg)) return;
    if (state.activeClassCode) {
      await stopActiveClassSession();
    }
    cleanupTeacherMode();
    saveSession(null);
    showView('view-teacher-auth');
    switchTeacherAuthTab('login');
  }

  // =========================================================================
  // 이벤트 바인딩 & 초기화
  // =========================================================================
  function bindEvents() {
    $('themeToggleBtn').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });

    $('headerAccountBtn').addEventListener('click', handleLogout);

    $('tabTeacherRegister').addEventListener('click', () => switchTeacherAuthTab('register'));
    $('tabTeacherLogin').addEventListener('click', () => switchTeacherAuthTab('login'));
    $('teacherRegisterForm').addEventListener('submit', handleTeacherRegister);
    $('teacherLoginForm').addEventListener('submit', handleTeacherLogin);

    ['regTeacherPin', 'loginTeacherPin', 'teacherClassRoomInput'].forEach((id) => {
      $(id).addEventListener('input', (e) => {
        e.target.value = e.target.value.replace(/\D/g, '');
        if (id === 'teacherClassRoomInput') {
          const val = e.target.value;
          $('classRoomPreview').textContent = /^\d{3}$/.test(val)
            ? `✓ ${formatClassRoom(val)}으로 등록됩니다.`
            : '예시: 2학년 1반 → 201 (세자리 숫자)';
        }
      });
    });

    $('openAddClassModalBtn').addEventListener('click', openTeacherAddClassModal);
    $('emptyAddClassBtn').addEventListener('click', openTeacherAddClassModal);
    $('closeTeacherAddClassModal').addEventListener('click', closeTeacherAddClassModal);
    $('cancelTeacherAddClassBtn').addEventListener('click', closeTeacherAddClassModal);
    $('teacherAddClassForm').addEventListener('submit', handleTeacherAddClass);

    $('stopClassSessionBtn').addEventListener('click', stopActiveClassSession);
    $('presentationModeBtn').addEventListener('click', openPresentationMode);
    $('exitPresentationBtn').addEventListener('click', closePresentationMode);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const overlay = $('presentationOverlay');
        if (overlay && !overlay.classList.contains('hidden')) {
          closePresentationMode();
        }
      }
    });

    ['red', 'yellow', 'green'].forEach((color) => {
      const cap = color[0].toUpperCase() + color.slice(1);
      [$(`teacher${cap}Light`), $(`present${cap}Light`)].forEach((el) => {
        if (!el) return;
        el.addEventListener('click', () => handleTeacherChangeLight(color));
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleTeacherChangeLight(color);
          }
        });
      });
    });

    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mins = parseInt(btn.dataset.minutes, 10);
        setTeacherTimerSeconds(mins * 60);
      });
    });

    $('applyCustomTimeBtn').addEventListener('click', () => {
      const m = Math.max(0, parseInt($('customMinInput').value, 10) || 0);
      const s = Math.max(0, Math.min(59, parseInt($('customSecInput').value, 10) || 0));
      setTeacherTimerSeconds(m * 60 + s);
    });

    $('timerStartBtn').addEventListener('click', toggleTeacherTimer);
    $('timerAddMinuteBtn').addEventListener('click', addOneMinuteToTimer);
    $('timerResetBtn').addEventListener('click', resetTeacherTimer);

    $('presentTimerStartBtn').addEventListener('click', toggleTeacherTimer);
    $('presentTimerAddMinBtn').addEventListener('click', addOneMinuteToTimer);
    $('presentTimerResetBtn').addEventListener('click', resetTeacherTimer);
    $('presentLockToggleBtn').addEventListener('click', () => {
      const isLocked = Boolean(state.activeClassData?.timer?.isLocked);
      setStudentLockState(!isLocked);
    });

    // 수업 실행 중 실수로 브라우저 탭을 닫거나 새로고침할 때 확인 경고 표시
    window.addEventListener('beforeunload', (e) => {
      if (state.activeClassCode) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    $('manualLockToggleBtn').addEventListener('click', () => {
      const isLocked = Boolean(state.activeClassData?.timer?.isLocked);
      setStudentLockState(!isLocked);
    });

    $('modalUnlockStudentsBtn').addEventListener('click', () => setStudentLockState(false));
    $('modalAddMinuteBtn').addEventListener('click', addOneMinuteToTimer);
    $('modalKeepLockedBtn').addEventListener('click', () => $('teacherTimeUpModal').classList.add('hidden'));

    // Firebase 연결 설정 모달
    $('syncSettingsBtn').addEventListener('click', () => {
      $('firebaseUrlInput').value = SyncEngine.getFirebaseUrl();
      $('syncSettingsError').textContent = '';
      $('syncSettingsModal').classList.remove('hidden');
    });
    $('closeSyncSettingsModal').addEventListener('click', () => $('syncSettingsModal').classList.add('hidden'));
    $('resetToDefaultConfigBtn').addEventListener('click', () => {
      localStorage.removeItem('ai_traffic_firebase_url_v1');
      updateSyncBadge();
      $('syncSettingsModal').classList.add('hidden');
      showToast('기본 서버 설정으로 복원되었습니다.');
      window.location.reload();
    });
    $('syncSettingsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = $('firebaseUrlInput').value.trim();
      const errEl = $('syncSettingsError');
      errEl.textContent = '연결 확인 중...';
      const result = await SyncEngine.testFirebaseConnection(url);
      if (!result.ok) {
        errEl.textContent = `연결 실패: ${result.error}`;
        return;
      }
      SyncEngine.setFirebaseUrl(url);
      updateSyncBadge();
      $('syncSettingsModal').classList.add('hidden');
      showToast(url ? 'Firebase 실시간 데이터베이스에 연결되었습니다!' : '로컬 데모 모드로 설정되었습니다.');
      window.location.reload();
    });
  }

  // 전용 초대 링크(?access=...) 검증 및 브라우저 인증 상태 저장
  async function verifyTeacherInviteAccess() {
    // 이미 이 브라우저에서 유효한 초대 링크로 인증된 경우 통과
    if (localStorage.getItem(INVITE_ACCESS_KEY) === TEACHER_INVITE_HASH) {
      return true;
    }

    const params = new URLSearchParams(window.location.search);
    const token = (params.get('access') || '').trim();
    if (!token) return false;

    const hashed = await sha256Hex(token);
    if (hashed !== TEACHER_INVITE_HASH) return false;

    // 인증 저장 후 주소창에서 ?access=... 제거 (전자칠판 공유 시 비밀키 노출 방지)
    localStorage.setItem(INVITE_ACCESS_KEY, TEACHER_INVITE_HASH);
    params.delete('access');
    const cleanQuery = params.toString();
    const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
    window.history.replaceState({}, document.title, cleanUrl);
    return true;
  }

  // ---------- 부트스트랩 ----------
  async function init() {
    initTheme();
    updateSyncBadge();
    bindEvents();

    if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
      const swPath = window.location.pathname.includes('/teacher') ? '../sw.js' : './sw.js';
      navigator.serviceWorker.register(swPath).catch(() => {});
    }

    // 전용 초대 링크 인증 확인 (미인증 시 로그인/대시보드 접근 차단)
    const allowed = await verifyTeacherInviteAccess();
    if (!allowed) {
      showView('view-teacher-locked');
      return;
    }

    const saved = loadSession();
    if (saved) {
      state.session = saved;
      await enterTeacherDashboard();
    } else {
      showView('view-teacher-auth');
      // 최초 방문이면 '신규 등록', 등록한 적이 있으면 '로그인' 탭을 기본 표시
      const hasRegistered = Boolean(localStorage.getItem(HAS_REGISTERED_KEY));
      switchTeacherAuthTab(hasRegistered ? 'login' : 'register');
    }
  }

  window.addEventListener('DOMContentLoaded', init);
})();
