import {
  validateEnv,
  assertEnv,
  REQUIRED_PROD_ENV_KEYS,
  CHECKOUT_PROD_ENV_KEYS,
  getRequiredCheckoutEnvKeys,
} from '../env-validator';

const makeFullEnv = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'mysql://user:pass@host:3306/db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  JWT_PRIVATE_KEY_PATH: '/app/keys/jwt-private.pem',
  JWT_PUBLIC_KEY_PATH: '/app/keys/jwt-public.pem',
  FRONTEND_URL: 'https://ockhwadang.com',
  NOTIFICATION_PROVIDER: 'resend',
  MESSAGE_PROVIDER: 'solapi',
  RESEND_API_KEY: 're_abc123',
  PAYMENT_GATEWAY: 'toss',
  TOSS_CLIENT_KEY: 'test_gck_sample',
  TOSS_SECRET_KEY: 'test_gsk_sample',
  STORAGE_PROVIDER: 's3',
  AWS_S3_BUCKET_NAME: 'okhwadang-assets',
  AWS_REGION: 'ap-northeast-2',
  KAKAO_CLIENT_ID: 'kakao-client',
  KAKAO_CLIENT_SECRET: 'kakao-secret',
  KAKAO_REDIRECT_URI: 'https://ockhwadang.com/auth/kakao/callback',
  PAYPAL_CLIENT_ID: 'paypal-client',
  PAYPAL_CLIENT_SECRET: 'paypal-secret',
  EXIMBAY_MERCHANT_ID: 'eximbay-mid',
  EXIMBAY_API_KEY: 'eximbay-api-key',
});

describe('validateEnv', () => {
  it('프로덕션이 아니면 항상 빈 배열 반환', () => {
    expect(validateEnv({ NODE_ENV: 'development' })).toEqual([]);
    expect(validateEnv({ NODE_ENV: 'test' })).toEqual([]);
    expect(validateEnv({})).toEqual([]);
  });

  it('필수 키가 모두 있으면 빈 배열 반환', () => {
    expect(validateEnv(makeFullEnv())).toEqual([]);
  });

  it('unknown checkout providers fail production validation without enabling defaults', () => {
    const env = makeFullEnv();
    env.CHECKOUT_ENABLED_GATEWAYS = 'disabled-provider';
    delete env.PAYPAL_CLIENT_SECRET;

    const errorKeys = validateEnv(env).map((e) => e.key);
    expect(errorKeys).toContain('CHECKOUT_ENABLED_GATEWAYS');
    expect(errorKeys).not.toContain('PAYPAL_CLIENT_SECRET');
  });

  it('mixed valid and unknown checkout providers fail the whole configuration closed', () => {
    const env = makeFullEnv();
    env.CHECKOUT_ENABLED_GATEWAYS = 'toss, typo-provider';

    expect(validateEnv(env)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'CHECKOUT_ENABLED_GATEWAYS',
          reason: expect.stringContaining('typo-provider'),
        }),
      ]),
    );
  });

  it('CHECKOUT_ENABLED_GATEWAYS가 없으면 PAYMENT_GATEWAY provider 키만 필수로 검증한다', () => {
    const env = makeFullEnv();
    env.PAYMENT_GATEWAY = 'paypal';

    expect(getRequiredCheckoutEnvKeys(env)).toEqual(['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET']);
  });

  it('Stripe 활성화는 키와 최신의 유효한 환율 견적 설정을 요구한다', () => {
    const env = makeFullEnv();
    env.PAYMENT_GATEWAY = 'stripe';

    expect(validateEnv(env).map((error) => error.key)).toEqual(
      expect.arrayContaining([
        'STRIPE_SECRET_KEY',
        'STRIPE_PUBLISHABLE_KEY',
        'STRIPE_WEBHOOK_SECRET',
        'STRIPE_KRW_PER_USD',
        'STRIPE_KRW_PER_USD_UPDATED_AT',
      ]),
    );

    Object.assign(env, {
      STRIPE_SECRET_KEY: 'sk_test',
      STRIPE_PUBLISHABLE_KEY: 'pk_test',
      STRIPE_WEBHOOK_SECRET: 'whsec_test',
      STRIPE_KRW_PER_USD: '1350.25',
      STRIPE_KRW_PER_USD_UPDATED_AT: new Date().toISOString(),
    });
    expect(validateEnv(env)).toEqual([]);
  });

  it('누락된 키가 있으면 해당 키 에러 반환', () => {
    const env = makeFullEnv();
    delete env.NOTIFICATION_PROVIDER;
    delete env.RESEND_API_KEY;

    const errors = validateEnv(env);
    expect(errors).toHaveLength(2);
    expect(errors.map((e) => e.key)).toContain('NOTIFICATION_PROVIDER');
    expect(errors.map((e) => e.key)).toContain('RESEND_API_KEY');
  });

  it.each([undefined, '', '   '])('Stripe 새 서버 키가 %p여도 기존 서버 별칭이 있으면 검증을 통과한다', (serverKey) => {
    const env = makeFullEnv();
    Object.assign(env, {
      PAYMENT_GATEWAY: 'stripe',
      STRIPE_SECRET_KEY: 'sk_test',
      STRIPE_PUBLISHABLE_KEY: serverKey,
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_legacy',
      STRIPE_WEBHOOK_SECRET: 'whsec_test',
      STRIPE_KRW_PER_USD: '1350.25',
      STRIPE_KRW_PER_USD_UPDATED_AT: new Date().toISOString(),
    });

    expect(validateEnv(env)).toEqual([]);
  });

  it('Stripe 공개 키의 두 이름 모두 비어 있으면 배포를 차단한다', () => {
    const env = makeFullEnv();
    Object.assign(env, {
      PAYMENT_GATEWAY: 'stripe',
      STRIPE_PUBLISHABLE_KEY: ' ',
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: ' ',
    });

    expect(validateEnv(env).map((error) => error.key)).toContain('STRIPE_PUBLISHABLE_KEY');
  });

  it('거래 메시지 provider 미설정은 배포를 차단하지 않는다', () => {
    const env = makeFullEnv();
    delete env.MESSAGE_PROVIDER;

    expect(validateEnv(env).map((e) => e.key)).not.toContain('MESSAGE_PROVIDER');
  });

  it('STORAGE_PROVIDER=s3 이면 버킷 이름이 필요하다', () => {
    const env = makeFullEnv();
    delete env.AWS_S3_BUCKET_NAME;
    delete env.AWS_S3_BUCKET;

    expect(validateEnv(env).map((e) => e.key)).toContain('AWS_S3_BUCKET_NAME');
  });

  it('STORAGE_PROVIDER=s3 에서 AWS_ACCESS_KEY_ID 없이도 IAM Role 사용을 허용한다', () => {
    const env = makeFullEnv();
    delete env.AWS_ACCESS_KEY_ID;
    delete env.AWS_SECRET_ACCESS_KEY;

    expect(validateEnv(env)).toEqual([]);
  });

  it('값이 빈 문자열이면 에러 반환', () => {
    const env = makeFullEnv();
    env.RESEND_API_KEY = '';
    env.JWT_SECRET = '   ';

    const errors = validateEnv(env);
    const errorKeys = errors.map((e) => e.key);
    expect(errorKeys).toContain('RESEND_API_KEY');
    expect(errorKeys).toContain('JWT_SECRET');
  });

  it('상점 계약 전 테스트 키로는 프로덕션 검증을 통과한다', () => {
    const env = makeFullEnv();
    env.CHECKOUT_ENABLED_GATEWAYS = 'toss';
    env.TOSS_CLIENT_KEY = 'test_gck_sample';
    env.TOSS_SECRET_KEY = 'test_gsk_sample';

    expect(validateEnv(env)).toEqual([]);
  });

  it('문서 예제용 공개 키는 프로덕션 배포를 막는다', () => {
    const env = makeFullEnv();
    env.CHECKOUT_ENABLED_GATEWAYS = 'toss';
    env.TOSS_CLIENT_KEY = 'test_gck_docs_Ovk5rk1EwkEbP0W43n07xlzm';
    env.TOSS_SECRET_KEY = 'test_gsk_docs_OaPz8L5KdmQXkzRz3y47BMw6';

    const errors = validateEnv(env);
    expect(errors.map((error) => error.key)).toEqual(
      expect.arrayContaining(['TOSS_CLIENT_KEY', 'TOSS_SECRET_KEY']),
    );
    expect(errors.find((error) => error.key === 'TOSS_CLIENT_KEY')?.reason).toContain('tgen_docs');
  });

  it('클라이언트 키와 시크릿 키의 환경(test/live)이 섞이면 배포를 막는다', () => {
    const env = makeFullEnv();
    env.CHECKOUT_ENABLED_GATEWAYS = 'toss';
    env.TOSS_CLIENT_KEY = 'test_gck_sample';
    env.TOSS_SECRET_KEY = 'live_gsk_sample';

    expect(validateEnv(env).map((error) => error.key)).toEqual(
      expect.arrayContaining(['TOSS_CLIENT_KEY', 'TOSS_SECRET_KEY']),
    );
  });

  it('토스 체크아웃이 꺼져 있으면 토스 키 단계는 검증하지 않는다', () => {
    const env = makeFullEnv();
    env.CHECKOUT_ENABLED_GATEWAYS = 'paypal,eximbay';
    env.TOSS_CLIENT_KEY = 'test_gck_docs_docs';
    env.TOSS_SECRET_KEY = 'test_gsk_docs_docs';

    expect(validateEnv(env).map((error) => error.key)).not.toContain('TOSS_CLIENT_KEY');
  });

  it('REQUIRED_PROD_ENV_KEYS에 있는 모든 키를 검증', () => {
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', CHECKOUT_ENABLED_GATEWAYS: 'paypal,eximbay' };
    const errors = validateEnv(env);
    // NODE_ENV는 있으므로 나머지 키들이 모두 에러로 나와야 함
    const missing = [...REQUIRED_PROD_ENV_KEYS, ...CHECKOUT_PROD_ENV_KEYS].filter(
      (k) => k !== 'NODE_ENV',
    );
    const errorKeys = errors.map((e) => e.key);
    for (const key of missing) {
      expect(errorKeys).toContain(key);
    }
  });
});

describe('assertEnv', () => {
  let exitSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation((_code?: number | string | null) => {
      throw new Error(`process.exit(${_code})`);
    });
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  it('프로덕션이 아니면 exit 호출 안 함', () => {
    expect(() => assertEnv({ NODE_ENV: 'development' })).not.toThrow();
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('모든 키가 있으면 exit 호출 안 함', () => {
    expect(() => assertEnv(makeFullEnv())).not.toThrow();
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('누락 키가 있으면 exit(1) 호출', () => {
    const env = makeFullEnv();
    delete env.RESEND_API_KEY;

    expect(() => assertEnv(env)).toThrow('process.exit(1)');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('에러 메시지에 누락 키 이름이 포함됨', () => {
    const env = makeFullEnv();
    delete env.RESEND_API_KEY;
    delete env.NOTIFICATION_PROVIDER;

    try {
      assertEnv(env);
    } catch {
      // process.exit mock
    }

    const allOutput = stderrSpy.mock.calls.flat().join('\n');
    expect(allOutput).toContain('RESEND_API_KEY');
    expect(allOutput).toContain('NOTIFICATION_PROVIDER');
  });
});
