'use client';

import Script from 'next/script';
import { usePathname } from 'next/navigation';

const GOOGLE_TAG_ID = 'G-ENSHH2TBSY';

export default function StorefrontAnalytics() {
  const pathname = usePathname();
  // Email link landings may carry a one-time secret in the initial page URL.
  if (!pathname || /\/(verify-email|reset-password)\/?$/.test(pathname)) return null;
  return (
    <>
      <Script
        async
        src={`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_TAG_ID}`}
        strategy="afterInteractive"
      />
      <Script id="google-tag" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${GOOGLE_TAG_ID}');
        `}
      </Script>
    </>
  );
}
