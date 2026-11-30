-- CreateEnum
CREATE TYPE "app"."MovementType" AS ENUM ('HIRE', 'ASSIGNMENT', 'EXIT', 'ARCHIVE');

-- CreateEnum
CREATE TYPE "app"."SyncOpResult" AS ENUM ('applied', 'merged', 'conflict', 'rejected');

-- CreateEnum
CREATE TYPE "app"."ConflictStatus" AS ENUM ('OPEN', 'KEPT_SERVER', 'APPLIED_LOCAL');

-- AlterTable
ALTER TABLE "app"."employee" ADD COLUMN     "exit_date" DATE,
ADD COLUMN     "exit_reason" VARCHAR(500);

-- CreateTable
CREATE TABLE "app"."employee_movement" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type" "app"."MovementType" NOT NULL,
    "effective_date" DATE NOT NULL,
    "reason" VARCHAR(500),
    "changes" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "sync_op_id" UUID,

    CONSTRAINT "employee_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."sync_operation" (
    "op_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "entity" VARCHAR(60) NOT NULL,
    "row_id" UUID NOT NULL,
    "hlc" VARCHAR(80) NOT NULL,
    "result" "app"."SyncOpResult" NOT NULL,
    "response" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_operation_pkey" PRIMARY KEY ("op_id")
);

-- CreateTable
CREATE TABLE "app"."sync_conflict" (
    "id" UUID NOT NULL,
    "op_id" UUID NOT NULL,
    "entity" VARCHAR(60) NOT NULL,
    "row_id" UUID NOT NULL,
    "site_id" UUID,
    "field" VARCHAR(60) NOT NULL,
    "local_value" JSONB,
    "base_value" JSONB,
    "server_value" JSONB,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "status" "app"."ConflictStatus" NOT NULL DEFAULT 'OPEN',
    "detected_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_by" UUID NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by" UUID,

    CONSTRAINT "sync_conflict_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_movement_employee_id_effective_date_idx" ON "app"."employee_movement"("employee_id", "effective_date");

-- CreateIndex
CREATE INDEX "sync_operation_device_id_received_at_idx" ON "app"."sync_operation"("device_id", "received_at");

-- CreateIndex
CREATE INDEX "sync_conflict_status_site_id_idx" ON "app"."sync_conflict"("status", "site_id");

-- CreateIndex
CREATE INDEX "sync_conflict_row_id_idx" ON "app"."sync_conflict"("row_id");

-- AddForeignKey
ALTER TABLE "app"."employee_movement" ADD CONSTRAINT "employee_movement_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "app"."employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written part (not expressible in schema.prisma)
-- ---------------------------------------------------------------------------

-- Movements are history: they are never changed or removed.
CREATE OR REPLACE FUNCTION app.reject_history_mutation() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '%.% is append-only (% rejected)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER employee_movement_no_update BEFORE UPDATE OR DELETE ON app.employee_movement
  FOR EACH ROW EXECUTE FUNCTION app.reject_history_mutation();

-- Existing records get their hiring event, so that every history starts with HIRE.
INSERT INTO app.employee_movement (id, employee_id, type, effective_date, reason, changes, created_at)
SELECT gen_random_uuid(), e.id, 'HIRE', e.hire_date, NULL,
       jsonb_build_object(
         'siteId', e.site_id, 'departmentId', e.department_id, 'positionId', e.position_id,
         'population', e.population, 'managerId', e.manager_id, 'status', 'ACTIVE'),
       e.created_at
  FROM app.employee e
 WHERE NOT EXISTS (SELECT 1 FROM app.employee_movement m WHERE m.employee_id = e.id AND m.type = 'HIRE');

-- Records already marked as exited get an exit event dated at their last update.
UPDATE app.employee SET exit_date = updated_at::date WHERE status <> 'ACTIVE' AND exit_date IS NULL;
INSERT INTO app.employee_movement (id, employee_id, type, effective_date, reason, changes, created_at)
SELECT gen_random_uuid(), e.id, 'EXIT', e.exit_date, NULL, jsonb_build_object('status', 'EXITED'), e.updated_at
  FROM app.employee e
 WHERE e.status <> 'ACTIVE';
