import { BadGatewayException } from '@nestjs/common';
import { TossPaymentAdapter } from '../adapters/toss.adapter';
import { createPaymentConfig } from '../../../config/payment.config';

const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('TossPaymentAdapter', () => {
  let adapter: TossPaymentAdapter;

  beforeEach(() => {
    adapter = new TossPaymentAdapter(
      createPaymentConfig({
        NODE_ENV: 'development',
        PAYMENT_GATEWAY: 'toss',
        TOSS_SECRET_KEY: 'test_secret',
        TOSS_CLIENT_KEY: 'test_ck_abc',
      }),
    );
    jest.clearAllMocks();
  });

  describe('confirm', () => {
    it('토스 API 200 → ConfirmResult 반환', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          paymentKey: 'pk123',
          method: 'card',
          totalAmount: 10000,
          status: 'DONE',
        }),
      });

      const result = await adapter.confirm('pk123', 10000, 'ORD-TEST-001');

      expect(result.paymentKey).toBe('pk123');
      expect(result.method).toBe('card');
      expect(result.status).toBe('confirmed');
    });

    it.each([
      ['카드', 'card'],
      ['간편결제', 'card'],
      ['계좌이체', 'bank_transfer'],
      ['가상계좌', 'virtual_account'],
      ['휴대폰', 'phone'],
    ])('토스 한글 method "%s" → payments.method enum "%s"', async (tossMethod, expected) => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ paymentKey: 'pk123', method: tossMethod, totalAmount: 10000, status: 'DONE' }),
      });

      const result = await adapter.confirm('pk123', 10000, 'ORD-TEST-001');

      expect(result.method).toBe(expected);
    });

    it('forwards the stable operation key to Toss', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          paymentKey: 'pk123',
          orderId: 'ORD-TEST-001',
          totalAmount: 10000,
          currency: 'KRW',
          method: 'card',
          status: 'DONE',
        }),
      });
      await adapter.confirm('pk123', 10000, 'ORD-TEST-001', { idempotencyKey: 'confirm-operation-key' });
      expect(mockFetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
        headers: expect.objectContaining({ 'Idempotency-Key': 'confirm-operation-key' }),
      }));
    });

    it('authoritative response without a transaction ID fails closed', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ orderId: 'ORD-TEST-001', totalAmount: 10000, currency: 'KRW' }),
      });

      await expect(adapter.confirm('client-supplied-key', 10000, 'ORD-TEST-001')).rejects.toThrow(
        BadGatewayException,
      );
    });

    it('WAITING_FOR_DEPOSIT 응답은 결제 완료로 인정하지 않는다', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          paymentKey: 'pk123',
          orderId: 'ORD-TEST-001',
          totalAmount: 10000,
          currency: 'KRW',
          method: 'virtual_account',
          status: 'WAITING_FOR_DEPOSIT',
        }),
      });

      await expect(adapter.confirm('pk123', 10000, 'ORD-TEST-001')).rejects.toThrow(
        BadGatewayException,
      );
    });

    it('토스 API 5xx → BadGatewayException', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ message: 'Internal error' }),
      });

      await expect(adapter.confirm('pk123', 10000, 'ORD-TEST-001')).rejects.toThrow(
        BadGatewayException,
      );
    });
  });

  describe('cancel', () => {
    it('전액 취소 → CancelResult 반환', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          cancels: [
            {
              canceledAt: '2026-01-01T00:00:00.000Z',
              cancelAmount: 10000,
            },
          ],
        }),
      });

      const result = await adapter.cancel('pk123', '단순 변심');

      expect(result.cancelledAt).toBeInstanceOf(Date);
    });

    it('토스 API 실패 → BadGatewayException', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ code: 'ALREADY_CANCELLED' }),
      });

      await expect(adapter.cancel('pk123', '취소')).rejects.toThrow(
        BadGatewayException,
      );
    });
  });

  describe('verifyWebhook', () => {
    it('올바른 서명 → true', () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const crypto = require('crypto');
      const payload = { eventType: 'PAYMENT_STATUS_CHANGED' };
      const sig = crypto
        .createHmac('sha256', 'test_secret')
        .update(JSON.stringify(payload))
        .digest('base64');

      expect(adapter.verifyWebhook(payload, sig)).toBe(true);
    });

    it('잘못된 서명 → false', () => {
      expect(adapter.verifyWebhook({ event: 'test' }, 'wrong_signature')).toBe(
        false,
      );
    });

    it('raw JSON bytes are signed without reserialization', () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const crypto = require('crypto');
      const raw = '{ "eventType": "PAYMENT_STATUS_CHANGED" }';
      const sig = crypto.createHmac('sha256', 'test_secret').update(raw).digest('base64');
      expect(adapter.verifyWebhook(raw, sig)).toBe(true);
      expect(adapter.verifyWebhook({ eventType: 'PAYMENT_STATUS_CHANGED' }, sig)).toBe(false);
    });
  });

  describe('prepare', () => {
    it('clientKey 반환', async () => {
      const result = await adapter.prepare('ORDER-123', 50000);
      expect(result.clientKey).toBe('test_ck_abc');
      expect(result.orderId).toBe('ORDER-123');
      expect(result).toMatchObject({
        providerOrderReference: 'ORDER-123',
        providerAmount: 50000,
        providerCurrency: 'KRW',
      });
    });
  });

  describe('partialCancel', () => {
    it('Toss 응답의 transactionKey를 refundId로 반환', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          cancels: [
            {
              canceledAt: '2026-01-01T00:00:00.000Z',
              cancelAmount: 5000,
              transactionKey: 'toss-txn-key-abc123',
            },
          ],
        }),
      });

      const result = await adapter.partialCancel({
        paymentKey: 'pk123',
        cancelAmount: 5000,
        cancelReason: '부분 환불',
      });

      expect(result.refundId).toBe('toss-txn-key-abc123');
      expect(result.cancelledAt).toBeInstanceOf(Date);
    });

    it('안정적인 멱등성 키를 Toss 요청 헤더로 전달', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          cancels: [{ transactionKey: 'toss-txn-idempotent' }],
        }),
      });

      await adapter.partialCancel({
        paymentKey: 'pk123',
        cancelAmount: 5000,
        cancelReason: '부분 환불',
        idempotencyKey: 'refund-key-123',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({
            'Idempotency-Key': 'refund-key-123',
          }),
        }),
      );
    });

    it('cancels 배열 마지막 항목의 transactionKey 사용', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          cancels: [
            { canceledAt: '2026-01-01T00:00:00.000Z', cancelAmount: 3000, transactionKey: 'first-key' },
            { canceledAt: '2026-01-02T00:00:00.000Z', cancelAmount: 5000, transactionKey: 'last-key' },
          ],
        }),
      });

      const result = await adapter.partialCancel({
        paymentKey: 'pk123',
        cancelAmount: 5000,
        cancelReason: '부분 환불',
      });

      expect(result.refundId).toBe('last-key');
    });

    it('transactionKey 없으면 toss- 폴백 ID 사용', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          cancels: [{ canceledAt: '2026-01-01T00:00:00.000Z', cancelAmount: 5000 }],
        }),
      });

      const result = await adapter.partialCancel({
        paymentKey: 'pk123',
        cancelAmount: 5000,
        cancelReason: '부분 환불',
      });

      expect(result.refundId).toMatch(/^toss-pk123-\d+$/);
    });

    it('Toss API 실패 → BadGatewayException', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ code: 'INVALID_REQUEST' }),
      });

      await expect(
        adapter.partialCancel({ paymentKey: 'pk123', cancelAmount: 5000, cancelReason: '환불' }),
      ).rejects.toThrow(BadGatewayException);
    });
  });
});
