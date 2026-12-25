import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { createClient } from '@/lib/supabase/server';

async function AuthRedirect() {
  // 세션 확인 중 Supabase가 Date.now()를 읽으므로, 프리렌더에서 제외하고 실제 요청 시점에만 실행한다.
  await connection();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect('/dashboard');
  } else {
    redirect('/login');
  }

  return null;
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gray-50" />}>
      <AuthRedirect />
    </Suspense>
  );
}