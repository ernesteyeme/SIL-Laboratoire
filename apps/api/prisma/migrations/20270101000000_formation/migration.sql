-- Formation des utilisateurs : essais de quiz (conservés tous) et habilitations délivrées après observation pratique.
CREATE TABLE "training_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "lesson_id" VARCHAR(40) NOT NULL,
    "lesson_version" INTEGER NOT NULL,
    "answers" INTEGER[] NOT NULL,
    "score" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "taken_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "training_attempts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_attempts_score_check" CHECK ("total" > 0 AND "score" BETWEEN 0 AND "total"),
    CONSTRAINT "training_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "training_attempts_user_id_lesson_id_taken_at_idx" ON "training_attempts"("user_id", "lesson_id", "taken_at");

CREATE TABLE "training_authorizations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "roles" "Role"[] NOT NULL,
    "sections" TEXT[] NOT NULL DEFAULT '{}',
    "lessons" TEXT[] NOT NULL,
    "note" VARCHAR(500) NOT NULL,
    "granted_by_id" UUID NOT NULL,
    "granted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by_id" UUID,
    "revoke_reason" VARCHAR(500),
    CONSTRAINT "training_authorizations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_authorizations_not_self_check" CHECK ("granted_by_id" <> "user_id"),
    CONSTRAINT "training_authorizations_revoke_check" CHECK (("revoked_at" IS NULL) = ("revoke_reason" IS NULL)),
    CONSTRAINT "training_authorizations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "training_authorizations_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "training_authorizations_user_id_granted_at_idx" ON "training_authorizations"("user_id", "granted_at");
