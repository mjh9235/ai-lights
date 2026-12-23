/**
 * 인공지능 신호등 - 전용 전체화면 잠금 창(lock.html) 스크립트
 * -------------------------------------------------------------------
 * - 타이머 종료 또는 교사 즉시 잠금 시 최상단 전체화면으로 열립니다.
 * - 키보드·우클릭·스크롤을 차단하고, 교사가 잠금을 해제하면 자동으로 닫힙니다.
 */
(() => {
  const lockDescEl = document.getElementById('lockDesc');

  function formatClassRoom(code3) {
    const s = String(code3 || '').trim();
    if (/^\d{3}$/.test(s)) {
      return `${parseInt(s[0], 10)}학년 ${parseInt(s.slice(1), 10)}반`;
    }
    return s;
  }

  function isLockedState(activeClass) {
    if (!activeClass || !activeClass.active) return false;
    const timer = activeClass.timer || {};
    return Boolean(
      timer.isLocked || (timer.isRunning && timer.endTime && Date.now() >= timer.endTime)
    );
  }

  function updateView(activeClass) {
    if (!isLockedState(activeClass)) {
      window.close();
      return;
    }
    const room = formatClassRoom(activeClass.classRoom);
    const subj = activeClass.subject || '';
    const prefix = [room, subj].filter(Boolean).join(' · ');
    if (lockDescEl) {
      lockDescEl.innerHTML = prefix
        ? `<strong>${prefix}</strong> 수업 타이머가 종료되었습니다.<br>선생님이 잠금을 해제할 때까지 크롬북 활동을 멈추고 기다려 주세요.`
        : '활동을 멈추고 선생님의 안내를 기다려 주세요.<br>선생님이 잠금을 해제하면 자동으로 화면이 열립니다.';
    }
  }

  // 타이머 종료 차임벨 (Web Audio API)
  function playTimeUpChime() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime;
      const notes = [
        { freq: 523.25, offset: 0, duration: 0.36, gain: 0.16 },
        { freq: 659.25, offset: 0.26, duration: 0.36, gain: 0.16 },
        { freq: 783.99, offset: 0.52, duration: 0.36, gain: 0.16 },
        { freq: 1046.5, offset: 0.8, duration: 1.0, gain: 0.2 }
      ];
      notes.forEach(({ freq, offset, duration, gain }) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);
        g.gain.setValueAtTime(0.001, now + offset);
        g.gain.exponentialRampToValueAtTime(gain, now + offset + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + duration + 0.02);
      });
    } catch (_) {}
  }

  // 키보드·우클릭·스크롤 입력 차단
  function blockEvent(e) {
    e.preventDefault();
    e.stopPropagation();
    return false;
  }

  ['keydown', 'keyup', 'keypress', 'contextmenu'].forEach((evt) => {
    window.addEventListener(evt, blockEvent, true);
  });
  window.addEventListener('wheel', blockEvent, { passive: false, capture: true });
  window.addEventListener('touchmove', blockEvent, { passive: false, capture: true });

  // 백그라운드 상태 업데이트 수신
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'AI_TRAFFIC_STATE_UPDATE') {
      updateView(msg.activeClass);
    }
  });

  // 최초 로드 시 현재 상태 확인 및 이번 잠금 세션의 종료음 1회 재생
  chrome.runtime.sendMessage({ type: 'GET_CURRENT_STATE', source: 'lock' }, (resp) => {
    if (chrome.runtime.lastError || !resp) return;
    updateView(resp.activeClass);
    if (isLockedState(resp.activeClass) && resp.shouldPlayTimeUpChime) {
      playTimeUpChime();
    }
  });
})();
