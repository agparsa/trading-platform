-- Signing in with Google, Apple or Facebook: which provider account opens
-- which person's account here. See docs/external-sign-in.md.

CREATE TYPE "IdentityProvider" AS ENUM ('GOOGLE', 'APPLE', 'FACEBOOK');

-- Everybody who exists today chose a password when they registered.
ALTER TABLE "users" ADD COLUMN "password_set" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "external_identities" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" "IdentityProvider" NOT NULL,
    "subject" TEXT NOT NULL,
    "email" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(6),

    CONSTRAINT "external_identities_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "external_identities_user_id_idx" ON "external_identities"("user_id");

-- One provider account opens one account per firm, and a person connects one
-- account of each provider.
CREATE UNIQUE INDEX "external_identities_tenant_id_provider_subject_key"
  ON "external_identities"("tenant_id", "provider", "subject");
CREATE UNIQUE INDEX "external_identities_tenant_id_user_id_provider_key"
  ON "external_identities"("tenant_id", "user_id", "provider");

ALTER TABLE "external_identities" ADD CONSTRAINT "external_identities_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "external_identities" ADD CONSTRAINT "external_identities_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An empty subject would be one account that everybody signs in to.
ALTER TABLE "external_identities" ADD CONSTRAINT "external_identities_subject_not_empty"
  CHECK (length(btrim("subject")) > 0);

-- Row-level security, as on every tenant-scoped table.
ALTER TABLE "external_identities" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "external_identities_tenant_isolation" ON "external_identities";
CREATE POLICY "external_identities_tenant_isolation" ON "external_identities"
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());
