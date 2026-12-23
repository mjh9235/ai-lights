# 🚦 인공지능 신호등 (교사 전용 웹 + 학생 전용 크롬북 앱)

- **교사용 웹사이트 (`web/`)**: 교사만 접속하여 과목·이름·핀넘버로 로그인하고, 클래스룸 수업코드 관리·3D 신호등·타이머·학생 화면 잠금을 실시간 제어합니다.
- **학생용 크롬북 앱 (`chromebook-extension/`)**: Google 관리 콘솔에서 학생 크롬북에 강제 설치되는 학생 전용 Chrome 확장 앱입니다. 최초 1회 학번(4자리)·이름 등록 및 수업코드 추가 후에는 로그인 없이 교사의 수업 선택에 따라 우측 상단 신호등 고정 및 타이머 종료 전체화면 잠금이 자동 작동합니다.

---

## 🌐 GitHub Pages 자동 배포

`main` 브랜치에 Push하면 `.github/workflows/deploy.yml`이 자동으로 다음을 배포합니다:
- 메인 선택 화면: `https://mjh9235.github.io/ai-lights/`
- 교사용 제어판: `https://mjh9235.github.io/ai-lights/teacher/`
- 학생용 설치 안내: `https://mjh9235.github.io/ai-lights/student/`
- **무료 자체 호스팅 업데이트 XML**: `https://mjh9235.github.io/ai-lights/downloads/updates.xml`
- **무료 자체 호스팅 CRX 설치 파일**: `https://mjh9235.github.io/ai-lights/downloads/ai-traffic-light.crx`
- 학생 수동 설치용 ZIP 패키지: `https://mjh9235.github.io/ai-lights/downloads/ai-traffic-light-chromebook.zip`

---

## 🏫 Google 관리 콘솔(Admin Console) 무료 자체 호스팅 강제 설치 방법 (0원)

Chrome 웹 스토어 등록비(\$5) 없이 GitHub Pages 자체 호스팅으로 학생 크롬북에 강제 설치 및 자동 업데이트를 적용합니다.

### 1단계. Google 관리 콘솔에서 맞춤 URL로 강제 설치 (최초 1회)
1. [Google 관리 콘솔](https://admin.google.com)에 관리자 계정으로 로그인합니다.
2. 좌측 메뉴: **기기 → Chrome → 앱 및 확장 프로그램 → 사용자 및 브라우저**로 이동합니다.
3. 좌측 **조직 단위(OU)** 트리에서 **학생** 그룹(또는 해당 학년 OU)을 선택합니다.
4. 우측 하단 노란색 **`+`** 버튼 클릭 → **`ID로 Chrome 앱 또는 확장 프로그램 추가`** 선택.
5. 드롭다운을 **`Chrome 웹 스토어에서`** → **`맞춤 URL에서(From a custom URL)`**로 변경합니다.
6. 아래 두 값을 그대로 입력하고 **`저장`**을 누릅니다:
   - **확장 프로그램 ID**: `mdbeopmhehjgpccdcnhdlihfakdgklfg`
   - **URL**: `https://mjh9235.github.io/ai-lights/downloads/updates.xml`
7. 목록에 추가된 `인공지능 신호등 (학생용)`의 설치 정책을 **`강제 설치 및 브라우저 툴바에 고정`**으로 변경 후 우측 상단 **`저장`**을 클릭합니다.

### 2단계. 추후 기능 개선 시 자동 업데이트 방법
1. `chromebook-extension/manifest.json`의 `version` 숫자를 올립니다. (예: `1.1.1` → `1.1.2`)
2. 터미널에서 `node scripts/pack-crx.mjs`를 실행하면 `web/downloads/ai-traffic-light.crx`와 `updates.xml`이 자동 갱신됩니다.
3. 변경 사항을 커밋 후 GitHub에 푸시하면 모든 학생 크롬북이 자동으로 최신 버전으로 업데이트됩니다.

> ⚠️ **보안 필수**: `secrets/ai-traffic-light.pem` 서명 키 파일은 `.gitignore`로 GitHub 업로드가 차단되어 있습니다. 분실 시 앱 ID가 바뀌므로 개인 비공개 드라이브 등에 꼭 백업해 두세요.
