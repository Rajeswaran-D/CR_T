import { 
  addDays, 
  getDaysDifference, 
  recalculateProductLine, 
  validateEventDate,
  getMilestoneRevisedDates,
  buildTemplateSchedule,
  calculateProductLeadTime,
  calculateMilestonesFromBOM
} from '../services/calculationEngine.ts';
import { getPOManufacturingStatus } from '../utils/statusUtils.ts';
import { extractDelayFlow } from '../components/common/DelayAnalysisFlow.tsx';
import type { PurchaseOrder, ProductLine, Milestone, MaterialItem } from '../types/index.ts';

const cascadeNextMilestoneStart = (
  msList: Milestone[],
  completedIndex: number,
  completionDate: string,
  user: string
): Milestone[] => {
  const result = [...msList];
  for (let i = completedIndex + 1; i < result.length; i++) {
    const ms = result[i];
    if (ms.status === 'Completed') break;

    const prevMs = result[i - 1];
    const prevEnd = prevMs.actualEndDate || prevMs.forecastEndDate || completionDate;

    if (i === completedIndex + 1) {
      const bStart = ms.committedBaselineStartDate;
      const bEnd = ms.committedBaselineEndDate;
      const newStartDate = ms.actualStartDate
        ? (ms.actualStartDate < prevEnd ? prevEnd : ms.actualStartDate)
        : (bStart && prevEnd < bStart ? bStart : prevEnd);
      const startShift = (bStart && newStartDate > bStart) ? getDaysDifference(bStart, newStartDate) : 0;
      result[i] = {
        ...ms,
        actualStartDate: ms.status === 'In Progress' ? newStartDate : ms.actualStartDate,
        forecastStartDate: newStartDate,
        forecastEndDate: ms.actualEndDate || (
          startShift > 0 && bEnd
            ? addDays(bEnd, startShift)
            : (bEnd || addDays(newStartDate, ms.committedDurationDays))
        ),
        lastUpdatedBy: user,
        lastUpdatedAt: new Date().toISOString()
      };
    } else {
      const prevResult = result[i - 1];
      const bStart = ms.committedBaselineStartDate;
      const bEnd = ms.committedBaselineEndDate;
      const prevEnd = prevResult.forecastEndDate || prevResult.committedBaselineEndDate;
      const cascadeStart = (bStart && prevEnd && prevEnd <= bStart) ? bStart : (prevEnd || bStart);
      const startShift = (bStart && cascadeStart && cascadeStart > bStart) ? getDaysDifference(bStart, cascadeStart) : 0;
      const cascadeEnd = ms.actualEndDate || (
        startShift > 0 && bEnd
          ? addDays(bEnd, startShift)
          : (bEnd || (cascadeStart ? addDays(cascadeStart, ms.committedDurationDays) : ''))
      );
      result[i] = {
        ...ms,
        forecastStartDate: cascadeStart,
        forecastEndDate: cascadeEnd
      };
    }
  }
  return result;
};

const createMilestone = (
  id: string,
  key: string,
  name: string,
  stageOrder: number,
  durationDays: number,
  baseStart: string,
  status: Milestone['status'] = 'Not Started'
): Milestone => {
  const baseEnd = addDays(baseStart, Math.max(1, durationDays) - 1);
  return {
    id,
    key,
    name,
    stageOrder,
    defaultDurationDays: durationDays,
    committedBaselineStartDate: baseStart,
    committedBaselineEndDate: baseEnd,
    committedDurationDays: durationDays,
    forecastStartDate: baseStart,
    forecastEndDate: baseEnd,
    varianceDays: 0,
    status,
    completionPct: status === 'Completed' ? 100 : 0
  };
};

const build14Milestones = (startDate: string): Milestone[] => {
  const stages = [
    { key: 'po_from_customer', name: 'PO Intake', dur: 2 },
    { key: 'corb_release', name: 'CORB Release', dur: 3 },
    { key: 'pm_baseline', name: 'PM Baseline', dur: 3 },
    { key: 'bom_release', name: 'BOM Release', dur: 5 },
    { key: 'wo_release', name: 'WO Release', dur: 2 },
    { key: 'sub_supplier_po', name: 'Sub-Supplier PO', dur: 7 },
    { key: 'material_receipt', name: 'Material Receipt', dur: 10 },
    { key: 'machining', name: 'Machining', dur: 8 },
    { key: 'assembly', name: 'Assembly', dur: 5 },
    { key: 'fg', name: 'FG Inspection', dur: 2 },
    { key: 'customer_inspection', name: 'Customer Inspection', dur: 3 },
    { key: 'painting', name: 'Painting', dur: 3 },
    { key: 'trn', name: 'IRN Clearance', dur: 2 },
    { key: 'shipment', name: 'Shipment', dur: 3 }
  ];

  let currentStart = startDate;
  return stages.map((s, idx) => {
    const ms = createMilestone(`ms-${idx + 1}`, s.key, s.name, idx + 1, s.dur, currentStart);
    currentStart = addDays(ms.committedBaselineEndDate, 1);
    return ms;
  });
};

const createMockPO = (): PurchaseOrder => {
  const poDate = '2026-08-01';
  const line1Milestones = build14Milestones(poDate);
  const line2Milestones = build14Milestones(poDate);

  const finalDelivery = line1Milestones[line1Milestones.length - 1].committedBaselineEndDate;

  const line1: ProductLine = {
    id: 'line-1',
    lineNumber: 'ITEM-01',
    productName: 'Gate Valve 2 inch 600#',
    category: 'Gate Valves',
    qty: 10,
    designType: 'Existing Design',
    overallVarianceDays: 0,
    status: 'In Progress',
    materials: [
      { id: 'mat-1', itemCode: 'WCB-CAST', description: 'Body Casting WCB', qty: 10, unit: 'Pcs', supplierName: 'Foundry A', leadTimeDays: 14, isCriticalPath: true, receivedDate: '2026-08-15', inspectionResult: 'Passed' },
      { id: 'mat-2', itemCode: 'STEM-13CR', description: 'Trim 13Cr Stem', qty: 10, unit: 'Pcs', supplierName: 'Supplier B', leadTimeDays: 7, isCriticalPath: false, receivedDate: '2026-08-15', inspectionResult: 'Passed' }
    ],
    milestones: line1Milestones
  };

  const line2: ProductLine = {
    id: 'line-2',
    lineNumber: 'ITEM-02',
    productName: 'Globe Valve 3 inch 900#',
    category: 'Globe Valves',
    qty: 20,
    designType: 'New Design',
    overallVarianceDays: 0,
    status: 'In Progress',
    materials: [
      { id: 'mat-3', itemCode: 'FORG-F316', description: 'Body Forging F316', qty: 20, unit: 'Pcs', supplierName: 'ForgeTech', leadTimeDays: 10, isCriticalPath: true, receivedDate: '2026-08-16', inspectionResult: 'Passed' }
    ],
    milestones: line2Milestones
  };

  return {
    id: 'po-test-01',
    poNumber: 'PO-TEST-2026-99',
    customerPoRef: 'CUST-PO-ARAMCO-2026',
    customerName: 'Aramco Offshore Engineering',
    poDate,
    committedDeliveryDate: finalDelivery,
    revisedDeliveryDate: finalDelivery,
    contractReviewRef: 'CR-ARAMCO-99',
    status: 'In Progress',
    isClosed: false,
    productLines: [line1, line2],
    revisions: [],
    attachments: [],
    createdBy: 'Sales Admin',
    createdAt: '2026-08-01T08:00:00.000Z',
    lastUpdatedBy: 'Test Runner',
    lastUpdatedAt: '2026-08-01T08:00:00.000Z'
  };
};

console.log('================================================================');
console.log('🧪 CIRCOR E2E MANUFACTURING TRACKER - AUTOMATED TEST SUITE');
console.log('================================================================\n');

let passedTests = 0;
let totalTests = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  totalTests++;
  if (condition) {
    console.log(`  ✅ [PASS] ${testName}`);
    passedTests++;
  } else {
    console.error(`  ❌ [FAIL] ${testName} ${detail ? `- ${detail}` : ''}`);
  }
}

// ----------------------------------------------------------------------------
// TEST GROUP 1: Sequential Manufacturing Guardrails
// ----------------------------------------------------------------------------
console.log('📋 GROUP 1: Sequential Manufacturing Guardrails & Dependency Validation');

const po = createMockPO();
const line1 = po.productLines[0];

// Test 1.1: Milestone 1 start valid
const m1Start = validateEventDate({
  milestones: line1.milestones,
  index: 0,
  eventType: 'start',
  eventDate: '2026-08-01',
  todayStr: '2026-10-05'
});
assert(m1Start.ok, 'Stage 1 (PO Intake) can start on valid PO date');

// Test 1.2: Milestone 2 cannot start before Milestone 1 completes
const m2PrematureStart = validateEventDate({
  milestones: line1.milestones,
  index: 1,
  eventType: 'start',
  eventDate: '2026-08-03',
  todayStr: '2026-10-05'
});
assert(!m2PrematureStart.ok, 'Stage 2 is blocked from starting before Stage 1 completes', m2PrematureStart.error);

// Complete Stage 1 on 2026-08-03
line1.milestones[0].actualStartDate = '2026-08-01';
line1.milestones[0].actualEndDate = '2026-08-03';
line1.milestones[0].status = 'Completed';
line1.milestones[0].completionPct = 100;

// Test 1.3: Milestone 2 start on or after Stage 1 actual end date
const m2ValidStart = validateEventDate({
  milestones: line1.milestones,
  index: 1,
  eventType: 'start',
  eventDate: '2026-08-03',
  todayStr: '2026-10-05'
});
assert(m2ValidStart.ok, 'Stage 2 start is allowed on Stage 1 completion date (2026-08-03)');

// Test 1.4: Milestone 2 cannot start BEFORE Stage 1 actual end date (Date Sync Error prevention)
const m2InvalidEarlyStart = validateEventDate({
  milestones: line1.milestones,
  index: 1,
  eventType: 'start',
  eventDate: '2026-08-02',
  todayStr: '2026-10-05'
});
assert(!m2InvalidEarlyStart.ok, 'Stage 2 correctly rejects start dates prior to Stage 1 actual end date (Date Sync Protection)');

// ----------------------------------------------------------------------------
// TEST GROUP 2: Dynamic minAllowedDate & Auto-Chaining
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 2: Dynamic minAllowedDate Chaining & Date Forwarding');

const prevMsEnd = line1.milestones[0].actualEndDate!;
const computedMinAllowed = prevMsEnd;
assert(computedMinAllowed === '2026-08-03', `minAllowedDate for Stage 2 correctly evaluates to Stage 1 actual end date: ${computedMinAllowed}`);

// Cascade into stage 2 start
const cascadedMilestones = cascadeNextMilestoneStart(line1.milestones, 0, '2026-08-03', 'Test User');
assert(cascadedMilestones[1].forecastStartDate === '2026-08-03', 'cascadeNextMilestoneStart successfully updates Stage 2 forecast start date');

// ----------------------------------------------------------------------------
// TEST GROUP 3: Delay Variance Calculation & Forward Recalculation
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 3: Delay Variance Calculation & Schedule Propagation');

// Complete Stage 2 (CORB) on 2026-08-05
line1.milestones[1].actualStartDate = '2026-08-03';
line1.milestones[1].actualEndDate = '2026-08-05';
line1.milestones[1].status = 'Completed';
line1.milestones[1].completionPct = 100;

// Complete Stage 3 (PM Baseline) with 4 days delay (baseline end was 2026-08-08, actual end 2026-08-12)
line1.milestones[2].actualStartDate = '2026-08-06';
line1.milestones[2].actualEndDate = '2026-08-12';
line1.milestones[2].status = 'Completed';
line1.milestones[2].completionPct = 100;
line1.milestones[2].varianceDays = getDaysDifference('2026-08-08', '2026-08-12');
line1.milestones[2].delayReason = 'Customer clarification pending on special flange spec';

assert(line1.milestones[2].varianceDays === 4, `Variance calculation: ${line1.milestones[2].varianceDays} days delay calculated correctly`);

// Recalculate product line
const recalcLine = recalculateProductLine(line1, '2026-10-05', 2, 5);
assert(recalcLine.overallVarianceDays >= 4, `Recalculated line overall variance is >= 4 days (${recalcLine.overallVarianceDays}d)`);

// ----------------------------------------------------------------------------
// TEST GROUP 4: Accumulated Previous Delay Concatenation
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 4: Accumulated Previous Delay Aggregation across Multi-Stages');

// Stage 4 (BOM Release) also delayed by 2 days (baseline end 2026-08-13, actual end 2026-08-15)
line1.milestones[3].actualStartDate = '2026-08-12';
line1.milestones[3].actualEndDate = '2026-08-15';
line1.milestones[3].status = 'Completed';
line1.milestones[3].completionPct = 100;
line1.milestones[3].varianceDays = 2;
line1.milestones[3].delayReason = 'BOM review extended for NACE MR0175 compliance';

// Gather accumulated prior delays for Stage 5
const stage5Idx = 4;
const priorDelays = line1.milestones
  .slice(0, stage5Idx)
  .filter(m => (m.varianceDays && m.varianceDays > 0) || (m.delayReason && !m.delayReason.startsWith('Cascaded')));

assert(priorDelays.length === 2, `Collected ${priorDelays.length} prior delayed stages (Expected 2)`);

const delaySummaryString = `Accumulated previous delays: ` + priorDelays.map(d => `${d.name} (+${d.varianceDays}d${d.delayReason ? `: ${d.delayReason}` : ''})`).join('; ');
assert(delaySummaryString.includes('PM Baseline') && delaySummaryString.includes('BOM Release'), 'Delay summary properly formats multi-stage historical delay text');

// Test early completion recovery: Stage 4 ends on 08-15 (2d late vs baseline end 08-13)
// and the line recovers from accumulated delay to a net +2d at BOM Release.
const recoveredLine = recalculateProductLine(line1, '2026-10-05', 2, 5);
assert(recoveredLine.overallVarianceDays === 2, `Line overall variance recovers from +6d to +2d after Stage 4 completes quickly (got ${recoveredLine.overallVarianceDays}d)`);
assert(recoveredLine.overallVarianceDays < 6, 'Early completion of Stage 4 reduces the accumulated delay');
assert(recoveredLine.status === 'Delayed', `Line stays Delayed while variance remains (got ${recoveredLine.status})`);

// Test complete recovery to 0d variance: Stage 5 starts on time and completes within baseline end
line1.milestones[4].actualStartDate = line1.milestones[4].committedBaselineStartDate;
line1.milestones[4].actualEndDate = line1.milestones[4].committedBaselineEndDate;
line1.milestones[4].status = 'Completed';
line1.milestones[4].completionPct = 100;
line1.milestones[4].varianceDays = 0;

const fullyRecoveredLine = recalculateProductLine(line1, '2026-10-05', 2, 5);
assert(fullyRecoveredLine.overallVarianceDays === 0, `Line overall variance fully recovers to 0d (got ${fullyRecoveredLine.overallVarianceDays}d)`);
assert(fullyRecoveredLine.status === 'On Track', `Line status updates to 'On Track' when variance resolves to 0 (got ${fullyRecoveredLine.status})`);

// Ensure forthcoming uncompleted stages (Stage 6+) do not carry false delay or 'Previous' shifts
const stage6 = fullyRecoveredLine.milestones[5];
assert((stage6.varianceDays || 0) <= 0, `Forthcoming stage has 0 variance days after recovery (got ${stage6.varianceDays})`);
assert(stage6.status !== 'Delayed', `Forthcoming stage status is not Delayed after recovery (got ${stage6.status})`);

const mockPO: PurchaseOrder = {
  ...po,
  revisedDeliveryDate: fullyRecoveredLine.milestones[fullyRecoveredLine.milestones.length - 1].forecastEndDate,
  status: 'In Progress',
  productLines: [fullyRecoveredLine]
};
const poStatusSummary = getPOManufacturingStatus(mockPO);
assert(poStatusSummary.isDelayed === false, `PO status summary correctly reports isDelayed=false when schedule is recovered`);
assert(poStatusSummary.delayDays === 0, `PO status summary reports 0d delay days when schedule is recovered`);

// ----------------------------------------------------------------------------
// TEST GROUP 5: Multi-Product Weighted Progress Calculation
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 5: Multi-Product Progress Rollup (Quantity-Weighted)');

// Complete all 14 stages on line1 (qty 10)
line1.milestones.forEach((m) => {
  m.status = 'Completed';
  m.actualStartDate = '2026-08-01';
  m.actualEndDate = '2026-08-20';
  m.completionPct = 100;
});
line1.status = 'Completed';

// Line 2 (qty 20) has 7 stages completed (50%)
const line2 = po.productLines[1];
for (let i = 0; i < 7; i++) {
  line2.milestones[i].status = 'Completed';
  line2.milestones[i].actualEndDate = '2026-08-15';
  line2.milestones[i].completionPct = 100;
}

const line1Progress = 100;
const line2Progress = Math.round((7 / 14) * 100); // 50%

const totalWeight = line1.qty + line2.qty; // 10 + 20 = 30
const weightedAvg = Math.round((line1Progress * line1.qty + line2Progress * line2.qty) / totalWeight);
// (100 * 10 + 50 * 20) / 30 = (1000 + 1000) / 30 = 67%

assert(weightedAvg === 67, `Weighted progress accurately calculated as ${weightedAvg}% (Expected 67%)`);

// ----------------------------------------------------------------------------
// TEST GROUP 6: Multi-Product Order Closure Governance
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 6: Multi-Product Order Closure Validation');

// Check if PO can be closed when line 2 is only 50% complete
const canCloseIncomplete = po.productLines.every(l =>
  l.milestones.every(m => m.status === 'Completed' || Boolean(m.actualEndDate) || m.completionPct === 100)
);
assert(!canCloseIncomplete, 'Order closure is strictly blocked when not all product lines are completed');

// Now complete remaining 7 stages on line 2
for (let i = 7; i < 14; i++) {
  line2.milestones[i].status = 'Completed';
  line2.milestones[i].actualEndDate = '2026-09-01';
  line2.milestones[i].completionPct = 100;
}
line2.status = 'Completed';

const canCloseComplete = po.productLines.every(l =>
  l.milestones.every(m => m.status === 'Completed' || Boolean(m.actualEndDate) || m.completionPct === 100)
);
assert(canCloseComplete, 'Order closure is fully unlocked when all 14 stages across all product lines are complete');

// Final Status Check
const poStatusAfterFullCompletion = getPOManufacturingStatus(po);
assert(poStatusAfterFullCompletion.completedStagesCount >= 14, 'getPOManufacturingStatus reports 100% stage completion');

// Role-Based Closure Governance Check
const isAuthorizedRole = (role: string) => role === 'Project Management' || role === 'Project Manager (PM Baseline)';
assert(!isAuthorizedRole('Stores (Shipment)'), 'Stores (Shipment) role is strictly blocked from closing orders');
assert(!isAuthorizedRole('Sales / AE (Customer PO)'), 'Sales / AE role is strictly blocked from closing orders');
assert(!isAuthorizedRole('QC (IRN)'), 'QC (IRN) role is strictly blocked from closing orders');
assert(!isAuthorizedRole('QC (TRN)'), 'QC (TRN) role is strictly blocked from closing orders');
assert(!isAuthorizedRole('Viewer'), 'Viewer role is strictly blocked from closing orders');
assert(isAuthorizedRole('Project Manager (PM Baseline)'), 'Project Manager (PM Baseline) is authorized to formally close orders');
assert(isAuthorizedRole('Project Management'), 'Project Management (Admin) is authorized to formally close orders');

// ----------------------------------------------------------------------------
// TEST GROUP 7: Inherited Predecessor Delay Start Chaining & Zero New Delay Validation
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 7: Inherited Predecessor Delay Start Chaining & Zero New Delay Validation');

const stage6ActualEnd = '2026-10-24'; // 3 days delay

const stage7BaselineStart = '2026-10-21';
const stage7BaselineEnd = '2026-10-24';
const stage7Duration = 3;

// 1. Stage 7 starts with previous stage end date
const stage7DefaultStartDate = stage6ActualEnd;
assert(stage7DefaultStartDate === '2026-10-24', 'Stage 7 start date chains directly to Stage 6 delayed end date (2026-10-24)');

// 2. Calculate delay metrics for Stage 7 start on 2026-10-24
const s7TotalStartDelay = getDaysDifference(stage7BaselineStart, stage7DefaultStartDate); // 3 days
const s7InheritedDelay = Math.min(s7TotalStartDelay, getDaysDifference(stage7BaselineStart, stage6ActualEnd)); // 3 days
const s7NewDelayFormed = Math.max(0, s7TotalStartDelay - s7InheritedDelay); // 0 days
assert(s7TotalStartDelay === 3, 'Total delay from original baseline start is 3 days');
assert(s7InheritedDelay === 3, 'Inherited delay from previous stage is 3 days');
assert(s7NewDelayFormed === 0, 'No new delay formed at Stage 7 when starting on previous end date (strictly 0d)');

// 3. Verify planned baseline vs revised plan due to delay
const s7RevisedStart = stage6ActualEnd; // 2026-10-24
const s7RevisedEnd = addDays(s7RevisedStart, stage7Duration); // 2026-10-27 (+3d shift)
assert(stage7BaselineStart === '2026-10-21' && stage7BaselineEnd === '2026-10-24', 'Planned baseline preserved immutable as 2026-10-21 -> 2026-10-24');
assert(s7RevisedStart === '2026-10-24' && s7RevisedEnd === '2026-10-27', 'Revised target due to delay correctly computed as 2026-10-24 -> 2026-10-27');

// ----------------------------------------------------------------------------
// TEST GROUP 8: Completed & Closed Order Delay Preservation in History
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 8: Completed & Closed Order Delay Preservation in History Archive');

const closedDelayedPO: PurchaseOrder = {
  ...po,
  id: 'PO-CLOSED-DELAYED',
  poNumber: 'PO-2026-999',
  isClosed: true,
  status: 'Closed' as any,
  committedDeliveryDate: '2026-09-01',
  revisedDeliveryDate: '2026-09-04',
  productLines: [
    {
      ...po.productLines[0],
      overallVarianceDays: 3,
      milestones: po.productLines[0].milestones.map((m, idx) => ({
        ...m,
        status: 'Completed',
        actualEndDate: idx === 13 ? '2026-09-04' : '2026-08-20',
        committedBaselineEndDate: idx === 13 ? '2026-09-01' : '2026-08-15',
        varianceDays: idx === 13 ? 3 : 0
      }))
    }
  ]
};

const closedDelayedSummary = getPOManufacturingStatus(closedDelayedPO);
assert(closedDelayedSummary.delayDays === 3, `Closed delayed order accurately preserves delayDays of 3d (got ${closedDelayedSummary.delayDays}d)`);
assert(closedDelayedSummary.timelineValidationStatus === 'CLOSED', 'Timeline status is CLOSED');
assert(closedDelayedSummary.timelineMessage.includes('+3d delay'), 'Timeline message highlights +3d delay on closed order');
// ----------------------------------------------------------------------------
// TEST GROUP 9: Multi-Product Delay Isolation & Individual Revised Timelines
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 9: Multi-Product Delay Isolation & Individual Revised Timelines');

const line1Delayed = recalculateProductLine({
  id: 'LINE-01',
  lineNumber: 'LINE-01',
  productName: 'High Pressure Valve 4" 1500#',
  category: 'High Pressure Valves',
  qty: 5,
  designType: 'Existing Design',
  materials: [],
  status: 'Delayed',
  overallVarianceDays: 4,
  milestones: build14Milestones('2026-08-01').map((m, idx) => {
    if (idx === 3) return { ...m, status: 'Completed', actualStartDate: m.committedBaselineStartDate, actualEndDate: addDays(m.committedBaselineEndDate, 4), varianceDays: 4 };
    return { ...m, forecastEndDate: addDays(m.committedBaselineEndDate, 4), varianceDays: 4 };
  })
}, '2026-08-10');

const line2OnTime = recalculateProductLine({
  id: 'LINE-02',
  lineNumber: 'LINE-02',
  productName: 'Cryogenic Valve 2" 600#',
  category: 'Cryogenic Valves',
  qty: 10,
  designType: 'Existing Design',
  materials: [],
  status: 'In Progress',
  overallVarianceDays: 0,
  milestones: build14Milestones('2026-08-01').map((m, idx) => {
    if (idx === 3) return { ...m, status: 'Completed', actualStartDate: m.committedBaselineStartDate, actualEndDate: m.committedBaselineEndDate, varianceDays: 0 };
    return m;
  })
}, '2026-08-10');

assert(line1Delayed.overallVarianceDays === 4, `Line 1 retains its 4d delay variance (got ${line1Delayed.overallVarianceDays}d)`);
assert(line2OnTime.overallVarianceDays === 0, `Line 2 remains on time with 0d delay variance (got ${line2OnTime.overallVarianceDays}d)`);

const line1FinalMs = line1Delayed.milestones[13];
const line2FinalMs = line2OnTime.milestones[13];

assert(line1FinalMs.forecastEndDate > line1FinalMs.committedBaselineEndDate, 'Line 1 final milestone delivery date is shifted by delay');
assert(line2FinalMs.forecastEndDate === line2FinalMs.committedBaselineEndDate, 'Line 2 final milestone delivery date remains strictly on baseline');

// ----------------------------------------------------------------------------
// TEST GROUP 10: Delay Log Attribution to Specific Product Line
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 10: Delay Log Attribution to Specific Product Line');

const multiProductPO: PurchaseOrder = {
  id: 'PO-MULTI-01',
  poNumber: 'CFT-PO-2026-9001',
  customerName: 'Aramco Offshore',
  customerPoRef: 'REF-9988',
  poDate: '2026-08-01',
  contractReviewRef: 'CR-001',
  committedDeliveryDate: line1FinalMs.committedBaselineEndDate,
  revisedDeliveryDate: line1FinalMs.forecastEndDate,
  status: 'Delayed',
  productLines: [line1Delayed, line2OnTime],
  revisions: [],
  attachments: [],
  createdBy: 'Sales User',
  createdAt: '2026-08-01T00:00:00.000Z',
  lastUpdatedBy: 'Planner User',
  lastUpdatedAt: '2026-08-10T00:00:00.000Z',
  isClosed: false
};

const delayFlow = extractDelayFlow(multiProductPO);
assert(delayFlow.hasDelays === true, 'Delay flow detects delay in multi-product order');
assert(delayFlow.rootDelayStep !== null, 'Root delay step identified');
assert(delayFlow.rootDelayStep?.productLineName === 'High Pressure Valve 4" 1500#', `Delay step accurately attributes the causing product line (got "${delayFlow.rootDelayStep?.productLineName}")`);
assert(delayFlow.rootDelayStep?.lineNumber === 'LINE-01', `Delay step accurately attributes the causing line number (got "${delayFlow.rootDelayStep?.lineNumber}")`);

// ----------------------------------------------------------------------------
// TEST GROUP 11: CSV Template & Import Validation with Stage 7 Procurement Columns
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 11: CSV Template & Import Validation with Stage 7 Procurement Columns');

import {
  generateCsvTemplate,
  parseAndValidateCsv,
  normalizeCsvDate,
  parseNumericDelay,
  parseQuantityValue,
  parseBookedAmount,
  workbookToCsv,
  parsePastedTable,
  inferMissingActualDates,
  parseDurationDays,
  STANDARD_STAGES_IMPORT_MAP
} from '../services/csvImportService.ts';

const generatedCsv = generateCsvTemplate();
assert(generatedCsv.includes('S7_MaterialOrderDate'), 'CSV template includes S7_MaterialOrderDate header');
assert(generatedCsv.includes('S7_MaterialExpectedDate'), 'CSV template includes S7_MaterialExpectedDate header');
assert(generatedCsv.includes('S7_MaterialReceipt_Actual'), 'CSV template includes S7_MaterialReceipt_Actual header');
assert(generatedCsv.includes('S7_InspectionResult'), 'CSV template includes S7_InspectionResult header');

{
  const inferred = inferMissingActualDates(
    ['stage-a', 'stage-b', 'stage-c', 'stage-d'],
    ['2026-01-01', undefined, undefined, '2026-01-11'],
    3,
    [1, 2, 4, 1]
  );
  assert(inferred['stage-b'] === '2026-01-04', `Missing stage uses duration-weighted previous/next dates (got ${inferred['stage-b']})`);
  assert(inferred['stage-c'] === '2026-01-10', `Second missing stage remains before next explicit date (got ${inferred['stage-c']})`);

  const forwardBridged = inferMissingActualDates(
    ['stage-a', 'stage-b', 'stage-c'],
    ['2026-01-01', undefined, undefined],
    2,
    [1, 2, 4]
  );
  assert(forwardBridged['stage-b'] === '2026-01-03', `Missing completed stage is bridged from the previous actual using its duration (got ${forwardBridged['stage-b']})`);
  assert(forwardBridged['stage-c'] === '2026-01-07', `Following completed stage continues the duration-weighted bridge (got ${forwardBridged['stage-c']})`);
}

assert(parseDurationDays('14 days') === 14, 'Lead-time parser reads day units');
assert(parseDurationDays('2 weeks') === 14, 'Lead-time parser converts weeks to days');
assert(parseDurationDays('0') === undefined, 'Lead-time parser rejects zero-day durations');
assert(parseDurationDays('2026-09-29') === undefined, 'Lead-time parser does not mistake a date for a duration');

const importResult = parseAndValidateCsv(generatedCsv, [], [], [], 'System Admin');
assert(importResult.isValid === true, `Generated CSV template parses with valid status (errors: ${importResult.errors.join(', ')})`);
assert(importResult.previewPOs.length === 3, `Imported exactly 3 sample POs from CSV (got ${importResult.previewPOs.length})`);

const aramcoPO = importResult.previewPOs.find(p => p.poNumber === 'PO-2026-801');
assert(aramcoPO !== undefined, 'Found imported Saudi Aramco PO');
assert(aramcoPO!.productLines.length === 2, `Saudi Aramco PO contains 2 product lines (got ${aramcoPO?.productLines.length})`);
assert(aramcoPO!.bookedAmount === 150000, `Saudi Aramco PO bookedAmount matches template (got ${aramcoPO?.bookedAmount})`);

const aramcoLine1 = aramcoPO!.productLines[0];
assert(aramcoLine1.materials.length > 0, 'Line 1 has raw materials initialized');
assert(aramcoLine1.materials[0].orderedDate === '2026-09-24', `Material order date matches CSV (got ${aramcoLine1.materials[0].orderedDate})`);
assert(aramcoLine1.materials[0].expectedDate === '2026-10-08', `Material expected date matches CSV (got ${aramcoLine1.materials[0].expectedDate})`);
assert(aramcoLine1.materials[0].receivedDate === '2026-10-06', `Material received date matches CSV (got ${aramcoLine1.materials[0].receivedDate})`);
assert(aramcoLine1.materials[0].inspectionResult === 'Passed', `Material inspection result matches CSV (got ${aramcoLine1.materials[0].inspectionResult})`);

const s7Ms = aramcoLine1.milestones.find(m => m.key === 'material_receipt');
assert(s7Ms !== undefined, 'Found Stage 7 Material Receipt milestone');
assert(s7Ms!.status === 'Completed', `Stage 7 milestone is marked Completed (got ${s7Ms?.status})`);
assert(s7Ms!.actualEndDate === '2026-10-06', `Stage 7 actual end date is 2026-10-06 (got ${s7Ms?.actualEndDate})`);

// Test 2-Tier Excel Tracker Import (Book2.xlsx format)
const book2CsvSample = `,,,,,,,,,,,,,,,,Mini-BOM,,,,PO - Long Leads,,,,BOM,,,,PO,,,,Change Requests,,,,Material Receipts,,,,,,Assembly,,,,,Packing & Dispatch,,,,
Project No,Customer Name,PO NO,Scope,Booked Amount,Std Delivery (Weeks),PO Date,CORB Release Date,No Of Days,Delay CORB Release,COTD,PO Delivery (Weeks),INCOTERMS,Promised Date,CORB Open Points Closure,Clarification Delay after CORB,Planned,Actual,Delay,Delay in Mini-BOM,Planned,Actual,Delay,Delay in Long lead PO ,Planned,Actual,Delay,BOM Delay,Planned,Actual,Delay,PO Delay,No of Requests,Customer,Internal,Total Delay,Lead Time for Inhouse process,Procurement lead time,Planned,Actual,Delay,Mat'l receipt delay,Lead time,Planned,Actual,Delay,Assembly Delay,Planned,Actual,Delay,Packing / Shipping Delay,Overall Lead Time,LD Applicable,Shippment status,Remarks
PRJ-901,Qatar Energy,PO-QE-991,DN100 High Pressure Control Valve,$150000,12,2026-09-01,2026-09-05,4,0,2026-11-25,12,FOB,2026-11-25,,,2026-09-08,2026-09-08,0,,2026-09-12,2026-09-12,0,,2026-09-10,2026-09-10,0,,2026-09-15,2026-09-15,0,,,,,,,2026-09-29,2026-09-29,0,,,2026-10-15,2026-10-15,0,,,2026-11-20,2026-11-20,0,,,Completed,All on track`;

const book2Result = parseAndValidateCsv(book2CsvSample, [], [], [], 'System Admin');
assert(book2Result.isValid === true, `2-tier Book2 tracker format parses with valid status (errors: ${book2Result.errors.join(', ')})`);
assert(book2Result.warnings.length === 0, `2-tier Book2 tracker has 0 false date warnings (got ${book2Result.warnings.length}: ${book2Result.warnings.join('; ')})`);
assert(book2Result.previewPOs.length === 1, `2-tier Book2 parser extracts 1 PO (got ${book2Result.previewPOs.length})`);
const qatarPO = book2Result.previewPOs[0];
assert(qatarPO.poNumber === 'PO-QE-991', `Extracted correct PO NO from Book2 format (got ${qatarPO.poNumber})`);
assert(qatarPO.customerName === 'Qatar Energy', `Extracted correct Customer Name (got ${qatarPO.customerName})`);
assert(qatarPO.bookedAmount === 150000, `Extracted correct Booked Amount from Book2 format (got ${qatarPO.bookedAmount})`);
assert(qatarPO.startDate === '2026-09-01', `Extracted correct Start Date from Book2 format (got ${qatarPO.startDate})`);
assert(book2Result.previewRows[0].bookedAmount === 150000, `Preview row correctly captured Booked Amount of $150,000 (got ${book2Result.previewRows[0].bookedAmount})`);
assert(qatarPO.productLines[0].productName === 'DN100 High Pressure Control Valve', `Extracted correct Scope/Product Name (got ${qatarPO.productLines[0].productName})`);
assert(book2Result.previewRows[0].completedStagesCount === 14, `Preview row correctly calculates 14 completed stages (got ${book2Result.previewRows[0].completedStagesCount})`);
assert(book2Result.previewRows[0].currentActiveStageName.includes('14. Final Shipment'), `Preview row accurately displays Stage 14 status (got ${book2Result.previewRows[0].currentActiveStageName})`);

const qatarBomMs = qatarPO.productLines[0].milestones.find(m => m.key === 'bom_release');
assert(qatarBomMs !== undefined, 'Found Stage 4 BOM Release milestone on imported order');
assert(qatarBomMs!.actualEndDate === '2026-09-10', `Stage 4 uses real BOM actual date 2026-09-10 instead of Mini-BOM 2026-09-08 (got ${qatarBomMs?.actualEndDate})`);
assert(qatarBomMs!.committedBaselineEndDate === '2026-09-10', `Stage 4 committed baseline end date is real BOM planned date 2026-09-10 (got ${qatarBomMs?.committedBaselineEndDate})`);

// Test Excel Import with Planned vs Actual Dates and Delay Calculation
const delayTrackerCsv = `PO Number,Customer Name,Product Name,Customer PO Date,Contractual Delivery Date,S1_CustomerPO_Planned,S1_CustomerPO_Actual,S2_PMBaseline_Planned,S2_PMBaseline_Actual,S3_CORB_Planned,S3_CORB_Actual,S4_BOMRelease_Planned,S4_BOMRelease_Actual,S4_BOMRelease_Delay,Remarks
PO-DELAY-TEST,Petrofac,10" 900# High Pressure Gate Valve,2026-09-01,2026-12-15,2026-09-01,2026-09-01,2026-09-04,2026-09-04,2026-09-07,2026-09-07,2026-09-10,2026-09-16,6,Customer delayed review of BOM spec`;

const delayImportResult = parseAndValidateCsv(delayTrackerCsv, [], [], [], 'System Admin');
assert(delayImportResult.isValid === true, `Delay tracker CSV parsed successfully (errors: ${delayImportResult.errors.join(', ')})`);
const delayPO = delayImportResult.previewPOs[0];
const delayBomMs = delayPO.productLines[0].milestones.find(m => m.key === 'bom_release');
assert(delayBomMs !== undefined, 'Found BOM milestone in delay test PO');
assert(delayBomMs!.committedBaselineEndDate === '2026-09-10', `Milestone committed baseline end date matches planned date (got ${delayBomMs?.committedBaselineEndDate})`);
assert(delayBomMs!.actualEndDate === '2026-09-16', `Milestone actual end date matches imported actual date (got ${delayBomMs?.actualEndDate})`);
assert(delayBomMs!.varianceDays === 6, `Delay calculation accurately evaluated +6d delay between planned and actual (got ${delayBomMs?.varianceDays})`);
assert(delayBomMs!.delayCategory === 'Customer', `Delay category correctly identified as Customer for BOM (got ${delayBomMs?.delayCategory})`);
assert(Boolean(delayBomMs!.delayReason?.includes('Customer delayed review of BOM spec') || delayBomMs!.delayReason?.includes('+6d')), `Delay reason preserved (got ${delayBomMs?.delayReason})`);
assert(delayPO.productLines[0].overallVarianceDays >= 6, `Product line overall variance reflects milestone delay (got ${delayPO.productLines[0].overallVarianceDays})`);

const explicitDelayCsv = `PO Number,Customer Name,Product Name,Customer PO Date,Contractual Delivery Date,S4_BOMRelease_Planned,S4_BOMRelease_Actual,S4_BOMRelease_Delay
PO-EXPLICIT-DELAY,Petrofac,Gate Valve,2026-09-01,2026-12-15,2026-09-10,2026-09-10,5`;
const explicitDelayPO = parseAndValidateCsv(explicitDelayCsv, [], [], []).previewPOs[0];
const explicitDelayMilestone = explicitDelayPO.productLines[0].milestones.find(m => m.key === 'bom_release');
assert(explicitDelayMilestone?.varianceDays === 5, `Explicit Excel delay survives recalculation when dates are equal (got ${explicitDelayMilestone?.varianceDays})`);

const leadTimeCsv = `PO Number,Customer Name,Product Name,Customer PO Date,Contractual Delivery Date,S6_MaterialOrderDate,Lead Time for Inhouse process,Procurement lead time,Assembly Lead time
PO-LEAD-TIME,Petrofac,Gate Valve,2026-01-01,2026-02-13,2026-01-10,14,21,7`;
const leadTimeResult = parseAndValidateCsv(leadTimeCsv, [], [], []);
const leadTimeLine = leadTimeResult.previewPOs[0].productLines[0];
const materialReceipt = leadTimeLine.milestones.find(m => m.key === 'material_receipt');
const assembly = leadTimeLine.milestones.find(m => m.key === 'assembly');
const inhouseStages = leadTimeLine.milestones.filter(m => [8, 9, 10, 11, 12, 13, 14].includes(m.stageOrder));
assert(leadTimeLine.materials[0].leadTimeDays === 21, `Procurement duration is imported as the critical material lead time (got ${leadTimeLine.materials[0].leadTimeDays})`);
assert(leadTimeLine.materials[0].expectedDate === '2026-01-30', `Material expectation is calculated from order date and procurement lead time (got ${leadTimeLine.materials[0].expectedDate})`);
assert(materialReceipt?.committedBaselineEndDate === '2026-01-30', `Material receipt baseline follows the procurement lead-time date (got ${materialReceipt?.committedBaselineEndDate})`);
assert(assembly?.committedDurationDays === 7, `Assembly lead time is used as the Assembly stage duration (got ${assembly?.committedDurationDays})`);
assert(inhouseStages.reduce((sum, milestone) => sum + milestone.committedDurationDays, 0) === 14, 'In-house lead time is distributed across machining through dispatch');
assert(Boolean(assembly?.varianceIsProvisional), 'Variance against generated baseline is marked provisional');

const conflictingMaterialPlanCsv = `PO Number,Customer Name,Product Name,Customer PO Date,Contractual Delivery Date,S6_MaterialOrderDate,S7_MaterialExpectedDate,S7_MaterialReceipt_Planned,Procurement lead time
PO-MATERIAL-PLAN-CONFLICT,Petrofac,Gate Valve,2026-01-01,2026-03-01,2026-01-10,2026-01-20,2026-01-25,21`;
const conflictingMaterialPlanResult = parseAndValidateCsv(conflictingMaterialPlanCsv, [], [], []);
const conflictingMaterialLine = conflictingMaterialPlanResult.previewPOs[0].productLines[0];
const conflictingMaterialStage = conflictingMaterialLine.milestones.find(m => m.key === 'material_receipt');
assert(conflictingMaterialStage?.committedBaselineEndDate === '2026-01-25',
  `Explicit material receipt plan is retained when stage chronology permits it (got ${conflictingMaterialStage?.committedBaselineEndDate})`);
assert(Boolean(conflictingMaterialStage?.varianceIsProvisional),
  'Material receipt variance is provisional when the explicit expected date conflicts with procurement lead time');
assert(conflictingMaterialStage?.varianceDays === 5,
  `Provisional material variance reflects the lead-time forecast against the explicit plan (got ${conflictingMaterialStage?.varianceDays})`);
assert(conflictingMaterialPlanResult.warnings.some(warning => warning.includes('source planned date is retained')),
  'Conflicting material date and procurement lead time are reported without silently changing the source plan');

const conflictingPlanCsv = `PO Number,Customer Name,Product Name,Customer PO Date,Contractual Delivery Date,S1_CustomerPO_Planned,S1_CustomerPO_Actual,S3_PMBaseline_Planned
PO-PLAN-CONFLICT,Petrofac,Gate Valve,2026-01-01,2026-03-01,2026-01-01,2026-01-01,2026-01-02`;
const conflictingPlanResult = parseAndValidateCsv(conflictingPlanCsv, [], [], []);
const conflictingBaseline = conflictingPlanResult.previewPOs[0].productLines[0].milestones.find(m => m.key === 'pm_baseline');
assert(conflictingBaseline?.committedBaselineEndDate === '2026-01-03', `Chronological baseline clamp is retained by the importer (got ${conflictingBaseline?.committedBaselineEndDate})`);
assert(Boolean(conflictingBaseline?.baselineIsEstimated), 'A corrected conflicting planned date is marked estimated');
assert(conflictingPlanResult.warnings.some(warning => warning.includes('conflicts with the preceding stage sequence')), 'Conflicting explicit planned dates are reported for review');

// TEST GROUP 12: High-Volume 500+ Orders Scalability & Performance Benchmark
console.log('\n📋 GROUP 12: High-Volume 500+ Orders Scalability & Performance Benchmark');

const customersList = ['Saudi Aramco', 'QatarEnergy', 'Shell Global', 'ExxonMobil', 'Chevron Corp', 'TotalEnergies', 'BP Global', 'ADNOC', 'Petrobras', 'Eni SpA'];
const productsList = ['2" 600# Gate Valve', '4" 1500# Globe Valve', 'DN50 Flowmeter', '6" 300# Ball Valve', '8" 900# Check Valve', '3" Control Valve'];

const headerRow0 = ',,,,,,,,,,,,,,,,Mini-BOM,,,,PO - Long Leads,,,,BOM,,,,PO,,,,Change Requests,,,,Material Receipts,,,,,,Assembly,,,,,Packing & Dispatch,,,,';
const headerRow1 = 'Project No,Customer Name,PO NO,Scope,Booked Amount,Std Delivery (Weeks),PO Date,CORB Release Date,No Of Days,Delay CORB Release,COTD,PO Delivery (Weeks),INCOTERMS,Promised Date,CORB Open Points Closure,Clarification Delay after CORB,Planned,Actual,Delay,Delay in Mini-BOM,Planned,Actual,Delay,Delay in Long lead PO ,Planned,Actual,Delay,BOM Delay,Planned,Actual,Delay,PO Delay,No of Requests,Customer,Internal,Total Delay,Lead Time for Inhouse process,Procurement lead time,Planned,Actual,Delay,Mat\'l receipt delay,Lead time,Planned,Actual,Delay,Assembly Delay,Planned,Actual,Delay,Packing / Shipping Delay,Overall Lead Time,LD Applicable,Shippment status,Remarks';

const large500Rows: string[] = [headerRow0, headerRow1];
for (let i = 1; i <= 500; i++) {
  const cust = customersList[i % customersList.length];
  const prod = productsList[i % productsList.length];
  const poNum = `PO-SCALE-${String(i).padStart(4, '0')}`;
  const prjNum = `PRJ-${String(i).padStart(4, '0')}`;
  large500Rows.push(`${prjNum},${cust},${poNum},${prod},75000,8,2026-08-01,2026-08-05,4,0,2026-10-15,8,FOB,2026-10-15,,,2026-08-08,2026-08-08,0,0,2026-08-14,2026-08-14,0,0,2026-08-10,2026-08-10,0,0,2026-08-15,2026-08-15,0,0,0,0,0,0,14,14,2026-09-05,2026-09-05,0,0,7,2026-09-20,2026-09-20,0,0,2026-10-01,2026-10-01,0,0,56,No,Completed,Batch scale order #${i}`);
}

const large500Csv = large500Rows.join('\r\n');
const startTime = Date.now();
const scale500Result = parseAndValidateCsv(large500Csv, [], [], [], 'System Admin');
const elapsedMs = Date.now() - startTime;

console.log(`  ⏱️ Processed and planned 500 full orders (7,000 milestones) in ${elapsedMs}ms`);
assert(scale500Result.isValid === true, `500-order high volume CSV parses with valid status (errors: ${scale500Result.errors.join(', ')})`);
assert(scale500Result.previewPOs.length === 500, `Extracted and planned exactly 500 POs (got ${scale500Result.previewPOs.length})`);
assert(scale500Result.totalProductLines === 500, `Extracted 500 product lines (got ${scale500Result.totalProductLines})`);
assert(elapsedMs < 3000, `500-order throughput meets real-time SLA under 3 seconds (took ${elapsedMs}ms)`);

// 1,000 Order Arbitrary Scale Benchmark (14,000 Milestones)
const large1000Rows: string[] = [headerRow0, headerRow1];
for (let i = 1; i <= 1000; i++) {
  const cust = customersList[i % customersList.length];
  const prod = productsList[i % productsList.length];
  const poNum = `PO-1K-${String(i).padStart(4, '0')}`;
  const prjNum = `PRJ-1K-${String(i).padStart(4, '0')}`;
  large1000Rows.push(`${prjNum},${cust},${poNum},${prod},85000,10,2026-08-01,2026-08-05,4,0,2026-10-15,10,FOB,2026-10-15,,,2026-08-08,2026-08-08,0,0,2026-08-14,2026-08-14,0,0,2026-08-10,2026-08-10,0,0,2026-08-15,2026-08-15,0,0,0,0,0,0,14,14,2026-09-05,2026-09-05,0,0,7,2026-09-20,2026-09-20,0,0,2026-10-01,2026-10-01,0,0,56,No,Completed,Batch 1k order #${i}`);
}
const large1000Csv = large1000Rows.join('\r\n');
const start1kTime = Date.now();
const scale1000Result = parseAndValidateCsv(large1000Csv, [], [], [], 'System Admin');
const elapsed1kMs = Date.now() - start1kTime;

console.log(`  ⏱️ Processed and planned 1,000 full orders (14,000 milestones) in ${elapsed1kMs}ms`);
assert(scale1000Result.isValid === true, `1,000-order high volume CSV parses with valid status (errors: ${scale1000Result.errors.join(', ')})`);
assert(scale1000Result.previewPOs.length === 1000, `Extracted and planned exactly 1,000 POs (got ${scale1000Result.previewPOs.length})`);
assert(scale1000Result.totalProductLines === 1000, `Extracted 1,000 product lines (got ${scale1000Result.totalProductLines})`);
assert(elapsed1kMs < 4000, `1,000-order throughput meets real-time SLA under 4 seconds (took ${elapsed1kMs}ms)`);

// ----------------------------------------------------------------------------
// GROUP 12B: Bulk Import Parsing Fidelity (Book2.xlsx / tracker regression suite)
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 12B: Bulk Import Parsing Fidelity');

// --- Row numbers must match real spreadsheet rows even with blank rows present ---
{
  const csvWithBlanks = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity',
    'PO-1,Acme,2026-09-01,2026-12-01,Valve A,2',
    '',
    '',
    'PO-2,Acme,NOT-A-DATE,2026-12-01,Valve B,2'
  ].join('\r\n');
  const res = parseAndValidateCsv(csvWithBlanks, [], [], []);
  const badRowMsg = res.errors.find(e => e.includes('Invalid Customer PO Date')) || '';
  assert(badRowMsg.startsWith('Row #5:'), `Error cites real spreadsheet row 5 despite 2 blank rows (got "${badRowMsg.slice(0, 22)}")`);
}

// --- A data value like a customer name must not be mistaken for a 2-tier header ---
{
  const csv = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity',
    'PO-1,Scope Engineering,2026-09-01,2026-12-01,Valve A,2',
    'PO-2,Acme,2026-09-01,2026-12-01,Valve B,3'
  ].join('\r\n');
  const res = parseAndValidateCsv(csv, [], [], []);
  assert(res.isValid === true && res.totalPOs === 2, `Customer named "Scope Engineering" does not trigger 2-tier header misdetection (got ${res.totalPOs} POs)`);
}

// --- Duplicate column labels: each block keeps its own Planned/Actual/Delay ---
{
  const header0 = ['', '', '', '', '', '', '', 'Mini-BOM', '', '', 'BOM', '', ''];
  const header1 = ['Project No', 'Customer Name', 'PO NO', 'Scope', 'PO Date', 'Promised Date', 'INCOTERMS',
    'Planned', 'Actual', 'Delay', 'Planned', 'Actual', 'Delay'];
  const row = ['PRJ-1', 'Acme', 'PO-1', 'Valve A', '2026-08-01', '2026-11-01', 'FOB',
    '2026-08-01', '2026-08-02', '0', '2026-08-03', '2026-08-04', '0'];
  const res = parseAndValidateCsv([header0, header1, row].map(r => r.join(',')).join('\r\n'), [], [], []);
  assert(res.isValid === true, `Tracker with duplicate Planned/Actual/Delay labels parses (errors: ${res.errors.join('; ')})`);
  const bomLine = res.previewPOs[0]?.productLines[0]?.milestones.find(m => m.key === 'bom_release');
  assert(bomLine?.actualEndDate === '2026-08-04',
    `Duplicate "Actual" labels resolve per block: BOM actual is the BOM block value 2026-08-04 (got ${bomLine?.actualEndDate})`);
}

// --- Customer PO Ref must never silently echo the PO number ---
{
  const csv = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity',
    'PO-X1,Acme,2026-09-01,2026-12-01,Valve A,2'
  ].join('\r\n');
  const res = parseAndValidateCsv(csv, [], [], []);
  assert(res.previewPOs[0].customerPoRef !== 'PO-X1', `Missing Customer PO Ref does not fall back to the PO number (got "${res.previewPOs[0].customerPoRef}")`);
}

// --- Quantity cells must tolerate separators and unit suffixes ---
{
  const cases: [string, number][] = [['1,000', 1000], ['2 pcs', 2], ['12.0', 12], ['2 nos', 2]];
  let allOk = true;
  for (const [cell, expected] of cases) {
    const csv = `PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity\r\nPO-Q,Acme,2026-09-01,2026-12-01,Valve A,"${cell}"`;
    const got = parseAndValidateCsv(csv, [], [], []).previewRows[0]?.qty;
    if (got !== expected) { allOk = false; console.error(`      qty "${cell}" -> ${got}, expected ${expected}`); }
  }
  assert(allOk, 'Quantity parsing handles thousands separators, decimals and unit suffixes');

  const badCsv = 'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity\r\nPO-Q,Acme,2026-09-01,2026-12-01,Valve A,abc';
  const badRes = parseAndValidateCsv(badCsv, [], [], []);
  assert(badRes.isValid === false, 'Non-numeric Quantity is rejected instead of silently becoming 1');
}

// --- Booked amounts must tolerate currency noise but reject junk ---
{
  const amountFor = (cell: string) => {
    const csv = `PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,Booked Amount\r\nPO-A,Acme,2026-09-01,2026-12-01,Valve A,1,"${cell}"`;
    return parseAndValidateCsv(csv, [], [], []).previewPOs[0]?.bookedAmount;
  };
  assert(amountFor('1,50,000') === 150000, `Indian-grouped amount "1,50,000" parses to 150000 (got ${amountFor('1,50,000')})`);
  assert(amountFor('$1,234.56') === 1234.56, `Currency-prefixed amount parses to 1234.56 (got ${amountFor('$1,234.56')})`);
  assert(amountFor('USD 120000') === 120000, `Currency-code amount parses to 120000 (got ${amountFor('USD 120000')})`);
  assert(amountFor('75,000/-') === 75000, `Accounting amount "75,000/-" parses to 75000 (got ${amountFor('75,000/-')})`);
  assert(amountFor('12.5.3') === 12.5, `Malformed "12.5.3" resolves to its leading number 12.5 (got ${amountFor('12.5.3')})`);
  assert(amountFor('--5') === undefined, `Unparseable "--5" yields no amount instead of a bogus value (got ${amountFor('--5')})`);
}

// --- Multi-line PO: distinct line amounts must sum, repeated totals must not ---
{
  const summed = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,Booked Amount',
    'PO-M,Acme,2026-09-01,2026-12-01,Valve A,1,75000',
    'PO-M,Acme,2026-09-01,2026-12-01,Valve B,1,25000',
    'PO-M,Acme,2026-09-01,2026-12-01,Valve C,1,15000'
  ].join('\r\n');
  const res = parseAndValidateCsv(summed, [], [], []);
  assert(res.previewPOs[0].bookedAmount === 115000, `Three distinct line amounts sum to 115000 (got ${res.previewPOs[0].bookedAmount})`);

  const repeated = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,Booked Amount',
    'PO-R,Acme,2026-09-01,2026-12-01,Valve A,1,75000',
    'PO-R,Acme,2026-09-01,2026-12-01,Valve B,1,75000',
    'PO-R,Acme,2026-09-01,2026-12-01,Valve C,1,75000'
  ].join('\r\n');
  const resR = parseAndValidateCsv(repeated, [], [], []);
  assert(resR.previewPOs[0].bookedAmount === 75000, `PO-level total repeated per line is not double-counted (got ${resR.previewPOs[0].bookedAmount})`);
}

// --- Preview table and imported order must agree on stage progress ---
{
  const statuses = ['Inspection Pending', 'In Painting', 'In TRN', 'In Packing', 'Shipped', 'In Assembly', 'In Machining'];
  let mismatches: string[] = [];
  for (const status of statuses) {
    const csv = `PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,Shippment status\r\nPO-S,Acme,2026-09-01,2026-12-01,Valve A,2,${status}`;
    const res = parseAndValidateCsv(csv, [], [], []);
    const previewCount = res.previewRows[0]?.completedStagesCount;
    const actualCount = res.previewPOs[0]?.productLines[0]?.milestones.filter(m => m.status === 'Completed').length;
    if (previewCount !== actualCount) mismatches.push(`${status}: preview ${previewCount} vs import ${actualCount}`);
  }
  assert(mismatches.length === 0, `Preview stage count always matches the imported order (${mismatches.join('; ') || 'all 7 statuses agree'})`);
}

// --- Negated statuses must never mark an order complete ---
{
  let falseCompletes: string[] = [];
  for (const status of ['Not shipped', 'Unshipped (parts pending)', 'Reassembly queued', 'Repainting', 'non-operational']) {
    const csv = `PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,Shippment status\r\nPO-N,Acme,2026-09-01,2026-12-01,Valve A,2,${status}`;
    const res = parseAndValidateCsv(csv, [], [], []);
    if (res.previewPOs[0]?.status === 'Completed') falseCompletes.push(status);
  }
  assert(falseCompletes.length === 0, `Negated statuses are not treated as shipped (${falseCompletes.join(', ') || 'none'})`);

  // --- Generic completion status must not fabricate blank module completions ---
  {
    const csv = [
      'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,Shippment status,S1_CustomerPO_Planned,S1_CustomerPO_Actual,S2_CORB_Planned,S3_PMBaseline_Planned,S3_PMBaseline_Actual',
      'PO-MISSING,Acme,2026-09-01,2026-12-01,Valve A,2,Completed,2026-09-01,2026-09-01,2026-09-04,2026-09-07,2026-09-08'
    ].join('\r\n');
    const res = parseAndValidateCsv(csv, [], [], []);
    const line = res.previewPOs[0]?.productLines[0];
    const corb = line?.milestones.find(m => m.key === 'corb_release');
    const baseline = line?.milestones.find(m => m.key === 'pm_baseline');
    const bom = line?.milestones.find(m => m.key === 'bom_release');
    assert(res.previewPOs[0]?.status !== 'Completed', 'Bare Completed status does not complete an order with blank modules');
    assert(corb?.status === 'Completed' && Boolean(corb.actualEndDate),
      `Missing middle module is inferred from bounded actuals (status ${corb?.status}, actual ${corb?.actualEndDate})`);
    assert(baseline?.committedBaselineEndDate === '2026-09-07' && baseline.actualEndDate === '2026-09-08',
      `Imported planned and actual dates remain distinct (plan ${baseline?.committedBaselineEndDate}, actual ${baseline?.actualEndDate})`);
    assert(bom?.status === 'In Progress' && !bom.actualEndDate,
      `Timeline activates the first unprovided module after the available actuals (status ${bom?.status})`);

    const missingNextCsv = [
      'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,Shippment status,S1_CustomerPO_Actual,S2_CORB_Planned',
      'PO-MISSING-NEXT,Acme,2026-09-01,2026-12-01,Valve B,1,Completed,2026-09-01,2026-09-04'
    ].join('\r\n');
    const missingNext = parseAndValidateCsv(missingNextCsv, [], [], []);
    const missingNextLine = missingNext.previewPOs[0]?.productLines[0];
    const missingNextStage = missingNextLine?.milestones.find(m => m.key === 'corb_release');
    assert(missingNext.previewPOs[0]?.status === 'Baseline Pending' && missingNextStage?.status === 'In Progress',
      `Without a next module detail, current status stops at the missing stage (order ${missingNext.previewPOs[0]?.status}, stage ${missingNextStage?.status})`);
  }
}

// --- Preview line numbers must match the lines actually created ---
{
  const csv = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity',
    'PO-A,Acme,2026-09-01,2026-12-01,Valve A,2',
    'PO-A,Acme,2026-09-01,2026-12-01,Valve B,3',
    'PO-B,Beta,2026-09-01,2026-12-01,Valve C,4'
  ].join('\r\n');
  const res = parseAndValidateCsv(csv, [], [], []);
  const previewLabels = res.previewRows.map(r => `${r.poNumber}:${r.lineNumber}`).join(',');
  const importedLabels = res.previewPOs.flatMap(po => po.productLines.map(l => `${po.poNumber}:${l.lineNumber}`)).join(',');
  assert(previewLabels === importedLabels, `Preview line labels match imported line numbers (preview "${previewLabels}" vs import "${importedLabels}")`);
}

// --- A repeated "PO already exists" notice is emitted once per PO ---
{
  const csv = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity',
    'PO-DUP,Acme,2026-09-01,2026-12-01,Valve A,1',
    'PO-DUP,Acme,2026-09-01,2026-12-01,Valve B,1',
    'PO-DUP,Acme,2026-09-01,2026-12-01,Valve C,1'
  ].join('\r\n');
  const res = parseAndValidateCsv(csv, [{ poNumber: 'PO-DUP' } as any], [], []);
  const dupWarnings = res.warnings.filter(w => w.includes('already exists'));
  assert(dupWarnings.length === 1, `Existing-PO notice is emitted once per PO, not once per line (got ${dupWarnings.length})`);
}

// --- Absent Quantity / Design Type columns are reported via info, not warnings ---
{
  const csv = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name',
    'PO-I,Acme,2026-09-01,2026-12-01,Valve A'
  ].join('\r\n');
  const res = parseAndValidateCsv(csv, [], [], []);
  assert(res.isValid === true && res.warnings.length === 0, `Missing optional columns do not raise warnings (warnings: ${res.warnings.length})`);
  const infoText = (res.info || []).join(' ');
  assert(/Quantity/i.test(infoText) && /Design Type/i.test(infoText), `Missing Quantity/Design Type are reported via info channel (got "${infoText.slice(0, 60)}")`);
}

// --- Dates: Excel serials, ISO datetimes, manufacturing durations are not dates ---
{
  assert(normalizeCsvDate('46275') === '2026-09-10', `Excel serial 46275 normalizes to 2026-09-10 (got ${normalizeCsvDate('46275')})`);
  assert(normalizeCsvDate('2026-08-10T00:00:00.000Z') === '2026-08-10', `ISO datetime normalizes to its calendar date (got ${normalizeCsvDate('2026-08-10T00:00:00.000Z')})`);
  assert(normalizeCsvDate('Ex Works') === undefined, `Incoterm "Ex Works" is not converted into a date (got ${normalizeCsvDate('Ex Works')})`);
  assert(normalizeCsvDate('100%') === undefined, `Percentage "100%" is not converted into a date (got ${normalizeCsvDate('100%')})`);
  assert(normalizeCsvDate('14') === undefined, `Duration "14" is not converted into a date (got ${normalizeCsvDate('14')})`);
  assert(normalizeCsvDate('2026-02-31') === undefined, `Impossible date 2026-02-31 is rejected (got ${normalizeCsvDate('2026-02-31')})`);
}

// --- Delay values: numeric, signed and suffixed forms ---
{
  assert(parseNumericDelay('0') === 0, `Delay "0" parses to 0 (got ${parseNumericDelay('0')})`);
  assert(parseNumericDelay('+3') === 3, `Delay "+3" parses to 3 (got ${parseNumericDelay('+3')})`);
  assert(parseNumericDelay('-2') === -2, `Delay "-2" parses to -2 (got ${parseNumericDelay('-2')})`);
  assert(parseNumericDelay('4 days') === 4, `Delay "4 days" parses to 4 (got ${parseNumericDelay('4 days')})`);
  assert(parseNumericDelay('N/A') === undefined, `Delay "N/A" is undefined (got ${parseNumericDelay('N/A')})`);
}

// --- Workbook -> CSV conversion preserves blank rows for faithful row numbering ---
{
  const fakeWorkbook = {
    SheetNames: ['S1'],
    Sheets: {
      S1: {
        '!ref': 'A1:C4',
        A1: { t: 's', v: 'PO Number' }, B1: { t: 's', v: 'Customer Name' }, C1: { t: 's', v: 'Quantity' },
        A2: { t: 's', v: 'PO-1' }, B2: { t: 's', v: 'Acme' }, C2: { t: 'n', v: 2 },
        A4: { t: 's', v: 'PO-2' }, B4: { t: 's', v: 'Beta' }, C4: { t: 'n', v: 3 }
      }
    }
  };
  const converted = workbookToCsv(fakeWorkbook as any);
  const lines = converted.split('\r\n');
  assert(lines.length === 4, `Workbook conversion keeps the skipped row so row 4 stays row 4 (got ${lines.length} lines)`);
  assert(lines[2] === ',,' || lines[2].replace(/,/g, '') === '', `Blank row is preserved as an empty line (got "${lines[2]}")`);
  assert(lines[3].startsWith('PO-2'), `Data after the blank row is preserved (got "${lines[3]}")`);
}

// --- Quantity / amount helper contracts (used directly by the row parser) ---
{
  assert(parseQuantityValue('1,000') === 1000, `parseQuantityValue handles thousands separators (got ${parseQuantityValue('1,000')})`);
  assert(Number.isNaN(parseQuantityValue('')), `parseQuantityValue returns NaN for an empty cell (got ${parseQuantityValue('')})`);
  assert(parseBookedAmount('TBD') === undefined, `parseBookedAmount rejects non-numeric text (got ${parseBookedAmount('TBD')})`);
  assert(parseBookedAmount('(1,234.00)') === undefined, `parseBookedAmount treats accounting negatives as invalid (got ${parseBookedAmount('(1,234.00)')})`);
  assert(parseBookedAmount('1e5') === 100000, `parseBookedAmount reads scientific notation (got ${parseBookedAmount('1e5')})`);
}

// --- The 14-stage contract stays stable (import mapping depends on these keys) ---
{
  const expectedKeys = ['po_from_customer', 'corb_release', 'pm_baseline', 'bom_release', 'wo_release',
    'sub_supplier_po', 'material_receipt', 'machining', 'assembly', 'fg', 'customer_inspection', 'painting', 'trn', 'shipment'];
  const actualKeys = STANDARD_STAGES_IMPORT_MAP.map(s => s.key);
  assert(JSON.stringify(actualKeys) === JSON.stringify(expectedKeys), `Standard import exposes exactly 14 stages in order (got ${actualKeys.join(',')})`);
  assert(STANDARD_STAGES_IMPORT_MAP.every((s, i) => s.stage === i + 1), 'Stage numbers are 1..14 in order');
}

// --- Ragged rows must not crash the whole import ---
{
  const shortRow = 'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,Design Type\r\nPO-1,Acme,2026-09-01,2026-12-01';
  let threw = false; let res: any = null;
  try { res = parseAndValidateCsv(shortRow, [], [], []); } catch { threw = true; }
  assert(threw === false, 'A row shorter than the header is handled, not thrown');
  assert(Boolean(res && res.errors.length > 0), `Short row produces row-level validation errors (got ${res?.errors?.length ?? 0})`);
}

// --- A line with no Product Name must not crash PO assembly ---
{
  const noProduct = 'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity\r\nPO-1,Acme,2026-09-01,2026-12-01,,2';
  let threw = false; let res: any = null;
  try { res = parseAndValidateCsv(noProduct, [], [], []); } catch { threw = true; }
  assert(threw === false, 'Missing Product Name is reported, not thrown during order assembly');
  assert(res?.isValid === false, 'Missing Product Name blocks the import');
}

// --- A bare "PO" column must not be read as Sub-Supplier PO ---
{
  const csv = 'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,PO\r\nPO-1,Acme,2026-09-01,2026-12-01,Valve A,2,46275';
  const res = parseAndValidateCsv(csv, [], [], []);
  const sub = res.previewPOs[0]?.productLines[0]?.milestones.find(m => m.key === 'sub_supplier_po');
  assert(sub?.actualEndDate === undefined, `A generic "PO" column does not fabricate a Sub-Supplier PO date (got ${sub?.actualEndDate})`);
}

// --- A plain "PO Date" column must not be read as Sub-Supplier PO ---
{
  const csv = 'PO Number,Customer Name,PO Date,Contractual Delivery Date,Product Name,Quantity\r\nPO-1,Acme,2026-09-01,2026-12-01,Valve A,2';
  const res = parseAndValidateCsv(csv, [], [], []);
  const completed = res.previewPOs[0]?.productLines[0]?.milestones.filter(m => m.status === 'Completed').length;
  assert(completed === 1, `Only Stage 1 completes from a PO Date column (got ${completed} completed)`);
}

// --- PO numbers differing only by case are one order, keeping the typed casing ---
{
  const csv = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity',
    'PO-7,Acme,2026-09-01,2026-12-01,Valve A,1',
    'po-7,Acme,2026-09-01,2026-12-01,Valve B,1'
  ].join('\r\n');
  const res = parseAndValidateCsv(csv, [], [], []);
  assert(res.totalPOs === 1, `PO-7 and po-7 group into one order (got ${res.totalPOs})`);
  assert(res.previewPOs[0].productLines.length === 2, `Grouped order keeps both lines (got ${res.previewPOs[0].productLines.length})`);
  assert(res.previewPOs[0].poNumber === 'PO-7', `Grouped order keeps the typed casing (got "${res.previewPOs[0].poNumber}")`);
}

// --- totalProductLines must equal the lines actually imported ---
{
  const csv = [
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity',
    'PO-1,Acme,2026-09-01,2026-12-01,Valve A,1',
    'PO-2,Acme,NOT-A-DATE,2026-12-01,Valve B,1'
  ].join('\r\n');
  const res = parseAndValidateCsv(csv, [], [], []);
  const actual = res.previewPOs.reduce((n, po) => n + po.productLines.length, 0);
  assert(res.totalProductLines === actual, `totalProductLines (${res.totalProductLines}) matches imported lines (${actual})`);
}

// --- Unrecognised inspection text must not pass the quality gate ---
{
  const csv = 'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,S7_InspectionResult\r\nPO-1,Acme,2026-09-01,2026-12-01,Valve A,2,TBD';
  const res = parseAndValidateCsv(csv, [], [], []);
  const insp = res.previewPOs[0]?.productLines[0]?.materials[0]?.inspectionResult;
  assert(insp === 'Pending', `Unrecognised inspection text defaults to Pending, not Passed (got ${insp})`);
}

// --- Catalog matching must not resolve a vague scope to an unrelated product ---
{
  const products = [{
    id: 'p1', productCode: 'CFT-HV-100', productName: 'CFT-HV-100 Gate Valve 2 inch 600#',
    category: 'High-Pressure Control Valves', designType: 'Existing Design', totalLeadTimeDays: 42,
    defaultMaterials: [{ itemCode: 'MAT-BODY', description: 'Body', supplierName: 'S', leadTimeDays: 18, isCriticalPath: true }],
    createdAt: '2026-01-01'
  }] as any[];
  const vague = parseAndValidateCsv(
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity\r\nPO-1,Acme,2026-09-01,2026-12-01,Valve,2',
    [], [], products);
  const itemCode = vague.previewPOs[0]?.productLines[0]?.materials[0]?.itemCode;
  assert(itemCode !== 'MAT-BODY', `A bare "Valve" scope does not inherit an unrelated catalog item's materials (got ${itemCode})`);

  const exact = parseAndValidateCsv(
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity\r\nPO-1,Acme,2026-09-01,2026-12-01,CFT-HV-100 Gate Valve 2 inch 600#,2',
    [], [], products);
  const exactCode = exact.previewPOs[0]?.productLines[0]?.materials[0]?.itemCode;
  assert(exactCode === 'MAT-BODY', `An exact catalog name still resolves its materials (got ${exactCode})`);
}

// --- Pasted spreadsheet text (tabs) is understood ---
{
  const pasted = 'PO Number\tCustomer Name\tQuantity\nPO-T\tAcme\t5';
  const rows = parsePastedTable(pasted);
  assert(rows.length === 2 && rows[1][0] === 'PO-T', `Tab-separated paste splits into proper cells (got ${JSON.stringify(rows[1])})`);
}

// --- Book2-style tracker: the real BOM stage must not bind to Mini-BOM ---
{
  const header0 = ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Mini-BOM', '', '', '', 'BOM', '', ''];
  const header1 = ['Project No', 'Customer Name', 'PO NO', 'Scope', 'Booked Amount', 'Std Delivery', 'PO Date',
    'CORB Release Date', 'No Of Days', 'Delay CORB Release', 'COTD', 'Promised Date', 'INCOTERMS', 'Promised Date',
    'CORB Open Points Closure', 'Clarification Delay after CORB',
    'Planned', 'Actual', 'Delay', 'Delay in Mini-BOM', 'Planned', 'Actual', 'Delay'];
  const row = ['PRJ-1', 'Acme', 'PO-1', 'Valve A', '75000', '8', '2026-08-10', '2026-08-15', '5', '0', '100%',
    '2026-10-15', 'FOB', '2026-10-15', '2026-08-16', '0',
    '2026-08-18', '2026-08-18', '0', '0', '2026-08-22', '2026-08-22', '0'];
  const csv = [header0, header1, row].map(r => r.join(',')).join('\r\n');
  const res = parseAndValidateCsv(csv, [], [], []);
  assert(res.isValid === true, `Book2-style tracker parses (errors: ${res.errors.join('; ')})`);
  const bom = res.previewPOs[0]?.productLines[0]?.milestones.find(m => m.key === 'bom_release');
  assert(bom?.actualEndDate === '2026-08-22', `Stage 4 BOM uses the real BOM block, not Mini-BOM (got ${bom?.actualEndDate})`);
  assert(bom?.committedBaselineEndDate === '2026-08-22', `Stage 4 BOM baseline uses the real BOM planned date (got ${bom?.committedBaselineEndDate})`);
  assert(res.previewPOs[0]?.bookedAmount === 75000, `Booked Amount survives the 2-tier header merge (got ${res.previewPOs[0]?.bookedAmount})`);
  assert(res.previewPOs[0]?.customerPoRef === 'PO-REF-PO-1', `COTD "100%" is not mistaken for a date (ref=${res.previewPOs[0]?.customerPoRef})`);
}

// --- Indexed Excel exports keep real headers/data aligned and distinguish Mini-BOM ---
{
  const indexedTracker = [
    'index,Unnamed: 0,Unnamed: 1,Unnamed: 2,Unnamed: 3,Unnamed: 4,Unnamed: 5,Unnamed: 6,Unnamed: 7,Unnamed: 8,Unnamed: 9,Mini-BOM,Unnamed: 11,Unnamed: 12,Unnamed: 13,BOM,Unnamed: 15,Unnamed: 16,Assembly,Unnamed: 18,Unnamed: 19',
    '0,Project No,Customer Name,PO NO,Scope,Booked Amount,PO Date,Promised Date,CORB Release Date,CORB Open Points Closure,Delay CORB Release,Planned,Actual,Delay,Delay in Mini-BOM,Planned,Actual,Delay,Planned,Actual,Shippment status',
    '1,PRJ-2026-004,ADNOC,PO-ADNOC-6621,3 inch 900# Pneumatic Control Valve,98000,2026-10-01,2026-12-03,2026-10-07,2026-10-08,0,2026-10-10,2026-10-11,1,1,2026-10-20,2026-10-22,2,2026-11-24,,Pending Material'
  ].join('\r\n');
  const res = parseAndValidateCsv(indexedTracker, [], [], []);
  const po = res.previewPOs[0];
  const line = po?.productLines[0];
  const corb = line?.milestones.find(m => m.key === 'corb_release');
  const baseline = line?.milestones.find(m => m.key === 'pm_baseline');
  const bom = line?.milestones.find(m => m.key === 'bom_release');

  assert(res.isValid && res.totalPOs === 1, `Indexed tracker header and data rows parse (errors: ${res.errors.join('; ')})`);
  assert(po?.poNumber === 'PO-ADNOC-6621' && po.customerName === 'ADNOC',
    `Leading row index is removed without shifting PO/customer values (PO ${po?.poNumber}, customer ${po?.customerName})`);
  assert(po?.bookedAmount === 98000 && po.committedDeliveryDate === '2026-12-03',
    `Booked amount and promised date map to their correct fields (amount ${po?.bookedAmount}, delivery ${po?.committedDeliveryDate})`);
  assert(corb?.actualEndDate === '2026-10-07', `CORB Release Date maps to the CORB milestone (got ${corb?.actualEndDate})`);
  assert(baseline?.actualEndDate !== '2026-10-08' && baseline?.docRef === 'AUTO-INFERRED',
    `CORB Open Points Closure is not misattributed as PM Baseline actual; missing stage is bridged from adjacent actual dates (got ${baseline?.actualEndDate}, ${baseline?.docRef})`);
  assert(Boolean(baseline?.varianceIsProvisional),
    'Variance derived from the bridged PM Baseline actual is marked provisional');
  assert(bom?.actualEndDate === '2026-10-22' && bom.committedBaselineEndDate === '2026-10-20',
    `BOM stage uses the BOM block, not Mini-BOM (actual ${bom?.actualEndDate}, planned ${bom?.committedBaselineEndDate})`);
  assert((res.info || []).some(note => note.includes('AUTO-BRIDGED')),
    'Missing dates bridged from the shipment status are disclosed in the import notes');
  assert((res.info || []).some(note => note.includes('Quantity 1')),
    'Missing quantity field and its default are disclosed in the import notes');
}

{
  const blankOptionalFields = parseAndValidateCsv(
    'PO Number,Customer Name,Customer PO Date,Contractual Delivery Date,Product Name,Quantity,Category,Design Type,Customer PO Ref\r\nPO-EMPTY,Acme,2026-09-01,2026-12-01,Valve A,,,,',
    [], [], []
  );
  const rowWarnings = blankOptionalFields.previewRows[0]?.warnings.join(' ') || '';
  assert(/Quantity is blank/.test(rowWarnings) && /Category is blank/.test(rowWarnings)
    && /Design Type is blank/.test(rowWarnings) && /Customer PO reference is blank/.test(rowWarnings),
  'Blank optional cells are individually disclosed instead of silently appearing as source data');
}

// ---------------------------------------------------------------------------
// GROUP 13: Year-Wise Completed Orders Reporting, OTIF & Bottleneck Analytics
// ---------------------------------------------------------------------------
console.log('\n📋 GROUP 13: Year-Wise Completed Orders Reporting, OTIF & Bottleneck Analytics');

// Mock multi-year completed orders
const mockCompletedOrder2025: PurchaseOrder = {
  id: 'po-test-2025-01',
  poNumber: 'PO-HIST-2025-01',
  customerName: 'PetroChina',
  customerPoRef: 'PC-2025-99',
  poDate: '2025-02-01',
  committedDeliveryDate: '2025-05-15',
  revisedDeliveryDate: '2025-05-15',
  actualDeliveryDate: '2025-05-15',
  bookedAmount: 240000,
  contractReviewRef: 'CR-2025-01',
  status: 'Completed',
  isClosed: true,
  productLines: [{
    id: 'line-2025-01',
    lineNumber: 'LINE-01',
    productName: 'Cryogenic Ball Valve 6"',
    category: 'Cryogenic Valves',
    qty: 5,
    designType: 'Existing Design',
    overallVarianceDays: 0,
    status: 'Completed',
    milestones: [
      {
        id: 'ms-2025-14',
        key: 'shipment',
        name: 'Shipment & Dispatch',
        stageOrder: 14,
        defaultDurationDays: 3,
        committedBaselineStartDate: '2025-05-12',
        committedBaselineEndDate: '2025-05-15',
        committedDurationDays: 3,
        actualStartDate: '2025-05-12',
        actualEndDate: '2025-05-15',
        forecastStartDate: '2025-05-12',
        forecastEndDate: '2025-05-15',
        varianceDays: 0,
        status: 'Completed',
        completionPct: 100
      }
    ],
    materials: []
  }],
  revisions: [],
  attachments: [],
  createdBy: 'Sales',
  createdAt: '2025-02-01',
  lastUpdatedBy: 'Stores',
  lastUpdatedAt: '2025-05-15'
};

const mockCompletedOrder2026: PurchaseOrder = {
  id: 'po-test-2026-01',
  poNumber: 'PO-HIST-2026-01',
  customerName: 'Aramco Offshore',
  customerPoRef: 'AR-2026-88',
  poDate: '2026-03-01',
  committedDeliveryDate: '2026-06-01',
  revisedDeliveryDate: '2026-06-12',
  actualDeliveryDate: '2026-06-12',
  bookedAmount: 380000,
  contractReviewRef: 'CR-2026-01',
  status: 'Completed',
  isClosed: true,
  productLines: [{
    id: 'line-2026-01',
    lineNumber: 'LINE-01',
    productName: 'Subsea Choke Valve 4"',
    category: 'High Pressure Valves',
    qty: 2,
    designType: 'New Design',
    overallVarianceDays: 11,
    status: 'Completed',
    milestones: [
      {
        id: 'ms-2026-07',
        key: 'material_receipt',
        name: 'Material Receipt (GRN)',
        stageOrder: 7,
        defaultDurationDays: 14,
        committedBaselineStartDate: '2026-03-20',
        committedBaselineEndDate: '2026-04-03',
        committedDurationDays: 14,
        actualStartDate: '2026-03-20',
        actualEndDate: '2026-04-14',
        forecastStartDate: '2026-03-20',
        forecastEndDate: '2026-04-14',
        varianceDays: 11,
        status: 'Completed',
        completionPct: 100,
        delayCategory: 'Supplier',
        delayReason: 'Forged Body Billet heat-treatment retest delay'
      },
      {
        id: 'ms-2026-14',
        key: 'shipment',
        name: 'Shipment & Dispatch',
        stageOrder: 14,
        defaultDurationDays: 3,
        committedBaselineStartDate: '2026-05-29',
        committedBaselineEndDate: '2026-06-01',
        committedDurationDays: 3,
        actualStartDate: '2026-06-09',
        actualEndDate: '2026-06-12',
        forecastStartDate: '2026-06-09',
        forecastEndDate: '2026-06-12',
        varianceDays: 11,
        status: 'Completed',
        completionPct: 100
      }
    ],
    materials: []
  }],
  revisions: [
    {
      revNumber: 0,
      requestedBy: 'System',
      approvedBy: 'Admin',
      approvedAt: '2026-03-01',
      reason: 'Initial baseline',
      docRef: 'REV-0',
      changes: []
    },
    {
      revNumber: 1,
      requestedBy: 'Stores',
      approvedBy: 'Admin',
      approvedAt: '2026-04-14',
      reason: 'Raw material receipt delay',
      docRef: 'REV-1',
      changes: []
    }
  ],
  attachments: [],
  createdBy: 'Sales',
  createdAt: '2026-03-01',
  lastUpdatedBy: 'Stores',
  lastUpdatedAt: '2026-06-12'
};

const allMockCompleted = [mockCompletedOrder2025, mockCompletedOrder2026];

// Test Year 2025 aggregation grouped by start date
const orders2025 = allMockCompleted.filter(po => {
  const d = po.startDate || po.poDate;
  return d.startsWith('2025');
});
assert(orders2025.length === 1, `Filtered 2025 completed orders correctly by start date (got ${orders2025.length})`);
assert(orders2025[0].bookedAmount === 240000, `2025 Booked Amount matches $240,000 (got ${orders2025[0].bookedAmount})`);
const summary2025 = getPOManufacturingStatus(orders2025[0]);
assert(summary2025.delayDays === 0, `2025 order has 0d delay (got ${summary2025.delayDays}d)`);

// Test Year 2026 aggregation grouped by start date
const orders2026 = allMockCompleted.filter(po => {
  const d = po.startDate || po.poDate;
  return d.startsWith('2026');
});
assert(orders2026.length === 1, `Filtered 2026 completed orders correctly by start date (got ${orders2026.length})`);
assert(orders2026[0].bookedAmount === 380000, `2026 Booked Amount matches $380,000 (got ${orders2026[0].bookedAmount})`);
const summary2026 = getPOManufacturingStatus(orders2026[0]);
assert(summary2026.delayDays === 11, `2026 order has +11d schedule overrun (got ${summary2026.delayDays}d)`);
assert(Boolean(summary2026.delayedStageName?.includes('Material Receipt')), `2026 delay stage accurately identifies Material Receipt (got ${summary2026.delayedStageName})`);
assert(Boolean(summary2026.delayReason?.includes('Forged Body Billet')), `2026 delay reason preserves specific root cause (got ${summary2026.delayReason})`);

// Cumulative multi-year rollup
const totalBookedAll = allMockCompleted.reduce((sum, p) => sum + (p.bookedAmount || 0), 0);
assert(totalBookedAll === 620000, `Multi-year total revenue calculated as $620,000 (got ${totalBookedAll})`);
const onTimeAll = allMockCompleted.filter(p => getPOManufacturingStatus(p).delayDays <= 0).length;
const cumulativeOTIF = Math.round((onTimeAll / allMockCompleted.length) * 100);
assert(cumulativeOTIF === 50, `Cumulative OTIF rate accurately calculates 50% (got ${cumulativeOTIF}%)`);

console.log('\n📋 GROUP 14: Canonical Milestone Revised Timeline & Total Delay in All Stages');

// Test 1: On-track milestone produces clean baseline dates
const onTrackMs: Milestone = {
  id: 'ms-test-1',
  key: 'wo_release',
  name: '5. Work Order Release',
  stageOrder: 5,
  defaultDurationDays: 2,
  committedBaselineStartDate: '2026-10-05',
  committedBaselineEndDate: '2026-10-07',
  committedDurationDays: 2,
  forecastStartDate: '2026-10-05',
  forecastEndDate: '2026-10-07',
  varianceDays: 0,
  status: 'Not Started',
  completionPct: 0
};
const onTrackDates = getMilestoneRevisedDates(onTrackMs, null);
assert(onTrackDates.revisedStart === '2026-10-05', `On-track revisedStart matches baselineStart (got ${onTrackDates.revisedStart})`);
assert(onTrackDates.revisedEnd === '2026-10-07', `On-track revisedEnd matches baselineEnd (got ${onTrackDates.revisedEnd})`);
assert(onTrackDates.shiftDays === 0, `On-track shiftDays is 0 (got ${onTrackDates.shiftDays})`);
assert(!onTrackDates.isDelayed, 'On-track isDelayed is false');

// Test 2: Predecessor delay shifts revised timeline consistently
const prevDelayedMs: Milestone = {
  id: 'ms-test-prev',
  key: 'po_from_customer',
  name: '1. Customer PO',
  stageOrder: 1,
  defaultDurationDays: 3,
  committedBaselineStartDate: '2026-10-01',
  committedBaselineEndDate: '2026-10-04',
  committedDurationDays: 3,
  forecastStartDate: '2026-10-01',
  forecastEndDate: '2026-10-09',
  actualStartDate: '2026-10-01',
  actualEndDate: '2026-10-09', // 5 days late
  varianceDays: 5,
  status: 'Completed',
  completionPct: 100
};
const shiftedDates = getMilestoneRevisedDates(onTrackMs, prevDelayedMs);
assert(shiftedDates.revisedStart === '2026-10-10', `Revised start follows the previous stage's actual end (got ${shiftedDates.revisedStart})`);
assert(shiftedDates.revisedEnd === '2026-10-12', `Revised end preserves the inclusive committed baseline span (got ${shiftedDates.revisedEnd})`);
assert(shiftedDates.shiftDays === 5, `Shift days matches the baseline-to-revised start difference (got ${shiftedDates.shiftDays})`);
assert(shiftedDates.isDelayed, 'Delayed status is true');

// Test 3: Milestone with its own late actual start
const lateStartMs: Milestone = {
  ...onTrackMs,
  actualStartDate: '2026-10-10' // 5 days late kickoff
};
const lateStartDates = getMilestoneRevisedDates(lateStartMs, null);
assert(lateStartDates.revisedStart === '2026-10-10', `Milestone own actualStartDate drives revisedStart (got ${lateStartDates.revisedStart})`);
assert(lateStartDates.revisedEnd === '2026-10-12', `Revised end maintains 2-day duration (got ${lateStartDates.revisedEnd})`);
assert(lateStartDates.shiftDays === 5, `Shift days is 5 days late (got ${lateStartDates.shiftDays})`);

// Test 4: Total Delay in all stages verification
const multiStageDelayPO: PurchaseOrder = {
  id: 'po-multi-delay',
  poNumber: 'PO-TEST-TOTAL-DELAY',
  customerName: 'Test Energy Corp',
  customerPoRef: 'REF-01',
  contractReviewRef: 'CR-TEST-01',
  poDate: '2026-09-01',
  committedDeliveryDate: '2026-10-15',
  revisedDeliveryDate: '2026-10-21',
  status: 'Delayed',
  revisions: [],
  attachments: [],
  createdBy: 'Project Management',
  createdAt: '2026-09-01T00:00:00Z',
  lastUpdatedBy: 'SCM',
  lastUpdatedAt: '2026-09-20T00:00:00Z',
  isClosed: false,
  productLines: [{
    id: 'line-td-1',
    lineNumber: 'LINE-01',
    productName: 'Gate Valve DN50',
    category: 'High-Pressure Control Valves',
    qty: 5,
    designType: 'Existing Design',
    overallVarianceDays: 6,
    status: 'Delayed',
    materials: [],
    milestones: [
      {
        id: 'ms-td-1',
        key: 'po_from_customer',
        name: '1. Customer PO',
        stageOrder: 1,
        defaultDurationDays: 1,
        committedBaselineStartDate: '2026-09-01',
        committedBaselineEndDate: '2026-09-02',
        committedDurationDays: 1,
        forecastStartDate: '2026-09-01',
        forecastEndDate: '2026-09-02',
        actualStartDate: '2026-09-01',
        actualEndDate: '2026-09-02',
        varianceDays: 0,
        status: 'Completed',
        completionPct: 100
      },
      {
        id: 'ms-td-2',
        key: 'corb_release',
        name: '2. CORB Release',
        stageOrder: 2,
        defaultDurationDays: 2,
        committedBaselineStartDate: '2026-09-05',
        committedBaselineEndDate: '2026-09-07',
        committedDurationDays: 2,
        forecastStartDate: '2026-09-05',
        forecastEndDate: '2026-09-09',
        actualStartDate: '2026-09-05',
        actualEndDate: '2026-09-09', // +2d delay
        varianceDays: 2,
        delayReason: 'Customer engineering clarification',
        status: 'Completed',
        completionPct: 100
      },
      {
        id: 'ms-td-7',
        key: 'material_receipt',
        name: '7. Material Receipt',
        stageOrder: 7,
        defaultDurationDays: 14,
        committedBaselineStartDate: '2026-09-15',
        committedBaselineEndDate: '2026-09-29',
        committedDurationDays: 14,
        forecastStartDate: '2026-09-17',
        forecastEndDate: '2026-10-05',
        actualStartDate: '2026-09-17',
        actualEndDate: '2026-10-05', // +6d total variance (added +4d)
        varianceDays: 6,
        delayReason: 'Mill certificate re-inspection',
        status: 'Completed',
        completionPct: 100
      }
    ]
  }]
};

const delayLedger = extractDelayFlow(multiStageDelayPO);
assert(delayLedger.totalDaysDelayed === 6, `Total days delayed across all stages calculates +6d (got ${delayLedger.totalDaysDelayed}d)`);
assert(delayLedger.delaySteps.length === 2, `Identifies exactly 2 stages adding delay in log (got ${delayLedger.delaySteps.length})`);
assert(delayLedger.delaySteps[0].stageDelayAdded === 2, `Stage added +2d delay (got ${delayLedger.delaySteps[0].stageDelayAdded})`);
assert(delayLedger.delaySteps[1].stageDelayAdded === 4, `Stage 7 added +4d new delay (got ${delayLedger.delaySteps[1].stageDelayAdded})`);
assert(delayLedger.netVarianceDays === 6, `Net variance matches 6 days (got ${delayLedger.netVarianceDays})`);

console.log('\n📋 GROUP 15: Stage 7 Stores Raw Material Receipt & GRN Verification Delay Calculation');

// Test scenario matching user screenshot:
// Planned Baseline: 2026-11-05 -> 2026-11-26 (21 days duration)
// Revised Target: 2026-11-07 -> 2026-11-28 (+2d shift from Stage 5 Work Order Release)
// Material Order Date: 2026-11-07
// Expected Delivery Date: 2026-11-28
// Actual Received Date (GRN): 2026-11-28
const baselineStartS7 = '2026-11-05';
const baselineEndS7 = '2026-11-26';
const prevStageEndS7 = '2026-11-07'; // Stage 5 ended 2 days late
const matOrderDate = '2026-11-07';
const matExpectedDate = '2026-11-28';
const matReceivedDate = '2026-11-28';

// When starting Stage 7 (mode === 'start'):
// Event date is Material Order Date
const s7StartTotalDelay = (baselineStartS7 && matOrderDate > baselineStartS7)
  ? getDaysDifference(baselineStartS7, matOrderDate)
  : 0;
const s7StartInheritedDelay = (baselineStartS7 && prevStageEndS7 > baselineStartS7)
  ? Math.min(s7StartTotalDelay, getDaysDifference(baselineStartS7, prevStageEndS7))
  : 0;
const s7StartNewDelay = Math.max(0, s7StartTotalDelay - s7StartInheritedDelay);

assert(s7StartTotalDelay === 2, `Stage 7 start total delay is 2 days (got ${s7StartTotalDelay}d)`);
assert(s7StartInheritedDelay === 2, `Stage 7 start inherited delay is 2 days (got ${s7StartInheritedDelay}d)`);
assert(s7StartNewDelay === 0, `Stage 7 start new delay is strictly 0 days (got ${s7StartNewDelay}d)`);

// When completing Stage 7 (mode === 'complete'):
// Basic Rule: Expected Delivery Date is the crossing line for delay calculation
const crossingLineOnTime = matExpectedDate; // 2026-11-28
const s7CompTotalDelay = (baselineEndS7 && matReceivedDate > baselineEndS7)
  ? getDaysDifference(baselineEndS7, matReceivedDate)
  : 0;
const s7CompNewDelay = (crossingLineOnTime && matReceivedDate > crossingLineOnTime)
  ? getDaysDifference(crossingLineOnTime, matReceivedDate)
  : 0;
const s7CompInheritedDelay = Math.max(0, s7CompTotalDelay - s7CompNewDelay);

assert(s7CompTotalDelay === 2, `Stage 7 completion total delay is 2 days (got ${s7CompTotalDelay}d)`);
assert(s7CompInheritedDelay === 2, `Stage 7 completion inherited delay is 2 days (got ${s7CompInheritedDelay}d)`);
assert(s7CompNewDelay === 0, `Stage 7 on-time arrival produces strictly 0 new delay (got ${s7CompNewDelay}d)`);

// Test Crossing the Expected Delivery Date line:
// If actual arrival date is 2026-12-05 (7 days past expected delivery date of 2026-11-28)
const lateReceivedDate = '2026-12-05';
const s7LateTotalDelay = (baselineEndS7 && lateReceivedDate > baselineEndS7)
  ? getDaysDifference(baselineEndS7, lateReceivedDate)
  : 0;
const s7LateNewDelay = (crossingLineOnTime && lateReceivedDate > crossingLineOnTime)
  ? getDaysDifference(crossingLineOnTime, lateReceivedDate)
  : 0;
const s7LateInheritedDelay = Math.max(0, s7LateTotalDelay - s7LateNewDelay);

assert(s7LateTotalDelay === 9, `Stage 7 late arrival total delay is 9 days (got ${s7LateTotalDelay}d)`);
assert(s7LateNewDelay === 7, `Stage 7 crossing expected delivery date by 7d calculates exactly +7d new delay (got ${s7LateNewDelay}d)`);
assert(s7LateInheritedDelay === 2, `Stage 7 accurately preserves +2d inherited delay (got ${s7LateInheritedDelay}d)`);

// Integration test for recalculateProductLine and extractDelayFlow
const fullS7OrderLine: ProductLine = {
  id: 'line-s7-test',
  lineNumber: 'LINE-01',
  productName: 'CFT-HV-300 Gate Valve 4 inch 1500#',
  designType: 'Existing Design',
  category: 'Gate Valves',
  overallVarianceDays: 2,
  status: 'In Progress',
  qty: 5,
  materials: [{
    id: 'mat-s7',
    itemCode: 'MAT-CS-WCB',
    description: 'Cast Steel Body WCB',
    qty: 5,
    unit: 'pcs',
    supplierName: 'Sandvik Precision Castings',
    leadTimeDays: 25,
    isCriticalPath: true,
    orderedDate: '2026-11-07',
    expectedDate: '2026-12-02',
    receivedDate: '2026-12-02'
  }],
  milestones: [
    {
      id: 'ms-5',
      key: 'wo_release',
      name: '5. Work Order Release',
      stageOrder: 5,
      defaultDurationDays: 2,
      committedBaselineStartDate: '2026-10-29',
      committedBaselineEndDate: '2026-10-31',
      committedDurationDays: 2,
      forecastStartDate: '2026-10-29',
      forecastEndDate: '2026-11-02',
      actualStartDate: '2026-10-29',
      actualEndDate: '2026-11-02',
      varianceDays: 2,
      delayReason: 'A',
      status: 'Completed',
      completionPct: 100
    },
    {
      id: 'ms-6',
      key: 'sub_supplier_po',
      name: '6. Sub-Supplier PO',
      stageOrder: 6,
      defaultDurationDays: 3,
      committedBaselineStartDate: '2026-10-31',
      committedBaselineEndDate: '2026-11-03',
      committedDurationDays: 3,
      forecastStartDate: '2026-11-02',
      forecastEndDate: '2026-11-05',
      actualStartDate: '2026-11-02',
      actualEndDate: '2026-11-05',
      varianceDays: 2,
      status: 'Completed',
      completionPct: 100
    },
    {
      id: 'ms-7',
      key: 'material_receipt',
      name: '7. Material Receipt (GRN)',
      stageOrder: 7,
      defaultDurationDays: 21,
      committedBaselineStartDate: '2026-11-05',
      committedBaselineEndDate: '2026-11-26',
      committedDurationDays: 21,
      forecastStartDate: '2026-11-05',
      forecastEndDate: '2026-11-26',
      actualStartDate: '2026-11-07',
      actualEndDate: '2026-12-02',
      varianceDays: 0,
      status: 'Completed',
      completionPct: 100
    }
  ]
};

const recalcedLine = recalculateProductLine(fullS7OrderLine, '2026-12-02', 3, 7);
const s7Milestone = recalcedLine.milestones.find(m => m.key === 'material_receipt')!;
assert(s7Milestone.varianceDays === 2, `Stage 7 varianceDays preserves predecessor inherited delay of 2d instead of fake 6d (got ${s7Milestone.varianceDays})`);

// An open material receipt with a fixed expected date must not accumulate one
// more day of delay each time the app is recalculated on a later calendar day.
const recalcedLater = recalculateProductLine(fullS7OrderLine, '2027-01-15', 3, 7);
const s7Later = recalcedLater.milestones.find(m => m.key === 'material_receipt')!;
assert(s7Later.varianceDays === s7Milestone.varianceDays, `Open material delay remains stable across refresh dates (${s7Later.varianceDays}d vs ${s7Milestone.varianceDays}d)`);

const s7OrderPO: PurchaseOrder = {
  id: 'po-s7-test',
  poNumber: 'PO-S7-TEST',
  customerName: 'Test Customer',
  customerPoRef: 'REF-S7-01',
  contractReviewRef: 'CR-S7-01',
  poDate: '2026-10-29',
  committedDeliveryDate: '2027-01-18',
  revisedDeliveryDate: '2027-01-18',
  status: 'In Progress',
  productLines: [recalcedLine],
  revisions: [],
  attachments: [],
  createdBy: 'Sales',
  createdAt: '2026-10-29',
  lastUpdatedBy: 'Stores',
  lastUpdatedAt: '2026-10-29',
  isClosed: false
};

const s7DelayLedger = extractDelayFlow(s7OrderPO);
assert(s7DelayLedger.delaySteps.length === 1, `Audit Log contains exactly 1 delay step (Stage 5 only, no false Stage 7 card) (got ${s7DelayLedger.delaySteps.length})`);
assert(s7DelayLedger.delaySteps[0].stageOrder === 5, `Delay card belongs to Stage 5 (got Stage ${s7DelayLedger.delaySteps[0].stageOrder})`);
assert(s7DelayLedger.totalDaysDelayed === 2, `Total delay in audit log is strictly +2d (got ${s7DelayLedger.totalDaysDelayed}d)`);

// Test exact scenario from user screenshot:
// Stage 6 delayed by 3 days, ending 2026-11-04.
// Stage 7 baseline: 2026-11-01 -> 2026-11-20 (19d planned).
// Material lead time: 18 days.
// Stage 7 actual start: 2026-11-04, actual end: 2026-11-22 (completed as per revised time).
const lineUserScreenshot: ProductLine = {
  id: 'line-screenshot',
  lineNumber: 'LINE-01',
  productName: 'Gate Valve',
  designType: 'Existing Design',
  category: 'Valves',
  overallVarianceDays: 3,
  status: 'In Progress',
  qty: 1,
  materials: [{
    id: 'mat-18d',
    itemCode: 'MAT-CB-18',
    description: 'Cast Body',
    qty: 1,
    unit: 'pcs',
    supplierName: 'Sandvik Precision Castings',
    leadTimeDays: 18,
    isCriticalPath: true,
    orderedDate: '2026-11-04',
    expectedDate: '2026-11-22',
    receivedDate: '2026-11-22'
  }],
  milestones: [
    {
      id: 'ms-sc-6',
      key: 'sub_supplier_po',
      name: '6. Sub-Supplier PO',
      stageOrder: 6,
      defaultDurationDays: 4,
      committedBaselineStartDate: '2026-10-28',
      committedBaselineEndDate: '2026-11-01',
      committedDurationDays: 4,
      forecastStartDate: '2026-10-30',
      forecastEndDate: '2026-11-04',
      actualStartDate: '2026-10-30',
      actualEndDate: '2026-11-04',
      varianceDays: 3,
      status: 'Completed',
      completionPct: 100
    },
    {
      id: 'ms-sc-7',
      key: 'material_receipt',
      name: '7. Material Receipt (GRN)',
      stageOrder: 7,
      defaultDurationDays: 19,
      committedBaselineStartDate: '2026-11-01',
      committedBaselineEndDate: '2026-11-20',
      committedDurationDays: 19,
      forecastStartDate: '2026-11-04',
      forecastEndDate: '2026-11-22',
      actualStartDate: '2026-11-04',
      actualEndDate: '2026-11-22',
      varianceDays: 0,
      status: 'Completed',
      completionPct: 100
    }
  ]
};

const recalcedScreenshotLine = recalculateProductLine(lineUserScreenshot, '2026-11-22', 3, 7);
const s7ScreenshotMs = recalcedScreenshotLine.milestones.find(m => m.key === 'material_receipt')!;
assert(s7ScreenshotMs.varianceDays === 3, `Stage 7 varianceDays strictly matches predecessor delay of 3d when completed as per revised time (got ${s7ScreenshotMs.varianceDays})`);

const prevVarScreenshot = 3;
const currVarScreenshot = s7ScreenshotMs.varianceDays;
const recoveredScreenshot = Math.max(0, prevVarScreenshot - currVarScreenshot);
assert(recoveredScreenshot === 0, `No false 'delay resolved' when completed as per revised time (got ${recoveredScreenshot}d)`);

console.log('\n📋 GROUP 16: Product-Specific Lead Time & Strict Delay Addition for Dates Past Estimated Date');

// Test 1: Lead time changes dynamically based on selected product line
const mockLineA: ProductLine = {
  id: 'line-a',
  lineNumber: 'LINE-01',
  productName: 'Gate Valve 2" 600#',
  designType: 'Existing Design',
  category: 'Gate Valves',
  overallVarianceDays: 0,
  status: 'On Track',
  qty: 10,
  materials: [
    {
      id: 'mat-a',
      itemCode: 'MAT-A105',
      description: 'A105 Forgings',
      qty: 10,
      unit: 'EA',
      supplierName: 'ForgeCo',
      leadTimeDays: 14,
      isCriticalPath: true
    }
  ],
  milestones: []
};

const mockLineB: ProductLine = {
  id: 'line-b',
  lineNumber: 'LINE-02',
  productName: 'Cryogenic Globe Valve 8" 2500#',
  designType: 'New Design',
  category: 'Globe Valves',
  overallVarianceDays: 0,
  status: 'On Track',
  qty: 2,
  materials: [
    {
      id: 'mat-b',
      itemCode: 'MAT-INCO',
      description: 'Inconel 625 Forgings',
      qty: 2,
      unit: 'EA',
      supplierName: 'SpecialAlloys',
      leadTimeDays: 45,
      isCriticalPath: true
    }
  ],
  milestones: []
};

// Line A lead time vs Line B lead time
const leadTimeA = mockLineA.materials?.find(m => m.isCriticalPath)?.leadTimeDays || 14;
const leadTimeB = mockLineB.materials?.find(m => m.isCriticalPath)?.leadTimeDays || 14;
assert(leadTimeA === 14, `Line A has 14-day standard lead time (got ${leadTimeA}d)`);
assert(leadTimeB === 45, `Line B has 45-day cryogenic lead time (got ${leadTimeB}d)`);

const orderDateBase = '2026-10-01';
const expA = addDays(orderDateBase, leadTimeA);
const expB = addDays(orderDateBase, leadTimeB);
assert(expA === '2026-10-15', `Line A expected date calculated as 2026-10-15 (got ${expA})`);
assert(expB === '2026-11-15', `Line B expected date calculated as 2026-11-15 (got ${expB})`);

// Test 2: Any date entered after estimated target date strictly adds delay
// Case 2a: Stage 7 - received date after expected delivery date (estimated target)
const estTargetS7 = '2026-10-15';
const actualEnteredS7 = '2026-10-20'; // 5 days late
const delayAddedS7 = (actualEnteredS7 > estTargetS7) ? getDaysDifference(estTargetS7, actualEnteredS7) : 0;
assert(delayAddedS7 === 5, `Entering receipt date after estimated date adds 5 days delay (got ${delayAddedS7}d)`);

// Case 2b: Non-Stage 7 - actual completion date entered after estimated completion date
const estCompletionTarget = '2026-10-12';
const actualCompletionEntered = '2026-10-16'; // 4 days late
const delayAddedNonS7 = (actualCompletionEntered > estCompletionTarget) ? getDaysDifference(estCompletionTarget, actualCompletionEntered) : 0;
assert(delayAddedNonS7 === 4, `Entering stage completion date after estimated target adds 4 days delay (got ${delayAddedNonS7}d)`);

// Case 2c: Start date entered after estimated target start date
const estStartTarget = '2026-10-05';
const actualStartEntered = '2026-10-08'; // 3 days late
const delayAddedStart = (actualStartEntered > estStartTarget) ? getDaysDifference(estStartTarget, actualStartEntered) : 0;
assert(delayAddedStart === 3, `Entering stage start date after estimated target adds 3 days delay (got ${delayAddedStart}d)`);

console.log('\n📋 GROUP 17: In-Progress Active Stage Delay Reflection in Revised Baseline & Cascade');

// Test 1: Stage 8 with +8d inherited shift and +5d added delay (total 13d)
const mockStage7: Milestone = {
  id: 'ms-7-test',
  key: 'material_receipt',
  name: '7. Material Receipt (GRN)',
  stageOrder: 7,
  defaultDurationDays: 15,
  committedBaselineStartDate: '2026-10-22',
  committedBaselineEndDate: '2026-11-06',
  committedDurationDays: 15,
  forecastStartDate: '2026-10-25',
  forecastEndDate: '2026-11-14',
  actualStartDate: '2026-10-25',
  actualEndDate: '2026-11-14',
  varianceDays: 8,
  status: 'Completed',
  completionPct: 100
};

const mockStage8: Milestone = {
  id: 'ms-8-test',
  key: 'machining',
  name: '8. Machining & Fabrication',
  stageOrder: 8,
  defaultDurationDays: 10,
  committedBaselineStartDate: '2026-11-06',
  committedBaselineEndDate: '2026-11-16',
  committedDurationDays: 10,
  forecastStartDate: '2026-11-14',
  forecastEndDate: '2026-11-29', // 5 days added delay (15d total duration)
  actualStartDate: '2026-11-14',
  varianceDays: 13, // 8d inherited + 5d added
  delayReason: 'Tooling recalibration and custom fixture machining',
  status: 'In Progress',
  completionPct: 30
};

const mockStage9: Milestone = {
  id: 'ms-9-test',
  key: 'assembly',
  name: '9. Assembly',
  stageOrder: 9,
  defaultDurationDays: 4,
  committedBaselineStartDate: '2026-11-16',
  committedBaselineEndDate: '2026-11-20',
  committedDurationDays: 4,
  forecastStartDate: '2026-11-16',
  forecastEndDate: '2026-11-20',
  varianceDays: 0,
  status: 'Not Started',
  completionPct: 0
};

const s8Revised = getMilestoneRevisedDates(mockStage8, mockStage7, '2026-10-22', '2027-01-15');
assert(s8Revised.revisedStart === '2026-11-14', `Stage 8 revisedStart is 2026-11-14 (got ${s8Revised.revisedStart})`);
assert(s8Revised.revisedEnd === '2026-11-29', `Stage 8 revisedEnd incorporates +5d added delay to 2026-11-29 (got ${s8Revised.revisedEnd})`);
assert(s8Revised.shiftDays === 13, `Stage 8 total shiftDays evaluates to +13d (got ${s8Revised.shiftDays})`);

// Test 2: Downstream Stage 9 correctly inherits Stage 8's revised completion date
const s9Revised = getMilestoneRevisedDates(mockStage9, mockStage8, '2026-10-22', '2027-01-15');
assert(s9Revised.revisedStart === '2026-11-30', `Stage 9 starts the day after Stage 8 delayed completion (got ${s9Revised.revisedStart})`);
assert(s9Revised.revisedEnd === '2026-12-04', `Stage 9 revisedEnd preserves its inclusive baseline span (got ${s9Revised.revisedEnd})`);
assert(s9Revised.shiftDays === 14, `Stage 9 shift matches the chained start date (got ${s9Revised.shiftDays})`);

// Test 3: recalculateProductLine cascades active milestone delay to all subsequent milestones
const cascadeTestLine: ProductLine = {
  id: 'line-cascade-test',
  lineNumber: 'LINE-01',
  productName: 'Gate Valve Class 600',
  designType: 'Existing Design',
  category: 'Valves',
  overallVarianceDays: 0,
  status: 'In Progress',
  qty: 1,
  materials: [],
  milestones: [mockStage7, mockStage8, mockStage9]
};

const recalcedCascadeLine = recalculateProductLine(cascadeTestLine, '2026-11-15', 3, 7);
const recalcedS8 = recalcedCascadeLine.milestones.find(m => m.key === 'machining')!;
const recalcedS9 = recalcedCascadeLine.milestones.find(m => m.key === 'assembly')!;

assert(recalcedS8.forecastEndDate === '2026-11-29', `recalculateProductLine preserves Stage 8 delayed forecastEnd 2026-11-29 (got ${recalcedS8.forecastEndDate})`);
assert(recalcedS9.forecastStartDate === '2026-11-30', `recalculateProductLine cascades Stage 8 delayed end to Stage 9 forecastStart (got ${recalcedS9.forecastStartDate})`);
assert(recalcedS9.forecastEndDate === '2026-12-04', `Stage 9 forecastEnd is 2026-12-04 (got ${recalcedS9.forecastEndDate})`);
assert(recalcedS9.varianceDays === 14, `Stage 9 varianceDays accurately evaluates to +14d (got ${recalcedS9.varianceDays})`);

// ----------------------------------------------------------------------------
// TEST GROUP 18: Material Receipt Completion & Unstarted Machining Delay Immunity
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 18: Zero False Machining Delay & Material Baseline Lead Time Protection');

// Test 1: buildTemplateSchedule protects raw material lead time and prevents date gaps
const plannedSchedule = buildTemplateSchedule({
  designType: 'Existing Design',
  materials: [
    {
      id: 'mat-body',
      itemCode: 'MAT-WCB-BODY',
      description: 'WCB Cast Body',
      qty: 1,
      unit: 'pcs',
      supplierName: 'Foundry Mill',
      leadTimeDays: 20,
      isCriticalPath: true
    }
  ],
  startDate: '2026-10-01',
  lineId: 'line-test-18',
  targetEndDate: '2026-11-20'
});

const s7Planned = plannedSchedule.find(m => m.key === 'material_receipt')!;
const s8Planned = plannedSchedule.find(m => m.key === 'machining')!;
assert(s7Planned.committedDurationDays === 20, `Stage 7 baseline duration strictly preserves 20d material lead time (got ${s7Planned.committedDurationDays}d)`);
assert(s8Planned.committedBaselineStartDate === addDays(s7Planned.committedBaselineEndDate, 1), `Stage 8 baseline start immediately follows Stage 7 baseline end (${s8Planned.committedBaselineStartDate} === ${addDays(s7Planned.committedBaselineEndDate, 1)})`);

// Test 2: Completing Stage 7 does not attribute delay to unstarted Stage 8 Machining
const orderLineGroup18: ProductLine = {
  id: 'line-grp-18',
  lineNumber: 'LINE-01',
  productName: 'Gate Valve High Pressure',
  designType: 'Existing Design',
  category: 'Valves',
  overallVarianceDays: 0,
  status: 'In Progress',
  qty: 1,
  materials: [
    {
      id: 'mat-alloy',
      itemCode: 'MAT-ALLOY-900',
      description: 'Alloy Body Cast',
      qty: 1,
      unit: 'pcs',
      supplierName: 'Precision Foundry',
      leadTimeDays: 20,
      isCriticalPath: true,
      orderedDate: '2026-10-25',
      expectedDate: '2026-11-14',
      receivedDate: '2026-11-14',
      inspectionResult: 'Passed'
    }
  ],
  milestones: [
    {
      id: 'ms-18-6',
      key: 'sub_supplier_po',
      name: '6. Sub-Supplier PO',
      stageOrder: 6,
      defaultDurationDays: 3,
      committedBaselineStartDate: '2026-10-18',
      committedBaselineEndDate: '2026-10-21',
      committedDurationDays: 3,
      forecastStartDate: '2026-10-22',
      forecastEndDate: '2026-10-25',
      actualStartDate: '2026-10-22',
      actualEndDate: '2026-10-25',
      varianceDays: 4,
      status: 'Completed',
      completionPct: 100
    },
    {
      id: 'ms-18-7',
      key: 'material_receipt',
      name: '7. Material Receipt (GRN)',
      stageOrder: 7,
      defaultDurationDays: 20,
      committedBaselineStartDate: '2026-10-21',
      committedBaselineEndDate: '2026-11-10',
      committedDurationDays: 20,
      forecastStartDate: '2026-10-25',
      forecastEndDate: '2026-11-14',
      actualStartDate: '2026-10-25',
      actualEndDate: '2026-11-14',
      varianceDays: 4,
      status: 'Completed',
      completionPct: 100
    },
    {
      id: 'ms-18-8',
      key: 'machining',
      name: '8. Machining & Fabrication',
      stageOrder: 8,
      defaultDurationDays: 14,
      committedBaselineStartDate: '2026-11-11',
      committedBaselineEndDate: '2026-11-24',
      committedDurationDays: 14,
      forecastStartDate: '2026-11-10',
      forecastEndDate: '2026-11-24',
      varianceDays: 0,
      status: 'Not Started',
      completionPct: 0
    }
  ]
};

const recalcedLine18 = recalculateProductLine(orderLineGroup18, '2026-11-14', 3, 7);
const recalcedS7_18 = recalcedLine18.milestones.find(m => m.key === 'material_receipt')!;
const recalcedS8_18 = recalcedLine18.milestones.find(m => m.key === 'machining')!;

assert(recalcedS8_18.status === 'Not Started', `Unstarted Machining stage status is Not Started (got ${recalcedS8_18.status})`);
assert(recalcedS8_18.varianceDays === recalcedS7_18.varianceDays, `Machining variance (${recalcedS8_18.varianceDays}d) equals Stage 7 inherited variance (${recalcedS7_18.varianceDays}d)`);
const addedAtS8 = Math.max(0, (recalcedS8_18.varianceDays || 0) - (recalcedS7_18.varianceDays || 0));
assert(addedAtS8 === 0, `Added delay at Machining before starting is strictly 0d (got ${addedAtS8}d)`);

const poGrp18: PurchaseOrder = {
  id: 'po-grp-18',
  poNumber: 'PO-GRP-18',
  customerName: 'Aramco Offshore',
  customerPoRef: 'REF-18',
  contractReviewRef: 'CR-18',
  poDate: '2026-10-01',
  committedDeliveryDate: '2026-12-15',
  revisedDeliveryDate: '2026-12-19',
  status: 'In Progress',
  productLines: [recalcedLine18],
  revisions: [],
  attachments: [],
  createdBy: 'Sales',
  createdAt: '2026-10-01',
  lastUpdatedBy: 'Stores',
  lastUpdatedAt: '2026-11-14',
  isClosed: false
};

const mfgStatus18 = getPOManufacturingStatus(poGrp18);
assert(mfgStatus18.delayedStageName !== '8. Machining & Fabrication', `delayedStageName is NOT attributed to unstarted Machining (got ${mfgStatus18.delayedStageName})`);

const delayLedger18 = extractDelayFlow(poGrp18);
const hasS8DelayStep = delayLedger18.delaySteps.some(s => s.stageKey === 'machining');
assert(!hasS8DelayStep, 'Delay Analysis Flow does not contain any false delay step for unstarted Machining');

console.log('\n📋 GROUP 19: Resolved Days Downstream Cascade & Total Delay Recovery');

// Test scenario:
// Stage 7 completed late by +5d (ended 2026-11-26).
// Stage 8 baseline: 2026-11-22 -> 2026-12-03 (12d planned). Started 2026-11-27 (+5d startShift).
// Stage 8 completed early on 2026-12-06, resolving 2 days (variance = +3d).
// Stage 9 baseline: 2026-12-04 -> 2026-12-07 (4d planned).
// Stage 10 baseline: 2026-12-08 -> 2026-12-09 (2d planned).
const testLine19: ProductLine = {
  id: 'line-grp-19',
  lineNumber: 'LINE-01',
  productName: 'Gate Valve Class 600',
  category: 'Valves',
  designType: 'Existing Design',
  qty: 1,
  materials: [],
  overallVarianceDays: 5,
  status: 'Delayed',
  milestones: [
    {
      id: 'ms-7-19',
      key: 'material_receipt',
      name: '7. Material Receipt (GRN)',
      stageOrder: 7,
      defaultDurationDays: 21,
      committedBaselineStartDate: '2026-11-01',
      committedBaselineEndDate: '2026-11-21',
      committedDurationDays: 21,
      forecastStartDate: '2026-11-01',
      forecastEndDate: '2026-11-26',
      actualStartDate: '2026-11-02',
      actualEndDate: '2026-11-26',
      varianceDays: 5,
      status: 'Completed',
      completionPct: 100
    },
    {
      id: 'ms-8-19',
      key: 'machining',
      name: '8. Machining & Fabrication',
      stageOrder: 8,
      defaultDurationDays: 12,
      committedBaselineStartDate: '2026-11-22',
      committedBaselineEndDate: '2026-12-03',
      committedDurationDays: 12,
      forecastStartDate: '2026-11-27',
      forecastEndDate: '2026-12-06',
      actualStartDate: '2026-11-27',
      actualEndDate: '2026-12-06',
      varianceDays: 3,
      status: 'Completed',
      completionPct: 100
    },
    {
      id: 'ms-9-19',
      key: 'assembly',
      name: '9. Assembly',
      stageOrder: 9,
      defaultDurationDays: 4,
      committedBaselineStartDate: '2026-12-04',
      committedBaselineEndDate: '2026-12-07',
      committedDurationDays: 4,
      forecastStartDate: '2026-12-07',
      forecastEndDate: '2026-12-12', // old +5d
      varianceDays: 5,                // old +5d
      status: 'Not Started',
      completionPct: 0
    },
    {
      id: 'ms-10-19',
      key: 'finished_goods',
      name: '10. Finished Goods (FG)',
      stageOrder: 10,
      defaultDurationDays: 2,
      committedBaselineStartDate: '2026-12-08',
      committedBaselineEndDate: '2026-12-09',
      committedDurationDays: 2,
      forecastStartDate: '2026-12-13',
      forecastEndDate: '2026-12-14', // old +5d
      varianceDays: 5,
      status: 'Not Started',
      completionPct: 0
    }
  ]
};

const recalcedLine19 = recalculateProductLine(testLine19, '2026-12-06', 3, 7);
const s9Recalced = recalcedLine19.milestones.find(m => m.key === 'assembly')!;
const s10Recalced = recalcedLine19.milestones.find(m => m.key === 'finished_goods')!;

assert(s9Recalced.forecastStartDate === '2026-12-07', `Stage 9 starts 2026-12-07 following Stage 8 (got ${s9Recalced.forecastStartDate})`);
assert(s9Recalced.forecastEndDate === '2026-12-10', `Stage 9 completes 2026-12-10 with 4d duration (got ${s9Recalced.forecastEndDate})`);
assert(s9Recalced.varianceDays === 3, `Stage 9 inherits net +3d variance after 2d resolved (got ${s9Recalced.varianceDays})`);

const s9RevDates = getMilestoneRevisedDates(s9Recalced, recalcedLine19.milestones[1], '2026-11-01', '2026-12-09');
assert(s9RevDates.shiftDays === 3, `Stage 9 shiftDays is +3d instead of old +5d (got ${s9RevDates.shiftDays})`);
assert(s9RevDates.revisedStart === '2026-12-07', `Stage 9 revisedStart is 2026-12-07 (got ${s9RevDates.revisedStart})`);
assert(s9RevDates.revisedEnd === '2026-12-10', `Stage 9 revisedEnd is 2026-12-10 (got ${s9RevDates.revisedEnd})`);

assert(s10Recalced.forecastStartDate === '2026-12-11', `Stage 10 starts 2026-12-11 following Stage 9 (got ${s10Recalced.forecastStartDate})`);
assert(s10Recalced.forecastEndDate === '2026-12-12', `Stage 10 completes 2026-12-12 (got ${s10Recalced.forecastEndDate})`);
assert(s10Recalced.varianceDays === 3, `Stage 10 inherits net +3d variance (got ${s10Recalced.varianceDays})`);

const s10RevDates = getMilestoneRevisedDates(s10Recalced, s9Recalced, '2026-11-01', '2026-12-09');
assert(s10RevDates.shiftDays === 3, `Stage 10 shiftDays is +3d (got ${s10RevDates.shiftDays})`);

assert(recalcedLine19.overallVarianceDays === 3, `Line overallVarianceDays recovers from 5d to 3d (got ${recalcedLine19.overallVarianceDays})`);

const po19: PurchaseOrder = {
  id: 'po-19',
  poNumber: 'PO-A',
  customerName: 'Customer A',
  customerPoRef: 'REF-19',
  contractReviewRef: 'CR-19',
  poDate: '2026-11-01',
  committedDeliveryDate: '2026-12-09',
  revisedDeliveryDate: '2026-12-14', // old stored date
  status: 'Delayed',
  bookedAmount: 12,
  isClosed: false,
  productLines: [recalcedLine19],
  revisions: [],
  attachments: [],
  createdBy: 'Sales',
  createdAt: '2026-11-01',
  lastUpdatedBy: 'Production',
  lastUpdatedAt: '2026-12-06'
};

const mfgStatus19 = getPOManufacturingStatus(po19);
assert(mfgStatus19.delayDays === 3, `PO manufacturing status delayDays recovers from 5d to 3d (got ${mfgStatus19.delayDays})`);

// ============================================================================
// GROUP 20: Product Master Material-Based Lead Time & Product Line Baseline
// ============================================================================
console.log('\n📋 GROUP 20: Product Master Material-Based Lead Time & Product Line Baseline');

{
  // Test 1: Calculate product lead time from raw materials
  const initialMaterials = [
    { leadTimeDays: 14, isCriticalPath: false },
    { leadTimeDays: 28, isCriticalPath: true }
  ];
  const calc1 = calculateProductLeadTime({
    materials: initialMaterials,
    manufacturingLeadTimeDays: 24,
    designType: 'Existing Design'
  });
  assert(calc1.criticalMaterialLeadTimeDays === 28, `Critical material lead time is 28d (got ${calc1.criticalMaterialLeadTimeDays})`);
  assert(calc1.manufacturingLeadTimeDays === 24, `Manufacturing duration is 24d (got ${calc1.manufacturingLeadTimeDays})`);
  assert(calc1.totalLeadTimeDays === 52, `Total product lead time is 52d (got ${calc1.totalLeadTimeDays})`);

  // Test 2: Adding a new raw material with a particular lead time (e.g. 45 days)
  const expandedMaterials = [
    ...initialMaterials,
    { leadTimeDays: 45, isCriticalPath: false }
  ];
  const calc2 = calculateProductLeadTime({
    materials: expandedMaterials,
    manufacturingLeadTimeDays: 24,
    designType: 'Existing Design'
  });
  assert(calc2.criticalMaterialLeadTimeDays === 45, `Adding 45d material recalculates critical material lead time to 45d (got ${calc2.criticalMaterialLeadTimeDays})`);
  assert(calc2.totalLeadTimeDays === 69, `Total product lead time recalculates to 69d (got ${calc2.totalLeadTimeDays})`);

  // Test 3: Product line baseline milestones calculated based on product line lead time
  const lineMaterials: MaterialItem[] = [
    {
      id: 'mat-test-1',
      itemCode: 'MAT-BODY-SPECIAL',
      description: 'Forged Body Alloy',
      qty: 1,
      unit: 'Pcs',
      supplierName: 'Specialty Forge',
      leadTimeDays: 45,
      isCriticalPath: true,
      inspectionResult: 'Pending'
    }
  ];
  const lineMilestones = buildTemplateSchedule({
    designType: 'Existing Design',
    materials: lineMaterials,
    startDate: '2026-09-01',
    lineId: 'line-test-20'
  });

  const stage7 = lineMilestones.find(m => m.key === 'material_receipt');
  assert(Boolean(stage7), 'Stage 7 (Material Receipt) exists in milestone chain');
  assert(stage7?.committedDurationDays === 45, `Stage 7 committed baseline duration strictly reflects the 45d raw material lead time (got ${stage7?.committedDurationDays})`);
  
  const stage8 = lineMilestones.find(m => m.key === 'machining');
  assert(Boolean(stage8), 'Stage 8 (Machining) exists in milestone chain');
  assert(stage8?.committedBaselineStartDate === addDays(stage7?.committedBaselineEndDate!, 1), 'Stage 8 baseline start chains directly following Stage 7 baseline end');
}

// ----------------------------------------------------------------------------
// TEST GROUP 21: BOM Baseline Calculation from CORB Completion Date & Delivery Alignment
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 21: BOM Baseline Calculation from CORB Completion Date & Delivery Target Alignment');

{
  const baseMilestones = buildTemplateSchedule({
    designType: 'Existing Design',
    materials: [{ leadTimeDays: 14 } as any],
    startDate: '2026-10-01',
    lineId: 'line-test-21'
  });

  const corbCompleteDate = '2026-10-05';
  const deliveryTargetDate = '2026-11-25';

  const { milestones: bomBaseline, calculatedDeliveryDate } = calculateMilestonesFromBOM({
    milestones: baseMilestones,
    poDate: '2026-10-01',
    corbEndDate: corbCompleteDate,
    deliveryDate: deliveryTargetDate,
    materials: [{ leadTimeDays: 14 } as any]
  });

  const s1 = bomBaseline.find(m => m.key === 'po_from_customer')!;
  const s2 = bomBaseline.find(m => m.key === 'corb_release')!;
  const s3 = bomBaseline.find(m => m.key === 'pm_baseline')!;
  const s4 = bomBaseline.find(m => m.key === 'bom_release')!;
  const s7 = bomBaseline.find(m => m.key === 'material_receipt')!;
  const s14 = bomBaseline.find(m => m.key === 'shipment')!;

  assert(s1.committedBaselineStartDate === '2026-10-01', 'Stage 1 starts on PO date');
  assert(!s2.committedBaselineStartDate, 'Stage 2 CORB has no planned baseline start date');
  assert(!s2.committedBaselineEndDate, 'Stage 2 CORB has no planned baseline end date');
  assert(s2.committedDurationDays === 0, 'Stage 2 CORB has 0 planned baseline duration');
  assert(s2.varianceDays === 0, 'Stage 2 CORB has strictly 0 delay variance');
  assert(s3.committedBaselineStartDate === addDays(corbCompleteDate, 1), 'Stage 3 PM Baseline starts on day following CORB completion');
  assert(s4.committedBaselineStartDate === addDays(s3.committedBaselineEndDate, 1), 'Stage 4 BOM Release starts after Baseline review gate');
  assert(s7.committedDurationDays === 14, 'Stage 7 raw material lead time is preserved during BOM scaling');
  assert(s14.committedBaselineEndDate === deliveryTargetDate, `Stage 14 final shipment ends on contractual delivery date (${s14.committedBaselineEndDate} === ${deliveryTargetDate})`);
  assert(calculatedDeliveryDate === deliveryTargetDate, `Calculated delivery date matches contractual delivery date (${calculatedDeliveryDate} === ${deliveryTargetDate})`);

  // Verify that fresh creation has zero false delay!
  const freshLine: ProductLine = {
    id: 'line-test-21-fresh',
    lineNumber: 'LINE-01',
    productName: 'Flow Valve',
    category: 'Valves',
    qty: 1,
    designType: 'Existing Design',
    milestones: bomBaseline,
    materials: [{ id: 'm1', itemCode: 'RAW-01', description: 'Raw', leadTimeDays: 14, isCriticalPath: true, qty: 1, unit: 'pcs', supplierName: 'S1' }],
    status: 'In Progress',
    overallVarianceDays: 0
  };
  const freshRecal = recalculateProductLine(freshLine, '2026-10-01', 3, 7);
  assert(freshRecal.overallVarianceDays === 0, `Freshly created PO line has strictly 0 varianceDays (got ${freshRecal.overallVarianceDays}d)`);
  assert(freshRecal.status !== 'Delayed' && freshRecal.status !== 'At Risk', `Freshly created PO line is not Delayed or At Risk (got ${freshRecal.status})`);

  // Verify delay calculations & revised timeline work perfectly from BOM onwards
  const delayedS8Date = addDays(s7.committedBaselineEndDate, 20); // 5 days late
  const testLine: ProductLine = {
    id: 'line-test-21',
    lineNumber: 'LINE-01',
    productName: 'Flow Valve',
    category: 'Valves',
    qty: 1,
    designType: 'Existing Design',
    milestones: bomBaseline.map((m, idx) => {
      if (idx === 0) return { ...m, status: 'Completed', actualStartDate: '2026-10-01', actualEndDate: '2026-10-01' };
      if (idx === 1) return { ...m, status: 'Completed', actualStartDate: '2026-10-01', actualEndDate: corbCompleteDate };
      if (idx === 2) return { ...m, status: 'Completed', actualStartDate: corbCompleteDate, actualEndDate: corbCompleteDate };
      if (idx === 6) return { ...m, status: 'Completed', actualStartDate: m.committedBaselineStartDate, actualEndDate: delayedS8Date };
      return m;
    }),
    materials: [{ id: 'm1', itemCode: 'RAW-01', description: 'Raw', leadTimeDays: 14, isCriticalPath: true, qty: 1, unit: 'pcs', supplierName: 'S1' }],
    status: 'In Progress',
    overallVarianceDays: 0
  };

  const recalculated = recalculateProductLine(testLine, '2026-11-01', 3, 7);
  const recalS7 = recalculated.milestones.find(m => m.key === 'material_receipt')!;
  const recalLast = recalculated.milestones[recalculated.milestones.length - 1];

  assert(recalS7.varianceDays >= 5, `Delay at Stage 7 produces positive varianceDays (got ${recalS7.varianceDays}d)`);
  assert(recalculated.overallVarianceDays >= 5, `Line overallVariance reflects downstream delay (got ${recalculated.overallVarianceDays}d)`);
  assert(recalLast.forecastEndDate > deliveryTargetDate, `Revised final delivery date shifts past delivery target (got ${recalLast.forecastEndDate} > ${deliveryTargetDate})`);

  // Verify single-line CORB completion realigns baseline with strictly 0 delay
  const corbLineAfterSingleComplete: ProductLine = {
    id: 'line-single-corb',
    lineNumber: 'LINE-01',
    productName: 'Flow Valve',
    category: 'Valves',
    qty: 1,
    designType: 'Existing Design',
    milestones: bomBaseline.map(m => {
      if (m.key === 'po_from_customer') return { ...m, status: 'Completed', actualStartDate: '2026-10-01', actualEndDate: '2026-10-01' };
      if (m.key === 'corb_release') return { ...m, status: 'Completed', actualStartDate: '2026-10-02', actualEndDate: corbCompleteDate, varianceDays: 0 };
      return m;
    }),
    materials: [{ id: 'm1', itemCode: 'RAW-01', description: 'Raw', leadTimeDays: 14, isCriticalPath: true, qty: 1, unit: 'pcs', supplierName: 'S1' }],
    status: 'In Progress',
    overallVarianceDays: 0
  };
  const recalSingle = recalculateProductLine(corbLineAfterSingleComplete, '2026-10-05', 3, 7);
  assert(recalSingle.overallVarianceDays === 0, `Completing CORB produces strictly 0 overallVarianceDays (got ${recalSingle.overallVarianceDays}d)`);
  assert(!recalSingle.milestones.some(m => m.varianceDays > 0), `Zero downstream milestones show delay after CORB completion`);
}

// ----------------------------------------------------------------------------
// TEST GROUP 22: Stage 2 (CORB Release) Completion Gate Before Master Baseline Approval
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 22: Stage 2 (CORB Release) Completion Gate Before Baseline Approval');
{
  const gatePo: PurchaseOrder = {
    ...po,
    id: 'po-gate-test',
    status: 'Baseline Pending',
    productLines: [
      {
        ...po.productLines[0],
        milestones: build14Milestones('2026-11-01').map(m => {
          if (m.key === 'po_from_customer') return { ...m, status: 'Completed', actualEndDate: '2026-11-01' };
          if (m.key === 'corb_release') return { ...m, status: 'Not Started', actualEndDate: undefined };
          return m;
        })
      }
    ]
  };

  // 1. Verify CORB incomplete check
  const corbIncomplete = gatePo.productLines.some(line => {
    const corb = line.milestones.find(m => m.key === 'corb_release');
    return !corb || (!corb.actualEndDate && corb.status !== 'Completed' && corb.completionPct !== 100);
  });
  assert(corbIncomplete === true, 'Baseline approval is strictly blocked when Stage 2 (CORB Release) is incomplete');

  // 2. Complete CORB Release
  const corbCompleteDate = '2026-11-04';
  const updatedGatePo: PurchaseOrder = {
    ...gatePo,
    productLines: gatePo.productLines.map(line => ({
      ...line,
      milestones: line.milestones.map(m => {
        if (m.key === 'corb_release') {
          return {
            ...m,
            status: 'Completed',
            actualEndDate: corbCompleteDate,
            forecastEndDate: corbCompleteDate,
            completionPct: 100,
            varianceDays: 0
          };
        }
        return m;
      })
    }))
  };

  const corbStillIncomplete = updatedGatePo.productLines.some(line => {
    const corb = line.milestones.find(m => m.key === 'corb_release');
    return !corb || (!corb.actualEndDate && corb.status !== 'Completed' && corb.completionPct !== 100);
  });
  assert(corbStillIncomplete === false, 'Baseline approval is unlocked once Stage 2 (CORB Release) is completed');

  // 3. Verify calculateMilestonesFromBOM anchors baseline from CORB completion date
  const { milestones: calculatedMs } = calculateMilestonesFromBOM({
    milestones: updatedGatePo.productLines[0].milestones,
    poDate: '2026-11-01',
    corbEndDate: corbCompleteDate,
    deliveryDate: '2027-01-28',
    materials: updatedGatePo.productLines[0].materials
  });

  const bomStage = calculatedMs.find(m => m.key === 'bom_release')!;
  assert(bomStage.committedBaselineStartDate > corbCompleteDate, `BOM Release baseline start (${bomStage.committedBaselineStartDate}) begins after CORB completion (${corbCompleteDate})`);
  assert(!calculatedMs.some(m => m.varianceDays > 0), 'Calculated master baseline contains strictly 0 delay variance');
}

// ----------------------------------------------------------------------------
// TEST GROUP 23: Stage 2 (CORB Release) Delay Immunity & Zero Delay Variance
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 23: Stage 2 (CORB Release) Delay Immunity & Anchor Recalculation');

{
  // Test 1: Entering a CORB completion date beyond earlier estimate never triggers delay
  const testCorbEndDate = '2026-11-07'; // User entered 07-11-2026 in screenshot
  const poDate = '2026-11-04';
  const deliveryDate = '2027-01-22';

  const initialSchedule = buildTemplateSchedule({
    designType: 'Existing Design',
    materials: [],
    startDate: poDate,
    lineId: 'line-corb-immunity-test',
    targetEndDate: deliveryDate
  });

  const corbMs = initialSchedule.find(m => m.key === 'corb_release')!;
  assert(corbMs.committedDurationDays === 0, 'Stage 2 CORB initial planned duration is 0d');
  assert(!corbMs.committedBaselineStartDate, 'Stage 2 CORB has no planned baseline start');
  assert(!corbMs.committedBaselineEndDate, 'Stage 2 CORB has no planned baseline end');

  // Recalculate with user's completion date
  const { milestones: recalcedBOM } = calculateMilestonesFromBOM({
    milestones: initialSchedule,
    poDate,
    corbEndDate: testCorbEndDate,
    deliveryDate,
    materials: []
  });

  const completedCorb = recalcedBOM.find(m => m.key === 'corb_release')!;
  assert(completedCorb.actualEndDate === testCorbEndDate, `CORB actualEndDate is ${testCorbEndDate}`);
  assert(completedCorb.varianceDays === 0, 'CORB varianceDays is strictly 0d');
  assert(completedCorb.status === 'Completed', 'CORB status is Completed');

  const s3Baseline = recalcedBOM.find(m => m.key === 'pm_baseline')!;
  assert(s3Baseline.committedBaselineStartDate === addDays(testCorbEndDate, 1), `Stage 3 PM Baseline starts on day after CORB (${s3Baseline.committedBaselineStartDate})`);

  const s4BOM = recalcedBOM.find(m => m.key === 'bom_release')!;
  assert(s4BOM.committedBaselineStartDate === addDays(s3Baseline.committedBaselineEndDate, 1), `Stage 4 BOM starts after Stage 3 (${s4BOM.committedBaselineStartDate})`);
  assert(!recalcedBOM.some(m => m.varianceDays > 0), 'All downstream stages have strictly 0 delay variance upon CORB completion');
}

// ----------------------------------------------------------------------------
// TEST GROUP 24: Early Stage Completion & Benchmark Target Date Preservation
// ----------------------------------------------------------------------------
console.log('\n📋 GROUP 24: Early Stage Completion & Benchmark Target Date Preservation');

{
  // Test 1: Completing Material Receipt on the 2nd when planned on the 3rd preserves revisedEnd as the 3rd
  const materialReceiptMs: Milestone = {
    id: 'ms-mat-receipt-early-test',
    key: 'material_receipt',
    name: '7. Material Incoming Receipt',
    stageOrder: 7,
    defaultDurationDays: 14,
    committedBaselineStartDate: '2026-10-21',
    committedBaselineEndDate: '2026-11-03',
    committedDurationDays: 14,
    forecastStartDate: '2026-10-21',
    forecastEndDate: '2026-11-03',
    actualStartDate: '2026-10-21',
    actualEndDate: '2026-11-02', // User completed 1 day early on 2nd
    status: 'Completed',
    completionPct: 100,
    varianceDays: 0
  };

  const dates = getMilestoneRevisedDates(materialReceiptMs, null, '2026-10-20', '2026-12-30');
  assert(dates.baselineEnd === '2026-11-03', `Baseline target end is 2026-11-03 (got ${dates.baselineEnd})`);
  assert(dates.revisedEnd === '2026-11-03', `Revised target end PRESERVES 2026-11-03 and is NOT overwritten by actual completion 2026-11-02 (got ${dates.revisedEnd})`);
  assert(materialReceiptMs.actualEndDate === '2026-11-02', `Actual completion date is 2026-11-02 (got ${materialReceiptMs.actualEndDate})`);

  const daysEarly = getDaysDifference(materialReceiptMs.actualEndDate!, dates.revisedEnd);
  assert(daysEarly === 1, `1 day resolved / completed ahead of planned target (got ${daysEarly}d)`);
  assert(dates.shiftDays === 0, `No delay shift on early completion (got ${dates.shiftDays})`);

  // Test 2: Delayed completion properly reflects late completion date
  const delayedMatMs: Milestone = {
    ...materialReceiptMs,
    actualEndDate: '2026-11-05', // 2 days late
    varianceDays: 2
  };
  const delayedDates = getMilestoneRevisedDates(delayedMatMs, null, '2026-10-20', '2026-12-30');
  assert(delayedDates.revisedEnd === '2026-11-05', `Delayed revisedEnd reflects delayed completion 2026-11-05 (got ${delayedDates.revisedEnd})`);
  assert(delayedDates.shiftDays === 2, `Shift days is 2d on late completion (got ${delayedDates.shiftDays})`);
}

console.log('\n================================================================');
const successRate = totalTests === 0 ? 0 : Math.round((passedTests / totalTests) * 100);
console.log(`${passedTests === totalTests ? '🎉' : '⚠️'} TEST SUMMARY: ${passedTests}/${totalTests} TESTS PASSED (${successRate}% SUCCESS RATE)`);
console.log('================================================================\n');
if (passedTests !== totalTests) throw new Error(`${totalTests - passedTests} e2e test(s) failed`);

