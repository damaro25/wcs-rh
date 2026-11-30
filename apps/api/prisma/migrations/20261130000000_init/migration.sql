-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "app";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "audit";

-- Global synchronisation counter: every insert/update of a synchronised row takes the next value.
-- Desktops pull "everything with row_version > cursor" (see docs/architecture/sync.md).
CREATE SEQUENCE "app"."row_version_seq" AS BIGINT START WITH 1 INCREMENT BY 1;

-- CreateEnum
CREATE TYPE "app"."Role" AS ENUM ('SUPER_ADMIN', 'HR_DIRECTOR', 'SITE_HR', 'MANAGER', 'EMPLOYEE', 'AUDITOR');

-- CreateEnum
CREATE TYPE "app"."Population" AS ENUM ('PERMANENT', 'FIXED_TERM', 'DAILY');

-- CreateEnum
CREATE TYPE "app"."EmployeeStatus" AS ENUM ('ACTIVE', 'EXITED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "app"."Gender" AS ENUM ('F', 'M');

-- CreateEnum
CREATE TYPE "app"."Currency" AS ENUM ('GNF', 'USD');

-- CreateEnum
CREATE TYPE "app"."Locale" AS ENUM ('fr', 'en', 'zh');

-- CreateEnum
CREATE TYPE "app"."RuleDomain" AS ENUM ('FIXED_TERM_CONTRACT', 'TRIAL_PERIOD', 'LEAVE_ACCRUAL', 'OVERTIME', 'DOCUMENT_EXPIRY');

-- CreateEnum
CREATE TYPE "app"."LegalStatus" AS ENUM ('PLACEHOLDER', 'VALIDATED');

-- CreateEnum
CREATE TYPE "app"."ClientType" AS ENUM ('WEB', 'DESKTOP');

-- CreateTable
CREATE TABLE "app"."site" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Africa/Conakry',
    "offline_enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "row_version" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "site_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."department" (
    "id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "row_version" BIGINT NOT NULL DEFAULT 0,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."position" (
    "id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "category" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "row_version" BIGINT NOT NULL DEFAULT 0,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "position_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."employee" (
    "id" UUID NOT NULL,
    "employee_number" VARCHAR(30) NOT NULL,
    "last_name" VARCHAR(100) NOT NULL,
    "first_names" VARCHAR(150) NOT NULL,
    "gender" "app"."Gender" NOT NULL,
    "birth_date" DATE NOT NULL,
    "nationality" CHAR(2) NOT NULL,
    "population" "app"."Population" NOT NULL,
    "status" "app"."EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
    "hire_date" DATE NOT NULL,
    "site_id" UUID NOT NULL,
    "department_id" UUID,
    "position_id" UUID,
    "manager_id" UUID,
    "phone" VARCHAR(30),
    "email" VARCHAR(254),
    "id_number_enc" BYTEA,
    "id_number_hmac" CHAR(64),
    "base_salary_enc" BYTEA,
    "salary_currency" "app"."Currency",
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,
    "row_version" BIGINT NOT NULL DEFAULT 0,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."user_account" (
    "id" UUID NOT NULL,
    "login" VARCHAR(254) NOT NULL,
    "email" VARCHAR(254),
    "display_name" VARCHAR(120) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "app"."Role" NOT NULL,
    "employee_id" UUID,
    "locale" "app"."Locale" NOT NULL DEFAULT 'fr',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "must_change_password" BOOLEAN NOT NULL DEFAULT true,
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "token_version" INTEGER NOT NULL DEFAULT 1,
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."user_site_scope" (
    "user_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,

    CONSTRAINT "user_site_scope_pkey" PRIMARY KEY ("user_id","site_id")
);

-- CreateTable
CREATE TABLE "app"."refresh_token" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "client_type" "app"."ClientType" NOT NULL,
    "user_agent" VARCHAR(300),
    "ip" VARCHAR(64),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "replaced_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_token_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."rule_set" (
    "id" UUID NOT NULL,
    "domain" "app"."RuleDomain" NOT NULL,
    "params" JSONB NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "legal_status" "app"."LegalStatus" NOT NULL DEFAULT 'PLACEHOLDER',
    "note" TEXT,
    "approved_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "rule_set_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit"."audit_log" (
    "seq" BIGSERIAL NOT NULL,
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" UUID,
    "actor_login" VARCHAR(254),
    "actor_role" "app"."Role",
    "action" VARCHAR(60) NOT NULL,
    "entity" VARCHAR(60) NOT NULL,
    "entity_id" VARCHAR(64),
    "site_id" UUID,
    "before" JSONB,
    "after" JSONB,
    "meta" JSONB,
    "ip" VARCHAR(64),
    "prev_hash" CHAR(64) NOT NULL,
    "hash" CHAR(64) NOT NULL,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("seq")
);

-- CreateIndex
CREATE UNIQUE INDEX "site_code_key" ON "app"."site"("code");

-- CreateIndex
CREATE INDEX "department_site_id_idx" ON "app"."department"("site_id");

-- CreateIndex
CREATE UNIQUE INDEX "department_site_id_code_key" ON "app"."department"("site_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "position_department_id_code_key" ON "app"."position"("department_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "employee_employee_number_key" ON "app"."employee"("employee_number");

-- CreateIndex
CREATE INDEX "employee_site_id_status_idx" ON "app"."employee"("site_id", "status");

-- CreateIndex
CREATE INDEX "employee_department_id_idx" ON "app"."employee"("department_id");

-- CreateIndex
CREATE INDEX "employee_manager_id_idx" ON "app"."employee"("manager_id");

-- CreateIndex
CREATE INDEX "employee_last_name_first_names_idx" ON "app"."employee"("last_name", "first_names");

-- CreateIndex
CREATE INDEX "employee_id_number_hmac_idx" ON "app"."employee"("id_number_hmac");

-- CreateIndex
CREATE INDEX "employee_row_version_idx" ON "app"."employee"("row_version");

-- CreateIndex
CREATE UNIQUE INDEX "user_account_login_key" ON "app"."user_account"("login");

-- CreateIndex
CREATE UNIQUE INDEX "user_account_email_key" ON "app"."user_account"("email");

-- CreateIndex
CREATE UNIQUE INDEX "user_account_employee_id_key" ON "app"."user_account"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_token_token_hash_key" ON "app"."refresh_token"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_token_user_id_idx" ON "app"."refresh_token"("user_id");

-- CreateIndex
CREATE INDEX "refresh_token_family_id_idx" ON "app"."refresh_token"("family_id");

-- CreateIndex
CREATE UNIQUE INDEX "rule_set_domain_valid_from_key" ON "app"."rule_set"("domain", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "audit_log_id_key" ON "audit"."audit_log"("id");

-- CreateIndex
CREATE UNIQUE INDEX "audit_log_hash_key" ON "audit"."audit_log"("hash");

-- CreateIndex
CREATE INDEX "audit_log_occurred_at_idx" ON "audit"."audit_log"("occurred_at");

-- CreateIndex
CREATE INDEX "audit_log_actor_id_idx" ON "audit"."audit_log"("actor_id");

-- CreateIndex
CREATE INDEX "audit_log_entity_entity_id_idx" ON "audit"."audit_log"("entity", "entity_id");

-- AddForeignKey
ALTER TABLE "app"."department" ADD CONSTRAINT "department_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "app"."site"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."position" ADD CONSTRAINT "position_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "app"."department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."employee" ADD CONSTRAINT "employee_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "app"."site"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."employee" ADD CONSTRAINT "employee_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "app"."department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."employee" ADD CONSTRAINT "employee_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "app"."position"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."employee" ADD CONSTRAINT "employee_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "app"."employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."user_account" ADD CONSTRAINT "user_account_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "app"."employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."user_site_scope" ADD CONSTRAINT "user_site_scope_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app"."user_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."user_site_scope" ADD CONSTRAINT "user_site_scope_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "app"."site"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."refresh_token" ADD CONSTRAINT "refresh_token_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app"."user_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written part (not expressible in the Prisma schema)
-- ---------------------------------------------------------------------------

-- Data integrity checks
ALTER TABLE "app"."employee"
  ADD CONSTRAINT "employee_nationality_iso2" CHECK ("nationality" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "employee_hire_after_birth" CHECK ("hire_date" > "birth_date"),
  ADD CONSTRAINT "employee_not_own_manager" CHECK ("manager_id" IS NULL OR "manager_id" <> "id"),
  ADD CONSTRAINT "employee_salary_currency" CHECK (("base_salary_enc" IS NULL) = ("salary_currency" IS NULL));

ALTER TABLE "app"."rule_set"
  ADD CONSTRAINT "rule_set_valid_range" CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");

ALTER TABLE "app"."refresh_token"
  ADD CONSTRAINT "refresh_token_expiry" CHECK ("expires_at" > "created_at");

-- Accent-insensitive employee search
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE OR REPLACE FUNCTION "app"."immutable_unaccent"(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

CREATE INDEX "employee_search_trgm" ON "app"."employee"
  USING gin ("app"."immutable_unaccent"(lower("last_name" || ' ' || "first_names" || ' ' || "employee_number")) gin_trgm_ops);

-- Synchronised rows: take a fresh row_version on every insert and update, and bump updated_at on update.
CREATE OR REPLACE FUNCTION "app"."touch_row_version"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW."row_version" := nextval('app.row_version_seq');
  IF TG_OP = 'UPDATE' THEN
    NEW."updated_at" := now();
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "site_touch" BEFORE INSERT OR UPDATE ON "app"."site"
  FOR EACH ROW EXECUTE FUNCTION "app"."touch_row_version"();
CREATE TRIGGER "department_touch" BEFORE INSERT OR UPDATE ON "app"."department"
  FOR EACH ROW EXECUTE FUNCTION "app"."touch_row_version"();
CREATE TRIGGER "position_touch" BEFORE INSERT OR UPDATE ON "app"."position"
  FOR EACH ROW EXECUTE FUNCTION "app"."touch_row_version"();
CREATE TRIGGER "employee_touch" BEFORE INSERT OR UPDATE ON "app"."employee"
  FOR EACH ROW EXECUTE FUNCTION "app"."touch_row_version"();

-- Audit trail is append-only: any UPDATE, DELETE or TRUNCATE is rejected.
CREATE OR REPLACE FUNCTION "audit"."reject_mutation"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit.audit_log is append-only (% rejected)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER "audit_log_no_update" BEFORE UPDATE OR DELETE ON "audit"."audit_log"
  FOR EACH ROW EXECUTE FUNCTION "audit"."reject_mutation"();
CREATE TRIGGER "audit_log_no_truncate" BEFORE TRUNCATE ON "audit"."audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit"."reject_mutation"();

-- Read-only schema for reporting tools (Power BI, phase 2). Views are added module by module.
CREATE SCHEMA IF NOT EXISTS "bi";
