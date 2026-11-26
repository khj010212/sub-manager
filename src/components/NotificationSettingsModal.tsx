'use client';

import React, { useState, useEffect } from 'react';
import { X, Bell, Mail, Webhook, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { isAllowedWebhookUrl } from '@/lib/webhook';

interface NotificationSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

// 열려 있을 때만 폼을 마운트한다. 열릴 때마다 상태(로딩/피드백)가 새로 초기화되므로
// effect 안에서 상태를 리셋하는 setState 호출이 필요 없다.
export default function NotificationSettingsModal({
  isOpen,
  onClose,
}: NotificationSettingsModalProps) {
  if (!isOpen) return null;
  return <NotificationSettingsForm onClose={onClose} />;
}

function NotificationSettingsForm({ onClose }: { onClose: () => void }) {
  const supabase = createClient();

  const [userEmail, setUserEmail] = useState<string>('');
  const [webhookUrl, setWebhookUrl] = useState<string>('');
  const [emailEnabled, setEmailEnabled] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(true); // 마운트 직후 설정을 불러온다
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function loadSettings() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user || !isMounted) return;
        setUserEmail(user.email ?? '');

        const { data, error } = await supabase
          .from('user_settings')
          .select('webhook_url, email_enabled')
          .eq('user_id', user.id)
          .maybeSingle();

        if (error) throw error;

        if (isMounted && data) {
          setWebhookUrl(data.webhook_url ?? '');
          setEmailEnabled(data.email_enabled ?? true);
        }
      } catch (err) {
        if (isMounted) {
          setFeedback({
            type: 'error',
            text: err instanceof Error ? err.message : '설정을 불러오지 못했습니다.',
          });
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    loadSettings();
    return () => {
      isMounted = false;
    };
  }, [supabase]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const trimmedUrl = webhookUrl.trim();
    if (trimmedUrl && !isAllowedWebhookUrl(trimmedUrl)) {
      setFeedback({
        type: 'error',
        text: 'Slack(hooks.slack.com) 또는 Discord(discord.com) 웹훅 주소만 사용할 수 있습니다.',
      });
      return;
    }

    setIsSaving(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) throw new Error('로그인이 필요합니다.');

      const { error } = await supabase.from('user_settings').upsert({
        user_id: user.id,
        webhook_url: trimmedUrl || null,
        email_enabled: emailEnabled,
        updated_at: new Date().toISOString(),
      });

      if (error) throw error;

      setFeedback({ type: 'success', text: '알림 설정이 저장되었습니다.' });
      setTimeout(() => {
        onClose();
      }, 700);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : '저장 중 오류가 발생했습니다.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-5 shadow-xl">
        {/* 모달 헤더 */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">결제 리마인더 설정</h2>
              <p className="text-xs text-gray-500">결제일 3일 전 오전 9시에 알림을 발송합니다.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isLoading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-sm text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
            설정을 불러오는 중...
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-5">
            {/* 이메일 수신 토글 */}
            <div className="p-4 rounded-xl border border-gray-200 bg-gray-50/60 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-gray-500 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-medium text-gray-900">이메일 알림 받기</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {userEmail ? `${userEmail} 주소로 발송` : '가입된 이메일 주소로 발송'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={emailEnabled}
                onClick={() => setEmailEnabled((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                  emailEnabled ? 'bg-indigo-600' : 'bg-gray-300'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                    emailEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Slack / Discord 웹훅 URL 입력 */}
            <div className="space-y-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-gray-700">
                <Webhook className="w-3.5 h-3.5 text-gray-500" />
                Slack 또는 Discord 웹훅 URL (선택)
              </label>
              <input
                type="url"
                placeholder="https://hooks.slack.com/services/... 또는 https://discord.com/api/webhooks/..."
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
              />
              <p className="text-[11px] text-gray-400 leading-relaxed">
                주소를 입력하면 슬랙·디스코드 채널로도 D-3 요약 메시지가 함께 전송됩니다. 비워두면 웹훅 알림은 발송되지 않습니다.
              </p>
            </div>

            {/* 결과 피드백 배너 */}
            {feedback && (
              <div
                className={`flex items-center gap-2 p-3 rounded-lg text-xs ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            {/* 하단 액션 버튼 */}
            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {isSaving ? '저장 중...' : '설정 저장'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}