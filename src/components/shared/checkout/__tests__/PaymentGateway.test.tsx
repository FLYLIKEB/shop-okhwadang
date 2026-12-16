import { getUiMessages } from '@/i18n/ui-messages';
const uiMessages = getUiMessages('ko');
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createRef } from 'react';
import PaymentGateway, { type PaymentGatewayHandle } from '@/components/shared/checkout/PaymentGateway';
import type { PreparePaymentResponse } from '@/lib/api';

const mockTossRequestPayment = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const stripeMocks = vi.hoisted(() => ({
  loadStripe: vi.fn(),
  eventHandlers: {} as Record<string, () => void>,
  unmount: vi.fn(),
  confirmPayment: vi.fn().mockResolvedValue({ error: null }),
}));

vi.mock('next-intl', async () => {
  const { createTranslator } = await vi.importActual<typeof import('next-intl')>('next-intl');
  return {
    useTranslations: (namespace: 'checkout') => createTranslator({ locale: 'en', messages: uiMessages, namespace }),
  };
});

vi.mock('@tosspayments/tosspayments-sdk', () => ({
  ANONYMOUS: '@@ANONYMOUS',
  loadTossPayments: vi.fn().mockResolvedValue({
    widgets: vi.fn().mockReturnValue({
      setAmount: vi.fn().mockResolvedValue(undefined),
      renderPaymentMethods: vi.fn().mockResolvedValue({
        on: vi.fn(),
        getSelectedPaymentMethod: vi.fn().mockResolvedValue({ code: 'CARD' }),
        destroy: vi.fn().mockResolvedValue(undefined),
      }),
      renderAgreement: vi.fn().mockResolvedValue(undefined),
      requestPayment: mockTossRequestPayment,
    }),
  }),
}));

vi.mock('@stripe/stripe-js', () => ({
  loadStripe: stripeMocks.loadStripe,
}));

const baseProps = {
  orderId: 1,
  orderNumber: 'ORDER-001',
  amount: 50000,
  onError: vi.fn(),
};

describe('PaymentGateway', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    delete window.Naver;
    delete window.EXIMBAY;
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_publishable';
    stripeMocks.eventHandlers = {};
    stripeMocks.loadStripe.mockResolvedValue({
      elements: vi.fn().mockReturnValue({
        create: vi.fn().mockReturnValue({
          mount: vi.fn(),
          unmount: stripeMocks.unmount,
          on: vi.fn((event: string, handler: () => void) => {
            stripeMocks.eventHandlers[event] = handler;
          }),
        }),
      }),
      confirmPayment: stripeMocks.confirmPayment,
    });
  });
  it('locale=ko + 유효 clientKey → Toss 결제위젯 영역을 렌더링한다', async () => {
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'toss',
      clientKey: 'test_ck_real_value',
      gatewayPayload: { customerKey: 'member-customer-key' },
    };
    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="ko"
        {...baseProps}
      />,
    );
    expect(document.querySelector('#toss-payment-methods')).toBeInTheDocument();
    await act(async () => {});
    expect(document.querySelector('#toss-payment-methods')).toHaveAttribute('aria-busy', 'false');
  });

  it('unmount during SDK loading never renders into the next checkout', async () => {
    const { loadTossPayments } = await import('@tosspayments/tosspayments-sdk');
    const sdk = await loadTossPayments('test_gck_fixture');
    vi.mocked(sdk.widgets).mockClear();
    let resolveSdk!: (value: typeof sdk) => void;
    vi.mocked(loadTossPayments).mockImplementationOnce(() => new Promise((resolve) => {
      resolveSdk = resolve;
    }));
    const onError = vi.fn();
    const { unmount } = render(<PaymentGateway
      prepareResult={{ paymentId: 1, orderId: 1, orderNumber: 'ORDER-001', amount: 50000, gateway: 'toss', clientKey: 'test_gck_fixture' }}
      locale="ko" {...baseProps} onError={onError}
    />);
    await act(async () => {});
    unmount();
    await act(async () => resolveSdk(sdk));
    expect(sdk.widgets).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('destroys a payment widget that finishes rendering after unmount', async () => {
    const { loadTossPayments } = await import('@tosspayments/tosspayments-sdk');
    const sdk = await loadTossPayments('test_gck_fixture');
    const widgets = sdk.widgets({ customerKey: 'member-customer-key' });
    const widget = await widgets.renderPaymentMethods({ selector: '#fixture' });
    vi.mocked(widgets.renderAgreement).mockClear();
    vi.mocked(widget.destroy).mockClear();
    let resolveWidget!: (value: typeof widget) => void;
    vi.mocked(widgets.renderPaymentMethods).mockImplementationOnce(() => new Promise((resolve) => {
      resolveWidget = resolve;
    }));
    const { unmount } = render(<PaymentGateway
      prepareResult={{ paymentId: 1, orderId: 1, orderNumber: 'ORDER-001', amount: 50000, gateway: 'toss', clientKey: 'test_gck_fixture' }}
      locale="ko" {...baseProps}
    />);
    await act(async () => {});
    unmount();
    await act(async () => resolveWidget(widget));
    expect(widget.destroy).toHaveBeenCalledTimes(1);
    expect(widgets.renderAgreement).not.toHaveBeenCalled();
  });

  it('preserves selection across amount/callback rerenders and only requests payment on confirm', async () => {
    const { loadTossPayments } = await import('@tosspayments/tosspayments-sdk');
    const sdk = await loadTossPayments('fixture');
    const widgets = sdk.widgets({ customerKey: 'member-key' });
    vi.clearAllMocks();
    const ref = createRef<PaymentGatewayHandle>();
    const prepared: PreparePaymentResponse = { paymentId: 1, orderId: 1, orderNumber: 'ORDER-001', amount: 50000, gateway: 'toss', clientKey: 'test_gck_fixture', gatewayPayload: { customerKey: 'member-key' } };
    const onMethod = vi.fn();
    const { rerender } = render(<PaymentGateway ref={ref} prepareResult={prepared} locale="ko" {...baseProps} onPaymentMethodChange={onMethod} />);
    await act(async () => {});
    expect(mockTossRequestPayment).not.toHaveBeenCalled();
    expect(onMethod).toHaveBeenCalledWith('CARD');
    rerender(<PaymentGateway ref={ref} prepareResult={{ ...prepared, amount: 60000 }} locale="ko" {...baseProps} amount={60000} onError={vi.fn()} onPaymentMethodChange={vi.fn()} />);
    await act(async () => {});
    expect(sdk.widgets).toHaveBeenCalledTimes(1);
    expect(widgets.renderPaymentMethods).toHaveBeenCalledTimes(1);
    expect(widgets.setAmount).toHaveBeenLastCalledWith({ currency: 'KRW', value: 60000 });
    expect(mockTossRequestPayment).not.toHaveBeenCalled();
    await act(async () => ref.current?.confirm());
    expect(mockTossRequestPayment).toHaveBeenCalledTimes(1);
    expect(mockTossRequestPayment).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'ORDER-001' }));
    expect(JSON.parse(sessionStorage.getItem('tossPaymentContext') ?? '{}')).toEqual({ orderId: 1, orderNumber: 'ORDER-001', amount: 60000 });
  });

  it('reports initialization failure once despite amount changes and retries only on click', async () => {
    const { loadTossPayments } = await import('@tosspayments/tosspayments-sdk');
    const onError = vi.fn();
    const prepared: PreparePaymentResponse = { paymentId: 1, orderId: 1, orderNumber: 'ORDER-001', amount: 50000, gateway: 'toss', clientKey: 'test_gck_fixture' };
    vi.mocked(loadTossPayments).mockRejectedValueOnce({ code: 'UNKNOWN', message: '알 수 없는 에러가 발생했습니다.' });
    const { rerender } = render(<PaymentGateway prepareResult={prepared} locale="ko" {...baseProps} onError={onError} />);
    await act(async () => {});
    expect(onError).toHaveBeenCalledWith(uiMessages.checkout.paymentMethodLoadError);
    rerender(<PaymentGateway prepareResult={{ ...prepared }} locale="ko" {...baseProps} amount={60000} onError={onError} />);
    await act(async () => {});
    expect(onError).toHaveBeenCalledTimes(1);
    expect(loadTossPayments).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(screen.getByRole('button', { name: uiMessages.checkout.retryPaymentInitialization }));
    await act(async () => {});
    expect(loadTossPayments).toHaveBeenCalledTimes(2);
    expect(document.querySelector('#toss-payment-methods')).toHaveAttribute('aria-busy', 'false');
    expect(mockTossRequestPayment).not.toHaveBeenCalled();
  });

  it('pins the review UI for test widgets and preserves live and agreement settings', async () => {
    const { loadTossPayments } = await import('@tosspayments/tosspayments-sdk');
    const sdk = await loadTossPayments('fixture');
    const widgets = sdk.widgets({ customerKey: 'member-key' });
    vi.clearAllMocks();
    const prepared: PreparePaymentResponse = { paymentId: 1, orderId: 1, orderNumber: 'ORDER-001', amount: 50000, gateway: 'toss', clientKey: 'test_gck_fixture' };
    const { unmount } = render(<PaymentGateway prepareResult={prepared} locale="ko" {...baseProps} />);
    await act(async () => {});
    expect(widgets.renderPaymentMethods).toHaveBeenCalledWith({ selector: '#toss-payment-methods', variantKey: 'OKHWADANG_TEST' });
    expect(widgets.renderAgreement).toHaveBeenCalledWith({ selector: '#toss-payment-agreement' });
    unmount();
    vi.stubEnv('NEXT_PUBLIC_TOSS_PAYMENT_VARIANT_KEY', 'DEFAULT');
    vi.stubEnv('NEXT_PUBLIC_TOSS_AGREEMENT_VARIANT_KEY', 'TERMS');
    const review = render(<PaymentGateway prepareResult={prepared} locale="ko" {...baseProps} />);
    await act(async () => {});
    expect(widgets.renderPaymentMethods).toHaveBeenLastCalledWith({ selector: '#toss-payment-methods', variantKey: 'OKHWADANG_TEST' });
    review.unmount();
    vi.stubEnv('NEXT_PUBLIC_TOSS_PAYMENT_VARIANT_KEY', 'SHOP');
    render(<PaymentGateway prepareResult={{ ...prepared, clientKey: 'live_gck_fixture' }} locale="ko" {...baseProps} />);
    await act(async () => {});
    expect(widgets.renderPaymentMethods).toHaveBeenLastCalledWith({ selector: '#toss-payment-methods', variantKey: 'SHOP' });
    expect(widgets.renderAgreement).toHaveBeenLastCalledWith({ selector: '#toss-payment-agreement', variantKey: 'TERMS' });
    vi.unstubAllEnvs();
  });

  it('maps SDK request errors and does not request over the merchant amount limit', async () => {
    const ref = createRef<PaymentGatewayHandle>();
    const prepared: PreparePaymentResponse = { paymentId: 1, orderId: 1, orderNumber: 'ORDER-001', amount: 50000, gateway: 'toss', clientKey: 'test_gck_fixture' };
    const { rerender } = render(<PaymentGateway ref={ref} prepareResult={prepared} locale="ko" {...baseProps} />);
    await act(async () => {});
    mockTossRequestPayment.mockRejectedValueOnce({ code: 'NEED_AGREEMENT_WITH_REQUIRED_TERMS', message: 'raw provider message' });
    await expect(ref.current?.confirm()).rejects.toThrow(uiMessages.checkout.tossAgreementError);
    mockTossRequestPayment.mockClear();
    rerender(<PaymentGateway ref={ref} prepareResult={prepared} locale="ko" {...baseProps} amount={10_000_001} />);
    await act(async () => {});
    await expect(ref.current?.confirm()).rejects.toThrow(uiMessages.checkout.tossAmountLimitError);
    expect(mockTossRequestPayment).not.toHaveBeenCalled();
  });

  it('allows the exact merchant limit and handles user cancellation without a failure', async () => {
    const ref = createRef<PaymentGatewayHandle>();
    const prepared: PreparePaymentResponse = { paymentId: 1, orderId: 1, orderNumber: 'ORDER-001', amount: 10_000_000, gateway: 'toss', clientKey: 'test_gck_fixture' };
    render(<PaymentGateway ref={ref} prepareResult={prepared} locale="ko" {...baseProps} amount={10_000_000} />);
    await act(async () => {});
    mockTossRequestPayment.mockRejectedValueOnce({ code: 'USER_CANCEL' });
    await expect(ref.current?.confirm()).resolves.toBeUndefined();
    expect(mockTossRequestPayment).toHaveBeenCalledTimes(1);
    expect(baseProps.onError).not.toHaveBeenCalled();
  });

  it('does not request payment when unmounted during the final amount update', async () => {
    const { loadTossPayments } = await import('@tosspayments/tosspayments-sdk');
    const sdk = await loadTossPayments('fixture');
    const widgets = sdk.widgets({ customerKey: 'member-key' });
    const ref = createRef<PaymentGatewayHandle>();
    const prepared: PreparePaymentResponse = { paymentId: 1, orderId: 1, orderNumber: 'ORDER-001', amount: 50000, gateway: 'toss', clientKey: 'test_gck_fixture' };
    const { unmount } = render(<PaymentGateway ref={ref} prepareResult={prepared} locale="ko" {...baseProps} />);
    await act(async () => {});
    let resolveAmount!: () => void;
    vi.mocked(widgets.setAmount).mockImplementationOnce(() => new Promise<void>((resolve) => { resolveAmount = resolve; }));
    const confirmation = ref.current!.confirm();
    const rejectedConfirmation = expect(confirmation).rejects.toThrow(uiMessages.checkout.tossRequestError);
    await act(async () => {});
    unmount();
    await act(async () => resolveAmount());
    await rejectedConfirmation;
    expect(mockTossRequestPayment).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('tossPaymentContext')).toBeNull();
  });

  it('gateway=stripe + 유효 clientKey → Stripe Element 라디오 표시', () => {
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'stripe',
      clientKey: 'pi_secret_value',
    };
    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
      />,
    );
    expect(screen.getByText(uiMessages.checkout.stripePayment)).toBeInTheDocument();
  });

  it('Stripe가 ready 전이면 confirm을 명시적으로 거부한다', async () => {
    const ref = createRef<PaymentGatewayHandle>();
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'stripe',
      clientKey: 'pi_secret_value',
    };
    render(
      <PaymentGateway
        ref={ref}
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
      />,
    );

    await expect(ref.current?.confirm()).rejects.toThrow(
      '결제 수단이 아직 준비되지 않았습니다.',
    );
    expect(stripeMocks.confirmPayment).not.toHaveBeenCalled();
  });

  it('Stripe 초기화 실패를 부모에 전달하고 재시도로 ready 상태를 복구한다', async () => {
    const user = userEvent.setup();
    const onError = vi.fn();
    const ref = createRef<PaymentGatewayHandle>();
    stripeMocks.loadStripe.mockRejectedValueOnce(new Error('sdk blocked'));
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'stripe',
      clientKey: 'pi_secret_value',
    };
    render(
      <PaymentGateway
        ref={ref}
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
        onError={onError}
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('sdk blocked');
    expect(onError).toHaveBeenCalledWith('sdk blocked');
    await expect(ref.current?.confirm()).rejects.toThrow();

    await user.click(screen.getByRole('button', { name: uiMessages.checkout.retryPaymentInitialization }));
    await waitFor(() => expect(stripeMocks.eventHandlers.ready).toBeTypeOf('function'));
    await act(async () => stripeMocks.eventHandlers.ready());
    await waitFor(() => {
      expect(screen.queryByText('결제 수단 불러오는 중...')).not.toBeInTheDocument();
    });
    await expect(ref.current?.confirm()).resolves.toBeUndefined();
    expect(stripeMocks.confirmPayment).toHaveBeenCalledTimes(1);
  });

  it('Stripe loaderror 뒤 늦은 ready 이벤트가 오류와 재시도 UI를 덮지 않는다', async () => {
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'stripe',
      clientKey: 'pi_secret_value',
    };
    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
      />,
    );

    await waitFor(() => expect(stripeMocks.eventHandlers.loaderror).toBeTypeOf('function'));
    await act(async () => stripeMocks.eventHandlers.loaderror());
    expect(await screen.findByRole('alert')).toHaveTextContent('결제 수단을 불러오는데 실패했습니다.');

    await act(async () => stripeMocks.eventHandlers.ready());
    expect(screen.getByRole('alert')).toHaveTextContent('결제 수단을 불러오는데 실패했습니다.');
    expect(screen.getByRole('button', { name: uiMessages.checkout.retryPaymentInitialization })).toBeInTheDocument();
  });

  it('Stripe confirm 요청이 진행 중이면 중복 provider confirm을 거부한다', async () => {
    const ref = createRef<PaymentGatewayHandle>();
    let resolveConfirmation: ((value: { error: null }) => void) | undefined;
    stripeMocks.confirmPayment.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveConfirmation = resolve;
      }),
    );
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'stripe',
      clientKey: 'pi_secret_value',
    };
    render(
      <PaymentGateway
        ref={ref}
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
      />,
    );
    await waitFor(() => expect(stripeMocks.eventHandlers.ready).toBeTypeOf('function'));
    await act(async () => stripeMocks.eventHandlers.ready());

    const firstConfirmation = ref.current!.confirm();
    await expect(ref.current!.confirm()).rejects.toThrow(
      'Payment confirmation is already in progress.',
    );
    expect(stripeMocks.confirmPayment).toHaveBeenCalledTimes(1);

    resolveConfirmation?.({ error: null });
    await expect(firstConfirmation).resolves.toBeUndefined();
  });

  it('loadStripe가 null을 반환하면 초기화 오류와 재시도를 표시한다', async () => {
    stripeMocks.loadStripe.mockResolvedValueOnce(null);
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'stripe',
      clientKey: 'pi_secret_value',
    };
    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Stripe 결제를 초기화하지 못했습니다.',
    );
    expect(screen.getByRole('button', { name: uiMessages.checkout.retryPaymentInitialization })).toBeInTheDocument();
  });

  it('Stripe 응답의 client secret이 비어도 mock으로 우회하지 않고 설정 오류를 표시한다', async () => {
    const ref = createRef<PaymentGatewayHandle>();
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'stripe',
      clientKey: '',
    };
    render(
      <PaymentGateway
        ref={ref}
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Stripe 설정이 올바르지 않습니다.',
    );
    await expect(ref.current?.confirm()).rejects.toThrow();
    expect(screen.queryByText('테스트 결제')).not.toBeInTheDocument();
  });

  it('Stripe 초기화 promise가 끝나지 않으면 timeout 오류와 재시도를 표시한다', async () => {
    vi.useFakeTimers();
    stripeMocks.loadStripe.mockImplementationOnce(() => new Promise(() => undefined));
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'stripe',
      clientKey: 'pi_secret_value',
    };
    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Payment methods took too long to load.',
    );
    expect(screen.getByRole('button', { name: uiMessages.checkout.retryPaymentInitialization })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('clientKey=mock_client_key → Mock 라디오 표시', () => {
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'mock',
      clientKey: 'mock_client_key',
    };
    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="ko"
        {...baseProps}
      />,
    );
    expect(screen.getByText(/테스트 결제/)).toBeInTheDocument();
  });

  it('locale=en + clientKey=mock_client_key → Mock 라디오 (Stripe 분기 안 탐)', () => {
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'stripe',
      clientKey: 'mock_client_key',
    };
    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
      />,
    );
    expect(screen.getByText(/test payment \(mock\)/i)).toBeInTheDocument();
    expect(screen.queryByText(uiMessages.checkout.stripePayment)).not.toBeInTheDocument();
  });



  it('gateway=paypal + redirectUrl → PayPal 라디오와 안내 표시', () => {
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'paypal',
      clientKey: 'paypal-client',
      redirectUrl: 'https://www.paypal.com/checkoutnow?token=PAYPAL-ORDER-1',
      availableGateways: ['paypal', 'naverpay'],
    };
    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="en"
        {...baseProps}
      />,
    );
    expect(screen.getByRole('radio', { name: /PayPal/i })).toBeInTheDocument();
    expect(screen.queryByText('PayPal 승인 페이지로 이동합니다.')).not.toBeInTheDocument();
  });

  it('gateway=naverpay → 네이버페이만 표시', () => {
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'naverpay',
      clientKey: 'naverpay-client',
      availableGateways: ['naverpay', 'paypal'],
      gatewayPayload: { chainId: 'naverpay-chain', mode: 'development' },
    };
    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="ko"
        {...baseProps}
      />,
    );
    expect(screen.getByRole('radio', { name: /Naver Pay/i })).toBeInTheDocument();
    expect(screen.queryByText('해외 사용자는 결제가 실패할 수 있습니다.')).not.toBeInTheDocument();
  });


  it('gateway=naverpay confirm() → NaverPay SDK open 호출', async () => {
    const open = vi.fn();
    const create = vi.fn().mockReturnValue({ open });
    window.Naver = { Pay: { create } };
    const ref = createRef<PaymentGatewayHandle>();
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'naverpay',
      clientKey: 'naverpay-client',
      availableGateways: ['naverpay', 'paypal'],
      gatewayPayload: { chainId: 'naverpay-chain', mode: 'development' },
    };

    render(
      <PaymentGateway
        ref={ref}
        prepareResult={prepareResult}
        locale="ko"
        {...baseProps}
      />,
    );

    await act(async () => {
      await ref.current!.confirm();
    });

    expect(create).toHaveBeenCalledWith({
      mode: 'development',
      payType: 'normal',
      clientId: 'naverpay-client',
      chainId: 'naverpay-chain',
    });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      merchantPayKey: 'ORDER-001',
      totalPayAmount: 50000,
      returnUrl: 'http://localhost:3000/ko/checkout/success',
    }));
    expect(sessionStorage.getItem('naverpayPaymentContext')).toContain('ORDER-001');
  });

  it('gateway=eximbay → 해외 커머스 카드 입력 shell을 표시하고 민감 필드는 readOnly로 둔다', () => {
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'eximbay',
      clientKey: 'dummy_mid',
      availableGateways: ['eximbay', 'paypal', 'naverpay'],
      gatewayPayload: {
        fgkey: 'fgkey',
        jsSdkUrl: 'https://api-test.eximbay.com/v3/javascriptSDK.js',
        payment: '{}',
        merchant: '{}',
        buyer: '{}',
        url: '{}',
      },
    };

    render(
      <PaymentGateway
        prepareResult={prepareResult}
        locale="ko"
        {...baseProps}
      />,
    );

    expect(screen.getByTestId('secure-card-entry-shell')).toBeInTheDocument();
    expect(screen.getByText(uiMessages.checkout.cardPaymentTitle)).toBeInTheDocument();
    expect(screen.getByText(uiMessages.checkout.creditCardTitle)).toBeInTheDocument();
    expect(screen.getByLabelText('Visa')).toBeInTheDocument();
    expect(screen.getByLabelText('Mastercard')).toBeInTheDocument();
    expect(screen.getByLabelText('American Express')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(uiMessages.checkout.cardNumberPlaceholder)).toHaveAttribute('readonly');
    expect(screen.getByPlaceholderText(uiMessages.checkout.cardCvcPlaceholder)).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: uiMessages.checkout.payNow })).not.toBeInTheDocument();
  });

  it('gateway=eximbay confirm() → Eximbay 보안 결제창 request_pay 호출', async () => {
    const requestPay = vi.fn();
    window.EXIMBAY = { request_pay: requestPay };
    const ref = createRef<PaymentGatewayHandle>();
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'eximbay',
      clientKey: 'dummy_mid',
      availableGateways: ['eximbay', 'paypal', 'naverpay'],
      gatewayPayload: {
        fgkey: 'fgkey',
        jsSdkUrl: 'https://api-test.eximbay.com/v3/javascriptSDK.js',
        payment: JSON.stringify({ order_id: 'ORDER-001' }),
        merchant: JSON.stringify({ mid: 'dummy_mid' }),
        buyer: JSON.stringify({ name: 'order_1' }),
        url: JSON.stringify({ return_url: 'http://localhost:5173/ko/checkout/eximbay/return' }),
        settings: JSON.stringify({ display_type: 'R' }),
      },
    };

    render(
      <PaymentGateway
        ref={ref}
        prepareResult={prepareResult}
        locale="ko"
        {...baseProps}
      />,
    );

    await act(async () => {
      await ref.current!.confirm();
    });

    expect(requestPay).toHaveBeenCalledWith(expect.objectContaining({
      fgkey: 'fgkey',
      payment: { order_id: 'ORDER-001' },
      merchant: { mid: 'dummy_mid' },
      settings: { display_type: 'R' },
    }));
    expect(sessionStorage.getItem('eximbayPaymentContext')).toContain('ORDER-001');
  });

  it('Mock gateway: confirm() 은 no-op (resolve)', async () => {
    const ref = createRef<PaymentGatewayHandle>();
    const prepareResult: PreparePaymentResponse = {
      paymentId: 1,
      orderId: 1,
      orderNumber: 'ORDER-001',
      amount: 50000,
      gateway: 'mock',
      clientKey: 'mock_client_key',
    };
    render(
      <PaymentGateway
        ref={ref}
        prepareResult={prepareResult}
        locale="ko"
        {...baseProps}
      />,
    );
    await expect(ref.current!.confirm()).resolves.toBeUndefined();
  });
});
