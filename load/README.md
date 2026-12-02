# PostgreSQL booking load tests

These k6 scripts connect directly to PostgreSQL and run SQL. They do not call the booking API. Results measure database query throughput and timing, not API performance.

## Files

- `seed.js`: creates up to 500 users, bookings, two workshops, and seats.
- `booking-post.js`: explicitly begins and commits a PostgreSQL transaction that locks an available seat, inserts a booking, and updates the seat.
- `booking-get-list.js`: reads seeded bookings with their workshop and seats.
- `booking-get-by-id.js`: reads one seeded booking with its workshop and seats.

The k6 scripts use the `xk6-sql` PostgreSQL extension. Standard k6 alone does not provide PostgreSQL connections. Build/install k6 with `k6/x/sql` and its PostgreSQL driver before running these scripts.

## Seed the server database

Run from the project root on the server. Set `DATABASE_URL` in the environment or the project `.env` file. The seed script only inserts or updates rows with the selected prefix; it does not delete other data.

```sh
LOAD_TEST_PREFIX=load-test SEED_USERS=500 node load/seed.js
```

On Windows PowerShell:

```powershell
$env:LOAD_TEST_PREFIX = "load-test"
$env:SEED_USERS = "500"
node load/seed.js
```

The seed creates 500 read bookings and seats, plus 100,000 available seats for the write test. Rerunning it resets seats in that write-test workshop to available. Use the printed workshop IDs below. Set the same prefix in k6.

## Run

Linux/macOS:

```sh
export DATABASE_URL='postgresql://USER:PASSWORD@HOST:5432/DATABASE'
export LOAD_TEST_PREFIX='load-test'
export READ_WORKSHOP_ID='<read workshop ID printed by seed>'
export WRITE_WORKSHOP_ID='<write workshop ID printed by seed>'
k6 run load/booking-post.js
k6 run load/booking-get-list.js
k6 run load/booking-get-by-id.js
```

PowerShell:

```powershell
$env:DATABASE_URL = "postgresql://USER:PASSWORD@HOST:5432/DATABASE"
$env:LOAD_TEST_PREFIX = "load-test"
$env:READ_WORKSHOP_ID = "<read workshop ID printed by seed>"
$env:WRITE_WORKSHOP_ID = "<write workshop ID printed by seed>"
k6 run load/booking-post.js
k6 run load/booking-get-list.js
k6 run load/booking-get-by-id.js
```

GET tests default to 20 virtual users. The POST test defaults to a target rate of 500 database booking transactions per second for 2 minutes. Set `BOOKING_RATE`, `BOOKING_DURATION`, and `BOOKING_MAX_VUS` to change the POST rate, duration, and maximum active users. These use `BOOKING_` names to avoid colliding with k6's own `K6_` environment settings. Run tests separately. Each successful write consumes one available seat, so reseed the dedicated test database before repeating a run.

Example PowerShell POST run targeting 500 transactions per second:

```powershell
$env:BOOKING_RATE = "500"
$env:BOOKING_DURATION = "2m"
$env:BOOKING_MAX_VUS = "100"
k6 run .\load\booking-post.js
```

`BOOKING_RATE=500` means 500 booking transaction attempts each second. `BOOKING_MAX_VUS` is not the request rate; it limits how many k6 users can run concurrently. If k6 reports dropped iterations, increase `BOOKING_MAX_VUS` gradually. If PostgreSQL reports too many clients, reduce the VU limit or configure a connection pooler such as PgBouncer. The test result is valid only when booking checks pass and dropped iterations are zero or understood.

## Notes

- Use a dedicated test database, not production.
- Direct database access must be allowed from the machine running k6.
- The POST test sends `BEGIN`, the booking and seat updates, and `COMMIT` in one database call so the transaction uses one connection.
- The write query uses PostgreSQL `gen_random_uuid()`. PostgreSQL 13 and newer provide it by default.
- k6's output reports iteration rate and SQL execution duration. For a result explicitly reported as database requests per second, use the iteration rate.
- The seed does not create authentication data because these tests do not call the API.
