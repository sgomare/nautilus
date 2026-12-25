import type { Metadata } from 'next';
import './globals.css';
import { AuthProvider } from '@/lib/auth';

export const metadata: Metadata = {
  title: {
    default: 'Nautilus - AI Architecture & ROI Assessment',
    template: '%s · Nautilus',
  },
  description:
    'Upload your architecture diagram. Get an AI-powered technical feasibility assessment and understand the potential business value before investing in implementation.',
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}