-- =====================================================================
-- Notifications par service : un échantillon prélevé (envoyé au service pour analyse) notifie
-- le personnel habilité au service de chacun de ses examens. Chaque personne marque ses lectures.
-- =====================================================================

CREATE TABLE "section_notifications" (
    "id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" VARCHAR(500),
    "link" VARCHAR(200),
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "sample_id" UUID,
    "order_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,

    CONSTRAINT "section_notifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "section_notifications_section_id_created_at_idx" ON "section_notifications" ("section_id", "created_at");
CREATE INDEX "section_notifications_sample_id_idx" ON "section_notifications" ("sample_id");
ALTER TABLE "section_notifications" ADD CONSTRAINT "section_notifications_section_id_fkey"
    FOREIGN KEY ("section_id") REFERENCES "lab_sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "notification_reads" (
    "notification_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "read_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_reads_pkey" PRIMARY KEY ("notification_id", "user_id")
);
CREATE INDEX "notification_reads_user_id_idx" ON "notification_reads" ("user_id");
ALTER TABLE "notification_reads" ADD CONSTRAINT "notification_reads_notification_id_fkey"
    FOREIGN KEY ("notification_id") REFERENCES "section_notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_reads" ADD CONSTRAINT "notification_reads_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
