-- Self-references drizzle-kit cannot express in the table builders.
ALTER TABLE "units" ADD CONSTRAINT "units_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "units"("id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_parent_plan_fk" FOREIGN KEY ("parent_plan_id") REFERENCES "plans"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- Append-only tables: the activity log, snapshots and their export files can be inserted but never changed.
-- Deletes cascading from a deleted organization or plan are allowed (whole-tenant removal); direct deletes are not.
CREATE OR REPLACE FUNCTION openopord_reject_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % rejected', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER activity_append_only BEFORE UPDATE OR DELETE ON "activity" FOR EACH ROW EXECUTE FUNCTION openopord_reject_change();
--> statement-breakpoint
CREATE TRIGGER snapshots_append_only BEFORE UPDATE OR DELETE ON "snapshots" FOR EACH ROW EXECUTE FUNCTION openopord_reject_change();
--> statement-breakpoint
CREATE TRIGGER export_files_append_only BEFORE UPDATE OR DELETE ON "export_files" FOR EACH ROW EXECUTE FUNCTION openopord_reject_change();
