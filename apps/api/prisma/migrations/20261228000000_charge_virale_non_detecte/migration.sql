-- Charge virale sans cible détectée : un résultat numérique peut porter le seul texte « Non détecté », à la place du nombre.
ALTER TABLE "test_results" DROP CONSTRAINT "test_results_value_by_type";
ALTER TABLE "test_results" ADD CONSTRAINT "test_results_value_by_type" CHECK (
    ("result_type" = 'NUMERIC' AND ("text_value" IS NULL OR ("text_value" = 'Non détecté' AND "numeric_value" IS NULL AND "qualifier" IS NULL)))
 OR ("result_type" <> 'NUMERIC' AND "numeric_value" IS NULL AND "qualifier" IS NULL)
);
