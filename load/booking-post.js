import sql from "k6/x/sql";
import driver from "k6/x/sql/driver/postgres";
import { check } from "k6";

const db = sql.open(driver, __ENV.DATABASE_URL);
const workshopId = __ENV.WRITE_WORKSHOP_ID;
const prefix = __ENV.LOAD_TEST_PREFIX || "load-test";
const rate = Number(__ENV.BOOKING_RATE || 500);
const maxVUs = Number(__ENV.BOOKING_MAX_VUS || 100);
const duration = __ENV.BOOKING_DURATION || "2m";

if (!Number.isInteger(rate) || rate < 1 || rate > 10000) {
  throw new Error("BOOKING_RATE must be an integer from 1 to 10000 transactions per second.");
}
if (!Number.isInteger(maxVUs) || maxVUs < 1 || maxVUs > 500) {
  throw new Error("BOOKING_MAX_VUS must be an integer from 1 to 500.");
}

if (!/^[0-9a-f-]{36}$/i.test(workshopId || "")) {
  throw new Error("WRITE_WORKSHOP_ID must be a UUID.");
}
if (!/^[a-zA-Z0-9_-]+$/.test(prefix)) {
  throw new Error("LOAD_TEST_PREFIX may contain only letters, numbers, _ and -.");
}

export const options = {
  scenarios: {
    booking_writes: {
      executor: "constant-arrival-rate",
      rate,
      timeUnit: "1s",
      duration,
      preAllocatedVUs: Math.min(20, maxVUs),
      maxVUs,
    },
  },
};

export default function () {
  const email = `${prefix}-vu${__VU}-iter${__ITER}@write.example.test`;
  const query = `
     BEGIN;
     WITH chosen AS (
       SELECT id
       FROM seats
       WHERE "workshopId" = '${workshopId}'::uuid AND status = 'AVAILABLE'::"SeatStatus"
       ORDER BY "seatNumber"
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     ),
     inserted AS (
       INSERT INTO bookings (id, name, email, phone, "totalSeats", "workshopId", status, "createdAt")
       SELECT gen_random_uuid(), 'k6 load user', '${email}', '0000000000', 1, '${workshopId}'::uuid, 'CONFIRMED', NOW()
       FROM chosen
       RETURNING id, "workshopId"
     ),
     updated AS (
       UPDATE seats s
       SET status = 'BOOKED', "bookingId" = i.id, "updatedAt" = NOW()
       FROM chosen c, inserted i
       WHERE s.id = c.id
       RETURNING s.id
     )
     SELECT i.id AS "bookingId", u.id AS "seatId"
     FROM inserted i CROSS JOIN updated u;
     COMMIT;
     SELECT id AS "bookingId" FROM bookings WHERE email = '${email}';`;

  const result = db.query(query);
  check(result, {
    "booking and seat were written": (rows) => rows.length === 1,
  });
}

export function teardown() {
  db.close();
}
