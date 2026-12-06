import { Injectable, Logger } from '@nestjs/common';
import {
  PaymentGateway, PrepareResult, ConfirmResult, CancelResult,
  PartialCancelParams, PartialCancelResult,
} from '../interfaces/payment-gateway.interface';
import { PaymentMethod } from '../entities/payment.entity';

export const MOCK_TEST_SIGNATURE = 'mock-test-signature';

@Injectable()
export class MockPaymentAdapter implements PaymentGateway {
  constructor() {
    Logger.warn('Mock payment adapter is active. DO NOT use in production.', 'MockPaymentAdapter');
  }

  async prepare(orderId: string, amount: number, context?: { orderNumber?: string }): Promise<PrepareResult> {
    return {
      clientKey: 'mock_client_key',
      orderId,
      providerTransactionId: `mock-${context?.orderNumber ?? orderId}`,
      providerOrderReference: context?.orderNumber ?? orderId,
      providerAmount: amount,
      providerCurrency: 'KRW',
      gatewayPayload: { paymentKey: `mock-${context?.orderNumber ?? orderId}` },
    };
  }

  async confirm(paymentKey: string, amount: number, orderId: string): Promise<ConfirmResult> {
    if (paymentKey.startsWith('fail_')) {
      throw new Error('Mock payment failed');
    }
    if (paymentKey !== `mock-${orderId}`) {
      throw new Error('Mock payment transaction mismatch');
    }
    return {
      paymentKey,
      providerTransactionId: `mock-${orderId}`,
      providerOrderReference: orderId,
      providerAmount: amount,
      providerCurrency: 'KRW',
      method: PaymentMethod.MOCK,
      amount,
      status: 'confirmed',
      rawResponse: { mock: true } as object,
    };
  }

  async cancel(paymentKey: string, reason: string): Promise<CancelResult> {
    return { cancelledAt: new Date(), rawResponse: { mock: true, reason, paymentKey } as object };
  }

  async partialCancel(params: PartialCancelParams): Promise<PartialCancelResult> {
    return {
      refundId: `mock-refund-${Date.now()}`,
      cancelledAt: new Date(),
      rawResponse: { mock: true, ...params } as object,
    };
  }

  verifyWebhook(_payload: unknown, signature: string): boolean {
    // In mock mode, require a specific test signature to prevent accidental acceptance
    return signature === MOCK_TEST_SIGNATURE;
  }
}
