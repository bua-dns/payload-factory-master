import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ships" ADD COLUMN "instance_of_source_id" varchar;
  ALTER TABLE "ships" ADD COLUMN "vessel_class_source_id" varchar;
  ALTER TABLE "ships" ADD COLUMN "country_of_origin_source_id" varchar;
  ALTER TABLE "ships" ADD COLUMN "manufacturer_source_id" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ships" DROP COLUMN "instance_of_source_id";
  ALTER TABLE "ships" DROP COLUMN "vessel_class_source_id";
  ALTER TABLE "ships" DROP COLUMN "country_of_origin_source_id";
  ALTER TABLE "ships" DROP COLUMN "manufacturer_source_id";`)
}
