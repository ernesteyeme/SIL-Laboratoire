-- Bilans (profils d'examens) : un bilan demandé à la réception crée ses examens distincts, facturés au prix du bilan.
CREATE TABLE "exam_panels" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "exam_panels_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "exam_panels_code_key" ON "exam_panels"("code");

CREATE TABLE "exam_panel_items" (
    "panel_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "exam_panel_items_pkey" PRIMARY KEY ("panel_id","exam_id")
);
CREATE INDEX "exam_panel_items_exam_id_idx" ON "exam_panel_items"("exam_id");
ALTER TABLE "exam_panel_items" ADD CONSTRAINT "exam_panel_items_panel_id_fkey" FOREIGN KEY ("panel_id") REFERENCES "exam_panels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exam_panel_items" ADD CONSTRAINT "exam_panel_items_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "order_items" ADD COLUMN "panel_id" UUID;
ALTER TABLE "order_items" ADD COLUMN "panel_name" VARCHAR(150);
CREATE INDEX "order_items_panel_id_idx" ON "order_items"("panel_id");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_panel_id_fkey" FOREIGN KEY ("panel_id") REFERENCES "exam_panels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invoice_lines" ADD COLUMN "panel_id" UUID;
CREATE INDEX "invoice_lines_panel_id_idx" ON "invoice_lines"("panel_id");
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_panel_id_fkey" FOREIGN KEY ("panel_id") REFERENCES "exam_panels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
