import { NextResponse } from 'next/server';
import { hasLocale } from 'next-intl';
import { routing } from '@/i18n/routing';

// Eximbay는 결제 결과를 return_url로 form POST 한다(GET 쿼리 아님).
// 성공 페이지는 쿼리스트링을 읽어 서버(verify/retrieve)로 검증하므로, 여기서는 POST body를
// 그대로 쿼리스트링으로 옮겨 303 리다이렉트만 한다. 검증은 하지 않는다(백엔드 confirm 담당).
export async function POST(request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const form = await request.formData();
  const query = new URLSearchParams();
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') query.append(key, value);
  }
  return NextResponse.redirect(new URL(`/${locale}/checkout/success?${query.toString()}`, request.url), 303);
}
