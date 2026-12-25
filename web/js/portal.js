/**
 * 인공지능 신호등 - 메인 역할 선택 화면(/) 전용 스크립트
 * -------------------------------------------------------------------
 * - 라이트/다크 모드 저장 및 복원 (교사용·학생용 페이지와 동일한 THEME_KEY 공유)
 * - 서비스 워커 등록
 */
(() => {
  const THEME_KEY = 'ai_traffic_theme_v1';

  // 저장된 테마 또는 시스템 기본 테마를 HTML data-theme 속성에 적용
  function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(THEME_KEY, next);

    const icon = document.getElementById('themeToggleIcon');
    if (icon) icon.textContent = next === 'dark' ? '☀️' : '🌙';
    const toggleBtn = document.getElementById('themeToggleBtn');
    if (toggleBtn) {
      const label = next === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환';
      toggleBtn.setAttribute('title', label);
      toggleBtn.setAttribute('aria-label', label);
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) {
      applyTheme(saved);
    } else {
      const prefersDark =
        window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      applyTheme(prefersDark ? 'dark' : 'light');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initTheme();

    const toggleBtn = document.getElementById('themeToggleBtn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme');
        applyTheme(current === 'dark' ? 'light' : 'dark');
      });
    }

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  });
})();
