-- The canonical form is lossy: `D1:A1:D6:00:00:01` and `d1a1d6000001` both became
-- `D1A1D6000001`, so the original spelling cannot be restored. The collapse of
-- duplicate rows is likewise intentional and one-way. Rolling back therefore only
-- means "stop normalizing new rows", which is a code change, not a schema one.
SELECT 1;
