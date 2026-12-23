/**
 * 크롬북 확장 프로그램 자체 호스팅(.crx + updates.xml) 자동 재패키징 스크립트
 * ---------------------------------------------------------------------------
 * 사용법:
 *   1. chromebook-extension/manifest.json 의 "version" 숫자를 올립니다. (예: 1.1.1 -> 1.1.2)
 *   2. 터미널에서 아래 명령어를 실행합니다:
 *        node scripts/pack-crx.mjs
 *   3. 생성된 web/downloads/ai-traffic-light.crx 와 updates.xml 을 커밋·푸시하면
 *      Google 관리 콘솔에 등록된 모든 학생 크롬북이 자동으로 최신 버전으로 업데이트됩니다.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const EXT_DIR = path.join(ROOT, 'chromebook-extension');
const PEM_PATH = path.join(ROOT, 'secrets', 'ai-traffic-light.pem');
const OUT_DIR = path.join(ROOT, 'web', 'downloads');
const OUT_CRX = path.join(OUT_DIR, 'ai-traffic-light.crx');
const OUT_XML = path.join(OUT_DIR, 'updates.xml');
const CRX_URL = 'https://mjh9235.github.io/ai-lights/downloads/ai-traffic-light.crx';
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

if (!fs.existsSync(PEM_PATH)) {
  console.error('❌ 서명 키 파일이 없습니다:', PEM_PATH);
  console.error('   백업해 두신 ai-traffic-light.pem 파일을 secrets/ 폴더에 넣어주세요.');
  process.exit(1);
}

if (!fs.existsSync(CHROME_BIN)) {
  console.error('❌ Google Chrome을 찾을 수 없습니다:', CHROME_BIN);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
const version = manifest.version;

// 서명 키(.pem)에서 고정 32자리 확장 프로그램 ID 계산
const pem = fs.readFileSync(PEM_PATH, 'utf8');
const pubDer = crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' });
const hexHash = crypto.createHash('sha256').update(pubDer).digest('hex').slice(0, 32);
const extensionId = [...hexHash]
  .map((c) => String.fromCharCode('a'.charCodeAt(0) + parseInt(c, 16)))
  .join('');

// Chrome 공식 도구로 기존 서명 키(.pem)를 사용해 CRX3 패키징
execFileSync(CHROME_BIN, [
  `--pack-extension=${EXT_DIR}`,
  `--pack-extension-key=${PEM_PATH}`
], { stdio: 'inherit' });

const generatedCrx = path.join(ROOT, 'chromebook-extension.crx');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.renameSync(generatedCrx, OUT_CRX);
fs.chmodSync(OUT_CRX, 0o644);

// updates.xml 자동 갱신
const xml = `<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='${extensionId}'>
    <updatecheck codebase='${CRX_URL}' version='${version}' />
  </app>
</gupdate>
`;
fs.writeFileSync(OUT_XML, xml, 'utf8');

console.log('✅ 자체 호스팅 패키지 갱신 완료!');
console.log(`   - 확장 프로그램 ID : ${extensionId}`);
console.log(`   - 버전            : ${version}`);
console.log(`   - CRX 파일        : ${OUT_CRX}`);
console.log(`   - updates.xml     : ${OUT_XML}`);
