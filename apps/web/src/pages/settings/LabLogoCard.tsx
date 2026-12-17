import { useQuery } from '@tanstack/react-query';
import { ImagePlus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { LAB_LOGO_MAX_BYTES, LAB_LOGO_MIME_TYPES, type LabLogoMimeType, type LabSettingsDto } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/feedback';
import { Card } from '@/components/ui/PageHeader';
import { labLogoQuery, useDeleteLogo, useUploadLogo } from '@/features/settings';
import { errorMessage } from '@/lib/utils';

/** Fichier → base64 sans le préfixe « data:…;base64, ». */
function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    reader.readAsDataURL(file);
  });
}

/** Logo du laboratoire : imprimé en haut à gauche des résultats d'analyses. */
export function LabLogoCard({ settings }: { settings: LabSettingsDto }) {
  const logo = useQuery(labLogoQuery(settings.hasLogo));
  const upload = useUploadLogo();
  const remove = useDeleteLogo();
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  // Libère l'ancienne URL d'aperçu quand elle est remplacée.
  useEffect(() => {
    const url = logo.data;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [logo.data]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setMessage(null);
    if (!(LAB_LOGO_MIME_TYPES as readonly string[]).includes(file.type)) {
      setMessage({ tone: 'error', text: 'Choisissez une image PNG ou JPEG.' });
      return;
    }
    if (file.size > LAB_LOGO_MAX_BYTES) {
      setMessage({ tone: 'error', text: 'Le logo ne doit pas dépasser 1 Mo.' });
      return;
    }
    try {
      await upload.mutateAsync({ mimeType: file.type as LabLogoMimeType, contentBase64: await toBase64(file) });
      setMessage({ tone: 'success', text: 'Logo enregistré : il figure désormais sur les résultats imprimés.' });
    } catch (err) {
      setMessage({ tone: 'error', text: errorMessage(err) });
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  return (
    <Card className="p-6">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-500">Logo du laboratoire</h2>
      <p className="mb-4 text-sm text-slate-600">
        Imprimé en haut à gauche des résultats d’analyses. Image PNG ou JPEG de 1 Mo au plus, de préférence carrée sur fond blanc ou transparent.
      </p>
      <div className="flex flex-wrap items-center gap-6">
        <div className="flex size-28 items-center justify-center overflow-hidden rounded-md border border-dashed border-slate-300 bg-white">
          {settings.hasLogo && logo.data ? (
            <img src={logo.data} alt="Logo du laboratoire" className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="px-2 text-center text-xs text-slate-400">{settings.hasLogo && logo.isLoading ? 'Chargement…' : 'Aucun logo'}</span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <input ref={input} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
          <Button variant="secondary" icon={ImagePlus} loading={upload.isPending} onClick={() => input.current?.click()}>
            {settings.hasLogo ? 'Remplacer le logo' : 'Ajouter un logo'}
          </Button>
          {settings.hasLogo && (
            <Button
              variant="secondary"
              icon={Trash2}
              loading={remove.isPending}
              onClick={async () => {
                setMessage(null);
                try {
                  await remove.mutateAsync(undefined);
                  setMessage({ tone: 'success', text: 'Logo retiré.' });
                } catch (err) {
                  setMessage({ tone: 'error', text: errorMessage(err) });
                }
              }}
            >
              Retirer
            </Button>
          )}
        </div>
      </div>
      {message && (
        <Alert tone={message.tone} className="mt-4">
          {message.text}
        </Alert>
      )}
    </Card>
  );
}
