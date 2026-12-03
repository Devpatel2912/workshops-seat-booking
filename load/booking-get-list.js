import sql from "k6/x/sql";
import driver from "k6/x/sql/driver/postgres";
import { check } from "k6";

const db = sql.open(driver, __ENV.DATABASE_URL);
const workshopId = __ENV.READ_WORKSHOP_ID;
const prefix = __ENV.LOAD_TEST_PREFIX || "load-test";
const userCount = Number(__ENV.SEED_USERS || 500);
const maxVUs = Number(__ENV.BOOKING_MAX_VUS || 20);

if (!Number.isInteger(maxVUs) || maxVUs < 1 || maxVUs > 500) {
  throw new Error("BOOKING_MAX_VUS must be an integer from 1 to 500.");
}

export const options = {
  scenarios: {
    booking_list_reads: {
      executor: "ramping-vus",
      startVUs: 1,
      stages: [
        { duration: "30s", target: Math.max(1, Math.ceil(maxVUs * 0.25)) },
        { duration: "30s", target: Math.max(1, Math.ceil(maxVUs * 0.5)) },
        { duration: "30s", target: Math.max(1, Math.ceil(maxVUs * 0.75)) },
        { duration: "30s", target: maxVUs },
        { duration: "30s", target: 0 },
      ],
      gracefulRampDown: "10s",
    },
  },
};

export default function () {
  const email = `${prefix}-auth-${String((__VU - 1) % userCount + 1).padStart(3, "0")}@example.test`;
  const rows = db.query(
    `SELECT b.id, b.name, b.email, b.phone, b."totalSeats", b.status,
            w.id AS "workshopId", w.title,
            s.id AS "seatId", s."seatNumber", s.status AS "seatStatus"
     FROM bookings b
     JOIN workshops w ON w.id = b."workshopId"
     LEFT JOIN seats s ON s."bookingId" = b.id
     WHERE b.email = $1 AND b."workshopId" = $2::uuid
     ORDER BY b."createdAt" DESC`,
    email,
    workshopId,
  );

  check(rows, {
    "seeded booking returned": (result) => result.length > 0,
  });
}

export function teardown() {
  db.close();
}
