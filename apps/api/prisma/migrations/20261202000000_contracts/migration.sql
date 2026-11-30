-- CreateEnum
CREATE TYPE "app"."ContractType" AS ENUM ('CDI', 'CDD', 'DAILY');

-- CreateEnum
CREATE TYPE "app"."ContractKind" AS ENUM ('INITIAL', 'RENEWAL', 'CONVERSION');

-- CreateEnum
CREATE TYPE "app"."ContractStatus" AS ENUM ('DRAFT', 'SENT_FOR_SIGNATURE', 'SIGNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "app"."TemplateKind" AS ENUM ('CONTRACT', 'AMENDMENT');

-- CreateEnum
CREATE TYPE "app"."TemplateVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateEnum
CREATE TYPE "app"."DeadlineKind" AS ENUM ('TRIAL_END', 'CONTRACT_END');

-- CreateEnum
CREATE TYPE "app"."ContractDecisionType" AS ENUM ('CONFIRM', 'EXTEND_TRIAL', 'END_TRIAL', 'RENEW', 'CONVERT', 'NOT_RENEW');

-- CreateTable
CREATE TABLE "app"."stored_file" (
    "id" UUID NOT NULL,
    "file_name" VARCHAR(200) NOT NULL,
    "mime_type" VARCHAR(120) NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "data" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "stored_file_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."contract_template" (
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "kind" "app"."TemplateKind" NOT NULL,
    "contract_type" "app"."ContractType",
    "language" "app"."Locale" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "contract_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."contract_template_version" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "app"."TemplateVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "file_id" UUID NOT NULL,
    "fields" TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "published_at" TIMESTAMPTZ(3),
    "published_by" UUID,

    CONSTRAINT "contract_template_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."employment_contract" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "type" "app"."ContractType" NOT NULL,
    "kind" "app"."ContractKind" NOT NULL,
    "status" "app"."ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "trial_months" DECIMAL(4,1),
    "trial_end_date" DATE,
    "trial_extended" BOOLEAN NOT NULL DEFAULT false,
    "position_category" VARCHAR(20),
    "base_salary_enc" BYTEA,
    "salary_currency" "app"."Currency",
    "previous_contract_id" UUID,
    "fixed_term_rule_id" UUID,
    "trial_rule_id" UUID,
    "derogation_reason" VARCHAR(1000),
    "derogation_by" UUID,
    "derogation_at" TIMESTAMPTZ(3),
    "template_version_id" UUID,
    "docx_file_id" UUID,
    "pdf_file_id" UUID,
    "signed_file_id" UUID,
    "sent_at" TIMESTAMPTZ(3),
    "signed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "row_version" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "employment_contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."contract_amendment" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "effective_date" DATE NOT NULL,
    "description" VARCHAR(2000) NOT NULL,
    "base_salary_enc" BYTEA,
    "salary_currency" "app"."Currency",
    "status" "app"."ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "template_version_id" UUID,
    "docx_file_id" UUID,
    "pdf_file_id" UUID,
    "signed_file_id" UUID,
    "signed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "contract_amendment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."contract_decision" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "deadline" "app"."DeadlineKind" NOT NULL,
    "decision" "app"."ContractDecisionType" NOT NULL,
    "note" VARCHAR(1000),
    "result_contract_id" UUID,
    "decided_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" UUID,

    CONSTRAINT "contract_decision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "contract_template_code_language_key" ON "app"."contract_template"("code", "language");

-- CreateIndex
CREATE UNIQUE INDEX "contract_template_version_template_id_version_key" ON "app"."contract_template_version"("template_id", "version");

-- CreateIndex
CREATE INDEX "employment_contract_status_end_date_idx" ON "app"."employment_contract"("status", "end_date");

-- CreateIndex
CREATE INDEX "employment_contract_status_trial_end_date_idx" ON "app"."employment_contract"("status", "trial_end_date");

-- CreateIndex
CREATE UNIQUE INDEX "employment_contract_employee_id_sequence_key" ON "app"."employment_contract"("employee_id", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "contract_amendment_contract_id_sequence_key" ON "app"."contract_amendment"("contract_id", "sequence");

-- CreateIndex
CREATE INDEX "contract_decision_contract_id_deadline_idx" ON "app"."contract_decision"("contract_id", "deadline");

-- CreateIndex
CREATE UNIQUE INDEX "contract_decision_contract_id_deadline_decided_at_key" ON "app"."contract_decision"("contract_id", "deadline", "decided_at");

-- AddForeignKey
ALTER TABLE "app"."contract_template_version" ADD CONSTRAINT "contract_template_version_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "app"."contract_template"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."employment_contract" ADD CONSTRAINT "employment_contract_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "app"."employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."contract_amendment" ADD CONSTRAINT "contract_amendment_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "app"."employment_contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."contract_decision" ADD CONSTRAINT "contract_decision_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "app"."employment_contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written part
-- ---------------------------------------------------------------------------

-- Optimistic locking of drafts: every change takes a fresh row_version, like synchronised rows.
CREATE TRIGGER employment_contract_touch BEFORE INSERT OR UPDATE ON app.employment_contract
  FOR EACH ROW EXECUTE FUNCTION app.touch_row_version();

-- Decisions taken at a deadline are evidence: never changed or removed.
CREATE TRIGGER contract_decision_no_update BEFORE UPDATE OR DELETE ON app.contract_decision
  FOR EACH ROW EXECUTE FUNCTION app.reject_history_mutation();

-- At most one published version per template.
CREATE UNIQUE INDEX contract_template_version_one_published
  ON app.contract_template_version (template_id) WHERE status = 'PUBLISHED';
