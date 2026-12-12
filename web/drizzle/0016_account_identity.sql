ALTER TABLE "projects"
  ADD COLUMN "brand_of" text,
  ADD COLUMN "brand" jsonb,
  ADD COLUMN "account_label" text,
  ADD COLUMN "archived" boolean DEFAULT false NOT NULL,
  ADD CONSTRAINT "project_brand_source" FOREIGN KEY ("network", "brand_of") REFERENCES "projects" ("network", "slug");
