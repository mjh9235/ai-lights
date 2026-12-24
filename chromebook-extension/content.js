/**
 * 인공지능 신호등 - 크롬북 학생용 Content Script (모든 웹페이지 주입)
 * --------------------------------------------------------------------
 * 1) 교사가 수업을 선택하는 순간 모든 탭의 우측 상단에 3D 신호등을 "항상 위에 고정"
 * 2) 타이머 종료(또는 교사 잠금) 시 "시간이 종료되었습니다" 전체화면 잠금 오버레이를
 *    항상 최상위에 고정하여 다른 활동을 차단 (교사 해제 전까지 닫기 불가)
 * 3) Shadow DOM 격리로 모든 웹사이트(클래스룸, 문서, 검색 등)와 CSS 충돌 0%
 */
(() => {
  if (window.__AI_TRAFFIC_EXT_INJECTED__) return;
  window.__AI_TRAFFIC_EXT_INJECTED__ = true;

  const HOST_ID = 'ai-traffic-light-ext-host-root';
  const WIDGET_PREFS_KEY = 'ext_widget_prefs_v1';
  const DEFAULT_LABELS = {
    red: 'AI 사용 금지 · 스스로 생각해요',
    yellow: '제한적 AI 활용 · 아이디어/피드백만',
    green: '자유로운 AI 활용 · 창의적으로 탐구해요'
  };

  // 구두점(·, •, 쉼표, 마침표, 느낌표, 물음표 등)을 기준으로 깔끔하게 줄바꿈 처리
  function formatLabelByPunctuation(text) {
    return String(text || '')
      .trim()
      .replace(/\s*[·•]\s*/g, '\n')
      .replace(/([,.!?;:])\s+/g, '$1\n');
  }

  let hostEl = null;
  let shadow = null;
  let activeClass = null;
  let currentTheme = 'light';
  let isMinimized = false;
  let lastLightKey = null;
  let wasLocked = false;
  let tickTimer = null;
  let domGuardObserver = null;
  let audioCtx = null;

  // 드래그 상태 및 위젯 표시 설정 (모든 탭에서 공유)
  let customPos = null; // { left, top }

  function clampWidgetPos(pos, widget) {
    if (!pos || typeof pos.left !== 'number' || typeof pos.top !== 'number') return null;
    const width = (widget && widget.offsetWidth) || (isMinimized ? 130 : 158);
    const height = (widget && widget.offsetHeight) || 64;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const maxTop = Math.max(8, window.innerHeight - height - 8);
    return {
      left: Math.max(8, Math.min(maxLeft, pos.left)),
      top: Math.max(8, Math.min(maxTop, pos.top))
    };
  }

  function saveWidgetPrefs() {
    try {
      chrome.storage.local.set({
        [WIDGET_PREFS_KEY]: {
          pos: customPos,
          minimized: isMinimized
        }
      });
    } catch (_) {}
  }

  function applyWidgetLayout(widget) {
    if (!widget) return;
    widget.classList.toggle('minimized', isMinimized);
    const miniBtn = shadow && shadow.getElementById('toggleMiniBtn');
    if (miniBtn) miniBtn.textContent = isMinimized ? '+' : '−';

    if (customPos) {
      const clamped = clampWidgetPos(customPos, widget);
      if (clamped) {
        widget.style.left = `${clamped.left}px`;
        widget.style.top = `${clamped.top}px`;
        widget.style.right = 'auto';
        return;
      }
    }
    widget.style.top = '16px';
    widget.style.right = '16px';
    widget.style.left = 'auto';
  }

  // ---------- Web Audio API (CSP 안전 내장 효과음) ----------
  function playToneSequence(notes) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const now = audioCtx.currentTime;
      notes.forEach(({ freq, offset, duration, gain }) => {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);
        g.gain.setValueAtTime(0.001, now + offset);
        g.gain.exponentialRampToValueAtTime(gain || 0.14, now + offset + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
        osc.connect(g);
        g.connect(audioCtx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + duration + 0.02);
      });
    } catch (_) {}
  }

  function playClickChime() {
    playToneSequence([
      { freq: 659.25, offset: 0, duration: 0.24, gain: 0.14 },
      { freq: 523.25, offset: 0.15, duration: 0.3, gain: 0.14 }
    ]);
  }

  // ---------- 유틸 ----------
  function formatClassRoom(code3) {
    const s = String(code3 || '').trim();
    if (/^\d{3}$/.test(s)) {
      return `${parseInt(s[0], 10)}학년 ${parseInt(s.slice(1), 10)}반`;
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

  // ---------- Shadow DOM UI 생성 ----------
  function ensureHost() {
    if (hostEl && document.documentElement.contains(hostEl)) return;

    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;';
    shadow = hostEl.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = `
      *, *::before, *::after {
        box-sizing: border-box;
        font-family: 'Google Sans', 'Product Sans', 'Noto Sans KR', -apple-system, BlinkMacSystemFont, sans-serif;
      }

      .widget {
        position: fixed;
        top: 16px;
        right: 16px;
        z-index: 2147483646;
        width: 158px;
        padding: 12px 11px;
        border-radius: 24px;
        background: rgba(255, 255, 255, 0.92);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border: 1.5px solid rgba(148, 163, 184, 0.42);
        box-shadow: 0 16px 40px rgba(15, 23, 42, 0.22), 0 2px 8px rgba(15, 23, 42, 0.08);
        color: #1f2937;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 9px;
        user-select: none;
        transition: opacity 0.25s ease, transform 0.25s ease, width 0.2s ease;
      }

      .widget.dark {
        background: rgba(20, 26, 37, 0.92);
        border-color: rgba(148, 163, 184, 0.28);
        color: #f1f5f9;
        box-shadow: 0 18px 46px rgba(0, 0, 0, 0.55);
      }

      .widget.hidden {
        display: none !important;
      }

      .widget-header {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 4px;
        cursor: grab;
      }

      .widget-header:active {
        cursor: grabbing;
      }

      .badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 8px;
        border-radius: 9999px;
        font-size: 11px;
        font-weight: 700;
        background: #e8f0fe;
        color: #1a73e8;
        max-width: 106px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .widget.dark .badge {
        background: rgba(138, 180, 248, 0.18);
        color: #8ab4f8;
      }

      .mini-btn {
        border: none;
        background: transparent;
        color: #64748b;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        padding: 2px 5px;
        border-radius: 8px;
        line-height: 1;
      }

      .mini-btn:hover {
        background: rgba(148, 163, 184, 0.2);
      }

      /* 3D 신호등 몸체 (참고 코드 계승) */
      .traffic-body {
        background: linear-gradient(145deg, #2d3748, #1a202c);
        box-shadow:
          0 8px 18px rgba(0, 0, 0, 0.28),
          inset 0 2px 3px rgba(255, 255, 255, 0.15),
          inset 0 -4px 6px rgba(0, 0, 0, 0.6);
        border: 2.5px solid #4a5568;
        border-radius: 9999px;
        padding: 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .widget.minimized {
        width: auto;
        padding: 8px 10px;
        border-radius: 9999px;
        flex-direction: row;
        gap: 8px;
      }

      .widget.minimized .traffic-body {
        flex-direction: row;
        padding: 5px 8px;
        gap: 6px;
      }

      .widget.minimized .light {
        width: 18px;
        height: 18px;
        border-width: 1.5px;
      }

      .widget.minimized .label,
      .widget.minimized .badge {
        display: none;
      }

      .widget.minimized .timer {
        width: auto;
        font-size: 14px;
        padding: 3px 8px;
      }

      .light {
        width: 44px;
        height: 44px;
        border-radius: 9999px;
        position: relative;
        border: 2.5px solid #111827;
        transition: all 0.28s cubic-bezier(0.4, 0, 0.2, 1);
        box-shadow:
          inset 0 6px 10px rgba(0, 0, 0, 0.85),
          inset 0 -2px 4px rgba(255, 255, 255, 0.1),
          0 2px 3px rgba(255, 255, 255, 0.08);
      }

      .light::after {
        content: '';
        position: absolute;
        top: 10%;
        left: 18%;
        width: 35%;
        height: 22%;
        border-radius: 9999px;
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.36) 0%, rgba(255, 255, 255, 0) 100%);
        transform: rotate(-12deg);
        pointer-events: none;
      }

      .light.red { background: radial-gradient(circle at 50% 60%, #63171b, #2a080a); }
      .light.yellow { background: radial-gradient(circle at 50% 60%, #744210, #2d1604); }
      .light.green { background: radial-gradient(circle at 50% 60%, #14532d, #052010); }

      .light.red.active {
        background: radial-gradient(circle at 50% 50%, #ffffff 0%, #ff8080 35%, #ef4444 75%, #fca5a5 100%);
        box-shadow: 0 0 26px #ef4444, 0 0 10px #fca5a5, inset 0 0 12px #ffffff;
        border-color: #fee2e2;
        transform: scale(1.04);
      }

      .light.yellow.active {
        background: radial-gradient(circle at 50% 50%, #ffffff 0%, #fef08a 35%, #eab308 75%, #fde047 100%);
        box-shadow: 0 0 26px #eab308, 0 0 10px #fde047, inset 0 0 12px #ffffff;
        border-color: #fef9c3;
        transform: scale(1.04);
      }

      .light.green.active {
        background: radial-gradient(circle at 50% 50%, #ffffff 0%, #86efac 35%, #22c55e 75%, #86efac 100%);
        box-shadow: 0 0 26px #22c55e, 0 0 10px #86efac, inset 0 0 12px #ffffff;
        border-color: #dcfce7;
        transform: scale(1.04);
      }

      .label {
        font-size: 11.5px;
        font-weight: 700;
        text-align: center;
        line-height: 1.45;
        padding: 0 4px;
        white-space: pre-line;
        word-break: keep-all;
      }

      .timer {
        width: 100%;
        text-align: center;
        font-size: 20px;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        letter-spacing: 0.04em;
        padding: 5px 10px;
        border-radius: 12px;
        background: rgba(241, 245, 249, 0.9);
        color: #1f2937;
      }

      .widget.dark .timer {
        background: rgba(38, 46, 61, 0.85);
        color: #f8fafc;
      }

      .timer.urgent {
        color: #ea4335 !important;
      }

      /* 전체화면 강제 잠금 오버레이 ("시간이 종료되었습니다") */
      .lock-overlay {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        z-index: 2147483647;
        background: radial-gradient(circle at 50% 35%, rgba(30, 41, 59, 0.97), rgba(9, 13, 22, 0.995));
        backdrop-filter: blur(22px);
        -webkit-backdrop-filter: blur(22px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
        color: #ffffff;
        text-align: center;
        user-select: none;
      }

      .lock-overlay.hidden {
        display: none !important;
      }

      .lock-card {
        max-width: 540px;
        width: 100%;
        padding: 48px 34px;
        border-radius: 32px;
        background: rgba(30, 41, 59, 0.86);
        border: 2px solid rgba(234, 67, 53, 0.6);
        box-shadow: 0 0 90px rgba(234, 67, 53, 0.3), 0 28px 65px rgba(0, 0, 0, 0.65);
      }

      .lock-clock {
        font-size: 68px;
        margin-bottom: 14px;
        animation: bounce 1.4s ease-in-out infinite;
      }

      @keyframes bounce {
        0%, 100% { transform: translateY(0); }
        50% { transform: translateY(-10px); }
      }

      .lock-pill {
        display: inline-block;
        padding: 6px 14px;
        border-radius: 9999px;
        background: rgba(234, 67, 53, 0.24);
        border: 1px solid rgba(234, 67, 53, 0.55);
        color: #fca5a5;
        font-size: 13px;
        font-weight: 700;
        margin-bottom: 16px;
      }

      .lock-title {
        margin: 0 0 14px;
        font-size: clamp(28px, 4.5vw, 44px);
        font-weight: 800;
        letter-spacing: -0.02em;
        color: #ffffff;
      }

      .lock-desc {
        margin: 0;
        font-size: 16px;
        line-height: 1.65;
        color: #cbd5e1;
      }
    `;

    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <aside id="widget" class="widget hidden" aria-live="polite">
        <div id="dragHandle" class="widget-header" title="드래그하여 위치 이동">
          <span id="classBadge" class="badge">수업 중</span>
          <button id="toggleMiniBtn" class="mini-btn" type="button" title="접기/펼치기">−</button>
        </div>
        <div class="traffic-body" role="group" aria-label="인공지능 신호등">
          <div id="lightRed" class="light red"></div>
          <div id="lightYellow" class="light yellow"></div>
          <div id="lightGreen" class="light green"></div>
        </div>
        <div id="lightLabel" class="label"></div>
        <div id="timerText" class="timer">00:00</div>
      </aside>

      <div id="lockOverlay" class="lock-overlay hidden" role="alertdialog" aria-modal="true">
        <div class="lock-card">
          <div class="lock-clock">⏰</div>
          <div class="lock-pill">🔒 수업 타이머 종료 · 화면 고정됨</div>
          <h1 class="lock-title">시간이 종료되었습니다</h1>
          <p id="lockDesc" class="lock-desc">
            활동을 멈추고 선생님의 안내를 기다려 주세요.<br>
            선생님이 잠금을 해제하면 자동으로 화면이 열립니다.
          </p>
        </div>
      </div>
    `;

    shadow.appendChild(style);
    shadow.appendChild(wrapper);
    document.documentElement.appendChild(hostEl);

    // 최소화/확장 버튼 (모든 탭에 상태 저장)
    shadow.getElementById('toggleMiniBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      isMinimized = !isMinimized;
      applyWidgetLayout(shadow.getElementById('widget'));
      saveWidgetPrefs();
    });

    // 드래그 이동 지원 (기본 위치는 우측 상단 고정, 이동 후 모든 탭에 위치 저장)
    const handle = shadow.getElementById('dragHandle');
    const widget = shadow.getElementById('widget');
    let dragging = false;
    let movedDuringDrag = false;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;

    handle.addEventListener('mousedown', (e) => {
      if (e.target.id === 'toggleMiniBtn') return;
      dragging = true;
      movedDuringDrag = false;
      const rect = widget.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const left = Math.max(8, Math.min(window.innerWidth - widget.offsetWidth - 8, origLeft + (e.clientX - startX)));
      const top = Math.max(8, Math.min(window.innerHeight - widget.offsetHeight - 8, origTop + (e.clientY - startY)));
      customPos = { left, top };
      movedDuringDrag = true;
      widget.style.left = `${left}px`;
      widget.style.top = `${top}px`;
      widget.style.right = 'auto';
    });

    window.addEventListener('mouseup', () => {
      if (dragging && movedDuringDrag) {
        saveWidgetPrefs();
      }
      dragging = false;
      movedDuringDrag = false;
    });

    // 브라우저 창 크기가 바뀔 때 위젯이 화면 밖으로 벗어나지 않도록 보정
    window.addEventListener('resize', () => {
      if (shadow && customPos) {
        applyWidgetLayout(shadow.getElementById('widget'));
      }
    });

    // DOM 삭제 방지 감시자 (학생이 DevTools로 호스트 노드를 제거해도 즉시 재생성)
    if (!domGuardObserver) {
      domGuardObserver = new MutationObserver(() => {
        if ((activeClass || wasLocked) && !document.getElementById(HOST_ID)) {
          hostEl = null;
          shadow = null;
          ensureHost();
          render();
        }
      });
      domGuardObserver.observe(document.documentElement, { childList: true });
    }
  }

  // 잠금 시 모든 페이지 상호작용 차단
  function blockInteraction(e) {
    if (!wasLocked) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    return false;
  }

  function applyLockBlocking(locked) {
    if (locked) {
      window.addEventListener('keydown', blockInteraction, true);
      window.addEventListener('keyup', blockInteraction, true);
      window.addEventListener('keypress', blockInteraction, true);
      window.addEventListener('contextmenu', blockInteraction, true);
      window.addEventListener('wheel', blockInteraction, { passive: false, capture: true });
      window.addEventListener('touchmove', blockInteraction, { passive: false, capture: true });
      if (document.body) document.body.style.overflow = 'hidden';
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } else {
      window.removeEventListener('keydown', blockInteraction, true);
      window.removeEventListener('keyup', blockInteraction, true);
      window.removeEventListener('keypress', blockInteraction, true);
      window.removeEventListener('contextmenu', blockInteraction, true);
      window.removeEventListener('wheel', blockInteraction, true);
      window.removeEventListener('touchmove', blockInteraction, true);
      if (document.body) document.body.style.overflow = '';
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }

  // ---------- UI 렌더링 ----------
  function render() {
    if (!activeClass || !activeClass.active) {
      if (shadow) {
        shadow.getElementById('widget').classList.add('hidden');
        shadow.getElementById('lockOverlay').classList.add('hidden');
      }
      if (wasLocked) {
        wasLocked = false;
        applyLockBlocking(false);
      }
      return;
    }

    ensureHost();

    const widget = shadow.getElementById('widget');
    const lockOverlay = shadow.getElementById('lockOverlay');
    widget.classList.remove('hidden');
    widget.classList.toggle('dark', currentTheme === 'dark');
    applyWidgetLayout(widget);

    const badgeText = `${activeClass.classRoom || ''} · ${activeClass.subject || ''}`.replace(/^\s*·\s*/, '');
    shadow.getElementById('classBadge').textContent = badgeText || 'AI 신호등';

    // 신호등 상태 및 변경음 (여러 탭이 열려 있어도 현재 보이는 탭에서만 1회 재생)
    const light = activeClass.light || 'green';
    const lightKey = `${activeClass.code}_${light}_${activeClass.lightUpdatedAt || 0}`;
    if (lastLightKey && lastLightKey !== lightKey) {
      if (document.visibilityState === 'visible') {
        playClickChime();
      }
    }
    lastLightKey = lightKey;

    shadow.getElementById('lightRed').classList.toggle('active', light === 'red');
    shadow.getElementById('lightYellow').classList.toggle('active', light === 'yellow');
    shadow.getElementById('lightGreen').classList.toggle('active', light === 'green');

    const labels = activeClass.lightLabels || DEFAULT_LABELS;
    const rawLabel = labels[light] || DEFAULT_LABELS[light] || '';
    shadow.getElementById('lightLabel').textContent = formatLabelByPunctuation(rawLabel);

    // 타이머 & 잠금 상태 판정
    const timer = activeClass.timer || {};
    const rem = computeRemainingSec(timer);
    const timerEl = shadow.getElementById('timerText');
    timerEl.textContent = formatSeconds(rem);
    timerEl.classList.toggle('urgent', Boolean(timer.isRunning && rem > 0 && rem <= 10));

    const shouldLock = Boolean(timer.isLocked || (timer.isRunning && timer.endTime && Date.now() >= timer.endTime));

    if (shouldLock) {
      if (!wasLocked) {
        wasLocked = true;
        // 타이머 종료음은 전용 전체화면 잠금 창(lock.js)에서만 1회 재생 (중복 재생 방지)
        applyLockBlocking(true);
      }
      shadow.getElementById('lockDesc').innerHTML =
        `<strong>${formatClassRoom(activeClass.classRoom)} · ${activeClass.subject || ''}</strong> 수업 타이머가 종료되었습니다.<br>선생님이 잠금을 해제할 때까지 크롬북 활동을 멈추고 기다려 주세요.`;
      lockOverlay.classList.remove('hidden');
    } else {
      if (wasLocked) {
        wasLocked = false;
        applyLockBlocking(false);
      }
      lockOverlay.classList.add('hidden');
    }
  }

  function startTickLoop() {
    if (tickTimer) return;
    tickTimer = setInterval(() => {
      if (activeClass && activeClass.active) render();
    }, 250);
  }

  // ---------- Background와 메시지 통신 ----------
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'AI_TRAFFIC_STATE_UPDATE') {
      activeClass = msg.activeClass || null;
      if (msg.theme) currentTheme = msg.theme;
      render();
      startTickLoop();
    }
  });

  // 다른 탭에서 위젯 위치·접기 상태를 바꾸면 현재 탭에도 즉시 반영
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[WIDGET_PREFS_KEY]) return;
    const prefs = changes[WIDGET_PREFS_KEY].newValue || {};
    customPos = prefs.pos || null;
    isMinimized = Boolean(prefs.minimized);
    if (shadow) {
      applyWidgetLayout(shadow.getElementById('widget'));
    }
  });

  // 저장된 위젯 위치·접기 상태 불러오기
  chrome.storage.local.get([WIDGET_PREFS_KEY], (stored) => {
    const prefs = stored && stored[WIDGET_PREFS_KEY];
    if (prefs) {
      customPos = prefs.pos || null;
      isMinimized = Boolean(prefs.minimized);
      if (shadow) {
        applyWidgetLayout(shadow.getElementById('widget'));
      }
    }
  });

  // 초기 주입 시 현재 상태 즉시 요청
  chrome.runtime.sendMessage({ type: 'GET_CURRENT_STATE' }, (resp) => {
    if (chrome.runtime.lastError || !resp) return;
    activeClass = resp.activeClass || null;
    currentTheme = resp.theme || 'light';
    render();
    startTickLoop();
  });
})();
