-- CreateTable
CREATE TABLE "AskedQuestion" (
    "userId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "askedAt" TIMESTAMP(3) NOT NULL,
    "heldUntil" TIMESTAMP(3),

    CONSTRAINT "AskedQuestion_pkey" PRIMARY KEY ("userId", "conversationId", "questionId")
);

-- CreateIndex
CREATE INDEX "AskedQuestion_userId_askedAt_idx" ON "AskedQuestion"("userId", "askedAt");

-- AddForeignKey
ALTER TABLE "AskedQuestion" ADD CONSTRAINT "AskedQuestion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Supabase can expose public tables to browsers. Without this, users might delete their own rows to get around the limit.
-- The backend owns the table, so this does not affect it.
ALTER TABLE "AskedQuestion" ENABLE ROW LEVEL SECURITY;
