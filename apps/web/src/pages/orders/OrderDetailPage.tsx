import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Ban, EyeOff, FlaskConical, Info, Printer, Wallet } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { computeAge, isDataClerkOnly, RESULTS_PRINT_ROLES, SEX_LABELS } from '@lims/shared';
import { CASHIER_ROLES, PATIENT_READ_ROLES, REGISTRATION_WRITE_ROLES, SAMPLE_COLLECT_ROLES } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { InvoiceStatusBadge, OrderStatusBadge, PriorityBadge } from '@/components/labels';
import { SampleCard } from '@/components/samples/SampleCard';
import { Button } from '@/components/ui/Button';
import { Alert, LoadingBlock } from '@/components/ui/feedback';
import { Card } from '@/components/ui/PageHeader';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { openPrint } from '@/features/billing';
import { openResultsPrint } from '@/features/results';
import { orderQuery, useCancelOrder, useCollectPending } from '@/features/orders';
import { settingsQuery } from '@/features/settings';
import { errorMessage, formatDateTime, formatMoney, formatTurnaround } from '@/lib/utils';
import { InvoiceModal } from '../cashier/CashierPage';
import { NotFoundPage } from '../NotFoundPage';
import { ComplementaryFormPanel } from '../results/ComplementaryFormPanel';

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const { user, hasRole, hasModule } = useAuth();
  /** Data clerk : date de prélèvement recopiée du bon (pas de prélèvement automatique), puis fiche complémentaire. */
  const clerk = isDataClerkOnly(user?.roles ?? []);
  const { data: order, isLoading, isError, error } = useQuery(orderQuery(id));
  const settings = useQuery(settingsQuery);
  const cancel = useCancelOrder();
  const justCreated = !!(location.state as { justCreated?: boolean } | null)?.justCreated;
  const [notice, setNotice] = useState<string | null>(
    !justCreated
      ? null
      : clerk
        ? 'Demande enregistrée. Indiquez la date de prélèvement du bon, remplissez la fiche complémentaire, puis imprimez l’étiquette.'
        : 'Demande enregistrée. Encaissez puis imprimez les étiquettes des échantillons.',
  );
  const [cancelOpen, setCancelOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const isCashier = hasRole(...CASHIER_ROLES) && hasModule('caisse');
  /** Caisse intégrée à la réception : la facture s'ouvre pour encaissement dès l'enregistrement de la demande. */
  const [payOpen, setPayOpen] = useState(justCreated);

  // Prélèvement automatique dès l'enregistrement quand le paiement préalable n'est pas exigé (ou demande urgente,
  // ou facture déjà soldée) ; sinon il est enregistré automatiquement à l'encaissement complet.
  const collectPending = useCollectPending();
  const autoCollected = useRef(false);
  useEffect(() => {
    if (!justCreated || autoCollected.current || !order || !settings.data || clerk || !hasRole(...SAMPLE_COLLECT_ROLES)) return;
    const pending = order.samples.some((s) => s.status === 'PENDING_COLLECTION');
    const paymentFirst = settings.data.requirePaymentBeforeCollection && order.priority !== 'URGENT' && order.invoice?.status !== 'PAID';
    if (!pending || paymentFirst) return;
    autoCollected.current = true;
    collectPending
      .mutateAsync(order.id)
      .then((r) => r.collected > 0 && setNotice(`Demande enregistrée. Prélèvement enregistré automatiquement (${r.collected} tube${r.collected > 1 ? 's' : ''}).`))
      .catch((err: unknown) => setNotice(`Demande enregistrée. Prélèvement non enregistré : ${errorMessage(err)}`));
  }, [justCreated, order, settings.data, clerk, hasRole, collectPending]);

  if (isLoading) return <LoadingBlock />;
  if (isError) return (error as { status?: number })?.status === 404 ? <NotFoundPage /> : <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!order) return null;

  const cancelled = order.status === 'CANCELLED';
  /** Impression des résultats : réception (toute la demande) et personnel du service (ses examens). */
  const canPrintResults = hasRole(...RESULTS_PRINT_ROLES) && (order.status === 'PARTIALLY_VALIDATED' || order.status === 'VALIDATED');
  const printResults = async () => {
    setPrinting(true);
    setPrintError(null);
    try {
      await openResultsPrint(order.id);
    } catch (err) {
      setPrintError(errorMessage(err));
    } finally {
      setPrinting(false);
    }
  };
  const currency = settings.data?.currency;
  const instructions = [...new Set(order.items.map((i) => i.patientInstructions).filter((v): v is string => !!v))];
  const canCancel = !cancelled && hasRole(...REGISTRATION_WRITE_ROLES) && !order.samples.some((s) => s.status === 'RECEIVED');
  const printableSamples = order.samples.filter((s) => s.status !== 'REJECTED' && s.examCodes.length > 0);
  const invoicePayable = !!order.invoice && order.invoice.status !== 'PAID' && order.invoice.status !== 'CANCELLED' && !cancelled;
  const paymentBlocking =
    order.paymentRequiredBeforeCollection && order.priority !== 'URGENT' && order.invoice && order.invoice.status !== 'PAID' && !cancelled;

  return (
    <div className="mx-auto max-w-6xl">
      <Link to="/demandes" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-700">
        <ArrowLeft className="size-4" /> Demandes
      </Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-sm font-semibold text-white">{order.number}</span>
            <PriorityBadge priority={order.priority} />
            <OrderStatusBadge status={order.status} />
          </div>
          <h1 className="mt-2 text-xl font-semibold text-slate-900">{order.patient.fullName}</h1>
          <p className="text-sm text-slate-500">
            <span className="font-mono">{order.patient.code}</span> · {SEX_LABELS[order.patient.sex]}
            {order.patient.birthDate && ` · ${computeAge(order.patient.birthDate).label}${order.patient.birthDateEstimated ? ' (est.)' : ''}`}
            {order.patient.phone && ` · ${order.patient.phone}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {printableSamples.length > 0 && !cancelled && (
            <Button icon={Printer} onClick={() => openPrint(`/impression/etiquettes/${order.id}`)}>
              Imprimer les étiquettes ({printableSamples.length})
            </Button>
          )}
          {hasRole(...PATIENT_READ_ROLES) && order.samples.some((s) => s.status === 'RECEIVED') && (
            <Link
              to={`/resultats/${order.id}`}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <FlaskConical className="size-4" aria-hidden /> Résultats
            </Link>
          )}
          {canPrintResults && (
            <Button icon={Printer} loading={printing} onClick={() => void printResults()}>
              Imprimer les résultats
            </Button>
          )}
          {isCashier && invoicePayable && (
            <Button variant="secondary" icon={Wallet} onClick={() => setPayOpen(true)}>
              Encaisser ({formatMoney(order.invoice!.balance, currency)})
            </Button>
          )}
          {canCancel && (
            <Button variant="secondary" icon={Ban} onClick={() => setCancelOpen(true)}>
              Annuler la demande
            </Button>
          )}
        </div>
      </div>

      {notice && (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      )}
      {printError && (
        <Alert tone="error" className="mb-4">
          {printError}
        </Alert>
      )}
      {cancelled && (
        <Alert tone="error" className="mb-4" title={`Demande annulée le ${formatDateTime(order.cancelledAt)}`}>
          {order.cancellationReason}
        </Alert>
      )}
      {paymentBlocking && (
        <Alert tone="warning" className="mb-4" title="Paiement requis avant le prélèvement">
          Le laboratoire exige le règlement de la part patient avant tout prélèvement (sauf urgence).{' '}
          {isCashier ? 'Encaissez la facture avant le prélèvement.' : 'Orientez le patient vers la caisse.'}
        </Alert>
      )}
      {order.hiddenItems > 0 && (
        <Alert tone="info" className="mb-4">
          <EyeOff className="mr-1 inline size-4" aria-hidden />
          {order.hiddenItems} examen{order.hiddenItems > 1 ? 's' : ''} relève{order.hiddenItems > 1 ? 'nt' : ''} d’autres services et
          n’{order.hiddenItems > 1 ? 'apparaissent' : 'apparaît'} pas ici.
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Échantillons</h2>
          {instructions.length > 0 && !cancelled && (
            <Alert tone="info" title="Préparation du patient">
              <ul className="list-inside list-disc">
                {instructions.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </Alert>
          )}
          {order.samples.map((s) => (
            <SampleCard key={s.id} sample={s} orderId={order.id} orderCancelled={cancelled} onDone={setNotice} />
          ))}
          {/* Les techniciens remplissent la fiche à la paillasse, sous l'examen. */}
          {clerk &&
            !cancelled &&
            order.items
              .filter((i) => i.complementaryForm)
              .map((i) => (
                <div key={i.id} className="space-y-2">
                  <h2 className="text-base font-semibold text-slate-900">{i.examName}</h2>
                  <ComplementaryFormPanel itemId={i.id} />
                </div>
              ))}
        </div>

        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Demande</h2>
            <dl className="space-y-2 text-sm">
              <Detail label="Enregistrée le" value={`${formatDateTime(order.createdAt)}${order.createdBy ? ` par ${order.createdBy}` : ''}`} />
              <Detail label="ESS" value={order.facilityName ?? '—'} />
              <Detail label="Prescripteur" value={order.prescriberName ?? '—'} />
              <Detail label="Renseignements cliniques" value={order.clinicalInfo ?? '—'} />
            </dl>
          </Card>

          <Card>
            <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Examens</h2>
            <ul className="divide-y divide-slate-100 text-sm">
              {order.items.map((i) => (
                <li key={i.id} className="flex justify-between gap-3 px-5 py-2">
                  <span>
                    <span className="font-mono text-xs font-semibold">{i.examCode}</span> {i.examName}
                    <span className="block text-xs text-slate-500">
                      Éch. {i.sampleNumber} · résultat sous {formatTurnaround(i.turnaroundHours)}
                      {i.panelName && <span className="font-medium text-brand-700"> · {i.panelName}</span>}
                    </span>
                  </span>
                  {/* Examen d'un bilan : facturé avec le bilan (voir la facture) */}
                  {i.unitPrice !== null && !i.panelName && <span className="whitespace-nowrap tabular-nums">{formatMoney(i.unitPrice, currency)}</span>}
                  {i.unitPrice !== null && i.panelName && <span className="whitespace-nowrap text-xs text-slate-500">inclus dans le bilan</span>}
                </li>
              ))}
            </ul>
          </Card>

          {order.invoice && (
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Facture</h2>
                <InvoiceStatusBadge status={order.invoice.status} />
              </div>
              <dl className="space-y-1 text-sm">
                <Detail label="N°" value={order.invoice.number} />
                <Detail label="Part patient" value={formatMoney(order.invoice.patientAmount, currency)} />
                <Detail label="Payé" value={formatMoney(order.invoice.paidAmount, currency)} />
                <Detail label="Reste à payer" value={formatMoney(order.invoice.balance, currency)} strong />
              </dl>
              {isCashier ? (
                <Button size="sm" variant={invoicePayable ? 'primary' : 'secondary'} icon={Wallet} className="mt-3" onClick={() => setPayOpen(true)}>
                  {invoicePayable ? 'Encaisser' : 'Voir la facture et les reçus'}
                </Button>
              ) : (
                hasModule('caisse') && (
                  <Link to={`/caisse?facture=${order.invoice.id}`} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
                    <Wallet className="size-4" /> Ouvrir en caisse
                  </Link>
                )
              )}
              {!hasModule('caisse') && order.invoice.status !== 'PAID' && order.invoice.status !== 'CANCELLED' && (
                <p className="mt-3 flex items-start gap-2 text-xs text-slate-500">
                  <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Orientez le patient vers la caisse pour le règlement.
                </p>
              )}
            </Card>
          )}
        </div>
      </div>

      {isCashier && order.invoice && (
        <InvoiceModal
          invoiceId={payOpen ? order.invoice.id : null}
          currency={currency}
          secondary={settings.data?.secondaryCurrency ?? null}
          onClose={() => setPayOpen(false)}
          onNotice={setNotice}
        />
      )}

      <ReasonModal
        open={cancelOpen}
        title={`Annuler la demande ${order.number}`}
        description="La facture sera annulée. Impossible si des paiements ont été encaissés (à faire annuler par un administrateur) ou si des échantillons sont déjà reçus."
        confirmLabel="Annuler la demande"
        danger
        placeholder="Ex. : erreur de patient, patient reparti"
        onClose={() => setCancelOpen(false)}
        onConfirm={async (reason) => {
          await cancel.mutateAsync({ id: order.id, reason });
          setNotice('Demande annulée.');
        }}
      />
    </div>
  );
}

function Detail({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-slate-500">{label}</dt>
      <dd className={`text-right ${strong ? 'font-semibold text-slate-900' : 'text-slate-800'}`}>{value}</dd>
    </div>
  );
}
