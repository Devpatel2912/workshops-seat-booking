import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";
import { SharedArray } from "k6/data";

const mode = __ENV.BOOKING_API_MODE || "post";
const baseUrl = (__ENV.API_BASE_URL || "http://127.0.0.1:5000").replace(/\/$/, "");
const rate = Number(__ENV.BOOKING_RATE || 100);
const maxVUs = Number(__ENV.BOOKING_MAX_VUS || 50);
const workshopId = __ENV.WRITE_WORKSHOP_ID;
const loadPrefix = __ENV.LOAD_TEST_PREFIX || "load-test";
const authUserPrefix = __ENV.AUTH_USER_PREFIX || `${loadPrefix}-auth`;
const authUsersFile = __ENV.AUTH_USERS_FILE;
const users = authUsersFile
  ? new SharedArray("booking api users", () => {
      const sets = JSON.parse(open(authUsersFile));
      const set = sets.find((item) => item.prefix === authUserPrefix);
      if (!set) throw new Error(`No auth user set found for prefix ${authUserPrefix}.`);
      return set.users.map((user) => ({
        ...user,
        password: set.password,
      }));
    })
  : null;
const savedSessions = !authUsersFile
  ? new SharedArray("booking api sessions", () =>
      JSON.parse(open(__ENV.AUTH_COOKIES_FILE || "./auth-cookies.json")),
    )
  : null;
const sessionCount = users ? users.length : savedSessions.length;
const duration =
  mode === "post"
    ? `${Math.max(1, Math.floor(sessionCount / rate))}s`
    : __ENV.BOOKING_DURATION || "1m";

if (!["post", "get-list", "get-by-id"].includes(mode)) {
  throw new Error("BOOKING_API_MODE must be post, get-list, or get-by-id.");
}
if (!sessionCount) {
  throw new Error("Provide Better Auth users or session cookies for the API test.");
}
if (savedSessions && savedSessions.some((session) => !session.cookie)) {
  throw new Error("auth-cookies.json must contain session objects with a cookie.");
}
if (!Number.isInteger(rate) || rate < 1 || rate > 10000) {
  throw new Error("BOOKING_RATE must be an integer from 1 to 10000.");
}
if (!Number.isInteger(maxVUs) || maxVUs < 1 || maxVUs > 500) {
  throw new Error("BOOKING_MAX_VUS must be an integer from 1 to 500.");
}
if (mode === "post" && !/^[0-9a-f-]{36}$/i.test(workshopId || "")) {
  throw new Error("WRITE_WORKSHOP_ID must be a UUID for POST testing.");
}

export const options = {
  setupTimeout: "10m",
  scenarios: {
    booking_api: {
      executor: "constant-arrival-rate",
      rate,
      timeUnit: "1s",
      duration,
      preAllocatedVUs: Math.min(20, maxVUs),
      maxVUs,
    },
  },
};

export function setup() {
  if (!users) return savedSessions.map((session) => session);

  const sessions = [];
  for (const user of users) {
    const response = http.post(
      `${baseUrl}/api/auth/sign-in/email`,
      JSON.stringify({ email: user.email, password: user.password }),
      {
        headers: {
          "Content-Type": "application/json",
          Origin: baseUrl,
          "X-Forwarded-For": `198.51.100.${(sessions.length % 253) + 1}`,
        },
      },
    );
    if (response.status !== 200) {
      throw new Error(`Better Auth login failed for ${user.email}: HTTP ${response.status}`);
    }

    const cookieEntry = Object.entries(response.cookies || {}).find(
      ([name, cookies]) => /session_token/i.test(name) && cookies.length,
    );
    if (!cookieEntry) {
      throw new Error(`Better Auth did not return a session cookie for ${user.email}.`);
    }
    sessions.push({
      cookie: `${cookieEntry[0]}=${cookieEntry[1][0].value}`,
      bookingId: user.bookingId,
    });
  }
  return sessions;
}

export default function (sessions) {
  const iteration = exec.scenario.iterationInTest;
  const session =
    mode === "post"
      ? sessions[iteration]
      : sessions[(__VU - 1) % sessions.length];

  if (!session) {
    throw new Error("POST session list was exhausted; provide one unique session per request.");
  }

  const headers = {
    Cookie: session.cookie,
    "Content-Type": "application/json",
    "X-Forwarded-For": `198.51.100.${(iteration % 253) + 1}`,
  };

  let response;
  if (mode === "post") {
    response = http.post(
      `${baseUrl}/api/v1/booking/`,
      JSON.stringify({
        workshopId,
        phone: "0000000000",
        totalSeats: 1,
      }),
      { headers },
    );
    if (response.status !== 201 && iteration < 5) {
      console.error(
        `Booking API POST failed: HTTP ${response.status} — ${(response.body || "").slice(0, 500)}`,
      );
    }
    check(response, {
      "booking API returned 201": (res) => res.status === 201,
    });
  } else if (mode === "get-list") {
    response = http.get(`${baseUrl}/api/v1/booking/`, { headers });
    check(response, {
      "booking list API returned 200": (res) => res.status === 200,
    });
  } else {
    if (!session.bookingId) {
      throw new Error("Each session needs a bookingId for get-by-id mode.");
    }
    response = http.get(
      `${baseUrl}/api/v1/booking/${session.bookingId}`,
      { headers },
    );
    check(response, {
      "booking detail API returned 200": (res) => res.status === 200,
    });
  }
}
