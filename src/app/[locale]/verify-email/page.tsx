import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import RecoveryForm from '@/components/shared/auth/RecoveryForm';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'auth.recovery' });
  return { title: t('verifyTitle'), robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default function VerifyPage() {
  return <RecoveryForm flow="verify" />;
}
