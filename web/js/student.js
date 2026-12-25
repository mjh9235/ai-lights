/**
 * 인공지능 신호등 - 학생용(/student/) 화면 전용 스크립트
 * -------------------------------------------------------------------
 * 1. 페이지 진입 시 다운로드 모달 팝업을 자동으로 표시합니다.
 * 2. 모달에서 [파일 설치하기]를 누르면 ZIP 파일 다운로드와 함께
 *    "설치 후 실행 방법" 5단계 안내 화면으로 전환됩니다.
 * 3. chrome://extensions 주소 원클릭 복사 기능과 라이트/다크 모드 전환을 제공합니다.
 */
(() => {
  const THEME_KEY = 'ai_traffic_theme_v1';
  const $ = (id) => document.getElementById(id);

  // 토스트 알림 표시
  function showToast(msg) {
    const container = $('toastContainer');
    if (!container) return;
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

  // 다운로드 모달 열기 / 닫기
  function openModal() {
    const modal = $('studentDownloadModal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeModal() {
    const modal = $('studentDownloadModal');
    if (modal) modal.classList.add('hidden');
  }

  // 설치 후 실행 방법 5단계 화면으로 전환
  function showGuideView(downloaded) {
    closeModal();
    $('studentLandingView').classList.add('hidden');
    $('studentGuideView').classList.remove('hidden');

    const badge = $('guideStatusBadge');
    if (badge) {
      badge.textContent = downloaded
        ? '다운로드가 시작되었습니다! 아래 순서대로 설치하세요'
        : '설치 및 실행 방법 안내';
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // chrome://extensions 주소 클립보드 복사 (구형 브라우저 호환 폴백 포함)
  async function copyExtensionsUrl() {
    const text = 'chrome://extensions';
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const temp = document.createElement('textarea');
        temp.value = text;
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        document.execCommand('copy');
        temp.remove();
      }
      const btn = $('copyExtensionsUrlBtn');
      if (btn) {
        btn.textContent = '복사 완료!';
        setTimeout(() => {
          btn.textContent = '주소 복사';
        }, 1800);
      }
      showToast('주소가 복사되었습니다. 새 탭 주소창에 붙여넣어 주세요!');
    } catch (_) {
      showToast('복사에 실패했습니다. chrome://extensions 를 직접 입력해주세요.');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initTheme();

    // 테마 전환 버튼
    const themeBtn = $('themeToggleBtn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme');
        applyTheme(current === 'dark' ? 'light' : 'dark');
      });
    }

    // 페이지 진입 시 자동으로 다운로드 모달 표시
    openModal();

    // 모달 [파일 설치하기] 버튼 → ZIP 다운로드는 <a> 태그 download 속성으로 즉시 실행되고,
    // 동시에 모달을 닫고 "설치 후 실행 방법" 화면으로 전환
    const startInstallBtn = $('startInstallBtn');
    if (startInstallBtn) {
      startInstallBtn.addEventListener('click', () => {
        showGuideView(true);
        showToast('파일 다운로드를 시작했습니다. 안내에 따라 설치해주세요!');
      });
    }

    // 모달 [이미 받았어요 · 실행 방법 바로 보기]
    const modalSkipBtn = $('modalSkipToGuideBtn');
    if (modalSkipBtn) {
      modalSkipBtn.addEventListener('click', () => showGuideView(false));
    }

    // 모달 닫기 버튼 / 배경 클릭 닫기 / ESC 키 닫기
    const closeBtn = $('closeStudentDownloadModal');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);

    const modal = $('studentDownloadModal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    // 대기 화면 버튼들
    const openAgainBtn = $('openInstallModalBtn');
    if (openAgainBtn) openAgainBtn.addEventListener('click', openModal);

    const jumpGuideBtn = $('jumpToGuideBtn');
    if (jumpGuideBtn) jumpGuideBtn.addEventListener('click', () => showGuideView(false));

    // 안내 화면 버튼들
    const reopenFromGuideBtn = $('reopenModalFromGuideBtn');
    if (reopenFromGuideBtn) reopenFromGuideBtn.addEventListener('click', openModal);

    const copyUrlBtn = $('copyExtensionsUrlBtn');
    if (copyUrlBtn) copyUrlBtn.addEventListener('click', copyExtensionsUrl);
  });
})();
