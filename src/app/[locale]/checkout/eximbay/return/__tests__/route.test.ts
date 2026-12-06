import { describe, expect, it } from 'vitest';
import { POST } from '../route';

const post = (locale: string, body: string) =>
  POST(
    new Request(`http://localhost:5173/${locale}/checkout/eximbay/return`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    }),
    { params: Promise.resolve({ locale }) },
  );

describe('Eximbay return_url (POST → GET)', () => {
  it('form POST 결과를 성공 페이지 쿼리스트링으로 303 리다이렉트한다', async () => {
    const res = await post('en', 'rescode=0000&transaction_id=TX1&order_id=ORD-1&amount=650000');

    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(
      'http://localhost:5173/en/checkout/success?rescode=0000&transaction_id=TX1&order_id=ORD-1&amount=650000',
    );
  });

  it('지원하지 않는 locale은 기본 locale로 보낸다', async () => {
    const res = await post('xx', 'rescode=0000');

    expect(new URL(res.headers.get('location')!).pathname).toBe('/ko/checkout/success');
  });
});
