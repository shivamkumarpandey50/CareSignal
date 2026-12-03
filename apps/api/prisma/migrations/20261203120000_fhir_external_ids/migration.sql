-- AlterTable
ALTER TABLE "encounters" ADD COLUMN     "external_id" TEXT;

-- AlterTable
ALTER TABLE "vitals" ADD COLUMN     "external_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "encounters_external_id_key" ON "encounters"("external_id");

-- CreateIndex
CREATE UNIQUE INDEX "vitals_external_id_key" ON "vitals"("external_id");
