import { Route, Routes } from 'react-router-dom';
import { CHANGE_PASSWORD_PATH, RequireAuth } from '@/auth/RequireAuth';
import { AppLayout } from '@/components/layout/AppLayout';
import { ChangePasswordPage } from '@/pages/ChangePasswordPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { LoginPage } from '@/pages/LoginPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { AuditPage } from '@/pages/audit/AuditPage';
import { CatalogPage } from '@/pages/catalog/CatalogPage';
import { ExamDetailPage } from '@/pages/catalog/ExamDetailPage';
import { PatientsPage } from '@/pages/patients/PatientsPage';
import { PrescribersPage } from '@/pages/prescribers/PrescribersPage';
import { ANALYSIS_ROLES, BILLING_READ_ROLES, COMMISSION_READ_ROLES, FINANCE_CASH_ROLES, INDICATORS_ROLES, STATISTICS_PAGE_ROLES, INSTRUMENT_READ_ROLES, INTEROP_READ_ROLES, QC_READ_ROLES, ORDER_ENTRY_ROLES, ORDER_READ_ROLES, PATIENT_READ_ROLES, PAYROLL_ROLES, REGISTRATION_WRITE_ROLES, SAMPLE_COLLECT_ROLES } from '@/auth/navigation';
import { CashierPage } from '@/pages/cashier/CashierPage';
import { PrescriberCommissionsPage } from '@/pages/cashier/PrescriberCommissionsPage';
import { CommissionStatementPrintPage } from '@/pages/print/CommissionStatementPrintPage';
import { PrescriberPayoutPrintPage } from '@/pages/print/PrescriberPayoutPrintPage';
import { FinanceReportPrintPage } from '@/pages/print/FinanceReportPrintPage';
import { CashOperationPrintPage } from '@/pages/print/CashOperationPrintPage';
import { PayrollPage } from '@/pages/payroll/PayrollPage';
import { FinancePage } from '@/pages/finance/FinancePage';
import { NewOrderPage } from '@/pages/orders/NewOrderPage';
import { OrderDetailPage } from '@/pages/orders/OrderDetailPage';
import { OrdersPage } from '@/pages/orders/OrdersPage';
import { CashSessionPrintPage } from '@/pages/print/CashSessionPrintPage';
import { LabelsPrintPage } from '@/pages/print/LabelsPrintPage';
import { ReceiptPrintPage } from '@/pages/print/ReceiptPrintPage';
import { ProformaPrintPage } from '@/pages/print/ProformaPrintPage';
import { InstrumentDetailPage } from '@/pages/instruments/InstrumentDetailPage';
import { InteropPage } from './pages/interop/InteropPage';
import { SetupPage } from './pages/SetupPage';
import { InstrumentsPage } from '@/pages/instruments/InstrumentsPage';
import { IndicatorsPage } from '@/pages/quality/IndicatorsPage';
import { StatisticsPage } from '@/pages/statistics/StatisticsPage';
import { LeveyJenningsPage } from '@/pages/quality/LeveyJenningsPage';
import { QcPage } from '@/pages/quality/QcPage';
import { QualityIssuesPage } from '@/pages/quality/QualityIssuesPage';
import { ResultsEntryPage } from '@/pages/results/ResultsEntryPage';
import { WorklistPage } from '@/pages/results/WorklistPage';
import { SamplesPage } from '@/pages/samples/SamplesPage';
import { LabSettingsPage } from '@/pages/settings/LabSettingsPage';
import { TrainingPage } from '@/pages/training/TrainingPage';
import { TrainingCertificatePrintPage } from '@/pages/print/TrainingCertificatePrintPage';
import { UsersPage } from '@/pages/users/UsersPage';

export function App() {
  return (
    <Routes>
      <Route path="/connexion" element={<LoginPage />} />
      <Route path="/installation" element={<SetupPage />} />
      {/* Pages d'impression : hors de la mise en page applicative */}
      <Route
        path="/impression/etiquettes/:orderId"
        element={
          <RequireAuth roles={ORDER_READ_ROLES} module="demandes">
            <LabelsPrintPage />
          </RequireAuth>
        }
      />
      <Route
        path="/impression/proforma"
        element={
          <RequireAuth roles={REGISTRATION_WRITE_ROLES} module="demandes">
            <ProformaPrintPage />
          </RequireAuth>
        }
      />
      <Route
        path="/impression/recu/:paymentId"
        element={
          <RequireAuth roles={BILLING_READ_ROLES} module="caisse">
            <ReceiptPrintPage />
          </RequireAuth>
        }
      />
      <Route
        path="/impression/retrocessions/releve/:prescriberId"
        element={
          <RequireAuth roles={COMMISSION_READ_ROLES} module="caisse">
            <CommissionStatementPrintPage />
          </RequireAuth>
        }
      />
      <Route
        path="/impression/retrocessions/versement/:payoutId"
        element={
          <RequireAuth roles={COMMISSION_READ_ROLES} module="caisse">
            <PrescriberPayoutPrintPage />
          </RequireAuth>
        }
      />
      <Route
        path="/impression/finance/bon/:id"
        element={
          <RequireAuth roles={FINANCE_CASH_ROLES} module="finance">
            <CashOperationPrintPage />
          </RequireAuth>
        }
      />
      <Route
        path="/impression/finance/:code"
        element={
          <RequireAuth roles={FINANCE_CASH_ROLES} module="finance">
            <FinanceReportPrintPage />
          </RequireAuth>
        }
      />
      <Route
        path="/impression/habilitation/:id"
        element={
          <RequireAuth>
            <TrainingCertificatePrintPage />
          </RequireAuth>
        }
      />
      <Route
        path="/impression/caisse/:id"
        element={
          <RequireAuth roles={BILLING_READ_ROLES} module="caisse">
            <CashSessionPrintPage />
          </RequireAuth>
        }
      />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="formation" element={<TrainingPage />} />
        <Route path={CHANGE_PASSWORD_PATH} element={<ChangePasswordPage />} />
        <Route
          path="patients"
          element={
            <RequireAuth roles={ORDER_READ_ROLES} module="patients">
              <PatientsPage />
            </RequireAuth>
          }
        />
        <Route
          path="prescripteurs"
          element={
            <RequireAuth roles={PATIENT_READ_ROLES} module="prescripteurs">
              <PrescribersPage />
            </RequireAuth>
          }
        />
        <Route
          path="demandes"
          element={
            <RequireAuth roles={ORDER_READ_ROLES} module="demandes">
              <OrdersPage />
            </RequireAuth>
          }
        />
        <Route
          path="demandes/nouvelle"
          element={
            <RequireAuth roles={ORDER_ENTRY_ROLES} module="demandes">
              <NewOrderPage />
            </RequireAuth>
          }
        />
        <Route
          path="demandes/:id"
          element={
            <RequireAuth roles={ORDER_READ_ROLES} module="demandes">
              <OrderDetailPage />
            </RequireAuth>
          }
        />
        <Route
          path="echantillons"
          element={
            <RequireAuth roles={SAMPLE_COLLECT_ROLES} module="echantillons">
              <SamplesPage />
            </RequireAuth>
          }
        />
        <Route
          path="paillasses"
          element={
            <RequireAuth roles={ANALYSIS_ROLES} module="paillasses">
              <WorklistPage />
            </RequireAuth>
          }
        />
        <Route
          path="resultats/:orderId"
          element={
            <RequireAuth roles={PATIENT_READ_ROLES}>
              <ResultsEntryPage />
            </RequireAuth>
          }
        />
        <Route
          path="qualite/ciq"
          element={
            <RequireAuth roles={QC_READ_ROLES} module="ciq">
              <QcPage />
            </RequireAuth>
          }
        />
        <Route
          path="qualite/ciq/levey-jennings/:targetId"
          element={
            <RequireAuth roles={QC_READ_ROLES} module="ciq">
              <LeveyJenningsPage />
            </RequireAuth>
          }
        />
        <Route
          path="qualite/non-conformites"
          element={
            <RequireAuth module="non-conformites">
              <QualityIssuesPage />
            </RequireAuth>
          }
        />
        <Route
          path="qualite/indicateurs"
          element={
            <RequireAuth roles={INDICATORS_ROLES} module="indicateurs">
              <IndicatorsPage />
            </RequireAuth>
          }
        />
        <Route
          path="statistiques"
          element={
            <RequireAuth roles={STATISTICS_PAGE_ROLES} module="statistiques">
              <StatisticsPage />
            </RequireAuth>
          }
        />
        <Route
          path="interoperabilite"
          element={
            <RequireAuth roles={INTEROP_READ_ROLES} module="interoperabilite">
              <InteropPage />
            </RequireAuth>
          }
        />
        <Route
          path="automates"
          element={
            <RequireAuth roles={INSTRUMENT_READ_ROLES} module="automates">
              <InstrumentsPage />
            </RequireAuth>
          }
        />
        <Route
          path="automates/:id"
          element={
            <RequireAuth roles={INSTRUMENT_READ_ROLES} module="automates">
              <InstrumentDetailPage />
            </RequireAuth>
          }
        />
        <Route
          path="caisse"
          element={
            <RequireAuth roles={BILLING_READ_ROLES} module="caisse">
              <CashierPage />
            </RequireAuth>
          }
        />
        <Route
          path="paie"
          element={
            <RequireAuth roles={PAYROLL_ROLES} module="paie">
              <PayrollPage />
            </RequireAuth>
          }
        />
        <Route
          path="finance"
          element={
            <RequireAuth roles={FINANCE_CASH_ROLES} module="finance">
              <FinancePage />
            </RequireAuth>
          }
        />
        <Route
          path="caisse/collaboration-medecins"
          element={
            <RequireAuth roles={COMMISSION_READ_ROLES} module="caisse">
              <PrescriberCommissionsPage />
            </RequireAuth>
          }
        />
        <Route
          path="catalogue"
          element={
            <RequireAuth module="catalogue">
              <CatalogPage />
            </RequireAuth>
          }
        />
        <Route
          path="catalogue/examens/:id"
          element={
            <RequireAuth module="catalogue">
              <ExamDetailPage />
            </RequireAuth>
          }
        />
        <Route
          path="utilisateurs"
          element={
            <RequireAuth roles={['ADMIN']} module="utilisateurs">
              <UsersPage />
            </RequireAuth>
          }
        />
        <Route
          path="audit"
          element={
            <RequireAuth roles={['ADMIN', 'QUALITE']} module="audit">
              <AuditPage />
            </RequireAuth>
          }
        />
        <Route
          path="parametres"
          element={
            <RequireAuth roles={['ADMIN']} module="parametres">
              <LabSettingsPage />
            </RequireAuth>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
