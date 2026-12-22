import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';

/** Avertissement affiché pendant la dernière minute avant la déconnexion automatique. */
export function IdleWarning({ secondsLeft, onStay }: { secondsLeft: number; onStay: () => void }) {
  return (
    <Modal
      open
      title="Êtes-vous toujours là ?"
      onClose={onStay}
      footer={
        <Button type="button" onClick={onStay}>
          Rester connecté
        </Button>
      }
    >
      <p className="text-sm text-slate-700">
        Sans activité de votre part, la session sera fermée dans <strong className="tabular-nums">{secondsLeft} s</strong>. Les saisies
        non enregistrées seront perdues.
      </p>
    </Modal>
  );
}
