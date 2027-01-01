-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('Completed', 'Failed');

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "questionId" TEXT,
ADD COLUMN     "status" "MessageStatus" NOT NULL DEFAULT 'Completed';

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_questionId_role_key" ON "Message"("conversationId", "questionId", "role");
