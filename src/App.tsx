import React, { useState, useRef, Suspense, lazy } from "react";
import { AppProvider, useApp } from "./context/AppContext";
import { Header } from "./components/layout/Header";
import { Sidebar } from "./components/layout/Sidebar";
import type { ModuleType } from "./components/layout/Sidebar";
import { ManualInputModal } from "./components/modals/ManualInputModal";
import { PODetailDrawer } from "./components/modals/PODetailDrawer";
import { CancelOrderModal } from "./components/modals/CancelOrderModal";
import { getPOManufacturingStatus } from "./utils/statusUtils";

const SystemBlueprintModal = lazy(() => import("./components/layout/SystemBlueprintModal").then(m => ({ default: m.SystemBlueprintModal })));
const SystemTestRunner = lazy(() => import("./components/common/SystemTestRunner").then(m => ({ default: m.SystemTestRunner })));
const DashboardModule = lazy(() => import("./components/modules/DashboardModule").then(m => ({ default: m.DashboardModule })));
const OrderIntakeModule = lazy(() => import("./components/modules/OrderIntakeModule").then(m => ({ default: m.OrderIntakeModule })));
const ProductCatalogModule = lazy(() => import("./components/modules/ProductCatalogModule").then(m => ({ default: m.ProductCatalogModule })));
const MilestoneModuleView = lazy(() => import("./components/modules/MilestoneModuleView").then(m => ({ default: m.MilestoneModuleView })));
const BaselinePlanningModule = lazy(() => import("./components/modules/BaselinePlanningModule").then(m => ({ default: m.BaselinePlanningModule })));
const AdministrationModule = lazy(() => import("./components/modules/AdministrationModule").then(m => ({ default: m.AdministrationModule })));

import type { PurchaseOrder, ProductLine, Milestone, Role } from "./types";

const MainAppContent: React.FC = () => {
  const { purchaseOrders, showBlueprintModal, setShowBlueprintModal, activeRole } = useApp();

  const [activeModule, setActiveModule] = useState<ModuleType>(() => {
    try {
      const saved = sessionStorage.getItem('cft_active_module') || localStorage.getItem('cft_active_module');
      if (saved) return saved as ModuleType;
    } catch {}
    return "Dashboard";
  });

  const [showTestRunnerModal, setShowTestRunnerModal] = useState<boolean>(false);
  const [selectedPOId, setSelectedPOId] = useState<string | null>(null);
  const [cancelModalPO, setCancelModalPO] = useState<PurchaseOrder | null>(null);

  const prevRoleRef = useRef<Role>(activeRole);

  const handleSelectModule = (mod: ModuleType) => {
    if (activeRole === 'Viewer' && mod !== 'Dashboard') {
      mod = 'Dashboard';
    }
    setActiveModule(mod);
    try {
      sessionStorage.setItem('cft_active_module', mod);
      localStorage.setItem('cft_active_module', mod);
    } catch {}
  };

  React.useEffect(() => {
    if (activeRole === 'Viewer') {
      if (activeModule !== 'Dashboard') {
        handleSelectModule('Dashboard');
      }
      return;
    }
    // Only auto-switch module if user explicitly changed their active role
    if (prevRoleRef.current !== activeRole) {
      prevRoleRef.current = activeRole;
      if (activeModule === 'Dashboard') return;

      const ROLE_MODULE_MAP: Record<Role, ModuleType> = {
        'Viewer':                       'Dashboard',
        'Sales / AE (Customer PO)':     '1. Customer Purchase Order (PO)',
        'AE (CORB Release)':            '2. CORB Release',
        'Project Manager (PM Baseline)':'3. Baseline Review & Planning',
        'DE (BOM Release)':             '4. BOM Release',
        'Planner (WO Release)':         '5. Work Order (WO) Release',
        'SCM (Sub-Supplier PO)':        '6. Sub-Supplier PO',
        'Stores (Material Receipt)':    '7. Material Incoming Receipt',
        'SCM / Planner (Machining)':    '8. Machining & Fabrication',
        'Planner (Assembly)':           '9. Assembly',
        'QC (FG)':                      '10. Finished Goods (FG)',
        'QC (Customer Inspection)':     '11. Customer Inspection',
        'QC (Painting)':                '12. Painting',
        'QC (IRN)':                     '13. IRN',
        'QC (TRN)':                     '13. IRN',
        'Stores (Shipment)':            '14. Final Shipment & Dispatch',
        'Project Management':           'Administration & Governance'
      };

      const allowedModule = ROLE_MODULE_MAP[activeRole];
      if (allowedModule && activeModule !== allowedModule) {
        handleSelectModule(allowedModule);
      }
    }
  }, [activeRole, activeModule]);

  const [manualInputState, setManualInputState] = useState<{
    isOpen: boolean;
    po: PurchaseOrder | null;
    productLine: ProductLine | null;
    milestone: Milestone | null;
    eventType: "start" | "complete";
  }>({ isOpen: false, po: null, productLine: null, milestone: null, eventType: "start" });

  const handleOpenManualInput = (po: PurchaseOrder, line: ProductLine, ms: Milestone, type: "start" | "complete") => {
    setManualInputState({ isOpen: true, po, productLine: line, milestone: ms, eventType: type });
  };

  const handleCloseManualInput = () => {
    setManualInputState({ isOpen: false, po: null, productLine: null, milestone: null, eventType: "start" });
  };

  const delayedOrders = purchaseOrders
    .map(po => ({ po, summary: getPOManufacturingStatus(po) }))
    .filter(({ summary }) => summary.isDelayed);
  const delayedCount = delayedOrders.length;
  const atRiskCount = purchaseOrders.filter(p => p.status === "At Risk").length;
  const delayedSummary = delayedOrders.length > 0
    ? delayedOrders.map(({ po, summary }) => `${po.poNumber}: ${summary.delayedStageName || summary.currentStageName} +${summary.delayDays}d`).join(' | ')
    : undefined;
  const selectedPO = selectedPOId ? purchaseOrders.find(po => po.id === selectedPOId) || null : null;

  return (
    <div className="flex flex-col h-screen w-screen bg-slate-50 font-sans text-slate-800 overflow-hidden select-none">
      <Header onOpenTestsModal={() => setShowTestRunnerModal(true)} />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar activeModule={activeModule} setActiveModule={handleSelectModule} delayedCount={delayedCount} atRiskCount={atRiskCount} delayedSummary={delayedSummary} />
        <main className="flex-1 bg-slate-50 overflow-y-auto">
          <Suspense fallback={<div className="p-8 text-xs text-slate-500 font-medium">Loading module...</div>}>
          {activeModule === "Dashboard" && (
            <DashboardModule 
              onSelectPO={(po) => setSelectedPOId(po.id)} 
              onNavigateModule={(mod) => handleSelectModule(mod as any)} 
              onOpenCancelModal={(po) => setCancelModalPO(po)}
            />
          )}
          {activeModule === "Administration & Governance" && (
            <AdministrationModule onSelectPO={(po) => setSelectedPOId(po.id)} />
          )}
          {activeModule === "1. Customer Purchase Order (PO)" && (
            <OrderIntakeModule onNavigateModule={(mod) => handleSelectModule(mod as any)} />
          )}
          {activeModule === "2. CORB Release" && (
            <MilestoneModuleView 
              stageKey="corb_release" 
              stageTitle="2. CORB Release" 
              stageOrder={2} 
              responsibleRole="AE (CORB Release)" 
              description="Verify Change Order / Review Board documentation, sign off specifications, and assign milestone dates." 
              onNavigateModule={(mod) => handleSelectModule(mod as any)}
            />
          )}
          {activeModule === "3. Baseline Review & Planning" && (
            <BaselinePlanningModule onNavigateModule={(mod) => handleSelectModule(mod as any)} />
          )}
          {activeModule === "4. BOM Release" && (
            <MilestoneModuleView stageKey="bom_release" stageTitle="4. BOM Release" stageOrder={4} responsibleRole="DE (BOM Release)" description="Verify Bill of Materials structure, engineering drawing revisions, and release design packages." />
          )}
          {activeModule === "5. Work Order (WO) Release" && (
            <MilestoneModuleView stageKey="wo_release" stageTitle="5. Work Order (WO) Release" stageOrder={5} responsibleRole="Planner (WO Release)" description="Issue Work Orders, define shop-floor routing, planned quantities, and start/end dates." />
          )}
          {activeModule === "6. Sub-Supplier PO" && (
            <MilestoneModuleView stageKey="sub_supplier_po" stageTitle="6. Sub-Supplier PO" stageOrder={6} responsibleRole="SCM (Sub-Supplier PO)" description="Issue sub-supplier purchase orders, record raw material procurement & bill/GRN details, track delivery dates, and verify quality inspection clearance." />
          )}
          {activeModule === "7. Material Incoming Receipt" && (
            <MilestoneModuleView 
              stageKey="material_receipt" 
              stageTitle="7. Material Incoming Receipt" 
              stageOrder={7} 
              responsibleRole="Stores (Material Receipt)" 
              description="Record incoming material receipt start and completion dates and complete stage milestones." 
            />
          )}
          {activeModule === "8. Machining & Fabrication" && (
            <MilestoneModuleView stageKey="machining" stageTitle="8. Machining & Fabrication" stageOrder={8} responsibleRole="SCM / Planner (Machining)" description="Manage shop-floor machining operations, CNC tool routing, part completion, and fabrication schedules." />
          )}
          {activeModule === "9. Assembly" && (
            <MilestoneModuleView stageKey="assembly" stageTitle="9. Assembly" stageOrder={9} responsibleRole="Planner (Assembly)" description="Manage mechanical valve assembly, hydrostatic pressure testing setup, and fitting verification." />
          )}
          {activeModule === "10. Finished Goods (FG)" && (
            <MilestoneModuleView stageKey="fg" stageTitle="10. Finished Goods (FG)" stageOrder={10} responsibleRole="QC (FG)" description="Verify finished goods inspection, dimensional compliance, and hydro-testing sign-offs." />
          )}
          {activeModule === "11. Customer Inspection" && (
            <MilestoneModuleView stageKey="customer_inspection" stageTitle="11. Customer Inspection" stageOrder={11} responsibleRole="QC (Customer Inspection)" description="Coordinate client/third-party witness inspection, customer hold-point witness tests, and sign-offs." />
          )}
          {activeModule === "12. Painting" && (
            <MilestoneModuleView stageKey="painting" stageTitle="12. Painting" stageOrder={12} responsibleRole="QC (Painting)" description="Perform industrial coating, surface finish thickness checks (DFT), and painting quality approval." />
          )}
          {activeModule === "13. IRN" && (
            <MilestoneModuleView stageKey="trn" stageTitle="13. IRN" stageOrder={13} responsibleRole="QC (IRN)" description="Issue Inspection Release Note (IRN), QA final release dossier, and shipping clearance certificates." />
          )}
          {activeModule === "14. Final Shipment & Dispatch" && (
            <MilestoneModuleView 
              stageKey="shipment" 
              stageTitle="14. Final Shipment & Dispatch" 
              stageOrder={14} 
              responsibleRole="Stores (Shipment)" 
              description="Track packing clearance, customs dispatch, site delivery confirmation, and complete order shipments." 
            />
          )}
          {activeModule === "Product Catalog" && <ProductCatalogModule />}
          </Suspense>
        </main>
      </div>
      <Suspense fallback={null}>
        {showBlueprintModal && <SystemBlueprintModal isOpen={showBlueprintModal} onClose={() => setShowBlueprintModal(false)} />}
        {showTestRunnerModal && <SystemTestRunner isOpen={showTestRunnerModal} onClose={() => setShowTestRunnerModal(false)} />}
      </Suspense>
      {manualInputState.isOpen && manualInputState.po && manualInputState.productLine && manualInputState.milestone && (
        <ManualInputModal
          isOpen={manualInputState.isOpen}
          onClose={handleCloseManualInput}
          po={manualInputState.po}
          productLine={manualInputState.productLine}
          milestone={manualInputState.milestone}
          eventType={manualInputState.eventType}
        />
      )}
      <PODetailDrawer 
        po={selectedPO} 
        onClose={() => setSelectedPOId(null)} 
        onOpenManualInput={handleOpenManualInput} 
        onOpenCancelModal={(po) => setCancelModalPO(po)}
      />
      <CancelOrderModal
        isOpen={Boolean(cancelModalPO)}
        onClose={() => setCancelModalPO(null)}
        po={cancelModalPO}
      />
    </div>
  );
};

export function App() {
  return (
    <AppProvider>
      <MainAppContent />
    </AppProvider>
  );
}

export default App;
