import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { getUiMessages } from '@/i18n/ui-messages';
import VerifyPage from '@/app/[locale]/verify-email/page';
import ResetPage from '@/app/[locale]/reset-password/page';
import ForgotPage from '@/app/[locale]/forgot-password/page';

vi.mock('next-intl/server', () => ({ getTranslations: vi.fn() }));
const pages = { 'verify-email': VerifyPage, 'reset-password': ResetPage, 'forgot-password': ForgotPage };
function land(route: keyof typeof pages, query = '', locale = 'en') {
  window.history.replaceState(null, '', `/${locale}/${route}${query}`);
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const Page = pages[route];
  render(<StrictMode><NextIntlClientProvider locale={locale} messages={getUiMessages(locale)} timeZone="UTC"><Page /></NextIntlClientProvider></StrictMode>);
  expect(fetchMock).not.toHaveBeenCalled();
  return fetchMock;
}
function response(status: number) {
  return Response.json({ message: 'server response' }, { status });
}
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('verifies only on explicit confirmation and removes the token from the address', async () => {
  const fetchMock = land('verify-email', '?token=example&lang=en');
  expect(window.location.search).toBe('?lang=en');
  expect(screen.queryByText('example')).not.toBeInTheDocument();
  fetchMock.mockResolvedValueOnce(response(200));
  await userEvent.click(screen.getByRole('button', { name: 'Verify email' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Your email is verified');
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/auth/verify-email', expect.objectContaining({ method: 'POST', body: JSON.stringify({ token: 'example' }) }));
});

it.each(['verify-email', 'reset-password'] as const)('rejects missing and ambiguous tokens for %s', route => {
  land(route, route === 'reset-password' ? '?token=a&token=b' : '');
  expect(screen.getByRole('alert')).toHaveTextContent(/invalid, or expired/);
  expect(screen.queryByRole('button')).toBeNull();
});

it('shows a Korean invalid verification message on 401 without refresh or redirect', async () => {
  const fetchMock = land('verify-email', '?token=expired', 'ko');
  fetchMock.mockResolvedValueOnce(response(401));
  await userEvent.click(screen.getByRole('button', { name: '이메일 인증하기' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('만료');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(window.location.pathname).toBe('/ko/verify-email');
});

it('lets users retry a throttled forgot-password request and gives a neutral success message', async () => {
  const fetchMock = land('forgot-password');
  fetchMock.mockResolvedValueOnce(response(429)).mockResolvedValueOnce(response(200));
  await userEvent.type(screen.getByLabelText('Email'), 'unknown@example.com');
  const submit = screen.getByRole('button', { name: 'Send reset link' });
  await userEvent.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests');
  expect(screen.queryByRole('status')).toBeNull();
  await userEvent.click(submit);
  expect(await screen.findByRole('status')).toHaveTextContent('If this email is registered');
  expect(fetchMock).toHaveBeenLastCalledWith('/api/auth/forgot-password', expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'unknown@example.com' }) }));
});

it.each([200, 400])('validates and confirms the new password before reset (HTTP %i)', async status => {
  const fetchMock = land('reset-password', '?token=example');
  fetchMock.mockResolvedValueOnce(response(status));
  const password = screen.getByLabelText('Password');
  const confirm = screen.getByLabelText('Confirm Password');
  const submit = screen.getByRole('button', { name: 'Save new password' });
  await userEvent.type(password, 'password1');
  await userEvent.type(confirm, 'password1');
  await userEvent.click(submit);
  expect(screen.getByText('Password must contain at least one special character.')).toBeInTheDocument();
  await userEvent.type(password, '!');
  await userEvent.click(submit);
  expect(screen.getByText('Passwords do not match.')).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
  await userEvent.type(confirm, '!');
  await userEvent.click(submit);
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/auth/reset-password', expect.objectContaining({ method: 'POST', body: JSON.stringify({ token: 'example', newPassword: 'password1!' }) }));
  if (status === 200) expect(await screen.findByRole('status')).toHaveTextContent('Your password has been changed');
  else {
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid, or expired');
    expect(screen.getByRole('link', { name: 'Request a new reset link' })).toHaveAttribute('href', '/forgot-password');
  }
});
