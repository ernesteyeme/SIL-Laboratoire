-- Rôle « Direction » (accès au module Paie et primes).
-- Migration séparée : une valeur ajoutée à un type énuméré n'est utilisable qu'après validation de la transaction.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'DIRECTION';
