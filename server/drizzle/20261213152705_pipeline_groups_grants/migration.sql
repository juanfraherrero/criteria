-- The grouping tree and the category classifier are derived, recomputed per
-- run: the writer may update and delete them.
GRANT SELECT, INSERT, UPDATE, DELETE ON groups, group_members, category_models TO thought_writer;
