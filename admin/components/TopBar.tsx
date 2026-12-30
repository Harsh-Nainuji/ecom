'use client';

import { ShieldCheck } from 'lucide-react';

export function TopBar({
  adminEmail = 'Verified Admin',
  adminSource = 'cloudflare_access',
}: {
  adminEmail?: string;
  adminSource?: string;
}) {
  return (
    <header className="flex h-20 w-full items-center justify-between px-8 border-b border-slate-100 bg-white">
      <div className="flex items-center gap-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-[11px] font-semibold text-emerald-700">
          <ShieldCheck className="h-3.5 w-3.5" />
          {adminSource === 'local_dev_bypass' ? 'Local Dev Mode' : 'Cloudflare Access Verified'}
        </span>
      </div>

      <div className="flex items-center gap-3 pl-4 border-l border-slate-200">
        <div className="text-right">
          <p className="text-sm font-bold text-slate-900 leading-tight">{adminEmail}</p>
          <p className="text-[11px] font-medium text-slate-500">Administrator (Passwordless)</p>
        </div>
        <div className="h-10 w-10 rounded-full bg-slate-900 flex items-center justify-center text-white font-bold text-sm">
          {adminEmail.charAt(0).toUpperCase()}
        </div>
      </div>
    </header>
  );
}
