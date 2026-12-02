import "dotenv/config";
import pg from "pg";

const { Client } = pg;
const count = Number.parseInt(process.env.SEED_USERS ?? "500", 10);
const prefix = process.env.LOAD_TEST_PREFIX ?? "load-test";
const databaseUrl = process.env.DATABASE_URL;

console.log(databaseUrl)

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required.");
}
if (!Number.isInteger(count) || count < 1 || count > 500) {
  throw new Error("SEED_USERS must be between 1 and 500.");
}
if (!/^[a-zA-Z0-9_-]+$/.test(prefix)) {
  throw new Error("LOAD_TEST_PREFIX may contain only letters, numbers, _ and -.");
}

const client = new Client({ connectionString: databaseUrl });

try {
  await client.connect();
  await client.query("BEGIN");

  const readWorkshop = await client.query(
    `INSERT INTO workshops (id, title, "startTime", "endTime", "seatLimit", location, "createdAt", "updatedAt")
     VALUES (md5($1 || '-read-workshop')::uuid, $1 || ' Read Load Test', '09:00', '10:00', $2, 'Load test', NOW(), NOW())
     ON CONFLICT (id) DO UPDATE SET "seatLimit" = EXCLUDED."seatLimit", "updatedAt" = NOW()
     RETURNING id`,
    [prefix, count],
  );
  const writeWorkshop = await client.query(
    `INSERT INTO workshops (id, title, "startTime", "endTime", "seatLimit", location, "createdAt", "updatedAt")
     VALUES (md5($1 || '-write-workshop')::uuid, $1 || ' Write Load Test', '11:00', '12:00', $2, 'Load test', NOW(), NOW())
     ON CONFLICT (id) DO UPDATE SET "seatLimit" = EXCLUDED."seatLimit", "updatedAt" = NOW()
     RETURNING id`,
    [prefix, count * 20],
  );

  const readWorkshopId = readWorkshop.rows[0].id;
  const writeWorkshopId = writeWorkshop.rows[0].id;

  await client.query(
    `INSERT INTO seats (id, "seatNumber", status, "workshopId", "bookingId", "createdAt", "updatedAt")
     SELECT md5($1 || '-read-seat-' || n)::uuid, n, 'AVAILABLE', $2, NULL, NOW(), NOW()
     FROM generate_series(1, $3) AS n
     ON CONFLICT ("workshopId", "seatNumber") DO NOTHING`,
    [prefix, readWorkshopId, count],
  );
  await client.query(
    `INSERT INTO seats (id, "seatNumber", status, "workshopId", "bookingId", "createdAt", "updatedAt")
     SELECT md5($1 || '-write-seat-' || n)::uuid, n, 'AVAILABLE', $2, NULL, NOW(), NOW()
     FROM generate_series(1, $3) AS n
     ON CONFLICT ("workshopId", "seatNumber") DO NOTHING`,
    [prefix, writeWorkshopId, count * 200],
  );
  await client.query(
    `UPDATE seats
     SET status = 'AVAILABLE', "bookingId" = NULL, "updatedAt" = NOW()
     WHERE "workshopId" = $1`,
    [writeWorkshopId],
  );

  for (let i = 1; i <= count; i++) {
    const id = `${prefix}-${String(i).padStart(3, "0")}`;
    const email = `${id}@example.test`;
    const bookingId = (await client.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, TRUE, NOW(), NOW())
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, "updatedAt" = NOW()
       RETURNING id`,
      [id, `Load Test ${i}`, email],
    )).rows[0].id;

    await client.query(
      `INSERT INTO bookings (id, name, email, phone, "totalSeats", "workshopId", status, "createdAt")
       VALUES (md5($1 || '-read-booking-' || $2)::uuid, $3, $4, '0000000000', 1, $5, 'CONFIRMED', NOW())
       ON CONFLICT (id) DO NOTHING`,
      [prefix, i, `Load Test ${i}`, email, readWorkshopId],
    );
    await client.query(
      `UPDATE seats
       SET status = 'BOOKED',
           "bookingId" = md5($1 || '-read-booking-' || $2)::uuid,
           "updatedAt" = NOW()
       WHERE "workshopId" = $3 AND "seatNumber" = $2`,
      [prefix, i, readWorkshopId],
    );
  }

  await client.query("COMMIT");
  console.log(`Seeded ${count} users and read bookings.`);
  console.log(`Read workshop ID: ${readWorkshopId}`);
  console.log(`Write workshop ID: ${writeWorkshopId}`);
  const firstBooking = await client.query(
    "SELECT md5($1 || '-read-booking-1')::uuid AS id",
    [prefix],
  );
  console.log(`Booking ID for user 1: ${firstBooking.rows[0].id}`);
  console.log(`Use LOAD_TEST_PREFIX=${prefix} for k6 scripts.`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
