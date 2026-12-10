import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { X, AlertTriangle, ShieldCheck, CheckCircle2, RefreshCw, Sparkles, Package, Clock } from 'lucide-react';
import type { PurchaseOrder } from '../../types';
import { addDays, todayLocal, calculateMilestonesFromBOM } from '../../services/calculationEngine';

type FlowMilestone = {
  key: string;
  name: string;
  durationDays: number;
};

interface BaselineRevisionModalProps {
  isOpen: boolean;
  onClose: () => void;
  po: PurchaseOrder;
  onNavigateModule?: (module: any) => void;
}

export const BaselineRevisionModal: React.FC<BaselineRevisionModalProps> = ({
  isOpen,
  onClose,
  po,
  onNavigateModule
}) => {
  const { addBaselineRevision, activeRole, templates, config } = useApp();

  const getLineTemplateDurations = (line?: typeof line1) => {
    const matching = templates.find(t => t.categoryName === line?.category && t.designType === line?.designType)
      || templates.find(t => t.designType === line?.designType)
      || templates[0];
    const map: Record<string, number> = {};
    matching?.milestoneDurations?.forEach(md => {
      if (md.durationDays > 0) map[md.milestoneKey] = md.durationDays;
    });
    return { map, templateName: matching ? `${matching.categoryName} (${matching.designType})` : 'Default Governance' };
  };

  const getOrderTemplateDurations = () => {
    const combined: Record<string, number> = {};
    po.productLines.forEach(line => {
      const { map } = getLineTemplateDurations(line);
      Object.entries(map).forEach(([k, v]) => {
        combined[k] = Math.max(combined[k] || 0, v);
      });
    });
    return combined;
  };

  const today = todayLocal();

  const [reason, setReason] = useState<string>('');
  const [flowMode, setFlowMode] = useState<'recommended' | 'custom'>('recommended');
  const [planningMode, setPlanningMode] = useState<'auto_fit' | 'manual'>('auto_fit');
  const [overrunAcknowledged, setOverrunAcknowledged] = useState<boolean>(false);
  const [overrunNote, setOverrunNote] = useState<string>('');
  const [baselineStartDate, setBaselineStartDate] = useState<string>(today);
  const [durationChanges, setDurationChanges] = useState<{ [key: string]: number }>({});
  const [masterDurations, setMasterDurations] = useState<{ [key: string]: number }>({});
  const [selectedScope, setSelectedScope] = useState<'all' | string>('all');
  const [customFlows, setCustomFlows] = useState<Record<string, FlowMilestone[]>>({});
  const [error, setError] = useState<string | null>(null);

  const line1 = po.productLines[0];
  const masterMilestones = line1?.milestones || [];
  const corbMs = line1?.milestones.find(m => m.key === 'corb_release');
  const corbEndDate = corbMs?.actualEndDate || corbMs?.committedBaselineEndDate || po.poDate || todayLocal();
  const corbIsCompleted = Boolean(corbMs?.actualEndDate) && corbMs?.status === 'Completed';
  const allLinesCorbCompleted = po.productLines.length > 0 && po.productLines.every(l => {
    const corb = l.milestones.find(m => m.key === 'corb_release');
    return Boolean(corb?.actualEndDate) && corb?.status === 'Completed';
  });

  useEffect(() => {
    if (!isOpen) return;
    const initialStart = corbEndDate;
    setReason('');
    setFlowMode('recommended');
    setPlanningMode('auto_fit');
    setSelectedScope('all');
    setOverrunAcknowledged(false);
    setOverrunNote('');
    setBaselineStartDate(initialStart);
    setError(null);

    // Calculate baseline schedule starting from BOM Release as per last date of CORB and delivery date
    const { milestones: calculatedMs } = calculateMilestonesFromBOM({
      milestones: line1?.milestones || [],
      poDate: po.poDate || todayLocal(),
      corbEndDate,
      deliveryDate: po.committedDeliveryDate,
      materials: po.productLines.flatMap(l => l.materials || []),
      templateDurations: getOrderTemplateDurations()
    });

    const initialMap: { [key: string]: number } = {};
    const masterMap: { [key: string]: number } = {};

    calculatedMs.forEach(ms => {
      if (ms.key !== 'po_from_customer' && ms.key !== 'corb_release') {
        masterMap[ms.key] = ms.committedDurationDays;
      }
    });

    po.productLines.forEach(line => {
      const lineCorbMs = line.milestones.find(m => m.key === 'corb_release');
      const lineCorbEnd = lineCorbMs?.actualEndDate || lineCorbMs?.committedBaselineEndDate || corbEndDate;
      const { milestones: lineCalculatedMs } = calculateMilestonesFromBOM({
        milestones: line.milestones || [],
        poDate: po.poDate || todayLocal(),
        corbEndDate: lineCorbEnd,
        deliveryDate: po.committedDeliveryDate,
        materials: line.materials,
        templateDurations: getLineTemplateDurations(line).map
      });
      lineCalculatedMs.forEach(ms => {
        if (ms.key !== 'po_from_customer' && ms.key !== 'corb_release') {
          initialMap[`${line.id}_${ms.key}`] = ms.committedDurationDays;
        }
      });
    });

    setDurationChanges(initialMap);
    setMasterDurations(masterMap);

    const initialFlows: Record<string, FlowMilestone[]> = {};
    po.productLines.forEach(line => {
      initialFlows[line.id] = calculatedMs
        .filter(ms => ms.key !== 'po_from_customer' && ms.key !== 'corb_release')
        .map(ms => ({
          key: ms.key,
          name: ms.name,
          durationDays: ms.committedDurationDays
        }));
    });
    setCustomFlows(initialFlows);
  }, [isOpen, po.id, corbEndDate]);

  if (!isOpen) return null;

  const isInitialApproval = po.status === 'Baseline Pending';
  const flowAlreadyStarted = !isInitialApproval && po.productLines.some(line =>
    line.milestones.some(ms => ms.stageOrder > 3 && Boolean(ms.actualStartDate || ms.actualEndDate))
  );

  const handleMasterDurationChange = (milestoneKey: string, val: number) => {
    const clampedVal = Math.max(1, val);
    // If PM manually modifies duration, seamlessly switch to manual planning mode
    if (planningMode === 'auto_fit') {
      setPlanningMode('manual');
    }

    if (selectedScope === 'all') {
      setMasterDurations(prev => ({
        ...prev,
        [milestoneKey]: clampedVal
      }));

      // Cascade to all product lines in the PO
      setDurationChanges(prev => {
        const next = { ...prev };
        po.productLines.forEach(line => {
          next[`${line.id}_${milestoneKey}`] = clampedVal;
        });
        return next;
      });

      // Also update customFlows if in custom flow
      setCustomFlows(prev => {
        const next: Record<string, FlowMilestone[]> = {};
        Object.keys(prev).forEach(lineId => {
          next[lineId] = prev[lineId].map(ms => ms.key === milestoneKey ? { ...ms, durationDays: clampedVal } : ms);
        });
        return next;
      });
    } else {
      // Edit only the selected product line independently
      setDurationChanges(prev => ({
        ...prev,
        [`${selectedScope}_${milestoneKey}`]: clampedVal
      }));
      setCustomFlows(prev => ({
        ...prev,
        [selectedScope]: (prev[selectedScope] || []).map(ms => ms.key === milestoneKey ? { ...ms, durationDays: clampedVal } : ms)
      }));
    }
  };

  const nextRevNum = (po.revisions || []).length;

  const isManualMode = planningMode === 'manual';
  const activeLine = selectedScope === 'all' ? null : (po.productLines.find(l => l.id === selectedScope) || line1);
  const activeOriginalMilestones = activeLine ? activeLine.milestones : masterMilestones;
  const activeLineDurations: { [key: string]: number } = {};
  if (activeLine) {
    activeLine.milestones.forEach(ms => {
      if (ms.key !== 'po_from_customer' && ms.key !== 'corb_release') {
        const val = durationChanges[`${activeLine.id}_${ms.key}`];
        activeLineDurations[ms.key] = val !== undefined ? val : ms.committedDurationDays;
      }
    });
  }
  const activeDurations = activeLine ? activeLineDurations : masterDurations;
  const activeMaterials = activeLine
    ? activeLine.materials
    : po.productLines.flatMap(l => l.materials || []);
  const activeCorbMs = activeLine?.milestones.find(m => m.key === 'corb_release');
  const activeCorbEnd = activeCorbMs?.actualEndDate || activeCorbMs?.committedBaselineEndDate || corbEndDate;

  const activeTemplateInfo = activeLine
    ? getLineTemplateDurations(activeLine)
    : { map: getOrderTemplateDurations(), templateName: po.productLines.length > 1 ? 'Combined Multi-Product Governance' : getLineTemplateDurations(line1).templateName };

  // Calculate active schedule (either synchronized across all lines, or for the selected product line)
  const { milestones: masterScheduleRaw, calculatedDeliveryDate: masterCalculatedDeliveryDate } = calculateMilestonesFromBOM({
    milestones: activeOriginalMilestones,
    poDate: po.poDate || today,
    corbEndDate: selectedScope === 'all' ? (baselineStartDate || corbEndDate) : (baselineStartDate || activeCorbEnd),
    deliveryDate: po.committedDeliveryDate,
    materials: activeMaterials,
    customDurations: activeDurations,
    templateDurations: activeTemplateInfo.map,
    autoFit: !isManualMode
  });

  const masterSchedule = masterScheduleRaw
    .filter(ms => ms.key !== 'po_from_customer' && ms.key !== 'corb_release')
    .map((ms, index) => ({
      ...ms,
      index,
      durationDays: activeDurations[ms.key] !== undefined ? activeDurations[ms.key] : ms.committedDurationDays,
      startDate: ms.committedBaselineStartDate,
      endDate: ms.committedBaselineEndDate
    }));

  const targetDeliveryDate = po.committedDeliveryDate;
  const allLinesMaxDeliveryDate = po.productLines.reduce((latest, pLine) => {
    const lineDurations: { [key: string]: number } = {};
    pLine.milestones.forEach(ms => {
      if (ms.key !== 'po_from_customer' && ms.key !== 'corb_release') {
        const val = durationChanges[`${pLine.id}_${ms.key}`];
        lineDurations[ms.key] = val !== undefined ? val : ms.committedDurationDays;
      }
    });
    const lineCorbMs = pLine.milestones.find(m => m.key === 'corb_release');
    const lineCorbEnd = lineCorbMs?.actualEndDate || lineCorbMs?.committedBaselineEndDate || corbEndDate;
    const { calculatedDeliveryDate: lineEnd } = calculateMilestonesFromBOM({
      milestones: pLine.milestones,
      poDate: po.poDate || today,
      corbEndDate: baselineStartDate !== corbEndDate ? baselineStartDate : lineCorbEnd,
      deliveryDate: po.committedDeliveryDate,
      materials: pLine.materials,
      customDurations: lineDurations,
      templateDurations: getLineTemplateDurations(pLine).map,
      autoFit: !isManualMode
    });
    return (!latest || (lineEnd && lineEnd > latest)) ? (lineEnd || latest) : latest;
  }, masterCalculatedDeliveryDate);

  const effectiveOverrunCheckDate = allLinesMaxDeliveryDate || masterCalculatedDeliveryDate;
  const isDateExceeded = Boolean(
    targetDeliveryDate &&
    effectiveOverrunCheckDate &&
    effectiveOverrunCheckDate > targetDeliveryDate
  );
  const overrunDays = isDateExceeded ? (
    Math.max(0, Math.round((new Date(effectiveOverrunCheckDate).getTime() - new Date(targetDeliveryDate).getTime()) / (1000 * 60 * 60 * 24)))
  ) : 0;
  const isScheduleOverrun = isDateExceeded;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isInitialApproval && !allLinesCorbCompleted) {
      setError('Cannot approve master baseline: Stage 2 (CORB Release) must be completed across all product lines first.');
      return;
    }

    if (flowAlreadyStarted) {
      setError('Cannot revise baseline after actual work has started. Update milestones through the production modules.');
      return;
    }

    if (isScheduleOverrun) {
      if (!overrunAcknowledged) {
        setError(`Manual planned schedule exceeds committed delivery date by +${overrunDays} days. Please acknowledge the overrun and provide a brief note of what happened to proceed.`);
        return;
      }
      if (!overrunNote.trim() && !reason.trim()) {
        setError('Please enter a brief note explaining why the planned schedule exceeds the delivery date.');
        return;
      }
    }

    if (flowMode === 'custom') {
      const emptyLine = po.productLines.find(line => (customFlows[line.id] || []).length === 0);
      if (emptyLine) {
        setError(`Custom flow for ${emptyLine.lineNumber} must contain at least one milestone.`);
        return;
      }
      const invalidDuration = po.productLines
        .flatMap(line => customFlows[line.id] || [])
        .find(ms => !Number.isFinite(ms.durationDays) || ms.durationDays < 1);
      if (invalidDuration) {
        setError(`Duration for milestone '${invalidDuration.name}' must be at least 1 day.`);
        return;
      }
    }

    const changesList: { lineId: string; milestoneKey: string; newDuration: number }[] = [];

    po.productLines.forEach(line => {
      line.milestones.forEach(ms => {
        const key = `${line.id}_${ms.key}`;
        const newDur = durationChanges[key];
        if (newDur !== undefined && newDur !== ms.committedDurationDays) {
          changesList.push({
            lineId: line.id,
            milestoneKey: ms.key,
            newDuration: newDur
          });
        }
      });
    });

    let finalReason = reason.trim();
    if (isScheduleOverrun) {
      const notePart = overrunNote.trim() || 'Schedule overrun accepted by PM';
      const tag = `[Manual Plan Overrun: +${overrunDays}d past ${targetDeliveryDate} - ${notePart}]`;
      finalReason = finalReason ? `${finalReason} | ${tag}` : tag;
    }
    if (!finalReason) {
      finalReason = isInitialApproval
        ? 'Single Master Baseline reviewed and approved for all products.'
        : `Master Baseline re-revised (Rev ${nextRevNum}).`;
    }

    const res = addBaselineRevision({
      poId: po.id,
      reason: finalReason,
      docRef: `BL-REV-${nextRevNum}-${today.replace(/-/g, '')}`,
      user: `${activeRole} User`,
      baselineStartDate: (isInitialApproval || baselineStartDate !== corbEndDate) ? baselineStartDate : undefined,
      changes: changesList,
      autoFit: !isManualMode,
      milestoneFlows: flowMode === 'custom'
        ? po.productLines.map(line => ({ lineId: line.id, milestones: customFlows[line.id] || [] }))
        : undefined
    });

    if (res.success) {
      onClose();
    } else {
      setError(res.error || 'Failed to lock baseline revision');
    }
  };

  const handleAutoFitToDelivery = () => {
    setPlanningMode('auto_fit');
    setOverrunAcknowledged(false);
    setOverrunNote('');

    const { milestones: fitted } = calculateMilestonesFromBOM({
      milestones: activeOriginalMilestones,
      poDate: po.poDate || today,
      corbEndDate: selectedScope === 'all' ? (baselineStartDate || corbEndDate) : (baselineStartDate || activeCorbEnd),
      deliveryDate: po.committedDeliveryDate,
      materials: activeMaterials,
      templateDurations: activeTemplateInfo.map,
      autoFit: true
    });

    const nextMaster: Record<string, number> = {};
    fitted.forEach(ms => {
      if (ms.key !== 'po_from_customer' && ms.key !== 'corb_release') {
        nextMaster[ms.key] = ms.committedDurationDays;
      }
    });

    if (selectedScope === 'all') {
      setMasterDurations(nextMaster);
      setDurationChanges(prev => {
        const next = { ...prev };
        po.productLines.forEach(line => {
          fitted.forEach(ms => {
            if (ms.key !== 'po_from_customer' && ms.key !== 'corb_release') {
              next[`${line.id}_${ms.key}`] = ms.committedDurationDays;
            }
          });
        });
        return next;
      });
    } else if (activeLine) {
      setDurationChanges(prev => {
        const next = { ...prev };
        fitted.forEach(ms => {
          if (ms.key !== 'po_from_customer' && ms.key !== 'corb_release') {
            next[`${activeLine.id}_${ms.key}`] = ms.committedDurationDays;
          }
        });
        return next;
      });
    }
  };

  // Extract all historical delay records across all products in the PO for reference
  const netPoDelay = isInitialApproval ? 0 : Math.max(0, ...po.productLines.map(l => l.overallVarianceDays || 0));
  const allPoDelays: { stageOrder: number; stageName: string; varianceDays: number; delayReason?: string }[] = [];
  if (!isInitialApproval) {
    po.productLines.forEach(line => {
      line.milestones.forEach(m => {
        if (typeof m.varianceDays === 'number' && m.varianceDays > 0 && !m.delayReason?.startsWith('Cascaded')) {
          if (!allPoDelays.some(existing => existing.stageOrder === m.stageOrder && existing.delayReason === m.delayReason)) {
            allPoDelays.push({
              stageOrder: m.stageOrder,
              stageName: m.name,
              varianceDays: m.varianceDays || 0,
              delayReason: m.delayReason
            });
          }
        }
      });
    });
  }

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl shadow-2xl flex flex-col max-h-[90vh] text-slate-800 overflow-hidden">
        
        {/* Modern Header */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 p-5 text-white flex items-center justify-between border-b border-slate-700">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                {isInitialApproval ? 'INITIAL BASELINE COMMITMENT' : `RE-BASELINE REV ${nextRevNum}`}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-slate-200">
                Unified Order Schedule ({po.productLines.length} Products)
              </span>
            </div>
            <h2 className="font-extrabold text-white text-lg mt-1 tracking-tight">
              {isInitialApproval ? 'Single Master Baseline Planning' : `Issue Baseline Revision (Rev ${nextRevNum})`}
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">PO: <strong className="font-mono text-cyan-300">{po.poNumber}</strong> | Customer: <strong className="text-white">{po.customerName}</strong></p>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {error && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {isInitialApproval && !allLinesCorbCompleted && (
            <div className="p-3.5 bg-amber-50 border border-amber-300 text-amber-900 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5 text-amber-700 shrink-0" />
                <span>
                  <strong>Stage 2 (CORB Release) Incomplete:</strong> The master baseline cannot be locked until Stage 2 (CORB Release) is completed across all product lines. Once completed, the CORB completion date will anchor and calculate the subsequent baseline.
                </span>
              </div>
              {onNavigateModule && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateModule('2. CORB Release');
                  }}
                  className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold shrink-0 cursor-pointer shadow-xs transition-colors"
                >
                  Go to Stage 2 (CORB Release) →
                </button>
              )}
            </div>
          )}

          {/* Unified Scope Info Banner & Multi-Product Switcher */}
          <div className="bg-cyan-50/70 border border-cyan-200 p-3.5 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-cyan-700 shrink-0" />
                <div>
                  <div className="font-bold text-cyan-950 text-xs">
                    {selectedScope === 'all'
                      ? 'Single Order Master Baseline'
                      : `Product Line Baseline: ${activeLine?.lineNumber} — ${activeLine?.productName}`}
                  </div>
                  <div className="text-[11px] text-cyan-800">
                    {selectedScope === 'all'
                      ? `One synchronized 14-stage schedule automatically controls all ${po.productLines.length} product lines in this order.`
                      : `Editing ${activeLine?.lineNumber} (${activeLine?.designType}, Qty: ${activeLine?.qty}) independently without overwriting other product lines.`}
                  </div>
                </div>
              </div>
              <span className="text-[10px] font-mono font-bold px-2.5 py-1 bg-white text-cyan-900 border border-cyan-300 rounded-lg shadow-2xs">
                {selectedScope === 'all' ? `All ${po.productLines.length} Products Linked` : `Editing ${activeLine?.lineNumber}`}
              </span>
            </div>

            {po.productLines.length > 1 && (
              <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-cyan-200/80">
                <span className="text-[10px] font-bold uppercase text-cyan-900 mr-1">Switch Product Scope:</span>
                <button
                  type="button"
                  onClick={() => setSelectedScope('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border ${
                    selectedScope === 'all'
                      ? 'bg-cyan-800 text-white border-cyan-900 shadow-2xs'
                      : 'bg-white text-cyan-900 border-cyan-200 hover:bg-cyan-100/70'
                  }`}
                >
                  All Products (Synced)
                </button>
                {po.productLines.map((line) => (
                  <button
                    key={line.id}
                    type="button"
                    onClick={() => setSelectedScope(line.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border flex items-center gap-1.5 ${
                      selectedScope === line.id
                        ? 'bg-emerald-700 text-white border-emerald-800 shadow-2xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Package className="w-3 h-3" />
                    <span>{line.lineNumber}: {line.productName}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* PO Parameters */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50/60 p-4 rounded-xl border border-slate-200">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-bold text-slate-700 text-[11px]">
                  CORB Completion Date (BOM Anchor)
                </label>
                <span className={`text-[9px] font-mono font-semibold px-1.5 py-0.2 rounded border ${
                  corbIsCompleted ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}>
                  {corbIsCompleted ? 'CORB Completed' : 'Pending CORB Entry'}
                </span>
              </div>
              <input
                type="date"
                min={addDays(today, -30)}
                value={baselineStartDate}
                disabled={flowAlreadyStarted}
                onChange={(e) => setBaselineStartDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 focus:outline-none focus:border-cyan-600 font-bold"
              />
              <p className="text-[9px] text-slate-500 mt-1 font-mono">
                Baseline manufacturing schedule starts after this completion date
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-bold text-slate-700 text-[11px]">
                  Calculated Delivery
                </label>
                <button
                  type="button"
                  onClick={handleAutoFitToDelivery}
                  disabled={flowAlreadyStarted}
                  className="text-[9px] font-mono text-cyan-800 hover:text-cyan-950 font-bold bg-cyan-100 hover:bg-cyan-200 px-1.5 py-0.5 rounded cursor-pointer border border-cyan-300"
                  title="Recalculate durations from BOM Release to fit contractual delivery date"
                >
                  Auto-Fit
                </button>
              </div>
              <div className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-cyan-900 font-extrabold flex items-center justify-between gap-2 flex-wrap">
                <span>{masterCalculatedDeliveryDate}</span>
                <span className="text-[10px] text-slate-500 font-normal">Committed: {po.committedDeliveryDate}</span>
                {po.actualDeliveryDate && (
                  <span className="text-[10px] text-emerald-700 font-bold">Actual: {po.actualDeliveryDate}</span>
                )}
              </div>
              <p className="text-[9px] text-slate-500 mt-1 font-mono">
                {masterCalculatedDeliveryDate === po.committedDeliveryDate ? '✅ Aligned with contract delivery' : `Target: ${po.committedDeliveryDate}`}
              </p>
              {masterCalculatedDeliveryDate > po.committedDeliveryDate && (
                <div className="mt-1.5 p-1.5 bg-amber-50 border border-amber-300 rounded text-[10px] text-amber-900 flex items-center gap-1 font-sans">
                  <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                  <span>
                    <strong>Baseline Change Note:</strong> Exceeds delivery target by <strong>+{Math.max(0, Math.round((new Date(masterCalculatedDeliveryDate).getTime() - new Date(po.committedDeliveryDate).getTime()) / 864e5))}d</strong>.
                  </span>
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-bold text-slate-700 text-[11px]">
                  {isInitialApproval ? 'Approval Notes' : 'Re-Baseline Reason'}
                  {!isInitialApproval && <span className="text-rose-600 ml-1">*</span>}
                </label>
                {!isInitialApproval && (allPoDelays.length > 0 || netPoDelay > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      const breakdown = allPoDelays.map(d => `${d.stageName} (${d.varianceDays > 0 ? `+${d.varianceDays}d` : `${d.varianceDays}d`}${d.delayReason ? `: ${d.delayReason}` : ''})`).join('; ');
                      const sum = `Net order delay: +${netPoDelay}d${breakdown ? ` [${breakdown}]` : ''}`;
                      setReason(prev => prev ? `${prev} | ${sum}` : sum);
                    }}
                    className="text-[10px] font-bold text-rose-700 hover:text-rose-900 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2 py-0.5 rounded cursor-pointer transition-colors"
                  >
                    Append Delays (+{netPoDelay}d)
                  </button>
                )}
              </div>
              <input
                type="text"
                disabled={flowAlreadyStarted}
                placeholder={isInitialApproval ? 'e.g. Master baseline reviewed & agreed' : 'e.g. Approved scope extension'}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-cyan-600 disabled:opacity-50"
              />
              {!isInitialApproval && allPoDelays.length > 0 && (
                <div className="mt-1.5 p-2 bg-rose-50/60 border border-rose-100 rounded-lg text-[10px] text-rose-800 space-y-0.5">
                  <div className="font-semibold text-rose-950 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                    <span>Recorded milestone delays across order:</span>
                  </div>
                  {allPoDelays.slice(0, 3).map((d, i) => (
                    <div key={i} className="truncate">• Stage {d.stageOrder}: {d.stageName.replace(/^\d+\.\s*/, '')}: <strong className="text-rose-700">{d.varianceDays > 0 ? `+${d.varianceDays}` : `${d.varianceDays}`}d</strong> {d.delayReason ? `("${d.delayReason}")` : ''}</div>
                  ))}
                  {allPoDelays.length > 3 && (
                    <div className="text-[9px] text-rose-600 italic">+ {allPoDelays.length - 3} more stage event(s)</div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Governance & Thresholds Insight Bar */}
          {(() => {
            const belowMinStages = masterSchedule.filter(ms => {
              const govMin = activeTemplateInfo.map[ms.key] || 0;
              const cur = activeDurations[ms.key] !== undefined ? activeDurations[ms.key] : ms.committedDurationDays;
              return govMin > 0 && cur < govMin;
            });
            const govTotalMin = masterSchedule.reduce((acc, ms) => acc + (activeTemplateInfo.map[ms.key] || ms.committedDurationDays), 0);

            return (
              <div className={`px-4 py-2.5 rounded-xl border text-[11px] flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                belowMinStages.length > 0
                  ? 'bg-amber-50/80 border-amber-300 text-amber-950'
                  : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
              }`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-bold">Governance Insights:</span>
                  <span className="font-mono">{activeTemplateInfo.templateName}</span>
                  <span className="px-1.5 py-0.2 rounded bg-white border border-slate-200 font-mono text-[10px] font-bold">
                    Min Cycle: {govTotalMin}d
                  </span>
                  <span className="px-1.5 py-0.2 rounded bg-white border border-slate-200 font-mono text-[10px]">
                    SLA Thresholds: At Risk &gt;{config.atRiskThresholdDays}d • Delayed &gt;{config.delayedThresholdDays}d
                  </span>
                  {belowMinStages.length === 0 ? (
                    <span className="font-bold text-emerald-800">All stages meet Governance minimums</span>
                  ) : (
                    <span className="font-bold text-amber-800">
                      {belowMinStages.length} stage(s) below Governance minimum
                    </span>
                  )}
                </div>
                {belowMinStages.length > 0 && !flowAlreadyStarted && (
                  <button
                    type="button"
                    onClick={() => {
                      belowMinStages.forEach(ms => {
                        const govMin = activeTemplateInfo.map[ms.key];
                        if (govMin > 0) handleMasterDurationChange(ms.key, govMin);
                      });
                    }}
                    className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[10px] font-bold cursor-pointer shrink-0"
                  >
                    Meet Governance Minimums
                  </button>
                )}
              </div>
            );
          })()}

          {/* MASTER BASELINE VIEW (CLEAN & NON-CLUMSY) */}
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
              <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-slate-900 text-xs flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-cyan-600" /> Master Baseline Schedule (Planned from BOM &rarr; Delivery)
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">Anchored on CORB completion date ({corbEndDate || 'Pending'}). Sales and CORB stages are excluded from baseline planning.</p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Planning Mode Selector: Auto-Fit (Default) vs Manual Planning (Custom Days) */}
                  <div className="inline-flex bg-slate-200/80 p-0.5 rounded-lg border border-slate-300 shadow-2xs">
                    <button
                      type="button"
                      onClick={handleAutoFitToDelivery}
                      disabled={flowAlreadyStarted}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        planningMode === 'auto_fit'
                          ? 'bg-cyan-800 text-white shadow-2xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                      title="Default: Proportions milestone durations to automatically fit within the contractual delivery date"
                    >
                      <span>🪄 Auto-Fit Delivery</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlanningMode('manual')}
                      disabled={flowAlreadyStarted}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        planningMode === 'manual'
                          ? 'bg-cyan-800 text-white shadow-2xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                      title="Manual mode: Specify exact days for milestones without auto-fitting. Warns if exceeding delivery date."
                    >
                      <span>✍️ Manual Creation</span>
                    </button>
                  </div>

                  <span className="text-xs font-mono font-bold text-cyan-800 bg-cyan-50 border border-cyan-200 px-2.5 py-1 rounded-lg">
                    Total: {masterSchedule.reduce((acc, m) => acc + m.durationDays, 0)} Days
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50/50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px]">
                      <th className="py-2.5 px-4 w-12 text-center">#</th>
                      <th className="py-2.5 px-4">Stage Name</th>
                      <th className="py-2.5 px-4 text-center w-36">Duration (Days)</th>
                      <th className="py-2.5 px-4">Planned Start</th>
                      <th className="py-2.5 px-4">Planned End</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-800">
                    {masterSchedule.map((ms) => {
                      const originalMs = activeOriginalMilestones.find(item => item.key === ms.key);
                      const currentDur = activeDurations[ms.key] !== undefined ? activeDurations[ms.key] : ms.committedDurationDays;
                      const initialDur = isInitialApproval ? ms.committedDurationDays : (originalMs?.committedDurationDays ?? ms.committedDurationDays);
                      const diff = currentDur - initialDur;

                      return (
                        <tr key={ms.key} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-4 text-center font-mono font-bold text-slate-400">
                            {ms.stageOrder}
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-800">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{ms.name}</span>
                              {(() => {
                                const govMin = activeTemplateInfo.map[ms.key] || 0;
                                if (govMin > 0 && currentDur < govMin) {
                                  return (
                                    <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-amber-50 text-amber-800 border border-amber-200" title={`Governance template minimum is ${govMin} days`}>
                                      Below Min ({govMin}d)
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                              {!isInitialApproval && originalMs && typeof originalMs.varianceDays === 'number' && originalMs.varianceDays > 0 && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                  +{originalMs.varianceDays}d Delay
                                </span>
                              )}
                              {!isInitialApproval && originalMs && (() => {
                                const fasterDays = (originalMs.actualEndDate && originalMs.committedBaselineEndDate && originalMs.actualEndDate < originalMs.committedBaselineEndDate)
                                  ? Math.max(1, Math.round((new Date(originalMs.committedBaselineEndDate).getTime() - new Date(originalMs.actualEndDate).getTime()) / 864e5))
                                  : (typeof originalMs.varianceDays === 'number' && originalMs.varianceDays < 0 ? Math.abs(originalMs.varianceDays) : 0);
                                if (fasterDays <= 0) return null;
                                return (
                                  <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200" title="Stage completed ahead of committed baseline without altering baseline">
                                    {fasterDays} {fasterDays === 1 ? 'day' : 'days'} faster
                                  </span>
                                );
                              })()}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-center">
                            <div className="flex items-center justify-center gap-2">
                              <input
                                type="number"
                                min="1"
                                max="365"
                                disabled={flowAlreadyStarted}
                                value={currentDur}
                                onChange={(e) => handleMasterDurationChange(ms.key, parseInt(e.target.value) || 1)}
                                className="w-16 px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg text-center text-xs font-mono text-cyan-900 font-extrabold focus:bg-white focus:outline-none focus:border-cyan-600"
                              />
                              {!isInitialApproval && diff !== 0 && (
                                <span className={`text-[10px] font-mono font-bold ${diff > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                                  {diff > 0 ? `+${diff}d` : `${diff}d`}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-600 text-[11px]">
                            {ms.startDate}
                          </td>
                          <td className="py-2.5 px-4 font-mono font-bold text-emerald-700 text-[11px]">
                            <div className="flex items-center gap-1.5">
                              <span>{ms.endDate}</span>
                              {ms.key === 'shipment' && ms.endDate > po.committedDeliveryDate && (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-mono font-bold bg-amber-100 text-amber-900 border border-amber-300" title="Milestone exceeds committed delivery date">
                                  +{Math.max(0, Math.round((new Date(ms.endDate).getTime() - new Date(po.committedDeliveryDate).getTime()) / 864e5))}d vs Delivery
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* SCHEDULE OVERRUN WARNING & PROCEED NOTE BOX */}
            {isScheduleOverrun && (
              <div className="p-4 bg-amber-50 border-2 border-amber-300 rounded-xl space-y-3 shadow-xs animate-in fade-in duration-150">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <h4 className="font-extrabold text-amber-950 text-xs">
                        Planned Schedule Exceeds Committed Delivery Date (+{overrunDays} Days Overrun)
                      </h4>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-200 text-amber-900 border border-amber-300">
                        Overrun Notice
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-900 mt-1">
                      Your manually specified milestone durations sum to <strong className="font-mono">{masterSchedule.reduce((acc, m) => acc + m.durationDays, 0)} days</strong>, setting the planned delivery date to <strong className="font-mono text-amber-950 font-bold">{masterCalculatedDeliveryDate}</strong>. This exceeds the committed delivery date (<strong className="font-mono">{po.committedDeliveryDate}</strong>) by <strong className="font-mono text-rose-800 font-extrabold">+{overrunDays} days</strong>.
                    </p>
                  </div>
                </div>

                <div className="bg-white/95 border border-amber-200 rounded-lg p-3 space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={overrunAcknowledged}
                      onChange={(e) => setOverrunAcknowledged(e.target.checked)}
                      className="w-4 h-4 rounded text-cyan-700 focus:ring-cyan-600 border-slate-300 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-amber-950">
                      I acknowledge this planned schedule exceeds the committed delivery date (+{overrunDays}d) and agree to proceed.
                    </span>
                  </label>

                  {overrunAcknowledged && (
                    <div className="pt-2 border-t border-amber-200/80 space-y-1">
                      <label className="block text-[11px] font-bold text-amber-900">
                        Note of what happened / Reason for overrun: <span className="text-rose-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={overrunNote}
                        onChange={(e) => setOverrunNote(e.target.value)}
                        placeholder="e.g., Raw material procurement lead time 35d, customer approved extended timeline, scope change..."
                        className="w-full px-3 py-1.5 bg-white border border-amber-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-cyan-600"
                      />
                      <p className="text-[10px] text-amber-700 italic">
                        This note will be recorded permanently in the baseline revision history log.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SYNCHRONIZED PRODUCTS SUMMARY CARD */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <div className="font-bold text-slate-900 text-xs flex items-center gap-2">
                  <Package className="w-4 h-4 text-emerald-700" />
                  Synchronized Products Overview ({po.productLines.length} Product Lines)
                </div>
                <span className="text-[11px] font-mono text-emerald-800 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  All Products Synced to Master Baseline
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {po.productLines.map(line => {
                  const { calculatedDeliveryDate: lineDelivery } = calculateMilestonesFromBOM({
                    milestones: line.milestones,
                    poDate: po.poDate || today,
                    corbEndDate: baselineStartDate || corbEndDate,
                    deliveryDate: po.committedDeliveryDate,
                    materials: line.materials,
                    customDurations: masterDurations,
                    autoFit: !isManualMode
                  });

                  return (
                    <div key={line.id} className="bg-white p-3 rounded-lg border border-slate-200 space-y-1 shadow-2xs">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-900 truncate">{line.lineNumber}: {line.productName}</span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-purple-50 text-purple-800 border border-purple-200">
                          {line.designType}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono flex items-center justify-between pt-1">
                        <span>Qty: <strong>{line.qty} Pcs</strong></span>
                        <span className="text-emerald-800 font-bold">Delivery: {lineDelivery}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {!flowAlreadyStarted && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-slate-700 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                {isInitialApproval
                  ? `Approving this Master Baseline locks Rev ${nextRevNum} and releases all ${po.productLines.length} product lines to the stage execution modules.`
                  : `Saving will lock Re-Baseline Rev ${nextRevNum} and synchronize all committed milestone dates.`
                }
              </span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
            >
              {flowAlreadyStarted ? 'Close' : 'Cancel'}
            </button>
            {!flowAlreadyStarted && (
              <button
                type="submit"
                disabled={(isInitialApproval && !allLinesCorbCompleted) || (isScheduleOverrun && (!overrunAcknowledged || (!overrunNote.trim() && !reason.trim())))}
                className={`px-5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors ${
                  (isInitialApproval && !allLinesCorbCompleted) || (isScheduleOverrun && (!overrunAcknowledged || (!overrunNote.trim() && !reason.trim())))
                    ? 'bg-slate-300 text-slate-500 cursor-not-allowed opacity-70'
                    : 'bg-cyan-800 hover:bg-cyan-900 text-white cursor-pointer'
                }`}
              >
                {isInitialApproval ? (
                  !allLinesCorbCompleted ? (
                    <><Clock className="w-4 h-4 text-slate-400" /> Awaiting Stage 2 (CORB Release) Completion</>
                  ) : isScheduleOverrun && (!overrunAcknowledged || (!overrunNote.trim() && !reason.trim())) ? (
                    <><AlertTriangle className="w-4 h-4 text-amber-500" /> Acknowledge +{overrunDays}d Overrun &amp; Add Note to Proceed</>
                  ) : (
                    <><CheckCircle2 className="w-4 h-4 text-cyan-200" /> Lock Master Baseline{isScheduleOverrun ? ` (+${overrunDays}d Noted)` : ' & Release Order'}</>
                  )
                ) : isScheduleOverrun && (!overrunAcknowledged || (!overrunNote.trim() && !reason.trim())) ? (
                  <><AlertTriangle className="w-4 h-4 text-amber-500" /> Acknowledge +{overrunDays}d Overrun &amp; Add Note to Proceed</>
                ) : (
                  <><RefreshCw className="w-4 h-4 text-cyan-200" /> Save Master Re-Baseline Rev {nextRevNum}{isScheduleOverrun ? ` (+${overrunDays}d Noted)` : ''}</>
                )}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};

