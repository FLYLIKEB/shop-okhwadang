'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { authApi } from '@/lib/api';
import { ApiHttpError } from '@/lib/api-error';
import { isValidEmail, passwordValidationKey } from '@/lib/validators';
import { Button } from '@/components/ui/button';
import FormInput from '@/components/ui/FormInput';

type Flow = 'verify' | 'forgot' | 'reset';

export default function RecoveryForm({ flow }: { flow: Flow }) {
  const t = useTranslations('auth');
  const [token, setToken] = useState<string | null>(null);
  const readLink = useRef(false);
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState<{ field: string; message: string }>();

  // Keep the email secret out of rendered HTML, router links, and subsequent history entries.
  // Reading the link never submits it (including during Strict Mode's effect replay).
  useEffect(() => {
    if (flow === 'forgot' || readLink.current) return;
    readLink.current = true;
    const url = new URL(window.location.href);
    const tokens = url.searchParams.getAll('token');
    setToken(tokens.length === 1 ? tokens[0].trim() : '');
    if (tokens.length) {
      url.searchParams.delete('token');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  }, [flow]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || complete || (flow !== 'forgot' && !token)) return;
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    setError('');
    setFieldError(undefined);
    if (flow === 'forgot' && !isValidEmail(email)) {
      setFieldError({ field: 'email', message: t('validation.emailInvalid') });
      return;
    }
    if (flow === 'reset') {
      const key = passwordValidationKey(password);
      if (key) {
        setFieldError({ field: 'password', message: t(`validation.${key}`) });
        return;
      }
      if (password !== data.get('confirm')) {
        setFieldError({ field: 'confirm', message: t('validation.passwordMismatch') });
        return;
      }
    }
    setPending(true);
    try {
      if (flow === 'forgot') await authApi.forgotPassword(email);
      else if (flow === 'verify') await authApi.verifyEmail(token!);
      else await authApi.resetPassword(token!, password);
      setComplete(true);
      setToken('');
    } catch (err) {
      const status = err instanceof ApiHttpError ? err.status : undefined;
      if (flow !== 'forgot' && (status === 400 || status === 401 || status === 410)) {
        setToken('');
      } else {
        setError(t(status === 429 ? 'recovery.rateLimitError' : 'recovery.retryError'));
      }
    } finally {
      setPending(false);
    }
  }

  const fieldMessage = (field: string) => fieldError?.field === field ? fieldError.message : undefined;
  const invalidLink = flow !== 'forgot' && token === '';
  return (
    <div className="editorial-content-page editorial-utility-page layout-container py-8 md:py-12">
      <div className="mx-auto w-full max-w-sm space-y-4">
        <h1 className="editorial-page-header typo-h1 font-normal">{t(`recovery.${flow}Title`)}</h1>
        {complete ? (
          <p role="status">{t(`recovery.${flow}Success`)}</p>
        ) : invalidLink ? (
          <div className="space-y-4">
            <p role="alert">{t(flow === 'reset' ? 'recovery.invalidReset' : 'recovery.invalidVerify')}</p>
            {flow === 'reset' && <Link className="editorial-link" href="/forgot-password">{t('recovery.newLink')}</Link>}
          </div>
        ) : (
          <form method="post" onSubmit={submit} onChange={() => setFieldError(undefined)} className="space-y-4">
            <p className="typo-body-sm text-muted-foreground">{t(`recovery.${flow}Description`)}</p>
            {flow === 'forgot' && (
              <FormInput name="email" type="email" autoComplete="email" required label={t('email')} error={fieldMessage('email')} />
            )}
            {flow === 'reset' && (
              <>
                <FormInput name="password" type="password" autoComplete="new-password" required label={t('password')} description={t('passwordHint')} error={fieldMessage('password')} />
                <FormInput name="confirm" type="password" autoComplete="new-password" required label={t('passwordConfirm')} error={fieldMessage('confirm')} />
              </>
            )}
            {error && <p role="alert" className="typo-body-sm text-destructive">{error}</p>}
            <Button type="submit" variant="black" className="w-full" disabled={pending || (flow !== 'forgot' && !token)}>{t(`recovery.${flow}Submit`)}</Button>
          </form>
        )}
        <Link href="/login" className="editorial-link">{t('loginSubmit')}</Link>
      </div>
    </div>
  );
}
