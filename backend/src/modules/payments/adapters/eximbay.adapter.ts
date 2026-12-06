import * as crypto from 'crypto';
import { BadGatewayException, Inject, Injectable, Logger } from '@nestjs/common';
import {
  CancelResult,
  ConfirmResult,
  ConfirmContext,
  PartialCancelParams,
  PartialCancelResult,
  PaymentGateway,
  PrepareContext,
  PrepareResult,
} from '../interfaces/payment-gateway.interface';
import { PAYMENT_CONFIG, PaymentConfig } from '../../../config/payment.config';
import { requestPaymentJson } from '../payment-http.util';
import { verifyPaymentHmacSha256 } from '../payment-hmac.util';
import { PaymentMethod } from '../entities/payment.entity';

interface EximbayReadyResponse {
  rescode?: string;
  resmsg?: string;
  fgkey?: string;
  mid?: string;
  payment?: Record<string, unknown>;
  merchant?: Record<string, unknown>;
  buyer?: Record<string, unknown>;
  url?: Record<string, unknown>;
}

interface EximbayVerifyResponse {
  rescode?: string;
  resmsg?: string;
}

interface EximbayRetrieveResponse {
  rescode?: string;
  resmsg?: string;
  payment?: {
    order_id?: string;
    currency?: string;
    amount?: string;
    transaction_id?: string;
    status?: string;
    auth_code?: string;
    transaction_date?: string;
    balance?: string;
  };
  card_info?: Record<string, unknown>;
}

interface EximbayCancelResponse {
  rescode?: string;
  resmsg?: string;
  refund?: {
    refund_id?: string;
    refund_date?: string;
    refund_transaction_id?: string;
  };
  payment?: {
    order_id?: string;
    currency?: string;
    amount?: string;
    transaction_id?: string;
    balance?: string;
  };
}

const SUCCESS_RESCODE = '0000';
const SENSITIVE_KEY_PATTERN = /(card_number|cardnumber|pan|cvc|cvv|expiry|authorization|secret|key|token)/i;

@Injectable()
export class EximbayPaymentAdapter implements PaymentGateway {
  readonly supportsRefundIdempotency = true;
  private readonly logger = new Logger(EximbayPaymentAdapter.name);
  private readonly merchantId: string;
  private readonly apiKey: string;
  private readonly apiBaseUrl: string;
  private readonly jsSdkUrl: string;
  private readonly webhookSecret: string;
  private readonly frontendUrl: string;
  private readonly currency: string;
  private readonly lang: string;
  private readonly shopName: string;
  private readonly krwPerUsd: number;

  constructor(@Inject(PAYMENT_CONFIG) config: PaymentConfig) {
    this.merchantId = config.eximbay.merchantId;
    this.apiKey = config.eximbay.apiKey;
    this.apiBaseUrl = config.eximbay.apiBaseUrl;
    this.jsSdkUrl = config.eximbay.jsSdkUrl;
    this.webhookSecret = config.eximbay.webhookSecret;
    this.frontendUrl = config.frontendUrl;
    this.currency = config.eximbay.currency;
    this.lang = config.eximbay.lang;
    this.shopName = config.eximbay.shopName;
    this.krwPerUsd = config.eximbay.krwPerUsd;
  }

  async prepare(orderId: string, amount: number, context?: PrepareContext): Promise<PrepareResult> {
    this.ensureConfigured();
    const locale = context?.locale === 'en' ? 'en' : 'ko';
    const orderNumber = context?.orderNumber ?? orderId;
    const providerAmount = this.currency === 'USD' && context?.totalUsd !== undefined ? context.totalUsd.toFixed(2) : this.formatAmount(amount);
    const payment = {
      transaction_type: 'PAYMENT',
      order_id: orderNumber,
      currency: this.currency,
      amount: providerAmount,
      lang: this.resolveLang(locale),
      payment_method: 'P000',
    };
    const payload = {
      payment,
      merchant: {
        mid: this.merchantId,
        shop: this.shopName,
      },
      // Eximbay가 결제 안내 메일을 이 주소로 보낸다
      buyer: {
        name: context?.buyerName?.trim() || `order_${orderId}`,
        email: context?.buyerEmail?.trim() || `order-${orderId}@okhwadang.local`,
      },
      url: {
        // Eximbay는 결과를 return_url로 form POST 한다 → 프론트 route가 GET 성공 페이지로 303 변환
        return_url: `${this.frontendUrl}/${locale}/checkout/eximbay/return`,
        // 서버 간 통지 — 고객이 return_url로 복귀하지 않아도 승인 처리 (프론트 /api 프록시 경유, https)
        status_url: `${this.frontendUrl}/api/payments/eximbay/status`,
      },
      // R = 현재 창 리다이렉트 (기본 P = 팝업). SDK 호출 파라미터와 동일해야 fgkey가 맞는다.
      settings: { display_type: 'R' },
    };

    const body = await this.eximbayFetch<EximbayReadyResponse>('/v1/payments/ready', payload);
    const fgkey = typeof body.fgkey === 'string' ? body.fgkey : undefined;
    if (body.rescode !== SUCCESS_RESCODE || !fgkey) {
      this.logger.error(`Eximbay prepare failed: orderId=${orderNumber}, rescode=${String(body.rescode)}`);
      throw new BadGatewayException('Eximbay 결제 준비 실패');
    }

    return {
      clientKey: this.merchantId,
      orderId: orderNumber,
      providerOrderReference: orderNumber,
      providerAmount: Number(providerAmount),
      providerCurrency: this.currency,
      gatewayPayload: {
        fgkey,
        jsSdkUrl: this.jsSdkUrl,
        payment: JSON.stringify(payment),
        merchant: JSON.stringify(payload.merchant),
        buyer: JSON.stringify(payload.buyer),
        url: JSON.stringify(payload.url),
        settings: JSON.stringify(payload.settings),
      },
    };
  }

  async confirm(paymentKey: string, amount: number, orderId: string, context?: ConfirmContext): Promise<ConfirmResult> {
    this.ensureConfigured();
    const data = paymentKey.trim();
    if (!data) throw new BadGatewayException('Eximbay 결제 검증 데이터가 없습니다.');

    const callback = new URLSearchParams(data);
    if ((callback.get('rescode') ?? '') !== SUCCESS_RESCODE) {
      this.logger.error(`Eximbay callback declined: orderId=${orderId}, rescode=${callback.get('rescode') ?? ''}`);
      throw new BadGatewayException('Eximbay 결제 승인 실패');
    }

    const verify = await this.eximbayFetch<EximbayVerifyResponse>('/v1/payments/verify', { data });
    if (verify.rescode !== SUCCESS_RESCODE) {
      this.logger.error(`Eximbay verify failed: orderId=${orderId}, rescode=${String(verify.rescode)}`);
      throw new BadGatewayException('Eximbay 결제 검증 실패');
    }

    const transactionId = callback.get('transaction_id') ?? '';
    const callbackOrderId = callback.get('order_id') ?? orderId;
    const expectedAmount = this.currency === 'USD' && context?.totalUsd !== undefined ? context.totalUsd.toFixed(2) : this.formatAmount(amount);
    const retrieve = await this.retrieveByOrderId(callbackOrderId, amount, transactionId, expectedAmount);
    const payment = retrieve.payment;
    if (!payment || retrieve.rescode !== SUCCESS_RESCODE || payment.status !== 'SALE') {
      this.logger.error(`Eximbay retrieve declined: orderId=${orderId}, status=${String(payment?.status)}`);
      throw new BadGatewayException('Eximbay 결제 조회 실패');
    }

    if (payment.order_id !== orderId || Number(payment.amount) !== Number(expectedAmount)) {
      this.logger.error(`Eximbay amount/order mismatch: expected=${orderId}/${amount}, actual=${payment.order_id}/${payment.amount}`);
      throw new BadGatewayException('Eximbay 결제 정보가 주문과 일치하지 않습니다.');
    }

    return {
      paymentKey: requireEximbayTransactionId(payment.transaction_id),
      providerTransactionId: requireEximbayTransactionId(payment.transaction_id),
      providerOrderReference: payment.order_id,
      providerAmount: Number(payment.amount),
      providerCurrency: payment.currency,
      method: PaymentMethod.CARD,
      amount,
      status: 'confirmed',
      rawResponse: redactSensitive({ callback: Object.fromEntries(callback), retrieve }) as object,
    };
  }

  async cancel(
    paymentKey: string,
    reason: string,
    context?: Pick<PartialCancelParams, 'originalAmount' | 'orderNumber' | 'rawResponse'>,
  ): Promise<CancelResult> {
    const result = await this.partialCancel({
      paymentKey,
      cancelAmount: 0,
      cancelReason: reason,
      ...context,
    });
    return { cancelledAt: result.cancelledAt, rawResponse: result.rawResponse };
  }

  async partialCancel(params: PartialCancelParams): Promise<PartialCancelResult> {
    this.ensureConfigured();
    const retrieve = await this.resolveRefundPayment(params);
    const payment = retrieve.payment;
    if (!payment?.order_id || !payment.amount || !payment.balance) {
      throw new BadGatewayException('Eximbay 환불 대상 거래를 찾을 수 없습니다.');
    }

    const refundSeed = params.idempotencyKey ?? params.paymentKey;
    const refundId = `okhwadang-${crypto.createHash('sha256').update(refundSeed).digest('hex').slice(0, 54)}`;
    const refundAmount = params.providerRefundAmount !== undefined && payment.currency === 'USD'
      ? (params.providerRefundAmount / 100).toFixed(2) : this.formatAmount(params.cancelAmount);
    const isFull = params.cancelAmount <= 0 || Number(refundAmount) >= Number(payment.balance);
    const body = await this.eximbayFetch<EximbayCancelResponse>(
      `/v1/payments/${encodeURIComponent(params.paymentKey)}/cancel`,
      {
        mid: this.merchantId,
        refund: {
          refund_type: isFull ? 'F' : 'P',
          refund_amount: isFull ? payment.balance : refundAmount,
          refund_id: refundId,
          reason: params.cancelReason,
        },
        payment: {
          order_id: payment.order_id,
          currency: payment.currency ?? this.currency,
          amount: payment.amount,
          balance: payment.balance,
          lang: this.apiLang(),
        },
      },
    );

    if (body.rescode !== SUCCESS_RESCODE) {
      this.logger.error(`Eximbay cancel failed: paymentKey=${params.paymentKey}, rescode=${String(body.rescode)}`);
      throw new BadGatewayException('Eximbay 환불 실패');
    }

    return {
      refundId: body.refund?.refund_transaction_id ?? body.refund?.refund_id ?? refundId,
      cancelledAt: parseEximbayDate(body.refund?.refund_date),
      rawResponse: redactSensitive(body) as object,
    };
  }

  verifyWebhook(payload: unknown, signature: string): boolean {
    return verifyPaymentHmacSha256(payload, signature, {
      secret: this.webhookSecret,
      signatureEncoding: 'base64',
      comparison: 'encoded-digest-string',
    });
  }

  private async retrieveByOrderId(orderId: string, amount: number, transactionId?: string, providerAmount?: string): Promise<EximbayRetrieveResponse> {
    return this.eximbayFetch<EximbayRetrieveResponse>('/v1/payments/retrieve', {
      mid: this.merchantId,
      key_field: 'order_id',
      payment: {
        order_id: orderId,
        currency: this.currency,
        amount: providerAmount ?? this.formatAmount(amount),
        ...(transactionId ? { transaction_id: transactionId } : {}),
        lang: this.apiLang(),
      },
    });
  }

  private async retrieveByTransactionId(transactionId: string): Promise<EximbayRetrieveResponse> {
    return this.eximbayFetch<EximbayRetrieveResponse>('/v1/payments/retrieve', {
      mid: this.merchantId,
      key_field: 'transaction_id',
      payment: {
        transaction_id: transactionId,
        order_id: transactionId,
        currency: this.currency,
        amount: '1',
        lang: this.apiLang(),
      },
    });
  }

  private async resolveRefundPayment(params: PartialCancelParams): Promise<EximbayRetrieveResponse> {
    const fromRaw = extractEximbayRetrieveResponse(params.rawResponse);
    if (fromRaw?.payment?.order_id && fromRaw.payment.amount && fromRaw.payment.balance) {
      return fromRaw;
    }

    if (params.orderNumber && params.originalAmount) {
      return this.retrieveByOrderId(params.orderNumber, params.originalAmount, params.paymentKey);
    }

    return this.retrieveByTransactionId(params.paymentKey);
  }

  private async eximbayFetch<T>(path: string, body: unknown): Promise<T> {
    return requestPaymentJson<T>({
      url: `${this.apiBaseUrl}${path}`,
      init: {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.apiKey}:`).toString('base64')}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
      },
      logger: this.logger,
      errorLog: (response) => `Eximbay API failed: path=${path}, status=${response.status}`,
      errorMessage: 'Eximbay API 오류',
    });
  }

  private ensureConfigured(): void {
    if (!this.merchantId || !this.apiKey) {
      throw new BadGatewayException('Eximbay is not configured');
    }
  }

  private resolveLang(locale: string): string {
    if (this.lang) return this.lang;
    return locale === 'ko' ? 'KR' : 'EN';
  }

  // retrieve/cancel은 payment.lang 필수(빈 값이면 REQUIRED_PARAMETER_MISSING)
  private apiLang(): string {
    return this.lang || 'EN';
  }

  private formatAmount(amount: number): string {
    if (this.currency === 'KRW') return String(Math.round(amount));
    if (this.currency === 'USD') return (Number(amount) / this.krwPerUsd).toFixed(2);
    return String(amount);
  }
}

function requireEximbayTransactionId(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadGatewayException('Eximbay 결제 거래 식별자가 없습니다.');
  }
  return value;
}

function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      SENSITIVE_KEY_PATTERN.test(key) ? '[REDACTED]' : redactSensitive(item),
    ]),
  );
}

function extractEximbayRetrieveResponse(rawResponse: object | null | undefined): EximbayRetrieveResponse | null {
  if (!rawResponse || typeof rawResponse !== 'object') return null;
  const root = rawResponse as Record<string, unknown>;
  const retrieve = root.retrieve;
  if (retrieve && typeof retrieve === 'object' && !Array.isArray(retrieve)) {
    return retrieve as EximbayRetrieveResponse;
  }
  if (root.payment && typeof root.payment === 'object' && !Array.isArray(root.payment)) {
    return root as EximbayRetrieveResponse;
  }
  return null;
}

function parseEximbayDate(value: string | undefined): Date {
  if (!value || !/^\d{14}$/.test(value)) return new Date();
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12, 14)}+09:00`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}
