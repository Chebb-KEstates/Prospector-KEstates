-- Notifications can be dismissed (the × on each notice): it disappears from the
-- user's list for good.
--
-- A SOFT dismiss, on purpose: the stage follow-up sweep reads its own reminder
-- notice to know when the 24-hour warning was sent. Deleting the row would make
-- the sweep send the reminder again and push the reclaim back a day; hiding it
-- keeps the timing intact. Additive: one nullable column.
ALTER TABLE notifications ADD COLUMN dismissed_at DATETIME(3) NULL;
