-- Account flag counts_as_cash (boolean, stored in the item's JSON like every other item field).
-- The forecast's starting balance is the sum of all switched-on asset accounts with the flag.
-- Example: spare cash is swept from the main chequing account into a savings account and back before bills,
-- so both count as starting cash. Balances are not touched.

-- Main chequing counts as cash (it already did implicitly as the "primary" account).
UPDATE items SET data = json_set(data, '$.counts_as_cash', json('true'))
 WHERE id = 'acct-1001' AND grp = 'account';

-- Every other existing account is explicitly not cash, so today's forecast total doesn't move.
UPDATE items SET data = json_set(data, '$.counts_as_cash', json('false'))
 WHERE grp = 'account' AND id NOT IN ('acct-1001', 'acct-1003')
   AND json_extract(data, '$.counts_as_cash') IS NULL;
