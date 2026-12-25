/**
 * 인공지능 신호등 - 학생용(/student/) 사용 안내 화면 스크립트
 * -------------------------------------------------------------------
 * - 라이트/다크 모드 저장 및 복원 (메인·교사용 페이지와 동일한 THEME_KEY 공유)
 */
(() => {
  const THEME_KEY = 'ai_traffic_theme_v1';
  const $ = (id) => document.getElementById(id);

  // 라이트/다크 테마 적용 (메인·교사용 페이지와 동일 키 공유)
  function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(THEME_KEY, next);

    const icon = $('themeToggleIcon');
    if (icon) icon.textContent = next === 'dark' ? '☀️' : '🌙';
    const toggleBtn = $('themeToggleBtn');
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

    const themeBtn = $('themeToggleBtn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme');
        applyTheme(current === 'dark' ? 'light' : 'dark');
      });
    }
  });
})();
