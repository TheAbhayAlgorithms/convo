import { Source_Serif_4 } from 'next/font/google';
import './globals.css';

const sourceSerif = Source_Serif_4({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  style: ['normal', 'italic'],
  display: 'swap',
});

export const metadata = {
  metadataBase: new URL('https://openconvo-chat.vercel.app'),
  title: 'Convo — Private chat and groups',
  description: 'Invite-only private chat and groups',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/logo.png?v=2',
    apple: '/logo.png?v=2',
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
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Convo — Private chat and groups',
    description: 'Invite-only private chat and groups',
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
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body className={sourceSerif.className}>{children}</body>
    </html>
  );
}
