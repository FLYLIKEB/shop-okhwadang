/**
 * 토스 API 키의 발급 단계를 판별한다.
 *
 * 토스는 상점 계약이 끝나기 전에는 그 상점의 테스트 키(`test_gck_…` / `test_gsk_…`)만 발급하고,
 * 계약 완료 후 카드사 심사가 진행되면 라이브 키(`live_gck_…` / `live_gsk_…`)를 활성화한다.
 * 따라서 계약 전 상점이 운영 환경에서 테스트 키로 동작하는 것은 정상이며, 실제 승인·정산만 되지 않는다.
 *
 * 반면 토스 문서 예제용 공개 키(`test_gck_docs_…`, 상점 `tgen_docs`)는 특정 상점에 속하지 않는다.
 * 이 키로 운영하면 결제 UI·수단 순서가 토스 문서용 체험 상점 설정을 그대로 쓰고 결제도 승인되지 않아
 * 상점 연동 심사에서 반려된다(이슈 #1445). 그래서 문서용 키는 운영에서 설정 실수로 취급한다.
 *
 * 키 값 자체는 절대 로그·에러 메시지에 남기지 않는다. 단계 이름만 다룬다.
 */
export type TossKeyStage = 'docs-test' | 'test' | 'live' | 'unrecognized' | 'empty';

export type TossKeyName = 'TOSS_CLIENT_KEY' | 'TOSS_SECRET_KEY';

export interface TossKeyStageIssue {
  key: TossKeyName;
  reason: string;
}

const DOCS_TEST_KEY_REASON =
  '토스 문서 예제용 공개 키(상점 tgen_docs)는 실제 상점 연동 키가 아닙니다. '
  + '토스 상점관리자 > 개발자센터에서 이 상점의 테스트 API 키(test_gck_… / test_gsk_…)를 복사해 설정하세요.';

export function classifyTossKeyStage(value: string | undefined | null): TossKeyStage {
  const key = (value ?? '').trim();
  if (key.length === 0) return 'empty';

  const segments = key.toLowerCase().split('_');
  const stage = segments[0];
  if (stage !== 'test' && stage !== 'live') return 'unrecognized';
  if (segments.includes('docs')) return 'docs-test';
  return stage;
}

export function describeTossKeyStage(stage: TossKeyStage): string {
  switch (stage) {
    case 'docs-test':
      return '토스 문서 예제용 공개 키 — 실제 상점 연동이 아니므로 사용할 수 없습니다';
    case 'test':
      return '테스트 키 — 결제 흐름 검증만 가능하고 실제 승인·정산은 되지 않습니다';
    case 'live':
      return '라이브 키';
    case 'unrecognized':
      return '토스 API 키 형식(test_… / live_…)이 아닙니다';
    default:
      return '설정되지 않음';
  }
}

/**
 * 운영 환경에서 배포를 막아야 하는 토스 키 설정 오류만 반환한다.
 * - 문서 예제용 공개 키: 상점 연동이 아님
 * - 클라이언트 키와 시크릿 키의 환경(test/live) 불일치: 승인 API가 401로 실패함
 * 그 외(테스트 키 사용, 형식 미확인, 빈 값)는 여기서 다루지 않는다. 빈 값은 필수 env 검증이 잡는다.
 */
export function getTossKeyStageIssues(
  clientKey: string | undefined | null,
  secretKey: string | undefined | null,
): TossKeyStageIssue[] {
  const issues: TossKeyStageIssue[] = [];
  const clientStage = classifyTossKeyStage(clientKey);
  const secretStage = classifyTossKeyStage(secretKey);

  if (clientStage === 'docs-test') {
    issues.push({ key: 'TOSS_CLIENT_KEY', reason: DOCS_TEST_KEY_REASON });
  }
  if (secretStage === 'docs-test') {
    issues.push({ key: 'TOSS_SECRET_KEY', reason: DOCS_TEST_KEY_REASON });
  }

  const stagesPaired =
    (clientStage === 'test' || clientStage === 'live')
    && (secretStage === 'test' || secretStage === 'live');
  if (stagesPaired && clientStage !== secretStage) {
    const reason =
      'TOSS_CLIENT_KEY와 TOSS_SECRET_KEY의 환경이 다릅니다. '
      + '같은 상점의 같은 세트(테스트는 test_gck_…/test_gsk_…, 라이브는 live_gck_…/live_gsk_…)로 설정하세요.';
    issues.push({ key: 'TOSS_CLIENT_KEY', reason });
    issues.push({ key: 'TOSS_SECRET_KEY', reason });
  }

  return issues;
}
