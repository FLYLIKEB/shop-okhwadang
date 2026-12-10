/**
 * 프로덕션 환경에서 NestJS bootstrap 전 필수 env 키 검증.
 *
 * backend/.env.example에 # REQUIRED 주석이 붙은 키 목록과 동기화할 것.
 * 누락 시 명확한 에러 메시지 출력 후 프로세스 종료.
 */
import {
  CHECKOUT_GATEWAY_CONTRACT,
  getInvalidConfiguredCheckoutGateways,
  getRequiredCheckoutEnvKeys as getRequiredCheckoutEnvKeysFromContract,
  isCheckoutGatewayName,
} from './checkout-gateway-contract';
import { validateStripeExchangeRate } from '../modules/payments/stripe-money.policy';
import { getTossKeyStageIssues } from './toss-key-mode';

export const REQUIRED_PROD_ENV_KEYS = [
  'NODE_ENV',
  'DATABASE_URL',
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'JWT_PRIVATE_KEY_PATH',
  'JWT_PUBLIC_KEY_PATH',
  'FRONTEND_URL',
  'NOTIFICATION_PROVIDER',
  'RESEND_API_KEY',
  'PAYMENT_GATEWAY',
  'STORAGE_PROVIDER',
  'KAKAO_CLIENT_ID',
  'KAKAO_CLIENT_SECRET',
  'KAKAO_REDIRECT_URI',
] as const;

export const CHECKOUT_PROVIDER_ENV_KEYS = {
  toss: [...CHECKOUT_GATEWAY_CONTRACT.toss.requiredEnvKeys],
  paypal: [...CHECKOUT_GATEWAY_CONTRACT.paypal.requiredEnvKeys],
  eximbay: [...CHECKOUT_GATEWAY_CONTRACT.eximbay.requiredEnvKeys],
} as const;

export const CHECKOUT_PROD_ENV_KEYS = [
  ...CHECKOUT_PROVIDER_ENV_KEYS.paypal,
  ...CHECKOUT_PROVIDER_ENV_KEYS.eximbay,
] as const;

export function getRequiredCheckoutEnvKeys(env: NodeJS.ProcessEnv): RequiredEnvKey[] {
  const configured = env.CHECKOUT_ENABLED_GATEWAYS ?? env.PAYMENT_GATEWAY;
  if (
    env.CHECKOUT_ENABLED_GATEWAYS === undefined &&
    configured &&
    !isCheckoutGatewayName(configured.trim().toLowerCase())
  ) {
    return [];
  }
  if (getInvalidConfiguredCheckoutGateways(configured).length > 0) {
    return [];
  }
  return getRequiredCheckoutEnvKeysFromContract(configured) as RequiredEnvKey[];
}

export type RequiredEnvKey =
  | (typeof REQUIRED_PROD_ENV_KEYS)[number]
  | (typeof CHECKOUT_PROD_ENV_KEYS)[number];

export interface EnvValidationError {
  key: string;
  reason: string;
}

/**
 * 주어진 env 객체(기본값: process.env)에서 필수 키를 검증한다.
 * 프로덕션 환경(NODE_ENV=production)에서만 실행.
 *
 * @returns 누락/빈 키 목록 (빈 배열이면 정상)
 */
export function validateEnv(env: NodeJS.ProcessEnv = process.env): EnvValidationError[] {
  if (env.NODE_ENV !== 'production') {
    return [];
  }

  const errors: EnvValidationError[] = [];
  const invalidCheckoutGateways = getInvalidConfiguredCheckoutGateways(
    env.CHECKOUT_ENABLED_GATEWAYS,
  );
  if (invalidCheckoutGateways.length > 0) {
    errors.push({
      key: 'CHECKOUT_ENABLED_GATEWAYS',
      reason: `지원하지 않는 결제 게이트웨이: ${invalidCheckoutGateways.join(', ')}`,
    });
  }

  for (const key of [...REQUIRED_PROD_ENV_KEYS, ...getRequiredCheckoutEnvKeys(env)]) {
    const value = env[key];
    if (value === undefined || value === null || value.trim() === '') {
      errors.push({ key, reason: '값이 없거나 비어 있습니다' });
    }
  }
  const requiredCheckoutEnvKeys: string[] = getRequiredCheckoutEnvKeys(env);
  if (requiredCheckoutEnvKeys.includes('TOSS_CLIENT_KEY')) {
    errors.push(...getTossKeyStageIssues(env.TOSS_CLIENT_KEY, env.TOSS_SECRET_KEY));
  }

  if ((env.PAYMENT_GATEWAY ?? '').trim().toLowerCase() === 'stripe') {
    for (const key of [
      'STRIPE_SECRET_KEY',
      'STRIPE_PUBLISHABLE_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'STRIPE_KRW_PER_USD',
      'STRIPE_KRW_PER_USD_UPDATED_AT',
    ]) {
      const value = key === 'STRIPE_PUBLISHABLE_KEY'
        ? env.STRIPE_PUBLISHABLE_KEY?.trim() || env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim()
        : env[key]?.trim();
      if (!value) {
        errors.push({ key, reason: 'Stripe 활성화에 필요합니다' });
      }
    }
    if (env.STRIPE_KRW_PER_USD?.trim() && env.STRIPE_KRW_PER_USD_UPDATED_AT?.trim()) {
      try {
        validateStripeExchangeRate({
          krwPerUsd: env.STRIPE_KRW_PER_USD.trim(),
          krwPerUsdUpdatedAt: env.STRIPE_KRW_PER_USD_UPDATED_AT.trim(),
        });
      } catch (err) {
        errors.push({
          key: 'STRIPE_KRW_PER_USD',
          reason: err instanceof Error ? err.message : '유효하지 않은 Stripe 환율 설정입니다',
        });
      }
    }
  }

  if ((env.STORAGE_PROVIDER ?? '').trim().toLowerCase() === 's3') {
    const bucket = env.AWS_S3_BUCKET_NAME ?? env.AWS_S3_BUCKET;
    if (!bucket?.trim()) {
      errors.push({
        key: 'AWS_S3_BUCKET_NAME',
        reason: 'STORAGE_PROVIDER=s3 일 때 AWS_S3_BUCKET_NAME 또는 AWS_S3_BUCKET 이 필요합니다',
      });
    }
  }

  return errors;
}

/**
 * 검증 실패 시 에러 로그를 출력하고 프로세스를 종료한다.
 * main.ts에서 NestFactory.create() 전에 호출한다.
 */
export function assertEnv(env: NodeJS.ProcessEnv = process.env): void {
  const errors = validateEnv(env);
  if (errors.length === 0) {
    return;
  }

  const line = '════════════════════════════════════════════════════════════════\n';
  const write = (msg: string) => process.stderr.write(msg + '\n');

  write('');
  write(line.trimEnd());
  write('  [ENV 검증 실패] 프로덕션 필수 환경변수가 누락되었습니다.');
  write(line.trimEnd());
  for (const { key, reason } of errors) {
    write(`  ✗ ${key}: ${reason}`);
  }
  write('');
  write('  해결 방법:');
  write('    1. EC2에서 backend/.env 확인: cat /app/shop-okhwadang/shop-okhwadang/backend/.env');
  write('    2. 로컬에서 원격 동기화: bash scripts/remote-env-sync.sh push');
  write('    3. 키 목록 검증: bash scripts/remote-env-sync.sh verify');
  write(
    '    4. CHECKOUT_ENABLED_GATEWAYS 또는 PAYMENT_GATEWAY로 활성화한 결제수단의 키만 필수입니다.',
  );
  write(line.trimEnd());
  write('');

  process.exit(1);
}
