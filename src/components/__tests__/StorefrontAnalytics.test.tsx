import { expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import StorefrontAnalytics from '@/components/shared/layout/StorefrontAnalytics';

const pathname = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ usePathname: pathname }));
vi.mock('next/script', () => ({ default: () => <span data-testid="analytics-script" /> }));

it.each(['/ko/verify-email', '/en/reset-password/'])('does not load analytics on %s', route => {
  pathname.mockReturnValue(route);
  expect(render(<StorefrontAnalytics />).queryByTestId('analytics-script')).toBeNull();
});

it('keeps storefront tracking on ordinary pages', () => {
  pathname.mockReturnValue('/ko/login');
  expect(render(<StorefrontAnalytics />).getAllByTestId('analytics-script')).toHaveLength(2);
});
