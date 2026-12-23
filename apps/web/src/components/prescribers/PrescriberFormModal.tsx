import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { createPrescriberSchema, type CreatePrescriberInput, type PrescriberDto } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/Modal';
import { useCreatePrescriber, useUpdatePrescriber } from '@/features/prescribers';
import { enterToNextField } from '@/lib/enterNavigation';
import { applyApiFieldErrors, errorMessage } from '@/lib/utils';

const FIELDS = ['title', 'lastName', 'firstName', 'specialty', 'facility', 'phone', 'email', 'licenseNumber'] as const;

/** Création ou modification d'un prescripteur (écran Prescripteurs, ou ajout depuis la fiche patient). */
export function PrescriberFormModal({
  open,
  prescriber,
  initialName = '',
  onClose,
  onSaved,
}: {
  open: boolean;
  prescriber: PrescriberDto | null;
  /** Nom proposé à la création (texte déjà recherché) */
  initialName?: string;
  onClose: () => void;
  onSaved: (p: PrescriberDto, created: boolean) => void;
}) {
  const create = useCreatePrescriber();
  const update = useUpdatePrescriber();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, reset, setError, formState: { errors } } = useForm<CreatePrescriberInput>({
    resolver: zodResolver(createPrescriberSchema),
  });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset({
      title: prescriber?.title ?? 'Dr',
      lastName: prescriber?.lastName ?? initialName,
      firstName: prescriber?.firstName ?? '',
      specialty: prescriber?.specialty ?? '',
      facility: prescriber?.facility ?? '',
      phone: prescriber?.phone ?? '',
      email: prescriber?.email ?? '',
      licenseNumber: prescriber?.licenseNumber ?? '',
    });
  }, [open, prescriber, initialName, reset]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const saved = prescriber
        ? await update.mutateAsync({ id: prescriber.id, body: values })
        : await create.mutateAsync(values);
      onSaved(saved, !prescriber);
      onClose();
    } catch (error) {
      if (!applyApiFieldErrors(error, setError, FIELDS)) setFormError(errorMessage(error));
    }
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={prescriber ? `Modifier ${prescriber.displayName}` : 'Nouveau prescripteur'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="prescriber-form" loading={create.isPending || update.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="prescriber-form" onSubmit={onSubmit} onKeyDown={enterToNextField} noValidate className="grid gap-4 sm:grid-cols-3">
        {formError && (
          <Alert tone="error" className="sm:col-span-3">
            {formError}
          </Alert>
        )}
        <TextField label="Titre" placeholder="Dr, Pr, Inf." error={errors.title?.message} {...register('title')} />
        <TextField label="Nom" required error={errors.lastName?.message} {...register('lastName')} />
        <TextField label="Prénom" error={errors.firstName?.message} {...register('firstName')} />
        <TextField label="Spécialité" error={errors.specialty?.message} {...register('specialty')} />
        <TextField label="Structure" containerClassName="sm:col-span-2" error={errors.facility?.message} {...register('facility')} />
        <TextField label="Téléphone" type="tel" error={errors.phone?.message} {...register('phone')} />
        <TextField label="E-mail" type="email" error={errors.email?.message} {...register('email')} />
        <TextField label="N° d’Ordre" error={errors.licenseNumber?.message} {...register('licenseNumber')} />
      </form>
    </Modal>
  );
}
