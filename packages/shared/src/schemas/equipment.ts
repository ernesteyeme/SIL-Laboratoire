import { z } from 'zod';
import { reasonSchema } from './common';

/** Appareil d'un service et technique utilisée, proposé lors de la saisie des résultats. */
export const equipmentFields = {
  sectionId: z.string().uuid('Choisissez le service.'),
  name: z.string().trim().min(1, 'Indiquez le nom de l’appareil.').max(120),
  technique: z.string().trim().min(1, 'Indiquez la technique utilisée.').max(150),
};

export const createEquipmentSchema = z.object(equipmentFields).strict();
export type CreateEquipmentInput = z.infer<typeof createEquipmentSchema>;

export const updateEquipmentSchema = z
  .object({
    name: equipmentFields.name.optional(),
    technique: equipmentFields.technique.optional(),
    isActive: z.boolean().optional(),
    reason: reasonSchema.optional(),
  })
  .strict()
  .refine((d) => d.name !== undefined || d.technique !== undefined || d.isActive !== undefined, 'Aucune modification fournie.');
export type UpdateEquipmentInput = z.infer<typeof updateEquipmentSchema>;

export interface EquipmentDto {
  id: string;
  section: { id: string; name: string };
  name: string;
  technique: string;
  isActive: boolean;
  /** Examens enregistrés avec cet appareil */
  usageCount: number;
}
