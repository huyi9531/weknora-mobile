-- The card serial a recording came from. device_id already stores the BLE MAC;
-- card_sn is the stable identifier used for the ownership check on upload.
ALTER TABLE recordings ADD COLUMN card_sn VARCHAR(64) NOT NULL DEFAULT '';
