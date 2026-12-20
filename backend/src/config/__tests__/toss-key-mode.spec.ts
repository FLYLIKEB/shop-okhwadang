import {
  classifyTossKeyStage,
  describeTossKeyStage,
  getTossKeyStageIssues,
} from '../toss-key-mode';

describe('classifyTossKeyStage', () => {
  it.each([
    ['test_gck_abc123', 'test' as const],
    ['test_gsk_abc123', 'test' as const],
    ['live_gck_abc123', 'live' as const],
    ['live_gsk_abc123', 'live' as const],
    ['test_ck_abc123', 'test' as const],
    ['test_gck_docs_Ovk5rk1EwkEbP0W43n07xlzm', 'docs-test' as const],
    ['test_gsk_docs', 'docs-test' as const],
    ['live_gck_docs_abc', 'docs-test' as const],
  ])('%s → %s', (key, stage) => {
    expect(classifyTossKeyStage(key)).toBe(stage);
  });

  it('빈 값과 형식이 다른 값은 구분한다', () => {
    expect(classifyTossKeyStage(undefined)).toBe('empty');
    expect(classifyTossKeyStage('   ')).toBe('empty');
    expect(classifyTossKeyStage('sample-key')).toBe('unrecognized');
  });

  it('앞뒤 공백과 대소문자를 정규화한다', () => {
    expect(classifyTossKeyStage(' TEST_gck_abc ')).toBe('test');
  });
});

describe('describeTossKeyStage', () => {
  it('키 값 없이 단계 설명만 만든다', () => {
    for (const stage of ['docs-test', 'test', 'live', 'unrecognized', 'empty'] as const) {
      const description = describeTossKeyStage(stage);
      expect(description.length).toBeGreaterThan(0);
      expect(description).not.toContain('gck');
      expect(description).not.toContain('gsk');
    }
  });
});

describe('getTossKeyStageIssues', () => {
  it('상점 테스트 키 쌍은 통과한다', () => {
    expect(getTossKeyStageIssues('test_gck_abc', 'test_gsk_abc')).toEqual([]);
  });

  it('상점 라이브 키 쌍은 통과한다', () => {
    expect(getTossKeyStageIssues('live_gck_abc', 'live_gsk_abc')).toEqual([]);
  });

  it('문서 예제용 키는 클라이언트·시크릿 모두 오류로 잡는다', () => {
    const issues = getTossKeyStageIssues(
      'test_gck_docs_Ovk5rk1EwkEbP0W43n07xlzm',
      'test_gsk_docs_OaPz8L5KdmQXkzRz3y47BMw6',
    );

    expect(issues.map((issue) => issue.key)).toEqual(['TOSS_CLIENT_KEY', 'TOSS_SECRET_KEY']);
    expect(issues[0].reason).toContain('tgen_docs');
  });

  it('test/live가 섞인 키 쌍은 양쪽 키에 오류를 남긴다', () => {
    expect(getTossKeyStageIssues('test_gck_abc', 'live_gsk_abc').map((issue) => issue.key)).toEqual([
      'TOSS_CLIENT_KEY',
      'TOSS_SECRET_KEY',
    ]);
    expect(getTossKeyStageIssues('live_gck_abc', 'test_gsk_abc').map((issue) => issue.key)).toEqual([
      'TOSS_CLIENT_KEY',
      'TOSS_SECRET_KEY',
    ]);
  });

  it('빈 값·형식 미확인 키는 여기서 막지 않는다 (필수 키 검증 담당)', () => {
    expect(getTossKeyStageIssues('', '')).toEqual([]);
    expect(getTossKeyStageIssues('sample-key', 'another-sample')).toEqual([]);
    expect(getTossKeyStageIssues(undefined, undefined)).toEqual([]);
  });
});
