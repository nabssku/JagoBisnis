'use client';

import React, { Suspense, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Store, ShieldAlert, ArrowRight } from 'lucide-react';
import { authService } from '@/services/auth.service';

function LoginRedirectContent() {
  const searchParams = useSearchParams();
  const error = searchParams.get('error');
  const returnTo = searchParams.get('returnTo') || '/dashboard';

  useEffect(() => {
    if (!error) {
      authService.loginWithSSO({ returnTo });
    }
  }, [error, returnTo]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white dark:bg-zinc-950 px-4 py-12">
        <div className="w-full max-w-md rounded-3xl border border-gray-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 shadow-xl space-y-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 dark:bg-red-950/40 text-red-500">
            <ShieldAlert className="h-6 w-6" />
          </div>

          <div className="space-y-2">
            <h1 className="text-xl font-black tracking-tight text-gray-900 dark:text-white">
              Gagal Masuk via KodeLokal SSO
            </h1>
            <p className="text-sm text-gray-500 dark:text-zinc-400 leading-relaxed">
              {error}
            </p>
          </div>

          <div className="space-y-3 pt-2">
            <a
              href={`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#FFB82B] hover:bg-[#F2AE24] text-sm font-extrabold text-gray-900 shadow-sm border border-[#EAA21A] transition-all"
            >
              Coba Masuk Lagi dengan KodeLokal SSO
              <ArrowRight className="h-4 w-4" />
            </a>
            <Link
              href="/"
              className="flex h-11 w-full items-center justify-center rounded-xl border border-gray-200 dark:border-zinc-800 text-sm font-bold text-gray-700 dark:text-zinc-300 hover:bg-gray-50 dark:hover:bg-zinc-800 transition-colors"
            >
              Kembali ke Beranda
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-white dark:bg-zinc-950 px-4">
      <div className="flex flex-col items-center space-y-5 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFB82B] shadow-md">
          <Store className="h-6 w-6 text-gray-900" />
        </div>
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-zinc-200 dark:border-zinc-800 border-t-[#FFB82B]" />
        <div className="space-y-1">
          <p className="text-base font-bold text-gray-900 dark:text-white">
            Mengarahkan ke KodeLokal SSO...
          </p>
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            Mohon tunggu sebentar, Anda akan diarahkan ke halaman autentikasi resmi.
          </p>
        </div>
        <a
          href={`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`}
          className="text-xs font-bold text-[#e8aa20] hover:underline"
        >
          Klik di sini jika tidak diarahkan otomatis
        </a>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-white dark:bg-zinc-950">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-zinc-200 dark:border-zinc-800 border-t-[#FFB82B]" />
        </div>
      }
    >
      <LoginRedirectContent />
    </Suspense>
  );
}
