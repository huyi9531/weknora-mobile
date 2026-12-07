-- One physical card used to be able to occupy two rows, because the identity key
-- was the raw MAC string: the same card reported as `D1:A1:D6:00:00:01` on one
-- phone and `d1a1d6000001` on another produced two bindings, one per account, and
-- both passed the upload ownership check.
--
-- Canonical identity = upper case, separators removed. The service normalizes the
-- same way (card_binding.go normalizeMAC), so new writes cannot drift again.

-- Collapse rows that differ only in MAC formatting: keep the earliest binding.
DELETE FROM card_bindings
WHERE id NOT IN (
    SELECT id FROM (
        SELECT id,
               ROW_NUMBER() OVER (
                   PARTITION BY UPPER(REPLACE(REPLACE(REPLACE(REPLACE(mac, ':', ''), '-', ''), '.', ''), ' ', ''))
                   ORDER BY bound_at ASC, created_at ASC
               ) AS rn
        FROM card_bindings
    ) ranked
    WHERE ranked.rn = 1
);

UPDATE card_bindings
SET mac = UPPER(REPLACE(REPLACE(REPLACE(REPLACE(mac, ':', ''), '-', ''), '.', ''), ' ', ''));

UPDATE card_bindings SET sn = TRIM(sn) WHERE sn IS NOT NULL;
