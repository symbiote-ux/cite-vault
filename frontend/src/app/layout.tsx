import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const geist = Geist({
  variable: '--font-geist',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

const heading = Plus_Jakarta_Sans({
  variable: '--font-heading',
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
});

export const metadata: Metadata = {
  title: 'ViralLens — Chat With Your Documents',
  description:
    'Multi-tenant document intelligence with grounded citations, version control, and table-aware PDF search.',
};

export const viewport: Viewport = {
  themeColor: '#f8f9fa',
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geist.variable} ${geistMono.variable} ${heading.variable} antialiased bg-background text-foreground font-display min-h-screen overflow-x-hidden`}
      >
        {children}
      </body>
    </html>
  );
}
