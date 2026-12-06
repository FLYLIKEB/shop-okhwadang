import { isManualBankTransfer, PaymentGatewayType, PaymentMethod } from '../entities/payment.entity';

describe('isManualBankTransfer', () => {
  it('무통장입금(bank_transfer + mock gateway)만 true', () => {
    expect(isManualBankTransfer({ method: PaymentMethod.BANK_TRANSFER, gateway: PaymentGatewayType.MOCK })).toBe(true);
  });

  it('토스 계좌이체(bank_transfer + toss)는 무통장입금이 아니다', () => {
    expect(isManualBankTransfer({ method: PaymentMethod.BANK_TRANSFER, gateway: PaymentGatewayType.TOSS })).toBe(false);
  });
});
