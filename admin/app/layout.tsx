import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { ShieldAlert } from 'lucide-react';
import { SidebarNav } from '../components/SidebarNav';
import { TopBar } from '../components/TopBar';
import { requireAdmin } from '../lib/auth/adminAccess';
import './globals.css';

export const dynamic = 'force-dynamic';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'FabZone Admin · Control Center',
  description: 'Protected administrator control center for FabZone marketplace.',
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  let adminEmail: string | null = null;
  let adminSource: string | null = null;
  let accessError: string | null = null;

  try {
    const admin = await requireAdmin();
    adminEmail = admin.email;
    adminSource = admin.source;
  } catch (err) {
    accessError = err instanceof Error ? err.message : 'Administrator authentication required via Cloudflare Access.';
  }

  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-[#f4f6f8] text-slate-900 overflow-hidden">
        {!adminEmail ? (
          <div className="flex h-screen w-full items-center justify-center p-6 bg-slate-50">
            <div className="max-w-md w-full rounded-3xl border border-rose-200 bg-white p-8 text-center shadow-lg space-y-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
                <ShieldAlert className="h-7 w-7" />
              </div>
              <h1 className="text-xl font-bold text-slate-900">Protected Admin Access</h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {accessError}
              </p>
              <p className="text-xs text-slate-400">
                Access is managed passwordlessly through Cloudflare Access. No in-app passwords are used.
              </p>
            </div>
          </div>
        ) : (
          <div className="flex h-screen w-full items-center justify-center p-4 sm:p-6 lg:p-8">
            <div className="flex w-full max-w-[1500px] h-full max-h-[960px] rounded-[2rem] bg-white shadow-xl overflow-hidden border border-slate-200">
              <SidebarNav />
              <div className="flex flex-1 flex-col overflow-hidden relative bg-[#fafbfc] border-l border-slate-100">
                <TopBar adminEmail={adminEmail} adminSource={adminSource || 'cloudflare_access'} />
                <main className="flex-1 overflow-y-auto px-6 pb-8 pt-4">
                  <div className="mx-auto w-full max-w-7xl h-full">
                    {children}
                  </div>
                </main>
              </div>
            </div>
          </div>
        )}
      </body>
    </html>
  );
}
