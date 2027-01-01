-- Supabase lets anyone holding the public key read and change tables in this schema unless row level security is on.
-- With no policies, only the tables' owner gets through. The backend connects as the owner, so it is not affected.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Conversation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Message" ENABLE ROW LEVEL SECURITY;

-- IF EXISTS, because Prisma's shadow database does not have this table.
ALTER TABLE IF EXISTS "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
