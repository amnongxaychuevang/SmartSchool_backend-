-- Lao schools mark out of 10. Bring every recorded grade to that scale
-- (e.g. 77.5/100 -> 7.8/10, never below 1) and make 10 the full mark from now on.
UPDATE `grades`
SET `score` = LEAST(10, GREATEST(1, ROUND(`score` / `max_score` * 10, 1))),
    `max_score` = 10
WHERE `max_score` <> 10 AND `max_score` > 0 AND `score` IS NOT NULL;

UPDATE `grades` SET `max_score` = 10 WHERE `max_score` <> 10;

ALTER TABLE `grades` ALTER COLUMN `max_score` SET DEFAULT 10.00;
