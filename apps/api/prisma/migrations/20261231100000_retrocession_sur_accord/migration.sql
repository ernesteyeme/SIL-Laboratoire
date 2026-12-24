-- La rétrocession n'est plus automatique : elle est accordée prescripteur par prescripteur.
ALTER TABLE "prescribers" ADD COLUMN "commission_enabled" BOOLEAN NOT NULL DEFAULT false;

-- Restent bénéficiaires : ceux qui ont un taux propre, ou au moins un versement non annulé.
-- Les paiements déjà encaissés gardent leur taux figé : aucune somme due n'est modifiée.
UPDATE "prescribers" p
SET "commission_enabled" = true
WHERE COALESCE(p."commission_percent", 0) > 0
   OR (p."commission_percent" IS NULL
       AND EXISTS (SELECT 1 FROM "prescriber_payouts" v WHERE v."prescriber_id" = p."id" AND v."status" = 'RECORDED'));

CREATE OR REPLACE VIEW "v_prescriber_commission_payments" AS
SELECT
    p."id"                  AS "payment_id",
    p."number"              AS "payment_number",
    p."received_at",
    p."amount",
    r."percent"             AS "commission_percent",
    ROUND(p."amount" * r."percent" / 100, 2) AS "commission_amount",
    i."id"                  AS "invoice_id",
    i."number"              AS "invoice_number",
    o."id"                  AS "order_id",
    o."number"              AS "order_number",
    o."patient_id",
    o."prescriber_id"
FROM "payments" p
JOIN "invoices" i ON i."id" = p."invoice_id"
JOIN "lab_orders" o ON o."id" = i."order_id"
LEFT JOIN "prescribers" pr ON pr."id" = o."prescriber_id"
LEFT JOIN "lab_settings" ls ON ls."id" = 1
-- Taux figé au paiement ; à défaut (prescripteur ajouté après coup), taux actuel si la rétrocession est accordée, sinon 0.
CROSS JOIN LATERAL (
    SELECT CASE WHEN o."prescriber_id" IS NULL THEN 0
                ELSE COALESCE(p."commission_percent",
                              CASE WHEN pr."commission_enabled" THEN COALESCE(pr."commission_percent", ls."prescriber_commission_percent", 10) ELSE 0 END)
           END AS "percent"
) r
WHERE p."cancelled_at" IS NULL
  AND i."status" <> 'CANCELLED'
  AND o."status" <> 'CANCELLED';
