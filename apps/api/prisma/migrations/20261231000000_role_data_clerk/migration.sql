-- Rôle « Data clerk » : saisie des bons de demande de charge virale et de PCR-DNA (EID).
-- Migration séparée : une valeur ajoutée à un type énuméré n'est utilisable qu'après validation de la transaction.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'DATA_CLERK';
