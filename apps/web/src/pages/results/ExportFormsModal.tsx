import { FileSpreadsheet } from 'lucide-react';
import { useState } from 'react';
import { COMPLEMENTARY_FORM_LABELS, todayIso, type ComplementaryFormKind } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/Modal';
import { downloadComplementaryForms } from '@/features/complementaryForms';
import { errorMessage } from '@/lib/utils';

/** Export Excel des fiches complémentaires du service, par type et par période de réception des échantillons. */
export function ExportFormsModal({ open, kinds, onClose }: { open: boolean; kinds: ComplementaryFormKind[]; onClose: () => void }) {
  const [kind, setKind] = useState<ComplementaryFormKind | null>(null);
  const [from, setFrom] = useState(() => `${todayIso().slice(0, 7)}-01`);
  const [to, setTo] = useState(() => todayIso());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = kind ?? kinds[0];

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await downloadComplementaryForms(selected, from, to);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Exporter les fiches complémentaires"
      description="Un examen par ligne, avec son résultat et sa fiche. Le fichier contient le code du patient, pas son nom."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button icon={FileSpreadsheet} loading={busy} disabled={!from || !to || from > to} onClick={() => void run()}>
            Exporter en Excel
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
        <SelectField label="Fiches" value={selected} onChange={(e) => setKind(e.target.value as ComplementaryFormKind)} containerClassName="sm:col-span-2">
          {kinds.map((k) => (
            <option key={k} value={k}>
              {COMPLEMENTARY_FORM_LABELS[k]}
            </option>
          ))}
        </SelectField>
        <TextField label="Échantillons reçus du" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        <TextField label="au" type="date" value={to} max={todayIso()} onChange={(e) => setTo(e.target.value)} />
      </div>
    </Modal>
  );
}
