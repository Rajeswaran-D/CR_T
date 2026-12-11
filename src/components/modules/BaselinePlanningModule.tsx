import React, { useState } from 'react';
import { Calendar, CheckCircle2, Lock, ShieldCheck, AlertTriangle, Clock } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { BaselineRevisionModal } from '../modals/BaselineRevisionModal';
import { CloseOrderModal } from '../modals/CloseOrderModal';
import type { PurchaseOrder } from '../../types';
import { getPOManufacturingStatus } from '../../utils/statusUtils';
import { getDaysDifference } from '../../services/calculationEngine';

function getOrderBaselinePerformance(po: PurchaseOrder) {
  const allLastMilestones = po.productLines
    .map(l => l.milestones[l.milestones.length - 1])
    .filter(Boolean);
  const allLastDone = po.productLines.length > 0 && po.productLines.every(l => {
    const lm = l.milestones[l.milestones.length - 1];
    return Boolean(lm?.actualEndDate);
  });
  const maxActualEndDate = allLastDone
    ? allLastMilestones.reduce((latest, lm) => (lm?.actualEndDate && lm.actualEndDate > latest ? lm.actualEndDate : latest), '')
    : undefined;
  const maxBaselineEndDate = allLastMilestones
    .reduce((latest, lm) => (lm?.committedBaselineEndDate && lm.committedBaselineEndDate > latest ? lm.committedBaselineEndDate : latest), '');
  const actualDeliveryDate = po.actualDeliveryDate || maxActualEndDate;
  const orderFasterDays = (actualDeliveryDate && po.committedDeliveryDate && actualDeliveryDate < po.committedDeliveryDate)
    ? getDaysDifference(actualDeliveryDate, po.committedDeliveryDate)
    : 0;

  const fasterStages: Array<{ stageOrder: number; name: string; fasterDays: number }> = [];
  const seenStageOrders = new Set<number>();
  for (const line of po.productLines) {
    for (const m of line.milestones || []) {
      if (m.key === 'corb_release' || seenStageOrders.has(m.stageOrder)) continue;
      if (m.status === 'Completed' || Boolean(m.actualEndDate)) {
        const diffEnd = (m.actualEndDate && m.committedBaselineEndDate && m.actualEndDate < m.committedBaselineEndDate)
          ? getDaysDifference(m.actualEndDate, m.committedBaselineEndDate)
          : 0;
        const negVar = (typeof m.varianceDays === 'number' && m.varianceDays < 0) ? Math.abs(m.varianceDays) : 0;
        const fasterDays = Math.max(diffEnd, negVar);
        if (fasterDays > 0) {
          seenStageOrders.add(m.stageOrder);
          fasterStages.push({
            stageOrder: m.stageOrder,
            name: m.name.replace(/^\d+\.\s*/, ''),
            fasterDays
          });
        }
      }
    }
  }

  return { actualDeliveryDate, maxBaselineEndDate, orderFasterDays, fasterStages };
}

export interface BaselinePlanningModuleProps {
  onNavigateModule?: (module: any) => void;
}

export const BaselinePlanningModule: React.FC<BaselinePlanningModuleProps> = ({ onNavigateModule }) => {
  const { purchaseOrders, activeRole } = useApp();
  const [reviewPO, setReviewPO] = useState<PurchaseOrder | null>(null);
  const [closingPO, setClosingPO] = useState<PurchaseOrder | null>(null);
  const isPM = activeRole === 'Project Manager (PM Baseline)' || activeRole === 'Project Management';

  const isPOReadyForClosing = (po: PurchaseOrder) =>
    !po.isClosed &&
    po.status !== 'Cancelled' &&
    !po.isCancelled &&
    po.productLines.length > 0 &&
    po.productLines.every(line =>
      (line.milestones || []).length > 0 &&
      line.milestones.every((m, mIdx) => {
        const isStage1 = m.key === 'po_from_customer' || m.stageOrder === 1 || mIdx === 0;
        return isStage1 || m.status === 'Completed' || Boolean(m.actualEndDate) || m.completionPct === 100;
      })
    );

  const readyForClosingOrders = purchaseOrders.filter(isPOReadyForClosing);
  const activeOrders = purchaseOrders.filter(po => !po.isClosed && po.status !== 'Completed' && !isPOReadyForClosing(po));
  const completedOrders = purchaseOrders.filter(po => po.isClosed || (po.status === 'Completed' && !isPOReadyForClosing(po)));

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 rounded-2xl p-6 text-white shadow-lg flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-cyan-500/20 text-cyan-200 border border-cyan-400/30">PM BASELINE CONTROL</span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white/10 text-slate-200 border border-white/20">FULL PROJECT PLAN</span>
          </div>
          <h1 className="text-2xl font-black tracking-tight">Baseline Planning and Review</h1>
          <p className="text-xs text-slate-300 mt-1 max-w-2xl">Review the complete milestone flow, configure durations and dates, manage baseline governance, and formally sign off & close completed orders.</p>
        </div>
      </div>

      {/* SECTION 1: ORDERS READY FOR CLOSING (DEDICATED PM BASELINE ACTION SECTION) */}
      <div className="bg-gradient-to-br from-emerald-950/20 via-white to-teal-950/10 border-2 border-emerald-500/40 rounded-2xl shadow-md overflow-hidden">
        <div className="p-5 border-b border-emerald-200/80 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-100/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-extrabold text-sm text-emerald-950">Orders Ready for Final Closing</h2>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-600 text-white shadow-2xs animate-pulse">
                  {readyForClosingOrders.length} READY
                </span>
              </div>
              <p className="text-xs text-emerald-800 mt-0.5">
                All 14 manufacturing, inspection, and dispatch stages are complete across all product lines. Awaiting PM formal closure sign-off.
              </p>
            </div>
          </div>
          <span className="text-xs font-mono text-emerald-800 font-bold bg-emerald-200/60 px-3 py-1 rounded-lg border border-emerald-300/60 self-start sm:self-auto">
            Exclusive PM Baseline Authority
          </span>
        </div>

        <div className="divide-y divide-emerald-100/80 bg-white">
          {readyForClosingOrders.length === 0 ? (
            <div className="py-10 px-6 text-center text-slate-400 text-xs flex flex-col items-center justify-center gap-2">
              <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <span className="font-medium text-slate-500">No orders currently awaiting final closure sign-off.</span>
              <span className="text-[11px] text-slate-400">When all 14 stages across all product lines are finished, orders will appear here for one-click closure.</span>
            </div>
          ) : (
            readyForClosingOrders.map(po => {
              const totalQty = po.productLines.reduce((acc, l) => acc + (l.qty || 1), 0);
              const firstLine = po.productLines[0];
              const lastMilestone = firstLine?.milestones[firstLine.milestones.length - 1];
              const statusSummary = getPOManufacturingStatus(po);
              const { actualDeliveryDate, orderFasterDays, fasterStages } = getOrderBaselinePerformance(po);

              return (
                <div key={po.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-emerald-50/20 hover:bg-emerald-50/40 transition-colors">
                  <div className="space-y-2">
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="font-mono font-black text-emerald-900 text-base">{po.poNumber}</span>
                      <span className="font-bold text-slate-900 text-sm">{po.customerName}</span>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-600 text-white shadow-2xs">
                        100% STAGES COMPLETED
                      </span>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                        statusSummary.delayDays > 0 
                          ? 'bg-amber-100 text-amber-900 border-amber-300' 
                          : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                      }`}>
                        {statusSummary.delayDays > 0
                          ? `Finished (+${statusSummary.delayDays}d variance)`
                          : orderFasterDays > 0
                            ? `Finished ${orderFasterDays} ${orderFasterDays === 1 ? 'day' : 'days'} faster`
                            : 'Finished On Time'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                      <span>Cust. Ref: <strong className="text-slate-800">{po.customerPoRef || 'N/A'}</strong></span>
                      <span>Product Lines: <strong className="text-emerald-900 font-bold">{po.productLines.length} Lines ({totalQty} Pcs)</strong></span>
                      <span>Committed Delivery: <strong className="font-mono text-slate-800">{po.committedDeliveryDate}</strong></span>
                      <span>Actual Delivery: <strong className="font-mono text-emerald-800 font-bold">{actualDeliveryDate || lastMilestone?.actualEndDate || 'Pending'}</strong></span>
                    </div>

                    {fasterStages.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {fasterStages.map(fs => (
                          <span key={fs.stageOrder} className="px-2 py-0.5 bg-teal-50 border border-teal-200 text-teal-800 rounded text-[10px] font-mono font-bold">
                            Stage {fs.stageOrder} ({fs.name}): {fs.fasterDays} {fs.fasterDays === 1 ? 'day' : 'days'} faster
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Product Line Badges */}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {po.productLines.map(line => (
                        <span key={line.id} className="px-2 py-0.5 bg-white border border-emerald-200 text-emerald-900 rounded text-[10px] font-mono flex items-center gap-1 shadow-2xs">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          {line.lineNumber}: {line.productName} (14/14 Stages)
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 self-end lg:self-center shrink-0">
                    {isPM ? (
                      <button
                        onClick={() => setClosingPO(po)}
                        className="px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white rounded-xl text-xs font-black cursor-pointer transition-all shadow-md shadow-emerald-900/20 flex items-center gap-2 animate-bounce hover:animate-none"
                        title="Formally close order, verify product checklist, and archive PO"
                      >
                        <CheckCircle2 className="w-4 h-4 text-white" />
                        Close &amp; Archive Order Now
                      </button>
                    ) : (
                      <span className="px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                        PM Baseline Sign-Off Required
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* SECTION 2: ACTIVE IN-FLIGHT ORDERS & BASELINE STATUS */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-100 bg-slate-50/60 flex items-center justify-between">
          <div>
            <h2 className="font-bold text-sm text-slate-900">Active In-Flight Orders &amp; Baseline Status</h2>
            <p className="text-xs text-slate-500 mt-0.5">Orders in baseline planning, schedule review, or actively progressing through manufacturing.</p>
          </div>
          <span className="text-xs font-mono text-slate-500">{activeOrders.length} active order{activeOrders.length !== 1 ? 's' : ''}</span>
        </div>

        <div className="divide-y divide-slate-100">
          {activeOrders.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-sm">No in-flight orders in progress.</div>
          ) : (
            activeOrders.map(po => {
              const allCorbCompleted = po.productLines.length > 0 && po.productLines.every(l => {
                const corb = l.milestones.find(m => m.key === 'corb_release');
                return Boolean(corb?.actualEndDate) && corb?.status === 'Completed';
              });
              const corbCompleted = allCorbCompleted;
              const corbDates = po.productLines
                .map(l => l.milestones.find(m => m.key === 'corb_release')?.actualEndDate)
                .filter((d): d is string => Boolean(d))
                .sort();
              const corbEnd = corbCompleted && corbDates.length > 0
                ? corbDates[corbDates.length - 1]
                : (corbDates[0] || 'Pending CORB');
              const isPending = po.status === 'Baseline Pending' && !po.isClosed;
              const statusSummary = getPOManufacturingStatus(po);
              const isDelayed = statusSummary.isDelayed;
              const { actualDeliveryDate, maxBaselineEndDate, orderFasterDays, fasterStages } = getOrderBaselinePerformance(po);

              return (
                <div key={po.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="font-mono font-bold text-emerald-800">{po.poNumber}</span>
                      <span className="font-semibold text-slate-900">{po.customerName}</span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                        isPending 
                          ? (!allCorbCompleted ? 'bg-amber-50 text-amber-900 border-amber-300' : 'bg-cyan-50 text-cyan-900 border-cyan-300')
                          : isDelayed
                          ? 'bg-rose-100 text-rose-800 border-rose-300'
                          : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                      }`}>
                        {isPending 
                          ? (!allCorbCompleted ? 'Awaiting CORB Release' : 'Ready for Baseline Review')
                          : isDelayed
                            ? `Delayed (+${statusSummary.delayDays}d)`
                            : orderFasterDays > 0
                              ? `${po.status} (${orderFasterDays} ${orderFasterDays === 1 ? 'day' : 'days'} faster)`
                              : po.status}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                      <span className="font-bold text-slate-700">PO Intake: <strong className="font-mono text-slate-900">{po.poDate}</strong></span>
                      <span className="font-bold text-slate-700">
                        BOM Release Start: <strong className="font-mono text-cyan-800">{corbEnd}</strong>
                        <span className={`ml-1 text-[10px] font-mono font-semibold px-1.5 py-0.2 rounded border ${corbCompleted ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-amber-50 text-amber-800 border-amber-300'}`}>
                          {corbCompleted ? 'CORB Completed' : 'Awaiting Stage 2 CORB'}
                        </span>
                      </span>
                      <span className="font-bold text-slate-700">Planned End: <strong className="font-mono text-slate-900">{maxBaselineEndDate || po.committedDeliveryDate}</strong></span>
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" /> 
                        Committed Delivery: <strong className="font-mono text-slate-900">{po.committedDeliveryDate}</strong>
                      </span>
                      {po.revisedDeliveryDate && po.revisedDeliveryDate !== po.committedDeliveryDate && (
                        <span>
                          Revised Delivery: <strong className={`font-mono ${isDelayed ? 'text-rose-700 font-bold' : 'text-amber-700 font-bold'}`}>{po.revisedDeliveryDate}</strong>
                        </span>
                      )}
                      {actualDeliveryDate && (
                        <span>
                          Actual Delivery: <strong className="font-mono text-emerald-800 font-bold">{actualDeliveryDate}</strong>
                        </span>
                      )}
                    </div>
                    {fasterStages.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {fasterStages.map(fs => (
                          <span key={fs.stageOrder} className="px-2 py-0.5 bg-teal-50 border border-teal-200 text-teal-800 rounded text-[10px] font-mono font-bold" title="Completed ahead of committed baseline without changing baseline">
                            Stage {fs.stageOrder} ({fs.name}): {fs.fasterDays} {fs.fasterDays === 1 ? 'day' : 'days'} faster
                          </span>
                        ))}
                      </div>
                    )}
                    {/* Baseline Revision / Manual Edit Reason */}
                    {(() => {
                      const currentBaselineEnd = maxBaselineEndDate || po.revisedDeliveryDate;
                      const latestRev = po.revisions && po.revisions.length > 0 ? po.revisions[po.revisions.length - 1] : null;
                      const hasOverrun = Boolean(currentBaselineEnd && po.committedDeliveryDate && currentBaselineEnd > po.committedDeliveryDate);
                      const overrunDays = hasOverrun ? Math.max(0, Math.round((new Date(currentBaselineEnd).getTime() - new Date(po.committedDeliveryDate).getTime()) / 864e5)) : 0;

                      if (!latestRev?.reason && !hasOverrun) {
                        return null;
                      }

                      return (
                        <div className={`mt-1.5 p-2 rounded-lg text-[11px] flex items-start gap-1.5 border ${
                          hasOverrun 
                            ? 'bg-amber-50/90 border-amber-300 text-amber-950' 
                            : 'bg-cyan-50/90 border-cyan-300 text-cyan-950'
                        }`}>
                          <AlertTriangle className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${hasOverrun ? 'text-amber-600' : 'text-cyan-600'}`} />
                          <div>
                            <span className="font-bold">
                              {hasOverrun ? `Baseline Change (+${overrunDays}d vs Delivery):` : `Baseline Rev ${latestRev?.revNumber ?? 1} Reason:`}
                            </span>{' '}
                            <span className={hasOverrun ? 'text-amber-800' : 'text-cyan-800'}>
                              {latestRev?.reason || `Baseline schedule (${currentBaselineEnd}) exceeds committed delivery date (${po.committedDeliveryDate}) by +${overrunDays} days.`}
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                    {isDelayed && statusSummary.delayedStageName && (
                      <div className="mt-1.5 text-[11px] font-medium text-rose-700 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                        <span>Schedule delay formed at <strong>{statusSummary.delayedStageName}</strong> (+{statusSummary.delayDays}d late vs baseline target).</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    {isPending ? (
                      isPM ? (
                        allCorbCompleted ? (
                          <button onClick={() => setReviewPO(po)} className="px-4 py-2 bg-cyan-700 hover:bg-cyan-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-2xs">
                            <ShieldCheck className="w-4 h-4" /> Review Full Baseline
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              onNavigateModule?.('2. CORB Release');
                            }}
                            className="px-3.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-300 text-teal-800 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                            title="Stage 2 (CORB Release) must be completed across all lines before baseline review. Click to go to Stage 2."
                          >
                            <Clock className="w-3.5 h-3.5 text-teal-600" /> Go to Stage 2: CORB Release →
                          </button>
                        )
                      ) : !allCorbCompleted ? (
                        <button
                          onClick={() => {
                            onNavigateModule?.('2. CORB Release');
                          }}
                          className="px-3 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-300 text-teal-800 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5 text-teal-600" /> Go to Stage 2: CORB Release →
                        </button>
                      ) : (
                        <span className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">PM Review Required</span>
                      )
                    ) : (
                      <div className="flex items-center gap-2">
                        {isPM && isDelayed && (
                          <button
                            onClick={() => setReviewPO(po)}
                            className="px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" /> Review Schedule
                          </button>
                        )}
                        <span className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Baseline Locked
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* SECTION 3: COMPLETED & CLOSED ORDERS */}
      {completedOrders.length > 0 && (
        <div className="bg-slate-50/80 border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-5 border-b border-slate-200 bg-slate-100/60 flex items-center justify-between">
            <div>
              <h2 className="font-bold text-sm text-slate-900">Completed &amp; Closed Orders Archive</h2>
              <p className="text-xs text-slate-500 mt-0.5">Archived orders that have finished manufacturing and delivery closure.</p>
            </div>
            <span className="text-xs font-mono text-slate-500">{completedOrders.length} completed order{completedOrders.length !== 1 ? 's' : ''}</span>
          </div>

          <div className="divide-y divide-slate-200/60">
            {completedOrders.map(po => {
              const firstLine = po.productLines[0];
              const lastMilestone = firstLine?.milestones[firstLine.milestones.length - 1];
              const statusSummary = getPOManufacturingStatus(po);
              const { actualDeliveryDate, orderFasterDays, fasterStages } = getOrderBaselinePerformance(po);

              return (
                <div key={po.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white/70">
                  <div>
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="font-mono font-bold text-slate-700">{po.poNumber}</span>
                      <span className="font-semibold text-slate-800">{po.customerName}</span>
                      <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold flex items-center gap-1 ${
                        statusSummary.delayDays > 0
                          ? 'bg-amber-100 border-amber-300 text-amber-900'
                          : orderFasterDays > 0
                            ? 'bg-teal-50 border-teal-300 text-teal-800'
                            : 'bg-slate-200 border-slate-300 text-slate-700'
                      }`}>
                        {statusSummary.delayDays > 0 ? (
                          <>
                            <AlertTriangle className="w-3 h-3 text-amber-700" />
                            Completed by delay of {statusSummary.delayDays} days
                          </>
                        ) : orderFasterDays > 0 ? (
                          <>
                            <CheckCircle2 className="w-3 h-3 text-teal-600" />
                            {po.isClosed ? `Closed (${orderFasterDays} ${orderFasterDays === 1 ? 'day' : 'days'} faster)` : `Completed (${orderFasterDays} ${orderFasterDays === 1 ? 'day' : 'days'} faster)`}
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            {po.isClosed ? 'Closed (On Time)' : 'Completed (On Time)'}
                          </>
                        )}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-500">
                      <span>Cust. Ref: <strong className="text-slate-700">{po.customerPoRef || 'N/A'}</strong></span>
                      <span>Lines: <strong className="text-slate-700">{po.productLines.length}</strong></span>
                      <span>Committed Delivery: <strong className="font-mono text-slate-700">{po.committedDeliveryDate}</strong></span>
                      <span>Actual Delivery: <strong className="font-mono text-emerald-800 font-bold">{actualDeliveryDate || lastMilestone?.actualEndDate || po.committedDeliveryDate}</strong></span>
                      {po.closureNotes && (
                        <span className="text-emerald-800">Closure: <strong className="italic">"{po.closureNotes}"</strong></span>
                      )}
                    </div>
                    {fasterStages.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {fasterStages.map(fs => (
                          <span key={fs.stageOrder} className="px-2 py-0.5 bg-teal-50 border border-teal-200 text-teal-800 rounded text-[10px] font-mono font-bold">
                            Stage {fs.stageOrder} ({fs.name}): {fs.fasterDays} {fs.fasterDays === 1 ? 'day' : 'days'} faster
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-600 text-xs font-semibold flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-slate-400" /> {po.isClosed ? 'Closed & Archived' : 'Archived Baseline'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {reviewPO && (
        <BaselineRevisionModal isOpen onClose={() => setReviewPO(null)} po={reviewPO} onNavigateModule={onNavigateModule} />
      )}

      {/* Close Order Modal */}
      {closingPO && (
        <CloseOrderModal
          isOpen={Boolean(closingPO)}
          onClose={() => setClosingPO(null)}
          po={closingPO}
        />
      )}
    </div>
  );
};
