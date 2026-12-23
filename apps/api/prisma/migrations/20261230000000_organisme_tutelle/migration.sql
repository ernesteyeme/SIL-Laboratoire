-- Organisme de tutelle (ex. programme national), imprimé au-dessus du nom du laboratoire sur les documents.
ALTER TABLE "lab_settings" ADD COLUMN "parent_organization" VARCHAR(200);
