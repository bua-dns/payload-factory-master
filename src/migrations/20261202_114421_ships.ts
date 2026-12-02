import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "ships" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"import_key" varchar,
  	"label_default" varchar,
  	"label_en" varchar,
  	"label_de" varchar,
  	"description_en" varchar,
  	"description_de" varchar,
  	"instance_of_label_default" varchar,
  	"instance_of_label_en" varchar,
  	"instance_of_label_de" varchar,
  	"vessel_class_label_default" varchar,
  	"vessel_class_label_en" varchar,
  	"vessel_class_label_de" varchar,
  	"country_of_origin_label_default" varchar,
  	"country_of_origin_label_en" varchar,
  	"country_of_origin_label_de" varchar,
  	"manufacturer_label_default" varchar,
  	"manufacturer_label_en" varchar,
  	"manufacturer_label_de" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "ships_id" integer;
  CREATE UNIQUE INDEX "ships_import_key_idx" ON "ships" USING btree ("import_key");
  CREATE INDEX "ships_updated_at_idx" ON "ships" USING btree ("updated_at");
  CREATE INDEX "ships_created_at_idx" ON "ships" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_ships_fk" FOREIGN KEY ("ships_id") REFERENCES "public"."ships"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_ships_id_idx" ON "payload_locked_documents_rels" USING btree ("ships_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ships" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "ships" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_ships_fk";
  
  DROP INDEX "payload_locked_documents_rels_ships_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "ships_id";`)
}
