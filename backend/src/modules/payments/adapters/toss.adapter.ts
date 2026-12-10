import { Inject, Injectable, Logger } from '@nestjs/common';
import { BadGatewayException } from '@nestjs/common';
import {
  PaymentGateway,
  PrepareResult,
  ConfirmResult,
  CancelResult,
  PartialCancelParams,
  PartialCancelResult,
} from '../interfaces/payment-gateway.interface';
import { PAYMENT_CONFIG, PaymentConfig } from '../../../config/payment.config';
import { requestPaymentJson } from '../payment-http.util';
import { verifyPaymentHmacSha256 } from '../payment-hmac.util';
import { PaymentMethod } from '../entities/payment.entity';
import { classifyTossKeyStage } from '../../../config/toss-key-mode';

@Injectable()
export class TossPaymentAdapter implements PaymentGateway {
  readonly supportsRefundIdempotency = true;

  private readonly logger = new Logger(TossPaymentAdapter.name);
  private readonly secretKey: string;
  private readonly clientKey: string;

  constructor(
    @Inject(PAYMENT_CONFIG)
    config: PaymentConfig,
  ) {
    this.secretKey = config.toss.secretKey;
    this.clientKey = config.toss.clientKey;
    this.logKeyStage();
  }

  /**
   * 상점 계약 전에는 테스트 키로 동작하는 것이 정상이므로 기동을 막지는 않고 단계만 남긴다.
   * 문서 예제용 공개 키는 운영 환경검증(env-validator)에서 이미 배포를 막는다.
   */
  private logKeyStage(): void {
    const stages = [classifyTossKeyStage(this.clientKey), classifyTossKeyStage(this.secretKey)];
    if (stages.includes('docs-test')) {
      this.logger.error(
        'Toss 결제 키가 문서 예제용 공개 키(상점 tgen_docs)입니다. 상점관리자 > 개발자센터에서 이 상점의 API 키를 설정해야 합니다.',
      );
      return;
    }
    if (stages.includes('test')) {
      this.logger.warn(
        'Toss 결제 키가 테스트 키입니다 — 결제 흐름만 검증되고 실제 승인·정산은 되지 않습니다. 계약 완료 후 라이브 키로 교체하세요.',
      );
    }
  }

  private get authHeader(): string {
    return `Basic ${Buffer.from(`${this.secretKey}:`).toString('base64')}`;
  }

  async prepare(orderId: string, amount: number, context?: { orderNumber?: string }): Promise<PrepareResult> {
    return {
      clientKey: this.clientKey,
      orderId,
      providerOrderReference: context?.orderNumber ?? orderId,
      providerAmount: amount,
      providerCurrency: 'KRW',
    };
  }

  async confirm(paymentKey: string, amount: number, orderId: string, context?: { idempotencyKey?: string }): Promise<ConfirmResult> {
    const body = await requestPaymentJson<Record<string, unknown>>({
      url: 'https://api.tosspayments.com/v1/payments/confirm',
      init: {
        method: 'POST',
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
          ...(context?.idempotencyKey ? { 'Idempotency-Key': context.idempotencyKey } : {}),
        },
        body: JSON.stringify({ paymentKey, orderId, amount }),
      },
      logger: this.logger,
      errorLog: (response) => `Toss confirm failed: status=${response.status}, paymentKey=${paymentKey}`,
      errorMessage: '토스 API 오류',
    });
    if (body.status !== 'DONE') {
      this.logger.error(
        `Toss confirm incomplete: status=${String(body.status)}, paymentKey=${paymentKey}`,
      );
      throw new BadGatewayException('토스 결제가 완료되지 않았습니다.');
    }

    return {
      paymentKey,
      providerTransactionId: requireProviderTransactionId(body.paymentKey),
      providerOrderReference: String(body.orderId ?? ''),
      providerAmount: Number(body.totalAmount),
      providerCurrency: String(body.currency ?? ''),
      method: tossMethodToPaymentMethod(body.method),
      amount,
      status: 'confirmed',
      rawResponse: body as object,
    };
  }

  async cancel(paymentKey: string, reason: string): Promise<CancelResult> {
    const body = await requestPaymentJson<Record<string, unknown>>({
      url: `https://api.tosspayments.com/v1/payments/${paymentKey}/cancel`,
      init: {
        method: 'POST',
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ cancelReason: reason }),
      },
      logger: this.logger,
      errorLog: (response) => `Toss cancel failed: status=${response.status}, paymentKey=${paymentKey}`,
      errorMessage: '토스 API 취소 오류',
    });
    const cancels = body.cancels as Array<{ canceledAt?: string }> | undefined;

    return {
      cancelledAt: new Date(cancels?.[0]?.canceledAt ?? Date.now()),
      rawResponse: body as object,
    };
  }

  async partialCancel(params: PartialCancelParams): Promise<PartialCancelResult> {
    const body = await requestPaymentJson<Record<string, unknown>>({
      url: `https://api.tosspayments.com/v1/payments/${params.paymentKey}/cancel`,
      init: {
        method: 'POST',
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
          ...(params.idempotencyKey
            ? { 'Idempotency-Key': params.idempotencyKey }
            : {}),
        },
        body: JSON.stringify({
          cancelReason: params.cancelReason,
          cancelAmount: params.cancelAmount,
        }),
      },
      logger: this.logger,
      errorLog: (response) => `Toss partialCancel failed: status=${response.status}, paymentKey=${params.paymentKey}`,
      errorMessage: '토스 API 부분 취소 오류',
    });
    const cancels = body.cancels as Array<{ canceledAt?: string; transactionKey?: string }> | undefined;
    const lastCancel = Array.isArray(cancels) ? cancels[cancels.length - 1] : null;
    const refundId = typeof lastCancel?.transactionKey === 'string'
      ? lastCancel.transactionKey
      : `toss-${params.paymentKey}-${Date.now()}`;

    return {
      refundId,
      cancelledAt: new Date(lastCancel?.canceledAt ?? Date.now()),
      rawResponse: body as object,
    };
  }

  verifyWebhook(payload: unknown, signature: string): boolean {
    return verifyPaymentHmacSha256(payload, signature, {
      secret: this.secretKey,
      signatureEncoding: 'base64',
    });
  }
}

function requireProviderTransactionId(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadGatewayException('토스 결제 거래 식별자가 없습니다.');
  }
  return value;
}

// Toss는 method를 한글("카드", "계좌이체"...)로 준다. payments.method enum에 그대로 넣으면
// 'Data truncated' 로 승인 후 DB 동기화가 실패하므로 enum 값으로 변환한다.
const TOSS_METHOD_MAP: Record<string, PaymentMethod> = {
  카드: PaymentMethod.CARD,
  간편결제: PaymentMethod.CARD,
  계좌이체: PaymentMethod.BANK_TRANSFER,
  가상계좌: PaymentMethod.VIRTUAL_ACCOUNT,
  휴대폰: PaymentMethod.PHONE,
};

function tossMethodToPaymentMethod(method: unknown): PaymentMethod {
  return (typeof method === 'string' && TOSS_METHOD_MAP[method]) || PaymentMethod.CARD;
}
