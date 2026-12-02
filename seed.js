import "dotenv/config";
import { randomBytes } from "node:crypto";
import { auth } from "./src/auth/auth.js";
import prisma from "./src/config/prisma.js";
import { createBooking } from "./src/modules/booking/booking.service.js";

const WORKSHOP_ID = "f990df41-fdaa-4438-8073-6d463ea36ecb";
const USER_COUNT = 49;
const PHONE = "8799190369";
const RUN_ID = Date.now().toString(36);
const DEMO_PASSWORD = `SeatDemo-${randomBytes(12).toString("hex")}!`;

const main = async () => {
  const workshop = await prisma.workshop.findUnique({
    where: { id: WORKSHOP_ID },
    select: { id: true, title: true },
  });

  if (!workshop) {
    throw new Error(`Workshop ${WORKSHOP_ID} was not found.`);
  }

  console.log(`Creating ${USER_COUNT} demo users for workshop: ${workshop.title}`);
  const users = [];

  // Create accounts through Better Auth so the password is hashed correctly.
  for (let index = 1; index <= USER_COUNT; index++) {
    const number = String(index).padStart(3, "0");
    const user = {
      name: `Seat Demo ${number}`,
      email: `seat-demo-${RUN_ID}-${number}@example.com`,
    };

    await auth.api.signUpEmail({
      body: { ...user, password: DEMO_PASSWORD },
      headers: new Headers({ origin: "http://localhost:5000" }),
    });
    users.push(user);
    console.log(`Created ${index}/${USER_COUNT}: ${user.email}`);
  }

  console.log(`\nSubmitting ${USER_COUNT} one-seat bookings concurrently...`);
  const results = await Promise.all(users.map(async (user) => {
    try {
      const booking = await createBooking({
        ...user,
        phone: PHONE,
        totalSeats: 1,
        workshopId: WORKSHOP_ID,
      });
      return { email: user.email, success: true, bookingId: booking.id, seat: booking.seats[0]?.seatNumber };
    } catch (error) {
      return { email: user.email, success: false, error: error.message };
    }
  }));

  const succeeded = results.filter((result) => result.success);
  const failed = results.filter((result) => !result.success);
  console.log(`\nBooking summary: ${succeeded.length} succeeded, ${failed.length} failed.`);
  for (const result of succeeded) {
    console.log(`${result.email}: seat ${result.seat ?? "(not returned)"}, booking ${result.bookingId}`);
  }
  for (const result of failed) {
    console.log(`${result.email}: FAILED — ${result.error}`);
  }

  console.log(`\nDemo account password (same for all 49): ${DEMO_PASSWORD}`);
  if (failed.length) process.exitCode = 1;
};

try {
  await main();
} catch (error) {
  console.error("Seed run failed:", error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
