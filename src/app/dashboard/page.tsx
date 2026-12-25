'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Upload,
  Calendar,
  ExternalLink,
  Trash2,
  PauseCircle,
  PlayCircle,
  BellRing,
  Bell,
  X,
  ArrowUpDown,
  LogOut,
  Loader2,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  fetchSubscriptions,
  insertSubscriptions,
  toggleSubscriptionActive,
  deleteSubscription,
} from '@/lib/subscriptionsRepo';
import NotificationSettingsModal from '@/components/NotificationSettingsModal';
import { daysUntil, getKSTDateString } from '@/lib/date';
import { formatMoney, formatTotals, isKRW, monthlyEquivalent, sumByCurrency } from '@/lib/money';

export interface Subscription {
  id: string;
  serviceName: string;
  category: string;
  amount: number;
  currency: string;
  billingCycle: 'MONTHLY' | 'YEARLY';
  nextBillingDate: string; // YYYY-MM-DD
  billingDay?: number; // 원래 결제 일자 (1~31). 생략하면 nextBillingDate의 일자
  paymentMethod?: string;
  cancelUrl?: string;
  isActive: boolean;
}

// 주요 구독 서비스 공식 해지 페이지 및 기본 요금 프리셋
const SERVICE_PRESETS: Record<string, { amount: number; category: string; cancelUrl: string }> = {
  'YouTube Premium': {
    amount: 14900,
    category: 'OTT',
    cancelUrl: 'https://www.youtube.com/paid_memberships',
  },
  Netflix: {
    amount: 13500,
    category: 'OTT',
    cancelUrl: 'https://www.netflix.com/cancelplan',
  },
  '쿠팡 와우': {
    amount: 7890,
    category: '쇼핑',
    cancelUrl: 'https://mc.coupang.com/ssr/desktop/member/wow',
  },
  '네이버플러스 멤버십': {
    amount: 4900,
    category: '쇼핑',
    cancelUrl: 'https://nid.naver.com/membership/my',
  },
  'ChatGPT Plus': {
    amount: 30000,
    category: 'AI/툴',
    cancelUrl: 'https://chatgpt.com/#settings/Subscription',
  },
  Spotify: {
    amount: 10900,
    category: '음악',
    cancelUrl: 'https://www.spotify.com/account/overview/',
  },
};

const CATEGORY_COLORS: Record<string, string> = {
  OTT: 'bg-rose-500',
  'AI/툴': 'bg-indigo-500',
  쇼핑: 'bg-amber-500',
  음악: 'bg-emerald-500',
  기타: 'bg-slate-500',
};

export default function DashboardPage() {
  const router = useRouter();
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('전체');
  const [sortBy, setSortBy] = useState<'dday' | 'amount'>('dday');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // 수동 추가 폼 상태 (Next.js 16 프리렌더 오류 방지를 위해 초기 날짜는 빈 문자열로 설정)
  const [newForm, setNewForm] = useState({
    serviceName: '',
    category: 'OTT',
    amount: '',
    currency: 'KRW',
    billingCycle: 'MONTHLY' as 'MONTHLY' | 'YEARLY',
    nextBillingDate: '',
    paymentMethod: '',
    cancelUrl: '',
  });

  // 모달을 열 때(이벤트 핸들러) 기본 결제일을 오늘(KST)로 채운다.
  // effect 안에서 setState를 호출하지 않으므로 react-hooks/set-state-in-effect에 걸리지 않고,
  // 프리렌더 시점에는 Date를 쓰지 않는다.
  const openAddModal = () => {
    setNewForm((prev) =>
      prev.nextBillingDate ? prev : { ...prev, nextBillingDate: getKSTDateString() }
    );
    setIsModalOpen(true);
  };

  // 1. Supabase에서 사용자 구독 목록 초기 조회
  useEffect(() => {
    let isMounted = true;

    fetchSubscriptions()
      .then((data) => {
        if (isMounted) setSubscriptions(data);
      })
      .catch((err) => {
        console.error('구독 목록 로드 실패:', err);
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // 지출 통계 계산 (활성 구독 기준)
  // 환율 없이 서로 다른 통화를 더할 수 없으므로, 월/연 지출과 카테고리 비중은 원화(KRW) 기준으로만 집계하고
  // 외화 구독은 통화별로 따로 안내한다.
  const stats = useMemo(() => {
    const active = subscriptions.filter((s) => s.isActive);
    const krwActive = active.filter((s) => isKRW(s.currency));
    const foreignActive = active.filter((s) => !isKRW(s.currency));

    const monthlyTotal = krwActive.reduce(
      (sum, item) => sum + monthlyEquivalent(item.amount, item.billingCycle, item.currency),
      0
    );

    const yearlyTotal = krwActive.reduce(
      (sum, item) => sum + (item.billingCycle === 'YEARLY' ? item.amount : item.amount * 12),
      0
    );

    // 외화 구독의 통화별 월 환산 합계 (원화 합계에는 포함하지 않음)
    const foreignMonthlyTotals = sumByCurrency(
      foreignActive.map((item) => ({
        amount: monthlyEquivalent(item.amount, item.billingCycle, item.currency),
        currency: item.currency,
      }))
    );

    // 7일 이내 결제 예정은 통화를 섞지 않고 통화별로 합산해서 표시
    const upcoming7Days = active.filter((item) => {
      const d = daysUntil(item.nextBillingDate);
      return d >= 0 && d <= 7;
    });
    const upcomingTotals = sumByCurrency(upcoming7Days);

    // 카테고리별 월 환산 지출 집계 (원화 기준)
    const byCategoryMap = new Map<string, number>();
    krwActive.forEach((item) => {
      const monthly = monthlyEquivalent(item.amount, item.billingCycle, item.currency);
      byCategoryMap.set(item.category, (byCategoryMap.get(item.category) || 0) + monthly);
    });

    const categoryBreakdown = Array.from(byCategoryMap.entries())
      .map(([category, amount]) => ({
        category,
        amount,
        ratio: monthlyTotal > 0 ? Math.round((amount / monthlyTotal) * 100) : 0,
      }))
      .sort((a, b) => b.amount - a.amount);

    return {
      activeCount: active.length,
      monthlyTotal,
      yearlyTotal,
      foreignCount: foreignActive.length,
      foreignMonthlyTotals,
      upcomingCount: upcoming7Days.length,
      upcomingTotals,
      categoryBreakdown,
    };
  }, [subscriptions]);

  // 필터 및 정렬된 리스트
  const filteredList = useMemo(() => {
    return subscriptions
      .filter((item) => selectedCategory === '전체' || item.category === selectedCategory)
      .sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        if (sortBy === 'dday') {
          return daysUntil(a.nextBillingDate) - daysUntil(b.nextBillingDate);
        }
        // 서로 다른 통화는 직접 비교할 수 없으므로 원화 구독을 먼저, 그 안에서 금액 순으로 정렬
        if (isKRW(a.currency) !== isKRW(b.currency)) return isKRW(a.currency) ? -1 : 1;
        return (
          monthlyEquivalent(b.amount, b.billingCycle, b.currency) -
          monthlyEquivalent(a.amount, a.billingCycle, a.currency)
        );
      });
  }, [subscriptions, selectedCategory, sortBy]);

  const applyPreset = (name: string) => {
    const preset = SERVICE_PRESETS[name];
    if (!preset) return;
    setNewForm((prev) => ({
      ...prev,
      serviceName: name,
      category: preset.category,
      amount: String(preset.amount),
      currency: 'KRW', // 프리셋 가격은 원화 기준
      cancelUrl: preset.cancelUrl,
    }));
  };

  // 2. Supabase에 새 구독 항목 추가
  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = Number(newForm.amount);
    if (!newForm.serviceName.trim() || parsedAmount <= 0 || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const [created] = await insertSubscriptions([
        {
          serviceName: newForm.serviceName.trim(),
          category: newForm.category,
          amount: parsedAmount,
          currency: newForm.currency,
          billingCycle: newForm.billingCycle,
          nextBillingDate: newForm.nextBillingDate,
          paymentMethod: newForm.paymentMethod.trim() || undefined,
          cancelUrl:
            newForm.cancelUrl.trim() ||
            SERVICE_PRESETS[newForm.serviceName.trim()]?.cancelUrl ||
            undefined,
        },
      ]);

      setSubscriptions((prev) => [created, ...prev]);
      setIsModalOpen(false);
      setNewForm({
        serviceName: '',
        category: 'OTT',
        amount: '',
        currency: 'KRW',
        billingCycle: 'MONTHLY',
        nextBillingDate: getKSTDateString(),
        paymentMethod: '',
        cancelUrl: '',
      });
    } catch (err) {
      alert(err instanceof Error ? err.message : '구독 저장 중 오류가 발생했습니다.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // 3. 활성/일시정지 토글 DB 반영
  const toggleActive = async (id: string) => {
    const target = subscriptions.find((s) => s.id === id);
    if (!target) return;

    const nextActive = !target.isActive;
    // 낙관적 UI 업데이트
    setSubscriptions((prev) => prev.map((s) => (s.id === id ? { ...s, isActive: nextActive } : s)));

    try {
      await toggleSubscriptionActive(id, nextActive);
    } catch (err) {
      // 실패 시 롤백
      setSubscriptions((prev) => prev.map((s) => (s.id === id ? { ...s, isActive: !nextActive } : s)));
      alert(err instanceof Error ? err.message : '상태 변경에 실패했습니다.');
    }
  };

  // 4. 삭제 DB 반영
  const deleteItem = async (id: string) => {
    const prevSnapshot = subscriptions;
    setSubscriptions((prev) => prev.filter((s) => s.id !== id));

    try {
      await deleteSubscription(id);
    } catch (err) {
      setSubscriptions(prevSnapshot);
      alert(err instanceof Error ? err.message : '삭제 중 오류가 발생했습니다.');
    }
  };

  // 5. 로그아웃 처리
  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-8">
      {/* 상단 헤더 */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">구독 지출 대시보드</h1>
          <p className="text-sm text-gray-500 mt-1">고정 지출 현황과 다가오는 결제일을 한눈에 확인하세요.</p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setIsSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition"
          >
            <Bell className="w-4 h-4" />
            알림 설정
          </button>
          <Link
            href="/import"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition"
          >
            <Upload className="w-4 h-4" />
            명세서 업로드
          </Link>
          <button
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition"
          >
            <Plus className="w-4 h-4" />
            구독 추가
          </button>
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-gray-500 hover:text-gray-800 hover:bg-gray-100 rounded-lg transition"
            title="로그아웃"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 핵심 요약 카드 4종 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
          <p className="text-xs font-medium text-gray-500">월 평균 고정 지출</p>
          <p className="text-2xl font-bold text-gray-900 mt-1.5">{formatMoney(stats.monthlyTotal, 'KRW')}</p>
          <p className="text-xs text-gray-400 mt-1">연간 결제 월 환산 포함 (원화 기준)</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
          <p className="text-xs font-medium text-gray-500">연간 예상 총 지출</p>
          <p className="text-2xl font-bold text-indigo-600 mt-1.5">{formatMoney(stats.yearlyTotal, 'KRW')}</p>
          <p className="text-xs text-gray-400 mt-1">현재 구독 유지 시 1년 기준 (원화)</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
          <p className="text-xs font-medium text-gray-500">이용 중인 구독</p>
          <p className="text-2xl font-bold text-gray-900 mt-1.5">{stats.activeCount}개</p>
          <p className="text-xs text-gray-400 mt-1">전체 등록 {subscriptions.length}개 중</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-gray-500">7일 이내 결제 예정</p>
            {stats.upcomingCount > 0 && <BellRing className="w-4 h-4 text-amber-500" />}
          </div>
          <p className="text-2xl font-bold text-amber-600 mt-1.5">{formatTotals(stats.upcomingTotals)}</p>
          <p className="text-xs text-gray-400 mt-1">예정 건수 {stats.upcomingCount}건</p>
        </div>
      </div>

      {/* 외화 구독 안내: 환율 없이 원화 합계에 더하지 않고 통화별로 따로 보여준다 */}
      {stats.foreignCount > 0 && (
        <p className="text-xs text-gray-500 -mt-4">
          외화 구독 {stats.foreignCount}개는 위 원화 합계에 포함되지 않았어요 · 월 환산{' '}
          <span className="font-medium text-gray-700">{formatTotals(stats.foreignMonthlyTotals)}</span>
        </p>
      )}

      {/* 카테고리별 지출 비중 바 */}
      {stats.categoryBreakdown.length > 0 && (
        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-900">카테고리별 월 지출 비중</h2>
            <span className="text-xs text-gray-400">월 환산 금액 기준 (원화)</span>
          </div>

          <div className="w-full h-3 bg-gray-100 rounded-full overflow-hidden flex">
            {stats.categoryBreakdown.map((item) => (
              <div
                key={item.category}
                style={{ width: `${item.ratio}%` }}
                className={`${CATEGORY_COLORS[item.category] || 'bg-slate-400'} transition-all`}
                title={`${item.category}: ${formatMoney(item.amount, 'KRW')} (${item.ratio}%)`}
              />
            ))}
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            {stats.categoryBreakdown.map((item) => (
              <div key={item.category} className="flex items-center gap-2 text-xs">
                <span className={`w-2.5 h-2.5 rounded-full ${CATEGORY_COLORS[item.category] || 'bg-slate-400'}`} />
                <span className="font-medium text-gray-700">{item.category}</span>
                <span className="text-gray-500">
                  {formatMoney(item.amount, 'KRW')} ({item.ratio}%)
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 구독 리스트 영역 */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-200 flex flex-wrap items-center justify-between gap-3 bg-gray-50/70">
          {/* 카테고리 탭 */}
          <div className="flex flex-wrap items-center gap-1.5">
            {['전체', 'OTT', 'AI/툴', '쇼핑', '음악', '기타'].map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                  selectedCategory === cat
                    ? 'bg-gray-900 text-white'
                    : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* 정렬 토글 */}
          <button
            onClick={() => setSortBy((prev) => (prev === 'dday' ? 'amount' : 'dday'))}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 bg-white border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-gray-50"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            {sortBy === 'dday' ? '결제일 임박순' : '금액 높은순'}
          </button>
        </div>

        {isLoading ? (
          <div className="p-12 flex items-center justify-center gap-2 text-sm text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
            구독 내역을 불러오는 중입니다...
          </div>
        ) : filteredList.length === 0 ? (
          <div className="p-12 text-center text-sm text-gray-500">
            해당 조건의 구독 내역이 없습니다. 상단 버튼으로 구독을 추가하거나 카드 명세서를 업로드해 보세요.
          </div>
        ) : (
          <div className="divide-y divide-gray-200">
            {filteredList.map((item) => {
              const dday = daysUntil(item.nextBillingDate);
              const cancelLink = item.cancelUrl || SERVICE_PRESETS[item.serviceName]?.cancelUrl;

              return (
                <div
                  key={item.id}
                  className={`p-4 flex flex-wrap items-center justify-between gap-4 transition ${
                    item.isActive ? 'bg-white hover:bg-gray-50/50' : 'bg-gray-50 opacity-60'
                  }`}
                >
                  {/* 서비스 정보 & D-Day */}
                  <div className="flex items-center gap-3.5 min-w-[240px]">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0 ${
                        CATEGORY_COLORS[item.category] || 'bg-slate-500'
                      }`}
                    >
                      {item.serviceName.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-gray-900">{item.serviceName}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-gray-100 text-gray-600 font-medium">
                          {item.category}
                        </span>
                        {!item.isActive && (
                          <span className="text-[11px] px-2 py-0.5 rounded bg-gray-200 text-gray-600">일시정지</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-gray-500 mt-1">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          다음 결제: {item.nextBillingDate}
                        </span>
                        {item.paymentMethod && <span>· {item.paymentMethod}</span>}
                      </div>
                    </div>
                  </div>

                  {/* 우측: D-Day 배지, 금액, 액션 버튼 */}
                  <div className="flex items-center gap-4 ml-auto">
                    {item.isActive && (
                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                          dday <= 3 && dday >= 0
                            ? 'bg-red-50 text-red-600 border border-red-200'
                            : dday <= 7 && dday > 3
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        {dday === 0 ? '오늘 결제' : dday > 0 ? `D-${dday}` : '결제일 경과'}
                      </span>
                    )}

                    <div className="text-right min-w-[110px]">
                      <p className="font-bold text-gray-900">
                        {formatMoney(item.amount, item.currency)}
                        <span className="text-xs font-normal text-gray-500">
                          {item.billingCycle === 'YEARLY' ? ' / 년' : ' / 월'}
                        </span>
                      </p>
                      {item.billingCycle === 'YEARLY' && (
                        <p className="text-[11px] text-gray-400">
                          월 환산 {formatMoney(monthlyEquivalent(item.amount, item.billingCycle, item.currency), item.currency)}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1 border-l border-gray-200 pl-3">
                      {cancelLink && (
                        <a
                          href={cancelLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                          title="공식 해지 페이지로 이동"
                        >
                          해지
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      <button
                        onClick={() => toggleActive(item.id)}
                        className="p-1.5 text-gray-400 hover:text-indigo-600 rounded-lg"
                        title={item.isActive ? '구독 일시정지' : '구독 재개'}
                      >
                        {item.isActive ? <PauseCircle className="w-4 h-4" /> : <PlayCircle className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => deleteItem(item.id)}
                        className="p-1.5 text-gray-400 hover:text-red-600 rounded-lg"
                        title="삭제"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 구독 직접 추가 모달 */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-gray-900">새 구독 추가</h2>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 빠른 선택 프리셋 */}
            <div>
              <p className="text-xs font-medium text-gray-500 mb-2">자주 쓰는 서비스 빠른 입력</p>
              <div className="flex flex-wrap gap-1.5">
                {Object.keys(SERVICE_PRESETS).map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => applyPreset(name)}
                    className="text-xs px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition"
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleAddSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">서비스명 *</label>
                <input
                  type="text"
                  required
                  placeholder="예: 넷플릭스, 클로드 프로"
                  value={newForm.serviceName}
                  onChange={(e) => setNewForm({ ...newForm, serviceName: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">카테고리</label>
                  <select
                    value={newForm.category}
                    onChange={(e) => setNewForm({ ...newForm, category: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="OTT">OTT</option>
                    <option value="AI/툴">AI/툴</option>
                    <option value="쇼핑">쇼핑</option>
                    <option value="음악">음악</option>
                    <option value="기타">기타</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">결제 주기</label>
                  <select
                    value={newForm.billingCycle}
                    onChange={(e) =>
                      setNewForm({ ...newForm, billingCycle: e.target.value as 'MONTHLY' | 'YEARLY' })
                    }
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="MONTHLY">매월 결제</option>
                    <option value="YEARLY">매년 결제</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">결제 금액 *</label>
                  <div className="flex gap-1.5">
                    <select
                      aria-label="통화"
                      value={newForm.currency}
                      onChange={(e) => setNewForm({ ...newForm, currency: e.target.value })}
                      className="border border-gray-300 rounded-lg px-2 py-2 text-sm"
                    >
                      <option value="KRW">원</option>
                      <option value="USD">$</option>
                    </select>
                    <input
                      type="number"
                      required
                      min={isKRW(newForm.currency) ? 100 : 0.01}
                      step={isKRW(newForm.currency) ? 1 : 0.01}
                      placeholder={isKRW(newForm.currency) ? '14900' : '9.99'}
                      value={newForm.amount}
                      onChange={(e) => setNewForm({ ...newForm, amount: e.target.value })}
                      className="w-full min-w-0 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">다음 결제 예정일 *</label>
                  <input
                    type="date"
                    required
                    value={newForm.nextBillingDate}
                    onChange={(e) => setNewForm({ ...newForm, nextBillingDate: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">결제 수단 (선택)</label>
                <input
                  type="text"
                  placeholder="예: 현대카드 M, 카카오페이"
                  value={newForm.paymentMethod}
                  onChange={(e) => setNewForm({ ...newForm, paymentMethod: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg"
                >
                  {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isSubmitting ? '저장 중...' : '저장하기'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 결제 리마인더 알림 설정 모달 */}
      <NotificationSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />
    </div>
  );
}