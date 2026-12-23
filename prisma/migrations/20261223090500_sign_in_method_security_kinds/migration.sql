-- A provider account connected or disconnected, in the person's security feed.
--
-- Its own migration because `ALTER TYPE … ADD VALUE` and a use of the new value
-- cannot share a transaction on PostgreSQL.
ALTER TYPE "SecurityEventKind" ADD VALUE IF NOT EXISTS 'SIGN_IN_METHOD_ADDED';
ALTER TYPE "SecurityEventKind" ADD VALUE IF NOT EXISTS 'SIGN_IN_METHOD_REMOVED';
