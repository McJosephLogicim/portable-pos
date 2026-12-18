CREATE TABLE "portable_pos"."profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"photo" text,
	"details" jsonb,
	"named" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "portable_pos"."profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "portable_pos"."images" ALTER COLUMN "business_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "portable_pos"."images" ADD COLUMN "user_id" uuid;--> statement-breakpoint
CREATE INDEX "images_user_id_index" ON "portable_pos"."images" USING btree ("user_id");--> statement-breakpoint
-- Keep what each team row held before profiles were merged, in case a value needs restoring.
CREATE TABLE "portable_pos"."member_profile_backup" AS
  SELECT id AS member_id, business_id, user_id, name, photo, details, now() AS saved_at
  FROM "portable_pos"."members" WHERE user_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "portable_pos"."member_profile_backup" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- One profile per account, from the team rows the person most likely filled in. The name skips
-- starting names made from an email; then rows with staff details, a photo, or on a business they
-- own come first. Photo and details come from the first row that has one, so nothing filled is dropped.
INSERT INTO "portable_pos"."profiles" (user_id, name, photo, details, named)
SELECT user_id,
  (array_agg(name ORDER BY typed DESC, rank))[1],
  (array_agg(photo ORDER BY rank) FILTER (WHERE photo IS NOT NULL))[1],
  (array_agg(details ORDER BY rank) FILTER (WHERE details IS NOT NULL))[1],
  bool_or(typed)
FROM (
  SELECT m.user_id, m.name, m.photo, m.details,
    m.name NOT IN ('Owner', 'New teammate') AND lower(m.name) <> lower(trim(regexp_replace(
      split_part(m.email, '@', 1), '[._-]+', ' ', 'g'))) AS typed,
    row_number() OVER (
      PARTITION BY m.user_id
      ORDER BY (m.details IS NOT NULL) DESC, (m.photo IS NOT NULL) DESC,
        (b.owner_id = m.user_id) DESC, m.created_at, m.id
    ) AS rank
  FROM "portable_pos"."members" m
  JOIN "portable_pos"."businesses" b ON b.id = m.business_id
  WHERE m.user_id IS NOT NULL
) ranked
GROUP BY user_id
ON CONFLICT (user_id) DO NOTHING;--> statement-breakpoint
-- Profile photos and ID documents belong to the account from now on.
UPDATE "portable_pos"."images" i SET user_id = m.user_id
FROM "portable_pos"."members" m
WHERE i.user_id IS NULL AND m.user_id IS NOT NULL
  AND (i.member_id = m.id OR (NOT i.private AND m.photo = '/api/images/' || i.id::text));--> statement-breakpoint
UPDATE "portable_pos"."members" m
SET name = p.name, photo = p.photo, details = p.details
FROM "portable_pos"."profiles" p
WHERE m.user_id = p.user_id
  AND (m.name, m.photo, m.details) IS DISTINCT FROM (p.name, p.photo, p.details);--> statement-breakpoint
-- Saving a joined person's name, photo or details on any team row saves their profile.
-- Joining a team (a row gaining a user) takes the profile, or starts one from that row. Until the
-- person types a name themselves (named), the name an owner gave their invite replaces a starting one.
CREATE FUNCTION "portable_pos"."member_profile_in"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  saved "portable_pos"."profiles"%ROWTYPE;
BEGIN
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' OR OLD.user_id IS DISTINCT FROM NEW.user_id THEN
    SELECT * INTO saved FROM "portable_pos"."profiles" WHERE user_id = NEW.user_id;
    IF FOUND THEN
      IF saved.named OR TG_OP = 'INSERT' THEN
        NEW.name := saved.name;
      ELSIF NEW.name IS DISTINCT FROM saved.name THEN
        UPDATE "portable_pos"."profiles" SET name = NEW.name, updated_at = now() WHERE user_id = NEW.user_id;
      END IF;
      NEW.photo := saved.photo;
      NEW.details := saved.details;
    ELSE
      INSERT INTO "portable_pos"."profiles" (user_id, name, photo, details)
      VALUES (NEW.user_id, NEW.name, NEW.photo, NEW.details)
      ON CONFLICT (user_id) DO NOTHING;
    END IF;
  ELSIF (OLD.name, OLD.photo, OLD.details) IS DISTINCT FROM (NEW.name, NEW.photo, NEW.details) THEN
    -- Only a direct save is the person's own edit; depth 2 is this trigger copying it across.
    INSERT INTO "portable_pos"."profiles" AS p (user_id, name, photo, details, named)
    VALUES (NEW.user_id, NEW.name, NEW.photo, NEW.details, OLD.name IS DISTINCT FROM NEW.name AND pg_trigger_depth() = 1)
    ON CONFLICT (user_id) DO UPDATE
      SET name = EXCLUDED.name, photo = EXCLUDED.photo, details = EXCLUDED.details,
        named = p.named OR EXCLUDED.named, updated_at = now()
      WHERE (p.name, p.photo, p.details) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.photo, EXCLUDED.details)
        OR (EXCLUDED.named AND NOT p.named);
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
-- Then copy it to the person's rows on their other businesses.
CREATE FUNCTION "portable_pos"."member_profile_out"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    UPDATE "portable_pos"."members"
    SET name = NEW.name, photo = NEW.photo, details = NEW.details
    WHERE user_id = NEW.user_id AND id <> NEW.id
      AND (name, photo, details) IS DISTINCT FROM (NEW.name, NEW.photo, NEW.details);
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "member_profile_in" BEFORE INSERT OR UPDATE OF user_id, name, photo, details
  ON "portable_pos"."members" FOR EACH ROW EXECUTE FUNCTION "portable_pos"."member_profile_in"();--> statement-breakpoint
CREATE TRIGGER "member_profile_out" AFTER INSERT OR UPDATE OF user_id, name, photo, details
  ON "portable_pos"."members" FOR EACH ROW EXECUTE FUNCTION "portable_pos"."member_profile_out"();--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portable_pos_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE portable_pos.profiles TO portable_pos_app;
    CREATE POLICY application_role ON portable_pos.profiles
      FOR ALL TO portable_pos_app USING (true) WITH CHECK (true);
  END IF;
END;
$$;
