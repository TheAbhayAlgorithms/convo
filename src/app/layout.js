import { JetBrains_Mono, Manrope, Roboto_Serif } from 'next/font/google';
import './globals.css';

const manrope = Manrope({
  subsets: ['latin'],
  weight: ['400', '500', '700', '800'],
  display: 'swap',
  variable: '--font-manrope',
});

const robotoSerif = Roboto_Serif({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-roboto-serif',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '700'],
  display: 'swap',
  variable: '--font-mono',
});

export const metadata = {
  metadataBase: new URL('https://openconvo-chat.vercel.app'),
  title: 'Convo — Private chat and groups',
  description: 'Invite-only private chat and groups',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    title: 'Convo',
    statusBarStyle: 'black-translucent',
  },
  openGraph: {
    title: 'Convo — Private chat and groups',
    description: 'Invite-only private chat and groups',
    url: 'https://openconvo-chat.vercel.app',
    siteName: 'Convo',
    type: 'website',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Convo — Private chat and groups',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Convo — Private chat and groups',
    description: 'Invite-only private chat and groups',
    images: ['/og-image.png'],
  },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#09090b',
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${manrope.variable} ${robotoSerif.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className={robotoSerif.className}>{children}</body>
    </html>
  );
}
