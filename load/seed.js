import "dotenv/config";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { auth } from "../src/auth/auth.js";

const { Client } = pg;
const count = Number.parseInt(process.env.SEED_USERS ?? "500", 10);
const prefix = process.env.LOAD_TEST_PREFIX ?? "load-test";
const authPrefix = `${prefix}-auth`;
const databaseUrl = process.env.DATABASE_URL;
const credentialsPath = resolve(dirname(fileURLToPath(import.meta.url)), "auth-users.json");

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required.");
}
if (!Number.isInteger(count) || count < 1 || count > 500) {
  throw new Error("SEED_USERS must be between 1 and 500.");
}
if (!/^[a-zA-Z0-9_-]+$/.test(prefix)) {
  throw new Error("LOAD_TEST_PREFIX may contain only letters, numbers, _ and -.");
}

let savedCredentials = [];
try {
  savedCredentials = JSON.parse(await readFile(credentialsPath, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const priorSet = savedCredentials.find((entry) => entry.prefix === authPrefix);
if (priorSet && process.env.LOAD_TEST_PASSWORD && priorSet.password !== process.env.LOAD_TEST_PASSWORD) {
  throw new Error("LOAD_TEST_PASSWORD differs from the password already saved for these users.");
}
const password =
  process.env.LOAD_TEST_PASSWORD ||
  priorSet?.password ||
  `LoadTest-${randomBytes(18).toString("hex")}!`;
const users = priorSet?.users?.length === count ? [...priorSet.users] : [];

const client = new Client({ connectionString: databaseUrl });

try {
  await client.connect();
  console.log(`Creating or checking ${count} Better Auth test accounts...`);

  for (let i = 1; i <= count; i++) {
    const number = String(i).padStart(3, "0");
    const name = `Load Test ${number}`;
    const email = `${authPrefix}-${number}@example.test`;
    const existing = await client.query(
      `SELECT u.id,
              EXISTS (
                SELECT 1 FROM "account" a
                WHERE a."userId" = u.id AND a."providerId" = 'credential'
              ) AS "hasPasswordAccount"
       FROM "user" u
       WHERE u.email = $1`,
      [email],
    );

    if (existing.rowCount && !existing.rows[0].hasPasswordAccount) {
      throw new Error(
        `User ${email} exists without a Better Auth password account. Use a new LOAD_TEST_PREFIX.`,
      );
    }
    if (!existing.rowCount) {
      await auth.api.signUpEmail({
        body: { name, email, password, signupRole: "user" },
        headers: new Headers({
          origin: process.env.BETTER_AUTH_URL || "http://localhost:5000",
        }),
      });
    }
    if (!users[i - 1]) users[i - 1] = { name, email };
    else Object.assign(users[i - 1], { name, email });
  }

  const credentialSets = savedCredentials.filter((entry) => entry.prefix !== authPrefix);
  credentialSets.push({
    prefix: authPrefix,
    password,
    users: users.map(({ name, email }) => ({ name, email })),
  });
  await writeFile(credentialsPath, `${JSON.stringify(credentialSets, null, 2)}\n`, {
    mode: 0o600,
  });
  console.log(`Better Auth users saved in ${credentialsPath}`);
  console.log("Keep auth-users.json private; it contains the shared test password.");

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
    const { name, email } = users[i - 1];
    const booking = await client.query(
      `INSERT INTO bookings (id, name, email, phone, "totalSeats", "workshopId", status, "createdAt")
       VALUES (md5($1 || '-read-booking-' || $2)::uuid, $3, $4, '0000000000', 1, $5, 'CONFIRMED', NOW())
       ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name, email = EXCLUDED.email
       RETURNING id`,
      [prefix, i, name, email, readWorkshopId],
    );
    users[i - 1].bookingId = booking.rows[0].id;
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
  credentialSets[credentialSets.length - 1].users = users;
  await writeFile(credentialsPath, `${JSON.stringify(credentialSets, null, 2)}\n`, {
    mode: 0o600,
  });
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
