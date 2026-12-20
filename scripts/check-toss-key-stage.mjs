#!/usr/bin/env node
/**
 * 토스 결제 키가 어느 단계(문서용 / 상점 테스트 / 상점 라이브)인지 확인한다.
 *
 * 사용법
 *   node scripts/check-toss-key-stage.mjs                 # backend/.env 또는 현재 env의 키 단계만 확인
 *   node scripts/check-toss-key-stage.mjs --probe         # 토스 위젯 API로 상점 MID까지 확인
 *
 * 키 값은 화면에 출력하지 않는다. 단계 이름과 MID만 보여 준다.
 * 계약 완료 전 상점은 테스트 키(`test_gck_…` / `test_gsk_…`)로 동작하는 것이 정상이며,
 * 문서 예제용 공개 키(`test_gck_docs_…`, 상점 `tgen_docs`)는 실제 상점 연동이 아니다.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS_MID = 'tgen_docs';

function readDotEnv(path) {
  if (!existsSync(path)) return {};
  const entries = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const value = match[2].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '');
    entries[match[1]] = value;
  }
  return entries;
}

function classify(key) {
  const value = (key ?? '').trim();
  if (!value) return 'empty';
  const segments = value.toLowerCase().split('_');
  if (segments[0] !== 'test' && segments[0] !== 'live') return 'unrecognized';
  return segments.includes('docs') ? 'docs-test' : segments[0];
}

function keyFamily(key) {
  const segments = (key ?? '').trim().split('_');
  if (!(key ?? '').trim()) return '';
  return segments.length >= 2 ? ` ${segments[0]}_${segments[1]}_…` : ' (형식 미확인)';
}

const STAGE_LABEL = {
  'docs-test': '토스 문서 예제용 공개 키 — 실제 상점 연동이 아닙니다',
  test: '상점 테스트 키 — 결제 흐름만 검증되고 실제 승인·정산은 되지 않습니다',
  live: '상점 라이브 키',
  unrecognized: '토스 API 키 형식이 아닙니다',
  empty: '설정되지 않음',
};

const dotEnv = readDotEnv(resolve(ROOT, 'backend/.env'));
const clientKey = process.env.TOSS_CLIENT_KEY || dotEnv.TOSS_CLIENT_KEY || '';
const secretKey = process.env.TOSS_SECRET_KEY || dotEnv.TOSS_SECRET_KEY || '';
const clientStage = classify(clientKey);
const secretStage = classify(secretKey);
const problems = [];

console.log(`TOSS_CLIENT_KEY: ${STAGE_LABEL[clientStage]}${keyFamily(clientKey)}`);
console.log(`TOSS_SECRET_KEY: ${STAGE_LABEL[secretStage]}`);

if (clientStage === 'docs-test' || secretStage === 'docs-test') {
  problems.push('문서 예제용 공개 키가 설정되어 있습니다. 상점관리자 > 개발자센터에서 이 상점의 API 키를 복사하세요.');
}
if (
  ['test', 'live'].includes(clientStage)
  && ['test', 'live'].includes(secretStage)
  && clientStage !== secretStage
) {
  problems.push('클라이언트 키와 시크릿 키의 환경(test/live)이 다릅니다. 같은 상점의 같은 세트로 설정하세요.');
}

if (process.argv.includes('--probe')) {
  if (clientStage === 'empty' || clientStage === 'unrecognized') {
    problems.push('--probe는 유효한 클라이언트 키가 필요합니다.');
  } else {
    const auth = Buffer.from(`${clientKey}:`).toString('base64');
    const url = 'https://api.tosspayments.com/v1/payment-widget/widget-groups/keys?variantKey=DEFAULT';
    try {
      const response = await fetch(url, { headers: { Authorization: `Basic ${auth}` } });
      if (!response.ok) {
        problems.push(`위젯 API 응답 ${response.status} — 키가 이 상점의 결제위젯 키인지 확인하세요.`);
      } else {
        const body = await response.json();
        const payload = body?.data ?? body;
        const mid = payload?.normal?.mid ?? '(없음)';
        const internationalMid = payload?.international?.mid ?? '(없음)';
        console.log(`위젯 상점 MID: ${mid} / 해외 MID: ${internationalMid}`);
        if (mid === DOCS_MID) {
          problems.push(`상점 MID가 ${DOCS_MID}(토스 문서용 체험 상점)입니다. 이 상점의 키가 아닙니다.`);
        }
      }
    } catch (error) {
      problems.push(`위젯 API 조회 실패: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

if (problems.length === 0) {
  console.log('결과: 설정된 키 단계에 문제가 없습니다.');
  process.exit(0);
}

console.log('');
for (const problem of problems) console.log(`- ${problem}`);
process.exit(1);
