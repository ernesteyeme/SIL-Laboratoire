import { z } from 'zod';
import { DRC_PROVINCES } from '../enums';
import { reasonSchema } from './common';

/**
 * Référentiel géographique : provinces (liste fixe), zones de santé et ESS, importés depuis un export DHIS2
 * (classeur .xlsx ou fichier .csv à trois colonnes : Province, Zone de santé, ESS).
 */

/** Valeur de la liste des ESS signifiant « ESS hors liste, saisi à la main ». */
export const OTHER_FACILITY = '__AUTRE__';

export const GEO_IMPORT_MODES = ['merge', 'replace'] as const;
export type GeoImportMode = (typeof GEO_IMPORT_MODES)[number];
export const GEO_IMPORT_MODE_LABELS: Record<GeoImportMode, string> = {
  merge: 'Compléter : ajouter les zones et ESS manquants, garder les existants',
  replace: 'Remplacer : la liste importée remplace tout le référentiel',
};

export const geoImportSchema = z
  .object({
    filename: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((n) => /\.(xlsx|csv)$/i.test(n), 'Format accepté : classeur .xlsx ou fichier .csv (enregistrez un fichier .xls au format .xlsx).'),
    contentBase64: z.string().min(10).max(4_200_000, 'Fichier trop volumineux (3 Mo au plus).'),
    mode: z.enum(GEO_IMPORT_MODES).default('merge'),
    /** Motif consigné dans la piste d'audit (obligatoire pour importer) */
    reason: reasonSchema.optional(),
  })
  .strict();
export type GeoImportInput = z.infer<typeof geoImportSchema>;

export interface GeoImportReportDto {
  /** Lignes lues (hors en-tête et lignes vides) */
  rows: number;
  /** Lignes valides retenues après dédoublonnage */
  valid: number;
  duplicates: number;
  /** Lignes écartées (province inconnue, colonne vide…) : les 50 premières */
  rejected: { line: number; reason: string; value: string }[];
  rejectedCount: number;
  provinces: { province: string; zones: number; facilities: number }[];
  /** Après import (prévisualisation : ce qui serait ajouté) */
  zonesAdded: number;
  facilitiesAdded: number;
  /** Mode « remplacer » : ce qui serait supprimé */
  zonesRemoved: number;
  facilitiesRemoved: number;
  applied: boolean;
}

export interface GeoSummaryDto {
  provinces: { province: string; zones: number; facilities: number }[];
  zones: number;
  facilities: number;
}

export const geoZonesQuerySchema = z.object({ province: z.enum(DRC_PROVINCES) }).strict();
export const geoFacilitiesQuerySchema = z.object({ province: z.enum(DRC_PROVINCES), zone: z.string().trim().min(1).max(100) }).strict();
