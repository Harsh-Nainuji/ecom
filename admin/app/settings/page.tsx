"use client";

import React, { useState, useEffect } from 'react';
import { Settings, Landmark, CreditCard, ShieldCheck, Check, HardDrive, Image as ImageIcon, Database, RefreshCw, AlertCircle, CheckCircle2, Info, QrCode, Smartphone, Zap, Upload } from 'lucide-react';
import { getSystemSettings, updateSystemSettings, uploadAdminQrImage, getStorageHealthStats, type StorageHealthStats } from '../../lib/actions';

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshingStorage, setRefreshingStorage] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Storage Health State
  const [storageStats, setStorageStats] = useState<StorageHealthStats | null>(null);

  // Form State
  const [activeGatewayMode, setActiveGatewayMode] = useState<'razorpay' | 'phonepe' | 'paytm' | 'upi_qr'>('razorpay');
  const [razorpayKeyId, setRazorpayKeyId] = useState('');
  const [razorpayKeySecret, setRazorpayKeySecret] = useState('');
  const [phonepeMerchantId, setPhonepeMerchantId] = useState('');
  const [phonepeSaltKey, setPhonepeSaltKey] = useState('');
  const [phonepeSaltIndex, setPhonepeSaltIndex] = useState('1');
  const [paytmMerchantId, setPaytmMerchantId] = useState('');
  const [paytmMerchantKey, setPaytmMerchantKey] = useState('');
  const [adminUpiId, setAdminUpiId] = useState('');
  const [adminUpiName, setAdminUpiName] = useState('');
  const [adminQrImageUrl, setAdminQrImageUrl] = useState('');
  const [qrFile, setQrFile] = useState<File | null>(null);
  const [uploadingQr, setUploadingQr] = useState(false);

  const [razorpaySecretConfigured, setRazorpaySecretConfigured] = useState(false);
  const [razorpayWebhookConfigured, setRazorpayWebhookConfigured] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bankAccountName, setBankAccountName] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');
  const [bankName, setBankName] = useState('');

  async function loadData() {
    try {
      const [sysData, healthData] = await Promise.all([
        getSystemSettings(),
        getStorageHealthStats().catch(() => null),
      ]);
      setActiveGatewayMode((sysData as any).active_gateway_mode || 'razorpay');
      setRazorpayKeyId(sysData.razorpay_live_key_id);
      setRazorpayKeySecret('');
      setRazorpaySecretConfigured(Boolean((sysData as any).razorpay_secret_configured));
      setRazorpayWebhookConfigured(Boolean((sysData as any).razorpay_webhook_configured));
      setPhonepeMerchantId((sysData as any).phonepe_merchant_id || '');
      setPhonepeSaltKey((sysData as any).phonepe_salt_key || '');
      setPhonepeSaltIndex((sysData as any).phonepe_salt_index || '1');
      setPaytmMerchantId((sysData as any).paytm_merchant_id || '');
      setPaytmMerchantKey((sysData as any).paytm_merchant_key || '');
      setAdminUpiId((sysData as any).admin_upi_id || '');
      setAdminUpiName((sysData as any).admin_upi_name || '');
      setAdminQrImageUrl((sysData as any).admin_qr_image_url || '');

      setBankAccountName(sysData.admin_bank_account_name);
      setBankAccountNumber(sysData.admin_bank_account_number);
      setBankIfsc(sysData.admin_bank_ifsc);
      setBankName(sysData.admin_bank_name);
      setStorageStats(healthData);
    } catch (err) {
      console.error('Failed to load system settings', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleRefreshStorage() {
    setRefreshingStorage(true);
    try {
      const healthData = await getStorageHealthStats();
      setStorageStats(healthData);
    } catch (err) {
      console.error('Failed to refresh storage', err);
    } finally {
      setRefreshingStorage(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      let finalQrUrl = adminQrImageUrl;
      if (qrFile) {
        setUploadingQr(true);
        const formData = new FormData();
        formData.append('file', qrFile);
        finalQrUrl = await uploadAdminQrImage(formData);
        setAdminQrImageUrl(finalQrUrl);
        setQrFile(null);
      }

      await updateSystemSettings({
        active_gateway_mode: activeGatewayMode,
        razorpay_live_key_id: razorpayKeyId.trim(),
        razorpay_live_key_secret: razorpayKeySecret.trim(),
        phonepe_merchant_id: phonepeMerchantId.trim(),
        phonepe_salt_key: phonepeSaltKey.trim(),
        phonepe_salt_index: phonepeSaltIndex.trim() || '1',
        paytm_merchant_id: paytmMerchantId.trim(),
        paytm_merchant_key: paytmMerchantKey.trim(),
        admin_upi_id: adminUpiId.trim(),
        admin_upi_name: adminUpiName.trim(),
        admin_qr_image_url: finalQrUrl,
        admin_bank_account_name: bankAccountName.trim(),
        admin_bank_account_number: bankAccountNumber.trim(),
        admin_bank_ifsc: bankIfsc.trim().toUpperCase(),
        admin_bank_name: bankName.trim(),
      });
      setSuccessMsg('System and payment gateway settings saved successfully!');
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: any) {
      alert('Failed to save settings: ' + err.message);
    } finally {
      setSaving(false);
      setUploadingQr(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-slate-900" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 px-10 py-8 max-w-5xl">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.35em] text-slate-400">System Administration</p>
          <h2 className="text-3xl font-semibold text-slate-900">System & Storage Health</h2>
        </div>
      </div>

      {successMsg && (
        <div className="flex items-center gap-2 rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-sm font-semibold text-emerald-800">
          <Check className="h-5 w-5 text-emerald-600" />
          {successMsg}
        </div>
      )}

      {/* Non-Technical Supabase Storage & Free Plan Health Monitor */}
      {storageStats && (
        <div className="rounded-3xl border border-slate-100 bg-white/95 p-6 shadow-sm space-y-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Supabase Free Plan Active
              </span>
              <h3 className="text-xl font-semibold text-slate-900 mt-2">Storage & Plan Health</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Simple overview of your store&apos;s photo space and order memory limits.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRefreshStorage}
              disabled={refreshingStorage}
              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${refreshingStorage ? 'animate-spin' : ''}`} />
              {refreshingStorage ? 'Checking...' : 'Refresh Status'}
            </button>
          </div>

          {/* Friendly Guidance Box */}
          <div className="flex items-start gap-3 rounded-2xl bg-slate-50 border border-slate-200/60 p-4">
            <Info className="h-5 w-5 text-rose-600 flex-shrink-0 mt-0.5" />
            <p className="text-xs text-slate-700 leading-relaxed">
              {storageStats.adviceMessage}
            </p>
          </div>

          {/* Progress Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Photo & Media Storage Card */}
            <div className="rounded-2xl border border-slate-100 bg-slate-50/50 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="rounded-xl bg-rose-100 p-2 text-rose-700">
                    <ImageIcon className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Product Photos Space</h4>
                    <p className="text-[11px] text-slate-500">Image uploads from sellers</p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    storageStats.media.statusColor === 'green'
                      ? 'bg-emerald-100 text-emerald-800'
                      : storageStats.media.statusColor === 'amber'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {storageStats.media.statusLabel}
                </span>
              </div>

              <div>
                <div className="flex justify-between text-xs font-semibold text-slate-700 mb-1.5">
                  <span>{storageStats.media.usedMb} MB used</span>
                  <span className="text-slate-400">1,024 MB Free Limit ({storageStats.media.usedPercent}%)</span>
                </div>
                <div className="h-3 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      storageStats.media.statusColor === 'green'
                        ? 'bg-emerald-500'
                        : storageStats.media.statusColor === 'amber'
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                    }`}
                    style={{ width: `${Math.max(2, storageStats.media.usedPercent)}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-2">
                  You have <span className="font-semibold text-slate-800">{storageStats.media.remainingMb} MB</span> of free photo space remaining.
                </p>
              </div>

              {/* Bucket Breakdown */}
              <div className="border-t border-slate-200/60 pt-3 space-y-1.5">
                {storageStats.media.bucketBreakdown.map((b) => (
                  <div key={b.name} className="flex justify-between text-[11px]">
                    <span className="text-slate-600">{b.label} ({b.fileCount} files)</span>
                    <span className="font-semibold text-slate-800">{b.usedMb} MB</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Database Memory Card */}
            <div className="rounded-2xl border border-slate-100 bg-slate-50/50 p-5 space-y-4 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="rounded-xl bg-blue-100 p-2 text-blue-700">
                      <Database className="h-5 w-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">Database & Orders Memory</h4>
                      <p className="text-[11px] text-slate-500">Orders, profiles & catalog data</p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                      storageStats.db.statusColor === 'green'
                        ? 'bg-emerald-100 text-emerald-800'
                        : storageStats.db.statusColor === 'amber'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {storageStats.db.statusLabel}
                  </span>
                </div>

                <div>
                  <div className="flex justify-between text-xs font-semibold text-slate-700 mb-1.5">
                    <span>{storageStats.db.usedMb} MB used</span>
                    <span className="text-slate-400">500 MB Free Limit ({storageStats.db.usedPercent}%)</span>
                  </div>
                  <div className="h-3 w-full rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        storageStats.db.statusColor === 'green'
                          ? 'bg-emerald-500'
                          : storageStats.db.statusColor === 'amber'
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.max(2, storageStats.db.usedPercent)}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-2">
                    You have <span className="font-semibold text-slate-800">{storageStats.db.remainingMb} MB</span> of database memory remaining.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-white border border-slate-200/60 p-3 text-[11px] text-slate-600 leading-relaxed">
                💡 <span className="font-semibold text-slate-800">Did you know?</span> Product photos take up most space. Product details and orders use very small memory, so 500 MB holds thousands of orders for free!
              </div>
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Admin Bank Details Card */}
        <div className="rounded-3xl border border-slate-100 bg-white/90 p-6 shadow-sm">
          <div className="flex items-center justify-between mb-6">
            <div>
              <p className="text-xs uppercase tracking-[0.35em] text-slate-400">Payout Destination</p>
              <h3 className="text-xl font-semibold text-slate-900">Admin Official Bank Account</h3>
              <p className="text-xs text-slate-500 mt-1">
                This bank account receives customer payments and is used to disburse seller payouts.
              </p>
            </div>
            <div className="rounded-full bg-slate-900 p-3 text-white">
              <Landmark className="h-5 w-5" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                Account Holder Name
              </label>
              <input
                type="text"
                value={bankAccountName}
                onChange={(e) => setBankAccountName(e.target.value)}
                placeholder="e.g. FabZone Private Limited"
                className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm focus:outline-none focus:border-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                Bank Name
              </label>
              <input
                type="text"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="e.g. HDFC Bank"
                className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm focus:outline-none focus:border-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                Account Number
              </label>
              <input
                type="text"
                value={bankAccountNumber}
                onChange={(e) => setBankAccountNumber(e.target.value)}
                placeholder="e.g. 50100234567890"
                className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm font-mono focus:outline-none focus:border-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                IFSC Code
              </label>
              <input
                type="text"
                value={bankIfsc}
                onChange={(e) => setBankIfsc(e.target.value)}
                placeholder="e.g. HDFC0001234"
                className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm uppercase focus:outline-none focus:border-slate-900"
              />
            </div>
          </div>
        </div>

        {/* Payment Gateway Mode Selector */}
        <div className="rounded-3xl border border-slate-100 bg-white/95 p-6 shadow-sm space-y-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <p className="text-xs uppercase tracking-[0.35em] text-slate-400">Payment Strategy</p>
              <h3 className="text-xl font-semibold text-slate-900 mt-1">Active Payment Route</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Choose how buyers pay during checkout. You can switch between Razorpay, PhonePe/Paytm Business (0% fee), or direct UPI QR anytime.
              </p>
            </div>
            <div className="rounded-full bg-slate-900 p-3 text-white">
              <Zap className="h-5 w-5" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {[
              {
                id: 'razorpay',
                title: 'Razorpay Gateway',
                tag: 'Active Option',
                desc: 'Standard automated gateway checkout (requires env secrets).',
                icon: CreditCard,
                disabled: false,
              },
              {
                id: 'upi_qr',
                title: 'Direct UPI QR Code',
                tag: 'Zero Gateway',
                desc: 'Works immediately. Buyer scans QR & enters 12-char UTR.',
                icon: QrCode,
                disabled: false,
              },
              {
                id: 'phonepe',
                title: 'PhonePe Business',
                tag: 'Not Integrated',
                desc: 'Coming soon — adapter & webhook pending merchant keys.',
                icon: Smartphone,
                disabled: true,
              },
              {
                id: 'paytm',
                title: 'Paytm Business',
                tag: 'Not Integrated',
                desc: 'Coming soon — adapter & webhook pending merchant keys.',
                icon: Smartphone,
                disabled: true,
              },
            ].map((mode) => {
              const Icon = mode.icon;
              const isSelected = activeGatewayMode === mode.id;
              return (
                <button
                  type="button"
                  key={mode.id}
                  disabled={mode.disabled}
                  onClick={() => !mode.disabled && setActiveGatewayMode(mode.id as any)}
                  className={`text-left rounded-2xl border-2 p-4 transition-all ${
                    mode.disabled
                      ? 'cursor-not-allowed opacity-55 border-dashed border-slate-200 bg-slate-50 text-slate-500'
                      : isSelected
                      ? 'cursor-pointer border-slate-900 bg-slate-900 text-white shadow-md'
                      : 'cursor-pointer border-slate-200 bg-slate-50/50 hover:bg-slate-100 text-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <Icon className={`h-5 w-5 ${isSelected ? 'text-rose-400' : 'text-slate-600'}`} />
                    <span className={`text-[10px] font-bold uppercase tracking-wider rounded-md px-1.5 py-0.5 ${
                      mode.disabled
                        ? 'bg-amber-100 text-amber-800'
                        : isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200 text-slate-700'
                    }`}>
                      {mode.tag}
                    </span>
                  </div>
                  <h4 className="text-sm font-bold">{mode.title}</h4>
                  <p className={`text-xs mt-1 leading-relaxed ${isSelected ? 'text-slate-300' : 'text-slate-500'}`}>
                    {mode.desc}
                  </p>
                </button>
              );
            })}
          </div>
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {errorMsg}
            </div>
          )}
        </div>

        {/* Razorpay Live Credentials Card */}
        <div className={`rounded-3xl border border-slate-100 bg-white/90 p-6 shadow-sm transition-all ${activeGatewayMode === 'razorpay' ? 'ring-2 ring-slate-900' : 'opacity-80'}`}>
          <div className="flex items-center justify-between mb-6">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xl font-semibold text-slate-900">Razorpay Production Credentials</h3>
                {activeGatewayMode === 'razorpay' && (
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                    Active on Checkout
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Used when Razorpay Gateway is selected as the active payment route.
              </p>
            </div>
            <div className="rounded-full bg-rose-600 p-3 text-white">
              <CreditCard className="h-5 w-5" />
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                Razorpay Live Key ID (`rzp_live_...`)
              </label>
              <input
                type="text"
                value={razorpayKeyId}
                onChange={(e) => setRazorpayKeyId(e.target.value)}
                placeholder="rzp_live_xxxxxxxxxxxxxx"
                className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm font-mono focus:outline-none focus:border-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                Razorpay Secret & Webhook Status (Server Env Vars)
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1">
                <div className={`rounded-xl border px-4 py-3 text-xs font-semibold flex items-center justify-between ${razorpaySecretConfigured ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
                  <span>RAZORPAY_KEY_SECRET</span>
                  <span>{razorpaySecretConfigured ? 'Configured' : 'Missing in Env'}</span>
                </div>
                <div className={`rounded-xl border px-4 py-3 text-xs font-semibold flex items-center justify-between ${razorpayWebhookConfigured ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
                  <span>RAZORPAY_WEBHOOK_SECRET</span>
                  <span>{razorpayWebhookConfigured ? 'Configured' : 'Missing in Env'}</span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                Secrets are set exclusively in Vercel Environment Variables — never stored in the database or displayed here.
              </p>
            </div>
          </div>
        </div>

        {/* PhonePe & Paytm Integration Status Card (Truthful — Not Yet Implemented) */}
        <div className="rounded-3xl border border-dashed border-slate-300 bg-slate-50/80 p-6">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-slate-800">PhonePe & Paytm Business APIs</h3>
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                  Coming Soon
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Automated PhonePe and Paytm merchant adapters are not yet integrated. Once your client receives merchant API credentials, store the secrets in Vercel Environment Variables and enable the adapter.
              </p>
            </div>
            <div className="rounded-full bg-slate-200 p-3 text-slate-500">
              <Smartphone className="h-5 w-5" />
            </div>
          </div>
        </div>

        {/* Direct UPI QR Code Fallback Card */}
        <div className={`rounded-3xl border border-slate-100 bg-white/90 p-6 shadow-sm transition-all ${activeGatewayMode === 'upi_qr' ? 'ring-2 ring-slate-900' : 'opacity-80'}`}>
          <div className="flex items-center justify-between mb-6">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xl font-semibold text-slate-900">Direct Admin UPI QR Code</h3>
                {activeGatewayMode === 'upi_qr' && (
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                    Active on Checkout
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Zero gateway onboarding needed. Displays your custom QR code on checkout and lets the buyer enter their 12-digit UTR reference.
              </p>
            </div>
            <div className="rounded-full bg-emerald-600 p-3 text-white">
              <QrCode className="h-5 w-5" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Admin UPI ID (VPA)
                </label>
                <input
                  type="text"
                  value={adminUpiId}
                  onChange={(e) => setAdminUpiId(e.target.value)}
                  placeholder="e.g. fabzone@okhdfcbank or 9876543210@paytm"
                  className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm font-mono focus:outline-none focus:border-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Business Payee Name (Shown in GPay / PhonePe)
                </label>
                <input
                  type="text"
                  value={adminUpiName}
                  onChange={(e) => setAdminUpiName(e.target.value)}
                  placeholder="e.g. FabZone Wholesalers"
                  className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm focus:outline-none focus:border-slate-900"
                />
              </div>
            </div>

            <div className="rounded-2xl border border-dashed border-slate-300 p-5 bg-slate-50 flex flex-col items-center justify-center text-center">
              {adminQrImageUrl ? (
                <div className="space-y-3 flex flex-col items-center">
                  <img src={adminQrImageUrl} alt="Admin UPI QR" className="h-32 w-32 object-contain rounded-xl border border-slate-200 bg-white p-1" />
                  <p className="text-xs text-slate-600 font-semibold">Active QR Code Image</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <QrCode className="h-10 w-10 text-slate-400 mx-auto" />
                  <p className="text-xs text-slate-500 font-medium">Upload custom Standee QR code (Optional)</p>
                </div>
              )}
              <label className="mt-3 inline-flex items-center gap-1.5 cursor-pointer rounded-xl bg-white border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-sm">
                <Upload className="h-3.5 w-3.5" />
                {adminQrImageUrl ? 'Change QR Image' : 'Select QR Image'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) setQrFile(file);
                  }}
                />
              </label>
              {qrFile && <p className="text-[11px] text-emerald-600 font-semibold mt-1.5">Selected: {qrFile.name}</p>}
            </div>
          </div>

          <div className="mt-6 rounded-2xl bg-slate-50 border border-slate-200/60 p-4 flex items-start gap-3">
            <ShieldCheck className="h-5 w-5 text-slate-700 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-600 space-y-1">
              <p className="font-semibold text-slate-900">Security & Secret Storage Notice</p>
              <p>
                API secrets (Razorpay secret, webhook secret) are managed strictly in server environment variables and are never exposed to the browser or stored in plaintext in the database.
              </p>
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-2xl bg-slate-900 px-8 py-3.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50 shadow-md"
          >
            {saving ? 'Saving Settings...' : 'Save Configuration'}
          </button>
        </div>
      </form>
    </div>
  );
}
