import "dotenv/config";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const baseUrl = "http://localhost:5000";
const workshopId = process.env.WORKSHOP_ID || "f990df41-fdaa-4438-8073-6d463ea36ecb";
const phone = process.env.BOOKING_PHONE || "8799190369";
const users = [
  { label: "User 1", email: "dev@gmail.com", password: "36936900" },
  { label: "User 2", email: "dev2@gmail.com", password: "36936900" },
  { label: "User 3", email: "dev3@gmail.com", password: "36936900" },
  { label: "User 4", email: "dev4@gmail.com", password: "36936900" },
  { label: "User 5", email: "dev5@gmail.com", password: "36936900" },
];

const readBody = async (response) => {
  const raw = await response.text();
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

const getCookie = (response) => {
  const cookies = response.headers.getSetCookie?.() || [];
  return cookies.map((value) => value.split(";")[0]).join("; ")
    || response.headers.get("set-cookie")?.split(/,\s*(?=[^;,]+=)/).map((value) => value.split(";")[0]).join("; ");
};

const login = async (user) => {
  const response = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({ email: user.email, password: user.password }),
  });
  const body = await readBody(response);

  if (!response.ok) {
    throw new Error(`${user.label} login failed (HTTP ${response.status}): ${JSON.stringify(body)}`);
  }

  const cookie = getCookie(response);
  if (!cookie) throw new Error(`${user.label} login succeeded without a session cookie.`);
  return { ...user, cookie };
};

const book = async (user) => {
  try {
    const response = await fetch(`${baseUrl}/api/v1/booking`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        cookie: user.cookie,
      },
      body: JSON.stringify({ workshopId, phone, totalSeats: 1 }),
    });
    return { user: user.label, email: user.email, status: response.status, body: await readBody(response) };
  } catch (error) {
    return { user: user.label, email: user.email, status: "network_error", body: error.message };
  }
};

if (!isMainThread) {
  parentPort.postMessage({ type: "ready" });
  parentPort.once("message", async () => {
    const results = await Promise.all(workerData.users.map(book));
    parentPort.postMessage({ type: "results", results });
  });
} else {
  try {
    console.log(`Logging in all ${users.length} users at ${baseUrl}...`);
    const loggedInUsers = await Promise.all(users.map(login));
    console.log("All logins succeeded. Preparing two worker threads...");

    const groups = [[], []];
    loggedInUsers.forEach((user, index) => groups[index % 2].push(user));

    const results = await new Promise((resolve, reject) => {
      const workers = groups.map((group) => new Worker(new URL(import.meta.url), {
        workerData: { users: group },
      }));
      let readyCount = 0;
      let resultCount = 0;
      const allResults = [];

      for (const worker of workers) {
        worker.on("message", (message) => {
          if (message.type === "ready") {
            readyCount++;
            if (readyCount === workers.length) {
              console.log("Both workers are ready; sending booking requests now.");
              for (const thread of workers) thread.postMessage("start");
            }
          } else if (message.type === "results") {
            allResults.push(...message.results);
            resultCount++;
            if (resultCount === workers.length) resolve(allResults);
          }
        });
        worker.once("error", reject);
        worker.once("exit", (code) => {
          if (code !== 0) reject(new Error(`Worker exited with code ${code}.`));
        });
      }
    });

    for (const result of results) {
      console.log(`\n${result.user} (${result.email}) — HTTP ${result.status}`);
      console.log(JSON.stringify(result.body, null, 2));
    }

    const winners = results.filter((result) => result.status === 201);
    console.log(`\nResult: ${winners.length} booking(s) succeeded.`);
    for (const winner of winners) console.log(`Seat booked by: ${winner.email}`);
    if (winners.length === 0) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
