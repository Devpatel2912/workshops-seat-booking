/*
  Warnings:

  - You are about to drop the column `availableSeats` on the `workshops` table. All the data in the column will be lost.

*/
-- CreateEnum
CREATE TYPE "SeatStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'BOOKED');

-- AlterTable
ALTER TABLE "workshops" DROP COLUMN "availableSeats";

-- CreateTable
CREATE TABLE "seats" (
    "id" UUID NOT NULL,
    "seatNumber" INTEGER NOT NULL,
    "status" "SeatStatus" NOT NULL DEFAULT 'AVAILABLE',
    "workshopId" UUID NOT NULL,
    "bookingId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "seats_workshopId_status_idx" ON "seats"("workshopId", "status");

-- CreateIndex
CREATE INDEX "seats_bookingId_idx" ON "seats"("bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "seats_workshopId_seatNumber_key" ON "seats"("workshopId", "seatNumber");

-- AddForeignKey
ALTER TABLE "seats" ADD CONSTRAINT "seats_workshopId_fkey" FOREIGN KEY ("workshopId") REFERENCES "workshops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seats" ADD CONSTRAINT "seats_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
