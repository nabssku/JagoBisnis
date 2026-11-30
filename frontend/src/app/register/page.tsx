'use client';

import React, { Suspense, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { Store } from 'lucide-react';
import { authService } from '@/services/auth.service';

function RegisterRedirectContent() {
  const searchParams = useSearchParams();
  const returnTo = searchParams.get('returnTo') || '/onboarding';

  useEffect(() => {
    authService.loginWithSSO({ returnTo, prompt: 'create' });
  }, [returnTo]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-white dark:bg-zinc-950 px-4">
      <div className="flex flex-col items-center space-y-5 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFB82B] shadow-md">
          <Store className="h-6 w-6 text-gray-900" />
        </div>
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-zinc-200 dark:border-zinc-800 border-t-[#FFB82B]" />
        <div className="space-y-1">
          <p className="text-base font-bold text-gray-900 dark:text-white">
            Mengarahkan ke Pendaftaran KodeLokal SSO...
          </p>
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            Pembuatan akun dan verifikasi dikelola langsung oleh KodeLokal Auth.
          </p>
        </div>
        <a
          href={`/api/auth/login?prompt=create&returnTo=${encodeURIComponent(returnTo)}`}
          className="text-xs font-bold text-[#e8aa20] hover:underline"
        >
          Klik di sini jika tidak diarahkan otomatis
        </a>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-white dark:bg-zinc-950">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-zinc-200 dark:border-zinc-800 border-t-[#FFB82B]" />
        </div>
      }
    >
      <RegisterRedirectContent />
    </Suspense>
  );
}
