'use client';

import React, { useState, useRef } from 'react';
import { Upload, FileSpreadsheet, CheckCircle2, AlertCircle, Trash2, Sparkles } from 'lucide-react';
import { parseStatementFile } from '@/lib/statementParser';
import { DetectedSubscription, detectSubscriptions } from '@/lib/detector';
import { fetchSubscriptions, insertSubscriptions } from '@/lib/subscriptionsRepo';
import { isAlreadyRegistered, type SubscriptionIdentity } from '@/lib/dedupe';
import { formatMoney, formatTotals, monthlyEquivalent, sumByCurrency } from '@/lib/money';
import { useRouter } from 'next/navigation';

interface EditableSubscription extends DetectedSubscription {
  id: string;
  selected: boolean;
  /** 이미 내 구독 목록에 같은 서비스(이름+통화+주기)가 있음. 기본적으로 선택 해제된다. */
  alreadyRegistered: boolean;
}

export default function ImportPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [totalTxCount, setTotalTxCount] = useState<number>(0);
  const [items, setItems] = useState<EditableSubscription[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // 같은 명세서를 두 번 올려도 구독이 중복 저장되지 않도록, 이미 등록된 구독을 조회해 대조한다.
  // 조회에 실패해도 가져오기 자체는 막지 않는다. (대조 없이 진행)
  const loadExisting = async (): Promise<SubscriptionIdentity[]> => {
    try {
      return await fetchSubscriptions();
    } catch (err) {
      console.error('기존 구독 조회 실패(중복 확인 생략):', err);
      return [];
    }
  };

  // detector가 분류한 category / cancelUrl / paymentMethod를 그대로 유지한다.
  const mapToEditable = (
    detected: DetectedSubscription[],
    existing: SubscriptionIdentity[]
  ): EditableSubscription[] =>
    detected.map((item, idx) => {
      const alreadyRegistered = isAlreadyRegistered(item, existing);
      return {
        ...item,
        id: `${item.serviceName}-${idx}`,
        selected: !alreadyRegistered,
        alreadyRegistered,
      };
    });

  const handleFile = async (file: File) => {
    setError(null);
    setFileName(file.name);

    try {
      const [{ transactions, detected }, existing] = await Promise.all([
        parseStatementFile(file),
        loadExisting(),
      ]);
      setTotalTxCount(transactions.length);
      setItems(mapToEditable(detected, existing));
    } catch (err) {
      setError(err instanceof Error ? err.message : '파일을 읽는 중 오류가 발생했습니다.');
      setItems([]);
    }
  };

  // 실제 카드 명세서 없이도 바로 동작을 검증할 수 있는 샘플 데이터 로드
  const loadSampleData = async () => {
    setError(null);
    setFileName('sample_shinhan_card_2026.csv');
    const sampleTx = [
      { date: '2026-09-15', merchant: 'GOOGLE *YouTubePre', amount: 14900, currency: 'KRW' },
      { date: '2026-10-15', merchant: 'GOOGLE *YouTubePre', amount: 14900, currency: 'KRW' },
      { date: '2026-10-03', merchant: '쿠팡(주)-와우멤버십', amount: 7890, currency: 'KRW' },
      { date: '2026-11-03', merchant: '쿠팡(주)-와우멤버십', amount: 7890, currency: 'KRW' },
      { date: '2026-10-20', merchant: 'OPENAI *CHATGPT SUBSCR', amount: 29800, currency: 'KRW' },
      { date: '2026-11-20', merchant: 'OPENAI *CHATGPT SUBSCR', amount: 30200, currency: 'KRW' },
      { date: '2026-11-12', merchant: '스타벅스 강남역점', amount: 9500, currency: 'KRW' },
      // 외화(USD) 구독 예시: 센트 단위까지 그대로 표시/저장되는지 확인용
      { date: '2026-10-09', merchant: 'GITHUB', amount: 4, currency: 'USD' },
      { date: '2026-11-09', merchant: 'GITHUB', amount: 4, currency: 'USD' },
    ];
    const existing = await loadExisting();
    setTotalTxCount(sampleTx.length);
    setItems(mapToEditable(detectSubscriptions(sampleTx), existing));
  };

  const updateItem = (id: string, patch: Partial<EditableSubscription>) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const handleSave = async () => {
    const selectedItems = items.filter((item) => item.selected);
    if (selectedItems.length === 0) return;

    setIsSaving(true);
    try {
      await insertSubscriptions(
        selectedItems.map((item) => ({
          serviceName: item.serviceName,
          category: item.category,
          amount: item.amount,
          currency: item.currency,
          billingCycle: item.billingCycle,
          nextBillingDate: item.nextBillingDate,
          billingDay: item.billingDay,
          paymentMethod: item.paymentMethod,
          cancelUrl: item.cancelUrl,
        }))
      );
      router.push('/dashboard');
    } catch (err) {
      alert(err instanceof Error ? err.message : '저장 중 오류가 발생했습니다.');
    } finally {
      setIsSaving(false);
    }
  };

  const selectedCount = items.filter((i) => i.selected).length;
  const alreadyRegisteredCount = items.filter((i) => i.alreadyRegistered).length;
  // 환율 없이 통화를 섞어 더하지 않고 통화별로 합산해서 보여준다.
  const estimatedMonthlyText = formatTotals(
    sumByCurrency(
      items
        .filter((i) => i.selected)
        .map((item) => ({
          amount: monthlyEquivalent(item.amount, item.billingCycle, item.currency),
          currency: item.currency,
        }))
    )
  );

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">카드 명세서 업로드</h1>
          <p className="text-sm text-gray-500 mt-1">
            카드사 앱이나 웹사이트에서 내려받은 이용내역(Excel, CSV)을 올리면 정기결제를 자동으로 찾아냅니다.
          </p>
        </div>
        <button
          onClick={loadSampleData}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-indigo-600 bg-indigo-50 rounded-lg hover:bg-indigo-100 transition"
        >
          <Sparkles className="w-4 h-4" />
          샘플 데이터로 테스트
        </button>
      </div>

      {/* 파일 드롭존 */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) handleFile(file);
        }}
        onClick={() => fileInputRef.current?.click()}
        className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition ${
          isDragging ? 'border-indigo-500 bg-indigo-50/50' : 'border-gray-300 hover:border-gray-400 bg-gray-50/50'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
          }}
        />
        <Upload className="w-10 h-10 text-gray-400 mx-auto mb-3" />
        <p className="text-base font-medium text-gray-800">
          명세서 파일을 이곳에 드래그하거나 클릭하여 선택하세요
        </p>
        <p className="text-xs text-gray-500 mt-1">지원 형식: .xlsx, .xls, .csv (EUC-KR / UTF-8 자동 인식)</p>
      </div>

      {/* 에러 알림 */}
      {error && (
        <div className="flex items-center gap-2 p-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 파싱 및 탐지 결과 검수 리스트 */}
      {fileName && !error && (
        <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
          <div className="p-5 border-b border-gray-200 flex flex-wrap items-center justify-between gap-4 bg-gray-50">
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet className="w-5 h-5 text-indigo-600" />
              <div>
                <p className="text-sm font-semibold text-gray-900">{fileName}</p>
                <p className="text-xs text-gray-500">
                  전체 {totalTxCount}건의 결제 중 <strong className="text-indigo-600">{items.length}건</strong>의 정기구독 의심 내역 발견
                </p>
                {alreadyRegisteredCount > 0 && (
                  <p className="text-xs text-amber-700 mt-0.5">
                    이미 등록된 구독 {alreadyRegisteredCount}건은 중복 저장을 막기 위해 선택이 해제되어 있어요.
                  </p>
                )}
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs text-gray-500">선택 항목 월 환산 지출액</p>
              <p className="text-lg font-bold text-gray-900">{estimatedMonthlyText} / 월</p>
            </div>
          </div>

          {items.length === 0 ? (
            <div className="p-10 text-center text-sm text-gray-500">
              탐지된 정기결제 내역이 없습니다. 최소 2개월 치 이상의 이용내역 파일을 올리면 정확도가 높아집니다.
            </div>
          ) : (
            <div className="divide-y divide-gray-200">
              {items.map((item) => (
                <div
                  key={item.id}
                  className={`p-4 flex flex-wrap items-center gap-4 transition ${
                    item.selected ? 'bg-white' : 'bg-gray-50 opacity-60'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={item.selected}
                    onChange={(e) => updateItem(item.id, { selected: e.target.checked })}
                    className="w-4 h-4 text-indigo-600 rounded border-gray-300"
                  />

                  <div className="flex-1 min-w-[200px]">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={item.serviceName}
                        onChange={(e) => updateItem(item.id, { serviceName: e.target.value })}
                        className="font-medium text-gray-900 border-b border-transparent hover:border-gray-300 focus:border-indigo-500 focus:outline-none px-1 py-0.5"
                      />
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                          item.confidence === 'HIGH'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {item.confidence === 'HIGH' ? '반복결제 확인' : '구독서비스 추정'}
                      </span>
                      {item.alreadyRegistered && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full font-medium bg-gray-200 text-gray-700">
                          이미 등록됨
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 mt-1 px-1">
                      최근 결제일: {item.lastBillingDate} → 다음 예정일: {item.nextBillingDate}
                    </p>
                  </div>

                  <select
                    value={item.category}
                    onChange={(e) => updateItem(item.id, { category: e.target.value })}
                    className="text-sm border border-gray-300 rounded-lg px-2.5 py-1.5 text-gray-700"
                  >
                    <option value="OTT">OTT/영상</option>
                    <option value="AI/툴">AI/생산성</option>
                    <option value="쇼핑">쇼핑/멤버십</option>
                    <option value="음악">음악/도서</option>
                    <option value="기타">기타</option>
                  </select>

                  <select
                    value={item.billingCycle}
                    onChange={(e) =>
                      updateItem(item.id, { billingCycle: e.target.value as 'MONTHLY' | 'YEARLY' })
                    }
                    className="text-sm border border-gray-300 rounded-lg px-2.5 py-1.5 text-gray-700"
                  >
                    <option value="MONTHLY">매월 결제</option>
                    <option value="YEARLY">매년 결제</option>
                  </select>

                  <div className="w-28 text-right font-semibold text-gray-900">
                    {formatMoney(item.amount, item.currency)}
                  </div>

                  <button
                    onClick={() => setItems((prev) => prev.filter((i) => i.id !== item.id))}
                    className="text-gray-400 hover:text-red-500 p-1"
                    title="목록에서 제외"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {items.length > 0 && (
            <div className="p-4 bg-gray-50 border-t border-gray-200 flex justify-end">
              <button
                onClick={handleSave}
                disabled={selectedCount === 0 || isSaving}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isSaving ? '저장 중...' : `선택한 ${selectedCount}개 구독 내역 저장하기`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}