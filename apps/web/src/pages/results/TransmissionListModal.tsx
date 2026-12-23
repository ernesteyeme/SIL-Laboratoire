import { Printer } from 'lucide-react';
import { useState } from 'react';
import { todayIso } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/Modal';
import { openTransmissionList } from '@/features/results';
import { errorMessage } from '@/lib/utils';

interface Props {
  sections: { id: string; name: string }[];
  allLabel: string;
  /** Service affiché dans la paillasse, proposé par défaut */
  initialSectionId: string;
  onClose: () => void;
}

/** Impression (PDF) de la liste de transmission des échantillons, par service et par période de demande. */
export function TransmissionListModal({ sections, allLabel, initialSectionId, onClose }: Props) {
  const [sectionId, setSectionId] = useState(initialSectionId);
  const [from, setFrom] = useState(() => todayIso());
  const [to, setTo] = useState(() => todayIso());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await openTransmissionList({ sectionId: sectionId || undefined, from, to });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Liste de transmission des échantillons"
      description="Examens demandés sur la période, groupés par n° d’échantillon. NT : non traité ; T : résultats validés."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button icon={Printer} loading={busy} disabled={!from || !to || from > to} onClick={() => void run()}>
            Imprimer (PDF)
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {error && (
          <Alert tone="error" className="sm:col-span-2">
            {error}
          </Alert>
        )}
        <SelectField label="Service" value={sectionId} onChange={(e) => setSectionId(e.target.value)} containerClassName="sm:col-span-2">
          <option value="">{allLabel}</option>
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <TextField label="Demandes du" type="date" value={from} max={to || todayIso()} onChange={(e) => setFrom(e.target.value)} />
        <TextField label="au" type="date" value={to} min={from} max={todayIso()} onChange={(e) => setTo(e.target.value)} />
      </div>
    </Modal>
  );
}
